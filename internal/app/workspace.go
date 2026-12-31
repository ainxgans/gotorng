package app

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	roleOwner   = "owner"
	roleMember  = "member"
	inviteBytes = 16
)

// querier dipenuhi *pgxpool.Pool dan pgx.Tx.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type listCount struct {
	Name      string `json:"name"`
	CardCount int    `json:"cardCount"`
}

type boardRef struct {
	ID           int64       `json:"id"`
	Name         string      `json:"name"`
	Lists        []listCount `json:"lists"`
	OverdueCount int         `json:"overdueCount"`
}

type workspaceSummary struct {
	ID      int64         `json:"id"`
	Name    string        `json:"name"`
	Role    string        `json:"role"`
	Boards  []boardRef    `json:"boards"`
	Members []boardPerson `json:"members"`
}

type member struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
	Role  string `json:"role"`
}

type workspaceDetail struct {
	ID          int64    `json:"id"`
	Name        string   `json:"name"`
	Role        string   `json:"role"`
	Members     []member `json:"members"`
	InviteToken string   `json:"inviteToken,omitempty"`
}

// memberRole mengembalikan errNotFound bila user bukan anggota workspace.
func memberRole(ctx context.Context, q querier, workspaceID, userID int64) (string, error) {
	var role string
	err := q.QueryRow(ctx, `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
		workspaceID, userID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errNotFound
	}
	return role, err
}

func requireOwner(role string) error {
	if role != roleOwner {
		return apiError{http.StatusForbidden, "Hanya owner yang boleh melakukan ini"}
	}
	return nil
}

// workspaceAccess membaca {id} dari path dan role user di workspace itu.
func (a *App) workspaceAccess(r *http.Request, u User) (int64, string, error) {
	id, err := pathID(r, "id")
	if err != nil {
		return 0, "", err
	}
	role, err := memberRole(r.Context(), a.db, id, u.ID)
	return id, role, err
}

func newInviteToken() string {
	b := make([]byte, inviteBytes)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// inviteToken menolak token yang bentuknya salah sebelum sampai ke Postgres.
func inviteToken(r *http.Request) (string, error) {
	token := r.PathValue("token")
	if b, err := base64.RawURLEncoding.DecodeString(token); err != nil || len(b) != inviteBytes {
		return "", errNotFound
	}
	return token, nil
}

func (a *App) listWorkspaces(w http.ResponseWriter, r *http.Request, u User) error {
	today := r.URL.Query().Get("today")
	if today == "" {
		today = time.Now().Format(time.DateOnly)
	} else if !validDate(today) {
		return apiError{http.StatusBadRequest, "Tanggal hari ini tidak valid"}
	}
	out, err := a.loadWorkspaces(r.Context(), u.ID, today)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}

// loadWorkspaces memakai tiga query dalam satu snapshot, berapa pun jumlah workspace dan board.
func (a *App) loadWorkspaces(ctx context.Context, userID int64, today string) ([]workspaceSummary, error) {
	tx, err := a.snapshot(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, `SELECT w.id, w.name, m.role, b.id, b.name FROM workspace_members m
		JOIN workspaces w ON w.id = m.workspace_id
		LEFT JOIN boards b ON b.workspace_id = w.id
		WHERE m.user_id = $1 ORDER BY w.id, b.id`, userID)
	if err != nil {
		return nil, err
	}
	out := []workspaceSummary{}
	var ws workspaceSummary
	var boardID *int64
	var boardName *string
	_, err = pgx.ForEachRow(rows, []any{&ws.ID, &ws.Name, &ws.Role, &boardID, &boardName}, func() error {
		if len(out) == 0 || out[len(out)-1].ID != ws.ID {
			ws.Boards = []boardRef{}
			out = append(out, ws)
		}
		if boardID != nil {
			last := &out[len(out)-1]
			last.Boards = append(last.Boards, boardRef{ID: *boardID, Name: *boardName, Lists: []listCount{}})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// Pointer diambil setelah semua slice selesai tumbuh.
	workspaces, boards := map[int64]*workspaceSummary{}, map[int64]*boardRef{}
	for i := range out {
		workspaces[out[i].ID] = &out[i]
		for j := range out[i].Boards {
			boards[out[i].Boards[j].ID] = &out[i].Boards[j]
		}
	}

	rows, err = tx.Query(ctx, `SELECT m.workspace_id, u.id, u.name FROM workspace_members me
		JOIN workspace_members m ON m.workspace_id = me.workspace_id
		JOIN users u ON u.id = m.user_id
		WHERE me.user_id = $1 ORDER BY u.name, u.id`, userID)
	if err != nil {
		return nil, err
	}
	var wsID int64
	var p boardPerson
	_, err = pgx.ForEachRow(rows, []any{&wsID, &p.ID, &p.Name}, func() error {
		workspaces[wsID].Members = append(workspaces[wsID].Members, p)
		return nil
	})
	if err != nil {
		return nil, err
	}

	// Aturan "selesai" (frontend sama): card di list paling kanan tidak terlambat, kecuali list itu satu-satunya.
	rows, err = tx.Query(ctx, `SELECT l.board_id, l.name, count(c.id),
			count(c.id) FILTER (WHERE c.due_date < $2::date AND (l.position < l.rightmost OR l.total = 1))
		FROM (SELECT l.*, max(l.position) OVER w AS rightmost, count(*) OVER w AS total
			FROM workspace_members m
			JOIN boards b ON b.workspace_id = m.workspace_id
			JOIN lists l ON l.board_id = b.id
			WHERE m.user_id = $1
			WINDOW w AS (PARTITION BY l.board_id)) l
		LEFT JOIN cards c ON c.list_id = l.id AND c.archived_at IS NULL
		GROUP BY l.board_id, l.id, l.name, l.position
		ORDER BY l.position, l.id`, userID, today)
	if err != nil {
		return nil, err
	}
	var id int64
	var l listCount
	var overdue int
	_, err = pgx.ForEachRow(rows, []any{&id, &l.Name, &l.CardCount, &overdue}, func() error {
		boards[id].Lists = append(boards[id].Lists, l)
		boards[id].OverdueCount += overdue
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, tx.Commit(ctx)
}

func (a *App) createWorkspace(w http.ResponseWriter, r *http.Request, u User) error {
	var in struct{ Name string }
	if err := readJSON(w, r, &in); err != nil {
		return err
	}
	name, err := cleanText(in.Name, "Nama", 1, 100)
	if err != nil {
		return err
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	ws := workspaceSummary{Name: name, Role: roleOwner, Boards: []boardRef{},
		Members: []boardPerson{{u.ID, u.Name}}}
	err = tx.QueryRow(ctx, `INSERT INTO workspaces (name, invite_token) VALUES ($1, $2) RETURNING id`,
		name, newInviteToken()).Scan(&ws.ID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`,
		ws.ID, u.ID, roleOwner); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, ws)
}

