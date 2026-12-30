package app

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/mail"
	"net/netip"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const (
	sessionCookie = "session"
	sessionTTL    = 30 * 24 * time.Hour
	maxEmail      = 254
	maxPassword   = 72 // batas bcrypt, dalam byte
)

var (
	errUnauthorized = apiError{http.StatusUnauthorized, "Silakan login terlebih dahulu"}
	errBadLogin     = apiError{http.StatusUnauthorized, "Email atau password salah"}
)

// dummyHash dibandingkan saat email tidak dikenal supaya waktu responsnya mirip.
// Diturunkan hanya oleh test; dummyHash harus memakai cost yang sama.
var bcryptCost = bcrypt.DefaultCost

var dummyHash = newDummyHash()

func newDummyHash() []byte {
	h, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcryptCost)
	return h
}

type User struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

func normalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// validEmail hanya menerima alamat polos, tanpa nama tampilan atau kurung sudut.
func validEmail(s string) bool {
	addr, err := mail.ParseAddress(s)
	return err == nil && len(s) <= maxEmail && addr.Name == "" && addr.Address == s
}

func hashPassword(password string) ([]byte, error) {
	if utf8.RuneCountInString(password) < 8 {
		return nil, apiError{http.StatusBadRequest, "Password minimal 8 karakter"}
	}
	if len(password) > maxPassword {
		return nil, apiError{http.StatusBadRequest, "Password maksimal 72 byte"}
	}
	return bcrypt.GenerateFromPassword([]byte(password), bcryptCost)
}

func tokenHash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (a *App) setSessionCookie(w http.ResponseWriter, token string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   a.cfg.Production,
		SameSite: http.SameSiteLaxMode,
	})
}

// startSession menolak bila password sudah diganti sejak hash diverifikasi.
// FOR SHARE membuatnya menunggu reset password yang belum commit.
func (a *App) startSession(w http.ResponseWriter, r *http.Request, userID int64, hash string) error {
	b := make([]byte, 32)
	rand.Read(b)
	token := base64.RawURLEncoding.EncodeToString(b)
	tag, err := a.db.Exec(r.Context(), `INSERT INTO sessions (token_hash, user_id, expires_at)
		SELECT $1::bytea, id, $2::timestamptz FROM users WHERE id = $3 AND password_hash = $4 FOR SHARE`,
		tokenHash(token), time.Now().Add(sessionTTL), userID, hash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errBadLogin
	}
	a.setSessionCookie(w, token, int(sessionTTL.Seconds()))
	return nil
}

// sessionUser mengembalikan errUnauthorized bila token tidak dikenal atau kedaluwarsa.
func (a *App) sessionUser(ctx context.Context, token string) (User, error) {
	var u User
	err := a.db.QueryRow(ctx, `SELECT u.id, u.name, u.email FROM sessions s
		JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`,
		tokenHash(token)).Scan(&u.ID, &u.Name, &u.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, errUnauthorized
	}
	return u, err
}

func (a *App) authed(fn func(http.ResponseWriter, *http.Request, User) error) http.Handler {
	return a.handle(func(w http.ResponseWriter, r *http.Request) error {
		c, err := r.Cookie(sessionCookie)
		if err != nil {
			return errUnauthorized
		}
		u, err := a.sessionUser(r.Context(), c.Value)
		if err != nil {
			return err
		}
		return fn(w, r, u)
	})
}

func (a *App) register(w http.ResponseWriter, r *http.Request) error {
	var in struct{ Email, Name, Password string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	u := User{Email: normalizeEmail(in.Email)}
	if !validEmail(u.Email) {
		return apiError{http.StatusBadRequest, "Email tidak valid"}
	}
	var err error
	if u.Name, err = cleanText(in.Name, "Nama", 1, 100); err != nil {
		return err
	}
	// Limiter sendiri supaya daftar tidak menghabiskan jatah login; diperiksa sebelum bcrypt.
	if !a.registerLimit.allow(a.clientIP(r), time.Now()) {
		return apiError{http.StatusTooManyRequests, "Terlalu banyak percobaan daftar, coba lagi nanti"}
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		return err
	}
	err = a.db.QueryRow(r.Context(), `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id`,
		u.Email, u.Name, string(hash)).Scan(&u.ID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" { // unique_violation
		return apiError{http.StatusConflict, "Email sudah terdaftar"}
	}
	if err != nil {
		return err
	}
	if err := a.startSession(w, r, u.ID, string(hash)); err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, u)
}

