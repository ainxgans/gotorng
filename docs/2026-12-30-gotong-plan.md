# gotong v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Board kerja bersama untuk tim kecil, dengan urutan card yang konsisten dan perubahan yang terlihat anggota lain dalam sekitar satu detik.

**Architecture:** Satu binary Go melayani JSON API, SSE, dan hasil build React yang di-embed. Semua tulisan di dalam board lewat satu helper transaksi yang mengunci baris board, lalu memberi sinyal ke hub di memori setelah commit. Klien memuat ulang data saat menerima sinyal.

**Tech Stack:** Go 1.25 `net/http`, `pgx/v5`, `golang.org/x/crypto/bcrypt`, Postgres 17, React + TypeScript (Vite), Mantine (`@mantine/core`, `@mantine/dates`, `@mantine/hooks`, `@mantine/notifications`) + dayjs, `@tabler/icons-react`, `@fontsource-variable/instrument-sans`, TanStack Query, react-router, `@dnd-kit/core` + `@dnd-kit/sortable`, react-markdown, vitest; `postcss` + `postcss-preset-mantine` saat build.

**Spec:** `docs/2026-12-30-gotong-design.md`

## Global Constraints

- Dependency Go langsung hanya `pgx/v5` dan `golang.org/x/crypto`.
- Teks UI dan pesan error API berbahasa Indonesia. Kode dan nama field JSON berbahasa Inggris, camelCase.
- Bentuk error: `{"error":"pesan"}`. Slice kosong dikirim sebagai `[]`, bukan `null`.
- Orang luar workspace selalu mendapat `404`. Member yang melakukan aksi khusus owner mendapat `403`. Tanpa session: `401`.
- ID memakai `BIGINT GENERATED ALWAYS AS IDENTITY`. `due_date` dikirim sebagai `"YYYY-MM-DD"` atau `null`.
- Batas teks setelah di-trim: nama 1–100 karakter, judul card 1–200, deskripsi 0–20.000, komentar 1–10.000. Teks berisi byte NUL ditolak dengan `400`. Body request maksimal 1 MB.
- **Urutan lock:** semua tulisan di dalam board lewat `boardTx`, jadi baris board selalu dikunci lebih dulu. Setelah itu baris `workspace_members`, baru `cards`. Melanggar urutan ini bisa menimbulkan deadlock.
- Komentar kode maksimal 3 baris, kecuali untuk logika yang benar-benar rumit.
- Commit message tanpa trailer `Co-Authored-By`.
- Test Go memakai Postgres asli dari `docker compose`. Kalau database tidak tersedia, test gagal, bukan di-skip.

## Review Focus

1. Owner atau member membuka lagi link undangan workspace-nya: tetap berhasil, role tidak berubah (Task 4).
2. Login dengan email beda huruf besar atau berspasi, misalnya `" Budi@Mail.com "`: tetap masuk (Task 2).
3. Card dijatuhkan di posisinya sendiri (`beforeCardId` sama dengan ID card): urutan tidak berubah (Task 7).
4. Card dihapus orang lain saat sedang diedit: `404`, dan tulisan pengguna tetap ada di layar (Task 7 dan 12).
5. Card ditugaskan ke orang yang baru dikeluarkan: ditolak `400`, tidak tersimpan (Task 7).

## Keputusan yang ditambahkan rencana ini

- `react-router` ditambahkan karena ada enam route, termasuk link undangan.
- Pindah posisi di list yang sama tidak dicatat di riwayat, hanya pindah antar-list.
- Memindahkan card tidak menaikkan `version`, supaya orang yang sedang mengedit tidak terkena `409` karena card digeser.
- Member boleh keluar sendiri dari workspace. Spec hanya melarang owner.
- Batas login: 5 percobaan per pasangan IP + email dan 30 per IP, dalam 15 menit.
- Batas yang diketahui: tanpa HTTP/2, browser membatasi sekitar 6 koneksi per host, jadi membuka 6 tab board sekaligus akan macet. Production sebaiknya di belakang reverse proxy HTTP/2.

## Urutan Eksekusi

Dua jalur paralel, masing-masing satu implementer Sonnet di worktree sendiri. File kedua jalur tidak beririsan: backend tidak menyentuh `web/`, frontend hanya menyentuh `web/` dan `README.md`.

| Jalur | Branch | Urutan |
|---|---|---|
| Backend | `v1` | 1 → 2 → 4 → 6 → 7 → 9 → 11 |
| Frontend | `v1-web` | 3 (setelah 2) → 5 (setelah 4) → 8 (setelah 7) → 10 (setelah 9) → 12 (setelah 11) |

