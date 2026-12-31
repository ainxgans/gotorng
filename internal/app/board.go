package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

type access struct {
	WorkspaceID, BoardID int64
	Role                 string
}

type boardPerson struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type boardCard struct {
	ID              int64   `json:"id"`
	Title           string  `json:"title"`
	AssigneeIDs     []int64 `json:"assigneeIds"`
	LabelIDs        []int64 `json:"labelIds"`
	Priority        *int    `json:"priority"`
	StartDate       *string `json:"startDate"`
	DueDate         *string `json:"dueDate"`
	CoverID         *int64  `json:"coverId"`
	CommentCount    int     `json:"commentCount"`
	AttachmentCount int     `json:"attachmentCount"`
	CheckDone       int     `json:"checkDone"`
	CheckTotal      int     `json:"checkTotal"`
	HasDescription  bool    `json:"hasDescription"`
	Repeat          *string `json:"repeat"`
}

type boardList struct {
	ID    int64       `json:"id"`
	Name  string      `json:"name"`
	Cards []boardCard `json:"cards"`
}

type boardTemplate struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
}

type boardView struct {
	ID            int64           `json:"id"`
	Name          string          `json:"name"`
	WorkspaceID   int64           `json:"workspaceId"`
	WorkspaceName string          `json:"workspaceName"`
	Role          string          `json:"role"`
	Members       []boardPerson   `json:"members"`
	Labels        []label         `json:"labels"`
	Templates     []boardTemplate `json:"templates"`
	Lists         []boardList     `json:"lists"`
}

type accessFunc func(ctx context.Context, q querier, id, userID int64) (access, error)

// Tidak ada dan bukan anggota sama-sama errNotFound, supaya orang luar tidak bisa membedakan.
func scanAccess(ctx context.Context, q querier, from string, id, userID int64) (access, error) {
	var a access
	err := q.QueryRow(ctx, `SELECT b.workspace_id, b.id, m.role FROM `+from+`
		JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = $2`,
		id, userID).Scan(&a.WorkspaceID, &a.BoardID, &a.Role)
	if errors.Is(err, pgx.ErrNoRows) {
		return access{}, errNotFound
	}
	return a, err
}

func boardAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `(SELECT * FROM boards WHERE id = $1) b`, id, userID)
}

func listAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `lists l JOIN boards b ON b.id = l.board_id AND l.id = $1`, id, userID)
}

func cardAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `cards c JOIN lists l ON l.id = c.list_id AND c.id = $1
		JOIN boards b ON b.id = l.board_id`, id, userID)
}

// pathAccess membaca {id} dari path dan memeriksa akses user ke objek itu.
func (a *App) pathAccess(r *http.Request, u User, check accessFunc) (int64, access, error) {
	id, err := pathID(r, "id")
	if err != nil {
		return 0, access{}, err
	}
	acc, err := check(r.Context(), a.db, id, u.ID)
	return id, acc, err
}

// boardTx menjalankan fn sambil mengunci baris board; semua tulisan di dalam board lewat sini.
// Sinyal "changed" hanya dikirim setelah commit berhasil.
// Keanggotaan diperiksa lagi setelah lock, karena user bisa dikeluarkan selagi menunggu.
func (a *App) boardTx(ctx context.Context, boardID, userID int64, fn func(pgx.Tx) error) error {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var id int64
	err = tx.QueryRow(ctx, `SELECT id FROM boards WHERE id = $1 FOR UPDATE`, boardID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	if _, err := boardAccess(ctx, tx, boardID, userID); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	if err := commit(ctx, tx); err != nil {
		return err
	}
	a.hub.changed(boardID)
	return nil
}

// commit tidak ikut batal saat klien putus, supaya perubahan yang tersimpan selalu diikuti sinyal.
func commit(ctx context.Context, tx pgx.Tx) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return tx.Commit(ctx)
}

func logActivity(ctx context.Context, tx pgx.Tx, boardID int64, cardID *int64, userID int64, kind string, data map[string]any) error {
	if data == nil {
		data = map[string]any{}
	}
	_, err := tx.Exec(ctx, `INSERT INTO activities (board_id, card_id, user_id, kind, data) VALUES ($1, $2, $3, $4, $5)`,
		boardID, cardID, userID, kind, data)
	return err
}

