package app

import (
	"slices"
	"testing"
)

func drain(subs ...*subscriber) {
	for _, s := range subs {
		for _, c := range []chan struct{}{s.changed, s.presence} {
			select {
			case <-c:
			default:
			}
		}
	}
}

func ended(s *subscriber) bool {
	select {
	case <-s.done:
		return true
	default:
		return false
	}
}

func TestHubCoalesces(t *testing.T) {
	h := newHub()
	s := h.subscribe(1, User{ID: 1, Name: "ani"})
	for range 1000 {
		h.changed(1)
	}
	if len(s.changed) != 1 {
		t.Errorf("sinyal menunggu = %d", len(s.changed))
	}
}

func TestHubPresence(t *testing.T) {
	h := newHub()
	budi, ani := User{ID: 1, Name: "budi", Email: "b@test.id"}, User{ID: 2, Name: "ani"}
	online := func(want ...OnlineUser) {
		t.Helper()
		if got := h.online(1); got == nil || !slices.Equal(got, want) {
			t.Errorf("online = %#v, mau %v", got, want)
		}
	}
	online()

	tab1 := h.subscribe(1, budi)
	other := h.subscribe(1, ani)
	if len(tab1.presence) != 1 || len(other.presence) != 1 {
		t.Error("koneksi baru harus memberi sinyal presence")
	}
	drain(tab1, other)

	tab2 := h.subscribe(1, budi)
	if len(tab2.presence) != 1 || len(tab1.presence)+len(other.presence) != 0 {
		t.Error("tab kedua hanya memberi sinyal ke dirinya sendiri")
	}
	online(OnlineUser{2, "ani"}, OnlineUser{1, "budi"})

	h.unsubscribe(tab1)
	if len(other.presence) != 0 {
		t.Error("menutup satu dari dua tab tidak boleh memberi sinyal")
	}
	online(OnlineUser{2, "ani"}, OnlineUser{1, "budi"})

	h.unsubscribe(tab2)
	if len(other.presence) != 1 {
		t.Error("tab terakhir ditutup harus memberi sinyal")
	}
	online(OnlineUser{2, "ani"})
}

func TestHubLifecycle(t *testing.T) {
	h := newHub()
	ani, budi := User{ID: 1, Name: "ani"}, User{ID: 2, Name: "budi"}
	a, b1, b2 := h.subscribe(1, ani), h.subscribe(1, budi), h.subscribe(1, budi)
	b3, elsewhere := h.subscribe(2, budi), h.subscribe(3, budi)
	drain(a, b1, b2, b3, elsewhere)

	h.kick(budi.ID, []int64{1, 2, 99})
	if !ended(b1) || !ended(b2) || !ended(b3) || ended(a) || ended(elsewhere) {
		t.Error("kick memutus koneksi yang salah")
	}
	if len(a.presence) != 1 {
		t.Error("kick harus memberi sinyal presence")
	}
	h.unsubscribe(b1)
	h.unsubscribe(b3)
	h.unsubscribe(a)
	h.unsubscribe(a)
	h.unsubscribe(elsewhere)
	if len(h.boards) != 0 {
		t.Errorf("entri board tersisa: %d", len(h.boards))
	}

	s := h.subscribe(1, ani)
	h.close()
	h.close()
	late := h.subscribe(1, ani)
	if !ended(s) || !ended(late) || len(h.boards) != 0 {
		t.Error("close harus mengakhiri semua koneksi, termasuk yang datang belakangan")
	}
	h.changed(1)
	h.unsubscribe(s)
	h.unsubscribe(late)
}
