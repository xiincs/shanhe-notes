package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	sessionCookie = "shanhe_notes"
	flowCookie    = "notes_flow"
	returnCookie  = "notes_return"
	sessionTTL    = 7 * 24 * time.Hour
)

type activeEntry struct {
	expires time.Time
	active  bool
}

type profileEntry struct {
	name    string
	avatar  string
	level   string
	expires time.Time
}

type profile struct {
	DisplayName string `json:"displayName,omitempty"`
	Avatar      string `json:"avatar,omitempty"`
	Level       string `json:"level,omitempty"`
}

type auth struct {
	issuer      string
	mode        string
	card        string
	password    passwordHash
	attempts    loginLimiter
	origin      string
	local       bool
	flowKey     string
	owner       string
	sessionKey  []byte
	devPassword string
	secure      bool
	client      *http.Client

	mu          sync.Mutex
	activeCache map[string]activeEntry
	profiles    map[string]profileEntry
}

func loopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func newAuth(origin, addr string) (*auth, error) {
	a := &auth{
		origin:      origin,
		client:      &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		activeCache: make(map[string]activeEntry),
		profiles:    make(map[string]profileEntry),
	}
	a.mode = os.Getenv("NOTES_AUTH")
	if a.mode == "" {
		a.mode = "sso"
	}
	if a.mode != "sso" && a.mode != "standalone" {
		return nil, errors.New("NOTES_AUTH must be sso or standalone")
	}
	if origin == "" && a.mode == "sso" {
		a.mode = "local"
	}
	card := strings.TrimPrefix(os.Getenv("NOTES_CARD_NUMBER"), "No.")
	if os.Getenv("NOTES_CARD_NUMBER") == "" {
		card = "002"
		if a.mode == "sso" {
			card = "001"
		}
	}
	if card != "001" && card != "002" {
		return nil, errors.New("NOTES_CARD_NUMBER must be 001 or 002")
	}
	a.card = "No." + card
	if a.mode == "local" {
		host, _, err := net.SplitHostPort(addr)
		if err != nil || !loopbackHost(host) {
			return nil, errors.New("local notes mode requires a loopback listener")
		}
		a.local = true
		a.owner = "local:owner"
		a.devPassword = os.Getenv("NOTES_DEV_PASSWORD")
		if a.devPassword == "" {
			a.devPassword = "shanhe-notes-dev"
		}
		if key := os.Getenv("NOTES_SESSION_SECRET"); len(key) >= 32 {
			a.sessionKey = []byte(key)
		} else {
			a.sessionKey = []byte(token(32))
		}
		return a, nil
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || strings.ContainsAny(origin, "?#") || u.Host == "" {
		return nil, errors.New("set NOTES_URL to the HTTPS site origin")
	}
	a.flowKey = os.Getenv("SSO_FLOW_KEY")
	a.owner = os.Getenv("NOTES_OWNER_SUBJECT")
	secret := os.Getenv("NOTES_SESSION_SECRET")
	if len(secret) < 32 || (a.mode == "standalone" && utf8.RuneCountInString(secret) < 32) {
		return nil, errors.New("NOTES_SESSION_SECRET must contain at least 32 characters")
	}
	a.sessionKey = []byte(secret)
	a.secure = true
	if a.mode == "standalone" {
		a.owner = "standalone:owner"
		a.flowKey = ""
		a.password, err = parsePassword(os.Getenv("NOTES_OWNER_PASSWORD_HASH"))
		if err != nil {
			return nil, err
		}
		return a, nil
	}
	a.issuer = strings.TrimRight(os.Getenv("NOTES_SSO_ISSUER"), "/")
	if a.issuer == "" {
		domain, ok := strings.CutPrefix(u.Hostname(), "notes.")
		if !ok || !strings.Contains(domain, ".") || net.ParseIP(u.Hostname()) != nil {
			return nil, errors.New("set NOTES_SSO_ISSUER")
		}
		a.issuer = "https://sso." + domain
	}
	idp, e := url.Parse(a.issuer)
	if e != nil || idp.Scheme != "https" || idp.Hostname() == "" || idp.User != nil || idp.Path != "" || strings.ContainsAny(a.issuer, "?#") {
		return nil, errors.New("NOTES_SSO_ISSUER must be an HTTPS origin")
	}
	if len(a.flowKey) < 32 {
		return nil, errors.New("SSO_FLOW_KEY must contain at least 32 characters")
	}
	if a.owner == "" {
		return nil, errors.New("NOTES_OWNER_SUBJECT is required")
	}
	return a, nil
}

func (a *auth) sso(r *http.Request, route string, body any, result any) bool {
	data, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, a.issuer+"/api/internal/"+route, bytes.NewReader(data))
	if err != nil {
		return false
	}
	req.Header.Set("Authorization", "Bearer "+a.flowKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := a.client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(result) == nil
}

// active asks the identity service whether the subject is still enabled,
// caching the answer briefly so every admin request does not call SSO.
func (a *auth) active(r *http.Request, subject string) bool {
	now := time.Now()
	a.mu.Lock()
	entry, ok := a.activeCache[subject]
	a.mu.Unlock()
	if ok && now.Before(entry.expires) {
		return entry.active
	}
	var u struct{ Issuer, Subject, Status string }
	isActive := a.sso(r, "identity-status", map[string]string{"subject": subject}, &u) &&
		u.Issuer == a.issuer && u.Subject == subject && u.Status == "active"
	ttl := time.Minute
	if !isActive {
		ttl = 5 * time.Second
	}
	a.mu.Lock()
	a.activeCache[subject] = activeEntry{expires: now.Add(ttl), active: isActive}
	a.mu.Unlock()
	return isActive
}

// profile returns the ecosystem display name and avatar for a subject.
func (a *auth) profile(r *http.Request, subject string) profile {
	if a.flowKey == "" || subject == "" {
		return profile{}
	}
	now := time.Now()
	a.mu.Lock()
	entry, ok := a.profiles[subject]
	a.mu.Unlock()
	if ok && now.Before(entry.expires) {
		return profile{DisplayName: entry.name, Avatar: entry.avatar, Level: entry.level}
	}
	var u struct {
		Issuer      string `json:"issuer"`
		Subject     string `json:"subject"`
		DisplayName string `json:"displayName"`
		Avatar      string `json:"avatar"`
		Level       string `json:"level"`
	}
	p := profile{}
	ttl := time.Minute
	if a.sso(r, "profile", map[string]string{"subject": subject}, &u) && u.Issuer == a.issuer && u.Subject == subject {
		if name := strings.TrimSpace(u.DisplayName); utf8.RuneCountInString(name) <= 40 {
			p.DisplayName = name
		}
		if strings.HasPrefix(u.Avatar, "data:image/webp;base64,") && len(u.Avatar) <= 260000 {
			p.Avatar = u.Avatar
		}
		p.Level = u.Level
		ttl = 5 * time.Minute
	}
	a.mu.Lock()
	a.profiles[subject] = profileEntry{name: p.DisplayName, avatar: p.Avatar, level: p.Level, expires: now.Add(ttl)}
	a.mu.Unlock()
	return p
}

func (a *auth) signSession(subject string) string {
	payload := subject + "|" + strconv.FormatInt(time.Now().Add(sessionTTL).Unix(), 10)
	encoded := base64.RawURLEncoding.EncodeToString([]byte(payload))
	mac := hmac.New(sha256.New, a.sessionKey)
	mac.Write([]byte(encoded))
	return encoded + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (a *auth) readSession(r *http.Request) string {
	if subject, ok := r.Context().Value(deviceIdentity{}).(string); ok {
		return subject
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return ""
	}
	parts := strings.Split(c.Value, ".")
	if len(parts) != 2 {
		return ""
	}
	mac := hmac.New(sha256.New, a.sessionKey)
	mac.Write([]byte(parts[0]))
	sig, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || !hmac.Equal(sig, mac.Sum(nil)) {
		return ""
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return ""
	}
	subject, expiry, ok := strings.Cut(string(payload), "|")
	if !ok || subject == "" {
		return ""
	}
	exp, err := strconv.ParseInt(expiry, 10, 64)
	if err != nil || time.Now().Unix() > exp {
		return ""
	}
	if a.mode == "sso" && !a.active(r, subject) {
		return ""
	}
	return subject
}

func (a *auth) setSession(w http.ResponseWriter, subject string) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: a.signSession(subject), Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: int(sessionTTL / time.Second)})
}