func readName(w http.ResponseWriter, r *http.Request) (string, error) {
	var in struct{ Name string }
	if err := readJSON(w, r, &in); err != nil {
		return "", err
	}
	return cleanText(in.Name, "Nama", 1, 100)
}

func (a *App) createBoard(w http.ResponseWriter, r *http.Request, u User) error {
	ws, _, err := a.workspaceAccess(r, u)
	if err != nil {
		return err
	}
	name, err := readName(w, r)
	if err != nil {
		return err
	}
	b := boardRef{Name: name, Lists: []listCount{}}
	// FOR SHARE: menunggu pengeluaran anggota yang belum commit.
	err = a.db.QueryRow(r.Context(), `INSERT INTO boards (workspace_id, name)
		SELECT workspace_id, $2 FROM workspace_members WHERE workspace_id = $1 AND user_id = $3 FOR SHARE
		RETURNING id`, ws, name, u.ID).Scan(&b.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, b)
}

func (a *App) getBoard(w http.ResponseWriter, r *http.Request, u User) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	v, err := a.loadBoard(r.Context(), id, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, v)
}

// snapshot memulai transaksi baca yang melihat satu keadaan database.
func (a *App) snapshot(ctx context.Context) (pgx.Tx, error) {
	return a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
}

// loadBoard membaca dari satu snapshot, jadi card yang sedang dipindah tidak dobel atau hilang.
func (a *App) loadBoard(ctx context.Context, id, userID int64) (boardView, error) {
	v := boardView{ID: id, Lists: []boardList{}}
	tx, err := a.snapshot(ctx)
	if err != nil {
		return v, err
	}
	defer tx.Rollback(ctx)

	acc, err := boardAccess(ctx, tx, id, userID)
	if err != nil {
		return v, err
	}
	v.WorkspaceID, v.Role = acc.WorkspaceID, acc.Role
	if err := tx.QueryRow(ctx, `SELECT b.name, w.name FROM boards b JOIN workspaces w ON w.id = b.workspace_id
		WHERE b.id = $1`, id).Scan(&v.Name, &v.WorkspaceName); err != nil {
		return v, err
	}
	rows, err := tx.Query(ctx, `SELECT u.id, u.name FROM workspace_members m JOIN users u ON u.id = m.user_id
		WHERE m.workspace_id = $1 ORDER BY u.name, u.id`, acc.WorkspaceID)
	if err != nil {
		return v, err
	}
	if v.Members, err = pgx.CollectRows(rows, pgx.RowToStructByPos[boardPerson]); err != nil {
		return v, err
	}

	rows, err = tx.Query(ctx, `SELECT id, name, color FROM labels WHERE board_id = $1 ORDER BY id`, id)
	if err != nil {
		return v, err
	}
	if v.Labels, err = pgx.CollectRows(rows, pgx.RowToStructByPos[label]); err != nil {
		return v, err
	}

	rows, err = tx.Query(ctx, `SELECT c.id, c.title FROM cards c JOIN lists l ON l.id = c.list_id
		WHERE l.board_id = $1 AND c.template ORDER BY lower(c.title), c.id`, id)
	if err != nil {
		return v, err
	}
	if v.Templates, err = pgx.CollectRows(rows, pgx.RowToStructByPos[boardTemplate]); err != nil {
		return v, err
	}

	rows, err = tx.Query(ctx, `SELECT l.id, l.name, c.id, coalesce(c.title, ''),
			ARRAY(SELECT user_id FROM card_assignees WHERE card_id = c.id ORDER BY user_id),
			ARRAY(SELECT label_id FROM card_labels WHERE card_id = c.id ORDER BY label_id),
			c.priority, to_char(c.start_date, 'YYYY-MM-DD'), to_char(c.due_date, 'YYYY-MM-DD'), c.cover_id,
			(SELECT count(*) FROM comments WHERE card_id = c.id), (SELECT count(*) FROM attachments WHERE card_id = c.id),
			ck.done, ck.total, coalesce(c.description <> '', false), c.repeat
		FROM lists l LEFT JOIN cards c ON c.list_id = l.id AND c.archived_at IS NULL
		CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE done) AS done, count(*) AS total
			FROM checklist_items WHERE card_id = c.id) ck
		WHERE l.board_id = $1 ORDER BY l.position, l.id, c.position, c.id`, id)
	if err != nil {
		return v, err
	}
	var l boardList
	var cardID *int64
	var c boardCard
	_, err = pgx.ForEachRow(rows, []any{&l.ID, &l.Name, &cardID, &c.Title, &c.AssigneeIDs, &c.LabelIDs, &c.Priority,
		&c.StartDate, &c.DueDate, &c.CoverID, &c.CommentCount, &c.AttachmentCount, &c.CheckDone, &c.CheckTotal, &c.HasDescription, &c.Repeat}, func() error {
		if len(v.Lists) == 0 || v.Lists[len(v.Lists)-1].ID != l.ID {
			l.Cards = []boardCard{}
			v.Lists = append(v.Lists, l)
		}
		if cardID != nil {
			last := &v.Lists[len(v.Lists)-1]
			c.ID = *cardID
			last.Cards = append(last.Cards, c)
		}
		return nil
	})
	if err != nil {
		return v, err
	}
	return v, tx.Commit(ctx)
}

