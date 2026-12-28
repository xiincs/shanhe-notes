package main

import (
	"bufio"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const hashPrefix = "pbkdf2-sha256:600000:"

type passwordHash struct{ salt, key []byte }

func derive(password string, salt []byte) []byte {
	key, err := pbkdf2.Key(sha256.New, password, salt, 600000, 32)
	if err != nil {
		panic(err)
	}
	return key
}

func printPasswordHash() {
	scanner := bufio.NewScanner(os.Stdin)
	if !scanner.Scan() || strings.TrimSpace(scanner.Text()) == "" || len(scanner.Bytes()) > 512 {
		log.Fatal("expected a nonempty password of at most 512 bytes on stdin")
	}
	fmt.Println(hashPassword(scanner.Text()))
}

func hashPassword(password string) string {
	salt := make([]byte, 16)
	rand.Read(salt)
	return fmt.Sprintf("%s%x:%x", hashPrefix, salt, derive(password, salt))
}

func parsePassword(raw string) (passwordHash, error) {
	value, ok := strings.CutPrefix(raw, hashPrefix)
	left, right, _ := strings.Cut(value, ":")
	salt, e1 := hex.DecodeString(left)
	key, e2 := hex.DecodeString(right)
	if !ok || e1 != nil || e2 != nil || len(salt) != 16 || len(key) != 32 {
		return passwordHash{}, errors.New("invalid or missing NOTES_OWNER_PASSWORD_HASH; generate with -hash-password")
	}
	return passwordHash{salt, key}, nil
}

type failures struct {
	count       int
	last, until time.Time
}

func (f *failures) record(now time.Time, limit int) {
	if now.Sub(f.last) > 10*time.Minute {
		*f = failures{}
	}
	f.count++
	f.last = now
	if f.count >= limit {
		f.until = now.Add(time.Second << min(8, f.count-limit))
	}
}

type loginLimiter struct {
	sync.Mutex
	ips     map[string]failures
	global  failures
	running int
}

func (l *loginLimiter) begin(ip string, now time.Time) int {
	l.Lock()
	defer l.Unlock()
	for _, until := range []time.Time{l.global.until, l.ips[ip].until} {
		if now.Before(until) {
			return int(until.Sub(now).Seconds()) + 1
		}
	}
	if l.running >= 4 {
		return 1
	}
	l.running++
	return 0
}

func (l *loginLimiter) finish(ip string, success bool, now time.Time) {
	l.Lock()
	defer l.Unlock()
	l.running--
	if success {
		delete(l.ips, ip)
		return
	}
	if l.ips == nil {
		l.ips = make(map[string]failures)
	}
	if len(l.ips) >= 512 {
		for k, v := range l.ips {
			if now.Sub(v.last) > 10*time.Minute {
				delete(l.ips, k)
			}
		}
	}
	f := l.ips[ip]
	f.record(now, 5)
	l.ips[ip] = f
	l.global.record(now, 30)
}

func clientIP(r *http.Request) string {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	// Only the loopback reverse proxy may supply a client address.
	if real := net.ParseIP(r.Header.Get("X-Real-IP")); loopbackHost(ip) && real != nil {
		return real.String()
	}
	return ip
}

func (s *server) authPassword(w http.ResponseWriter, r *http.Request) {
	if s.auth.mode != "standalone" {
		fail(w, 403, "当前模式不支持站长口令")
		return
	}
	var in struct{ Password string }
	if !decodeBody(w, r, &in, 4096) {
		return
	}
	ip := clientIP(r)
	l := &s.auth.attempts
	if wait := l.begin(ip, time.Now()); wait > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
		fail(w, 429, "登录尝试过多，请稍后重试")
		return
	}
	hash := s.auth.password
	ok := in.Password != "" && subtle.ConstantTimeCompare(derive(in.Password, hash.salt), hash.key) == 1
	l.finish(ip, ok, time.Now())
	if !ok {
		fail(w, 401, "口令不正确")
		return
	}
	s.auth.setSession(w, s.auth.owner)
	w.WriteHeader(http.StatusNoContent)
}
