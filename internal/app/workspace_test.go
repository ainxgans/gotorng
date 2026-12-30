package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func wsPath(id int64) string { return fmt.Sprintf("/api/workspaces/%d", id) }

func memberPath(ws, user int64) string { return fmt.Sprintf("%s/members/%d", wsPath(ws), user) }

func (ta *testApp) token(ws int64) string {
	ta.t.Helper()
	var s string
	ta.scan(&s, `SELECT invite_token FROM workspaces WHERE id = $1`, ws)
	return s
}

func (ta *testApp) scan(dst any, sql string, args ...any) {
	ta.t.Helper()
	if err := ta.db.QueryRow(context.Background(), sql, args...).Scan(dst); err != nil {
		ta.t.Fatalf("%s: %v", sql, err)
	}
}

func (ta *testApp) members(ws int64) (n int) {
	ta.t.Helper()
	ta.scan(&n, `SELECT count(*) FROM workspace_members WHERE workspace_id = $1`, ws)
	return n
}

// card menyisipkan board, list, dan card yang ditugaskan ke assignee.
func (ta *testApp) card(ws, assignee int64) (id int64) {
	ta.t.Helper()
	ta.scan(&id, `WITH b AS (INSERT INTO boards (workspace_id, name) VALUES ($1, 'B') RETURNING id),
		l AS (INSERT INTO lists (board_id, name, position) SELECT id, 'L', 0 FROM b RETURNING id)
		INSERT INTO cards (list_id, title, assignee_id, position) SELECT id, 'C', $2, 0 FROM l RETURNING id`, ws, assignee)
	return id
}

func (ta *testApp) assignee(card int64) (assignee *int64, version int) {
	ta.t.Helper()
	err := ta.db.QueryRow(context.Background(), `SELECT assignee_id, version FROM cards WHERE id = $1`, card).Scan(&assignee, &version)
	if err != nil {
		ta.t.Fatal(err)
	}
	return assignee, version
}

func expect(t *testing.T, c *testClient, method, path string, body any, want int) {
	t.Helper()
	if code := c.do(method, path, body, nil); code != want {
		t.Errorf("%s %s: status %d, mau %d", method, path, code, want)
	}
}

func getJSON(t *testing.T, c *testClient, method, path string, body any, want int) string {
	t.Helper()
	var raw json.RawMessage
	if code := c.do(method, path, body, &raw); code != want {
		t.Fatalf("%s %s: status %d, mau %d", method, path, code, want)
	}
	return string(raw)
}

func TestWorkspaceCreateAndList(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")

	if got := getJSON(t, ani, "GET", "/api/workspaces", nil, 200); got != `[]` {
		t.Errorf("daftar kosong = %s", got)
	}
	got := getJSON(t, ani, "POST", "/api/workspaces", map[string]string{"name": "  Satu  "}, 201)
	var first struct{ ID int64 }
	if err := json.Unmarshal([]byte(got), &first); err != nil {
		t.Fatal(err)
	}
	aniOnly := fmt.Sprintf(`"members":[{"id":%d,"name":"ani"}]`, ani.ID)
	if want := fmt.Sprintf(`{"id":%d,"name":"Satu","role":"owner","boards":[],%s}`, first.ID, aniOnly); got != want {
		t.Errorf("create = %s, mau %s", got, want)
	}
	second := ta.workspace(budi, ani)
	var b1, b2 int64
	ta.scan(&b1, `INSERT INTO boards (workspace_id, name) VALUES ($1, 'Z') RETURNING id`, first.ID)
	ta.scan(&b2, `INSERT INTO boards (workspace_id, name) VALUES ($1, 'A') RETURNING id`, first.ID)

	empty := `"lists":[],"overdueCount":0`
	want := fmt.Sprintf(`[{"id":%d,"name":"Satu","role":"owner","boards":[{"id":%d,"name":"Z",%s},{"id":%d,"name":"A",%s}],%s},`+
		`{"id":%d,"name":"Tim","role":"member","boards":[],"members":[{"id":%d,"name":"ani"},{"id":%d,"name":"budi"}]}]`,
		first.ID, b1, empty, b2, empty, aniOnly, second, ani.ID, budi.ID)
	if got := getJSON(t, ani, "GET", "/api/workspaces", nil, 200); got != want {
		t.Errorf("list = %s, mau %s", got, want)
	}

	for _, name := range []string{"   ", strings.Repeat("a", 101), "a\x00b"} {
		expect(t, ani, "POST", "/api/workspaces", map[string]string{"name": name}, 400)
	}
	expect(t, ta.client(), "GET", "/api/workspaces", nil, http.StatusUnauthorized)
}

