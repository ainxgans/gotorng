package app

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

var repeats = []string{"daily", "weekly", "monthly"}

var errTemplate = apiError{http.StatusBadRequest, "Template tidak bisa diperlakukan seperti card biasa"}

// nextDue memajukan deadline sampai melewati today, jadi card yang telat lama tidak langsung telat lagi.
// day adalah tanggal asli untuk pengulangan bulanan; bulan yang lebih pendek memakai hari terakhirnya.
func nextDue(due time.Time, repeat string, day int, today time.Time) time.Time {
	next := due
	for n := 1; n == 1 || !next.After(today); n++ {
		switch repeat {
		case "daily":
			next = due.AddDate(0, 0, n)
		case "weekly":
			next = due.AddDate(0, 0, 7*n)
		default:
			first := time.Date(due.Year(), due.Month()+time.Month(n), 1, 0, 0, 0, 0, time.UTC)
			next = first.AddDate(0, 0, min(day, first.AddDate(0, 1, -1).Day())-1)
		}
	}
	return next
}

var fileLink = regexp.MustCompile(`/api/files/\d+`)

// copyCard menyalin isi card ke akhir list: label, penanggung jawab, checklist (belum dicentang), dan lampiran.
// Tanggal, pengulangan, dan komentar tidak ikut.
func copyCard(ctx context.Context, tx pgx.Tx, src, list int64, template bool) (int64, error) {
	var id int64
	err := tx.QueryRow(ctx, `INSERT INTO cards (list_id, position, title, description, priority, template, archived_at)
		SELECT $2, (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE list_id = $2), title, description, priority,
			$3, CASE WHEN $3 THEN now() END FROM cards WHERE id = $1 RETURNING id`, src, list, template).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errNotFound
	}
	if err != nil {
		return 0, err
	}
	for _, sql := range []string{
		`INSERT INTO card_labels (card_id, label_id) SELECT $2, label_id FROM card_labels WHERE card_id = $1`,
		`INSERT INTO card_assignees (card_id, user_id) SELECT $2, user_id FROM card_assignees WHERE card_id = $1`,
		`INSERT INTO checklist_items (card_id, text) SELECT $2, text FROM checklist_items WHERE card_id = $1 ORDER BY id`,
	} {
		if _, err := tx.Exec(ctx, sql, src, id); err != nil {
			return 0, err
		}
	}
	return id, copyFiles(ctx, tx, src, id)
}

