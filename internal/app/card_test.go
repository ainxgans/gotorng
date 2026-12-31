package app

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func cardPath(id int64) string { return fmt.Sprintf("/api/cards/%d", id) }

type cardBoard struct {
	*testApp
	ani             *testClient
	ws, board, a, b int64
}

func newCardBoard(t *testing.T) cardBoard {
	ta := newTestApp(t)
	ani := ta.user("ani")
	ws := ta.workspace(ani)
	board := ta.board(ani, ws)
	return cardBoard{ta, ani, ws, board, ta.list(ani, board, "A"), ta.list(ani, board, "B")}
}

func (ta *testApp) newCard(c *testClient, list int64, title string) int64 {
	ta.t.Helper()
	var out Card
	if code := c.do("POST", listPath(list)+"/cards", map[string]string{"title": title}, &out); code != 201 {
		ta.t.Fatalf("buat card: %d", code)
	}
	return out.ID
}

func (ta *testApp) getCard(c *testClient, id int64) (out cardDetail) {
	ta.t.Helper()
	if code := c.do("GET", cardPath(id), nil, &out); code != 200 {
		ta.t.Fatalf("GET card: %d", code)
	}
	return out
}

// cardTitles mengembalikan judul card per list, urut seperti di board.
func (ta *testApp) cardTitles(c *testClient, board int64) []string {
	ta.t.Helper()
	var v boardView
	if code := c.do("GET", boardPath(board), nil, &v); code != 200 {
		ta.t.Fatalf("GET board: %d", code)
	}
	out := []string{}
	for _, l := range v.Lists {
		titles := []string{}
		for _, card := range l.Cards {
			titles = append(titles, card.Title)
		}
		out = append(out, strings.Join(titles, ","))
	}
	return out
}

func (ta *testApp) move(c *testClient, card, list int64, before any, want int) {
	ta.t.Helper()
	expect(ta.t, c, "POST", cardPath(card)+"/move", map[string]any{"listId": list, "beforeCardId": before}, want)
}

func edit(version int, title string) map[string]any {
	return map[string]any{"version": version, "title": title, "description": "",
		"priority": nil, "startDate": nil, "dueDate": nil}
}

func TestCardCreateAndGet(t *testing.T) {
	cb := newCardBoard(t)
	got := getJSON(t, cb.ani, "POST", listPath(cb.a)+"/cards", map[string]string{"title": "  Satu  "}, 201)
	var c Card
	if err := json.Unmarshal([]byte(got), &c); err != nil {
		t.Fatal(err)
	}
	card := fmt.Sprintf(`{"id":%d,"boardId":%d,"listId":%d,"title":"Satu","description":"","priority":null,"startDate":null,"dueDate":null,"coverId":null,"archived":false,"template":false,"repeat":null,"version":1}`,
		c.ID, cb.board, cb.a)
	if got != card {
		t.Errorf("buat = %s, mau %s", got, card)
	}

	d := cb.getCard(cb.ani, c.ID)
	if len(d.Activities) != 1 {
		t.Fatalf("aktivitas = %+v", d.Activities)
	}
	act := d.Activities[0]
	got = getJSON(t, cb.ani, "GET", cardPath(c.ID), nil, 200)
	want := fmt.Sprintf(`{"card":%s,"assigneeIds":[],"labelIds":[],"checklist":[],"attachments":[],"comments":[],"activities":[{"id":%d,"kind":"card_created","data":{"title":"Satu"},"userName":"ani","createdAt":"%s"}]}`,
		card, act.ID, act.CreatedAt.Format(time.RFC3339Nano))
	if got != want {
		t.Errorf("detail = %s\nmau %s", got, want)
	}

	cb.newCard(cb.ani, cb.a, "Dua")
	if got := cb.cardTitles(cb.ani, cb.board); !slices.Equal(got, []string{"Satu,Dua", ""}) {
		t.Errorf("urutan = %q", got)
	}
	for _, title := range []string{" ", strings.Repeat("a", 201), "a\x00b"} {
		expect(t, cb.ani, "POST", listPath(cb.a)+"/cards", map[string]string{"title": title}, 400)
	}

	for i := range 60 {
		expect(t, cb.ani, "PATCH", cardPath(c.ID), edit(i+1, fmt.Sprint(i)), 200)
	}
	acts := cb.getCard(cb.ani, c.ID).Activities
	if len(acts) != 50 || !slices.IsSortedFunc(acts, func(a, b cardActivity) int { return int(b.ID - a.ID) }) {
		t.Errorf("aktivitas: %d, harus 50 terbaru dulu", len(acts))
	}
}