func (a *App) getWorkspace(w http.ResponseWriter, r *http.Request, u User) error {
	id, role, err := a.workspaceAccess(r, u)
	if err != nil {
		return err
	}
	ctx := r.Context()
	ws := workspaceDetail{ID: id, Role: role}
	var token string
	err = a.db.QueryRow(ctx, `SELECT name, invite_token FROM workspaces WHERE id = $1`, id).Scan(&ws.Name, &token)
	if err != nil {
		return err
	}
	if role == roleOwner {
		ws.InviteToken = token
	}
	rows, err := a.db.Query(ctx, `SELECT u.id, u.name, u.email, m.role FROM workspace_members m
		JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1
		ORDER BY m.role <> $2, u.name, u.id`, id, roleOwner)
	if err != nil {
		return err
	}
	ws.Members, err = pgx.CollectRows(rows, pgx.RowToStructByPos[member])
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, ws)
}

func (a *App) rotateInvite(w http.ResponseWriter, r *http.Request, u User) error {
	id, role, err := a.workspaceAccess(r, u)
	if err != nil {
		return err
	}
	if err := requireOwner(role); err != nil {
		return err
	}
	token := newInviteToken()
	if _, err := a.db.Exec(r.Context(), `UPDATE workspaces SET invite_token = $1 WHERE id = $2`, token, id); err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]string{"inviteToken": token})
}

