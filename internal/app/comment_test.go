package app

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

func commentsPath(card int64) string { return cardPath(card) + "/comments" }
func commentPath(id int64) string    { return fmt.Sprintf("/api/comments/%d", id) }

func (ta *testApp) newComment(c *testClient, card int64, body string) (out comment) {
	ta.t.Helper()
	if code := c.do("POST", commentsPath(card), map[string]string{"body": body}, &out); code != 201 {
		ta.t.Fatalf("buat komentar: %d", code)
	}
	return out
}

func commentBodies(comments []comment) string {
	out := []string{}
	for _, c := range comments {
		out = append(out, c.Body)
	}
	return strings.Join(out, "|")
}

func TestComments(t *testing.T) {
	rt := newRealtime(t)
	card := rt.newCard(rt.ani, rt.a, "1")
	if raw := getJSON(t, rt.ani, "GET", cardPath(card), nil, 200); !strings.Contains(raw, `"comments":[]`) {
		t.Errorf("tanpa komentar: %s", raw)
	}

	first := rt.newComment(rt.budi, card, "\n \n    kode\nbaris dua  \n\n")
	if first.ID == 0 || first.UserID != rt.budi.ID || first.UserName != "budi" || first.Body != "    kode\nbaris dua" {
		t.Errorf("komentar = %+v", first)
	}
	if time.Since(first.CreatedAt).Abs() > time.Minute {
		t.Errorf("createdAt = %v", first.CreatedAt)
	}
	second := rt.newComment(rt.ani, card, strings.Repeat("é", 10000))

	for _, body := range []any{
		map[string]string{"body": "  "},
		map[string]string{"body": strings.Repeat("é", 10001)},
		map[string]string{"body": "a\x00b"},
		map[string]string{},
		nil,
	} {
		expect(t, rt.ani, "POST", commentsPath(card), body, 400)
	}

	d := rt.getCard(rt.ani, card)
	if len(d.Comments) != 2 || !d.Comments[0].CreatedAt.Equal(first.CreatedAt) {
		t.Fatalf("komentar di detail = %+v", d.Comments)
	}
	d.Comments[0].CreatedAt, d.Comments[1].CreatedAt = first.CreatedAt, second.CreatedAt
	if want := []comment{first, second}; !reflect.DeepEqual(d.Comments, want) {
		t.Errorf("urutan komentar salah: %d, %d", d.Comments[0].ID, d.Comments[1].ID)
	}
	if d.Card.Version != 1 {
		t.Errorf("version = %d", d.Card.Version)
	}
	if a := d.Activities[0]; a.Kind != "comment_added" || string(a.Data) != "{}" || a.UserName != "ani" {
		t.Errorf("activity = %s %s %s", a.Kind, a.Data, a.UserName)
	}

	// Komentar anggota yang dikeluarkan tetap terlihat, tapi ia tidak bisa menghapusnya.
	expect(t, rt.ani, "DELETE", memberPath(rt.ws, rt.budi.ID), nil, 204)
	if got := rt.getCard(rt.ani, card).Comments; len(got) != 2 || got[0].UserName != "budi" {
		t.Errorf("setelah dikeluarkan: %+v", got)
	}
	expect(t, rt.budi, "DELETE", commentPath(first.ID), nil, 404)
}

func TestDeleteComment(t *testing.T) {
	rt := newRealtime(t)
	cici := rt.user("cici")
	rt.workspaceJoin(rt.ws, cici)
	card := rt.newCard(rt.ani, rt.a, "1")
	own := rt.newComment(rt.budi, card, "satu")
	other := rt.newComment(rt.budi, card, "dua")
	rt.newComment(rt.ani, card, "tiga")

	expect(t, cici, "DELETE", commentPath(own.ID), nil, 403)
	expect(t, rt.budi, "DELETE", commentPath(own.ID), nil, 204)
	expect(t, rt.budi, "DELETE", commentPath(own.ID), nil, 404)
	expect(t, rt.ani, "DELETE", commentPath(other.ID), nil, 204)

	d := rt.getCard(rt.ani, card)
	if got := commentBodies(d.Comments); got != "tiga" {
		t.Errorf("sisa komentar = %q", got)
	}
	if len(d.Activities) != 4 {
		t.Errorf("hapus komentar tidak boleh dicatat: %d activity", len(d.Activities))
	}
}

func TestCommentOutsider(t *testing.T) {
	rt := newRealtime(t)
	out := rt.user("dodi")
	card := rt.newCard(rt.ani, rt.a, "1")
	id := rt.newComment(rt.ani, card, "rahasia").ID
	body := map[string]string{"body": "x"}

	expect(t, out, "POST", commentsPath(card), body, 404)
	expect(t, rt.ani, "POST", commentsPath(999999), body, 404)
	foreign := getJSON(t, out, "DELETE", commentPath(id), nil, 404)
	if missing := getJSON(t, out, "DELETE", commentPath(999999), nil, 404); missing != foreign {
		t.Errorf("respons berbeda: %s vs %s", foreign, missing)
	}
	expect(t, rt.ani, "DELETE", "/api/comments/x", nil, 404)
	expect(t, rt.client(), "POST", commentsPath(card), body, 401)
	expect(t, rt.client(), "DELETE", commentPath(id), nil, 401)

	if got := commentBodies(rt.getCard(rt.ani, card).Comments); got != "rahasia" {
		t.Errorf("komentar = %q", got)
	}
}

// Lolos pemeriksaan akses, lalu targetnya dihapus selagi request menunggu lock board.
func TestCommentTargetDeletedWhileWaiting(t *testing.T) {
	rt := newRealtime(t)
	card := rt.newCard(rt.ani, rt.a, "1")
	id := rt.newComment(rt.ani, card, "x").ID

	rt.whileBoardLocked(rt.board, func() { expect(t, rt.ani, "DELETE", commentPath(id), nil, 404) },
		`DELETE FROM comments WHERE id = $1`, id)
	rt.whileBoardLocked(rt.board, func() { expect(t, rt.ani, "POST", commentsPath(card), map[string]string{"body": "y"}, 404) },
		`DELETE FROM cards WHERE id = $1`, card)
}

func TestCommentSignals(t *testing.T) {
	rt := newRealtime(t)
	card := rt.newCard(rt.ani, rt.a, "1")
	b := rt.budi.stream(rt.board)
	b.next()

	id := rt.newComment(rt.ani, card, "halo").ID
	b.expect(changedEvent)
	expect(t, rt.budi, "DELETE", commentPath(id), nil, 403)
	b.quiet()
	expect(t, rt.ani, "DELETE", commentPath(id), nil, 204)
	b.expect(changedEvent)
}
