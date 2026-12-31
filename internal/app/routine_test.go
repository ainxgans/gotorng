package app

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestNextDue(t *testing.T) {
	d := func(s string) time.Time { v, _ := time.Parse(time.DateOnly, s); return v }
	for _, c := range []struct {
		due, repeat string
		day         int
		today, want string
	}{
		{"2027-01-05", "daily", 5, "2027-01-05", "2027-01-06"},
		{"2027-01-05", "weekly", 5, "2027-01-02", "2027-01-12"},
		{"2027-01-05", "weekly", 5, "2027-01-26", "2027-02-02"}, // telat tiga minggu
		{"2027-01-31", "monthly", 31, "2027-01-31", "2027-02-28"},
		{"2027-02-28", "monthly", 31, "2027-02-28", "2027-03-31"},
		{"2027-12-30", "monthly", 30, "2027-12-30", "2028-01-30"},
		{"2028-01-30", "monthly", 30, "2028-01-30", "2028-02-29"},
	} {
		if got := nextDue(d(c.due), c.repeat, c.day, d(c.today)).Format(time.DateOnly); got != c.want {
			t.Errorf("%s %s pada %s = %s, mau %s", c.due, c.repeat, c.today, got, c.want)
		}
	}
}

func (cb cardBoard) setDue(card int64, version int, start, due any) {
	cb.t.Helper()
	body := edit(version, "Iuran")
	body["startDate"], body["dueDate"] = start, due
	expect(cb.t, cb.ani, "PATCH", cardPath(card), body, 200)
}

func TestRepeat(t *testing.T) {
	cb := newCardBoard(t)
	budi := cb.user("budi")
	cb.workspaceJoin(cb.ws, budi)
	card := cb.newCard(cb.ani, cb.a, "Iuran")
	path := cardPath(card) + "/repeat"
	weekly := map[string]any{"repeat": "weekly"}
	expect(t, cb.ani, "PUT", path, weekly, 400) // belum ada deadline
	cb.setDue(card, 1, "2099-01-03", "2099-01-05")
	expect(t, cb.ani, "PUT", path, map[string]any{"repeat": "yearly"}, 400)
	expect(t, cb.ani, "PUT", path, map[string]any{}, 400)
	expect(t, cb.ani, "PUT", path, weekly, 204)
	expect(t, cb.ani, "PUT", fmt.Sprintf("%s/assignees/%d", cardPath(card), budi.ID), nil, 204)
	var item checkItem
	cb.ani.do("POST", cardPath(card)+"/checklist", map[string]string{"text": "tagih"}, &item)
	cb.ani.do("PATCH", fmt.Sprintf("/api/checklist/%d", item.ID), map[string]any{"text": "tagih", "done": true}, nil)

	cb.move(cb.ani, card, cb.b, nil, 204)
	if got := cb.cardTitles(cb.ani, cb.board); !slices.Equal(got, []string{"Iuran", "Iuran"}) {
		t.Fatalf("board = %q", got)
	}
	var next int64
	cb.scan(&next, `SELECT id FROM cards WHERE list_id = $1`, cb.a)
	d := cb.getCard(cb.ani, next)
	if *d.Card.StartDate != "2099-01-10" || *d.Card.DueDate != "2099-01-12" || *d.Card.Repeat != "weekly" ||
		!slices.Equal(d.AssigneeIDs, []int64{budi.ID}) || len(d.Checklist) != 1 || d.Checklist[0].Done {
		t.Errorf("penerus = %+v", d)
	}
	cb.expectInbox(budi, 2, "assigned ani", "assigned ani")
	// Bolak-balik ke list selesai tidak membuat salinan lagi.
	cb.move(cb.ani, card, cb.a, nil, 204)
	cb.move(cb.ani, card, cb.b, nil, 204)
	if got := cb.cardTitles(cb.ani, cb.board); got[0] != "Iuran" {
		t.Errorf("bolak-balik = %q", got)
	}
	// Menghapus deadline ikut menghentikan pengulangan.
	cb.setDue(next, 1, nil, nil)
	if d := cb.getCard(cb.ani, next); d.Card.Repeat != nil {
		t.Errorf("masih berulang: %+v", d.Card)
	}
}