Setiap task direview sebelum task berikutnya di jalur yang sama dimulai. Hanya jalur frontend yang menjalankan server di port 8080 dan 5173.

## Struktur File

```
main.go                     config env, subcommand reset-password, start & shutdown
docker-compose.yml          postgres:17-alpine di port host 5433
migrations/embed.go         package migrations; var FS embed.FS
migrations/001_init.sql     semua tabel
internal/app/
  db.go                     pool dan migrasi
  server.go                 App, routing, helper JSON/error, file statis
  auth.go, ratelimit.go     user, session, batas login
  workspace.go              workspace, anggota, undangan
  board.go                  akses, boardTx, board, list
  card.go, order.go         card dan pengurutan
  comment.go                komentar dan aktivitas
  hub.go, events.go         hub dan endpoint SSE
  *_test.go                 satu per fitur; helper di helper_test.go
web/src/
  main.tsx, api.ts, types.ts, styles.css
  pages/                    Auth, Home, Workspace, Invite, Board
  board/                    ListColumn, CardModal, dnd.ts, useBoardEvents.ts
```

---

### Task 1: Fondasi server dan migration

**Files:** Create `go.mod` (module `gotong`), `.gitignore`, `docker-compose.yml`, `main.go`, `migrations/embed.go`, `migrations/001_init.sql`, `internal/app/db.go`, `internal/app/server.go`, `web/public/.gitkeep`, `web/dist/.gitkeep`; Test `internal/app/helper_test.go`, `internal/app/server_test.go`

**Interfaces — Produces:**
- `OpenDB(ctx context.Context, url string) (*pgxpool.Pool, error)`; `Migrate(ctx context.Context, db *pgxpool.Pool, files fs.FS) error`
- `type Config struct { Production, TrustProxy bool }`; `New(db *pgxpool.Pool, static fs.FS, cfg Config) *App`; `(*App) Handler() http.Handler`
- `type apiError struct { Status int; Msg string }` (implements `error`); `var errNotFound = apiError{404, "Tidak ditemukan"}`
- `(*App) handle(fn func(http.ResponseWriter, *http.Request) error) http.Handler`: `apiError` jadi respons JSON, error lain di-log dan jadi `500 "Terjadi kesalahan di server"`
- `readJSON(w, r, dst any) error`; `writeJSON(w, status int, v any) error`; `cleanText(s, field string, min, max int) (string, error)`; `pathID(r *http.Request, name string) (int64, error)` (ID tidak valid menjadi `errNotFound`)
- Test: `newTestApp(t) *testApp` membuat database `test_<acak>`, menjalankan migrasi, dan menghapusnya saat cleanup. `(*testApp) client() *testClient` punya cookie jar sendiri. `(*testClient) do(method, path string, body, out any) int` mengembalikan status.

- [ ] **Step 1:** Tulis `docker-compose.yml` (user, password, dan db `gotong`, `5433:5432`, volume bernama, healthcheck `pg_isready`). `.gitignore` memuat `/gotong`, `web/node_modules`, `web/dist/*`, `!web/dist/.gitkeep`. `web/public/.gitkeep` membuat file itu tetap ada setelah `vite build`. Jalankan `docker compose up -d --wait`; harus healthy.
- [ ] **Step 2:** Tulis `001_init.sql` sesuai tabel di spec, ditambah constraint berikut. Semua kolom `NOT NULL` kecuali yang ditandai nullable di bawah.

```sql
-- users:             UNIQUE INDEX ON users (lower(email))
-- sessions:          token_hash BYTEA PRIMARY KEY
-- workspaces:        invite_token TEXT UNIQUE
-- workspace_members: PRIMARY KEY (workspace_id, user_id); role CHECK IN ('owner','member')
--                    UNIQUE INDEX ON workspace_members (workspace_id) WHERE role = 'owner'
-- lists:             UNIQUE (board_id, position) DEFERRABLE INITIALLY DEFERRED
-- cards:             UNIQUE (list_id, position) DEFERRABLE INITIALLY DEFERRED
--                    description DEFAULT '', version INT DEFAULT 1
--                    assignee_id NULL REFERENCES users, due_date DATE NULL
-- activities:        card_id NULL REFERENCES cards ON DELETE SET NULL, data JSONB DEFAULT '{}'
-- FK workspace -> board -> list -> card -> comment dan board -> activities: ON DELETE CASCADE
-- Index: sessions(user_id), workspace_members(user_id), boards(workspace_id),
--        cards(assignee_id), comments(card_id), activities(card_id), activities(board_id)
```

- [ ] **Step 3:** Tulis helper test dan test yang gagal. `TEST_DATABASE_URL` default `postgres://gotong:gotong@localhost:5433/gotong`.

