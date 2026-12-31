package app

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"
)

const maxBody = 1 << 20

type Config struct {
	Production, TrustProxy bool
	UploadDir              string
}

type App struct {
	db     *pgxpool.Pool
	static fs.FS
	cfg    Config
	hub    *hub

	heartbeat atomic.Int64 // nanodetik; diperkecil hanya oleh test

	ipLimit, loginLimit, registerLimit *limiter
}

func New(db *pgxpool.Pool, static fs.FS, cfg Config) *App {
	a := &App{
		db: db, static: static, cfg: cfg, hub: newHub(),
		ipLimit:    newLimiter(30, 15*time.Minute),
		loginLimit: newLimiter(5, 15*time.Minute),
		// Tidak lebih rendah karena satu kantor bisa berbagi IP.
		registerLimit: newLimiter(10, 15*time.Minute),
	}
	a.heartbeat.Store(int64(25 * time.Second))
	return a
}

func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/api/", a.handle(func(http.ResponseWriter, *http.Request) error { return errNotFound }))
	mux.Handle("POST /api/register", a.handle(a.register))
	mux.Handle("POST /api/login", a.handle(a.login))
	mux.Handle("POST /api/logout", a.handle(a.logout))
	mux.Handle("GET /api/me", a.authed(a.me))
	mux.Handle("GET /api/workspaces", a.authed(a.listWorkspaces))
	mux.Handle("POST /api/workspaces", a.authed(a.createWorkspace))
	mux.Handle("GET /api/workspaces/{id}", a.authed(a.getWorkspace))
	mux.Handle("POST /api/workspaces/{id}/invite", a.authed(a.rotateInvite))
	mux.Handle("DELETE /api/workspaces/{id}/members/{userId}", a.authed(a.deleteMember))
	mux.Handle("GET /api/invites/{token}", a.authed(a.getInvite))
	mux.Handle("POST /api/invites/{token}", a.authed(a.acceptInvite))
	mux.Handle("POST /api/workspaces/{id}/boards", a.authed(a.createBoard))
	mux.Handle("GET /api/boards/{id}", a.authed(a.getBoard))
	mux.Handle("PATCH /api/boards/{id}", a.authed(a.renameBoard))
	mux.Handle("DELETE /api/boards/{id}", a.authed(a.deleteBoard))
	mux.Handle("GET /api/boards/{id}/events", a.authed(a.boardEvents))
	mux.Handle("POST /api/boards/{id}/lists", a.authed(a.createList))
	mux.Handle("PATCH /api/lists/{id}", a.authed(a.renameList))
	mux.Handle("POST /api/lists/{id}/move", a.authed(a.moveList))
	mux.Handle("DELETE /api/lists/{id}", a.authed(a.deleteList))
	mux.Handle("POST /api/lists/{id}/cards", a.authed(a.createCard))
	mux.Handle("GET /api/cards/{id}", a.authed(a.getCard))
	mux.Handle("PATCH /api/cards/{id}", a.authed(a.updateCard))
	mux.Handle("POST /api/cards/{id}/move", a.authed(a.moveCard))
	mux.Handle("DELETE /api/cards/{id}", a.authed(a.deleteCard))
	mux.Handle("POST /api/cards/{id}/comments", a.authed(a.createComment))
	mux.Handle("DELETE /api/comments/{id}", a.authed(a.deleteComment))
	mux.Handle("PUT /api/cards/{id}/assignees/{userId}", a.authed(a.setAssignee))
	mux.Handle("DELETE /api/cards/{id}/assignees/{userId}", a.authed(a.setAssignee))
	mux.Handle("PUT /api/cards/{id}/labels/{labelId}", a.authed(a.setCardLabel))
	mux.Handle("DELETE /api/cards/{id}/labels/{labelId}", a.authed(a.setCardLabel))
	mux.Handle("PUT /api/cards/{id}/cover", a.authed(a.setCover))
	mux.Handle("POST /api/boards/{id}/labels", a.authed(a.createLabel))
	mux.Handle("PATCH /api/labels/{id}", a.authed(a.updateLabel))
	mux.Handle("DELETE /api/labels/{id}", a.authed(a.deleteLabel))
	mux.Handle("POST /api/cards/{id}/checklist", a.authed(a.createCheckItem))
	mux.Handle("PATCH /api/checklist/{id}", a.authed(a.updateCheckItem))
	mux.Handle("DELETE /api/checklist/{id}", a.authed(a.deleteCheckItem))
	mux.Handle("POST /api/cards/{id}/attachments", a.authed(a.createAttachment))
	mux.Handle("GET /api/files/{id}", a.authed(a.getFile))
	mux.Handle("DELETE /api/files/{id}", a.authed(a.deleteAttachment))
	mux.Handle("PUT /api/cards/{id}/archive", a.authed(a.setArchived))
	mux.Handle("DELETE /api/cards/{id}/archive", a.authed(a.setArchived))
	mux.Handle("POST /api/lists/{id}/archive", a.authed(a.archiveList))
	mux.Handle("GET /api/boards/{id}/archive", a.authed(a.getArchive))
	mux.Handle("PATCH /api/comments/{id}", a.authed(a.updateComment))
	mux.Handle("GET /api/me/cards", a.authed(a.myCards))
	mux.Handle("PATCH /api/me", a.authed(a.renameMe))
	mux.Handle("POST /api/me/password", a.authed(a.changePassword))
	mux.Handle("PUT /api/cards/{id}/repeat", a.authed(a.setRepeat))
	mux.Handle("POST /api/cards/{id}/template", a.authed(a.createTemplate))
	mux.Handle("POST /api/lists/{id}/templates/{templateId}", a.authed(a.useTemplate))
	mux.Handle("GET /api/me/notifications", a.authed(a.getInbox))
	mux.Handle("POST /api/me/notifications/read", a.authed(a.readInbox))
	mux.Handle("PUT /api/cards/{id}/seen", a.authed(a.seenCard))
	mux.Handle("GET /api/search", a.authed(a.search))
	mux.Handle("/", http.HandlerFunc(a.serveStatic))

	csrf := http.NewCrossOriginProtection()
	csrf.SetDenyHandler(a.handle(func(http.ResponseWriter, *http.Request) error {
		return apiError{http.StatusForbidden, "Permintaan lintas origin ditolak"}
	}))
	return securityHeaders(csrf.Handler(mux))
}