func TestWorkspaceMembersOrder(t *testing.T) {
	ta := newTestApp(t)
	zaki, budi, ani := ta.user("zaki"), ta.user("budi"), ta.user("ani")
	ws := ta.workspace(zaki, budi, ani)

	want := fmt.Sprintf(`{"id":%d,"name":"Tim","role":"member","members":[`+
		`{"id":%d,"name":"zaki","email":"zaki@test.id","role":"owner"},`+
		`{"id":%d,"name":"ani","email":"ani@test.id","role":"member"},`+
		`{"id":%d,"name":"budi","email":"budi@test.id","role":"member"}]}`, ws, zaki.ID, ani.ID, budi.ID)
	if got := getJSON(t, budi, "GET", wsPath(ws), nil, 200); got != want {
		t.Errorf("detail = %s, mau %s", got, want)
	}
}

func TestInviteFlow(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani)
	path := "/api/invites/" + ta.token(ws)

	want := fmt.Sprintf(`{"workspaceId":%d,"workspaceName":"Tim","alreadyMember":false}`, ws)
	if got := getJSON(t, budi, "GET", path, nil, 200); got != want {
		t.Errorf("GET undangan = %s, mau %s", got, want)
	}
	if n := ta.members(ws); n != 1 {
		t.Fatalf("GET menambah anggota: %d", n)
	}
	if got, want := getJSON(t, budi, "POST", path, nil, 200), fmt.Sprintf(`{"workspaceId":%d}`, ws); got != want {
		t.Errorf("POST undangan = %s, mau %s", got, want)
	}
	var role string
	ta.scan(&role, `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, ws, budi.ID)
	if role != "member" {
		t.Errorf("role = %s", role)
	}
	if got := getJSON(t, budi, "GET", path, nil, 200); !strings.Contains(got, `"alreadyMember":true`) {
		t.Errorf("sesudah gabung = %s", got)
	}

	expect(t, ta.client(), "GET", path, nil, 401)
	expect(t, ta.client(), "POST", path, nil, 401)
	for _, bad := range []string{"tidakada", "AAAAAAAAAAAAAAAAAAAAAA", "%00", "%ff", strings.Repeat("a", 500)} {
		expect(t, budi, "GET", "/api/invites/"+bad, nil, 404)
		expect(t, budi, "POST", "/api/invites/"+bad, nil, 404)
	}
}

func TestInviteIdempotent(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani, budi)
	path := "/api/invites/" + ta.token(ws)

	expect(t, ani, "POST", path, nil, 200)
	expect(t, budi, "POST", path, nil, 200)
	var role string
	ta.scan(&role, `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, ws, ani.ID)
	if role != "owner" || ta.members(ws) != 2 {
		t.Errorf("role owner = %s, anggota = %d", role, ta.members(ws))
	}
}

func TestInviteConcurrentJoin(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	ws := ta.workspace(ani)
	url := ta.url + "/api/invites/" + ta.token(ws)
	budi := ta.user("budi")

	for range 10 {
		var wg sync.WaitGroup
		for range 2 {
			wg.Go(func() {
				res, err := budi.http.Post(url, "", nil)
				if err != nil {
					t.Error(err)
					return
				}
				res.Body.Close()
				if res.StatusCode != 200 {
					t.Errorf("status %d", res.StatusCode)
				}
			})
		}
		wg.Wait()
		if n := ta.members(ws); n != 2 {
			t.Fatalf("anggota = %d", n)
		}
		expect(t, budi, "DELETE", memberPath(ws, budi.ID), nil, 204)
	}
}