// Urutan riwayat mengikuti ID, bukan jam transaksi dimulai.
func TestActivityOrder(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	expect(t, cb.ani, "PATCH", cardPath(card), edit(1, "2"), 200)
	if _, err := cb.db.Exec(context.Background(), `UPDATE activities SET created_at = now() + interval '1 hour'
		WHERE kind = 'card_created'`); err != nil {
		t.Fatal(err)
	}
	if acts := cb.getCard(cb.ani, card).Activities; len(acts) != 2 || acts[0].Kind != "card_updated" {
		t.Errorf("aktivitas = %+v", acts)
	}
}

// UPDATE yang tidak mengenai baris apa pun tidak boleh dilaporkan berhasil.
func TestEditNotSaved(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "awal")
	if _, err := cb.db.Exec(context.Background(), `CREATE FUNCTION skip() RETURNS trigger LANGUAGE plpgsql
		AS 'BEGIN RETURN NULL; END';
		CREATE TRIGGER skip BEFORE UPDATE ON cards FOR EACH ROW EXECUTE FUNCTION skip()`); err != nil {
		t.Fatal(err)
	}
	got := getJSON(t, cb.ani, "PATCH", cardPath(card), edit(1, "baru"), 409)
	if !strings.Contains(got, `"title":"awal"`) || !strings.Contains(got, `"version":1`) {
		t.Errorf("409 = %s", got)
	}
	if n := len(cb.getCard(cb.ani, card).Activities); n != 1 {
		t.Errorf("aktivitas = %d, mau 1", n)
	}
}

