package app

import (
	"fmt"
	"slices"
	"testing"
)

func TestNewMentions(t *testing.T) {
	old := "halo [@Budi](/u/2)"
	if got := newMentions(old, old+" dan [@Cici](/u/3), [tautan](/api/files/9) @Dodi (/u/4)"); !slices.Equal(got, []int64{3}) {
		t.Errorf("mention baru = %v", got)
	}
}

func (cb cardBoard) inbox(c *testClient) (out inbox) {
	cb.t.Helper()
	if code := c.do("GET", "/api/me/notifications", nil, &out); code != 200 {
		cb.t.Fatalf("notifikasi: %d", code)
	}
	return out
}

func (cb cardBoard) expectInbox(c *testClient, unread int, want ...string) inbox {
	cb.t.Helper()
	in := cb.inbox(c)
	got := titlesOf(in.Items, func(n notification) string { return n.Kind + " " + n.ActorName })
	if in.Unread != unread || !slices.Equal(got, want) {
		cb.t.Errorf("notifikasi user %d = %d %q, mau %d %q", c.ID, in.Unread, got, unread, want)
	}
	return in
}

func TestNotifications(t *testing.T) {
	cb := newCardBoard(t)
	budi, cici, dodi := cb.user("budi"), cb.user("cici"), cb.user("dodi")
	cb.workspaceJoin(cb.ws, budi)
	cb.workspaceJoin(cb.ws, cici)
	card := cb.newCard(cb.ani, cb.a, "1")
	at := func(c *testClient) string { return fmt.Sprintf("[@x](/u/%d)", c.ID) }
	assign := fmt.Sprintf("%s/assignees/%d", cardPath(card), budi.ID)

	// Ditugaskan, dibatalkan, lalu ditugaskan lagi: cukup satu. Menugaskan diri sendiri tidak dicatat.
	for _, method := range []string{"PUT", "PUT", "DELETE", "PUT"} {
		expect(t, cb.ani, method, assign, nil, 204)
	}
	expect(t, cb.ani, "PUT", fmt.Sprintf("%s/assignees/%d", cardPath(card), cb.ani.ID), nil, 204)
	cb.expectInbox(budi, 1, "assigned ani")

	// Yang disebut tidak mendapat notifikasi ganda; orang luar tidak mendapat apa pun.
	c := cb.newComment(cb.ani, card, at(budi)+at(budi)+at(dodi)+at(cb.ani))
	cb.expectInbox(budi, 2, "mentioned ani", "assigned ani")
	cb.expectInbox(dodi, 0)
	// Pemberi komentar sebelumnya ikut diberi tahu.
	cb.newComment(budi, card, "oke")
	cb.expectInbox(cb.ani, 1, "commented budi")

	// Mengubah komentar atau deskripsi hanya memberi tahu yang baru disebut.
	expect(t, cb.ani, "PATCH", commentPath(c.ID), map[string]string{"body": at(budi) + at(cici)}, 200)
	body := edit(1, "1")
	body["description"] = at(cici)
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
	body["version"], body["title"] = 2, "judul"
	expect(t, cb.ani, "PATCH", cardPath(card), body, 200)
	in := cb.expectInbox(cici, 2, "mentioned ani", "mentioned ani")
	if n := in.Items[1]; n.CardID != card || n.BoardID != cb.board || n.Snippet != at(budi)+at(cici) || n.CardTitle != "judul" {
		t.Errorf("isi = %+v", n)
	}
	cb.expectInbox(budi, 2, "mentioned ani", "assigned ani")

	expect(t, cici, "POST", "/api/me/notifications/read", map[string]any{"upTo": in.Items[1].ID}, 204)
	if in := cb.expectInbox(cici, 1, "mentioned ani", "mentioned ani"); in.Items[0].Read || !in.Items[1].Read {
		t.Errorf("terbaca = %+v", in.Items)
	}
	expect(t, budi, "PUT", cardPath(card)+"/seen", nil, 204)
	cb.expectInbox(budi, 0, "mentioned ani", "assigned ani")
	cb.expectInbox(cici, 1, "mentioned ani", "mentioned ani")

	expect(t, dodi, "PUT", cardPath(card)+"/seen", nil, 404)
	expect(t, cb.client(), "GET", "/api/me/notifications", nil, 401)
	expect(t, cb.client(), "POST", "/api/me/notifications/read", nil, 401)

	expect(t, cb.ani, "DELETE", commentPath(c.ID), nil, 204)
	cb.expectInbox(budi, 0, "assigned ani")
	expect(t, cb.ani, "DELETE", memberPath(cb.ws, budi.ID), nil, 204)
	cb.expectInbox(budi, 0)
	expect(t, cb.ani, "DELETE", cardPath(card), nil, 204)
	cb.expectInbox(cici, 0)
}
