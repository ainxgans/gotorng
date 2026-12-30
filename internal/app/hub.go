package app

import (
	"cmp"
	"slices"
	"sync"
)

type OnlineUser struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

type subscriber struct {
	changed, presence chan struct{}
	done              chan struct{}
	boardID           int64
	user              OnlineUser
}

// hub menyimpan koneksi realtime per board. Entri board yang kosong dibuang.
type hub struct {
	mu     sync.Mutex
	boards map[int64]map[*subscriber]struct{}
	closed bool
}

func newHub() *hub { return &hub{boards: map[int64]map[*subscriber]struct{}{}} }

// signal tidak memblokir; sinyal yang menumpuk digabung jadi satu.
func signal(c chan struct{}) {
	select {
	case c <- struct{}{}:
	default:
	}
}

func (h *hub) subscribe(boardID int64, u User) *subscriber {
	s := &subscriber{
		changed: make(chan struct{}, 1), presence: make(chan struct{}, 1), done: make(chan struct{}),
		boardID: boardID, user: OnlineUser{u.ID, u.Name},
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		close(s.done)
		return s
	}
	first := !h.has(boardID, u.ID)
	if h.boards[boardID] == nil {
		h.boards[boardID] = map[*subscriber]struct{}{}
	}
	h.boards[boardID][s] = struct{}{}
	if first {
		h.signalPresence(boardID)
	} else {
		signal(s.presence)
	}
	return s
}

func (h *hub) unsubscribe(s *subscriber) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.remove(s)
}

// remove aman dipanggil berulang: subscriber yang sudah dibuang diabaikan.
func (h *hub) remove(s *subscriber) {
	subs := h.boards[s.boardID]
	if _, ok := subs[s]; !ok {
		return
	}
	delete(subs, s)
	close(s.done)
	if len(subs) == 0 {
		delete(h.boards, s.boardID)
	} else if !h.has(s.boardID, s.user.ID) {
		h.signalPresence(s.boardID)
	}
}

func (h *hub) has(boardID, userID int64) bool {
	for s := range h.boards[boardID] {
		if s.user.ID == userID {
			return true
		}
	}
	return false
}

func (h *hub) signalPresence(boardID int64) {
	for s := range h.boards[boardID] {
		signal(s.presence)
	}
}

func (h *hub) changed(boardID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.boards[boardID] {
		signal(s.changed)
	}
}

func (h *hub) kick(userID int64, boardIDs []int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, id := range boardIDs {
		for s := range h.boards[id] {
			if s.user.ID == userID {
				h.remove(s)
			}
		}
	}
}

func (h *hub) online(boardID int64) []OnlineUser {
	h.mu.Lock()
	defer h.mu.Unlock()
	users := []OnlineUser{}
	for s := range h.boards[boardID] {
		users = append(users, s.user)
	}
	slices.SortFunc(users, func(a, b OnlineUser) int {
		return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	return slices.Compact(users)
}

func (h *hub) close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.closed = true
	for _, subs := range h.boards {
		for s := range subs {
			close(s.done)
		}
	}
	clear(h.boards)
}
