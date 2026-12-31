package app

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func boardPath(id int64) string { return fmt.Sprintf("/api/boards/%d", id) }

func listPath(id int64) string { return fmt.Sprintf("/api/lists/%d", id) }

// insertCard menaruh card paling bawah di list.
func (ta *testApp) insertCard(list int64, title string) (id int64) {
	ta.t.Helper()
	ta.scan(&id, `INSERT INTO cards (list_id, title, position)
		SELECT $1, $2, coalesce(max(position) + 1, 0) FROM cards WHERE list_id = $1 RETURNING id`, list, title)
	return id
}

func listNames(t *testing.T, c *testClient, board int64) []string {
	t.Helper()
	var v boardView
	if code := c.do("GET", boardPath(board), nil, &v); code != 200 {
		t.Fatalf("GET board: %d", code)
	}
	names := []string{}
	for _, l := range v.Lists {
		names = append(names, l.Name)
	}
	return names
}

func TestBoardCRUD(t *testing.T) {
	ta := newTestApp(t)
	owner, mem := ta.user("zaki"), ta.user("ani")
	ws := ta.workspace(owner, mem)

	got := getJSON(t, mem, "POST", wsPath(ws)+"/boards", map[string]string{"name": "  Sprint  "}, 201)
	var b boardRef
	if err := json.Unmarshal([]byte(got), &b); err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf(`{"id":%d,"name":"Sprint","lists":[],"overdueCount":0}`, b.ID); got != want {
		t.Errorf("buat = %s, mau %s", got, want)
	}

	members := fmt.Sprintf(`"members":[{"id":%d,"name":"ani"},{"id":%d,"name":"zaki"}]`, mem.ID, owner.ID)
	want := fmt.Sprintf(`{"id":%d,"name":"Sprint","workspaceId":%d,"workspaceName":"Tim","role":"member",%s,"labels":[],"templates":[],"lists":[]}`, b.ID, ws, members)
	if got := getJSON(t, mem, "GET", boardPath(b.ID), nil, 200); got != want {
		t.Errorf("board kosong = %s, mau %s", got, want)
	}

	got = getJSON(t, mem, "POST", boardPath(b.ID)+"/lists", map[string]string{"name": " Todo "}, 201)
	var l boardList
	if err := json.Unmarshal([]byte(got), &l); err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf(`{"id":%d,"name":"Todo","cards":[]}`, l.ID); got != want {
		t.Errorf("buat list = %s, mau %s", got, want)
	}
	done := ta.list(mem, b.ID, "Done")

	c1, c2 := ta.insertCard(l.ID, "satu"), ta.insertCard(l.ID, "dua")
	if _, err := ta.db.Exec(context.Background(), `WITH x AS (INSERT INTO card_assignees VALUES ($1, $2))
		UPDATE cards SET due_date = '2027-01-05' WHERE id = $1`, c2, mem.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := ta.db.Exec(context.Background(), `UPDATE cards SET position = 1 - position WHERE list_id = $1`, l.ID); err != nil {
		t.Fatal(err)
	}
	expect(t, mem, "PATCH", boardPath(b.ID), map[string]string{"name": "Rilis"}, 204)
	expect(t, mem, "PATCH", listPath(l.ID), map[string]string{"name": "Antre"}, 204)

	want = fmt.Sprintf(`{"id":%d,"name":"Rilis","workspaceId":%d,"workspaceName":"Tim","role":"owner",%s,"labels":[],"templates":[],"lists":[`+
		`{"id":%d,"name":"Antre","cards":[{"id":%d,"title":"dua","assigneeIds":[%d],"labelIds":[],"priority":null,"startDate":null,"dueDate":"2027-01-05",`+
		`"coverId":null,"commentCount":0,"attachmentCount":0,"checkDone":0,"checkTotal":0,"hasDescription":false,"repeat":null},`+
		`{"id":%d,"title":"satu","assigneeIds":[],"labelIds":[],"priority":null,"startDate":null,"dueDate":null,`+
		`"coverId":null,"commentCount":0,"attachmentCount":0,"checkDone":0,"checkTotal":0,"hasDescription":false,"repeat":null}]},`+
		`{"id":%d,"name":"Done","cards":[]}]}`, b.ID, ws, members, l.ID, c2, mem.ID, c1, done)
	if got := getJSON(t, owner, "GET", boardPath(b.ID), nil, 200); got != want {
		t.Errorf("board = %s\nmau %s", got, want)
	}

	for _, name := range []string{" ", strings.Repeat("a", 101), "a\x00b"} {
		body := map[string]string{"name": name}
		expect(t, mem, "POST", wsPath(ws)+"/boards", body, 400)
		expect(t, mem, "PATCH", boardPath(b.ID), body, 400)
		expect(t, mem, "POST", boardPath(b.ID)+"/lists", body, 400)
		expect(t, mem, "PATCH", listPath(l.ID), body, 400)
	}

	expect(t, mem, "DELETE", boardPath(b.ID), nil, 403)
	expect(t, owner, "DELETE", boardPath(b.ID), nil, 204)
	expect(t, owner, "GET", boardPath(b.ID), nil, 404)
	expect(t, owner, "DELETE", boardPath(b.ID), nil, 404)
}

func TestBoardOutsider(t *testing.T) {
	ta := newTestApp(t)
	owner, out := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(owner)
	ta.workspace(out)
	board := ta.board(owner, ws)
	list := ta.list(owner, board, "A")
	name := map[string]string{"name": "X"}

	endpoints := []struct {
		method, path string
		body         any
	}{
		{"POST", wsPath(ws) + "/boards", name},
		{"GET", boardPath(board), nil},
		{"PATCH", boardPath(board), name},
		{"DELETE", boardPath(board), nil},
		{"POST", boardPath(board) + "/lists", name},
		{"PATCH", listPath(list), name},
		{"POST", listPath(list) + "/move", map[string]any{"beforeListId": nil}},
		{"DELETE", listPath(list), nil},
	}
	anon := ta.client()
	for _, e := range endpoints {
		expect(t, out, e.method, e.path, e.body, 404)
		expect(t, anon, e.method, e.path, e.body, 401)
	}
	if got := listNames(t, owner, board); !slices.Equal(got, []string{"A"}) {
		t.Errorf("list = %v", got)
	}
}

func TestListOrder(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	ws := ta.workspace(ani)
	board := ta.board(ani, ws)
	a, b, c := ta.list(ani, board, "A"), ta.list(ani, board, "B"), ta.list(ani, board, "C")
	other := ta.list(ani, ta.board(ani, ws), "lain")

	move := func(id int64, before any, want ...string) {
		t.Helper()
		expect(t, ani, "POST", listPath(id)+"/move", map[string]any{"beforeListId": before}, 204)
		if got := listNames(t, ani, board); !slices.Equal(got, want) {
			t.Errorf("pindah %d sebelum %v: %v, mau %v", id, before, got, want)
		}
	}
	move(c, a, "C", "A", "B")
	move(c, nil, "A", "B", "C")
	move(b, b, "A", "B", "C")
	move(a, other, "B", "C", "A")
	move(b, int64(999999), "C", "A", "B")

	expect(t, ani, "DELETE", listPath(a), nil, 204)
	ta.list(ani, board, "D")
	if got := listNames(t, ani, board); !slices.Equal(got, []string{"C", "B", "D"}) {
		t.Errorf("setelah hapus dan tambah: %v", got)
	}
}

func TestDeleteListNotEmpty(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))
	list := ta.list(ani, board, "A")
	card := ta.insertCard(list, "C")

	got := getJSON(t, ani, "DELETE", listPath(list), nil, 409)
	if want := `{"error":"Kosongkan list ini dulu sebelum menghapusnya"}`; got != want {
		t.Errorf("error = %s", got)
	}
	if got := listNames(t, ani, board); !slices.Equal(got, []string{"A"}) {
		t.Errorf("list = %v", got)
	}
	if _, err := ta.db.Exec(context.Background(), `DELETE FROM cards WHERE id = $1`, card); err != nil {
		t.Fatal(err)
	}
	expect(t, ani, "DELETE", listPath(list), nil, 204)
	expect(t, ani, "DELETE", listPath(list), nil, 404)
}