// copyFiles membuat baris lampiran baru ke file yang sama, lalu mengarahkan sampul dan gambar di deskripsi ke sana.
func copyFiles(ctx context.Context, tx pgx.Tx, src, dst int64) error {
	rows, err := tx.Query(ctx, `SELECT id FROM attachments WHERE card_id = $1 ORDER BY id`, src)
	if err != nil {
		return err
	}
	files, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil || len(files) == 0 {
		return err
	}
	links := map[string]string{}
	for _, old := range files {
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO attachments (card_id, user_id, name, mime, size, file_key)
			SELECT $2, user_id, name, mime, size, file_key FROM attachments WHERE id = $1 RETURNING id`, old, dst).Scan(&id); err != nil {
			return err
		}
		links["/api/files/"+strconv.FormatInt(old, 10)] = "/api/files/" + strconv.FormatInt(id, 10)
		if _, err := tx.Exec(ctx, `UPDATE cards SET cover_id = $3
			WHERE id = $1 AND (SELECT cover_id FROM cards WHERE id = $4) = $2`, dst, old, id, src); err != nil {
			return err
		}
	}
	var desc string
	if err := tx.QueryRow(ctx, `SELECT description FROM cards WHERE id = $1`, dst).Scan(&desc); err != nil {
		return err
	}
	desc = fileLink.ReplaceAllStringFunc(desc, func(link string) string {
		if to, ok := links[link]; ok {
			return to
		}
		return link
	})
	_, err = tx.Exec(ctx, `UPDATE cards SET description = $2 WHERE id = $1`, dst, desc)
	return err
}

// notifyCopied memberi tahu penanggung jawab yang ikut tersalin.
func notifyCopied(ctx context.Context, tx pgx.Tx, acc access, card, actor int64) error {
	rows, err := tx.Query(ctx, `SELECT user_id FROM card_assignees WHERE card_id = $1`, card)
	if err != nil {
		return err
	}
	users, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	return notify(ctx, tx, acc, card, actor, nil, "assigned", users)
}

// finishCard dipanggil saat card masuk ke sebuah list. Kalau itu list selesai (paling kanan, bukan satu-satunya),
// pengingatnya dibersihkan dan card berulang dibuatkan penerusnya di list pertama.
func finishCard(ctx context.Context, tx pgx.Tx, acc access, c Card, to, actor int64) error {
	var first, last int64
	if err := tx.QueryRow(ctx, `SELECT (array_agg(id ORDER BY position))[1], (array_agg(id ORDER BY position DESC))[1]
		FROM lists WHERE board_id = $1`, acc.BoardID).Scan(&first, &last); err != nil {
		return err
	}
	if c.Archived || to != last || first == last {
		return nil
	}
	if _, err := tx.Exec(ctx, `DELETE FROM notifications WHERE card_id = $1 AND due_date IS NOT NULL AND read_at IS NULL`, c.ID); err != nil {
		return err
	}
	if c.Repeat == nil {
		return nil
	}
	var due time.Time
	var day int
	if err := tx.QueryRow(ctx, `SELECT due_date, repeat_day FROM cards WHERE id = $1`, c.ID).Scan(&due, &day); err != nil {
		return err
	}
	id, err := copyCard(ctx, tx, c.ID, first, false)
	if err != nil {
		return err
	}
	// ponytail: "hari ini" memakai UTC; menjelang pagi WIB deadline harian bisa jatuh hari ini, dan itu masih wajar.
	next := nextDue(due, *c.Repeat, day, time.Now().UTC().Truncate(24*time.Hour))
	if _, err := tx.Exec(ctx, `UPDATE cards n SET due_date = $3::date, start_date = o.start_date + ($3::date - o.due_date),
		repeat = o.repeat, repeat_day = o.repeat_day FROM cards o WHERE n.id = $1 AND o.id = $2`, id, c.ID, next); err != nil {
		return err
	}
	// Pengulangan pindah ke penerusnya, supaya card yang bolak-balik ke list selesai tidak beranak lagi.
	if _, err := tx.Exec(ctx, `UPDATE cards SET repeat = NULL, repeat_day = NULL WHERE id = $1`, c.ID); err != nil {
		return err
	}
	if err := notifyCopied(ctx, tx, acc, id, actor); err != nil {
		return err
	}
	return logActivity(ctx, tx, acc.BoardID, &id, actor, "card_created", map[string]any{"title": c.Title, "via": "repeat"})
}

func (a *App) setRepeat(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	var in struct{ Repeat optional[string] }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	repeat := in.Repeat.Value
	if !in.Repeat.Set || repeat != nil && !slices.Contains(repeats, *repeat) {
		return apiError{http.StatusBadRequest, "Pengulangan tidak valid"}
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		c, err := loadCard(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Template {
			return errTemplate
		}
		if repeat != nil && c.DueDate == nil {
			return apiError{http.StatusBadRequest, "Isi deadline dulu supaya card bisa berulang"}
		}
		if samePtr(c.Repeat, repeat) {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE cards SET repeat = $2, repeat_day = CASE WHEN $2::text IS NOT NULL
			THEN extract(day FROM due_date)::int END WHERE id = $1`, id, repeat); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_updated", map[string]any{"fields": []string{"repeat"}})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// createTemplate menyimpan salinan card sebagai template; card aslinya tidak berubah.
func (a *App) createTemplate(w http.ResponseWriter, r *http.Request, u User) error {
	src, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var c Card
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		from, err := loadCard(ctx, tx, src)
		if err != nil {
			return err
		}
		if from.Template {
			return errTemplate
		}
		id, err := copyCard(ctx, tx, src, from.ListID, true)
		if err != nil {
			return err
		}
		if c, err = loadCard(ctx, tx, id); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_created", map[string]any{"title": c.Title, "via": "card"})
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, c)
}

// useTemplate membuat card dari template milik board yang sama.
func (a *App) useTemplate(w http.ResponseWriter, r *http.Request, u User) error {
	list, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	template, err := pathID(r, "templateId")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var c Card
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var ok bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM cards c JOIN lists l ON l.id = c.list_id
			WHERE c.id = $1 AND c.template AND l.board_id = $2) AND EXISTS (SELECT 1 FROM lists WHERE id = $3)`,
			template, acc.BoardID, list).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return errNotFound
		}
		id, err := copyCard(ctx, tx, template, list, false)
		if err != nil {
			return err
		}
		if c, err = loadCard(ctx, tx, id); err != nil {
			return err
		}
		if err := notifyCopied(ctx, tx, acc, id, u.ID); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_created", map[string]any{"title": c.Title, "via": "template"})
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, c)
}
