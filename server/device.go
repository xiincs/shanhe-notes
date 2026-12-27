package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type deviceIdentity struct{}

var pairings = struct {
	sync.Mutex
	codes map[string]time.Time
}{codes: make(map[string]time.Time)}

func (s *server) connect(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
	if s.auth.readSession(r) == "" && !s.auth.local {
		if s.auth.mode == "standalone" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, `<!doctype html><html lang="zh"><meta charset="utf-8"><title>连接客户端</title><p>请先到<a href="/admin">管理页</a>使用站长口令登录，再从账号菜单选择「连接客户端」。</p></html>`)
			return
		}
		http.Redirect(w, r, "/api/v1/auth/start?next=/connect", 303)
		return
	}
	if !s.requireOwner(w, r) {
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	fmt.Fprint(w, `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>连接设备 · 山河笔记</title><style>body{margin:12vh auto;padding:24px;max-width:420px;background:#faf9f5;color:#21352f;font:16px/1.7 system-ui}button,input{font:inherit;box-sizing:border-box;width:100%;padding:12px;border-radius:8px;border:1px solid #285c50}button{background:#285c50;color:white;cursor:pointer}input{text-align:center;font:21px monospace}a{color:#285c50}</style>
 <small>山河笔记 / 站长账号</small><h1>连接 Windows 或安卓端</h1>
 <p>登录有效期为 90 天。授权后，客户端可读取、修改和删除全部笔记，并在本机保留离线副本。只在自己的设备上使用，请勿将授权码发给他人。</p>
 <p>还没有安装客户端？<a href="/download">下载 Windows 或 Android 版</a>。</p>
 <button id="grant">生成一次性授权码</button><p id="msg" role="status"></p><input hidden readonly aria-label="授权码" id="code" onclick="this.select()">
 <script>
 const btn=document.querySelector('#grant'), field=document.querySelector('#code'), msg=document.querySelector('#msg')
 btn.onclick=async()=>{
 btn.disabled=true
 try{
 const r=await fetch('/api/v1/pair',{method:'POST'})
 if(!r.ok)throw new Error((await r.json()).error)
 field.value=(await r.json()).code
 field.hidden=false
 msg.textContent='复制到客户端完成登录。授权码 3 分钟内有效。'
 field.select()
 setTimeout(()=>{field.value='';field.hidden=true;btn.disabled=false;msg.textContent='授权码已过期'},180000)
 }catch(e){msg.textContent=e.message||'请刷新页面后重试';btn.disabled=false}}
 </script></html>`)
}

func (s *server) pair(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	if os.Getenv("STATE_DIRECTORY") == "" {
		fail(w, 503, "未配置 STATE_DIRECTORY，无法配对")
		return
	}
	pairings.Lock()
	defer pairings.Unlock()
	for k, expires := range pairings.codes {
		if time.Now().After(expires) {
			delete(pairings.codes, k)
		}
	}
	if len(pairings.codes) >= 32 {
		fail(w, 429, "请稍后再试")
		return
	}
	code := token(15)
	pairings.codes[code] = time.Now().Add(3 * time.Minute)
	jsonResponse(w, 200, map[string]string{"code": code})
}

// Only the digest is persisted. Bind grants to this site's owner and session key.
func (s *server) grantPath(value string) string {
	digest := sha256.Sum256([]byte(string(s.auth.sessionKey) + "|" + s.auth.owner + "|" + value))
	return filepath.Join(os.Getenv("STATE_DIRECTORY"), "device-"+hex.EncodeToString(digest[:]))
}

func (s *server) exchangeDevice(w http.ResponseWriter, r *http.Request) {
	var in struct{ Code string }
	if !decodeBody(w, r, &in, 512) {
		return
	}
	pairings.Lock()
	expires := pairings.codes[in.Code]
	delete(pairings.codes, in.Code)
	pairings.Unlock()
	if !time.Now().Before(expires) {
		fail(w, 401, "授权码无效或已过期")
		return
	}
	key := token(32)
	if os.Getenv("STATE_DIRECTORY") == "" || os.WriteFile(s.grantPath(key), []byte("authorized"), 0600) != nil {
		fail(w, 500, "设备授权存储不可用")
		return
	}
	jsonResponse(w, 200, map[string]string{"session": key})
}

func (s *server) deviceRequest(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	h.Set("Vary", "Origin")
	origin := r.Header.Get("Origin")
	if origin != "https://shanhe.local" && origin != "https://appassets.androidplatform.net" {
		fail(w, 403, "仅支持山河笔记客户端")
		return
	}
	h.Set("Access-Control-Allow-Origin", origin)
	if r.Method == "OPTIONS" {
		h.Set("Access-Control-Allow-Headers", "Authorization,Content-Type,If-Match")
		h.Set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE")
		w.WriteHeader(204)
		return
	}
	route := strings.TrimPrefix(r.URL.Path, "/api/v1/device/")
	if route == "exchange" && r.Method == "POST" {
		s.exchangeDevice(w, r)
		return
	}
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || len(key) != 43 || os.Getenv("STATE_DIRECTORY") == "" {
		fail(w, 401, "请重新登录")
		return
	}
	file := s.grantPath(key)
	info, err := os.Stat(file)
	if err != nil || time.Since(info.ModTime()) > 90*24*time.Hour {
		fail(w, 401, "请重新登录")
		return
	}
	if route == "logout" && r.Method == "POST" {
		if os.Remove(file) != nil {
			fail(w, 500, "退出失败")
			return
		}
		w.WriteHeader(204)
		return
	}
	if s.auth.mode == "sso" && !s.auth.active(r, s.auth.owner) {
		fail(w, 403, "请检查站长账号")
		return
	}
	r = r.WithContext(context.WithValue(r.Context(), deviceIdentity{}, s.auth.owner))
	switch {
	case route == "me" && r.Method == "GET":
		jsonResponse(w, http.StatusOK, map[string]any{"mode": s.auth.mode, "cardNumber": s.auth.card, "profile": s.auth.profile(r, s.auth.owner)})
	case route == "snapshot" && r.Method == "GET":
		notes, err := s.store.all()
		if err != nil {
			fail(w, 500, "读取失败")
			return
		}
		if notes == nil {
			notes = []note{}
		}
		sort.Slice(notes, func(i, j int) bool { return notes[i].ID < notes[j].ID })
		data, err := json.Marshal(notes)
		if err != nil {
			fail(w, 500, "读取笔记失败")
			return
		}
		sum := sha256.Sum256(data)
		revision := hex.EncodeToString(sum[:])
		if r.URL.Query().Get("revision") == revision {
			w.WriteHeader(204)
			return
		}
		w.Header().Set("X-Notes-Revision", revision)
		w.Header().Set("Access-Control-Expose-Headers", "X-Notes-Revision")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Write(data)
	case route == "admin/notes", strings.HasPrefix(route, "admin/notes/"), route == "admin/media":
		r.URL.Path = "/api/v1/" + route
		s.mux.ServeHTTP(w, r)
	case strings.HasPrefix(route, "media/") && r.Method == "GET":
		r.URL.Path = "/" + route
		s.mux.ServeHTTP(w, r)
	default:
		fail(w, 404, "未知操作")
	}
}