func TestListConcurrentCreate(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))

	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			expect(t, ani, "POST", boardPath(board)+"/lists", map[string]string{"name": "L"}, 201)
		})
	}
	wg.Wait()
	var n int
	ta.scan(&n, `SELECT count(DISTINCT position) FROM lists WHERE board_id = $1 AND position BETWEEN 0 AND 9`, board)
	if n != 10 {
		t.Errorf("posisi unik = %d, mau 10", n)
	}
}

// whileBoardLocked mengunci board, menjalankan change, lalu commit setelah request terbukti menunggu lock.
func (ta *testApp) whileBoardLocked(board int64, request func(), change string, args ...any) {
	ta.t.Helper()
	ctx := context.Background()
	tx, err := ta.db.Begin(ctx)
	if err != nil {
		ta.t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT id FROM boards WHERE id = $1 FOR UPDATE`, board); err != nil {
		ta.t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, change, args...); err != nil {
		ta.t.Fatal(err)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		request()
	}()
	for waiting, deadline := false, time.Now().Add(5*time.Second); !waiting; time.Sleep(5 * time.Millisecond) {
		ta.scan(&waiting, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock')`)
		if time.Now().After(deadline) {
			ta.t.Fatal("request tidak menunggu lock board")
		}
	}
	if err := tx.Commit(ctx); err != nil {
		ta.t.Fatal(err)
	}
	<-done
}