```go
func TestMigrateTwice(t *testing.T)    // Migrate kedua kali: err == nil, schema_migrations tetap 1 baris
func TestUnknownAPI(t *testing.T)      // GET /api/nope -> 404, body {"error":"Tidak ditemukan"}
func TestSPAFallback(t *testing.T)     // static fstest.MapFS: GET /b/12 -> 200 isi index.html; GET /assets/x.js -> isi file
func TestCrossOriginPost(t *testing.T) // POST /api/nope dengan Sec-Fetch-Site: cross-site -> 403
func TestCleanText(t *testing.T)       // "  a " -> "a"; "   " , 101 karakter, dan "a\x00" dengan batas 1..100 -> apiError 400
```

- [ ] **Step 4:** `go test ./...`; harus gagal karena simbol belum ada.
- [ ] **Step 5:** Implementasikan. `Migrate` memakai satu transaksi dengan `pg_advisory_xact_lock`, file diurutkan menurut nama. `Handler` dibungkus `http.NewCrossOriginProtection().Handler`. File statis dengan hash (`/assets/`) diberi cache panjang, `index.html` diberi `no-cache`.
- [ ] **Step 6:** `main.go` membaca `DATABASE_URL` (default database compose), `ADDR` (`:8080`), `APP_ENV=production`, dan `TRUST_PROXY=true`, serta meng-embed `all:web/dist`. Server memakai `ReadHeaderTimeout: 10s` tanpa `WriteTimeout`, karena SSE berumur panjang. SIGINT/SIGTERM memicu `Shutdown` dengan batas 10 detik.
- [ ] **Step 7:** `go test ./... && go vet ./...`; harus PASS. Commit `feat: fondasi server dan migration`.

### Task 2: Login dan session

**Files:** Create `internal/app/auth.go`, `internal/app/ratelimit.go`; Modify `server.go`, `main.go`; Test `auth_test.go`, `ratelimit_test.go`

**Interfaces — Produces:**
- `type User struct { ID int64; Name, Email string }` (JSON `id`, `name`, `email`)
- `(*App) authed(fn func(http.ResponseWriter, *http.Request, User) error) http.Handler`
- `ResetPassword(ctx context.Context, db *pgxpool.Pool, email, password string) error`
- `newLimiter(max int, window time.Duration) *limiter`; `(*limiter) allow(key string, now time.Time) bool`; `(*limiter) reset(key string)`
- Test: `(*testApp) user(name string) *testClient` mendaftarkan `<name>@test.id` dengan password `rahasia123`; field `ID` terisi