func (a *auth) clearSession(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: -1})
}

func (a *auth) flowCookie(w http.ResponseWriter, name, value string, seconds int) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: value, Path: "/api/v1/auth", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: seconds})
}

func (a *auth) isOwner(r *http.Request) bool {
	subject := a.readSession(r)
	return subject != "" && a.owner != "" && subject == a.owner
}

func destination(next string) string {
	if next == "/connect" || next == "/admin" || next == "/" {
		return next
	}
	if rest, ok := strings.CutPrefix(next, "/notes/"); ok {
		if _, err := parseID(rest); err == nil {
			return next
		}
	}
	return "/admin"
}

func (s *server) authStart(w http.ResponseWriter, r *http.Request) {
	next := destination(r.URL.Query().Get("next"))
	if s.auth.mode != "sso" {
		http.Redirect(w, r, next, http.StatusSeeOther)
		return
	}
	var out struct{ Flow string }
	if !s.auth.sso(r, "flows", map[string]any{"callbackUrl": s.auth.origin + "/api/v1/auth/callback", "expiresInSeconds": 300}, &out) || len(out.Flow) != 64 {
		fail(w, http.StatusServiceUnavailable, "暂时无法连接统一登录服务")
		return
	}
	s.auth.flowCookie(w, flowCookie, out.Flow, 300)
	s.auth.flowCookie(w, returnCookie, next, 300)
	http.Redirect(w, r, s.auth.issuer+"/?flow="+url.QueryEscape(out.Flow), http.StatusSeeOther)
}

