package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

const testOrigin = "http://127.0.0.1:4191"

func newTestServer(t *testing.T) http.Handler {
	t.Helper()
	t.Setenv("NOTES_URL", "")
	t.Setenv("NOTES_SESSION_SECRET", "")
	t.Setenv("NOTES_DEV_PASSWORD", "test-password")
	a, err := newAuth("", "127.0.0.1:4191")
	if err != nil {
		t.Fatal(err)
	}
	seed, err := loadSeed(os.DirFS("content"))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{store: newMemStore(seed), auth: a, baseURL: "https://notes.example.org"}
	s.routes()
	return s.handler()
}

func doRequest(t *testing.T, h http.Handler, method, target, body string, headers map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, target, reader)
	req.Host = "127.0.0.1:4191"
	req.RemoteAddr = "127.0.0.1:50000"
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	for _, cookie := range cookies {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func localLogin(t *testing.T, h http.Handler) *http.Cookie {
	t.Helper()
	rec := doRequest(t, h, http.MethodPost, "/api/v1/auth/local", `{"password":"test-password"}`, map[string]string{"Origin": testOrigin})
	if rec.Code != http.StatusNoContent {
		t.Fatalf("login status = %d, body = %s", rec.Code, rec.Body.String())
	}
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Name == sessionCookie {
			return cookie
		}
	}
	t.Fatal("login did not set session cookie")
	return nil
}