| Endpoint | Body | Hasil |
|---|---|---|
| `POST /api/register` | `email, name, password` | `201 User` + cookie; email terpakai `409` |
| `POST /api/login` | `email, password` | `200 User` + cookie; salah `401 "Email atau password salah"`; dibatasi `429` |
| `POST /api/logout` | – | `204`, baris session dihapus |
| `GET /api/me` | – | `200 User` atau `401` |

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestRegisterLoginLogout(t *testing.T) // register 201 -> me 200 -> logout 204 -> me 401 -> login 200
func TestCookieFlags(t *testing.T)         // HttpOnly, SameSite=Lax, MaxAge 30 hari; Secure hanya saat Production
func TestTokenStoredHashed(t *testing.T)   // sessions.token_hash == sha256(token di cookie)
func TestEmailNormalized(t *testing.T)     // daftar "Budi@Mail.com", login " budi@mail.COM " -> 200; daftar ulang beda huruf -> 409
func TestPasswordLimits(t *testing.T)      // 7 karakter -> 400; 73 byte -> 400; 72 byte -> 201
func TestExpiredSession(t *testing.T)      // expires_at di masa lalu -> 401
func TestLoginRateLimit(t *testing.T)      // 5x salah -> 401; ke-6 dengan password benar -> 429; email lain dari IP sama -> 200
func TestResetPassword(t *testing.T)       // password lama 401, baru 200, session lama 401; email tak dikenal -> error
func TestLimiterWindow(t *testing.T)       // penuh -> false; setelah window lewat -> true; reset -> true
```

- [ ] **Step 2:** `go test ./internal/app`; harus gagal.
- [ ] **Step 3:** Implementasikan. Token 32 byte `crypto/rand`, base64url, cookie `session`. Email divalidasi `mail.ParseAddress`. Email tak dikenal tetap dibandingkan dengan hash bcrypt dummy supaya waktunya mirip. Percobaan dihitung sebelum bcrypt; login sukses me-reset kunci IP + email. Limiter berupa map ber-mutex yang membuang entri kedaluwarsa. IP dari `RemoteAddr`, atau entri terakhir `X-Forwarded-For` kalau `TrustProxy`.
- [ ] **Step 4:** Tambahkan `gotong reset-password <email>` di `main.go`: password dibaca satu baris dari stdin, semua session user dihapus.
- [ ] **Step 5:** `go test ./...`; harus PASS. Commit `feat: login dan session`.

### Task 3: Kerangka frontend dan layar login

**Files:** Create `web/` dari `npm create vite@latest web -- --template react-ts` (pertahankan `.gitkeep` dari Task 1, buang contoh bawaan), `web/src/{api.ts,types.ts,styles.css,main.tsx}`, `web/src/pages/{Auth,Home}.tsx`; Test `web/src/api.test.ts`

**Interfaces — Produces:**
- `api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T>`; gagal melempar `ApiError extends Error { status: number; data: any }`; `204` menghasilkan `undefined`
- `safeNext(value: string | null): string`; `useMe()` dengan query key `['me']`; `<RequireAuth>` mengarahkan ke `/masuk?next=<path>`
- Route: `/masuk`, `/daftar`, `/`, `/w/:id`, `/undang/:token`, `/b/:id`, `/b/:id/c/:cardId`

- [ ] **Step 1:** Buat project, pasang dependency di Tech Stack, dan atur proxy Vite `/api` ke `http://localhost:8080`. Script `test` menjalankan `vitest run`.
- [ ] **Step 2:** Tulis test yang gagal: `safeNext('/b/1') === '/b/1'`; `null`, `'//evil.com'`, `'/\\evil.com'`, dan `'https://evil.com'` menghasilkan `'/'`; respons 409 melempar `ApiError` dengan `status` dan `data` terisi.
- [ ] **Step 3:** Implementasikan `api.ts` dan layar masuk/daftar. Pakai skill `frontend-design:frontend-design` untuk arah visual; token warna, spasi, dan huruf ada di `styles.css`, satu tema terang, tanpa library komponen. Form memakai `<label>`, error memakai `role="alert"`, tombol nonaktif selama request. Saat logout, cache TanStack Query dikosongkan.
- [ ] **Step 4:** `npm --prefix web test && npm --prefix web run build && go build .`; harus sukses. Buka `localhost:8080` dengan Playwright: daftar, muat ulang (tetap masuk), logout, lalu login ke `/masuk?next=/w/1` (mendarat di `/w/1`).
- [ ] **Step 5:** Commit `feat: kerangka frontend dan layar login`.

### Task 4: API workspace dan undangan

**Files:** Create `internal/app/workspace.go`; Modify `server.go`; Test `workspace_test.go`

**Interfaces — Produces:**
- `memberRole(ctx context.Context, q querier, workspaceID, userID int64) (string, error)`; bukan anggota menjadi `errNotFound`. `querier` adalah interface kecil yang dipenuhi `*pgxpool.Pool` dan `pgx.Tx`.
- `requireOwner(role string) error` menjadi `apiError{403, "Hanya owner yang boleh melakukan ini"}`
- Test: `(*testApp) workspace(owner *testClient, members ...*testClient) int64`