func (s *server) authCallback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	if s.auth.mode != "sso" {
		fail(w, http.StatusBadRequest, "当前模式不使用统一登录回调")
		return
	}
	flow, err := r.Cookie(flowCookie)
	ticket := r.URL.Query().Get("sso_ticket")
	if err != nil || len(flow.Value) != 64 || len(ticket) != 64 {
		fail(w, http.StatusBadRequest, "登录会话已过期，请返回笔记重试")
		return
	}
	s.auth.flowCookie(w, flowCookie, "", -1)
	host, _ := url.Parse(s.auth.origin)
	var u struct{ Issuer, Subject string }
	if !s.auth.sso(r, "exchange", map[string]string{"ticket": ticket, "flow": flow.Value, "host": host.Hostname()}, &u) || u.Issuer != s.auth.issuer || u.Subject == "" {
		fail(w, http.StatusUnauthorized, "登录失败，请返回笔记重试")
		return
	}
	if u.Subject != s.auth.owner {
		fail(w, http.StatusForbidden, "当前账号不是笔记站长账号")
		return
	}
	to := "/admin"
	if ret, err := r.Cookie(returnCookie); err == nil {
		to = destination(ret.Value)
	}
	s.auth.flowCookie(w, returnCookie, "", -1)
	s.auth.setSession(w, u.Subject)
	http.Redirect(w, r, to, http.StatusSeeOther)
}

func (s *server) authLogout(w http.ResponseWriter, r *http.Request) {
	s.auth.clearSession(w)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) authLocal(w http.ResponseWriter, r *http.Request) {
	if !s.auth.local {
		fail(w, http.StatusForbidden, "请使用统一登录")
		return
	}
	var in struct{ Password string }
	if !decodeBody(w, r, &in, 1<<12) {
		return
	}
	if subtle.ConstantTimeCompare([]byte(in.Password), []byte(s.auth.devPassword)) != 1 {
		fail(w, http.StatusUnauthorized, "口令不正确")
		return
	}
	s.auth.setSession(w, s.auth.owner)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) me(w http.ResponseWriter, r *http.Request) {
	subject := s.auth.readSession(r)
	owner := subject != "" && s.auth.owner != "" && subject == s.auth.owner
	data := map[string]any{"signedIn": subject != "", "owner": owner, "mode": s.auth.mode, "cardNumber": s.auth.card, "local": s.auth.local, "notebooks": true, "batchMove": true}
	if owner {
		data["profile"] = s.auth.profile(r, subject)
	}
	jsonResponse(w, http.StatusOK, data)
}
