package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"gotong/migrations"
)

func TestMigrateTwice(t *testing.T) {
	ta := newTestApp(t)
	ctx := context.Background()
	if err := Migrate(ctx, ta.db, migrations.FS); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := ta.db.QueryRow(ctx, "SELECT count(*) FROM schema_migrations").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("schema_migrations: %d baris, mau 1", n)
	}
}

func TestUnknownAPI(t *testing.T) {
	c := newTestApp(t).client()
	for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
		var body map[string]string
		if code := c.do(method, "/api/nope", nil, &body); code != 404 || body["error"] != "Tidak ditemukan" {
			t.Errorf("%s: %d %v", method, code, body)
		}
	}
}

func get(h http.Handler, path string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
	return w
}

func TestSPAFallback(t *testing.T) {
	h := New(nil, fstest.MapFS{
		"index.html":  {Data: []byte("<p>index</p>")},
		"assets/x.js": {Data: []byte("x()")},
	}, Config{}).Handler()

	for _, tc := range []struct {
		path, body, cache string
		code              int
	}{
		{"/", "<p>index</p>", "no-cache", 200},
		{"/b/12", "<p>index</p>", "no-cache", 200},
		{"/index.html", "<p>index</p>", "no-cache", 200},
		{"/assets/x.js", "x()", "public, max-age=31536000, immutable", 200},
		{"/assets/hilang.js", "", "", 404},
	} {
		w := get(h, tc.path)
		if w.Code != tc.code || w.Header().Get("Cache-Control") != tc.cache ||
			(tc.code == 200 && w.Body.String() != tc.body) {
			t.Errorf("%s: %d %q %q", tc.path, w.Code, w.Header().Get("Cache-Control"), w.Body)
		}
	}

	if w := get(New(nil, fstest.MapFS{}, Config{}).Handler(), "/b/12"); w.Code != 404 {
		t.Errorf("tanpa index.html: %d", w.Code)
	}
}

func TestCrossOriginPost(t *testing.T) {
	ta := newTestApp(t)
	req, _ := http.NewRequest("POST", ta.url+"/api/nope", nil)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != 403 || !strings.Contains(string(body), `"error"`) {
		t.Fatalf("%d %s", res.StatusCode, body)
	}
}

func TestCleanText(t *testing.T) {
	if got, err := cleanText("  a ", "Nama", 1, 100); err != nil || got != "a" {
		t.Fatalf("got %q, %v", got, err)
	}
	if _, err := cleanText(strings.Repeat("é", 100), "Nama", 1, 100); err != nil {
		t.Fatalf("100 karakter multibyte: %v", err)
	}
	for _, s := range []string{"   ", strings.Repeat("a", 101), "a\x00", "a\xff"} {
		_, err := cleanText(s, "Nama", 1, 100)
		var ae apiError
		if !errors.As(err, &ae) || ae.Status != 400 {
			t.Errorf("%q: %v", s, err)
		}
	}
}

func TestJSONHelpers(t *testing.T) {
	a := New(nil, fstest.MapFS{}, Config{})
	h := a.handle(func(w http.ResponseWriter, r *http.Request) error {
		var in struct{ Name string }
		if err := readJSON(w, r, &in); err != nil {
			return err
		}
		if in.Name == "boom" {
			return errors.New("rahasia")
		}
		id, err := pathID(r, "id")
		if err != nil {
			return err
		}
		return writeJSON(w, 201, map[string]any{"id": id, "name": in.Name})
	})

	for _, tc := range []struct {
		body, id, want string
		code           int
	}{
		{`{"name":"a"}`, "7", `{"id":7,"name":"a"}`, 201},
		{`{"name":"a"}`, "0", `{"error":"Tidak ditemukan"}`, 404},
		{`{"name":"a"}`, "x", `{"error":"Tidak ditemukan"}`, 404},
		{`{`, "7", `{"error":"Body request tidak valid"}`, 400},
		{`{} {}`, "7", `{"error":"Body request tidak valid"}`, 400},
		{`{"name":"` + strings.Repeat("a", 1<<20) + `"}`, "7", `{"error":"Body request terlalu besar"}`, 413},
		{`{"name":"boom"}`, "7", `{"error":"Terjadi kesalahan di server"}`, 500},
	} {
		req := httptest.NewRequest("POST", "/", strings.NewReader(tc.body))
		req.SetPathValue("id", tc.id)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.code || strings.TrimSpace(w.Body.String()) != tc.want {
			t.Errorf("%.20s id=%s: %d %s", tc.body, tc.id, w.Code, w.Body)
		}
	}
}

func TestSecurityHeaders(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	board := ta.board(ani, ta.workspace(ani))
	h := New(ta.db, fstest.MapFS{"index.html": {Data: []byte("x")}}, Config{}).Handler()

	check := func(name string, header http.Header) {
		t.Helper()
		for k, want := range map[string]string{
			"X-Content-Type-Options": "nosniff",
			"X-Frame-Options":        "DENY",
			"Referrer-Policy":        "same-origin",
		} {
			if got := header.Get(k); got != want {
				t.Errorf("%s: %s = %q", name, k, got)
			}
		}
	}
	for _, path := range []string{"/", "/invite/abc", "/assets/hilang.js", "/api/me", "/api/nope"} {
		check(path, get(h, path).Header())
	}
	cross := serve(h, "POST", "/api/logout", nil, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") })
	check("lintas origin", cross.Header())

	res, err := ani.http.Get(ta.url + fmt.Sprintf("/api/boards/%d/events", board))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("SSE: %d", res.StatusCode)
	}
	check("SSE", res.Header)
}

func TestErrorLogHidesInviteToken(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	if _, err := ta.db.Exec(context.Background(), `ALTER TABLE workspaces RENAME TO hilang`); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	token := newInviteToken()
	for _, method := range []string{"GET", "POST"} {
		buf.Reset()
		w := serve(ta.app.Handler(), method, "/api/invites/"+token, nil, func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: "session", Value: ani.token()})
		})
		if w.Code != 500 || strings.Contains(buf.String(), token) || !strings.Contains(buf.String(), "/api/invites/{token}") {
			t.Errorf("%s: %d %q", method, w.Code, buf.String())
		}
	}
}
