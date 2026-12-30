package app

import (
	"slices"
	"testing"
)

func TestPlaceBefore(t *testing.T) {
	p := func(n int64) *int64 { return &n }
	for _, c := range []struct {
		name   string
		ids    []int64
		id     int64
		before *int64
		want   []int64
	}{
		{"ke depan", []int64{1, 2, 3}, 3, p(1), []int64{3, 1, 2}},
		{"ke tengah", []int64{1, 2, 3}, 1, p(3), []int64{2, 1, 3}},
		{"nil ke belakang", []int64{1, 2, 3}, 1, nil, []int64{2, 3, 1}},
		{"acuan tidak ada", []int64{1, 2, 3}, 1, p(9), []int64{2, 3, 1}},
		{"acuan diri sendiri", []int64{1, 2, 3}, 2, p(2), []int64{1, 2, 3}},
		{"masuk dari list lain", []int64{1, 2}, 9, p(2), []int64{1, 9, 2}},
		{"dari list lain, acuan diri sendiri", []int64{1, 2}, 9, p(9), []int64{1, 2, 9}},
		{"list kosong", nil, 9, nil, []int64{9}},
	} {
		in := slices.Clone(c.ids)
		if got := placeBefore(c.ids, c.id, c.before); !slices.Equal(got, c.want) {
			t.Errorf("%s: %v, mau %v", c.name, got, c.want)
		}
		if !slices.Equal(c.ids, in) {
			t.Errorf("%s: input berubah jadi %v", c.name, c.ids)
		}
	}
}
