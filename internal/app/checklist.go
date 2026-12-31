package app

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

type checkItem struct {
	ID   int64  `json:"id"`
	Text string `json:"text"`
	Done bool   `json:"done"`
}

func checkAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `checklist_items ci JOIN cards c ON c.id = ci.card_id AND ci.id = $1
		JOIN lists l ON l.id = c.list_id JOIN boards b ON b.id = l.board_id`, id, userID)
}

func (a *App) createCheckItem(w http.ResponseWriter, r *http.Request, u User) error {
	card, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	var in struct{ Text string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	text, err := cleanText(in.Text, "Isi checklist", 1, 500)
	if err != nil {
		return err
	}
	ctx := r.Context()
	item := checkItem{Text: text}
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `INSERT INTO checklist_items (card_id, text)
			SELECT id, $2 FROM cards WHERE id = $1 RETURNING id`, card, text).Scan(&item.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		return err
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, item)
}

// updateCheckItem mengubah field yang dikirim saja, jadi mencentang tidak menimpa teks orang lain.
func (a *App) updateCheckItem(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, checkAccess)
	if err != nil {
		return err
	}
	var in struct {
		Text *string
		Done *bool
	}
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	if in.Text == nil && in.Done == nil {
		return apiError{http.StatusBadRequest, "text atau done wajib dikirim"}
	}
	if in.Text != nil {
		text, err := cleanText(*in.Text, "Isi checklist", 1, 500)
		if err != nil {
			return err
		}
		in.Text = &text
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var card int64
		var was bool
		err := tx.QueryRow(ctx, `SELECT card_id, done FROM checklist_items WHERE id = $1`, id).Scan(&card, &was)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		var text string
		if err := tx.QueryRow(ctx, `UPDATE checklist_items SET text = coalesce($2, text), done = coalesce($3, done)
			WHERE id = $1 RETURNING text`, id, in.Text, in.Done).Scan(&text); err != nil {
			return err
		}
		if in.Done == nil || !*in.Done || was {
			return nil
		}
		return logActivity(ctx, tx, acc.BoardID, &card, u.ID, "check_done", map[string]any{"name": text})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) deleteCheckItem(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, checkAccess)
	if err != nil {
		return err
	}
	return a.execOne(w, r, acc.BoardID, u, `DELETE FROM checklist_items WHERE id = $1`, id)
}
