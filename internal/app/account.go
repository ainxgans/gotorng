package app

import (
	"context"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
)

func (a *App) renameMe(w http.ResponseWriter, r *http.Request, u User) error {
	name, err := readName(w, r)
	if err != nil {
		return err
	}
	ctx := r.Context()
	if _, err := a.db.Exec(ctx, `UPDATE users SET name = $2 WHERE id = $1`, u.ID, name); err != nil {
		return err
	}
	u.Name = name
	// Nama tampil di semua board; gagal memberi sinyal tidak menggagalkan perubahan yang sudah tersimpan.
	rows, err := a.db.Query(context.WithoutCancel(ctx), `SELECT b.id FROM boards b
		JOIN workspace_members m ON m.workspace_id = b.workspace_id WHERE m.user_id = $1`, u.ID)
	if err == nil {
		var boards []int64
		if boards, err = pgx.CollectRows(rows, pgx.RowTo[int64]); err == nil {
			a.changedAll(boards)
		}
	}
	if err != nil {
		log.Printf("sinyal ganti nama user %d: %v", u.ID, err)
	}
	return writeJSON(w, http.StatusOK, u)
}

// changePassword mempertahankan session ini dan mengeluarkan semua perangkat lain.
func (a *App) changePassword(w http.ResponseWriter, r *http.Request, u User) error {
	var in struct{ Current, Password string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	// Session yang dicuri tidak boleh dipakai menebak password lama.
	key := "password " + strconv.FormatInt(u.ID, 10)
	if !a.loginLimit.allow(key, time.Now()) {
		return apiError{http.StatusTooManyRequests, "Terlalu banyak percobaan, coba lagi nanti"}
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		return err
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return errUnauthorized
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var old []byte
	if err := tx.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1 FOR UPDATE`, u.ID).Scan(&old); err != nil {
		return err
	}
	if len(in.Current) > maxPassword || bcrypt.CompareHashAndPassword(old, []byte(in.Current)) != nil {
		// Bukan 401: itu berarti session berakhir.
		return apiError{http.StatusBadRequest, "Password sekarang salah"}
	}
	if _, err := tx.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, u.ID, string(hash)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, u.ID, tokenHash(c.Value)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	a.loginLimit.reset(key)
	w.WriteHeader(http.StatusNoContent)
	return nil
}