// Pembuat lolos pemeriksaan akses, lalu dikeluarkan sebelum board tersimpan.
func TestCreateBoardRemovedMember(t *testing.T) {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	cb.whileBoardLocked(cb.board, func() {
		expect(t, budi, "POST", wsPath(cb.ws)+"/boards", map[string]string{"name": "X"}, 404)
	}, `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, cb.ws, budi.ID)
	var n int
	cb.scan(&n, `SELECT count(*) FROM boards`)
	if n != 1 {
		t.Errorf("board = %d, mau 1", n)
	}
}

func TestDescriptionIndent(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	body := edit(1, "  judul  ")
	body["description"] = " \n\r\n\t\n    kode\n  lanjut \n\n "
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
	if got := cb.getCard(cb.ani, card).Card; got.Description != "    kode\n  lanjut" || got.Title != "judul" {
		t.Errorf("title %q, description %q", got.Title, got.Description)
	}
	body = edit(2, "x")
	body["description"] = " \n\t "
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
	if got := cb.getCard(cb.ani, card).Card.Description; got != "" {
		t.Errorf("description = %q", got)
	}
}

func TestMoveCard(t *testing.T) {
	cb := newCardBoard(t)
	one, two, three := cb.newCard(cb.ani, cb.a, "1"), cb.newCard(cb.ani, cb.a, "2"), cb.newCard(cb.ani, cb.a, "3")
	four := cb.newCard(cb.ani, cb.b, "4")

	check := func(step string, want ...string) {
		t.Helper()
		if got := cb.cardTitles(cb.ani, cb.board); !slices.Equal(got, want) {
			t.Errorf("%s: %q, mau %q", step, got, want)
		}
	}
	cb.move(cb.ani, two, cb.b, four, 204)
	check("antar-list sebelum acuan", "1,3", "2,4")
	var positions string
	cb.scan(&positions, `SELECT string_agg(list_id || ':' || title || '=' || position, ' ' ORDER BY list_id, position) FROM cards`)
	if want := fmt.Sprintf("%[1]d:1=0 %[1]d:3=1 %[2]d:2=0 %[2]d:4=1", cb.a, cb.b); positions != want {
		t.Errorf("posisi = %q, mau %q", positions, want)
	}
	cb.move(cb.ani, one, cb.a, nil, 204)
	check("ke bawah", "3,1", "2,4")
	cb.move(cb.ani, three, cb.b, one, 204)
	check("acuan di list lain", "1", "2,4,3")
	cb.move(cb.ani, one, cb.b, int64(999999), 204)
	check("acuan tidak ada", "", "2,4,3,1")
	cb.move(cb.ani, one, cb.b, two, 204)
	check("dalam list", "", "1,2,4,3")

	expect(t, cb.ani, "POST", cardPath(one)+"/move", map[string]any{"beforeCardId": nil}, 400)
	cb.move(cb.ani, one, 999999, nil, 404)
}

func TestMoveOntoSelf(t *testing.T) {
	cb := newCardBoard(t)
	cb.newCard(cb.ani, cb.a, "1")
	two := cb.newCard(cb.ani, cb.a, "2")
	cb.newCard(cb.ani, cb.a, "3")

	cb.move(cb.ani, two, cb.a, two, 204)
	if got := cb.cardTitles(cb.ani, cb.board); !slices.Equal(got, []string{"1,2,3", ""}) {
		t.Errorf("urutan = %q", got)
	}
}

func TestMoveOtherBoard(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	other := cb.list(cb.ani, cb.testApp.board(cb.ani, cb.ws), "lain")

	cb.move(cb.ani, card, other, nil, 404)
	if got := cb.getCard(cb.ani, card).Card.ListID; got != cb.a {
		t.Errorf("list = %d, mau %d", got, cb.a)
	}
}

func TestMoveActivity(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	cb.newCard(cb.ani, cb.a, "2")

	cb.move(cb.ani, card, cb.a, nil, 204)
	cb.move(cb.ani, card, cb.b, nil, 204)

	d := cb.getCard(cb.ani, card)
	kinds := []string{}
	for _, a := range d.Activities {
		kinds = append(kinds, a.Kind+" "+string(a.Data))
	}
	want := []string{`card_moved {"to":"B","from":"A"}`, `card_created {"title":"1"}`}
	if !slices.Equal(kinds, want) {
		t.Errorf("aktivitas = %q, mau %q", kinds, want)
	}
	if d.Card.Version != 1 {
		t.Errorf("version = %d, mau 1", d.Card.Version)
	}
}

func TestConcurrentMoves(t *testing.T) {
	cb := newCardBoard(t)
	lists := []int64{cb.a, cb.b, cb.list(cb.ani, cb.board, "C")}
	var cards []int64
	for i := range 30 {
		cards = append(cards, cb.newCard(cb.ani, lists[i%3], fmt.Sprint(i)))
	}
	pick := func() int64 { return cards[rand.IntN(len(cards))] }

	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			for range 25 {
				var before any
				if rand.IntN(4) > 0 {
					before = pick()
				}
				cb.move(cb.ani, pick(), lists[rand.IntN(3)], before, 204)
			}
		})
	}
	for range 5 {
		wg.Go(func() {
			for range 20 {
				path := cardPath(pick())
				var d cardDetail
				if code := cb.ani.do("GET", path, nil, &d); code != 200 {
					t.Errorf("GET %s: %d", path, code)
					continue
				}
				if code := cb.ani.do("PATCH", path, edit(d.Card.Version, "x"), nil); code != 200 && code != 409 {
					t.Errorf("PATCH %s: %d", path, code)
				}
			}
		})
	}
	wg.Wait()

	var total, bad int
	cb.scan(&total, `SELECT count(*) FROM cards`)
	cb.scan(&bad, `SELECT count(*) FROM (SELECT list_id FROM cards GROUP BY list_id
		HAVING min(position) <> 0 OR max(position) <> count(*) - 1 OR count(DISTINCT position) <> count(*)) x`)
	if total != 30 || bad != 0 {
		t.Errorf("jumlah card = %d, list berposisi rusak = %d", total, bad)
	}
}

func TestStaleEdit(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "awal")

	first := map[string]any{"version": 1, "title": " pertama ", "description": "isi",
		"priority": 3, "startDate": "2027-01-05", "dueDate": "2027-01-05"}
	got := getJSON(t, cb.ani, "PATCH", cardPath(card), first, 200)
	saved := fmt.Sprintf(`{"id":%d,"boardId":%d,"listId":%d,"title":"pertama","description":"isi","priority":3,"startDate":"2027-01-05","dueDate":"2027-01-05","coverId":null,"archived":false,"template":false,"repeat":null,"version":2}`,
		card, cb.board, cb.a)
	if got != saved {
		t.Errorf("edit = %s, mau %s", got, saved)
	}
	stale := `{"card":` + saved + `,"error":"Card sudah diubah orang lain"}`
	if got := getJSON(t, cb.ani, "PATCH", cardPath(card), edit(1, "kedua"), 409); got != stale {
		t.Errorf("basi = %s, mau %s", got, stale)
	}
}

func TestEditActivity(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")

	expect(t, cb.ani, "PATCH", cardPath(card), edit(1, "1"), 200)
	all := map[string]any{"version": 2, "title": "dua", "description": "d", "priority": 1, "startDate": "2027-01-01", "dueDate": "2027-01-05"}
	expect(t, cb.ani, "PATCH", cardPath(card), all, 200)
	all["version"], all["title"] = 3, "tiga"
	expect(t, cb.ani, "PATCH", cardPath(card), all, 200)

	d := cb.getCard(cb.ani, card)
	got := []string{}
	for _, a := range d.Activities {
		got = append(got, a.Kind+" "+string(a.Data))
	}
	want := []string{`card_updated {"fields":["title"]}`,
		`card_updated {"fields":["title","description","priority","startDate","dueDate"]}`, `card_created {"title":"1"}`}
	if !slices.Equal(got, want) {
		t.Errorf("aktivitas = %q, mau %q", got, want)
	}
	if d.Card.Version != 4 {
		t.Errorf("version = %d, mau 4", d.Card.Version)
	}
}

func TestConcurrentEdits(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")

	var ok, stale atomic.Int32
	var wg sync.WaitGroup
	for i := range 10 {
		wg.Go(func() {
			switch code := cb.ani.do("PATCH", cardPath(card), edit(1, fmt.Sprint("edit ", i)), nil); code {
			case 200:
				ok.Add(1)
			case 409:
				stale.Add(1)
			default:
				t.Errorf("status %d", code)
			}
		})
	}
	wg.Wait()
	if ok.Load() != 1 || stale.Load() != 9 {
		t.Errorf("200 = %d, 409 = %d", ok.Load(), stale.Load())
	}
}

func TestEditValidation(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")

	for field, values := range map[string][]any{
		"title":       {" ", strings.Repeat("a", 201), "a\x00b", nil},
		"description": {strings.Repeat("a", 20001), "a\x00b", nil},
		"dueDate":     {"2026-02-30", "0000-01-01", "2026-1-5", "", 5},
		"startDate":   {"2026-02-30", ""},
		"priority":    {0, 5, "1"},
		"version":     {nil, "1"},
	} {
		for _, v := range values {
			body := edit(1, "x")
			body[field] = v
			expect(t, cb.ani, "PATCH", cardPath(card), body, 400)
		}
		body := edit(1, "x")
		delete(body, field)
		expect(t, cb.ani, "PATCH", cardPath(card), body, 400)
	}
	if got := cb.getCard(cb.ani, card).Card; got.Version != 1 || got.Title != "1" {
		t.Errorf("card berubah: %+v", got)
	}

	body := edit(1, "x")
	body["startDate"], body["dueDate"] = "2027-01-06", "2027-01-05"
	expect(t, cb.ani, "PATCH", cardPath(card), body, 400)

	body = edit(1, strings.Repeat("é", 200))
	body["description"] = strings.Repeat("é", 20000)
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
}

func TestAssignNonMember(t *testing.T) {
	cb := newCardBoard(t)
	budi, out := cb.user("budi"), cb.user("cici")
	cb.workspaceJoin(cb.ws, budi)
	card := cb.newCard(cb.ani, cb.a, "1")
	assign := func(user int64) string { return fmt.Sprintf("%s/assignees/%d", cardPath(card), user) }

	expect(t, cb.ani, "PUT", assign(out.ID), nil, 400)
	expect(t, cb.ani, "PUT", assign(999999), nil, 400)
	// budi dikeluarkan selagi penugasan menunggu lock board.
	cb.whileBoardLocked(cb.board, func() {
		expect(t, cb.ani, "PUT", assign(budi.ID), nil, 400)
	}, `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, cb.ws, budi.ID)

	if got := cb.assignees(card); len(got) != 0 {
		t.Errorf("assignee = %v", got)
	}
}