// clientIP mengembalikan kunci limiter: alamat IPv4, atau prefix /64 untuk IPv6.
func (a *App) clientIP(r *http.Request) string {
	if a.cfg.TrustProxy {
		if values := r.Header.Values("X-Forwarded-For"); len(values) > 0 {
			last := values[len(values)-1]
			if ip, err := netip.ParseAddr(strings.TrimSpace(last[strings.LastIndex(last, ",")+1:])); err == nil {
				return ipKey(ip)
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	return ipKey(ip)
}

// ipKey: satu pelanggan IPv6 biasanya memegang satu /64 penuh. Prefix juga membuang zone.
func ipKey(ip netip.Addr) string {
	ip = ip.Unmap()
	if ip.Is4() {
		return ip.String()
	}
	p, _ := ip.Prefix(64)
	return p.String()
}

func (a *App) login(w http.ResponseWriter, r *http.Request) error {
	var in struct{ Email, Password string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	email := normalizeEmail(in.Email)
	if strings.ContainsRune(email, 0) { // ditolak Postgres
		return apiError{http.StatusBadRequest, "Email tidak valid"}
	}
	if len(email) > maxEmail { // jangan sampai jadi kunci limiter
		return errBadLogin
	}
	ip := a.clientIP(r)
	key, now := ip+" "+email, time.Now()
	// IP dulu: setelah IP penuh, email baru tidak menambah entri di limiter.
	if !a.ipLimit.allow(ip, now) || !a.loginLimit.allow(key, now) {
		return apiError{http.StatusTooManyRequests, "Terlalu banyak percobaan login, coba lagi nanti"}
	}

	var u User
	var hash []byte
	err := a.db.QueryRow(r.Context(), `SELECT id, name, email, password_hash FROM users WHERE lower(email) = lower($1)`,
		email).Scan(&u.ID, &u.Name, &u.Email, &hash)
	found := err == nil
	if errors.Is(err, pgx.ErrNoRows) {
		hash = dummyHash
	} else if err != nil {
		return err
	}
	// bcrypt mengabaikan byte setelah ke-72, jadi panjangnya diperiksa terpisah.
	match := bcrypt.CompareHashAndPassword(hash, []byte(in.Password)) == nil
	if !found || !match || len(in.Password) > maxPassword {
		return errBadLogin
	}
	if err := a.startSession(w, r, u.ID, string(hash)); err != nil {
		return err
	}
	a.loginLimit.reset(key)
	return writeJSON(w, http.StatusOK, u)
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) error {
	if c, err := r.Cookie(sessionCookie); err == nil {
		if _, err := a.db.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, tokenHash(c.Value)); err != nil {
			return err
		}
	}
	a.setSessionCookie(w, "", -1)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) me(w http.ResponseWriter, _ *http.Request, u User) error {
	return writeJSON(w, http.StatusOK, u)
}

// ResetPassword mengganti password dan menghapus semua session user tersebut.
func ResetPassword(ctx context.Context, db *pgxpool.Pool, email, password string) error {
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var id int64
	err = tx.QueryRow(ctx, `UPDATE users SET password_hash = $1 WHERE lower(email) = lower($2) RETURNING id`,
		string(hash), normalizeEmail(email)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("email tidak terdaftar")
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// DeleteExpiredSessions membersihkan session kedaluwarsa; dipanggil saat aplikasi mulai.
func DeleteExpiredSessions(ctx context.Context, db *pgxpool.Pool) error {
	_, err := db.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	return err
}