| Endpoint | Hasil |
|---|---|
| `GET /api/workspaces` | `[{id, name, role, boards: [{id, name}]}]` |
| `POST /api/workspaces` `{name}` | `201 {id, name, role: "owner", boards: []}` |
| `GET /api/workspaces/{id}` | `{id, name, role, members: [{id, name, email, role}], inviteToken?}`; `inviteToken` hanya untuk owner |
| `POST /api/workspaces/{id}/invite` | owner: `{inviteToken}` baru, token lama mati |
| `GET /api/invites/{token}` | `{workspaceId, workspaceName, alreadyMember}`; perlu login |
| `POST /api/invites/{token}` | `{workspaceId}`; idempotent |
| `DELETE /api/workspaces/{id}/members/{userId}` | `204`; owner untuk member lain, atau member untuk dirinya sendiri; owner sendiri `400` |

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestInviteFlow(t *testing.T)          // GET undangan tidak menambah anggota; POST menambah dengan role member
func TestInviteIdempotent(t *testing.T)    // owner POST link sendiri -> 200, role tetap owner; member POST dua kali -> 1 baris
func TestInviteTokenOwnerOnly(t *testing.T)// JSON untuk member tidak punya key inviteToken; member rotate -> 403
func TestRotateInvite(t *testing.T)        // token lama 404, token baru 200
func TestWorkspaceOutsider(t *testing.T)   // GET, rotate, dan DELETE member oleh orang luar -> 404
func TestRemoveMember(t *testing.T)        // member hapus member lain 403; owner hapus member 204 lalu akses member 404; keluar sendiri 204; owner keluar 400
func TestRemoveUnassigns(t *testing.T)     // card dimasukkan lewat SQL: assignee_id jadi NULL, version naik 1
```

- [ ] **Step 2:** Jalankan; harus gagal.
- [ ] **Step 3:** Implementasikan. Token undangan 16 byte acak, base64url. Bergabung memakai `ON CONFLICT DO NOTHING`. Mengeluarkan anggota dalam satu transaksi: kunci semua board workspace dengan `ORDER BY id FOR UPDATE`, hapus keanggotaan, lalu lepas `assignee_id` dan naikkan `version`.
- [ ] **Step 4:** `go test ./...`; harus PASS. Commit `feat: workspace dan undangan`.

### Task 5: Layar workspace dan undangan

**Files:** Create `web/src/pages/{Workspace,Invite}.tsx`; Modify `Home.tsx`, `types.ts`, `main.tsx`

**Interfaces — Consumes:** endpoint Task 4. **Produces:** query key `['workspaces']` dan `['workspace', id]`.

- [ ] **Step 1:** `Home` menampilkan workspace beserta board-nya, form buat workspace, dan ajakan membuat workspace pertama kalau kosong.
- [ ] **Step 2:** `Workspace` menampilkan anggota. Owner melihat link `${location.origin}/undang/${token}`, tombol salin, ganti link, dan keluarkan. Member melihat tombol keluar. Aksi yang tidak bisa dibatalkan memakai `<dialog>` konfirmasi.
- [ ] **Step 3:** `Invite` menampilkan "Gabung ke {nama}?" dan tombol; anggota lama mendapat tautan ke workspace. Token mati menampilkan "Link undangan ini sudah tidak berlaku. Minta link baru ke owner workspace."
- [ ] **Step 4:** `npm --prefix web run build`; sukses. Dengan Playwright memakai dua context: A menyalin link, B yang belum punya akun membukanya, mendaftar, kembali ke undangan, dan bergabung. B tidak melihat link undangan. A mengeluarkan B, lalu `/w/:id` milik B menampilkan "Tidak ditemukan".
- [ ] **Step 5:** Commit `feat: layar workspace dan undangan`.

### Task 6: API board dan list

**Files:** Create `internal/app/board.go`, `internal/app/order.go`; Modify `server.go`; Test `board_test.go`, `order_test.go`

**Interfaces — Produces:**
- `type access struct { WorkspaceID, BoardID int64; Role string }`
- `boardAccess`, `listAccess`, `cardAccess`, masing-masing `(ctx context.Context, q querier, id, userID int64) (access, error)`; tidak ada atau bukan anggota menjadi `errNotFound`
- `(*App) boardTx(ctx context.Context, boardID int64, fn func(pgx.Tx) error) error`: begin, `SELECT ... FOR UPDATE` pada board (hilang menjadi `errNotFound`), `fn`, commit
- `placeBefore(ids []int64, id int64, before *int64) []int64`
- `saveOrder(ctx context.Context, tx pgx.Tx, table string, ids []int64) error`; `table` hanya konstanta `"lists"` atau `"cards"`; posisi mulai dari 0
- `logActivity(ctx context.Context, tx pgx.Tx, boardID int64, cardID *int64, userID int64, kind string, data map[string]any) error`

| Endpoint | Hasil |
|---|---|
| `POST /api/workspaces/{id}/boards` `{name}` | `201 {id, name}` |
| `GET /api/boards/{id}` | `{id, name, workspaceId, role, members: [{id, name}], lists: [{id, name, cards: [{id, title, assigneeId, dueDate}]}]}`, terurut |
| `PATCH /api/boards/{id}` `{name}`; `DELETE` | `204`; hapus khusus owner |
| `POST /api/boards/{id}/lists` `{name}` | `201 {id, name, cards: []}`, paling kanan |
| `PATCH /api/lists/{id}` `{name}` | `204` |
| `POST /api/lists/{id}/move` `{beforeListId}` | `204` |
| `DELETE /api/lists/{id}` | `204`; masih berisi card `409 "Kosongkan list ini dulu sebelum menghapusnya"` |

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestPlaceBefore(t *testing.T)
// ([1 2 3],3,&1)->[3 1 2]; ([1 2 3],1,nil)->[2 3 1]; ([1 2 3],2,&2)->[1 2 3]
// ([1 2],9,&2)->[1 9 2]; ([1 2],9,&7)->[1 2 9]; ([1 2 3],1,&7)->[2 3 1]
func TestBoardCRUD(t *testing.T)       // member buat dan ganti nama; member hapus 403; owner hapus 204
func TestBoardOutsider(t *testing.T)   // setiap endpoint di tabel -> 404
func TestListOrder(t *testing.T)       // buat A,B,C; pindah C sebelum A -> C,A,B; null -> paling kanan
func TestDeleteListNotEmpty(t *testing.T) // 409, list masih ada; setelah kosong 204
```

