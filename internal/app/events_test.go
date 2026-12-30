package app

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

type stream struct {
	t      *testing.T
	events chan string // "nama data"; ditutup saat stream berakhir bersih
	header http.Header
	close  context.CancelFunc
}

func eventsPath(board int64) string { return boardPath(board) + "/events" }

// stream membuka SSE dan kembali begitu header diterima; koneksi sudah terdaftar,
// tetapi presence pertama belum tentu sudah dibaca.
func (c *testClient) stream(board int64) *stream {
	c.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	c.t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, "GET", c.url+eventsPath(board), nil)
	if err != nil {
		c.t.Fatal(err)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	if res.StatusCode != 200 {
		c.t.Fatalf("events: %d", res.StatusCode)
	}
	s := &stream{c.t, make(chan string, 100), res.Header, cancel}
	go func() {
		defer res.Body.Close()
		var name string
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			if v, ok := strings.CutPrefix(sc.Text(), "event: "); ok {
				name = v
			} else if v, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
				s.events <- name + " " + v
			}
		}
		if sc.Err() == nil {
			close(s.events)
		}
	}()
	return s
}

// next membaca satu event tanpa bisa menggantung sampai timeout go test.
func (s *stream) next() string {
	s.t.Helper()
	select {
	case got, ok := <-s.events:
		if !ok {
			s.t.Fatal("stream berakhir")
		}
		return got
	case <-time.After(5 * time.Second):
		s.t.Fatal("tidak ada event")
		return ""
	}
}

func (s *stream) expect(want string) {
	s.t.Helper()
	select {
	case got, ok := <-s.events:
		if !ok || got != want {
			s.t.Fatalf("event = %q (terbuka %v), mau %q", got, ok, want)
		}
	case <-time.After(5 * time.Second):
		s.t.Fatalf("tidak ada event %q", want)
	}
}

func (s *stream) quiet() {
	s.t.Helper()
	select {
	case got, ok := <-s.events:
		s.t.Fatalf("event tak terduga %q (terbuka %v)", got, ok)
	case <-time.After(200 * time.Millisecond):
	}
}

// ends memastikan stream berakhir tanpa mengirim event apa pun lagi.
func (s *stream) ends() {
	s.t.Helper()
	select {
	case got, ok := <-s.events:
		if ok {
			s.t.Fatalf("masih ada event %q", got)
		}
	case <-time.After(5 * time.Second):
		s.t.Fatal("stream tidak berakhir")
	}
}

const changedEvent = "changed {}"

func presence(users ...*testClient) string {
	names := map[int]string{0: "ani", 1: "budi"}
	parts := []string{}
	for i, u := range users {
		parts = append(parts, fmt.Sprintf(`{"id":%d,"name":"%s"}`, u.ID, names[i]))
	}
	return "presence [" + strings.Join(parts, ",") + "]"
}

type realtime struct {
	cardBoard
	budi *testClient
}

func newRealtime(t *testing.T) realtime {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	return realtime{cb, budi}
}

func TestEventsPresence(t *testing.T) {
	rt := newRealtime(t)
	ani, both := presence(rt.ani), presence(rt.ani, rt.budi)

	a := rt.ani.stream(rt.board)
	a.expect(ani)
	for k, want := range map[string]string{"Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no"} {
		if got := a.header.Get(k); got != want {
			t.Errorf("%s = %q", k, got)
		}
	}
	tab1 := rt.budi.stream(rt.board)
	tab1.expect(both)
	a.expect(both)
	tab2 := rt.budi.stream(rt.board)
	tab2.expect(both)
	a.quiet()
	tab1.quiet()

	tab1.close()
	a.quiet()
	tab2.close()
	a.expect(ani)
}

func TestEventsReachOthers(t *testing.T) {
	rt := newRealtime(t)
	card := rt.newCard(rt.ani, rt.a, "1")
	other := rt.testApp.board(rt.ani, rt.ws)
	b, elsewhere := rt.budi.stream(rt.board), rt.ani.stream(other)
	b.next()
	elsewhere.next()

	rt.move(rt.ani, card, rt.b, nil, 204)
	b.expect(changedEvent)
	elsewhere.quiet()

	expect(t, rt.ani, "DELETE", boardPath(rt.board), nil, 204)
	b.expect(changedEvent)
}

