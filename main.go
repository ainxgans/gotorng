package main

import (
	"cmp"
	"context"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"gotong/internal/app"
	"gotong/migrations"
)

//go:embed all:web/dist
var dist embed.FS

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := app.OpenDB(ctx, cmp.Or(os.Getenv("DATABASE_URL"), "postgres://gotong:gotong@localhost:5433/gotong"))
	if err != nil {
		return err
	}
	defer db.Close()
	if err := app.Migrate(ctx, db, migrations.FS); err != nil {
		return err
	}
	static, err := fs.Sub(dist, "web/dist")
	if err != nil {
		return err
	}
	a := app.New(db, static, app.Config{
		Production: os.Getenv("APP_ENV") == "production",
		TrustProxy: os.Getenv("TRUST_PROXY") == "true",
	})
	// Tanpa WriteTimeout karena koneksi SSE berumur panjang.
	srv := &http.Server{
		Addr:              cmp.Or(os.Getenv("ADDR"), ":8080"),
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Printf("gotong berjalan di %s", srv.Addr)

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	stop() // sinyal kedua langsung mematikan proses
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	if errors.Is(err, context.DeadlineExceeded) {
		log.Print("shutdown melewati 10 detik, koneksi tersisa ditutup paksa")
		return srv.Close()
	}
	return err
}