func TestEditDeletedCard(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "hilang")

	expect(t, cb.ani, "DELETE", cardPath(card), nil, 204)
	expect(t, cb.ani, "PATCH", cardPath(card), edit(1, "x"), 404)
	expect(t, cb.ani, "DELETE", cardPath(card), nil, 404)

	var got string
	cb.scan(&got, `SELECT string_agg(kind || ' ' || (data->>'title') || ' ' || (card_id IS NULL), ';' ORDER BY id)
		FROM activities WHERE board_id = $1`, cb.board)
	if want := "card_created hilang true;card_deleted hilang true"; got != want {
		t.Errorf("aktivitas = %q, mau %q", got, want)
	}
}

func TestCardDeletedWhileWaiting(t *testing.T) {
	cb := newCardBoard(t)
	for _, e := range []struct {
		method, suffix string
		body           any
	}{
		{"PATCH", "", edit(1, "x")},
		{"POST", "/move", map[string]any{"listId": cb.b}},
		{"DELETE", "", nil},
	} {
		card := cb.newCard(cb.ani, cb.a, "1")
		cb.whileBoardLocked(cb.board, func() {
			expect(t, cb.ani, e.method, cardPath(card)+e.suffix, e.body, 404)
		}, `DELETE FROM cards WHERE id = $1`, card)
	}
	list := cb.list(cb.ani, cb.board, "C")
	cb.whileBoardLocked(cb.board, func() {
		expect(t, cb.ani, "POST", listPath(list)+"/cards", map[string]string{"title": "x"}, 404)
	}, `DELETE FROM lists WHERE id = $1`, list)
}