// Referrer-Policy menjaga link undangan tidak bocor ke situs lain.
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

// Aset di /assets/ bernama hash sehingga boleh di-cache lama; path lain jatuh ke index.html (SPA).
func (a *App) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.NotFound(w, r)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/")
	isAsset := strings.HasPrefix(name, "assets/")
	if info, err := fs.Stat(a.static, name); err != nil || info.IsDir() {
		if isAsset {
			http.NotFound(w, r)
			return
		}
		name = "index.html"
	}
	data, err := fs.ReadFile(a.static, name)
	if err != nil {
		http.Error(w, "index.html tidak ditemukan: frontend belum di-build", http.StatusNotFound)
		return
	}
	switch {
	case isAsset:
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	case name == "index.html":
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(data))
}

type apiError struct {
	Status int
	Msg    string
}

func (e apiError) Error() string { return e.Msg }

var errNotFound = apiError{http.StatusNotFound, "Tidak ditemukan"}

func (a *App) handle(fn func(http.ResponseWriter, *http.Request) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := fn(w, r)
		if err == nil {
			return
		}
		// Pola route, bukan path asli: path undangan memuat token.
		route := cmp.Or(r.Pattern, r.Method)
		var ae apiError
		if !errors.As(err, &ae) {
			log.Printf("%s: %v", route, err)
			ae = apiError{http.StatusInternalServerError, "Terjadi kesalahan di server"}
		}
		if err := writeJSON(w, ae.Status, map[string]string{"error": ae.Msg}); err != nil {
			log.Printf("%s: %v", route, err)
		}
	})
}

func readJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	err := dec.Decode(dst)
	if err == nil {
		// Hanya boleh ada satu nilai JSON di body.
		if err = dec.Decode(&struct{}{}); err == io.EOF {
			return nil
		}
	}
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		return apiError{http.StatusRequestEntityTooLarge, "Body request terlalu besar"}
	}
	return apiError{http.StatusBadRequest, "Body request tidak valid"}
}

func writeJSON(w http.ResponseWriter, status int, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err = w.Write(b)
	return err
}

// cleanText men-trim s lalu memeriksa panjangnya dalam karakter.
func cleanText(s, field string, min, max int) (string, error) {
	return checkText(strings.TrimSpace(s), field, min, max)
}

// cleanBlock untuk Markdown: indentasi baris pertama dipertahankan, hanya baris kosong di awal yang dibuang.
func cleanBlock(s, field string, min, max int) (string, error) {
	s = strings.TrimRightFunc(s, unicode.IsSpace)
	start := len(s) - len(strings.TrimLeftFunc(s, unicode.IsSpace))
	return checkText(s[strings.LastIndexByte(s[:start], '\n')+1:], field, min, max)
}

func checkText(s, field string, min, max int) (string, error) {
	if !utf8.ValidString(s) || strings.ContainsRune(s, 0) {
		return "", apiError{http.StatusBadRequest, field + " berisi karakter yang tidak valid"}
	}
	if n := utf8.RuneCountInString(s); n < min || n > max {
		return "", apiError{http.StatusBadRequest, fmt.Sprintf("%s harus %d-%d karakter", field, min, max)}
	}
	return s, nil
}

// validDate memeriksa format YYYY-MM-DD; Postgres tidak mengenal tahun 0.
func validDate(s string) bool {
	t, err := time.Parse(time.DateOnly, s)
	return err == nil && t.Year() >= 1
}

func pathID(r *http.Request, name string) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || id <= 0 {
		return 0, errNotFound
	}
	return id, nil
}
