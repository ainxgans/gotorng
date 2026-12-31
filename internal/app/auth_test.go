package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
)

type creds map[string]string

func login(c *testClient, email, password string) int {
	c.t.Helper()
	return c.do("POST", "/api/login", creds{"email": email, "password": password}, nil)
}

func register(c *testClient, email, password string) int {
	c.t.Helper()
	return c.do("POST", "/api/register", creds{"email": email, "name": "Budi", "password": password}, nil)
}

func (c *testClient) token() string {
	c.t.Helper()
	u, err := url.Parse(c.url)
	if err != nil {
		c.t.Fatal(err)
	}
	for _, ck := range c.http.Jar.Cookies(u) {
		if ck.Name == "session" {
			return ck.Value
		}
	}
	c.t.Fatal("cookie session tidak ada")
	return ""
}

// serve menjalankan satu request langsung ke handler, untuk memeriksa header dan RemoteAddr.
func serve(h http.Handler, method, path string, body any, mod func(*http.Request)) *httptest.ResponseRecorder {
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(b))
	if mod != nil {
		mod(req)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestRegisterLoginLogout(t *testing.T) {
	ta := newTestApp(t)
	c := ta.client()

	res, err := c.http.Post(ta.url+"/api/register", "application/json",
		strings.NewReader(`{"email":"budi@test.id","name":" Budi ","password":"rahasia123"}`))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	var u User
	if err := json.Unmarshal(body, &u); err != nil {
		t.Fatal(err)
	}
	want := `{"id":` + strconv.FormatInt(u.ID, 10) + `,"name":"Budi","email":"budi@test.id"}`
	if res.StatusCode != 201 || u.ID == 0 || string(body) != want {
		t.Fatalf("register: %d %s", res.StatusCode, body)
	}

	var me User
	if code := c.do("GET", "/api/me", nil, &me); code != 200 || me != u {
		t.Fatalf("me: %d %+v", code, me)
	}
	token := c.token()
	if code := c.do("POST", "/api/logout", nil, nil); code != 204 {
		t.Fatalf("logout: %d", code)
	}
	var n int
	if err := ta.db.QueryRow(context.Background(), "SELECT count(*) FROM sessions").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("sessions tersisa: %d", n)
	}
	if code := c.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("me setelah logout: %d", code)
	}
	// Token lama yang disalin tetap tidak berlaku.
	w := serve(ta.app.Handler(), "GET", "/api/me", nil, func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: "session", Value: token})
	})
	if w.Code != 401 {
		t.Fatalf("token lama: %d", w.Code)
	}
	if code := c.do("POST", "/api/logout", nil, nil); code != 204 {
		t.Fatalf("logout tanpa session: %d", code)
	}
	if code := login(c, "budi@test.id", "rahasia123"); code != 200 {
		t.Fatalf("login: %d", code)
	}
}

func TestRegisterValidation(t *testing.T) {
	c := newTestApp(t).client()
	ok := creds{"email": "a@test.id", "name": "A", "password": "rahasia123"}
	for _, tc := range []struct{ field, value string }{
		{"email", ""},
		{"email", "bukan-email"},
		{"email", "Budi <budi@test.id>"},
		{"email", "<budi@test.id>"},
		{"email", "a@test.id, b@test.id"},
		{"email", strings.Repeat("a", 250) + "@test.id"},
		{"name", "  "},
		{"name", strings.Repeat("a", 101)},
	} {
		in := creds{}
		for k, v := range ok {
			in[k] = v
		}
		in[tc.field] = tc.value
		var out map[string]string
		if code := c.do("POST", "/api/register", in, &out); code != 400 || out["error"] == "" {
			t.Errorf("%s=%.30q: %d %v", tc.field, tc.value, code, out)
		}
	}
}

