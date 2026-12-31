package app

import (
	"sync"
	"time"
)

type hit struct {
	n     int
	start time.Time
}

// limiter membatasi percobaan per kunci dalam window tetap, di memori.
type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string]hit
	swept  time.Time
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window, hits: map[string]hit{}}
}

// allow mencatat satu percobaan; false berarti kunci sudah penuh.
func (l *limiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.swept) >= l.window {
		for k, h := range l.hits {
			if now.Sub(h.start) >= l.window {
				delete(l.hits, k)
			}
		}
		l.swept = now
	}
	h := l.hits[key]
	if now.Sub(h.start) >= l.window {
		h = hit{start: now}
	}
	if h.n >= l.max {
		return false
	}
	h.n++
	l.hits[key] = h
	return true
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.hits, key)
}