func decodeNotes(t *testing.T, rec *httptest.ResponseRecorder) []note {
	t.Helper()
	var out struct {
		Notes []note `json:"notes"`
		Total int    `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid notes JSON: %v: %s", err, rec.Body.String())
	}
	if out.Total != len(out.Notes) {
		t.Fatalf("total = %d, len = %d", out.Total, len(out.Notes))
	}
	return out.Notes
}

func TestNormalizePayload(t *testing.T) {
	n, err := (notePayload{Title: "  标题  ", Body: "  正文  ", Tags: []string{"#设计", " 设计 ", "Go"}, Visibility: ""}).normalize()
	if err != nil {
		t.Fatal(err)
	}
	if n.Title != "标题" || n.Body != "  正文  " || n.Visibility != visibilityPrivate {
		t.Fatalf("unexpected note: %+v", n)
	}
	if len(n.Tags) != 2 || n.Tags[0] != "设计" || n.Tags[1] != "Go" {
		t.Fatalf("tags = %v", n.Tags)
	}
	if n.Summary != "正文" {
		t.Fatalf("summary = %q", n.Summary)
	}

	invalid := []notePayload{
		{Title: ""},
		{Title: strings.Repeat("字", maxTitleRunes+1)},
		{Title: "换\n行"},
		{Title: "ok", Visibility: "hidden"},
		{Title: "ok", Body: strings.Repeat("a", maxBodyBytes+1)},
		{Title: "ok", Tags: make([]string, 0)},
	}
	for i, p := range invalid {
		if i == len(invalid)-1 {
			for j := 0; j < maxTags+1; j++ {
				p.Tags = append(p.Tags, "t"+strconv.Itoa(j))
			}
		}
		if _, err := p.normalize(); err == nil {
			t.Fatalf("payload %d should fail: %+v", i, p)
		}
	}
	if _, err := (notePayload{Title: "ok", Tags: []string{strings.Repeat("长", maxTagRunes+1)}}).normalize(); err == nil {
		t.Fatal("long tag should fail")
	}
}

func TestSummarize(t *testing.T) {
	body := "# 标题\n\n这是 **加粗** 和 [链接](https://example.com) 以及 [[目标|显示文字]]。\n\n```go\nfunc hidden() {}\n```\n\n> 引用结尾"
	got := summarize(body)
	if strings.Contains(got, "hidden") {
		t.Fatalf("code fence leaked into summary: %q", got)
	}
	for _, want := range []string{"标题", "加粗", "链接", "显示文字", "引用结尾"} {
		if !strings.Contains(got, want) {
			t.Fatalf("summary %q missing %q", got, want)
		}
	}
	long := summarize(strings.Repeat("山", 200))
	if runes := []rune(long); len(runes) != summaryRunes+1 || runes[len(runes)-1] != '…' {
		t.Fatalf("long summary truncated incorrectly: %d runes", len(runes))
	}
}

func TestProcessWikiLinks(t *testing.T) {
	targets := map[string]noteMeta{
		"目标": {ID: 7, Title: "目标", Visibility: visibilityPublic},
		"私密": {ID: 8, Title: "私密", Visibility: visibilityPrivate},
	}
	publicOnly := func(m noteMeta) bool { return m.Visibility == visibilityPublic }
	body := "看 [[目标]] 和 [[目标|别名]]，还有 [[不存在]] 与 [[私密]]。\n```\n[[目标]]\n```\n行内 `[[目标]]` 不变。"
	got := processWikiLinks(body, targets, publicOnly)
	for _, want := range []string{"[目标](/notes/7)", "[别名](/notes/7)", "[[不存在]]", "[[私密]]", "```\n[[目标]]\n```", "`[[目标]]`"} {
		if !strings.Contains(got, want) {
			t.Fatalf("processed body missing %q:\n%s", want, got)
		}
	}
	owner := processWikiLinks("[[私密]]", targets, func(noteMeta) bool { return true })
	if owner != "[私密](/notes/8)" {
		t.Fatalf("owner wiki link = %q", owner)
	}
}

func TestBacklinks(t *testing.T) {
	all := []note{
		{ID: 1, Title: "目标", Visibility: visibilityPublic, UpdatedAt: "2026-12-01T00:00:00Z"},
		{ID: 2, Title: "公开来源", Visibility: visibilityPublic, Body: "见 [[目标]]", UpdatedAt: "2026-12-03T00:00:00Z"},
		{ID: 3, Title: "私密来源", Visibility: visibilityPrivate, Body: "见 [[目标|别名]]", UpdatedAt: "2026-12-02T00:00:00Z"},
		{ID: 4, Title: "自引用", Visibility: visibilityPublic, Body: "[[自引用]] [[目标]]", UpdatedAt: "2026-12-01T00:00:00Z"},
	}
	publicOnly := func(n note) bool { return n.Visibility == visibilityPublic }
	refs := backlinks(all[0], all, publicOnly)
	if len(refs) != 2 || refs[0].ID != 2 || refs[1].ID != 4 {
		t.Fatalf("public backlinks = %+v", refs)
	}
	every := backlinks(all[0], all, func(note) bool { return true })
	if len(every) != 3 {
		t.Fatalf("owner backlinks = %+v", every)
	}
}

func TestMemStoreCRUD(t *testing.T) {
	s := newMemStore(nil)
	a, err := s.create(note{Title: "Alpha", Visibility: visibilityPrivate, Tags: []string{"t"}})
	if err != nil || a.ID < 1<<52 || a.ID >= 1<<53 || a.CreatedAt == "" || a.CreatedAt != a.UpdatedAt {
		t.Fatalf("create = %+v, %v", a, err)
	}
	if _, err := s.create(note{Title: "alpha"}); err != errConflict {
		t.Fatalf("duplicate title error = %v", err)
	}
	b, err := s.create(note{Title: "Beta"})
	if err != nil || b.ID < 1<<52 || b.ID >= 1<<53 || a.ID == b.ID {
		t.Fatalf("create beta = %+v, %v", b, err)
	}
	if _, err := s.update(a.ID, note{Title: "Beta"}, a.UpdatedAt); err != errConflict {
		t.Fatalf("update conflict = %v", err)
	}
	updated, err := s.update(a.ID, note{Title: "Alpha 2", Visibility: visibilityPublic}, a.UpdatedAt)
	if err != nil || updated.CreatedAt != a.CreatedAt || updated.Title != "Alpha 2" {
		t.Fatalf("update = %+v, %v", updated, err)
	}
	if _, err := s.update(99, note{Title: "x"}, ""); err != errNotFound {
		t.Fatalf("update missing = %v", err)
	}
	if err := s.delete(a.ID, updated.UpdatedAt); err != nil {
		t.Fatal(err)
	}
	if err := s.delete(a.ID, updated.UpdatedAt); err != errNotFound {
		t.Fatalf("delete missing = %v", err)
	}
	if _, err := s.get(a.ID); err != errNotFound {
		t.Fatalf("get deleted = %v", err)
	}
}

func TestSessionCookie(t *testing.T) {
	a := &auth{local: true, owner: "local:owner", sessionKey: []byte("0123456789abcdef0123456789abcdef")}
	signed := a.signSession("local:owner")
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: signed})
	if got := a.readSession(req); got != "local:owner" {
		t.Fatalf("readSession = %q", got)
	}
	tampered := signed[:len(signed)-1] + "A"
	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	req2.AddCookie(&http.Cookie{Name: sessionCookie, Value: tampered})
	if got := a.readSession(req2); got != "" {
		t.Fatalf("tampered session accepted: %q", got)
	}
	// An expired signature is rejected.
	payload := base64.RawURLEncoding.EncodeToString([]byte("local:owner|" + strconv.FormatInt(time.Now().Add(-time.Hour).Unix(), 10)))
	expired := payload + "." + strings.Split(signed, ".")[1]
	req3 := httptest.NewRequest(http.MethodGet, "/", nil)
	req3.AddCookie(&http.Cookie{Name: sessionCookie, Value: expired})
	if got := a.readSession(req3); got != "" {
		t.Fatalf("expired session accepted: %q", got)
	}
}

func TestDestination(t *testing.T) {
	cases := map[string]string{
		"/admin":       "/admin",
		"/":            "/",
		"/notes/12":    "/notes/12",
		"/notes/abc":   "/admin",
		"/notes/1/raw": "/admin",
		"//evil.test":  "/admin",
		"":             "/admin",
	}
	for input, want := range cases {
		if got := destination(input); got != want {
			t.Fatalf("destination(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestPublicReadsHidePrivateNotes(t *testing.T) {
	h := newTestServer(t)

	rec := doRequest(t, h, http.MethodGet, "/api/v1/notes", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("list status = %d", rec.Code)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("public list should allow cross-origin reads")
	}
	notes := decodeNotes(t, rec)
	if len(notes) != 4 {
		t.Fatalf("public notes = %d, want 4", len(notes))
	}
	if notes[0].Title != "开始之前：如何用好山河笔记" || !notes[0].Pinned {
		t.Fatalf("pinned note should come first: %+v", notes[0])
	}
	for _, n := range notes {
		if n.Visibility != visibilityPublic || n.Body != "" {
			t.Fatalf("public list leaked private note or body: %+v", n)
		}
	}
	if strings.Contains(rec.Body.String(), "私人草稿") {
		t.Fatal("private title leaked in list response")
	}

	var privateID int64
	ownerCookie := localLogin(t, h)
	ownerNotes := decodeNotes(t, doRequest(t, h, http.MethodGet, "/api/v1/notes", "", nil, ownerCookie))
	for _, n := range ownerNotes {
		if n.Visibility == visibilityPrivate {
			privateID = n.ID
		}
	}
	if len(ownerNotes) != 5 || privateID == 0 {
		t.Fatalf("owner list = %d notes, privateID = %d", len(ownerNotes), privateID)
	}

	path := "/api/v1/notes/" + strconv.FormatInt(privateID, 10)
	if rec := doRequest(t, h, http.MethodGet, path, "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("public private detail status = %d", rec.Code)
	}
	if rec := doRequest(t, h, http.MethodGet, path, "", nil, ownerCookie); rec.Code != http.StatusOK {
		t.Fatalf("owner private detail status = %d", rec.Code)
	}

	// Tag counts exclude the private-only tag for visitors.
	var tags struct {
		Tags []tagCount `json:"tags"`
	}
	rec = doRequest(t, h, http.MethodGet, "/api/v1/tags", "", nil)
	if err := json.Unmarshal(rec.Body.Bytes(), &tags); err != nil {
		t.Fatal(err)
	}
	for _, tag := range tags.Tags {
		if tag.Name == "想法" {
			t.Fatal("private tag leaked to visitors")
		}
	}

	// Search matches public content only.
	rec = doRequest(t, h, http.MethodGet, "/api/v1/notes?q="+url.QueryEscape("公式"), "", nil)
	if found := decodeNotes(t, rec); len(found) != 1 || found[0].Title != "Markdown 速查" {
		t.Fatalf("search results = %+v", found)
	}
	rec = doRequest(t, h, http.MethodGet, "/api/v1/notes?q="+url.QueryEscape("团队协作"), "", nil)
	if found := decodeNotes(t, rec); len(found) != 0 {
		t.Fatalf("search should not match private notes: %+v", found)
	}

	// RSS excludes private notes.
	rec = doRequest(t, h, http.MethodGet, "/feed.xml", "", nil)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "私人草稿") || !strings.Contains(rec.Body.String(), "<rss") {
		t.Fatalf("feed invalid: %d %s", rec.Code, rec.Body.String()[:min(200, len(rec.Body.String()))])
	}
}

func TestDetailWikiLinksAndBacklinks(t *testing.T) {
	h := newTestServer(t)
	notes := decodeNotes(t, doRequest(t, h, http.MethodGet, "/api/v1/notes", "", nil))
	ids := map[string]int64{}
	for _, n := range notes {
		ids[n.Title] = n.ID
	}
	rec := doRequest(t, h, http.MethodGet, "/api/v1/notes/"+strconv.FormatInt(ids["双链笔记的思路"], 10), "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("detail status = %d", rec.Code)
	}
	var detail noteDetail
	if err := json.Unmarshal(rec.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	if len(detail.Backlinks) != 2 {
		t.Fatalf("backlinks = %+v", detail.Backlinks)
	}
	rec = doRequest(t, h, http.MethodGet, "/api/v1/notes/"+strconv.FormatInt(ids["开始之前：如何用好山河笔记"], 10), "", nil)
	var first noteDetail
	if err := json.Unmarshal(rec.Body.Bytes(), &first); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(first.Body, "](/notes/"+strconv.FormatInt(ids["双链笔记的思路"], 10)+")") {
		t.Fatalf("wiki link not resolved: %s", first.Body)
	}
}

func TestAdminWriteFlow(t *testing.T) {
	h := newTestServer(t)
	payload := `{"title":"新笔记","body":"见 [[Markdown 速查]]","tags":["测试"],"visibility":"public","pinned":false}`

	if rec := doRequest(t, h, http.MethodPost, "/api/v1/admin/notes", payload, map[string]string{"Origin": testOrigin}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous create = %d", rec.Code)
	}
	cookie := localLogin(t, h)
	if rec := doRequest(t, h, http.MethodPost, "/api/v1/admin/notes", payload, map[string]string{"Origin": "https://evil.test"}, cookie); rec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin create = %d", rec.Code)
	}
	rec := doRequest(t, h, http.MethodPost, "/api/v1/admin/notes", payload, map[string]string{"Origin": testOrigin}, cookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create = %d: %s", rec.Code, rec.Body.String())
	}
	var created note
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if created.ID == 0 || created.Title != "新笔记" || created.UpdatedAt == "" {
		t.Fatalf("created = %+v", created)
	}
	if rec := doRequest(t, h, http.MethodPost, "/api/v1/admin/notes", payload, map[string]string{"Origin": testOrigin}, cookie); rec.Code != http.StatusConflict {
		t.Fatalf("duplicate create = %d", rec.Code)
	}

	rec = doRequest(t, h, http.MethodPut, "/api/v1/admin/notes/"+strconv.FormatInt(created.ID, 10),
		`{"title":"新笔记 2","body":"更新后的正文","tags":[],"visibility":"private","pinned":true}`,
		map[string]string{"Origin": testOrigin, "If-Match": created.UpdatedAt}, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("update = %d: %s", rec.Code, rec.Body.String())
	}
	var fresh note
	if err := json.Unmarshal(rec.Body.Bytes(), &fresh); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"PUT", "DELETE"} {
		stale := doRequest(t, h, method, "/api/v1/admin/notes/"+strconv.FormatInt(created.ID, 10), `{"title":"stale","visibility":"private"}`, map[string]string{"Origin": testOrigin, "If-Match": created.UpdatedAt}, cookie)
		if stale.Code != 412 {
			t.Fatalf("stale %s = %d", method, stale.Code)
		}
	}
	// Now private: visitors get 404.
	if rec := doRequest(t, h, http.MethodGet, "/api/v1/notes/"+strconv.FormatInt(created.ID, 10), "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("private detail after update = %d", rec.Code)
	}
	if rec := doRequest(t, h, http.MethodDelete, "/api/v1/admin/notes/"+strconv.FormatInt(created.ID, 10), "", map[string]string{"Origin": testOrigin, "If-Match": fresh.UpdatedAt}, cookie); rec.Code != http.StatusNoContent {
		t.Fatalf("delete = %d", rec.Code)
	}
	if rec := doRequest(t, h, http.MethodDelete, "/api/v1/admin/notes/"+strconv.FormatInt(created.ID, 10), "", map[string]string{"Origin": testOrigin}, cookie); rec.Code != http.StatusNotFound {
		t.Fatalf("delete missing = %d", rec.Code)
	}
}

func TestAdminMove(t *testing.T) {
	const v1, v2 = "2099-01-01T00:00:00Z", "2099-01-01T00:00:01Z"
	db := newMemStore([]note{
		{ID: 1, Title: "一", Notebook: "旧", Body: " **正文** ", Summary: "正文", Tags: []string{"原标签"}, Visibility: visibilityPrivate, CreatedAt: v1, UpdatedAt: v1},
		{ID: 2, Title: "二", Body: "[[一]]", Summary: "一", Pinned: true, Visibility: visibilityPublic, CreatedAt: v1, UpdatedAt: v2},
	})
	dir := t.TempDir()
	if err := db.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	a := &auth{local: true, owner: "owner", sessionKey: []byte("test-key")}
	s := &server{store: db, auth: a}
	s.routes()
	h := s.handler()
	owner := &http.Cookie{Name: sessionCookie, Value: a.signSession(a.owner)}
	visitor := &http.Cookie{Name: sessionCookie, Value: a.signSession("visitor")}
	first := noteMove{ID: 2, UpdatedAt: v2, Notebook: " 归档 / 子目录 "}
	moves := []noteMove{first, {ID: 1, UpdatedAt: v1, Notebook: "归档"}}
	post := func(moves []noteMove, want int, origin string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		before, _ := db.all()
		body, err := json.Marshal(map[string]any{"moves": moves})
		if err != nil {
			t.Fatal(err)
		}
		rec := doRequest(t, h, "POST", "/api/v1/admin/notes/move", string(body), map[string]string{"Origin": origin}, cookies...)
		if rec.Code != want {
			t.Fatalf("move %s: got %d, want %d: %s", body, rec.Code, want, rec.Body.String())
		}
		if after, _ := db.all(); want != 200 && !reflect.DeepEqual(after, before) {
			t.Fatalf("failed batch %s changed notes: %+v", body, after)
		}
		return rec
	}
	post(moves, 401, testOrigin)
	post(moves, 403, testOrigin, visitor)
	post(moves, 403, "https://evil.test", owner)
	post([]noteMove{}, 400, testOrigin, owner)
	for _, invalid := range []noteMove{
		first,
		{ID: 0, UpdatedAt: v1, Notebook: "新"},
		{ID: 1, Notebook: "新"},
		{ID: 1, UpdatedAt: v1, Notebook: " "},
		{ID: 1, UpdatedAt: v1, Notebook: "新/.."},
		{ID: 1, UpdatedAt: v1, Notebook: "a/b/c/d/e/f"},
		{ID: 1, UpdatedAt: v1, Notebook: strings.Repeat("字", 121)},
	} {
		post([]noteMove{first, invalid}, 400, testOrigin, owner)
	}
	post([]noteMove{first, {ID: 99, UpdatedAt: v1, Notebook: "新"}}, 404, testOrigin, owner)
	post([]noteMove{first, {ID: 1, UpdatedAt: v1 + " ", Notebook: "新"}}, 412, testOrigin, owner)
	db.dir = filepath.Join(dir, "missing") // Force the snapshot write to fail.
	post(moves, 500, testOrigin, owner)
	db.dir = dir

	originals := make([]note, len(moves))
	for i, m := range moves {
		originals[i], _ = db.get(m.ID)
	}
	rec := post(moves, 200, testOrigin, owner)
	post(moves, 412, testOrigin, owner) // A replay uses the old versions.
	var out struct{ Notes []note }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Notes) != 2 || bytes.Contains(rec.Body.Bytes(), []byte(`"body":`)) {
		t.Fatalf("move response = %s", rec.Body.String())
	}
	reloaded := newMemStore(nil)
	if err := reloaded.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	for i, path := range []string{"归档/子目录", "归档"} {
		want := originals[i]
		if out.Notes[i].UpdatedAt <= want.UpdatedAt {
			t.Fatalf("version did not advance: %+v", out.Notes[i])
		}
		want.Notebook, want.UpdatedAt = path, out.Notes[i].UpdatedAt
		for _, store := range []*memStore{db, reloaded} {
			if got, err := store.get(want.ID); err != nil || !reflect.DeepEqual(got, want) {
				t.Fatalf("stored note = %+v, %v; want %+v", got, err, want)
			}
		}
		want.Body = ""
		if !reflect.DeepEqual(out.Notes[i], want) {
			t.Fatalf("summary = %+v, want %+v", out.Notes[i], want)
		}
	}
}

func TestMediaUpload(t *testing.T) {
	h := newTestServer(t)
	pngData, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
	buildMultipart := func() (string, *bytes.Buffer) {
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		part, _ := w.CreateFormFile("file", "pixel.png")
		_, _ = part.Write(pngData)
		_ = w.Close()
		return w.FormDataContentType(), &buf
	}
	contentType, buf := buildMultipart()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/media", buf)
	req.Host = "127.0.0.1:4191"
	req.RemoteAddr = "127.0.0.1:50000"
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Origin", testOrigin)
	anonymous := httptest.NewRecorder()
	h.ServeHTTP(anonymous, req)
	if anonymous.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous media = %d", anonymous.Code)
	}
	cookie := localLogin(t, h)
	var authedBody bytes.Buffer
	writer := multipart.NewWriter(&authedBody)
	part, _ := writer.CreateFormFile("file", "pixel.png")
	_, _ = part.Write(pngData)
	_ = writer.Close()
	authed := httptest.NewRequest(http.MethodPost, "/api/v1/admin/media", &authedBody)
	authed.Host = "127.0.0.1:4191"
	authed.RemoteAddr = "127.0.0.1:50000"
	authed.Header.Set("Content-Type", writer.FormDataContentType())
	authed.Header.Set("Origin", testOrigin)
	authed.AddCookie(cookie)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, authed)
	if rec.Code != http.StatusCreated {
		t.Fatalf("upload = %d: %s", rec.Code, rec.Body.String())
	}
	var out struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.URL, "/media/") {
		t.Fatalf("media url = %q", out.URL)
	}
	if rec := doRequest(t, h, "GET", out.URL, "", nil); rec.Code != 404 {
		t.Fatalf("unpublished image: %d", rec.Code)
	}
	mediaRec := doRequest(t, h, http.MethodGet, out.URL, "", nil, cookie)
	if mediaRec.Code != http.StatusOK || !bytes.Equal(mediaRec.Body.Bytes(), pngData) || mediaRec.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("media read = %d %q len=%d", mediaRec.Code, mediaRec.Header().Get("Content-Type"), mediaRec.Body.Len())
	}
	payload := notePayload{Title: "media test", Body: "![test](" + out.URL + ")", Visibility: visibilityPublic}
	body, _ := json.Marshal(payload)
	created := doRequest(t, h, "POST", "/api/v1/admin/notes", string(body), map[string]string{"Origin": testOrigin}, cookie)
	var saved note
	if created.Code != 201 || json.Unmarshal(created.Body.Bytes(), &saved) != nil {
		t.Fatal(created.Body.String())
	}
	if rec := doRequest(t, h, "GET", out.URL, "", nil); rec.Code != 200 || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("published image: %d", rec.Code)
	}
	payload.Visibility = visibilityPrivate
	body, _ = json.Marshal(payload)
	changed := doRequest(t, h, "PUT", "/api/v1/admin/notes/"+strconv.FormatInt(saved.ID, 10), string(body), map[string]string{"Origin": testOrigin, "If-Match": saved.UpdatedAt}, cookie)
	if changed.Code != 200 {
		t.Fatal(changed.Body.String())
	}
	if rec := doRequest(t, h, "GET", out.URL, "", nil); rec.Code != 404 {
		t.Fatalf("private image: %d", rec.Code)
	}
}

func TestMeAndLogout(t *testing.T) {
	h := newTestServer(t)
	var me struct {
		SignedIn  bool `json:"signedIn"`
		Owner     bool `json:"owner"`
		BatchMove bool `json:"batchMove"`
	}
	rec := doRequest(t, h, http.MethodGet, "/api/v1/me", "", nil)
	if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil || me.SignedIn || me.Owner {
		t.Fatalf("anonymous me = %s", rec.Body.String())
	}
	cookie := localLogin(t, h)
	rec = doRequest(t, h, http.MethodGet, "/api/v1/me", "", nil, cookie)
	if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil || !me.SignedIn || !me.Owner || !me.BatchMove {
		t.Fatalf("owner me = %s", rec.Body.String())
	}
	rec = doRequest(t, h, http.MethodPost, "/api/v1/auth/logout", "", map[string]string{"Origin": testOrigin}, cookie)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout = %d", rec.Code)
	}
}

func TestSPARoutes(t *testing.T) {
	t.Setenv("NOTES_URL", "")
	t.Setenv("NOTES_DEV_PASSWORD", "test-password")
	a, err := newAuth("", "127.0.0.1:4191")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(dir+"/index.html", []byte("<html>notes</html>"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dir+"/brand.svg", []byte("<svg/>"), 0644); err != nil {
		t.Fatal(err)
	}
	s := &server{store: newMemStore(nil), auth: a, dist: dir}
	s.routes()
	h := s.handler()
	for _, path := range []string{"/", "/admin", "/notes/12", "/tags/%E8%AE%BE%E8%AE%A1", "/unknown-page"} {
		rec := doRequest(t, h, http.MethodGet, path, "", nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "notes") {
			t.Fatalf("SPA route %s = %d", path, rec.Code)
		}
	}
	if rec := doRequest(t, h, http.MethodGet, "/brand.svg", "", nil); rec.Code != http.StatusOK || rec.Body.String() != "<svg/>" {
		t.Fatalf("static file = %d %q", rec.Code, rec.Body.String())
	}
	if rec := doRequest(t, h, http.MethodGet, "/missing.js", "", nil); rec.Code != http.StatusNotFound {
		t.Fatalf("missing asset = %d", rec.Code)
	}
	if rec := doRequest(t, h, http.MethodGet, "/api/v1/unknown", "", nil); rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "error") {
		t.Fatalf("unknown api = %d %s", rec.Code, rec.Body.String())
	}
}

func TestWikiEditorSource(t *testing.T) {
	h := newTestServer(t)
	owner := localLogin(t, h)
	ids := map[string]string{}
	for _, n := range decodeNotes(t, doRequest(t, h, "GET", "/api/v1/notes", "", nil)) {
		ids[n.Title] = strconv.FormatInt(n.ID, 10)
	}
	for _, tc := range []struct {
		cookies []*http.Cookie
		raw     bool
	}{{nil, false}, {[]*http.Cookie{owner}, true}} {
		rec := doRequest(t, h, "GET", "/api/v1/notes/"+ids["开始之前：如何用好山河笔记"]+"?raw=1", "", nil, tc.cookies...)
		var n note
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &n) != nil || strings.Contains(n.Body, "[[双链笔记的思路]]") != tc.raw || strings.Contains(n.Body, "](/notes/"+ids["双链笔记的思路"]+")") == tc.raw {
			t.Fatalf("raw=%v: %s", tc.raw, rec.Body.String())
		}
	}
}

func TestLocalRestart(t *testing.T) {
	dir := t.TempDir()
	open := func() *memStore {
		s := newMemStore(nil)
		if err := s.enableLocal(dir); err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	n, err := s.create(note{Notebook: "高数/积分", Title: "草稿", Body: "  缩进  "})
	if err != nil {
		t.Fatal(err)
	}
	name, err := s.saveMedia([]byte("test"), "png")
	if err != nil {
		t.Fatal(err)
	}
	s = open()
	loaded, err := s.get(n.ID)
	if err != nil || loaded.Body != n.Body || loaded.Notebook != n.Notebook {
		t.Fatal(loaded, err)
	}
	data, _, ok, err := s.readMedia(name)
	if err != nil || !ok || string(data) != "test" {
		t.Fatal(err)
	}
	n.Body = "新正文"
	n, err = s.update(n.ID, n, n.UpdatedAt)
	if err != nil {
		t.Fatal(err)
	}
	s = open()
	if actual, err := s.get(n.ID); err != nil || actual.Body != n.Body {
		t.Fatal(actual, err)
	}
	if err = s.delete(n.ID, n.UpdatedAt); err != nil {
		t.Fatal(err)
	}
	if _, err = open().get(n.ID); err != errNotFound {
		t.Fatal(err)
	}
}

func TestNotebookLocation(t *testing.T) {
	for _, bad := range []string{"a//b", "../b", "a/b/c/d/e/f", "a/  /b"} {
		if _, err := (notePayload{Title: "样例", Notebook: bad}).normalize(); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	n, err := (notePayload{Title: "笔记", Notebook: " 高数 / 极限 ", Tags: []string{"复习"}}).normalize()
	if err != nil || n.Notebook != "高数/极限" || len(n.Tags) != 1 {
		t.Fatal(n, err)
	}
}
