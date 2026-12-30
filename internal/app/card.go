package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const activityLimit = 50

// errStaleCard membatalkan transaksi update yang memakai version lama.
var errStaleCard = errors.New("versi card sudah lama")

type Card struct {
	ID          int64   `json:"id"`
	BoardID     int64   `json:"boardId"`
	ListID      int64   `json:"listId"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	AssigneeID  *int64  `json:"assigneeId"`
	DueDate     *string `json:"dueDate"`
	Version     int     `json:"version"`
}

type cardActivity struct {
	ID        int64           `json:"id"`
	Kind      string          `json:"kind"`
	Data      json.RawMessage `json:"data"`
	UserName  string          `json:"userName"`
	CreatedAt time.Time       `json:"createdAt"`
}

type cardDetail struct {
	Card       Card           `json:"card"`
	Comments   []comment      `json:"comments"`
	Activities []cardActivity `json:"activities"`
}

// optional membedakan field yang tidak dikirim dari yang dikirim null.
type optional[T any] struct {
	Set   bool
	Value *T
}

func (o *optional[T]) UnmarshalJSON(b []byte) error {
	o.Set = true
	return json.Unmarshal(b, &o.Value)
}

func samePtr[T comparable](a, b *T) bool {
	return a == b || a != nil && b != nil && *a == *b
}

func loadCard(ctx context.Context, q querier, id int64) (Card, error) {
	var c Card
	err := q.QueryRow(ctx, `SELECT c.id, l.board_id, c.list_id, c.title, c.description, c.assignee_id,
		to_char(c.due_date, 'YYYY-MM-DD'), c.version FROM cards c JOIN lists l ON l.id = c.list_id WHERE c.id = $1`, id).
		Scan(&c.ID, &c.BoardID, &c.ListID, &c.Title, &c.Description, &c.AssigneeID, &c.DueDate, &c.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, errNotFound
	}
	return c, err
}

func cardIDs(ctx context.Context, tx pgx.Tx, listID int64) ([]int64, error) {
	rows, err := tx.Query(ctx, `SELECT id FROM cards WHERE list_id = $1 ORDER BY position, id`, listID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

func (a *App) createCard(w http.ResponseWriter, r *http.Request, u User) error {
	list, acc, err := a.pathAccess(r, u, listAccess)
	if err != nil {
		return err
	}
	var in struct{ Title string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	title, err := cleanText(in.Title, "Judul", 1, 200)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var c Card
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var id int64
		err := tx.QueryRow(ctx, `INSERT INTO cards (list_id, title, position)
			SELECT l.id, $2, (SELECT coalesce(max(position) + 1, 0) FROM cards WHERE list_id = l.id)
			FROM lists l WHERE l.id = $1 RETURNING id`, list, title).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if c, err = loadCard(ctx, tx, id); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_created", map[string]any{"title": title})
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, c)
}

func (a *App) getCard(w http.ResponseWriter, r *http.Request, u User) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	d, err := a.loadCardDetail(r.Context(), id, u.ID)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, d)
}

func (a *App) loadCardDetail(ctx context.Context, id, userID int64) (cardDetail, error) {
	var d cardDetail
	tx, err := a.snapshot(ctx)
	if err != nil {
		return d, err
	}
	defer tx.Rollback(ctx)

	if _, err := cardAccess(ctx, tx, id, userID); err != nil {
		return d, err
	}
	if d.Card, err = loadCard(ctx, tx, id); err != nil {
		return d, err
	}
	if d.Comments, err = loadComments(ctx, tx, id); err != nil {
		return d, err
	}
	rows, err := tx.Query(ctx, `SELECT a.id, a.kind, a.data, u.name, a.created_at FROM activities a
		JOIN users u ON u.id = a.user_id WHERE a.card_id = $1
		ORDER BY a.id DESC LIMIT $2`, id, activityLimit)
	if err != nil {
		return d, err
	}
	if d.Activities, err = pgx.CollectRows(rows, pgx.RowToStructByPos[cardActivity]); err != nil {
		return d, err
	}
	return d, tx.Commit(ctx)
}

type cardEdit struct {
	Version     *int             `json:"version"`
	Title       *string          `json:"title"`
	Description *string          `json:"description"`
	AssigneeID  optional[int64]  `json:"assigneeId"`
	DueDate     optional[string] `json:"dueDate"`
}

func readCardEdit(w http.ResponseWriter, r *http.Request) (cardEdit, error) {
	var in cardEdit
	if err := readJSON(w, r, &in); err != nil {
		return in, err
	}
	if in.Version == nil || in.Title == nil || in.Description == nil || !in.AssigneeID.Set || !in.DueDate.Set {
		return in, apiError{http.StatusBadRequest, "version, title, description, assigneeId, dan dueDate wajib dikirim"}
	}
	title, err := cleanText(*in.Title, "Judul", 1, 200)
	if err != nil {
		return in, err
	}
	desc, err := cleanBlock(*in.Description, "Deskripsi", 0, 20000)
	if err != nil {
		return in, err
	}
	in.Title, in.Description = &title, &desc
	if d := in.DueDate.Value; d != nil {
		// Postgres tidak mengenal tahun 0.
		if t, err := time.Parse(time.DateOnly, *d); err != nil || t.Year() < 1 {
			return in, apiError{http.StatusBadRequest, "Tanggal jatuh tempo tidak valid"}
		}
	}
	return in, nil
}

func (a *App) updateCard(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	in, err := readCardEdit(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var c Card
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var err error
		if c, err = loadCard(ctx, tx, id); err != nil {
			return err
		}
		if c.Version != *in.Version {
			return errStaleCard
		}
		assignee, due := in.AssigneeID.Value, in.DueDate.Value
		if assignee != nil {
			var one int
			err := tx.QueryRow(ctx, `SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 FOR SHARE`,
				acc.WorkspaceID, *assignee).Scan(&one)
			if errors.Is(err, pgx.ErrNoRows) {
				return apiError{http.StatusBadRequest, "Penanggung jawab bukan anggota workspace"}
			}
			if err != nil {
				return err
			}
		}
		fields := []string{}
		for _, f := range []struct {
			name    string
			changed bool
		}{
			{"title", c.Title != *in.Title},
			{"description", c.Description != *in.Description},
			{"assigneeId", !samePtr(c.AssigneeID, assignee)},
			{"dueDate", !samePtr(c.DueDate, due)},
		} {
			if f.changed {
				fields = append(fields, f.name)
			}
		}
		tag, err := tx.Exec(ctx, `UPDATE cards SET title = $3, description = $4, assignee_id = $5, due_date = $6,
			version = version + 1 WHERE id = $1 AND version = $2`,
			id, c.Version, *in.Title, *in.Description, assignee, due)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			if c, err = loadCard(ctx, tx, id); err != nil {
				return err
			}
			return errStaleCard
		}
		c.Title, c.Description, c.AssigneeID, c.DueDate = *in.Title, *in.Description, assignee, due
		c.Version++
		if len(fields) == 0 {
			return nil
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_updated", map[string]any{"fields": fields})
	})
	if errors.Is(err, errStaleCard) {
		return writeJSON(w, http.StatusConflict, map[string]any{"error": "Card sudah diubah orang lain", "card": c})
	}
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, c)
}

// moveCard menomori ulang list asal dan tujuan. version tidak naik supaya pengedit tidak kena 409.
func (a *App) moveCard(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	var in struct {
		ListID       *int64 `json:"listId"`
		BeforeCardID *int64 `json:"beforeCardId"`
	}
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	if in.ListID == nil {
		return apiError{http.StatusBadRequest, "listId wajib dikirim"}
	}
	to := *in.ListID
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		c, err := loadCard(ctx, tx, id)
		if err != nil {
			return err
		}
		var fromName, toName string
		err = tx.QueryRow(ctx, `SELECT f.name, t.name FROM lists f, lists t
			WHERE f.id = $1 AND t.id = $2 AND t.board_id = $3`, c.ListID, to, acc.BoardID).Scan(&fromName, &toName)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		ids, err := cardIDs(ctx, tx, to)
		if err != nil {
			return err
		}
		ids = placeBefore(ids, id, in.BeforeCardID)
		if _, err := tx.Exec(ctx, `UPDATE cards SET list_id = $2 WHERE id = $1`, id, to); err != nil {
			return err
		}
		if err := saveOrder(ctx, tx, "cards", ids); err != nil {
			return err
		}
		if c.ListID == to {
			return nil
		}
		rest, err := cardIDs(ctx, tx, c.ListID)
		if err != nil {
			return err
		}
		if err := saveOrder(ctx, tx, "cards", rest); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &id, u.ID, "card_moved", map[string]any{"from": fromName, "to": toName})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// deleteCard mencatat card_deleted tanpa card_id supaya catatannya tidak ikut kehilangan judul.
func (a *App) deleteCard(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var title string
		err := tx.QueryRow(ctx, `DELETE FROM cards WHERE id = $1 RETURNING title`, id).Scan(&title)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, nil, u.ID, "card_deleted", map[string]any{"title": title})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
