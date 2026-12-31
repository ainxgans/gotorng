package app

import (
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

type myCard struct {
	ID            int64   `json:"id"`
	Title         string  `json:"title"`
	Priority      *int    `json:"priority"`
	StartDate     *string `json:"startDate"`
	DueDate       *string `json:"dueDate"`
	ListName      string  `json:"listName"`
	BoardID       int64   `json:"boardId"`
	BoardName     string  `json:"boardName"`
	WorkspaceName string  `json:"workspaceName"`
}

// openCards: card $1 yang belum diarsipkan atau selesai. Aturan "selesai" sama dengan loadWorkspaces:
// list paling kanan, kecuali satu-satunya.
const openCards = `FROM card_assignees ca
	JOIN cards c ON c.id = ca.card_id AND c.archived_at IS NULL
	JOIN lists l ON l.id = c.list_id
	JOIN boards b ON b.id = l.board_id
	JOIN workspaces w ON w.id = b.workspace_id
	JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ca.user_id
	WHERE ca.user_id = $1
		AND (EXISTS (SELECT 1 FROM lists r WHERE r.board_id = b.id AND r.position > l.position)
			OR NOT EXISTS (SELECT 1 FROM lists o WHERE o.board_id = b.id AND o.id <> l.id))`

// myCards: card yang ditugaskan ke user di semua workspace, tanpa yang diarsipkan atau sudah selesai.
func (a *App) myCards(w http.ResponseWriter, r *http.Request, u User) error {
	rows, err := a.db.Query(r.Context(), `SELECT c.id, c.title, c.priority, to_char(c.start_date, 'YYYY-MM-DD'),
			to_char(c.due_date, 'YYYY-MM-DD'), l.name, b.id, b.name, w.name
		`+openCards+` ORDER BY c.due_date NULLS LAST, c.priority DESC NULLS LAST, c.id`, u.ID)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[myCard])
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}

type foundCard struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Snippet   string `json:"snippet"` // potongan deskripsi di sekitar kecocokan, kosong bila cocoknya di judul saja
	Archived  bool   `json:"archived"`
	ListName  string `json:"listName"`
	BoardID   int64  `json:"boardId"`
	BoardName string `json:"boardName"`
}

var likeEscape = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// ponytail: membaca semua card di workspace user; pasang index pg_trgm kalau card sudah puluhan ribu.
func (a *App) search(w http.ResponseWriter, r *http.Request, u User) error {
	q, err := cleanText(r.URL.Query().Get("q"), "Kata kunci", 2, 100)
	if err != nil {
		return err
	}
	rows, err := a.db.Query(r.Context(), `SELECT c.id, c.title,
			CASE WHEN c.description ILIKE $2
				THEN substr(c.description, greatest(1, strpos(lower(c.description), lower($3)) - 40), 140) ELSE '' END,
			c.archived_at IS NOT NULL, l.name, b.id, b.name
		FROM workspace_members m
		JOIN boards b ON b.workspace_id = m.workspace_id
		JOIN lists l ON l.board_id = b.id
		JOIN cards c ON c.list_id = l.id
		WHERE m.user_id = $1 AND NOT c.template AND (c.title ILIKE $2 OR c.description ILIKE $2)
		ORDER BY c.archived_at IS NOT NULL, NOT c.title ILIKE $2, c.id DESC LIMIT 30`,
		u.ID, "%"+likeEscape.Replace(q)+"%", q)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[foundCard])
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, out)
}
