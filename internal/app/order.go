package app

import (
	"context"
	"slices"

	"github.com/jackc/pgx/v5"
)

// placeBefore memindahkan id ke tepat sebelum before; nil atau tidak ketemu berarti paling belakang.
// before yang sama dengan id tidak mengubah urutan bila id sudah ada di ids.
func placeBefore(ids []int64, id int64, before *int64) []int64 {
	if before != nil && *before == id && slices.Contains(ids, id) {
		return slices.Clone(ids)
	}
	out := slices.DeleteFunc(slices.Clone(ids), func(x int64) bool { return x == id })
	at := len(out)
	if before != nil {
		if i := slices.Index(out, *before); i >= 0 {
			at = i
		}
	}
	return slices.Insert(out, at, id)
}

// saveOrder menomori ulang position mulai 0. table hanya konstanta "lists" atau "cards".
func saveOrder(ctx context.Context, tx pgx.Tx, table string, ids []int64) error {
	_, err := tx.Exec(ctx, `UPDATE `+table+` t SET position = o.n - 1
		FROM unnest($1::bigint[]) WITH ORDINALITY AS o(id, n) WHERE t.id = o.id`, ids)
	return err
}
