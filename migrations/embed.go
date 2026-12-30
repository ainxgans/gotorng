// Package migrations berisi file SQL yang di-embed ke binary.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
