package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const maxMediaBytes = 8 << 20

type server struct {
	shareAttempts loginLimiter
	store         store
	auth          *auth
	dist          string
	baseURL       string
	downloads     string
	mux           *http.ServeMux
}

func jsonResponse(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(data); err != nil {
		log.Print(err)
	}
}

func fail(w http.ResponseWriter, status int, message string) {
	jsonResponse(w, status, map[string]string{"error": message})
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any, limit int64) bool {
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(v) != nil {
		fail(w, http.StatusBadRequest, "请求内容无效或过大")
		return false
	}
	return true
}

func (s *server) sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if s.auth.origin != "" {
		return origin == s.auth.origin
	}
	host, _, _ := net.SplitHostPort(r.Host)
	remote, _, _ := net.SplitHostPort(r.RemoteAddr)
	return loopbackHost(host) && loopbackHost(remote) && origin == "http://"+r.Host &&
		r.Header.Get("X-Forwarded-For") == "" && r.Header.Get("X-Forwarded-Host") == ""
}

func (s *server) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		path := r.URL.Path
		if strings.HasPrefix(path, "/share/") || strings.HasPrefix(path, "/api/v1/shares/") {
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		}
		if strings.HasPrefix(path, "/api/v1/device/") {
			s.deviceRequest(w, r)
			return
		}
		if strings.HasPrefix(path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				if !s.sameOrigin(r) {
					fail(w, http.StatusForbidden, "请从笔记页面提交")
					return
				}
			} else if path == "/api/v1/notes" || strings.HasPrefix(path, "/api/v1/notes/") || path == "/api/v1/tags" {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			}
		} else if (r.Method == http.MethodGet || r.Method == http.MethodHead) && path == "/feed.xml" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		}
		s.mux.ServeHTTP(w, r)
	})
}

func (s *server) routes() {
	m := http.NewServeMux()
	m.HandleFunc("GET /connect", s.connect)
	m.HandleFunc("POST /api/v1/pair", s.pair)
	m.HandleFunc("GET /api/v1/notes", s.listNotes)
	m.HandleFunc("GET /api/v1/notes/{id}", s.getNote)
	m.HandleFunc("GET /api/v1/tags", s.tags)
	m.HandleFunc("GET /api/v1/me", s.me)
	m.HandleFunc("GET /api/v1/downloads", s.downloadList)
	m.HandleFunc("GET /api/v1/auth/start", s.authStart)
	m.HandleFunc("GET /api/v1/auth/callback", s.authCallback)
	m.HandleFunc("POST /api/v1/auth/logout", s.authLogout)
	m.HandleFunc("POST /api/v1/auth/password", s.authPassword)
	m.HandleFunc("POST /api/v1/auth/local", s.authLocal)
	m.HandleFunc("POST /api/v1/admin/notes", s.adminCreate)
	m.HandleFunc("POST /api/v1/admin/notes/move", s.adminMove)
	m.HandleFunc("PUT /api/v1/admin/notes/{id}", s.adminUpdate)
	m.HandleFunc("DELETE /api/v1/admin/notes/{id}", s.adminDelete)
	m.HandleFunc("GET /api/v1/admin/notes/{id}/share", s.adminShare)
	m.HandleFunc("PUT /api/v1/admin/notes/{id}/share", s.adminShare)
	m.HandleFunc("DELETE /api/v1/admin/notes/{id}/share", s.adminShare)
	m.HandleFunc("GET /api/v1/shares/{token}", s.sharedNote)
	m.HandleFunc("POST /api/v1/shares/{token}", s.sharedNote)
	m.HandleFunc("GET /api/v1/shares/{token}/media/{name}", s.sharedNote)
	m.HandleFunc("POST /api/v1/admin/wechat-image", s.wechatImage)
	m.HandleFunc("POST /api/v1/admin/media", s.adminMedia)
	m.HandleFunc("GET /media/{name}", s.media)
	m.HandleFunc("GET /downloads/{name}", s.downloadFile)
	m.HandleFunc("GET /feed.xml", s.feed)
	m.HandleFunc("GET /", s.spa)
	s.mux = m
}