- [ ] **Step 2:** Jalankan; harus gagal.
- [ ] **Step 3:** Implementasikan. `placeBefore` mengembalikan urutan semula kalau `before` sama dengan `id` dan `id` memang ada di `ids`. `saveOrder` memakai satu `UPDATE ... FROM unnest($1::bigint[]) WITH ORDINALITY`.
- [ ] **Step 4:** `go test ./...`; harus PASS. Commit `feat: board dan list`.

### Task 7: API card

**Files:** Create `internal/app/card.go`; Modify `server.go`; Test `card_test.go`

**Interfaces — Consumes:** semua helper Task 6. **Produces:** `type Card struct` dengan JSON `{id, boardId, listId, title, description, assigneeId, dueDate, version}`.

| Endpoint | Hasil |
|---|---|
| `POST /api/lists/{id}/cards` `{title}` | `201 Card`, paling bawah |
| `GET /api/cards/{id}` | `{card: Card, comments: [], activities: [{id, kind, data, userName, createdAt}]}`, 50 aktivitas terbaru |
| `PATCH /api/cards/{id}` `{version, title, description, assigneeId, dueDate}` | semua field wajib dikirim; `200 Card` dengan `version` + 1; basi: `409 {error, card}` berisi versi terbaru |
| `POST /api/cards/{id}/move` `{listId, beforeCardId}` | `204`; list di board lain `404` |
| `DELETE /api/cards/{id}` | `204` |

Aktivitas: `card_created {title}`, `card_updated {fields}`, `card_moved {from, to}` (nama list), `card_deleted {title}`.

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestMoveCard(t *testing.T)        // antar-list sebelum acuan, ke bawah, acuan sudah pindah -> paling bawah
func TestMoveOntoSelf(t *testing.T)    // beforeCardId == id -> 204, urutan tidak berubah
func TestMoveOtherBoard(t *testing.T)  // 404, card tetap di tempat
func TestMoveActivity(t *testing.T)    // antar-list: 1 card_moved {from,to}; di list yang sama: 0; version tidak berubah
func TestConcurrentMoves(t *testing.T) // 3 list, 30 card, 20 goroutine x 25 pemindahan acak: semua 204,
                                       // jumlah tetap 30, posisi unik, dan tiap list tepat 0..n-1