func TestTemplate(t *testing.T) {
	cb := newCardBoard(t)
	card := cb.newCard(cb.ani, cb.a, "Laporan")
	f := cb.ani.upload(card, "a.png", "\x89PNG\r\n\x1a\nisi")
	body := edit(1, "Laporan")
	body["description"] = fmt.Sprintf("![a](/api/files/%d) /api/files/%d9", f.ID, f.ID)
	body["dueDate"] = "2027-01-01"
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
	expect(t, cb.ani, "PUT", cardPath(card)+"/cover", map[string]any{"attachmentId": f.ID}, 204)

	var tpl, made Card
	if code := cb.ani.do("POST", cardPath(card)+"/template", nil, &tpl); code != 201 || !tpl.Template || tpl.DueDate != nil {
		t.Fatalf("template = %d %+v", code, tpl)
	}
	// Template tidak muncul sebagai card, arsip, atau hasil pencarian.
	if got := cb.cardTitles(cb.ani, cb.board); got[0] != "Laporan" {
		t.Errorf("board = %q", got)
	}
	if got := getJSON(t, cb.ani, "GET", boardPath(cb.board), nil, 200); !strings.Contains(got, fmt.Sprintf(`"templates":[{"id":%d,"title":"Laporan"}]`, tpl.ID)) {
		t.Errorf("daftar template = %s", got)
	}
	if got := getJSON(t, cb.ani, "GET", boardPath(cb.board)+"/archive", nil, 200); got != "[]" {
		t.Errorf("arsip = %s", got)
	}
	var found []foundCard
	if cb.ani.do("GET", "/api/search?q=laporan", nil, &found); len(found) != 1 {
		t.Errorf("pencarian = %+v", found)
	}
	for _, e := range [][2]string{{"DELETE", "/archive"}, {"PUT", "/archive"}, {"POST", "/template"}} {
		expect(t, cb.ani, e[0], cardPath(tpl.ID)+e[1], nil, 400)
	}
	expect(t, cb.ani, "PUT", cardPath(tpl.ID)+"/repeat", map[string]any{"repeat": nil}, 400)

	use := func(list, template int64) string { return fmt.Sprintf("%s/templates/%d", listPath(list), template) }
	if code := cb.ani.do("POST", use(cb.b, tpl.ID), nil, &made); code != 201 || made.Template || made.Archived || made.ListID != cb.b {
		t.Fatalf("dari template = %d %+v", code, made)
	}
	expect(t, cb.ani, "POST", use(cb.b, card), nil, 404) // bukan template
	other := cb.testApp.board(cb.ani, cb.ws)
	expect(t, cb.ani, "POST", use(cb.list(cb.ani, other, "X"), tpl.ID), nil, 404)

	d := cb.getCard(cb.ani, made.ID)
	if len(d.Attachments) != 1 || d.Card.CoverID == nil || *d.Card.CoverID != d.Attachments[0].ID ||
		d.Card.Description != fmt.Sprintf("![a](/api/files/%d) /api/files/%d9", d.Attachments[0].ID, f.ID) {
		t.Errorf("lampiran salinan = %+v", d)
	}
	// File dipakai bersama dan baru dihapus bersama pemakai terakhirnya.
	if n := cb.files(); n != 1 {
		t.Errorf("file di disk = %d", n)
	}
	expect(t, cb.ani, "DELETE", cardPath(card), nil, 204)
	expect(t, cb.ani, "DELETE", cardPath(tpl.ID), nil, 204)
	expect(t, cb.ani, "GET", filePath(d.Attachments[0].ID), nil, 200)
	expect(t, cb.ani, "DELETE", filePath(d.Attachments[0].ID), nil, 204)
	if n := cb.files(); n != 0 {
		t.Errorf("file tersisa = %d", n)
	}

	last := cb.newCard(cb.ani, cb.a, "x")
	expect(t, cb.ani, "POST", cardPath(last)+"/template", nil, 201)
	expect(t, cb.ani, "DELETE", cardPath(last), nil, 204)
	if got := getJSON(t, cb.ani, "DELETE", listPath(cb.a), nil, 409); !strings.Contains(got, "1 template") {
		t.Errorf("hapus list = %s", got)
	}

	out := cb.user("cici")
	expect(t, out, "POST", cardPath(made.ID)+"/template", nil, 404)
	expect(t, out, "PUT", cardPath(made.ID)+"/repeat", map[string]any{"repeat": nil}, 404)
	expect(t, out, "POST", use(cb.b, tpl.ID), nil, 404)
	expect(t, cb.client(), "POST", cardPath(made.ID)+"/template", nil, 401)
}

func TestReminders(t *testing.T) {
	cb := newCardBoard(t)
	mine := func(list int64, due any) int64 {
		id := cb.newCard(cb.ani, list, "Iuran")
		cb.setDue(id, 1, nil, due)
		expect(t, cb.ani, "PUT", fmt.Sprintf("%s/assignees/%d", cardPath(id), cb.ani.ID), nil, 204)
		return id
	}
	card := mine(cb.a, "2027-01-02")
	mine(cb.a, "2027-01-03")
	mine(cb.a, nil)
	mine(cb.b, "2026-01-01") // sudah selesai
	inboxOn := func(today string, unread int, want ...string) {
		t.Helper()
		var in inbox
		if code := cb.ani.do("GET", "/api/me/notifications?today="+today, nil, &in); code != 200 {
			t.Fatalf("notifikasi: %d", code)
		}
		got := titlesOf(in.Items, func(n notification) string { return n.Kind + " " + *n.DueDate })
		if in.Unread != unread || !slices.Equal(got, want) {
			t.Errorf("%s = %d %q, mau %d %q", today, in.Unread, got, unread, want)
		}
	}
	inboxOn("2026-12-31", 0)
	inboxOn("2027-01-01", 1, "due_soon 2027-01-02")
	inboxOn("2027-01-01", 1, "due_soon 2027-01-02") // tidak dobel
	inboxOn("2027-01-03", 3, "due_soon 2027-01-03", "overdue 2027-01-02", "due_soon 2027-01-02")
	// Deadline diundur: pengingat lama tidak berlaku lagi.
	cb.setDue(card, 2, nil, "2027-02-01")
	inboxOn("2027-01-03", 1, "due_soon 2027-01-03")
	inboxOn("2027-01-31", 3, "due_soon 2027-02-01", "overdue 2027-01-03", "due_soon 2027-01-03")
	cb.move(cb.ani, card, cb.b, nil, 204)
	inboxOn("2027-01-31", 2, "overdue 2027-01-03", "due_soon 2027-01-03")
	expect(t, cb.ani, "GET", "/api/me/notifications?today=besok", nil, 400)
}