func TestEventsOutsider(t *testing.T) {
	rt := newRealtime(t)
	out := rt.user("cici")
	a := rt.ani.stream(rt.board)
	a.next()

	for _, path := range []string{eventsPath(rt.board), eventsPath(999999), "/api/boards/x/events"} {
		res, err := out.http.Get(rt.url + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != 404 || res.Header.Get("Content-Type") != "application/json" {
			t.Errorf("%s: %d %s", path, res.StatusCode, res.Header.Get("Content-Type"))
		}
	}
	expect(t, rt.client(), "GET", eventsPath(rt.board), nil, 401)
	// Nama orang luar tidak boleh sempat muncul di daftar online.
	a.quiet()
}

func TestKickClosesStream(t *testing.T) {
	rt := newRealtime(t)
	other := rt.testApp.board(rt.ani, rt.ws)
	a := rt.ani.stream(rt.board)
	a.next()
	b, b2 := rt.budi.stream(rt.board), rt.budi.stream(other)
	b.next()
	b2.next()
	a.expect(presence(rt.ani, rt.budi))

	expect(t, rt.ani, "DELETE", memberPath(rt.ws, rt.budi.ID), nil, 204)
	b.ends()
	b2.ends()
	got := []string{a.next(), a.next()}
	slices.Sort(got)
	if want := []string{changedEvent, presence(rt.ani)}; !slices.Equal(got, want) {
		t.Errorf("event pemilik = %q", got)
	}
	expect(t, rt.budi, "GET", eventsPath(rt.board), nil, 404)
}

// Board yang dibuat setelah removeMember mengunci board lain tetap ikut diputus.
func TestKickNewBoard(t *testing.T) {
	rt := newRealtime(t)
	ctx := context.Background()
	tx, err := rt.db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT 1 FROM workspace_members WHERE user_id = $1 FOR UPDATE`, rt.budi.ID); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		expect(t, rt.ani, "DELETE", memberPath(rt.ws, rt.budi.ID), nil, 204)
	}()
	for waiting, deadline := false, time.Now().Add(5*time.Second); !waiting; time.Sleep(5 * time.Millisecond) {
		rt.scan(&waiting, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock')`)
		if time.Now().After(deadline) {
			t.Fatal("hapus anggota tidak menunggu")
		}
	}
	b := rt.budi.stream(rt.testApp.board(rt.ani, rt.ws))
	b.next()
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("hapus anggota tidak selesai")
	}
	b.ends()
}

func TestMembershipSignals(t *testing.T) {
	rt := newRealtime(t)
	other := rt.testApp.board(rt.ani, rt.ws)
	a, a2 := rt.ani.stream(rt.board), rt.ani.stream(other)
	a.next()
	a2.next()

	cici := rt.user("cici")
	rt.workspaceJoin(rt.ws, cici)
	a.expect(changedEvent)
	a2.expect(changedEvent)

	rt.workspaceJoin(rt.ws, cici)
	a.quiet()

	expect(t, cici, "DELETE", memberPath(rt.ws, cici.ID), nil, 204)
	a.expect(changedEvent)
	a2.expect(changedEvent)
}

func TestFailedWriteNoSignal(t *testing.T) {
	rt := newRealtime(t)
	card := rt.newCard(rt.ani, rt.a, "1")
	b := rt.budi.stream(rt.board)
	b.next()

	expect(t, rt.ani, "PATCH", cardPath(card), edit(9, "x"), 409)
	expect(t, rt.ani, "DELETE", listPath(rt.a), nil, 409)
	b.quiet()
	expect(t, rt.ani, "PATCH", cardPath(card), edit(1, "x"), 200)
	b.expect(changedEvent)
}

func TestCloseEndsStreams(t *testing.T) {
	rt := newRealtime(t)
	a := rt.ani.stream(rt.board)
	a.next()
	rt.app.Close()
	a.ends()
	rt.ani.stream(rt.board).ends()
}

func TestStreamEndsWithSession(t *testing.T) {
	for name, revoke := range map[string]func(realtime){
		"logout": func(rt realtime) { expect(rt.t, rt.budi, "POST", "/api/logout", nil, 204) },
		"reset password": func(rt realtime) {
			if err := ResetPassword(context.Background(), rt.db, "budi@test.id", "rahasia456"); err != nil {
				rt.t.Fatal(err)
			}
		},
		"kedaluwarsa":       func(rt realtime) { rt.exec(`UPDATE sessions SET expires_at = now() WHERE user_id = $1`, rt.budi.ID) },
		"keluar tanpa kick": func(rt realtime) { rt.exec(`DELETE FROM workspace_members WHERE user_id = $1`, rt.budi.ID) },
	} {
		t.Run(name, func(t *testing.T) {
			rt := newRealtime(t)
			rt.app.heartbeat.Store(int64(20 * time.Millisecond))
			b := rt.budi.stream(rt.board)
			b.next()
			b.quiet()
			revoke(rt)
			b.ends()
		})
	}
}

func TestStreamSurvivesDatabaseError(t *testing.T) {
	rt := newRealtime(t)
	rt.app.heartbeat.Store(int64(20 * time.Millisecond))
	b := rt.budi.stream(rt.board)
	b.next()
	rt.exec(`ALTER TABLE sessions RENAME TO sessions_hilang`)
	b.quiet()
	rt.exec(`ALTER TABLE sessions_hilang RENAME TO sessions`)
	expect(t, rt.ani, "PATCH", boardPath(rt.board), map[string]string{"name": "Baru"}, 204)
	b.expect(changedEvent)
}

func (ta *testApp) exec(sql string, args ...any) {
	ta.t.Helper()
	if _, err := ta.db.Exec(context.Background(), sql, args...); err != nil {
		ta.t.Fatalf("%s: %v", sql, err)
	}
}