func TestStaleEdit(t *testing.T)       // edit v1 -> v2; edit v1 lagi -> 409 dengan card.version 2 dan isi edit pertama
func TestConcurrentEdits(t *testing.T) // 10 PATCH bersamaan dengan version sama: tepat satu 200, sembilan 409
func TestEditValidation(t *testing.T)  // judul kosong 400; "2026-02-30" 400; dueDate null 200
func TestAssignNonMember(t *testing.T) // orang luar 400; member yang baru dikeluarkan 400; assignee tidak tersimpan
func TestEditDeletedCard(t *testing.T) // 404; card_deleted tetap ada dengan card_id NULL
func TestCardOutsider(t *testing.T)    // setiap endpoint di tabel -> 404
```

- [ ] **Step 2:** Jalankan; harus gagal.
- [ ] **Step 3:** Implementasikan lewat `boardTx`. Pemindahan membaca ulang `list_id` card setelah lock dan menomori ulang list asal dan tujuan. Edit memeriksa assignee dengan `SELECT ... FROM workspace_members ... FOR SHARE` sebelum `UPDATE cards ... WHERE id = $1 AND version = $2`. `card_updated.fields` hanya memuat field yang berubah.
- [ ] **Step 4:** `go test -race -count=3 ./...`; harus PASS. Commit `feat: card dan pemindahan`.

### Task 8: Layar board dan drag & drop

**Files:** Create `web/src/pages/Board.tsx`, `web/src/board/{ListColumn.tsx,dnd.ts}`; Modify `Home.tsx`, `types.ts`, `main.tsx`; Test `web/src/board/dnd.test.ts`

**Interfaces — Produces:**
- Query key `['board', id]`
- `moveCard(board: Board, cardId: number, toListId: number, beforeCardId: number | null): Board` dan `moveList(board: Board, listId: number, beforeListId: number | null): Board`, tidak mengubah input
- `nextId(ids: number[], id: number): number | null`, yaitu ID tepat sesudah `id`

- [ ] **Step 1:** Tulis test yang gagal untuk ketiga fungsi: di list yang sama ke atas dan ke bawah, antar-list, ke list kosong, ke dirinya sendiri (tidak berubah), dan `nextId` untuk item terakhir (`null`).
- [ ] **Step 2:** Implementasikan `dnd.ts`; `npm --prefix web test` harus PASS.
- [ ] **Step 3:** Buat layar: list berjajar dengan scroll horizontal, tambah list dan card di tempat, ganti nama list, hapus list, serta ganti nama dan hapus board (owner). Card menampilkan judul, inisial assignee, dan deadline; yang lewat diberi teks "Terlambat", bukan hanya warna. Tanggal dibandingkan sebagai string `YYYY-MM-DD` lokal. Buat board ada di `Home`.
- [ ] **Step 4:** Pasang dnd-kit untuk card dan list dengan `PointerSensor` (jarak aktivasi 5px) dan `KeyboardSensor`, plus pengumuman screen reader berbahasa Indonesia. Selama drag, tampilan memakai salinan lokal supaya refetch tidak mengganggu. Saat dilepas: `cancelQueries`, perbarui cache, kirim `move`, lalu invalidate. Kalau gagal, cache dikembalikan dan pesan ditampilkan.
- [ ] **Step 5:** Build, lalu cek dengan Playwright: geser card antar-list, ke list kosong, dan lewat keyboard (Spasi, panah, Spasi); geser list; muat ulang dan urutannya tetap. Klik biasa pada card tidak memicu drag.
- [ ] **Step 6:** Commit `feat: layar board dan drag & drop`.

### Task 9: API realtime dan status online

**Files:** Create `internal/app/hub.go`, `internal/app/events.go`; Modify `board.go` (`boardTx`), `workspace.go`, `server.go`, `main.go`; Test `hub_test.go`, `events_test.go`

**Interfaces — Produces:**
- `newHub() *hub`; `subscribe(boardID int64, u User) *subscriber`; `unsubscribe(s *subscriber)`; `changed(boardID int64)`; `kick(userID int64, boardIDs []int64)`; `online(boardID int64) []OnlineUser`; `close()`
- `type subscriber struct { changed, presence chan struct{}; done chan struct{} }`; dua channel pertama berkapasitas 1, dan pengiriman tidak pernah memblokir
- `type OnlineUser struct { ID int64; Name string }`, unik per user, urut nama
- `(*App) Close()` menutup hub
- `GET /api/boards/{id}/events`: event `changed` (data `{}`) dan `presence` (data `[{id, name}]`)

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestHubCoalesces(t *testing.T)       // 1000x changed tanpa pembaca: tidak memblokir, tepat 1 sinyal menunggu
func TestHubPresence(t *testing.T)        // 2 tab user sama -> 1 online; satu tutup -> tetap; dua-duanya tutup -> hilang
func TestEventsReachOthers(t *testing.T)  // B menerima "changed" < 1 detik setelah A memindahkan card; board lain tidak
func TestEventsOutsider(t *testing.T)     // 404
func TestKickClosesStream(t *testing.T)   // B dikeluarkan -> stream B berakhir < 1 detik; sambung ulang 404
func TestFailedWriteNoSignal(t *testing.T)// PATCH 409 tidak mengirim "changed"
```

- [ ] **Step 2:** Jalankan; harus gagal.
- [ ] **Step 3:** Implementasikan. `boardTx` memanggil `changed` setelah commit berhasil. Handler SSE **subscribe dulu, baru memeriksa keanggotaan**, supaya anggota yang dikeluarkan di sela keduanya tidak lolos. Header `text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`; flush lewat `http.NewResponseController`; komentar heartbeat tiap 25 detik. Mengeluarkan anggota memanggil `kick`, lalu `changed` untuk semua board workspace itu. `main.go` mendaftarkan `App.Close` lewat `RegisterOnShutdown` supaya shutdown tidak tertahan koneksi SSE.
- [ ] **Step 4:** `go test -race -count=3 ./...`; harus PASS. Commit `feat: api realtime`.

### Task 10: Layar realtime dan status online

**Files:** Create `web/src/board/useBoardEvents.ts`; Modify `web/src/pages/Board.tsx`, `web/src/types.ts`

**Interfaces — Consumes:** `GET /api/boards/{id}/events` dengan event `changed` (data `{}`) dan `presence` (data `[{id, name}]`). **Produces:** `useBoardEvents(boardId: number): { online: OnlineUser[]; connected: boolean }`

