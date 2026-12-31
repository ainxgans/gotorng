package app

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

var labelColors = []string{"gray", "red", "orange", "yellow", "green", "cyan", "blue", "grape", "pink"}

type label struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

func labelAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `labels la JOIN boards b ON b.id = la.board_id AND la.id = $1`, id, userID)
}

func readLabel(w http.ResponseWriter, r *http.Request) (label, error) {
	var in struct{ Name, Color string }
	if err := readJSON(w, r, &in); err != nil {
		return label{}, err
	}
	name, err := cleanText(in.Name, "Nama label", 1, 40)
	if err != nil {
		return label{}, err
	}
	if !slices.Contains(labelColors, in.Color) {
		return label{}, apiError{http.StatusBadRequest, "Warna label tidak valid"}
	}
	return label{Name: name, Color: in.Color}, nil
}

func (a *App) createLabel(w http.ResponseWriter, r *http.Request, u User) error {
	board, _, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	l, err := readLabel(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = a.boardTx(ctx, board, u.ID, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `INSERT INTO labels (board_id, name, color) VALUES ($1, $2, $3) RETURNING id`,
			board, l.Name, l.Color).Scan(&l.ID)
	})
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, l)
}

func (a *App) updateLabel(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, labelAccess)
	if err != nil {
		return err
	}
	l, err := readLabel(w, r)
	if err != nil {
		return err
	}
	return a.execOne(w, r, acc.BoardID, u, `UPDATE labels SET name = $2, color = $3 WHERE id = $1`, id, l.Name, l.Color)
}

func (a *App) deleteLabel(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, labelAccess)
	if err != nil {
		return err
	}
	return a.execOne(w, r, acc.BoardID, u, `DELETE FROM labels WHERE id = $1`, id)
}

// execOne menjalankan satu perintah di board; baris yang sudah tidak ada menjadi 404.
func (a *App) execOne(w http.ResponseWriter, r *http.Request, boardID int64, u User, sql string, args ...any) error {
	ctx := r.Context()
	err := a.boardTx(ctx, boardID, u.ID, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, sql, args...)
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

// setCardLabel dan setAssignee idempoten dan tidak memakai version: dua orang yang
// menambah label berbeda bersamaan tidak saling menimpa.
func (a *App) setCardLabel(w http.ResponseWriter, r *http.Request, u User) error {
	return a.toggle(w, r, u, "labelId", "label",
		`SELECT name FROM labels WHERE id = $1 AND board_id = $2`,
		func(acc access) int64 { return acc.BoardID },
		apiError{http.StatusBadRequest, "Label tidak ada di board ini"},
		`INSERT INTO card_labels (card_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
		`DELETE FROM card_labels WHERE card_id = $1 AND label_id = $2`)
}

func (a *App) setAssignee(w http.ResponseWriter, r *http.Request, u User) error {
	return a.toggle(w, r, u, "userId", "assignee",
		`SELECT u.name FROM workspace_members m JOIN users u ON u.id = m.user_id
			WHERE m.user_id = $1 AND m.workspace_id = $2 FOR SHARE OF m`,
		func(acc access) int64 { return acc.WorkspaceID },
		apiError{http.StatusBadRequest, "Penanggung jawab bukan anggota workspace"},
		`INSERT INTO card_assignees (card_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
		`DELETE FROM card_assignees WHERE card_id = $1 AND user_id = $2`)
}

// toggle memasang (PUT) atau melepas (DELETE) target pada card. find mencari nama target di dalam
// lingkup scope. Aktivitas hanya dicatat kalau keadaannya berubah.
func (a *App) toggle(w http.ResponseWriter, r *http.Request, u User, param, kind, find string,
	scope func(access) int64, missing error, add, remove string) error {
	card, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	target, err := pathID(r, param)
	if err != nil {
		return err
	}
	sql, event := remove, kind+"_removed"
	if r.Method == http.MethodPut {
		sql, event = add, kind+"_added"
	}
	ctx := r.Context()
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		c, err := loadCard(ctx, tx, card)
		if err != nil {
			return err
		}
		var name string
		err = tx.QueryRow(ctx, find, target, scope(acc)).Scan(&name)
		if errors.Is(err, pgx.ErrNoRows) {
			return missing
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, sql, card, target)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		switch event {
		case "assignee_added":
			if !c.Template {
				err = notify(ctx, tx, acc, card, u.ID, nil, "assigned", []int64{target})
			}
		case "assignee_removed":
			// Penugasan yang dibatalkan sebelum sempat dibaca tidak perlu diberitahukan lagi.
			_, err = tx.Exec(ctx, `DELETE FROM notifications WHERE card_id = $1 AND user_id = $2
				AND (kind = 'assigned' OR due_date IS NOT NULL) AND read_at IS NULL`, card, target)
		}
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &card, u.ID, event, map[string]any{"name": name})
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