func TestInviteTokenOwnerOnly(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani, budi)

	if got := getJSON(t, ani, "GET", wsPath(ws), nil, 200); !strings.Contains(got, `"inviteToken":"`+ta.token(ws)+`"`) {
		t.Errorf("owner tidak melihat token: %s", got)
	}
	if got := getJSON(t, budi, "GET", wsPath(ws), nil, 200); strings.Contains(got, "inviteToken") {
		t.Errorf("member melihat token: %s", got)
	}
	before := ta.token(ws)
	got := getJSON(t, budi, "POST", wsPath(ws)+"/invite", nil, 403)
	if got != `{"error":"Hanya owner yang boleh melakukan ini"}` || ta.token(ws) != before {
		t.Errorf("rotate oleh member: %s", got)
	}
}

func TestRotateInvite(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani)
	old := ta.token(ws)

	var out struct{ InviteToken string }
	if code := ani.do("POST", wsPath(ws)+"/invite", nil, &out); code != 200 {
		t.Fatalf("rotate: %d", code)
	}
	if len(out.InviteToken) != 22 || out.InviteToken == old || out.InviteToken != ta.token(ws) {
		t.Fatalf("token baru %q, lama %q", out.InviteToken, old)
	}
	expect(t, budi, "GET", "/api/invites/"+old, nil, 404)
	expect(t, budi, "POST", "/api/invites/"+old, nil, 404)
	expect(t, budi, "GET", "/api/invites/"+out.InviteToken, nil, 200)
	if n := ta.members(ws); n != 1 {
		t.Errorf("anggota = %d", n)
	}
}

func TestWorkspaceOutsider(t *testing.T) {
	ta := newTestApp(t)
	ani, budi, caca := ta.user("ani"), ta.user("budi"), ta.user("caca")
	ws := ta.workspace(ani, budi)

	for _, id := range []string{fmt.Sprint(ws), "999999", "abc", "-1"} {
		expect(t, caca, "GET", "/api/workspaces/"+id, nil, 404)
		expect(t, caca, "POST", "/api/workspaces/"+id+"/invite", nil, 404)
		expect(t, caca, "DELETE", fmt.Sprintf("/api/workspaces/%s/members/%d", id, budi.ID), nil, 404)
	}
	expect(t, caca, "DELETE", memberPath(ws, caca.ID), nil, 404)
	if n := ta.members(ws); n != 2 {
		t.Errorf("anggota = %d", n)
	}
}

func TestRemoveMember(t *testing.T) {
	ta := newTestApp(t)
	ani, budi, caca, dodi := ta.user("ani"), ta.user("budi"), ta.user("caca"), ta.user("dodi")
	ws := ta.workspace(ani, budi, caca)

	expect(t, budi, "DELETE", memberPath(ws, caca.ID), nil, 403)
	expect(t, budi, "DELETE", memberPath(ws, ani.ID), nil, 403)
	expect(t, budi, "DELETE", memberPath(ws, dodi.ID), nil, 403)
	expect(t, budi, "DELETE", memberPath(ws, 999999), nil, 403)
	expect(t, ani, "DELETE", memberPath(ws, ani.ID), nil, 400)
	expect(t, ani, "DELETE", memberPath(ws, dodi.ID), nil, 404)
	expect(t, ani, "DELETE", wsPath(ws)+"/members/abc", nil, 404)
	if n := ta.members(ws); n != 3 {
		t.Fatalf("anggota = %d", n)
	}

	expect(t, ani, "DELETE", memberPath(ws, budi.ID), nil, 204)
	expect(t, budi, "GET", wsPath(ws), nil, 404)
	expect(t, caca, "DELETE", memberPath(ws, caca.ID), nil, 204)
	expect(t, caca, "GET", wsPath(ws), nil, 404)
	if n := ta.members(ws); n != 1 {
		t.Errorf("anggota = %d", n)
	}
}

