package main

import (
	"bufio"
	"cmp"
	"context"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"gotong/internal/app"
	"gotong/migrations"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed all:web/dist
var dist embed.FS

func main() {
	cmd := run
	if len(os.Args) > 1 {
		cmd = resetPassword
	}
	if err := cmd(); err != nil {
		log.Fatal(err)
	}
}

func openDB(ctx context.Context) (*pgxpool.Pool, error) {
	db, err := app.OpenDB(ctx, cmp.Or(os.Getenv("DATABASE_URL"), "postgres://gotong:gotong@localhost:5433/gotong"))
	if err != nil {
		return nil, err
	}
	if err := app.Migrate(ctx, db, migrations.FS); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func resetPassword() error {
	if len(os.Args) != 3 || os.Args[1] != "reset-password" {
		return errors.New("pemakaian: gotong reset-password <email>")
	}
	fmt.Fprint(os.Stderr, "Password baru: ")
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil && err != io.EOF {
		return fmt.Errorf("gagal membaca password: %w", err)
	}
	if s, ok := strings.CutSuffix(line, "\n"); ok {
		line = strings.TrimSuffix(s, "\r")
	}

	ctx := context.Background()
	db, err := openDB(ctx)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := app.ResetPassword(ctx, db, os.Args[2], line); err != nil {
		return fmt.Errorf("gagal mereset password: %w", err)
	}
	fmt.Println("Password berhasil direset; semua session user tersebut dihapus.")
	return nil
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := openDB(ctx)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := app.DeleteExpiredSessions(ctx, db); err != nil {
		log.Printf("gagal menghapus session kedaluwarsa: %v", err)
	}
	static, err := fs.Sub(dist, "web/dist")
	if err != nil {
		return err
	}
	a := app.New(db, static, app.Config{
		Production: os.Getenv("APP_ENV") == "production",
		TrustProxy: os.Getenv("TRUST_PROXY") == "true",
		UploadDir:  cmp.Or(os.Getenv("UPLOAD_DIR"), "uploads"),
	})
	// Tanpa WriteTimeout karena koneksi SSE berumur panjang.
	srv := &http.Server{
		Addr:              cmp.Or(os.Getenv("ADDR"), ":8080"),
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	srv.RegisterOnShutdown(a.Close)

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