func TestConcurrentRegister(t *testing.T) {
	ta := newTestApp(t)
	codes := make(chan int)
	for range 2 {
		go func() {
			w := serve(ta.app.Handler(), "POST", "/api/register",
				creds{"email": "a@test.id", "name": "A", "password": "rahasia123"}, nil)
			codes <- w.Code
		}()
	}
	a, b := <-codes, <-codes
	if min(a, b) != 201 || max(a, b) != 409 {
		t.Fatalf("%d %d", a, b)
	}
}

func TestCookieFlags(t *testing.T) {
	ta := newTestApp(t)
	for i, production := range []bool{false, true} {
		h := New(ta.db, fstest.MapFS{}, Config{Production: production}).Handler()
		reg := serve(h, "POST", "/api/register",
			creds{"email": "u" + strconv.Itoa(i) + "@test.id", "name": "U", "password": "rahasia123"}, nil)
		out := serve(h, "POST", "/api/logout", nil, nil)
		for _, tc := range []struct {
			w      *httptest.ResponseRecorder
			maxAge int
		}{{reg, 30 * 24 * 60 * 60}, {out, -1}} {
			cookies := tc.w.Result().Cookies()
			if len(cookies) != 1 {
				t.Fatalf("%d cookie, status %d", len(cookies), tc.w.Code)
			}
			ck := cookies[0]
			if ck.Name != "session" || ck.Path != "/" || !ck.HttpOnly || ck.SameSite != http.SameSiteLaxMode ||
				ck.Secure != production || ck.MaxAge != tc.maxAge {
				t.Errorf("production=%v: %+v", production, ck)
			}
		}
	}
}

func TestTokenStoredHashed(t *testing.T) {
	ta := newTestApp(t)
	c := ta.user("budi")
	want := sha256.Sum256([]byte(c.token()))
	var got []byte
	if err := ta.db.QueryRow(context.Background(), "SELECT token_hash FROM sessions").Scan(&got); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want[:]) {
		t.Fatalf("token_hash %x, mau %x", got, want)
	}
}

func TestEmailNormalized(t *testing.T) {
	ta := newTestApp(t)
	if code := register(ta.client(), " Budi@Mail.com ", "rahasia123"); code != 201 {
		t.Fatalf("register: %d", code)
	}
	if code := login(ta.client(), " budi@mail.COM ", "rahasia123"); code != 200 {
		t.Fatalf("login: %d", code)
	}
	if code := register(ta.client(), "BUDI@mail.com", "rahasia123"); code != 409 {
		t.Fatalf("daftar ulang: %d", code)
	}
}

func TestPasswordLimits(t *testing.T) {
	ta := newTestApp(t)
	for i, tc := range []struct {
		password string
		code     int
	}{
		{"1234567", 400},
		{strings.Repeat("é", 7), 400},
		{strings.Repeat("é", 8), 201},
		{strings.Repeat(" ", 8), 201},
		{strings.Repeat("a", 73), 400},
		{strings.Repeat("é", 37), 400},
		{strings.Repeat("a", 72), 201},
	} {
		if code := register(ta.client(), "u"+strconv.Itoa(i)+"@test.id", tc.password); code != tc.code {
			t.Errorf("%q: %d, mau %d", tc.password, code, tc.code)
		}
	}
	// bcrypt hanya membaca 72 byte; kelebihannya tidak boleh diterima saat login.
	if code := login(ta.client(), "u6@test.id", strings.Repeat("a", 73)); code != 401 {
		t.Errorf("login 73 byte: %d", code)
	}
	// Password tidak di-trim.
	if code := login(ta.client(), "u3@test.id", strings.Repeat(" ", 9)); code != 401 {
		t.Errorf("login spasi berlebih: %d", code)
	}
}

func TestExpiredSession(t *testing.T) {
	ta := newTestApp(t)
	c := ta.user("budi")
	if _, err := ta.db.Exec(context.Background(), "UPDATE sessions SET expires_at = now() - interval '1 second'"); err != nil {
		t.Fatal(err)
	}
	if code := c.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("me: %d", code)
	}
}

