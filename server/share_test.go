package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestShareLifecycle(t *testing.T) {
	h := newTestServer(t)
	owner := localLogin(t, h)
	asset := uploadAsset(t, h, owner, "diagram.svg", []byte(sampleSVG))
	other := uploadAsset(t, h, owner, "private.svg", []byte(sampleSVG))
	origin := map[string]string{"Origin": testOrigin}
	input := notePayload{Title: "限定分享", Notebook: "不分享的目录", Body: "仅凭链接阅读\n\n![图](" + asset + ")", Visibility: visibilityPrivate}
	body, _ := json.Marshal(input)
	saved := doRequest(t, h, "POST", "/api/v1/admin/notes", string(body), origin, owner)
	var n note
	if saved.Code != 201 || json.Unmarshal(saved.Body.Bytes(), &n) != nil {
		t.Fatal(saved.Body.String())
	}
	suffix := "/notes/" + strconv.FormatInt(n.ID, 10)
	admin := "/api/v1/admin" + suffix + "/share"
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		if rec := doRequest(t, h, method, admin, "{}", origin); rec.Code != 401 {
			t.Fatalf("visitor %s: %d", method, rec.Code)
		}
	}
	for _, bad := range []string{`{"password":"   "}`, `{"days":-1}`, `{"days":500}`} {
		if rec := doRequest(t, h, "PUT", admin, bad, origin, owner); rec.Code != 400 {
			t.Fatalf("bad share: %d", rec.Code)
		}
	}
	type response struct {
		Active, PasswordRequired bool
		URL, ExpiresAt           string
	}
	status := func(method, body string) response {
		t.Helper()
		rec := doRequest(t, h, method, admin, body, origin, owner)
		var out response
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &out) != nil ||
			strings.Contains(rec.Body.String(), "secret") || strings.Contains(rec.Body.String(), "pbkdf2") {
			t.Fatalf("share response: %s", rec.Body.String())
		}
		return out
	}
	if status("GET", "").Active {
		t.Fatal("already shared")
	}
	share := status("PUT", `{"password":"secret","days":7}`)
	key := strings.TrimPrefix(share.URL, testOrigin+"/share/")
	if !share.Active || !share.PasswordRequired || !shareKey.MatchString(key) || share.ExpiresAt == "" || share != status("GET", "") {
		t.Fatalf("share: %+v", share)
	}
	read := "/api/v1/shares/" + key
	assertRead := func(method, path, body string, code int, cookies ...*http.Cookie) string {
		t.Helper()
		rec := doRequest(t, h, method, path, body, origin, cookies...)
		if rec.Code != code || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
			t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body.String())
		}
		if code != 200 && strings.Contains(rec.Body.String(), n.Title) {
			t.Fatal("note metadata disclosed")
		}
		return rec.Body.String()
	}
	assertRead("GET", read, "", 401)
	assertRead("GET", read+"?password=secret", "", 401)
	assertRead("POST", read, `{"password":"wrong"}`, 401)
	assertRead("GET", read+asset, "", 401)
	assertRead("GET", asset, "", 404)
	assertRead("GET", "/api/v1"+suffix+"?raw=1", "", 404)
	rec := doRequest(t, h, "POST", read, `{"password":"secret"}`, origin)
	if rec.Code != 200 || strings.Contains(rec.Body.String(), input.Notebook) || len(rec.Result().Cookies()) != 1 {
		t.Fatal(rec.Code, rec.Body.String())
	}
	c := rec.Result().Cookies()[0]
	if !c.HttpOnly || c.Path != read {
		t.Fatal("invalid scope")
	}
	if got := assertRead("GET", read+asset, "", 200, c); got != sampleSVG {
		t.Fatal("shared image changed")
	}
	assertRead("GET", read+other, "", 404, c)
	assertRead("GET", other, "", 404, c)
	assertRead("GET", "/api/v1"+suffix, "", 404, c)
	for _, path := range []string{"/api/v1/notes", "/feed.xml"} {
		if strings.Contains(doRequest(t, h, "GET", path, "", nil, c).Body.String(), n.Title) {
			t.Fatal("leaked into " + path)
		}
	}
	raw := assertRead("GET", "/api/v1"+suffix+"?raw=1", "", 200, owner)
	if strings.Contains(raw, key) || strings.Contains(raw, "pbkdf2") || !strings.Contains(raw, `"shared":true`) {
		t.Fatal(raw)
	}
	input.Visibility = visibilityPublic
	body, _ = json.Marshal(input)
	updated := doRequest(t, h, "PUT", "/api/v1/admin"+suffix, string(body), map[string]string{
		"Origin": testOrigin, "If-Match": n.UpdatedAt,
	}, owner)
	if updated.Code != 200 || !strings.Contains(updated.Body.String(), `"shared":true`) {
		t.Fatal(updated.Code, updated.Body.String())
	}
	for _, path := range []string{"/api/v1/notes", "/api/v1" + suffix} {
		text := assertRead("GET", path, "", 200)
		if strings.Contains(text, "shared") || strings.Contains(text, key) {
			t.Fatal("public response leaked share state")
		}
	}
	rotated := status("PUT", "{}")
	if rotated.PasswordRequired || rotated.ExpiresAt != "" || rotated.URL == share.URL {
		t.Fatal(rotated)
	}
	fresh := "/api/v1/shares/" + strings.TrimPrefix(rotated.URL, testOrigin+"/share/")
	assertRead("GET", read, "", 404, c)
	assertRead("GET", read+asset, "", 404, c)
	assertRead("GET", fresh, "", 200)
	if rec := doRequest(t, h, "DELETE", admin, "", origin, owner); rec.Code != 204 || status("GET", "").Active {
		t.Fatal("failed to revoke")
	}
	assertRead("GET", fresh, "", 404)
	assertRead("GET", fresh+asset, "", 404)
}

func TestShareLocalRestartAndExpiry(t *testing.T) {
	dir := t.TempDir()
	db := newMemStore([]note{{ID: 8, Title: "local"}})
	if err := db.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	key := token(24)
	if err := db.setShare(8, noteShare{Token: key}); err != nil {
		t.Fatal(err)
	}
	again := newMemStore(nil)
	if err := again.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	if id, a, err := again.findShare(key); err != nil || !a.active() || id != 8 {
		t.Fatal(id, a, err)
	}
	if err := again.setShare(8, noteShare{Token: key, Expires: time.Now().Unix() - 1}); err != nil {
		t.Fatal(err)
	}
	if n, _ := again.get(8); n.Shared {
		t.Fatal("expired link still marked shared")
	}
	s := server{store: again, auth: &auth{}}
	s.routes()
	if rec := doRequest(t, s.handler(), "GET", "/api/v1/shares/"+key, "", nil); rec.Code != 404 {
		t.Fatal(rec.Code)
	}
	if err := again.delete(8, ""); err != nil {
		t.Fatal(err)
	}
	if _, _, err := again.findShare(key); err != errNotFound {
		t.Fatal("orphan share")
	}
}