func (s *server) listNotes(w http.ResponseWriter, r *http.Request) {
	owner := s.auth.isOwner(r)
	all, err := s.store.all()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取笔记失败")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if runes := []rune(q); len(runes) > maxSearchRunes {
		q = string(runes[:maxSearchRunes])
	}
	tag := strings.TrimSpace(strings.TrimPrefix(r.URL.Query().Get("tag"), "#"))
	words := strings.Fields(strings.ToLower(q))
	list := make([]note, 0, len(all))
	for _, n := range all {
		if !owner && n.Visibility != visibilityPublic {
			continue
		}
		if tag != "" && !slices.ContainsFunc(n.Tags, func(value string) bool { return strings.EqualFold(value, tag) }) {
			continue
		}
		if len(words) > 0 {
			haystack := strings.ToLower(strings.Join([]string{n.Notebook, n.Title, n.Summary, n.Body, strings.Join(n.Tags, " ")}, " "))
			matched := true
			for _, word := range words {
				if !strings.Contains(haystack, word) {
					matched = false
					break
				}
			}
			if !matched {
				continue
			}
		}
		n.Body = ""
		if !owner {
			n.Shared = false
		}
		list = append(list, n)
	}
	sortNotes(list, r.URL.Query().Get("sort"))
	jsonResponse(w, http.StatusOK, map[string]any{"notes": list, "total": len(list)})
}

func (s *server) getNote(w http.ResponseWriter, r *http.Request) {
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	all, err := s.store.all()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取笔记失败")
		return
	}
	owner := s.auth.isOwner(r)
	var target *note
	for i := range all {
		if all[i].ID == id {
			target = &all[i]
			break
		}
	}
	if target == nil || (!owner && target.Visibility != visibilityPublic) {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	if owner && r.URL.Query().Get("raw") == "1" {
		jsonResponse(w, http.StatusOK, target)
		return
	}
	canSeeMeta := func(m noteMeta) bool { return owner || m.Visibility == visibilityPublic }
	canSeeNote := func(n note) bool { return owner || n.Visibility == visibilityPublic }
	detail := noteDetail{
		note:      cloneNote(*target),
		Backlinks: backlinks(*target, all, canSeeNote),
	}
	detail.Body = processWikiLinks(target.Body, noteMetaMap(all), canSeeMeta)
	if !owner {
		detail.Shared = false
	}
	jsonResponse(w, http.StatusOK, detail)
}

func (s *server) tags(w http.ResponseWriter, r *http.Request) {
	owner := s.auth.isOwner(r)
	all, err := s.store.all()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取标签失败")
		return
	}
	counts := make(map[string]*tagCount)
	for _, n := range all {
		if !owner && n.Visibility != visibilityPublic {
			continue
		}
		for _, tag := range n.Tags {
			key := strings.ToLower(tag)
			if entry, ok := counts[key]; ok {
				entry.Count++
			} else {
				counts[key] = &tagCount{Name: tag, Count: 1}
			}
		}
	}
	list := make([]tagCount, 0, len(counts))
	for _, entry := range counts {
		list = append(list, *entry)
	}
	slices.SortFunc(list, func(a, b tagCount) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	jsonResponse(w, http.StatusOK, map[string]any{"tags": list})
}

func (s *server) requireOwner(w http.ResponseWriter, r *http.Request) bool {
	subject := s.auth.readSession(r)
	if subject == "" {
		fail(w, http.StatusUnauthorized, "请先登录站长账号")
		return false
	}
	if s.auth.owner == "" || subject != s.auth.owner {
		fail(w, http.StatusForbidden, "仅站长可操作")
		return false
	}
	return true
}

func (s *server) adminCreate(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	var in notePayload
	if !decodeBody(w, r, &in, 2<<20) {
		return
	}
	n, err := in.normalize()
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.store.create(n)
	if errors.Is(err, errConflict) {
		fail(w, http.StatusConflict, "已存在同名笔记")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "保存失败，请稍后重试")
		return
	}
	jsonResponse(w, http.StatusCreated, saved)
}

func (s *server) adminUpdate(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	var in notePayload
	if !decodeBody(w, r, &in, 2<<20) {
		return
	}
	n, err := in.normalize()
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := s.store.update(id, n, strings.Trim(r.Header.Get("If-Match"), "\""))
	if errors.Is(err, errStale) {
		fail(w, http.StatusPreconditionFailed, "其他设备已更新此笔记，请重新打开或另存副本")
		return
	}
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	if errors.Is(err, errConflict) {
		fail(w, http.StatusConflict, "已存在同名笔记")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "保存失败，请稍后重试")
		return
	}
	jsonResponse(w, http.StatusOK, saved)
}