func TestLoginRateLimit(t *testing.T) {
	ta := newTestApp(t)
	ta.user("budi")
	ta.user("ani")
	c := ta.client()
	for i := range 5 {
		var out map[string]string
		code := c.do("POST", "/api/login", creds{"email": "budi@test.id", "password": "salah-sekali"}, &out)
		if code != 401 || out["error"] != "Email atau password salah" {
			t.Fatalf("percobaan %d: %d %v", i+1, code, out)
		}
	}
	if code := login(c, " BUDI@test.id", "rahasia123"); code != 429 {
		t.Fatalf("ke-6: %d", code)
	}
	if code := login(c, "ani@test.id", "rahasia123"); code != 200 {
		t.Fatalf("email lain: %d", code)
	}
}

func TestLoginRateLimitPerIP(t *testing.T) {
	ta := newTestApp(t)
	ta.user("budi")
	c := ta.client()
	for i := range 30 {
		if code := login(c, "x"+strconv.Itoa(i)+"@test.id", "salah-sekali"); code != 401 {
			t.Fatalf("percobaan %d: %d", i+1, code)
		}
	}
	if code := login(c, "budi@test.id", "rahasia123"); code != 429 {
		t.Fatalf("ke-31: %d", code)
	}
}

func TestLoginSuccessResetsLimit(t *testing.T) {
	ta := newTestApp(t)
	ta.user("budi")
	c := ta.client()
	for range 3 {
		for range 4 {
			login(c, "budi@test.id", "salah-sekali")
		}
		if code := login(c, "budi@test.id", "rahasia123"); code != 200 {
			t.Fatalf("login: %d", code)
		}
	}
}

func TestTrustProxy(t *testing.T) {
	ta := newTestApp(t)
	for _, trust := range []bool{false, true} {
		h := New(ta.db, fstest.MapFS{}, Config{TrustProxy: trust}).Handler()
		try := func(xff string) int {
			return serve(h, "POST", "/api/login", creds{"email": "a@test.id", "password": "salah-sekali"},
				func(r *http.Request) { r.Header.Set("X-Forwarded-For", xff) }).Code
		}
		for i := range 5 {
			// Entri awal dikendalikan klien; hanya entri terakhir yang dipakai.
			try("10.0.0." + strconv.Itoa(i) + ", 192.0.2.9")
		}
		if code := try("192.0.2.9"); code != 429 {
			t.Errorf("trust=%v, IP sama: %d", trust, code)
		}
		want := 429
		if trust {
			want = 401
		}
		if code := try("192.0.2.10"); code != want {
			t.Errorf("trust=%v, IP lain: %d, mau %d", trust, code, want)
		}
	}
}

func TestLoginNULEmail(t *testing.T) {
	c := newTestApp(t).client()
	var out map[string]string
	code := c.do("POST", "/api/login", creds{"email": "a\x00@b.id", "password": "rahasia123"}, &out)
	if code != 400 || out["error"] != "Email tidak valid" {
		t.Fatalf("%d %v", code, out)
	}
}

func TestSessionOutdatedHash(t *testing.T) {
	ta := newTestApp(t)
	ctx := context.Background()
	c := ta.user("budi")
	var old string
	if err := ta.db.QueryRow(ctx, "SELECT password_hash FROM users WHERE id = $1", c.ID).Scan(&old); err != nil {
		t.Fatal(err)
	}
	if err := ResetPassword(ctx, ta.db, "budi@test.id", "password-baru"); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	err := ta.app.startSession(w, httptest.NewRequest("POST", "/", nil), c.ID, old)
	if err != errBadLogin || len(w.Result().Cookies()) != 0 {
		t.Fatalf("%v, cookie %v", err, w.Result().Cookies())
	}
	var n int
	if err := ta.db.QueryRow(ctx, "SELECT count(*) FROM sessions").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("sessions: %d", n)
	}
}

