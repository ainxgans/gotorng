package app

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const writeTimeout = 10 * time.Second

// Close memutus semua koneksi realtime supaya shutdown tidak tertahan.
func (a *App) Close() { a.hub.close() }

// boardEvents subscribe dulu baru memeriksa akses, supaya anggota yang dikeluarkan di sela keduanya tidak lolos.
// Pemeriksaan pertama mencegah nama orang luar sempat muncul di daftar online.
func (a *App) boardEvents(w http.ResponseWriter, r *http.Request, u User) error {
	id, _, err := a.pathAccess(r, u, boardAccess)
	if err != nil {
		return err
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return errUnauthorized
	}
	s := a.hub.subscribe(id, u)
	defer a.hub.unsubscribe(s)
	if _, err := boardAccess(r.Context(), a.db, id, u.ID); err != nil {
		return err
	}

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	// Penutup chunked ditulis setelah handler selesai, jadi butuh deadline yang masih berlaku.
	defer func() { _ = rc.SetWriteDeadline(time.Now().Add(writeTimeout)) }()
	send := func(msg string) bool {
		select {
		case <-s.done:
			return false
		default:
		}
		if rc.SetWriteDeadline(time.Now().Add(writeTimeout)) != nil {
			return false
		}
		if _, err := io.WriteString(w, msg); err != nil {
			return false
		}
		// Di HTTP/2 deadline yang dibiarkan aktif mereset stream yang sedang idle.
		return rc.Flush() == nil && rc.SetWriteDeadline(time.Time{}) == nil
	}

	ping := time.NewTicker(time.Duration(a.heartbeat.Load()))
	defer ping.Stop()
	for ok := true; ok; {
		select {
		case <-s.done:
			return nil
		case <-r.Context().Done():
			return nil
		case <-s.changed:
			ok = send("event: changed\ndata: {}\n\n")
		case <-s.presence:
			b, err := json.Marshal(a.hub.online(id))
			if err != nil {
				log.Printf("presence board %d: %v", id, err)
				return nil
			}
			ok = send("event: presence\ndata: " + string(b) + "\n\n")
		case <-ping.C:
			ok = a.stillAllowed(r.Context(), c.Value, id) && send(": ping\n\n")
		}
	}
	return nil
}

// stillAllowed false bila session habis atau akses board hilang; error database sementara tidak memutus.
func (a *App) stillAllowed(ctx context.Context, token string, boardID int64) bool {
	queryCtx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	u, err := a.sessionUser(queryCtx, token)
	if err == nil {
		_, err = boardAccess(queryCtx, a.db, boardID, u.ID)
	}
	var denied apiError
	if errors.As(err, &denied) {
		return false
	}
	if err != nil && ctx.Err() == nil {
		log.Printf("periksa stream board %d: %v", boardID, err)
	}
	return true
}

func (a *App) boardIDs(ctx context.Context, workspaceID int64) ([]int64, error) {
	rows, err := a.db.Query(ctx, `SELECT id FROM boards WHERE workspace_id = $1`, workspaceID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

func (a *App) changedAll(boardIDs []int64) {
	for _, id := range boardIDs {
		a.hub.changed(id)
	}
}
