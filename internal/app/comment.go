package app

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

type comment struct {
	ID        int64     `json:"id"`
	UserID    int64     `json:"userId"`
	UserName  string    `json:"userName"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
	Edited    bool      `json:"edited"`
}

func commentAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `comments co JOIN cards c ON c.id = co.card_id AND co.id = $1
		JOIN lists l ON l.id = c.list_id JOIN boards b ON b.id = l.board_id`, id, userID)
}

func loadComments(ctx context.Context, tx pgx.Tx, cardID int64) ([]comment, error) {
	rows, err := tx.Query(ctx, `SELECT co.id, co.user_id, u.name, co.body, co.created_at, co.edited_at IS NOT NULL FROM comments co
		JOIN users u ON u.id = co.user_id WHERE co.card_id = $1 ORDER BY co.id`, cardID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[comment])
}

func (a *App) createComment(w http.ResponseWriter, r *http.Request, u User) error {
	cardID, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	var in struct{ Body string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	body, err := cleanBlock(in.Body, "Komentar", 1, 10000)
	if err != nil {
		return err
	}
	ctx := r.Context()
	c := comment{UserID: u.ID, UserName: u.Name, Body: body}
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `INSERT INTO comments (card_id, user_id, body)
			SELECT id, $2, $3 FROM cards WHERE id = $1 RETURNING id, created_at`, cardID, u.ID, body).
			Scan(&c.ID, &c.CreatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if err := notifyComment(ctx, tx, acc, cardID, u.ID, c.ID, body); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &cardID, u.ID, "comment_added", nil)
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, c)
}

// updateComment hanya untuk penulisnya; owner boleh menghapus, tapi tidak mengubah kata orang lain.
func (a *App) updateComment(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, commentAccess)
	if err != nil {
		return err
	}
	var in struct{ Body string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	body, err := cleanBlock(in.Body, "Komentar", 1, 10000)
	if err != nil {
		return err
	}
	ctx := r.Context()
	c := comment{ID: id, UserID: u.ID, UserName: u.Name, Body: body, Edited: true}
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var author, card int64
		var old string
		err := tx.QueryRow(ctx, `SELECT user_id, card_id, body FROM comments WHERE id = $1`, id).Scan(&author, &card, &old)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if author != u.ID {
			return apiError{http.StatusForbidden, "Hanya penulisnya yang boleh mengubah komentar"}
		}
		if err := notify(ctx, tx, acc, card, u.ID, &id, "mentioned", newMentions(old, body)); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `UPDATE comments SET body = $2, edited_at = now() WHERE id = $1 RETURNING created_at`, id, body).
			Scan(&c.CreatedAt)
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, c)
}

func (a *App) deleteComment(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, commentAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var author int64
		err := tx.QueryRow(ctx, `DELETE FROM comments WHERE id = $1 RETURNING user_id`, id).Scan(&author)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		// Error di sini membatalkan penghapusan.
		if author != u.ID {
			return requireOwner(acc.Role)
		}
		return nil
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