func TestRemoveUnassigns(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws, other := ta.workspace(ani, budi), ta.workspace(ani, budi)
	mine, mine2 := ta.card(ws, budi.ID), ta.card(ws, budi.ID)
	owners, elsewhere := ta.card(ws, ani.ID), ta.card(other, budi.ID)

	expect(t, ani, "DELETE", memberPath(ws, budi.ID), nil, 204)

	for _, id := range []int64{mine, mine2} {
		if a, v := ta.assignee(id); a != nil || v != 2 {
			t.Errorf("card %d: assignee %v, version %d", id, a, v)
		}
	}
	for id, want := range map[int64]int64{owners: ani.ID, elsewhere: budi.ID} {
		if a, v := ta.assignee(id); !reflect.DeepEqual(a, &want) || v != 1 {
			t.Errorf("card %d ikut berubah: assignee %v, version %d", id, a, v)
		}
	}
}

// Urutan lock: selama baris board ditahan, baris keanggotaan belum boleh terkunci.
func TestRemoveLocksBoardsFirst(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	ws := ta.workspace(ani, budi)
	ta.card(ws, budi.ID)

	ctx := context.Background()
	tx, err := ta.db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT 1 FROM boards WHERE workspace_id = $1 FOR UPDATE`, ws); err != nil {
		t.Fatal(err)
	}

	done := make(chan int, 1)
	go func() {
		req, _ := http.NewRequest("DELETE", ta.url+memberPath(ws, budi.ID), nil)
		res, err := ani.http.Do(req)
		if err != nil {
			done <- 0
			return
		}
		res.Body.Close()
		done <- res.StatusCode
	}()

	select {
	case code := <-done:
		t.Fatalf("hapus anggota tidak menunggu lock board: %d", code)
	case <-time.After(300 * time.Millisecond):
	}
	if _, err := tx.Exec(ctx, `SELECT 1 FROM workspace_members WHERE workspace_id = $1 FOR UPDATE NOWAIT`, ws); err != nil {
		t.Fatalf("keanggotaan terkunci sebelum board: %v", err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if code := <-done; code != 204 {
		t.Errorf("status %d", code)
	}
}

func workspaces(t *testing.T, c *testClient, query string) []workspaceSummary {
	t.Helper()
	var out []workspaceSummary
	if code := c.do("GET", "/api/workspaces"+query, nil, &out); code != 200 {
		t.Fatalf("GET workspaces%s: %d", query, code)
	}
	return out
}

func (ta *testApp) dueCard(list int64, due any) {
	ta.t.Helper()
	id := ta.insertCard(list, "C")
	if _, err := ta.db.Exec(context.Background(), `UPDATE cards SET due_date = $2 WHERE id = $1`, id, due); err != nil {
		ta.t.Fatal(err)
	}
}

func TestWorkspaceSummary(t *testing.T) {
	ta := newTestApp(t)
	zaki, ani := ta.user("zaki"), ta.user("ani")
	ani2 := ta.client()
	var u User
	if code := ani2.do("POST", "/api/register", map[string]string{"email": "ani2@test.id", "name": "ani", "password": "rahasia123"}, &u); code != 201 {
		t.Fatalf("register: %d", code)
	}
	board := ta.board(zaki, ta.workspace(zaki, ani2, ani))
	a := ta.list(zaki, board, "A")
	ta.list(zaki, board, "B")
	c := ta.list(zaki, board, "C")
	expect(t, zaki, "POST", listPath(c)+"/move", map[string]any{"beforeListId": a}, 204)
	ta.insertCard(a, "1")
	ta.insertCard(a, "2")
	ta.insertCard(c, "3")

	got := getJSON(t, zaki, "GET", "/api/workspaces", nil, 200)
	for _, want := range []string{
		`"lists":[{"name":"C","cardCount":1},{"name":"A","cardCount":2},{"name":"B","cardCount":0}]`,
		fmt.Sprintf(`"members":[{"id":%d,"name":"ani"},{"id":%d,"name":"ani"},{"id":%d,"name":"zaki"}]`, ani.ID, u.ID, zaki.ID),
	} {
		if !strings.Contains(got, want) {
			t.Errorf("tidak ada %s di %s", want, got)
		}
	}
	if strings.Contains(got, "email") {
		t.Errorf("email bocor: %s", got)
	}
}

func TestOverdueCount(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	ws := ta.workspace(ani)
	board := ta.board(ani, ws)
	todo, done := ta.list(ani, board, "Todo"), ta.list(ani, board, "Done")
	single := ta.list(ani, ta.board(ani, ws), "Satu-satunya")
	for _, due := range []any{"2026-03-09", "2026-03-10", "2026-03-11", nil} {
		ta.dueCard(todo, due)
	}
	ta.dueCard(done, "2026-03-09")
	ta.dueCard(single, "2026-03-09")

	check := func(query string, first, second int) {
		t.Helper()
		b := workspaces(t, ani, query)[0].Boards
		if b[0].OverdueCount != first || b[1].OverdueCount != second {
			t.Errorf("%s: overdue = %d, %d; mau %d, %d", query, b[0].OverdueCount, b[1].OverdueCount, first, second)
		}
	}
	check("?today=2026-03-10", 1, 1)
	check("?today=2026-03-12", 3, 1)
	check("?today=2026-03-09", 0, 0)

	// List paling kanan ditentukan posisi, walau posisinya berlubang.
	if _, err := ta.db.Exec(context.Background(), `UPDATE lists SET position = 7 WHERE id = $1`, todo); err != nil {
		t.Fatal(err)
	}
	check("?today=2026-03-10", 1, 1)
	if _, err := ta.db.Exec(context.Background(), `UPDATE lists SET position = 9 WHERE id = $1`, done); err != nil {
		t.Fatal(err)
	}
	check("?today=2026-03-12", 3, 1)

	// Tanpa today dipakai tanggal server.
	ta.dueCard(todo, time.Now().AddDate(0, 0, -2).Format(time.DateOnly))
	ta.dueCard(todo, time.Now().AddDate(0, 0, 2).Format(time.DateOnly))
	now := workspaces(t, ani, "?today="+time.Now().Format(time.DateOnly))[0].Boards[0].OverdueCount
	check("", now, 1)
	check("?today=", now, 1)
}

func TestWorkspaceTodayInvalid(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	for _, today := range []string{"2026-02-30", "0000-01-01", "2026-1-1", "besok", "2026-01-01T00:00:00Z"} {
		expect(t, ani, "GET", "/api/workspaces?today="+today, nil, 400)
	}
}

func TestWorkspaceSummaryScope(t *testing.T) {
	ta := newTestApp(t)
	ani, budi := ta.user("ani"), ta.user("budi")
	mine, theirs := ta.workspace(ani), ta.workspace(budi)
	other := ta.workspace(ani, budi)
	for i, w := range []struct {
		c  *testClient
		ws int64
	}{{ani, mine}, {budi, theirs}, {ani, other}} {
		list := ta.list(w.c, ta.board(w.c, w.ws), "L")
		ta.list(w.c, ta.board(w.c, w.ws), "kosong")
		for range i + 1 {
			ta.dueCard(list, "2026-03-09")
		}
	}

	got := workspaces(t, ani, "?today=2026-03-10")
	if len(got) != 2 || got[0].ID != mine || got[1].ID != other {
		t.Fatalf("workspaces = %+v", got)
	}
	for i, want := range []struct{ cards, members int }{{1, 1}, {3, 2}} {
		w := got[i]
		if len(w.Members) != want.members || len(w.Boards) != 2 {
			t.Fatalf("workspace %d = %+v", i, w)
		}
		first, second := w.Boards[0], w.Boards[1]
		if !slices.Equal(first.Lists, []listCount{{"L", want.cards}}) || first.OverdueCount != want.cards {
			t.Errorf("workspace %d board 1 = %+v", i, first)
		}
		if !slices.Equal(second.Lists, []listCount{{"kosong", 0}}) || second.OverdueCount != 0 {
			t.Errorf("workspace %d board 2 = %+v", i, second)
		}
	}
}
