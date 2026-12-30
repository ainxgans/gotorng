# gotong

Papan kanban kolaboratif untuk tim kecil. Backend Go dan Postgres, frontend React (Mantine). Hasil build frontend di-embed, jadi production cukup satu binary.

Butuh Go 1.25+, Node.js 22.22+, dan Docker (untuk Postgres).

## Development

```sh
docker compose up -d --wait        # Postgres di localhost:5433
go run .                           # API di :8080
```

Di terminal lain:

```sh
npm --prefix web ci
npm --prefix web run dev           # http://localhost:5173, /api diteruskan ke :8080
```

Skema database dibuat dan diperbarui otomatis saat aplikasi mulai.

Pemeriksaan (test Go memakai Postgres di atas):

```sh
go vet ./... && go test -race ./...
npm --prefix web test
npm --prefix web run lint
```

## Production

```sh
npm --prefix web ci
npm --prefix web run build         # wajib sebelum go build, hasilnya di-embed
go build -o gotong .
APP_ENV=production DATABASE_URL='postgres://user:password@host:5432/gotong' ./gotong
```

Jalankan di belakang reverse proxy dengan HTTPS dan HTTP/2. Dengan `APP_ENV=production` cookie session hanya dikirim lewat HTTPS, jadi login tidak akan berfungsi lewat HTTP biasa. Proxy tidak boleh mem-buffer atau memutus cepat `/api/boards/{id}/events` (SSE).

### Variabel lingkungan

| Nama | Default | Keterangan |
|---|---|---|
| `DATABASE_URL` | `postgres://gotong:gotong@localhost:5433/gotong` | Koneksi Postgres |
| `ADDR` | `:8080` | Alamat listen |
| `APP_ENV` | kosong | `production` membuat cookie `Secure` |
| `TRUST_PROXY` | kosong | `true` membaca IP klien dari `X-Forwarded-For` untuk batas login. Aktifkan hanya di belakang proxy yang mengisi header itu |
| `TEST_DATABASE_URL` | sama dengan default `DATABASE_URL` | Hanya untuk test Go |

## Reset password

```sh
./gotong reset-password budi@contoh.id
```

Password baru dibaca dari stdin (minimal 8 karakter, maksimal 72 byte), dan semua session user itu dihapus. Pakai `DATABASE_URL` yang sama dengan server.

**Password yang diketik tampil di layar.** Untuk menyembunyikannya, matikan echo terminal:

```sh
stty -echo; ./gotong reset-password budi@contoh.id; stty echo
```

atau kirim lewat pipe, supaya password juga tidak masuk riwayat shell:

```sh
read -rs PW && printf '%s\n' "$PW" | ./gotong reset-password budi@contoh.id; unset PW
```

## Backup

```sh
docker compose exec -T db pg_dump -U gotong -Fc gotong > gotong.dump
```

Pulihkan ke database baru, lalu arahkan `DATABASE_URL` ke sana:

```sh
docker compose exec -T db createdb -U gotong gotong_pulih
docker compose exec -T db pg_restore -U gotong -d gotong_pulih --no-owner < gotong.dump
```

Untuk Postgres di luar Docker, pakai `pg_dump -Fc "$DATABASE_URL" > gotong.dump`.

## Batasan

- **Hanya satu instance.** Sinyal realtime, status online, dan batas percobaan login disimpan di memori proses.
- **Maksimal sekitar 6 tab board per browser tanpa HTTP/2.** Tiap tab memegang satu koneksi SSE, dan browser membatasi sekitar 6 koneksi HTTP/1.1 per host. Aplikasi ini sendiri hanya melayani HTTP/1.1, jadi pakai proxy HTTP/2 di production.