func (s *server) adminMove(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	var in struct {
		Moves []noteMove `json:"moves"`
	}
	if !decodeBody(w, r, &in, 2<<20) {
		return
	}
	if err := normalizeMoves(in.Moves); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	notes, err := s.store.move(in.Moves)
	switch {
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "笔记不存在")
	case errors.Is(err, errStale):
		fail(w, http.StatusPreconditionFailed, "其他设备已更新笔记，请刷新后重试")
	case err != nil:
		fail(w, http.StatusInternalServerError, "移动失败，请稍后重试")
	default:
		for i := range notes {
			notes[i].Body = ""
		}
		jsonResponse(w, http.StatusOK, map[string]any{"notes": notes})
	}
}

func (s *server) adminDelete(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	id, err := parseID(r.PathValue("id"))
	if err != nil {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	err = s.store.delete(id, strings.Trim(r.Header.Get("If-Match"), "\""))
	if errors.Is(err, errStale) {
		fail(w, http.StatusPreconditionFailed, "其他设备已更新此笔记，请重新打开或另存副本")
		return
	}
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "笔记不存在")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "删除失败，请稍后重试")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func imageExtension(data []byte) (string, error) {
	switch http.DetectContentType(data) {
	case "image/gif":
		cfg, err := gif.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width > 10000 || cfg.Height > 10000 {
			return "", errors.New("无法识别这张图片")
		}
		return "gif", nil
	case "image/jpeg":
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width > 10000 || cfg.Height > 10000 {
			return "", errors.New("无法识别这张图片")
		}
		return "jpg", nil
	case "image/png":
		cfg, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil || cfg.Width > 10000 || cfg.Height > 10000 {
			return "", errors.New("无法识别这张图片")
		}
		return "png", nil
	case "image/webp":
		if len(data) < 12 || !bytes.Equal(data[:4], []byte("RIFF")) || !bytes.Equal(data[8:12], []byte("WEBP")) {
			return "", errors.New("无法识别这张图片")
		}
		return "webp", nil
	}
	if validSVG(data) {
		return "svg", nil
	}
	return "", errors.New("仅支持 JPG、PNG、GIF、WebP 或不含脚本的 SVG 图片")
}

// Validate XML without ever re-encoding it. The response is also sandboxed
// for direct navigation, where the browser is outside the <img> context.
func validSVG(data []byte) bool {
	d := xml.NewDecoder(bytes.NewReader(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))))
	depth, root := 0, false
	for {
		t, err := d.Token()
		if err != nil {
			return err == io.EOF && root && depth == 0
		}
		switch v := t.(type) {
		case xml.StartElement:
			if depth == 0 {
				if root || v.Name.Local != "svg" || v.Name.Space != "http://www.w3.org/2000/svg" {
					return false
				}
				root = true
			}
			depth++
			if depth > 256 || strings.EqualFold(v.Name.Local, "script") {
				return false
			}
			for _, a := range v.Attr {
				key := strings.ToLower(a.Name.Local)
				if strings.HasPrefix(key, "on") || (key == "href" && strings.HasPrefix(strings.ToLower(strings.TrimSpace(a.Value)), "javascript:")) {
					return false
				}
			}
		case xml.EndElement:
			depth--
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(v)) > 0 {
				return false
			}
		case xml.Directive:
			if root || !bytes.HasPrefix(v, []byte("DOCTYPE svg")) || bytes.Contains(v, []byte("[")) {
				return false
			}
		case xml.ProcInst:
			if v.Target != "xml" || root {
				return false
			}
		}
	}
}

func (s *server) adminMedia(w http.ResponseWriter, r *http.Request) {
	if !s.requireOwner(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxMediaBytes+(1<<20))
	if err := r.ParseMultipartForm(maxMediaBytes); err != nil {
		fail(w, http.StatusBadRequest, "图片过大，最大支持 8 MB")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		fail(w, http.StatusBadRequest, "请选择要上传的图片")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxMediaBytes+1))
	if err != nil || len(data) == 0 || len(data) > maxMediaBytes {
		fail(w, http.StatusBadRequest, "图片过大，最大支持 8 MB")
		return
	}
	ext, err := imageExtension(data)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	name, err := s.store.saveMedia(data, ext)
	if err != nil {
		fail(w, http.StatusInternalServerError, "图片保存失败")
		return
	}
	jsonResponse(w, http.StatusCreated, map[string]string{"url": "/media/" + name})
}