// List lolos pemeriksaan akses, lalu dihapus selagi request menunggu lock board.
func TestListDeletedWhileWaiting(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))

	for _, e := range []struct {
		method, suffix string
		body           any
	}{
		{"PATCH", "", map[string]string{"name": "X"}},
		{"POST", "/move", map[string]any{"beforeListId": nil}},
		{"DELETE", "", nil},
	} {
		list := ta.list(ani, board, "A")
		ta.whileBoardLocked(board, func() {
			expect(t, ani, e.method, listPath(list)+e.suffix, e.body, 404)
		}, `DELETE FROM lists WHERE id = $1`, list)
	}
}

// Anggota lolos pemeriksaan akses, lalu dikeluarkan selagi request menunggu lock board.
func TestMemberRemovedWhileWaiting(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani, budi)
	board := ta.board(ani, ws)
	list := ta.list(ani, board, "A")

	for _, e := range []struct {
		method, path string
		body         any
	}{
		{"PATCH", boardPath(board), map[string]string{"name": "X"}},
		{"POST", boardPath(board) + "/lists", map[string]string{"name": "X"}},
		{"PATCH", listPath(list), map[string]string{"name": "X"}},
	} {
		if _, err := ta.db.Exec(context.Background(), `INSERT INTO workspace_members (workspace_id, user_id, role)
			VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING`, ws, budi.ID); err != nil {
			t.Fatal(err)
		}
		ta.whileBoardLocked(board, func() {
			expect(t, budi, e.method, e.path, e.body, 404)
		}, `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, ws, budi.ID)
	}

	var got string
	ta.scan(&got, `SELECT b.name || ':' || string_agg(l.name, ',') FROM boards b JOIN lists l ON l.board_id = b.id GROUP BY b.id`)
	if got != "Papan:A" {
		t.Errorf("isi = %s, mau Papan:A", got)
	}
}

func TestCardAccessAndActivity(t *testing.T) {
	ta := newTestApp(t)
	ani, out := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani)
	board := ta.board(ani, ws)
	card := ta.insertCard(ta.list(ani, board, "A"), "C")
	ctx := context.Background()

	got, err := cardAccess(ctx, ta.db, card, ani.ID)
	if want := (access{ws, board, roleOwner}); err != nil || got != want {
		t.Errorf("cardAccess = %+v, %v", got, err)
	}
	if _, err := cardAccess(ctx, ta.db, card, out.ID); err != errNotFound {
		t.Errorf("orang luar: %v", err)
	}

	if _, err := ta.app.loadBoard(ctx, board, out.ID); err != errNotFound {
		t.Errorf("loadBoard orang luar: %v", err)
	}

	err = ta.app.boardTx(ctx, board, ani.ID, func(tx pgx.Tx) error {
		if err := logActivity(ctx, tx, board, &card, ani.ID, "moved", map[string]any{"to": "B"}); err != nil {
			return err
		}
		return logActivity(ctx, tx, board, nil, ani.ID, "deleted", nil)
	})
	if err != nil {
		t.Fatal(err)
	}
	var data string
	ta.scan(&data, `SELECT string_agg(data::text, ' ' ORDER BY id) FROM activities WHERE board_id = $1`, board)
	if data != `{"to": "B"} {}` {
		t.Errorf("data = %s", data)
	}
}

func TestBoardCardSummary(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))
	list := ta.list(ani, board, "A")
	plain, busy := ta.insertCard(list, "polos"), ta.insertCard(list, "ramai")
	if _, err := ta.db.Exec(context.Background(), `UPDATE cards SET description = 'isi' WHERE id = $1`, busy); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{"satu", "dua"} {
		expect(t, ani, "POST", fmt.Sprintf("/api/cards/%d/comments", busy), map[string]string{"body": body}, 201)
	}

	var v boardView
	if code := ani.do("GET", boardPath(board), nil, &v); code != 200 {
		t.Fatalf("GET board: %d", code)
	}
	want := []boardCard{
		{ID: plain, Title: "polos", AssigneeIDs: []int64{}, LabelIDs: []int64{}},
		{ID: busy, Title: "ramai", AssigneeIDs: []int64{}, LabelIDs: []int64{}, CommentCount: 2, HasDescription: true},
	}
	if len(v.Lists) != 1 || !reflect.DeepEqual(v.Lists[0].Cards, want) {
		t.Errorf("lists = %+v, mau cards %+v", v.Lists, want)
	}
}

// Klien yang putus sebelum commit tidak boleh meninggalkan perubahan tanpa sinyal.
func TestCommitSurvivesDisconnect(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))
	s := ta.app.hub.subscribe(board, User{ID: ani.ID})
	defer ta.app.hub.unsubscribe(s)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	err := ta.app.boardTx(ctx, board, ani.ID, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `UPDATE boards SET name = 'Baru' WHERE id = $1`, board)
		cancel()
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	var name string
	ta.scan(&name, `SELECT name FROM boards WHERE id = $1`, board)
	if name != "Baru" || len(s.changed) != 1 {
		t.Fatalf("nama %q, sinyal %d", name, len(s.changed))
	}
}
