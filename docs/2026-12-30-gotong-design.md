# Desain: gotong v1

Status: disetujui 2026-12-30

## Tujuan

Board kerja bersama untuk tim kecil: beberapa orang di board yang sama, dan perubahan satu orang langsung terlihat oleh yang lain. Project ini juga sarana memperdalam Go, jadi realtime, transaksi, dan permission ditulis sendiri.

Berbeda dari `personal-dashboard`, yang dipakai sendirian dan tidak punya kolaborasi.

**Berhasil kalau:** dua orang bisa bergabung ke satu workspace lewat link, menggeser card bersamaan tanpa urutan rusak, dan melihat perubahan satu sama lain dalam sekitar satu detik.

**Gagal kalau:** ada perubahan yang hilang diam-diam, atau data workspace terbaca oleh orang luar.

## Lingkup

Masuk v1:

- Daftar, login, logout
- Workspace dengan role `owner` dan `member`, gabung lewat link undangan
- Board, list, card, dengan drag & drop
- Card: judul, deskripsi Markdown, satu assignee, deadline
- Komentar dan riwayat aktivitas
- Update realtime dan daftar anggota yang sedang online

Ditunda: editor block ala Notion, sprint, custom workflow, automation, notifikasi email/Telegram, lampiran, label, pencarian, edit teks bersamaan, aplikasi mobile.

### Tambahan 2026-12-31: card yang lebih kaya

- Deskripsi dan komentar memakai editor visual (Tiptap), tetapi tetap disimpan sebagai Markdown. Tulisan yang tidak bisa dibuka utuh oleh editor (tabel, daftar tugas) diedit sebagai Markdown mentah.
- Lampiran disimpan di `UPLOAD_DIR` dan hanya bisa dibuka anggota workspace. Tipe file ditebak dari isinya; hanya gambar, video, dan audio umum yang tampil di browser.
- Card punya beberapa penanggung jawab, label per board, prioritas, tanggal mulai, checklist, dan sampul.
- Prioritas dan tanggal ikut `version`. Penanggung jawab, label, checklist, dan lampiran tidak, karena tiap aksinya berdiri sendiri dan tidak saling menimpa.

### Tambahan 2026-12-31: pemakaian harian

- **Tugas saya** (`/tugas`): card yang dipegang user di semua workspace, tanpa arsip dan tanpa list "selesai".
- **Arsip:** card yang diarsipkan tetap memegang `position` di list-nya, jadi kembali ke tempat semula. List yang masih punya card di arsip tidak bisa dihapus.
- **Pencarian** (Ctrl+K): judul dan deskripsi di semua board user, termasuk arsip. Board bisa disaring menurut label dan prioritas.
- Komentar bisa diubah penulisnya saja; owner hanya bisa menghapus.
- User bisa mengganti nama dan password sendiri; ganti password mengeluarkan perangkat lain.

### Tambahan 2026-12-31: mention dan notifikasi

- **Mention** ditulis dengan `@` di komentar atau deskripsi, dan disimpan sebagai link Markdown `[@Nama](/u/id)`.
- **Notifikasi** (`/notifikasi`): ditugaskan, disebut, atau ada komentar baru di card yang dipegang atau pernah dikomentari. Tidak pernah untuk tindakan sendiri, dan hanya untuk anggota workspace.
- Notifikasi sebuah card terbaca saat card itu dibuka. Di dalam board pembaruannya realtime, di halaman lain dicek tiap menit.

### Tambahan 2026-12-31: pengingat, card berulang, dan template

- **Pengingat deadline** masuk ke notifikasi penanggung jawab saat card jatuh tempo besok atau hari ini, dan sekali lagi saat sudah lewat. Dibuat ketika aplikasi meminta notifikasi, memakai tanggal di perangkat user, jadi tidak ada penjadwal di server.
- **Card berulang** (harian, mingguan, bulanan) wajib punya deadline. Penerusnya dibuat di list pertama saat card masuk ke list paling kanan, bukan menurut jam. Pengulangan pindah ke penerusnya, dan deadline yang sudah lewat dilompati.
- **Template** adalah card arsip bertanda `template` milik satu board. Salinannya membawa deskripsi, label, penanggung jawab, prioritas, checklist, dan lampiran, tanpa tanggal, komentar, atau pengulangan.
- Card salinan memakai file lampiran yang sama di disk; file dihapus bersama lampiran terakhir yang memakainya.

## Pendekatan

| Pilihan | Trade-off |
|---|---|
| **A. Go stdlib + pgx, React (Vite)** | Dipilih. Paling banyak belajar Go; login dan session dibuat sendiri. |
| B. Laravel for Go + Inertia | Paling cepat jadi, tapi bagian intinya diurus framework. |
| C. Go + template HTML | Paling ringkas, tapi drag & drop dan realtime cepat ribet. |

## Arsitektur

```
Browser (React) ── HTTP JSON ──> Go net/http ── pgx ──> Postgres
       ^                             │
       └────────── SSE ───── hub di memori
```