- [ ] **Step 1:** `useBoardEvents` memakai `EventSource`. Setiap `open` dan `changed` meng-invalidate `['board', id]` dan `['card']`. Kalau `readyState` menjadi `CLOSED`, board di-invalidate dan koneksi dicoba lagi setelah 5 detik selama board masih bisa dibaca. Layar menampilkan anggota online dan "Menyambung ulang…" saat putus. Board yang menjawab `404` menampilkan "Board ini tidak ada atau kamu tidak lagi punya akses."
- [ ] **Step 2:** Build, lalu cek dengan Playwright memakai dua context: pemindahan A terlihat di B dalam sekitar satu detik; kedua nama tampil online; server di-restart dan B menyambung lagi serta memuat perubahan; B yang dikeluarkan kehilangan akses. Ctrl+C dengan board terbuka harus selesai dalam beberapa detik.
- [ ] **Step 3:** Commit `feat: layar realtime dan status online`.

### Task 11: API komentar

**Files:** Create `internal/app/comment.go`; Modify `card.go`, `server.go`; Test `comment_test.go`

**Interfaces — Produces:**
- `POST /api/cards/{id}/comments` `{body}`: `201 {id, userId, userName, body, createdAt}`, aktivitas `comment_added {}`
- `DELETE /api/comments/{id}`: `204`; milik orang lain hanya boleh dihapus owner, selain itu `403`
- `GET /api/cards/{id}` mengisi `comments`, urut dari yang terlama.

- [ ] **Step 1:** Tulis test yang gagal.

```go
func TestComments(t *testing.T)          // buat 201, muncul di detail card, activity comment_added; "  " -> 400
func TestDeleteComment(t *testing.T)     // penulis 204; member lain 403; owner 204
func TestCommentOutsider(t *testing.T)   // buat dan hapus -> 404
func TestCommentSignals(t *testing.T)    // komentar baru mengirim "changed"
```

- [ ] **Step 2:** Jalankan; harus gagal. Implementasikan lewat `boardTx`; `go test -race ./...` harus PASS. Commit `feat: komentar`.

### Task 12: Detail card dan penanganan 409

**Files:** Create `web/src/board/CardModal.tsx`, `README.md`; Modify `web/src/pages/Board.tsx`, `web/src/types.ts`

**Interfaces — Consumes:** endpoint card di Task 7 dan komentar di Task 11: `GET /api/cards/{id}` → `{card, comments: [{id, userId, userName, body, createdAt}], activities: [{id, kind, data, userName, createdAt}]}`; `PATCH` dengan `{version, title, description, assigneeId, dueDate}` lengkap, `409 {error, card}`; `POST /api/cards/{id}/move` `{listId, beforeCardId}`; `DELETE /api/cards/{id}`; `POST /api/cards/{id}/comments` `{body}`; `DELETE /api/comments/{id}`. **Produces:** query key `['card', id]`.

- [ ] **Step 1:** Buat `CardModal` dengan `<dialog>` di route `/b/:id/c/:cardId`: judul, deskripsi (mode baca Markdown dan mode edit), assignee, `<input type="date">`, pilihan list, komentar, riwayat, dan hapus. `react-markdown` dipakai tanpa `rehype-raw`, jadi HTML mentah tidak dirender. Komentar tampil sebagai teks biasa dengan baris baru dipertahankan.
- [ ] **Step 2:** Aturan form: `version` dicatat saat mulai mengedit. Data baru dari server mengganti isi form hanya kalau form belum diubah. Menutup modal dengan perubahan belum tersimpan meminta konfirmasi.
- [ ] **Step 3:** Saat `409`, tulisan pengguna tetap ada, versi terbaru tampil di sampingnya, dan ada dua tombol: "Simpan versi saya" (kirim ulang dengan `version` terbaru) dan "Pakai versi terbaru". Saat `404`, form tetap terbuka dengan pesan "Card ini sudah dihapus. Salin tulisanmu kalau masih perlu."
- [ ] **Step 4:** Build, lalu cek dengan Playwright memakai dua context: A dan B mengedit deskripsi yang sama, B melihat konflik tanpa kehilangan tulisan, dan kedua tombol bekerja; A menghapus card saat B mengedit; `<img src=x onerror=alert(1)>` di deskripsi tidak menjadi elemen; pindah list lewat pilihan di modal.
- [ ] **Step 5:** Tulis `README.md`: cara menjalankan development dan production, daftar env, `reset-password`, backup dengan `pg_dump`, dan batas satu instance serta 6 tab.
- [ ] **Step 6:** Pemeriksaan akhir: `go vet ./... && go test -race ./... && npm --prefix web test && npm --prefix web run build && go build .`; semua sukses. Commit `feat: detail card dan penanganan konflik`.