func (s *server) media(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	w.Header().Set("Cache-Control", "private, no-store")
	if !mediaName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	if !s.auth.isOwner(r) {
		all, err := s.store.all()
		if err != nil {
			fail(w, http.StatusInternalServerError, "读取笔记失败")
			return
		}
		if !slices.ContainsFunc(all, func(n note) bool {
			return n.Visibility == visibilityPublic && strings.Contains(n.Body, "/media/"+name)
		}) {
			http.NotFound(w, r)
			return
		}
	}
	s.serveMedia(w, r, name)
}

func (s *server) serveMedia(w http.ResponseWriter, r *http.Request, name string) {
	data, mime, ok, err := s.store.readMedia(name)
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取图片失败")
		return
	}
	if !ok {
		http.NotFound(w, r)
		return
	}
	if mime == mediaMime["svg"] {
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'")
	}
	w.Header().Set("Content-Type", mime)
	_, _ = w.Write(data)
}

type feedItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	Description string `xml:"description"`
	Date        string `xml:"pubDate"`
	GUID        string `xml:"guid"`
}

type feed struct {
	XMLName     xml.Name   `xml:"rss"`
	Version     string     `xml:"version,attr"`
	Title       string     `xml:"channel>title"`
	Link        string     `xml:"channel>link"`
	Description string     `xml:"channel>description"`
	Language    string     `xml:"channel>language"`
	Items       []feedItem `xml:"channel>item"`
}

func (s *server) feed(w http.ResponseWriter, r *http.Request) {
	root := strings.TrimSuffix(s.baseURL, "/")
	if root == "" {
		root = "http://" + r.Host
	}
	all, err := s.store.all()
	if err != nil {
		fail(w, http.StatusInternalServerError, "读取笔记失败")
		return
	}
	public := make([]note, 0, len(all))
	for _, n := range all {
		if n.Visibility == visibilityPublic {
			public = append(public, n)
		}
	}
	slices.SortFunc(public, func(a, b note) int { return strings.Compare(b.UpdatedAt, a.UpdatedAt) })
	if len(public) > 50 {
		public = public[:50]
	}
	title := os.Getenv("NOTES_TITLE")
	if title == "" {
		title = "山河笔记"
	}
	f := feed{Version: "2.0", Title: title, Link: root + "/", Description: "把散落的念头，收进一片山河。", Language: "zh-CN"}
	for _, n := range public {
		updated, _ := time.Parse(timeLayout, n.UpdatedAt)
		link := root + "/notes/" + fmt.Sprint(n.ID)
		f.Items = append(f.Items, feedItem{Title: n.Title, Link: link, Description: n.Summary, Date: updated.Format(time.RFC1123Z), GUID: link})
	}
	w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
	fmt.Fprint(w, xml.Header)
	if err := xml.NewEncoder(w).Encode(f); err != nil {
		log.Print(err)
	}
}

func (s *server) serveIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, filepath.Join(s.dist, "index.html"))
}

func (s *server) spa(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	if path == "/api" || strings.HasPrefix(path, "/api/") || path == "/media" || strings.HasPrefix(path, "/media/") {
		fail(w, http.StatusNotFound, "资源不存在")
		return
	}
	if path == "/" || path == "/local/" || path == "/admin" || path == "/download" || path == "/download/" ||
		strings.HasPrefix(path, "/notes/") || strings.HasPrefix(path, "/tags/") {
		s.serveIndex(w, r)
		return
	}
	if strings.HasSuffix(path, "/") || filepath.Ext(path) != "" {
		clean := filepath.Clean(strings.TrimPrefix(path, "/"))
		if clean != "." && !strings.HasPrefix(clean, "..") {
			target := filepath.Join(s.dist, filepath.FromSlash(clean))
			if info, err := os.Stat(target); err == nil && !info.IsDir() {
				http.ServeFile(w, r, target)
				return
			}
		}
		http.NotFound(w, r)
		return
	}
	s.serveIndex(w, r)
}
