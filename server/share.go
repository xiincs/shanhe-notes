package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var shareKey = regexp.MustCompile(`^[A-Za-z0-9_-]{32}$`)

const shareAccessTTL = 12 * time.Hour

func shareError(w http.ResponseWriter, err error) {
	if errors.Is(err, errNotFound) {
		fail(w, 404, "分享不存在、已过期或已撤销")
	} else {
		fail(w, 500, "暂时无法处理分享")
	}
}

// PUT rotates the link, including when the owner changes its password.
// The old URL and all of its reader cookies become unusable together.
func (s *server) adminShare(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		shareError(w, errNotFound)
		return
	}
	var a noteShare
	switch r.Method {
	case http.MethodDelete:
		if err = s.store.setShare(id, a); err != nil {
			shareError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	case http.MethodPut:
		var input struct {
			Password string `json:"password"`
			Days     int    `json:"days"`
		}
		if !decodeBody(w, r, &input, 4096) {
			return
		}
		if input.Days < 0 || input.Days > 365 {
			fail(w, 400, "有效期应为 1 至 365 天，0 表示永久")
			return
		}
		a.Token = token(24)
		if input.Days > 0 {
			a.Expires = time.Now().Add(time.Duration(input.Days) * 24 * time.Hour).Unix()
		}
		if input.Password != "" {
			size := utf8.RuneCountInString(strings.TrimSpace(input.Password))
			if size < 4 || size > 128 || len(input.Password) > 512 {
				fail(w, 400, "分享密码应为 4 至 128 个字符")
				return
			}
			a.PasswordHash = hashPassword(input.Password)
		}
		err = s.store.setShare(id, a)
	default:
		a, err = s.store.getShare(id)
	}
	if err != nil {
		shareError(w, err)
		return
	}
	result := map[string]any{"active": a.active()}
	if a.active() {
		base := s.auth.origin
		if base == "" {
			base = "http://" + r.Host
		}
		result["url"] = base + "/share/" + a.Token
		result["passwordRequired"] = a.PasswordHash != ""
		if a.Expires > 0 {
			result["expiresAt"] = time.Unix(a.Expires, 0).UTC().Format(timeLayout)
		}
	}
	jsonResponse(w, 200, result)
}

// A scoped, signed reader cookie also authorizes <img> requests without
// putting the password in URLs, browser history or Markdown.
func (s *server) readerTicket(key, until string) string {
	mac := hmac.New(sha256.New, s.auth.sessionKey)
	mac.Write([]byte("notes:share:" + key + "|" + until))
	return until + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *server) canReadShare(w http.ResponseWriter, r *http.Request, a noteShare) bool {
	if a.PasswordHash == "" {
		return true
	}
	const cookie = "notes_reader"
	if c, err := r.Cookie(cookie); err == nil {
		until, _, _ := strings.Cut(c.Value, ".")
		exp, err := strconv.ParseInt(until, 10, 64)
		if err == nil && time.Now().Unix() < exp && hmac.Equal([]byte(c.Value), []byte(s.readerTicket(a.Token, until))) {
			return true
		}
	}
	if r.Method != http.MethodPost {
		fail(w, 401, "请输入分享密码")
		return false
	}
	var input struct{ Password string }
	if !decodeBody(w, r, &input, 4096) {
		return false
	}
	ip := clientIP(r)
	if wait := s.shareAttempts.begin(ip, time.Now()); wait > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
		fail(w, 429, "尝试过多，请稍后重试")
		return false
	}
	hash, err := parsePassword(a.PasswordHash)
	ok := err == nil && len(input.Password) <= 512 &&
		subtle.ConstantTimeCompare(derive(input.Password, hash.salt), hash.key) == 1
	s.shareAttempts.finish(ip, ok, time.Now())
	if !ok {
		fail(w, 401, "分享密码不正确")
		return false
	}
	until := time.Now().Add(shareAccessTTL).Unix()
	if a.Expires != 0 {
		until = min(until, a.Expires)
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookie, Value: s.readerTicket(a.Token, strconv.FormatInt(until, 10)),
		Path: "/api/v1/shares/" + a.Token, Expires: time.Unix(until, 0),
		HttpOnly: true, Secure: s.auth.secure, SameSite: http.SameSiteLaxMode,
	})
	return true
}

func (s *server) sharedNote(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("token")
	if !shareKey.MatchString(key) {
		shareError(w, errNotFound)
		return
	}
	id, a, err := s.store.findShare(key)
	if err != nil {
		shareError(w, err)
		return
	}
	if !a.active() {
		shareError(w, errNotFound)
		return
	}
	if !s.canReadShare(w, r, a) {
		return
	}
	n, err := s.store.get(id)
	if err != nil {
		shareError(w, err)
		return
	}
	if name := r.PathValue("name"); name != "" {
		if !mediaName.MatchString(name) || !strings.Contains(n.Body, "/media/"+name) {
			http.NotFound(w, r)
			return
		}
		s.serveMedia(w, r, name)
		return
	}
	jsonResponse(w, 200, map[string]string{"title": n.Title, "body": n.Body, "updatedAt": n.UpdatedAt})
}