func (a *App) getInvite(w http.ResponseWriter, r *http.Request, u User) error {
	token, err := inviteToken(r)
	if err != nil {
		return err
	}
	var out struct {
		WorkspaceID   int64  `json:"workspaceId"`
		WorkspaceName string `json:"workspaceName"`
		AlreadyMember bool   `json:"alreadyMember"`
	}
	err = a.db.QueryRow(r.Context(), `SELECT w.id, w.name,
		EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = w.id AND user_id = $2)
		FROM workspaces w WHERE w.invite_token = $1`, token, u.ID).
		Scan(&out.WorkspaceID, &out.WorkspaceName, &out.AlreadyMember)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}

// acceptInvite: FOR SHARE membuatnya menunggu rotasi token yang belum commit.
func (a *App) acceptInvite(w http.ResponseWriter, r *http.Request, u User) error {
	token, err := inviteToken(r)
	if err != nil {
		return err
	}
	var id int64
	var added bool
	err = a.db.QueryRow(r.Context(), `WITH ws AS (SELECT id FROM workspaces WHERE invite_token = $1 FOR SHARE),
		joined AS (INSERT INTO workspace_members (workspace_id, user_id, role)
			SELECT id, $2::bigint, $3::text FROM ws ON CONFLICT DO NOTHING RETURNING 1)
		SELECT id, EXISTS (SELECT 1 FROM joined) FROM ws`, token, u.ID, roleMember).Scan(&id, &added)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	if added {
		// Sudah tersimpan: gagal memberi sinyal tidak boleh menggagalkan request.
		boards, err := a.boardIDs(context.WithoutCancel(r.Context()), id)
		if err != nil {
			log.Printf("sinyal workspace %d: %v", id, err)
		}
		a.changedAll(boards)
	}
	return writeJSON(w, http.StatusOK, map[string]int64{"workspaceId": id})
}

func (a *App) deleteMember(w http.ResponseWriter, r *http.Request, u User) error {
	id, err := pathID(r, "id")
	if err != nil {
		return err
	}
	// userId yang tidak valid menjadi 0: tetap melewati urutan pemeriksaan di removeMember.
	target, _ := pathID(r, "userId")
	locked, err := a.removeMember(r.Context(), id, u.ID, target)
	if err != nil {
		return err
	}
	// Dibaca ulang setelah commit: board yang baru dibuat tidak ada di daftar yang dikunci.
	boards, err := a.boardIDs(context.WithoutCancel(r.Context()), id)
	if err != nil {
		log.Printf("sinyal workspace %d: %v", id, err)
		boards = locked
	}
	a.hub.kick(target, boards)
	a.changedAll(boards)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// removeMember mengembalikan ID board yang dikunci, cadangan untuk sinyal realtime.
// Urutan lock: board, lalu workspace_members, baru cards.
func (a *App) removeMember(ctx context.Context, workspaceID, callerID, targetID int64) ([]int64, error) {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	role, err := memberRole(ctx, tx, workspaceID, callerID)
	if err != nil {
		return nil, err
	}
	if targetID != callerID {
		if err := requireOwner(role); err != nil {
			return nil, err
		}
	} else if role == roleOwner {
		return nil, apiError{http.StatusBadRequest, "Owner tidak bisa keluar dari workspace"}
	}

	rows, err := tx.Query(ctx, `SELECT id FROM boards WHERE workspace_id = $1 ORDER BY id FOR UPDATE`, workspaceID)
	if err != nil {
		return nil, err
	}
	boardIDs, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
		workspaceID, targetID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, errNotFound
	}
	if _, err := tx.Exec(ctx, `DELETE FROM card_assignees ca USING cards c, lists l, boards b
		WHERE c.id = ca.card_id AND l.id = c.list_id AND b.id = l.board_id AND b.workspace_id = $1 AND ca.user_id = $2`,
		workspaceID, targetID); err != nil {
		return nil, err
	}
	return boardIDs, commit(ctx, tx)
}