func (a *App) renameBoard(w http.ResponseWriter, r *http.Request, u User) error {
	id, _, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	name, err := readName(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, id, u.ID, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `UPDATE boards SET name = $2 WHERE id = $1`, id, name)
		return err
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) deleteBoard(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	if err := requireOwner(acc.Role); err != nil {
		return err
	}
	ctx := r.Context()
	var files []string
	err = a.boardTx(ctx, id, u.ID, func(tx pgx.Tx) error {
		var err error
		if files, err = fileKeys(ctx, tx, "l.board_id", id); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `DELETE FROM boards WHERE id = $1`, id); err != nil {
			return err
		}
		files, err = unusedFiles(ctx, tx, files)
		return err
	})
	if err != nil {
		return err
	}
	a.removeFiles(files)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) createList(w http.ResponseWriter, r *http.Request, u User) error {
	board, _, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	name, err := readName(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	l := boardList{Name: name, Cards: []boardCard{}}
	err = a.boardTx(ctx, board, u.ID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `INSERT INTO lists (board_id, name, position)
			SELECT $1, $2, coalesce(max(position) + 1, 0) FROM lists WHERE board_id = $1 RETURNING id`,
			board, name).Scan(&l.ID)
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, l)
}

func (a *App) renameList(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	name, err := readName(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE lists SET name = $2 WHERE id = $1`, id, name)
		if err == nil && tag.RowsAffected() == 0 {
			return errNotFound
		}
		return err
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) moveList(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	var in struct {
		BeforeListID *int64 `json:"beforeListId"`
	}
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT id FROM lists WHERE board_id = $1 ORDER BY position, id`, acc.BoardID)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
		if !slices.Contains(ids, id) {
			return errNotFound
		}
		return saveOrder(ctx, tx, "lists", placeBefore(ids, id, in.BeforeListID))
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) deleteList(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var active, archived, templates int
		err := tx.QueryRow(ctx, `SELECT count(c.id) FILTER (WHERE c.archived_at IS NULL), count(*) FILTER (WHERE c.archived_at IS NOT NULL AND NOT c.template), count(*) FILTER (WHERE c.template)
			FROM lists l LEFT JOIN cards c ON c.list_id = l.id WHERE l.id = $1 GROUP BY l.id`, id).Scan(&active, &archived, &templates)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if active > 0 {
			return apiError{http.StatusConflict, "Kosongkan list ini dulu sebelum menghapusnya"}
		}
		if archived > 0 {
			return apiError{http.StatusConflict, fmt.Sprintf("List ini masih punya %d card di arsip. Pindahkan atau hapus dulu", archived)}
		}
		if templates > 0 {
			return apiError{http.StatusConflict, fmt.Sprintf("List ini masih dipakai %d template. Pindahkan template itu ke list lain atau hapus dulu", templates)}
		}
		_, err = tx.Exec(ctx, `DELETE FROM lists WHERE id = $1`, id)
		return err
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
