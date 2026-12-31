package app

import (
	"context"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

type notification struct {
	ID        int64     `json:"id"`
	Kind      string    `json:"kind"`
	ActorID   int64     `json:"actorId"` // 0 pada pengingat deadline
	ActorName string    `json:"actorName"`
	CardID    int64     `json:"cardId"`
	CardTitle string    `json:"cardTitle"`
	BoardID   int64     `json:"boardId"`
	BoardName string    `json:"boardName"`
	Snippet   string    `json:"snippet"` // awal komentar, masih Markdown
	CreatedAt time.Time `json:"createdAt"`
	Read      bool      `json:"read"`
	DueDate   *string   `json:"dueDate"` // hanya pada pengingat deadline
}

type inbox struct {
	Unread int            `json:"unread"`
	Items  []notification `json:"items"`
}

// Mention ditulis editor sebagai link Markdown: [@Nama](/u/12).
var mentionLink = regexp.MustCompile(`\]\(/u/(\d{1,18})\)`)

// newMentions mengembalikan user yang disebut di text tapi belum disebut di old.
func newMentions(old, text string) []int64 {
	find := func(s string) []int64 {
		ids := []int64{}
		for _, m := range mentionLink.FindAllStringSubmatch(s, -1) {
			id, _ := strconv.ParseInt(m[1], 10, 64)
			ids = append(ids, id)
		}
		return ids
	}
	before := find(old)
	return slices.DeleteFunc(find(text), func(id int64) bool { return slices.Contains(before, id) })
}

// notify hanya mengirim ke anggota workspace, dan tidak pernah ke pelakunya sendiri.
func notify(ctx context.Context, tx pgx.Tx, acc access, card, actor int64, comment *int64, kind string, users []int64) error {
	_, err := tx.Exec(ctx, `INSERT INTO notifications (user_id, actor_id, card_id, comment_id, kind)
		SELECT user_id, $3, $4, $5, $6 FROM workspace_members
		WHERE workspace_id = $1 AND user_id = ANY($2::bigint[]) AND user_id <> $3`,
		acc.WorkspaceID, users, actor, card, comment, kind)
	return err
}

// notifyComment: yang disebut diberi tahu soal mention; penanggung jawab dan
// peserta obrolan lainnya diberi tahu ada komentar baru.
func notifyComment(ctx context.Context, tx pgx.Tx, acc access, card, actor, comment int64, body string) error {
	mentioned := newMentions("", body)
	if err := notify(ctx, tx, acc, card, actor, &comment, "mentioned", mentioned); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT user_id FROM (SELECT user_id FROM card_assignees WHERE card_id = $1
		UNION SELECT user_id FROM comments WHERE card_id = $1) f WHERE user_id <> ALL($2::bigint[])`, card, mentioned)
	if err != nil {
		return err
	}
	others, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	return notify(ctx, tx, acc, card, actor, &comment, "commented", others)
}

// remind mencatat pengingat untuk card yang jatuh tempo paling lambat besok. Dibuat saat notifikasi diminta,
// dengan tanggal dari klien, jadi tidak perlu penjadwal dan tidak meleset oleh zona waktu server.
func (a *App) remind(ctx context.Context, userID int64, today string) error {
	_, err := a.db.Exec(ctx, `INSERT INTO notifications (user_id, card_id, kind, due_date)
		SELECT $1, c.id, CASE WHEN c.due_date < $2::date THEN 'overdue' ELSE 'due_soon' END, c.due_date `+openCards+`
		AND c.due_date <= $2::date + 1 ORDER BY c.due_date, c.id ON CONFLICT DO NOTHING`, userID, today)
	return err
}

// Notifikasi dari workspace yang sudah ditinggalkan dan pengingat untuk deadline yang sudah diganti tidak ikut terbaca.
const myNotifications = ` FROM notifications n
	JOIN cards c ON c.id = n.card_id
	JOIN lists l ON l.id = c.list_id
	JOIN boards b ON b.id = l.board_id
	JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = n.user_id
	WHERE n.user_id = $1 AND (n.due_date IS NULL OR n.due_date = c.due_date)`

func (a *App) getInbox(w http.ResponseWriter, r *http.Request, u User) error {
	ctx := r.Context()
	if today := r.URL.Query().Get("today"); today != "" {
		if !validDate(today) {
			return apiError{http.StatusBadRequest, "Tanggal tidak valid"}
		}
		if err := a.remind(ctx, u.ID, today); err != nil {
			return err
		}
	}
	tx, err := a.snapshot(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var out inbox
	if err := tx.QueryRow(ctx, `SELECT count(*)`+myNotifications+` AND n.read_at IS NULL`, u.ID).Scan(&out.Unread); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT n.id, n.kind, coalesce(n.actor_id, 0),
		coalesce((SELECT name FROM users WHERE id = n.actor_id), ''), c.id, c.title,
		b.id, b.name, coalesce((SELECT left(body, 300) FROM comments WHERE id = n.comment_id), ''), n.created_at, n.read_at IS NOT NULL,
		to_char(n.due_date, 'YYYY-MM-DD')`+
		myNotifications+` ORDER BY n.id DESC LIMIT 50`, u.ID)
	if err != nil {
		return err
	}
	if out.Items, err = pgx.CollectRows(rows, pgx.RowToStructByPos[notification]); err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}

// readInbox menandai sampai upTo saja, supaya yang baru masuk dan belum terlihat tidak ikut terbaca.
func (a *App) readInbox(w http.ResponseWriter, r *http.Request, u User) error {
	var in struct {
		UpTo int64 `json:"upTo"`
	}
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	if _, err := a.db.Exec(r.Context(), `UPDATE notifications SET read_at = now()
		WHERE user_id = $1 AND id <= $2 AND read_at IS NULL`, u.ID, in.UpTo); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) seenCard(w http.ResponseWriter, r *http.Request, u User) error {
	card, _, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	if _, err := a.db.Exec(r.Context(), `UPDATE notifications SET read_at = now()
		WHERE user_id = $1 AND card_id = $2 AND read_at IS NULL`, u.ID, card); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
