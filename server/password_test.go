package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"
)

const testSite = "https://notes.example.org"

func setupOwner(t *testing.T) {
	t.Helper()
	t.Setenv("NOTES_AUTH", "standalone")
	t.Setenv("NOTES_CARD_NUMBER", "")
	t.Setenv("NOTES_SESSION_SECRET", token(32))
	salt := []byte(token(12))
	t.Setenv("NOTES_OWNER_PASSWORD_HASH", fmt.Sprintf("%s%x:%x", hashPrefix, salt, derive("owner", salt)))
}

func TestProductionConfig(t *testing.T) {
	setupOwner(t)
	for _, url := range []string{"", "http://notes.example.org", testSite + "/admin", testSite + "?a=b"} {
		if _, err := newAuth(url, "127.0.0.1:4191"); err == nil {
			t.Fatal(url)
		}
	}
	for name, value := range map[string]string{"NOTES_CARD_NUMBER": "003", "NOTES_AUTH": "local", "NOTES_OWNER_PASSWORD_HASH": "invalid", "NOTES_SESSION_SECRET": "short"} {
		t.Run(name, func(t *testing.T) {
			t.Setenv(name, value)
			if _, err := newAuth(testSite, ""); err == nil || !strings.Contains(err.Error(), name) {
				t.Fatal(err)
			}
		})
	}
	t.Setenv("NOTES_CARD_NUMBER", "No.001")
	if a, err := newAuth(testSite, ""); err != nil || a.card != "No.001" || a.mode != "standalone" {
		t.Fatal(err)
	}
}

func TestStandaloneFlow(t *testing.T) {
	setupOwner(t)
	t.Setenv("SSO_FLOW_KEY", token(32))
	t.Setenv("STATE_DIRECTORY", "")
	a, err := newAuth(testSite, "")
	if err != nil {
		t.Fatal(err)
	}
	a.client = nil // Any SSO call must fail the test.
	s := &server{auth: a, store: newMemStore(nil)}
	s.routes()
	h := s.handler()
	origin := map[string]string{"Origin": testSite}
	const password = "/api/v1/auth/password"
	if rec := doRequest(t, h, "GET", "/connect", "", nil); rec.Code != 200 || !strings.Contains(rec.Body.String(), "/admin") {
		t.Fatal(rec.Code)
	}
	if rec := doRequest(t, h, "GET", "/api/v1/auth/start?next=//evil", "", nil); rec.Header().Get("Location") != "/admin" {
		t.Fatal(rec.Code)
	}
	if doRequest(t, h, "POST", password, "", nil).Code != 403 {
		t.Fatal("origin")
	}
	rec := doRequest(t, h, "POST", password, `{"password":"owner"}`, origin)
	if rec.Code != 204 {
		t.Fatal(rec.Code)
	}
	c := rec.Result().Cookies()[0]
	if !c.HttpOnly || !c.Secure || c.MaxAge != 604800 || c.SameSite != http.SameSiteLaxMode {
		t.Fatal("cookie")
	}
	me := doRequest(t, h, "GET", "/api/v1/me", "", nil, c).Body.String()
	if !strings.Contains(me, `"cardNumber":"No.002"`) || !strings.Contains(me, `"owner":true`) {
		t.Fatal(me)
	}
	pair := func() *httptest.ResponseRecorder { return doRequest(t, h, "POST", "/api/v1/pair", "", origin, c) }
	if denied := pair(); denied.Code != 503 || !strings.Contains(denied.Body.String(), "STATE_DIRECTORY") {
		t.Fatal("state directory")
	}
	t.Setenv("STATE_DIRECTORY", t.TempDir())
	dev := map[string]string{"Origin": "https://shanhe.local"}
	grant := doRequest(t, h, "POST", "/api/v1/device/exchange", pair().Body.String(), dev)
	var session struct{ Session string }
	if json.Unmarshal(grant.Body.Bytes(), &session) != nil || session.Session == "" {
		t.Fatal(grant.Code)
	}
	info, err := os.Stat(s.grantPath(session.Session))
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
		t.Fatal("grant permissions")
	}
	dev["Authorization"] = "Bearer " + session.Session
	if !strings.Contains(doRequest(t, h, "GET", "/api/v1/device/me", "", dev).Body.String(), "No.002") {
		t.Fatal("device card")
	}
	if doRequest(t, h, "GET", "/api/v1/device/snapshot", "", dev).Code != 200 {
		t.Fatal("snapshot")
	}
	for i := 0; i < 5; i++ {
		if doRequest(t, h, "POST", password, `{"password":"wrong"}`, origin).Code != 401 {
			t.Fatal(i)
		}
	}
	denied := doRequest(t, h, "POST", password, `{"password":"owner"}`, origin)
	if denied.Code != 429 || denied.Header().Get("Retry-After") == "" {
		t.Fatal("IP rate limit")
	}
	// Requests from another client behind the same loopback proxy are independent.
	other := map[string]string{"Origin": testSite, "X-Real-IP": "192.0.2.2"}
	if doRequest(t, h, "POST", password, "{}", other).Code != 401 {
		t.Fatal("different client rate limited")
	}
	expired := time.Now().Add(-91 * 24 * time.Hour)
	if err := os.Chtimes(s.grantPath(session.Session), expired, expired); err != nil {
		t.Fatal(err)
	}
	if doRequest(t, h, "GET", "/api/v1/device/me", "", dev).Code != 401 {
		t.Fatal("expired device")
	}
}

