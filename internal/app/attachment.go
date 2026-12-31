package app

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	maxFile = 50 << 20
	// Pendaftaran terbuka, jadi satu workspace tidak boleh menghabiskan disk.
	maxWorkspaceFiles = 2 << 30
)

// Hanya tipe ini yang boleh tampil di browser; sisanya (mis. SVG dan HTML) selalu diunduh.
var inlineTypes = []string{
	"image/png", "image/jpeg", "image/gif", "image/webp",
	"video/mp4", "video/webm", "audio/mpeg", "audio/wave", "application/ogg",
}

type attachment struct {
	ID        int64     `json:"id"`
	Name      string    `json:"name"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	UserName  string    `json:"userName"`
	CreatedAt time.Time `json:"createdAt"`
}

func attachmentAccess(ctx context.Context, q querier, id, userID int64) (access, error) {
	return scanAccess(ctx, q, `attachments f JOIN cards c ON c.id = f.card_id AND f.id = $1
		JOIN lists l ON l.id = c.list_id JOIN boards b ON b.id = l.board_id`, id, userID)
}

func loadAttachments(ctx context.Context, tx pgx.Tx, cardID int64) ([]attachment, error) {
	rows, err := tx.Query(ctx, `SELECT f.id, f.name, f.mime, f.size, u.name, f.created_at FROM attachments f
		JOIN users u ON u.id = f.user_id WHERE f.card_id = $1 ORDER BY f.id`, cardID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[attachment])
}

// saveFile menyalin body ke file baru dan menebak tipenya dari isi, bukan dari klaim klien.
func (a *App) saveFile(body io.Reader) (key, kind string, size int64, err error) {
	if err := os.MkdirAll(a.cfg.UploadDir, 0o700); err != nil {
		return "", "", 0, err
	}
	key = rand.Text()
	path := filepath.Join(a.cfg.UploadDir, key)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return "", "", 0, err
	}
	defer func() {
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			os.Remove(path)
		}
	}()
	if size, err = io.Copy(f, body); err != nil {
		return "", "", 0, err
	}
	head := make([]byte, 512)
	n, err := f.ReadAt(head, 0)
	if err != nil && err != io.EOF {
		return "", "", 0, err
	}
	return key, http.DetectContentType(head[:n]), size, f.Sync()
}

// removeFiles dipanggil setelah barisnya terhapus; kegagalan hanya menyisakan file yatim.
func (a *App) removeFiles(keys []string) {
	for _, key := range keys {
		if err := os.Remove(filepath.Join(a.cfg.UploadDir, key)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			log.Printf("hapus file %s: %v", key, err)
		}
	}
}

func fileKeys(ctx context.Context, tx pgx.Tx, where string, id int64) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT f.file_key FROM attachments f JOIN cards c ON c.id = f.card_id
		JOIN lists l ON l.id = c.list_id WHERE `+where+` = $1`, id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// unusedFiles menyaring file yang tidak lagi dipakai lampiran mana pun; dipanggil setelah barisnya dihapus.
// Salinan selalu di board yang sama, jadi kunci board cukup menjaga hasilnya tetap benar sampai commit.
func unusedFiles(ctx context.Context, tx pgx.Tx, keys []string) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT DISTINCT k FROM unnest($1::text[]) k
		WHERE NOT EXISTS (SELECT 1 FROM attachments WHERE file_key = k)`, keys)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// createAttachment menerima isi file mentah sebagai body dan namanya di query ?name=.
func (a *App) createAttachment(w http.ResponseWriter, r *http.Request, u User) error {
	card, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	name, err := cleanText(r.URL.Query().Get("name"), "Nama file", 1, 255)
	if err != nil {
		return err
	}
	tooBig := apiError{http.StatusRequestEntityTooLarge, "File terlalu besar, maksimal 50 MB"}
	if r.ContentLength > maxFile {
		return tooBig
	}
	key, kind, size, err := a.saveFile(http.MaxBytesReader(w, r.Body, maxFile))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			return tooBig
		}
		return err
	}
	saved := false
	defer func() {
		if !saved {
			a.removeFiles([]string{key})
		}
	}()
	if size == 0 {
		return apiError{http.StatusBadRequest, "File kosong"}
	}
	ctx := r.Context()
	f := attachment{Name: name, Mime: kind, Size: size, UserName: u.Name}
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var used int64
		if err := tx.QueryRow(ctx, `SELECT coalesce(sum(size), 0)::bigint FROM (SELECT DISTINCT f.file_key, f.size
			FROM attachments f JOIN cards c ON c.id = f.card_id JOIN lists l ON l.id = c.list_id
			JOIN boards b ON b.id = l.board_id WHERE b.workspace_id = $1) used`,
			acc.WorkspaceID).Scan(&used); err != nil {
			return err
		}
		if used+size > maxWorkspaceFiles {
			return apiError{http.StatusRequestEntityTooLarge, "Penyimpanan workspace penuh (2 GB). Hapus lampiran lama dulu"}
		}
		err := tx.QueryRow(ctx, `INSERT INTO attachments (card_id, user_id, name, mime, size, file_key)
			SELECT id, $2, $3, $4, $5, $6 FROM cards WHERE id = $1 RETURNING id, created_at`,
			card, u.ID, name, kind, size, key).Scan(&f.ID, &f.CreatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &card, u.ID, "file_added", map[string]any{"name": name})
	})
	if err != nil {
		// Hasil commit bisa tidak diketahui (koneksi DB putus); file hanya dibuang kalau barisnya pasti tidak ada.
		var exists bool
		check := a.db.QueryRow(context.WithoutCancel(ctx), `SELECT EXISTS (SELECT 1 FROM attachments WHERE file_key = $1)`, key).Scan(&exists)
		saved = check != nil || exists
		return err
	}
	saved = true
	return writeJSON(w, http.StatusCreated, f)
}

func (a *App) getFile(w http.ResponseWriter, r *http.Request, u User) error {
	id, _, err := a.pathAccess(r, u, attachmentAccess)
	if err != nil {
		return err
	}
	var name, kind, key string
	var created time.Time
	err = a.db.QueryRow(r.Context(), `SELECT name, mime, file_key, created_at FROM attachments WHERE id = $1`, id).
		Scan(&name, &kind, &key, &created)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	f, err := os.Open(filepath.Join(a.cfg.UploadDir, key))
	if errors.Is(err, fs.ErrNotExist) {
		log.Printf("file lampiran %d hilang dari UPLOAD_DIR", id)
		return errNotFound
	}
	if err != nil {
		return err
	}
	defer f.Close()
	disposition := "inline"
	if !slices.Contains(inlineTypes, kind) || r.URL.Query().Has("download") {
		disposition, kind = "attachment", "application/octet-stream"
	}
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": name}))
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	// no-cache: browser bertanya lagi tiap kali, jadi anggota yang dikeluarkan tidak lagi bisa membuka.
	h.Set("Cache-Control", "private, no-cache")
	http.ServeContent(w, r, "", created, f)
	return nil
}

func (a *App) deleteAttachment(w http.ResponseWriter, r *http.Request, u User) error {
	id, acc, err := a.pathAccess(r, u, attachmentAccess)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var files []string
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		var card int64
		var name, key string
		err := tx.QueryRow(ctx, `DELETE FROM attachments WHERE id = $1 RETURNING card_id, name, file_key`, id).
			Scan(&card, &name, &key)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if files, err = unusedFiles(ctx, tx, []string{key}); err != nil {
			return err
		}
		return logActivity(ctx, tx, acc.BoardID, &card, u.ID, "file_removed", map[string]any{"name": name})
	})
	if err != nil {
		return err
	}
	a.removeFiles(files)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (a *App) setCover(w http.ResponseWriter, r *http.Request, u User) error {
	card, acc, err := a.pathAccess(r, u, cardAccess)
	if err != nil {
		return err
	}
	var in struct{ AttachmentID optional[int64] }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	if !in.AttachmentID.Set {
		return apiError{http.StatusBadRequest, "attachmentId wajib dikirim"}
	}
	ctx := r.Context()
	cover := in.AttachmentID.Value
	err = a.boardTx(ctx, acc.BoardID, u.ID, func(tx pgx.Tx) error {
		if cover != nil {
			var kind string
			err := tx.QueryRow(ctx, `SELECT mime FROM attachments WHERE id = $1 AND card_id = $2`, *cover, card).Scan(&kind)
			if errors.Is(err, pgx.ErrNoRows) || err == nil && (!strings.HasPrefix(kind, "image/") || !slices.Contains(inlineTypes, kind)) {
				return apiError{http.StatusBadRequest, "Sampul harus gambar dari lampiran card ini"}
			}
			if err != nil {
				return err
			}
		}
		tag, err := tx.Exec(ctx, `UPDATE cards SET cover_id = $2 WHERE id = $1`, card, cover)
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
