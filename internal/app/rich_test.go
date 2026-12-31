package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"

	"gotong/migrations"
)

const pngHead = "\x89PNG\r\n\x1a\n"

func filePath(id int64) string { return fmt.Sprintf("/api/files/%d", id) }

// send mengirim body mentah; aman dari goroutine lain.
func (c *testClient) send(method, path string, body io.Reader, header map[string]string) (*http.Response, string) {
	c.t.Helper()
	req, err := http.NewRequest(method, c.url+path, body)
	if err != nil {
		c.t.Fatal(err)
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	return res, string(b)
}

func (c *testClient) upload(card int64, name, content string) (f attachment) {
	c.t.Helper()
	res, body := c.send("POST", cardPath(card)+"/attachments?name="+url.QueryEscape(name), strings.NewReader(content), nil)
	if res.StatusCode != 201 {
		c.t.Fatalf("upload %s: %d %s", name, res.StatusCode, body)
	}
	if err := json.Unmarshal([]byte(body), &f); err != nil {
		c.t.Fatal(err)
	}
	return f
}

func (ta *testApp) files() int {
	ta.t.Helper()
	entries, err := os.ReadDir(ta.app.cfg.UploadDir)
	if err != nil {
		ta.t.Fatal(err)
	}
	return len(entries)
}

func TestAssigneesAndLabels(t *testing.T) {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	card := cb.newCard(cb.ani, cb.a, "1")
	var red, blue label
	labels := boardPath(cb.board) + "/labels"
	if code := cb.ani.do("POST", labels, map[string]string{"name": " Penting ", "color": "red"}, &red); code != 201 || red.Name != "Penting" {
		t.Fatalf("buat label: %d %+v", code, red)
	}
	cb.ani.do("POST", labels, map[string]string{"name": "Biru", "color": "blue"}, &blue)
	for _, body := range []map[string]string{{"name": " ", "color": "red"}, {"name": "x", "color": "url(x)"}, {"name": strings.Repeat("a", 41), "color": "red"}} {
		expect(t, cb.ani, "POST", labels, body, 400)
	}

	// Ditambah bersamaan dan berulang: semuanya tersimpan sekali.
	var wg sync.WaitGroup
	for range 3 {
		for _, suffix := range []string{fmt.Sprintf("/assignees/%d", cb.ani.ID), fmt.Sprintf("/assignees/%d", budi.ID),
			fmt.Sprintf("/labels/%d", red.ID), fmt.Sprintf("/labels/%d", blue.ID)} {
			wg.Go(func() { expect(t, cb.ani, "PUT", cardPath(card)+suffix, nil, 204) })
		}
	}
	wg.Wait()
	d := cb.getCard(cb.ani, card)
	if !slices.Equal(d.AssigneeIDs, []int64{cb.ani.ID, budi.ID}) || !slices.Equal(d.LabelIDs, []int64{red.ID, blue.ID}) || d.Card.Version != 1 {
		t.Errorf("detail = %+v", d)
	}
	if len(d.Activities) != 5 {
		t.Errorf("aktivitas = %d, mau 5 (berulang tidak dicatat)", len(d.Activities))
	}

	expect(t, cb.ani, "DELETE", fmt.Sprintf("%s/assignees/%d", cardPath(card), cb.ani.ID), nil, 204)
	expect(t, cb.ani, "DELETE", fmt.Sprintf("/api/labels/%d", blue.ID), nil, 204)
	expect(t, cb.ani, "PATCH", fmt.Sprintf("/api/labels/%d", red.ID), map[string]string{"name": "Mendesak", "color": "pink"}, 204)
	var v boardView
	cb.ani.do("GET", boardPath(cb.board), nil, &v)
	c := v.Lists[0].Cards[0]
	if !reflect.DeepEqual(v.Labels, []label{{red.ID, "Mendesak", "pink"}}) || !slices.Equal(c.LabelIDs, []int64{red.ID}) || !slices.Equal(c.AssigneeIDs, []int64{budi.ID}) {
		t.Errorf("board = %+v", v)
	}

	// Label board lain tidak bisa dipasang.
	var foreign label
	cb.ani.do("POST", boardPath(cb.testApp.board(cb.ani, cb.ws))+"/labels", map[string]string{"name": "Lain", "color": "red"}, &foreign)
	expect(t, cb.ani, "PUT", fmt.Sprintf("%s/labels/%d", cardPath(card), foreign.ID), nil, 400)
}

func TestChecklist(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	var one, two checkItem
	cb.ani.do("POST", cardPath(card)+"/checklist", map[string]string{"text": "satu"}, &one)
	cb.ani.do("POST", cardPath(card)+"/checklist", map[string]string{"text": "dua"}, &two)
	item := func(id int64) string { return fmt.Sprintf("/api/checklist/%d", id) }
	expect(t, cb.ani, "PATCH", item(one.ID), map[string]any{"done": true}, 204)
	expect(t, cb.ani, "PATCH", item(one.ID), map[string]any{"text": "uno"}, 204)
	expect(t, cb.ani, "PATCH", item(one.ID), map[string]any{}, 400)
	expect(t, cb.ani, "PATCH", item(one.ID), map[string]any{"text": " "}, 400)

	if got := cb.getCard(cb.ani, card).Checklist; !slices.Equal(got, []checkItem{{one.ID, "uno", true}, {two.ID, "dua", false}}) {
		t.Errorf("checklist = %+v", got)
	}
	var v boardView
	cb.ani.do("GET", boardPath(cb.board), nil, &v)
	if c := v.Lists[0].Cards[0]; c.CheckDone != 1 || c.CheckTotal != 2 {
		t.Errorf("progres = %d/%d", c.CheckDone, c.CheckTotal)
	}
	expect(t, cb.ani, "DELETE", item(two.ID), nil, 204)
	expect(t, cb.ani, "DELETE", item(two.ID), nil, 404)
}

func TestAttachmentServe(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	name := "foto \"rapat\"\r\nX: 1 é.png"
	img := cb.ani.upload(card, name, pngHead+"isi")
	if img.Mime != "image/png" || img.Size != 11 {
		t.Errorf("lampiran = %+v", img)
	}
	res, body := cb.ani.send("GET", filePath(img.ID), nil, nil)
	h := res.Header
	if body != pngHead+"isi" || h.Get("Content-Type") != "image/png" || !strings.HasPrefix(h.Get("Content-Disposition"), "inline") ||
		h.Get("X") != "" || !strings.Contains(h.Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("gambar = %q %v", body, h)
	}
	if res, body := cb.ani.send("GET", filePath(img.ID), nil, map[string]string{"Range": "bytes=8-9"}); res.StatusCode != 206 || body != "is" {
		t.Errorf("range = %d %q", res.StatusCode, body)
	}
	if res, _ := cb.ani.send("GET", filePath(img.ID)+"?download", nil, nil); !strings.HasPrefix(res.Header.Get("Content-Disposition"), "attachment") {
		t.Errorf("download = %v", res.Header)
	}
	// Nama .png tidak membuat isi yang bisa dieksekusi tampil di origin ini.
	for _, content := range []string{`<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>`, "<html><script>1</script>", "%PDF-1.4"} {
		f := cb.ani.upload(card, "x.png", content)
		res, _ := cb.ani.send("GET", filePath(f.ID), nil, nil)
		if res.Header.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(res.Header.Get("Content-Disposition"), "attachment") {
			t.Errorf("%q = %v", content, res.Header)
		}
		expect(t, cb.ani, "PUT", cardPath(card)+"/cover", map[string]any{"attachmentId": f.ID}, 400)
	}
}

func TestAttachmentLifecycle(t *testing.T) {
	cb := newCardBoard(t)
	card, other := cb.newCard(cb.ani, cb.a, "1"), cb.newCard(cb.ani, cb.a, "2")
	img := cb.ani.upload(card, "a.png", pngHead)
	cover := cardPath(card) + "/cover"
	expect(t, cb.ani, "PUT", cardPath(other)+"/cover", map[string]any{"attachmentId": img.ID}, 400)
	expect(t, cb.ani, "PUT", cover, map[string]any{}, 400)
	expect(t, cb.ani, "PUT", cover, map[string]any{"attachmentId": img.ID}, 204)
	var v boardView
	cb.ani.do("GET", boardPath(cb.board), nil, &v)
	if c := v.Lists[0].Cards[0]; c.CoverID == nil || *c.CoverID != img.ID || c.AttachmentCount != 1 {
		t.Errorf("card = %+v", c)
	}
	expect(t, cb.ani, "DELETE", filePath(img.ID), nil, 204)
	if d := cb.getCard(cb.ani, card); d.Card.CoverID != nil || len(d.Attachments) != 0 || cb.files() != 0 {
		t.Errorf("setelah hapus lampiran: %+v, file %d", d, cb.files())
	}

	// Card dan board yang dihapus membawa file-nya, termasuk yang menjadi sampul.
	img = cb.ani.upload(card, "a.png", pngHead)
	expect(t, cb.ani, "PUT", cover, map[string]any{"attachmentId": img.ID}, 204)
	cb.ani.upload(other, "b.txt", "teks")
	expect(t, cb.ani, "DELETE", cardPath(card), nil, 204)
	if n := cb.files(); n != 1 {
		t.Errorf("setelah hapus card: %d file, mau 1", n)
	}
	expect(t, cb.ani, "DELETE", boardPath(cb.board), nil, 204)
	if n := cb.files(); n != 0 {
		t.Errorf("setelah hapus board: %d file", n)
	}
}

func TestAttachmentRejected(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "1")
	path := cardPath(card) + "/attachments"
	big := io.LimitReader(zeros{}, maxFile+1) // tanpa Content-Length
	for _, e := range []struct {
		path string
		body io.Reader
		want int
	}{
		{path + "?name=a", strings.NewReader(""), 400},
		{path, strings.NewReader("x"), 400},
		{path + "?name=a", big, 413},
	} {
		if res, body := cb.ani.send("POST", e.path, e.body, nil); res.StatusCode != e.want {
			t.Errorf("%s: %d %s, mau %d", e.path, res.StatusCode, body, e.want)
		}
	}
	if _, err := cb.db.Exec(context.Background(), `INSERT INTO attachments (card_id, user_id, name, mime, size, file_key)
		VALUES ($1, $2, 'besar', 'x', $3, 'k')`, card, cb.ani.ID, int64(maxWorkspaceFiles)); err != nil {
		t.Fatal(err)
	}
	if res, _ := cb.ani.send("POST", path+"?name=a", strings.NewReader("x"), nil); res.StatusCode != 413 {
		t.Errorf("kuota: %d", res.StatusCode)
	}
	if n := cb.files(); n != 0 {
		t.Errorf("file tersisa: %d", n)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func TestRichOutsider(t *testing.T) {
	cb := newCardBoard(t)
	out := cb.user("cici")
	card := cb.newCard(cb.ani, cb.a, "1")
	f := cb.ani.upload(card, "a.png", pngHead)
	var l label
	var item checkItem
	cb.ani.do("POST", boardPath(cb.board)+"/labels", map[string]string{"name": "x", "color": "red"}, &l)
	cb.ani.do("POST", cardPath(card)+"/checklist", map[string]string{"text": "x"}, &item)
	for _, e := range []struct {
		method, path string
		body         any
	}{
		{"GET", filePath(f.ID), nil},
		{"DELETE", filePath(f.ID), nil},
		{"POST", cardPath(card) + "/attachments?name=a", map[string]string{}},
		{"PUT", cardPath(card) + "/cover", map[string]any{"attachmentId": nil}},
		{"PUT", fmt.Sprintf("%s/assignees/%d", cardPath(card), out.ID), nil},
		{"PUT", fmt.Sprintf("%s/labels/%d", cardPath(card), l.ID), nil},
		{"DELETE", fmt.Sprintf("%s/labels/%d", cardPath(card), l.ID), nil},
		{"POST", boardPath(cb.board) + "/labels", map[string]string{"name": "y", "color": "red"}},
		{"PATCH", fmt.Sprintf("/api/labels/%d", l.ID), map[string]string{"name": "y", "color": "red"}},
		{"DELETE", fmt.Sprintf("/api/labels/%d", l.ID), nil},
		{"POST", cardPath(card) + "/checklist", map[string]string{"text": "y"}},
		{"PATCH", fmt.Sprintf("/api/checklist/%d", item.ID), map[string]any{"done": true}},
		{"DELETE", fmt.Sprintf("/api/checklist/%d", item.ID), nil},
	} {
		expect(t, out, e.method, e.path, e.body, 404)
		expect(t, cb.client(), e.method, e.path, e.body, 401)
	}

	// Anggota yang dikeluarkan langsung kehilangan akses ke file.
	cb.workspaceJoin(cb.ws, out)
	expect(t, out, "GET", filePath(f.ID)+"?download", nil, 200)
	expect(t, cb.ani, "DELETE", memberPath(cb.ws, out.ID), nil, 204)
	expect(t, out, "GET", filePath(f.ID), nil, 404)
}

// Migrasi 002 memindahkan penanggung jawab lama ke tabel baru.
func TestMigrateAssignees(t *testing.T) {
	ta := newTestApp(t)
	ctx := context.Background()
	old, err := migrations.FS.ReadFile("001_init.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ta.db.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public; `+string(old)+`
		CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());
		INSERT INTO schema_migrations (name) VALUES ('001_init.sql');
		INSERT INTO users (email, name, password_hash) VALUES ('a@test.id', 'a', 'x');
		INSERT INTO workspaces (name, invite_token) VALUES ('w', 't');
		INSERT INTO boards (workspace_id, name) VALUES (1, 'b');
		INSERT INTO lists (board_id, name, position) VALUES (1, 'l', 0);
		INSERT INTO cards (list_id, title, assignee_id, position) VALUES (1, 'x', 1, 0), (1, 'y', NULL, 1)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, ta.db, migrations.FS); err != nil {
		t.Fatal(err)
	}
	if a, b := ta.assignees(1), ta.assignees(2); !slices.Equal(a, []int64{1}) || len(b) != 0 {
		t.Errorf("assignee = %v, %v", a, b)
	}
}
