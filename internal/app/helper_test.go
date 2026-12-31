package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"gotong/migrations"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

func init() {
	bcryptCost = bcrypt.MinCost
	dummyHash = newDummyHash()
}

type testApp struct {
	t   *testing.T
	db  *pgxpool.Pool
	app *App
	url string
}

func newTestApp(t *testing.T) *testApp {
	t.Helper()
	ctx := context.Background()
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		base = "postgres://gotong:gotong@localhost:5433/gotong"
	}
	admin, err := OpenDB(ctx, base)
	if err != nil {
		t.Fatalf("database test: %v", err)
	}
	t.Cleanup(admin.Close)

	name := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Error(err)
		}
	})

	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	db, err := OpenDB(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err := Migrate(ctx, db, migrations.FS); err != nil {
		t.Fatal(err)
	}

	a := New(db, fstest.MapFS{}, Config{UploadDir: t.TempDir()})
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	t.Cleanup(a.Close)
	return &testApp{t: t, db: db, app: a, url: srv.URL}
}

type testClient struct {
	t    *testing.T
	url  string
	http *http.Client
	ID   int64
}

func (ta *testApp) client() *testClient {
	ta.t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		ta.t.Fatal(err)
	}
	return &testClient{t: ta.t, url: ta.url, http: &http.Client{Jar: jar}}
}

func (ta *testApp) user(name string) *testClient {
	ta.t.Helper()
	c := ta.client()
	var u User
	body := map[string]string{"email": name + "@test.id", "name": name, "password": "rahasia123"}
	if code := c.do("POST", "/api/register", body, &u); code != 201 {
		ta.t.Fatalf("register %s: %d", name, code)
	}
	c.ID = u.ID
	return c
}

// do mengirim body sebagai JSON dan, bila out tidak nil, men-decode respons ke out.
// Aman dipanggil dari goroutine lain: kegagalan dilaporkan dengan Error dan hasilnya 0.
func (c *testClient) do(method, path string, body, out any) int {
	c.t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			c.t.Error(err)
			return 0
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.url+path, r)
	if err != nil {
		c.t.Error(err)
		return 0
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Error(err)
		return 0
	}
	defer res.Body.Close()
	if out != nil {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			c.t.Errorf("%s %s: decode: %v", method, path, err)
			return 0
		}
	}
	return res.StatusCode
}

// workspace membuat workspace milik owner lalu memasukkan members lewat link undangan.
func (ta *testApp) workspace(owner *testClient, members ...*testClient) int64 {
	ta.t.Helper()
	var created, detail struct {
		ID          int64
		InviteToken string
	}
	if code := owner.do("POST", "/api/workspaces", map[string]string{"name": "Tim"}, &created); code != 201 {
		ta.t.Fatalf("buat workspace: %d", code)
	}
	if code := owner.do("GET", fmt.Sprintf("/api/workspaces/%d", created.ID), nil, &detail); code != 200 {
		ta.t.Fatalf("detail workspace: %d", code)
	}
	for _, m := range members {
		if code := m.do("POST", "/api/invites/"+detail.InviteToken, nil, nil); code != 200 {
			ta.t.Fatalf("gabung workspace: %d", code)
		}
	}
	return created.ID
}

func (ta *testApp) board(c *testClient, ws int64) int64 {
	ta.t.Helper()
	var b struct{ ID int64 }
	if code := c.do("POST", fmt.Sprintf("/api/workspaces/%d/boards", ws), map[string]string{"name": "Papan"}, &b); code != 201 {
		ta.t.Fatalf("buat board: %d", code)
	}
	return b.ID
}

func (ta *testApp) list(c *testClient, board int64, name string) int64 {
	ta.t.Helper()
	var l struct{ ID int64 }
	if code := c.do("POST", fmt.Sprintf("/api/boards/%d/lists", board), map[string]string{"name": name}, &l); code != 201 {
		ta.t.Fatalf("buat list: %d", code)
	}
	return l.ID
}