func TestCardOutsider(t *testing.T) {
	cb := newCardBoard(t)
	out := cb.user("budi")
	cb.workspace(out)
	card := cb.newCard(cb.ani, cb.a, "rahasia")

	anon := cb.client()
	for _, e := range []struct {
		method, path string
		body         any
	}{
		{"POST", listPath(cb.a) + "/cards", map[string]string{"title": "x"}},
		{"GET", cardPath(card), nil},
		{"PATCH", cardPath(card), edit(1, "x")},
		{"PATCH", cardPath(card), edit(9, "x")},
		{"POST", cardPath(card) + "/move", map[string]any{"listId": cb.b}},
		{"DELETE", cardPath(card), nil},
	} {
		if got := getJSON(t, out, e.method, e.path, e.body, 404); got != `{"error":"Tidak ditemukan"}` {
			t.Errorf("%s %s: %s", e.method, e.path, got)
		}
		expect(t, anon, e.method, e.path, e.body, 401)
	}
	if got := cb.cardTitles(cb.ani, cb.board); !slices.Equal(got, []string{"rahasia", ""}) {
		t.Errorf("card = %q", got)
	}
}

func (ta *testApp) workspaceJoin(ws int64, c *testClient) {
	ta.t.Helper()
	expect(ta.t, c, "POST", "/api/invites/"+ta.token(ws), nil, 200)
}