func TestResetPassword(t *testing.T) {
	ta := newTestApp(t)
	ctx := context.Background()
	c := ta.user("budi")
	other := ta.user("ani")

	if err := ResetPassword(ctx, ta.db, " Budi@TEST.id ", "password-baru"); err != nil {
		t.Fatal(err)
	}
	if code := c.do("GET", "/api/me", nil, nil); code != 401 {
		t.Errorf("session lama: %d", code)
	}
	if code := other.do("GET", "/api/me", nil, nil); code != 200 {
		t.Errorf("session user lain: %d", code)
	}
	if code := login(ta.client(), "budi@test.id", "rahasia123"); code != 401 {
		t.Errorf("password lama: %d", code)
	}
	if code := login(ta.client(), "budi@test.id", "password-baru"); code != 200 {
		t.Errorf("password baru: %d", code)
	}
	if err := ResetPassword(ctx, ta.db, "hantu@test.id", "password-baru"); err == nil {
		t.Error("email tak dikenal: tidak error")
	}
	for _, password := range []string{"1234567", strings.Repeat("a", 73)} {
		if err := ResetPassword(ctx, ta.db, "budi@test.id", password); err == nil {
			t.Errorf("password %d byte: tidak error", len(password))
		}
	}
}

func TestRegisterRateLimit(t *testing.T) {
	ta := newTestApp(t)
	c := ta.client()
	for i := range 10 {
		if code := register(ta.client(), "u"+strconv.Itoa(i)+"@test.id", "rahasia123"); code != 201 {
			t.Fatalf("daftar %d: %d", i+1, code)
		}
	}
	var out map[string]string
	code := c.do("POST", "/api/register", creds{"email": "lagi@test.id", "name": "B", "password": "rahasia123"}, &out)
	if code != 429 || out["error"] != "Terlalu banyak percobaan daftar, coba lagi nanti" {
		t.Fatalf("daftar ke-11: %d %v", code, out)
	}
	if code := login(c, "u0@test.id", "rahasia123"); code != 200 {
		t.Fatalf("login setelah batas daftar: %d", code)
	}
}

func TestClientIPKey(t *testing.T) {
	for _, tc := range []struct{ remote, forwarded, want string }{
		{"10.0.0.1:5000", "", "10.0.0.1"},
		{"[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:5000", "", "2001:db8:1:2::/64"},
		{"[2001:db8:1:2::1]:5000", "", "2001:db8:1:2::/64"},
		{"[2001:db8:1:3::1]:5000", "", "2001:db8:1:3::/64"},
		{"[::ffff:10.0.0.1]:5000", "", "10.0.0.1"},
		{"[fe80::1%eth0]:5000", "", "fe80::/64"},
		{"10.0.0.1:5000", "1.2.3.4, 2001:db8::5", "2001:db8::/64"},
		{"10.0.0.1:5000", "::ffff:1.2.3.4", "1.2.3.4"},
		{"10.0.0.1:5000", "bukan-ip", "10.0.0.1"},
		{"@", "", "@"},
	} {
		a := New(nil, fstest.MapFS{}, Config{TrustProxy: true})
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = tc.remote
		if tc.forwarded != "" {
			r.Header.Set("X-Forwarded-For", tc.forwarded)
		}
		if got := a.clientIP(r); got != tc.want {
			t.Errorf("%q %q: %q, mau %q", tc.remote, tc.forwarded, got, tc.want)
		}
	}
}

func TestDeleteExpiredSessions(t *testing.T) {
	ta := newTestApp(t)
	aktif, lama := ta.user("aktif"), ta.user("lama")
	ctx := context.Background()
	if _, err := ta.db.Exec(ctx, `UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
		lama.ID); err != nil {
		t.Fatal(err)
	}
	if err := DeleteExpiredSessions(ctx, ta.db); err != nil {
		t.Fatal(err)
	}
	var n int
	ta.scan(&n, `SELECT count(*) FROM sessions`)
	if n != 1 {
		t.Fatalf("sessions: %d, mau 1", n)
	}
	if code := aktif.do("GET", "/api/me", nil, nil); code != 200 {
		t.Fatalf("session aktif: %d", code)
	}
}
