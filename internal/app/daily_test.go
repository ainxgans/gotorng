package app

import (
	"fmt"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func titlesOf[T any](items []T, title func(T) string) []string {
	out := []string{}
	for _, i := range items {
		out = append(out, title(i))
	}
	return out
}

func TestArchive(t *testing.T) {
	cb := newCardBoard(t)
	one, two, three := cb.newCard(cb.ani, cb.a, "1"), cb.newCard(cb.ani, cb.a, "2"), cb.newCard(cb.ani, cb.a, "3")
	archive := cardPath(two) + "/archive"
	expect(t, cb.ani, "PUT", archive, nil, 204)
	expect(t, cb.ani, "PUT", archive, nil, 204)
	if got := cb.cardTitles(cb.ani, cb.board); got[0] != "1,3" {
		t.Errorf("board = %q", got)
	}
	if d := cb.getCard(cb.ani, two); !d.Card.Archived || len(d.Activities) != 2 {
		t.Errorf("detail = %+v", d)
	}
	if ws := workspaces(t, cb.ani, ""); ws[0].Boards[0].Lists[0].CardCount != 2 {
		t.Errorf("ringkasan = %+v", ws[0].Boards[0])
	}
	// Menggeser card lain tidak merusak posisi, dan card kembali ke tempatnya.
	cb.move(cb.ani, three, cb.a, one, 204)
	expect(t, cb.ani, "DELETE", archive, nil, 204)
	if got := cb.cardTitles(cb.ani, cb.board); got[0] != "3,1,2" {
		t.Errorf("setelah dikembalikan = %q", got)
	}

	expect(t, cb.ani, "POST", listPath(cb.a)+"/archive", nil, 204)
	var list []archivedCard
	cb.ani.do("GET", boardPath(cb.board)+"/archive", nil, &list)
	if got := titlesOf(list, func(c archivedCard) string { return c.Title + c.ListName }); !slices.Equal(got, []string{"3A", "2A", "1A"}) {
		t.Errorf("arsip = %q", got)
	}
	if d := cb.getCard(cb.ani, one); d.Activities[0].Kind != "card_archived" {
		t.Errorf("riwayat = %+v", d.Activities[0])
	}
	// List yang tampak kosong tidak boleh dihapus bersama arsipnya.
	if got := getJSON(t, cb.ani, "DELETE", listPath(cb.a), nil, 409); !strings.Contains(got, "3 card di arsip") {
		t.Errorf("hapus list = %s", got)
	}
}

func TestMyCards(t *testing.T) {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	mine := func(list int64, title string, due any) int64 {
		id := cb.newCard(cb.ani, list, title)
		body := edit(1, title)
		body["dueDate"] = due
		expect(t, cb.ani, "PATCH", cardPath(id), body, 200)
		expect(t, cb.ani, "PUT", fmt.Sprintf("%s/assignees/%d", cardPath(id), budi.ID), nil, 204)
		return id
	}
	mine(cb.a, "tanpa", nil)
	mine(cb.a, "nanti", "2027-02-01")
	mine(cb.a, "segera", "2027-01-01")
	mine(cb.b, "selesai", "2027-01-01")
	expect(t, cb.ani, "PUT", cardPath(mine(cb.a, "arsip", nil))+"/archive", nil, 204)
	cb.newCard(cb.ani, cb.a, "bukan punyaku")
	solo := cb.testApp.board(cb.ani, cb.ws)
	mine(cb.list(cb.ani, solo, "Satu-satunya"), "tunggal", "2027-03-01")

	get := func(c *testClient) []string {
		var out []myCard
		if code := c.do("GET", "/api/me/cards", nil, &out); code != 200 {
			t.Fatalf("tugas saya: %d", code)
		}
		return titlesOf(out, func(c myCard) string { return c.Title })
	}
	if got := get(budi); !slices.Equal(got, []string{"segera", "nanti", "tunggal", "tanpa"}) {
		t.Errorf("tugas = %q", got)
	}
	expect(t, cb.ani, "DELETE", memberPath(cb.ws, budi.ID), nil, 204)
	if got := get(budi); len(got) != 0 {
		t.Errorf("setelah dikeluarkan = %q", got)
	}
}

func TestSearch(t *testing.T) {
	cb := newCardBoard(t)
	out := cb.user("cici")
	desc := cb.newCard(cb.ani, cb.a, "Belanja")
	body := edit(1, "Belanja")
	body["description"] = "Jangan lupa beli GENTENG 100% asli"
	expect(t, cb.ani, "PATCH", cardPath(desc), body, 200)
	old := cb.newCard(cb.ani, cb.a, "Genteng lama")
	cb.newCard(cb.ani, cb.a, "Ganti genteng")
	expect(t, cb.ani, "PUT", cardPath(old)+"/archive", nil, 204)

	find := func(c *testClient, q string) (found []foundCard) {
		if code := c.do("GET", "/api/search?q="+url.QueryEscape(q), nil, &found); code != 200 {
			t.Fatalf("cari %q: %d", q, code)
		}
		return found
	}
	title := func(c foundCard) string { return c.Title }
	got := find(cb.ani, "genteng")
	if !slices.Equal(titlesOf(got, title), []string{"Ganti genteng", "Belanja", "Genteng lama"}) || !got[2].Archived || !strings.Contains(got[1].Snippet, "GENTENG") {
		t.Errorf("hasil = %+v", got)
	}
	// % dan _ dicari apa adanya.
	if got := find(cb.ani, "0%"); !slices.Equal(titlesOf(got, title), []string{"Belanja"}) {
		t.Errorf("persen = %+v", got)
	}
	if got := find(cb.ani, "__"); len(got) != 0 {
		t.Errorf("garis bawah = %+v", got)
	}
	if got := find(out, "genteng"); len(got) != 0 {
		t.Errorf("orang luar melihat %+v", got)
	}
	expect(t, cb.ani, "GET", "/api/search?q=a", nil, 400)
}

func TestEditComment(t *testing.T) {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	card := cb.newCard(cb.ani, cb.a, "1")
	var c, edited comment
	budi.do("POST", cardPath(card)+"/comments", map[string]string{"body": "salh"}, &c)
	path := fmt.Sprintf("/api/comments/%d", c.ID)
	expect(t, cb.ani, "PATCH", path, map[string]string{"body": "owner"}, 403)
	expect(t, budi, "PATCH", path, map[string]string{"body": " "}, 400)
	if code := budi.do("PATCH", path, map[string]string{"body": "salah"}, &edited); code != 200 || !edited.Edited {
		t.Errorf("edit = %d %+v", code, edited)
	}
	if got := cb.getCard(cb.ani, card).Comments; len(got) != 1 || got[0].Body != "salah" || !got[0].Edited || !got[0].CreatedAt.Equal(c.CreatedAt) {
		t.Errorf("komentar = %+v", got)
	}
}

func TestDailyOutsider(t *testing.T) {
	cb := newCardBoard(t)
	out := cb.user("cici")
	card := cb.newCard(cb.ani, cb.a, "1")
	var c comment
	cb.ani.do("POST", cardPath(card)+"/comments", map[string]string{"body": "x"}, &c)
	for _, e := range [][2]string{
		{"PUT", cardPath(card) + "/archive"}, {"DELETE", cardPath(card) + "/archive"},
		{"POST", listPath(cb.a) + "/archive"}, {"GET", boardPath(cb.board) + "/archive"},
		{"PATCH", fmt.Sprintf("/api/comments/%d", c.ID)},
	} {
		expect(t, out, e[0], e[1], map[string]string{"body": "y"}, 404)
	}
	for _, e := range [][2]string{{"GET", "/api/me/cards"}, {"GET", "/api/search?q=aa"}, {"PATCH", "/api/me"}, {"POST", "/api/me/password"}} {
		expect(t, cb.client(), e[0], e[1], nil, 401)
	}
}

func TestAccount(t *testing.T) {
	ta := newTestApp(t)
	ani := ta.user("ani")
	other := ta.client()
	login := func(c *testClient, password string) int {
		return c.do("POST", "/api/login", map[string]string{"email": "ani@test.id", "password": password}, nil)
	}
	if code := login(other, "rahasia123"); code != 200 {
		t.Fatalf("login kedua: %d", code)
	}
	var u User
	if code := ani.do("PATCH", "/api/me", map[string]string{"name": " Ani Baru "}, &u); code != 200 || u.Name != "Ani Baru" {
		t.Errorf("ganti nama = %d %+v", code, u)
	}
	expect(t, ani, "PATCH", "/api/me", map[string]string{"name": " "}, 400)

	change := func(current, next string, want int) {
		t.Helper()
		expect(t, ani, "POST", "/api/me/password", map[string]string{"current": current, "password": next}, want)
	}
	change("salah-sekali", "barubaru1", 400)
	change("rahasia123", "pendek", 400)
	change("rahasia123", "barubaru1", 204)
	expect(t, ani, "GET", "/api/me", nil, 200)
	expect(t, other, "GET", "/api/me", nil, 401)
	if a, b := login(ta.client(), "rahasia123"), login(ta.client(), "barubaru1"); a != 401 || b != 200 {
		t.Errorf("login lama %d, baru %d", a, b)
	}
	for range 5 {
		change("salah-sekali", "barubaru2", 400)
	}
	change("barubaru1", "barubaru2", 429)
}
