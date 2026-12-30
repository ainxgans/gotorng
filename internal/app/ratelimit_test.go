package app

import (
	"testing"
	"time"
)

func TestLimiterWindow(t *testing.T) {
	l := newLimiter(2, time.Minute)
	now := time.Unix(1000, 0)
	for i, want := range []bool{true, true, false} {
		if got := l.allow("a", now); got != want {
			t.Fatalf("percobaan %d: %v", i+1, got)
		}
	}
	if !l.allow("b", now) {
		t.Fatal("kunci lain ikut dibatasi")
	}
	if l.allow("a", now.Add(time.Minute-time.Nanosecond)) {
		t.Fatal("window belum lewat")
	}
	if !l.allow("a", now.Add(time.Minute)) {
		t.Fatal("window sudah lewat")
	}
	if _, ok := l.hits["b"]; ok {
		t.Fatal("entri kedaluwarsa tidak dibuang")
	}
	l.allow("a", now.Add(time.Minute))
	l.reset("a")
	if !l.allow("a", now.Add(time.Minute)) {
		t.Fatal("reset tidak membuka kunci")
	}
}
