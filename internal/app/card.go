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
	Priority    *int    `json:"priority"`
	StartDate   *string `json:"startDate"`
	DueDate     *string `json:"dueDate"`
	CoverID     *int64  `json:"coverId"`
	Archived    bool    `json:"archived"`
	Template    bool    `json:"template"` // selalu bersama Archived
	Repeat      *string `json:"repeat"`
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
	Card        Card           `json:"card"`
	AssigneeIDs []int64        `json:"assigneeIds"`
	LabelIDs    []int64        `json:"labelIds"`
	Checklist   []checkItem    `json:"checklist"`
	Attachments []attachment   `json:"attachments"`
	Comments    []comment      `json:"comments"`
	Activities  []cardActivity `json:"activities"`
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
	err := q.QueryRow(ctx, `SELECT c.id, l.board_id, c.list_id, c.title, c.description, c.priority,
		to_char(c.start_date, 'YYYY-MM-DD'), to_char(c.due_date, 'YYYY-MM-DD'), c.cover_id, c.archived_at IS NOT NULL, c.template, c.repeat, c.version FROM cards c JOIN lists l ON l.id = c.list_id WHERE c.id = $1`, id).
		Scan(&c.ID, &c.BoardID, &c.ListID, &c.Title, &c.Description, &c.Priority, &c.StartDate, &c.DueDate, &c.CoverID, &c.Archived, &c.Template, &c.Repeat, &c.Version)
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
	if err := tx.QueryRow(ctx, `SELECT ARRAY(SELECT user_id FROM card_assignees WHERE card_id = $1 ORDER BY user_id),
		ARRAY(SELECT label_id FROM card_labels WHERE card_id = $1 ORDER BY label_id)`, id).Scan(&d.AssigneeIDs, &d.LabelIDs); err != nil {
		return d, err
	}
	rows, err := tx.Query(ctx, `SELECT id, text, done FROM checklist_items WHERE card_id = $1 ORDER BY id`, id)
	if err != nil {
		return d, err
	}
	if d.Checklist, err = pgx.CollectRows(rows, pgx.RowToStructByPos[checkItem]); err != nil {
		return d, err
	}
	if d.Attachments, err = loadAttachments(ctx, tx, id); err != nil {
		return d, err
	}
	if d.Comments, err = loadComments(ctx, tx, id); err != nil {
		return d, err
	}
	rows, err = tx.Query(ctx, `SELECT a.id, a.kind, a.data, u.name, a.created_at FROM activities a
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
	Priority    optional[int]    `json:"priority"`
	StartDate   optional[string] `json:"startDate"`
	DueDate     optional[string] `json:"dueDate"`
}

func readCardEdit(w http.ResponseWriter, r *http.Request) (cardEdit, error) {
	var in cardEdit
	if err := readJSON(w, r, &in); err != nil {
		return in, err
	}
	if in.Version == nil || in.Title == nil || in.Description == nil || !in.Priority.Set || !in.StartDate.Set || !in.DueDate.Set {
		return in, apiError{http.StatusBadRequest, "version, title, description, priority, startDate, dan dueDate wajib dikirim"}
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
	if p := in.Priority.Value; p != nil && (*p < 1 || *p > 4) {
		return in, apiError{http.StatusBadRequest, "Prioritas tidak valid"}
	}
	start, due := in.StartDate.Value, in.DueDate.Value
	if start != nil && !validDate(*start) {
		return in, apiError{http.StatusBadRequest, "Tanggal mulai tidak valid"}
	}
	if due != nil && !validDate(*due) {
		return in, apiError{http.StatusBadRequest, "Deadline tidak valid"}
	}
	// Format YYYY-MM-DD bisa dibandingkan sebagai teks.
	if start != nil && due != nil && *start > *due {
		return in, apiError{http.StatusBadRequest, "Tanggal mulai tidak boleh setelah deadline"}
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
		priority, start, due := in.Priority.Value, in.StartDate.Value, in.DueDate.Value
		fields := []string{}
		for _, f := range []struct {
			name    string
			changed bool
		}{
			{"title", c.Title != *in.Title},
			{"description", c.Description != *in.Description},
			{"priority", !samePtr(c.Priority, priority)},
			{"startDate", !samePtr(c.StartDate, start)},
			{"dueDate", !samePtr(c.DueDate, due)},
		} {
			if f.changed {
				fields = append(fields, f.name)
			}
		}
		tag, err := tx.Exec(ctx, `UPDATE cards SET title = $3, description = $4, priority = $5, start_date = $6, due_date = $7::date,
			repeat = CASE WHEN $7::date IS NOT NULL THEN repeat END,
			repeat_day = CASE WHEN $7::date IS DISTINCT FROM due_date THEN extract(day FROM $7::date)::int ELSE repeat_day END,
			version = version + 1 WHERE id = $1 AND version = $2`,
			id, c.Version, *in.Title, *in.Description, priority, start, due)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			if c, err = loadCard(ctx, tx, id); err != nil {
				return err
			}
			return errStaleCard
		}
		if err := notify(ctx, tx, acc, id, u.ID, nil, "mentioned", newMentions(c.Description, *in.Description)); err != nil {
			return err
		}
		c.Title, c.Description, c.Priority, c.StartDate, c.DueDate = *in.Title, *in.Description, priority, start, due
		c.Version++
		if due == nil {
			c.Repeat = nil
		}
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
		if err := finishCard(ctx, tx, acc, c, to, u.ID); err != nil {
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
	var files []string
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var err error
		if files, err = fileKeys(ctx, tx, "c.id", id); err != nil {
			return err
		}
		var title string
		err = tx.QueryRow(ctx, `DELETE FROM cards WHERE id = $1 RETURNING title`, id).Scan(&title)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if files, err = unusedFiles(ctx, tx, files); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, nil, u.ID, "card_deleted", map[string]any{"title": title})
	})
	if err != nil {
		return err
	}
	a.removeFiles(files)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