func TestGlobalBackoff(t *testing.T) {
	var l loginLimiter
	now := time.Now()
	for i := 0; i < 30; i++ {
		ip := fmt.Sprint(i)
		if l.begin(ip, now) != 0 {
			t.Fatal(i)
		}
		l.finish(ip, false, now)
	}
	if l.begin("other", now) == 0 || l.begin("other", now.Add(2*time.Second)) != 0 {
		t.Fatal("global backoff")
	}
}

func TestSSOCompatibility(t *testing.T) {
	t.Setenv("NOTES_AUTH", "")
	t.Setenv("NOTES_CARD_NUMBER", "")
	t.Setenv("NOTES_SSO_ISSUER", "")
	t.Setenv("NOTES_OWNER_SUBJECT", "owner")
	t.Setenv("SSO_FLOW_KEY", token(32))
	t.Setenv("NOTES_SESSION_SECRET", token(32))
	a, err := newAuth(testSite, "")
	if err != nil || a.mode != "sso" || a.card != "No.001" || a.issuer != "https://sso.example.org" {
		t.Fatal(err)
	}
	id := a.issuer
	sub := "guest"
	status := "active"
	mock := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+a.flowKey {
			w.WriteHeader(401)
			return
		}
		jsonResponse(w, 200, map[string]string{"issuer": id, "subject": sub, "status": status, "flow": strings.Repeat("a", 64)})
	}))
	defer mock.Close()
	id = mock.URL
	a.issuer = id
	a.client = mock.Client()
	s := &server{auth: a}
	s.routes()
	h := s.handler()
	if doRequest(t, h, "POST", "/api/v1/auth/password", "", map[string]string{"Origin": testSite}).Code != 403 {
		t.Fatal("password endpoint")
	}
	start := doRequest(t, h, "GET", "/api/v1/auth/start", "", nil)
	if start.Code != 303 || !strings.HasPrefix(start.Header().Get("Location"), id+"/?flow=") {
		t.Fatal(start.Code)
	}
	cb := func() *httptest.ResponseRecorder {
		return doRequest(t, h, "GET", "/api/v1/auth/callback?sso_ticket="+strings.Repeat("b", 64), "", nil, start.Result().Cookies()...)
	}
	if cb().Code != 403 {
		t.Fatal("guest")
	}
	sub = "owner"
	r := cb()
	if r.Code != 303 {
		t.Fatal(r.Code)
	}
	owner := func() bool {
		return strings.Contains(doRequest(t, h, "GET", "/api/v1/me", "", nil, r.Result().Cookies()...).Body.String(), `"owner":true`)
	}
	if !owner() {
		t.Fatal("owner")
	}
	t.Setenv("STATE_DIRECTORY", t.TempDir())
	pair := doRequest(t, h, "POST", "/api/v1/pair", "", map[string]string{"Origin": testSite}, r.Result().Cookies()...)
	headers := map[string]string{"Origin": "https://appassets.androidplatform.net"}
	grant := doRequest(t, h, "POST", "/api/v1/device/exchange", pair.Body.String(), headers)
	var session struct{ Session string }
	if grant.Code != 200 || json.Unmarshal(grant.Body.Bytes(), &session) != nil || session.Session == "" {
		t.Fatal("SSO pairing")
	}
	headers["Authorization"] = "Bearer " + session.Session
	device := func() *httptest.ResponseRecorder { return doRequest(t, h, "GET", "/api/v1/device/me", "", headers) }
	if rec := device(); rec.Code != 200 || !strings.Contains(rec.Body.String(), "No.001") {
		t.Fatal("SSO device card")
	}
	status = "disabled"
	clear(a.activeCache)
	if owner() {
		t.Fatal("disabled")
	}
	if device().Code != 403 {
		t.Fatal("disabled device")
	}
}

func TestModeIsolation(t *testing.T) {
	t.Setenv("NOTES_AUTH", "")
	t.Setenv("NOTES_CARD_NUMBER", "")
	if _, err := newAuth("", "0.0.0.0:4191"); err == nil {
		t.Fatal("public local mode")
	}
	a, err := newAuth("", "127.0.0.1:4191")
	if err != nil || a.card != "No.002" || a.mode != "local" {
		t.Fatal("local defaults")
	}
	s := &server{auth: a}
	s.routes()
	if doRequest(t, s.handler(), "POST", "/api/v1/auth/password", "{}", map[string]string{"Origin": testOrigin}).Code != 403 {
		t.Fatal("standalone password accepted in local mode")
	}
	setupOwner(t)
	a, err = newAuth(testSite, "")
	if err != nil {
		t.Fatal(err)
	}
	s.auth = a
	a.client = nil
	if doRequest(t, s.handler(), "POST", "/api/v1/auth/local", "{}", map[string]string{"Origin": testSite}).Code != 403 {
		t.Fatal("local endpoint available")
	}
	if doRequest(t, s.handler(), "GET", "/api/v1/auth/callback", "", nil).Code != 400 {
		t.Fatal("SSO callback available")
	}
	for _, value := range []string{"", hashPrefix, hashPrefix + strings.Repeat("0", 32) + ":" + strings.Repeat("g", 64)} {
		t.Setenv("NOTES_OWNER_PASSWORD_HASH", value)
		if _, err := newAuth(testSite, ""); err == nil {
			t.Fatal("malformed hash accepted")
		}
	}
}
