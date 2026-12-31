package app

import (
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

type archivedCard struct {
	ID         int64     `json:"id"`
	Title      string    `json:"title"`
	ListName   string    `json:"listName"`
	ArchivedAt time.Time `json:"archivedAt"`
}

// setArchived: PUT mengarsipkan, DELETE mengembalikan. Card yang diarsipkan tetap memegang posisinya
// di list, jadi penomoran urutan tidak berubah dan card kembali ke tempat semula.
func (a *App) setArchived(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	archive := r.Method == http.MethodPut
	kind := "card_restored"
	if archive {
		kind = "card_archived"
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
		if c.Archived == archive {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE cards SET archived_at = CASE WHEN $2 THEN now() END WHERE id = $1`, id, archive); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, kind, nil)
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) archiveList(w http.ResponseWriter, r *http.Request, u User) error {
	list, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `WITH done AS (UPDATE cards SET archived_at = now()
				WHERE list_id = $1 AND archived_at IS NULL RETURNING id)
			INSERT INTO activities (board_id, card_id, user_id, kind) SELECT $2, id, $3, 'card_archived' FROM done`,
			list, acc.BoardID, u.ID)
		return err
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// getArchive mengembalikan 200 card terbaru; yang lebih lama ditemukan lewat pencarian.
func (a *App) getArchive(w http.ResponseWriter, r *http.Request, u User) error {
	board, _, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	rows, err := a.db.Query(r.Context(), `SELECT c.id, c.title, l.name, c.archived_at FROM cards c
		JOIN lists l ON l.id = c.list_id WHERE l.board_id = $1 AND c.archived_at IS NOT NULL AND NOT c.template
		ORDER BY c.archived_at DESC, c.id DESC LIMIT 200`, board)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[archivedCard])
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}