- Satu binary Go. Hasil build React di-embed dengan `embed`.
- Development: Vite dev server mem-proxy `/api` ke Go.
- Dependency Go: `pgx/v5` dan `golang.org/x/crypto` (bcrypt).
- Frontend: React + TypeScript, Mantine (`core`, `dates`, `hooks`, `notifications`) + dayjs, Tabler icons, font Instrument Sans, TanStack Query, react-router, dnd-kit, react-markdown.
- Migration: file SQL di-embed, dijalankan berurutan saat start, dicatat di tabel `schema_migrations`.

```
gotong/
  main.go
  internal/     handler, query, hub SSE
  migrations/
  web/          React
  docker-compose.yml
```

## Data

| Tabel | Kolom penting |
|---|---|
| `users` | email (unik, case-insensitive), name, password_hash |
| `sessions` | token_hash, user_id, expires_at |
| `workspaces` | name, invite_token |
| `workspace_members` | workspace_id, user_id, role; unik per pasangan |
| `boards` | workspace_id, name |
| `lists` | board_id, name, position |
| `cards` | list_id, title, description, assignee_id, due_date, position, version |
| `comments` | card_id, user_id, body, created_at |
| `activities` | board_id, card_id (nullable), user_id, kind, data JSONB, created_at |

`due_date` bertipe `DATE`, tanpa jam dan zona waktu.

## Perilaku penting

**Memindahkan card.** Klien mengirim list tujuan dan card yang ada tepat sesudahnya (`before_card_id`, kosong berarti paling bawah). Server mengunci baris board dengan `FOR UPDATE`, menomori ulang `position` di list yang terdampak, dan menulis aktivitas dalam transaksi yang sama. Dua orang yang menggeser bersamaan diproses bergantian, jadi urutan selalu konsisten. Kalau card acuan sudah pindah, card ditaruh paling bawah.

**Mengedit card.** Klien mengirim `version` yang terakhir dibaca. Kalau sudah berubah, server menjawab `409`. UI mempertahankan tulisan pengguna dan menampilkan versi terbaru, supaya pengguna yang memutuskan.

**Realtime.** Setelah commit, hub mengirim sinyal "board berubah" ke semua koneksi board itu, lalu klien memuat ulang board. Isi card tidak dikirim lewat SSE. Klien juga memuat ulang setiap kali tersambung kembali, jadi sinyal yang terlewat tidak membuat tampilan basi. Klien lambat tidak menahan yang lain karena sinyal yang menumpuk digabung.

Batasnya: hub ada di memori, jadi hanya untuk satu instance server. Kalau nanti perlu lebih, sinyal dipindah ke Postgres `LISTEN/NOTIFY`.

**Permission.** Semua endpoint workspace memeriksa keanggotaan. Orang luar mendapat `404`.

| Aksi | Member | Owner |
|---|---|---|
| Buat dan ubah board, list, card | ya | ya |
| Hapus card dan list kosong | ya | ya |
| Hapus komentar | milik sendiri | semua |
| Hapus board, keluarkan anggota, lihat dan ganti link undangan | tidak | ya |

Satu workspace punya satu owner, yaitu pembuatnya, dan owner tidak bisa keluar di v1. Anggota yang dikeluarkan dilepas dari card yang ditugaskan padanya, dan koneksi SSE-nya diputus.

**Keamanan.**

- Password di-hash dengan bcrypt, minimal 8 karakter dan maksimal 72 byte (batas bcrypt).
- Session berupa token acak di cookie `HttpOnly`, `Secure` (di production), `SameSite=Lax`, berlaku 30 hari. Database hanya menyimpan hash-nya.
- Perlindungan CSRF memakai `http.CrossOriginProtection` bawaan Go 1.25.
- Percobaan login dibatasi per IP dan email.
- Token undangan acak 128-bit. Membuka link menampilkan konfirmasi, dan bergabung baru terjadi setelah tombol ditekan.
- HTML mentah di Markdown tidak dirender.

Lupa password: belum ada email di v1, jadi disediakan perintah `gotong reset-password <email>` di server.

## Layar

1. Login / daftar
2. Daftar workspace dan board
3. Board: list berjajar, anggota online di atas
4. Detail card (modal): deskripsi, assignee, deadline, komentar, aktivitas
5. Pengaturan workspace: anggota dan link undangan

Memindahkan card juga bisa lewat keyboard dan lewat pilihan list di detail card.

## Pengujian

Test integrasi Go dengan Postgres asli untuk bagian yang paling berisiko:

- Banyak pemindahan card bersamaan: tidak ada card hilang atau posisi ganda
- Edit dengan `version` lama menghasilkan `409`
- Orang luar tidak bisa membaca atau mengubah apa pun di workspace
- Sinyal SSE sampai ke anggota lain, dan berhenti setelah anggota dikeluarkan

## Urutan pengerjaan

1. Server, migration, login
2. Workspace dan undangan
3. Board, list, card, drag & drop
4. Realtime dan status online
5. Komentar, aktivitas, dan penanganan `409`

## Asumsi yang perlu dicek

- Pemakainya tim kecil yang gabung lewat link; pendaftaran terbuka untuk siapa saja yang bisa membuka app.
- Semua member boleh mengubah semua card di workspace-nya.
- Satu card punya satu assignee.
- Teks UI berbahasa Indonesia.
