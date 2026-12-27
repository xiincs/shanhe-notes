package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDownloads(t *testing.T) {
	t.Setenv("NOTES_URL", "")
	t.Setenv("NOTES_DEV_PASSWORD", "test-password")
	a, err := newAuth("", "127.0.0.1:4191")
	if err != nil {
		t.Fatal(err)
	}
	dist := t.TempDir()
	if err := os.WriteFile(filepath.Join(dist, "index.html"), []byte("<html>notes</html>"), 0644); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	installer := []byte("setup-bytes")
	apk := []byte("apk-bytes")
	if err := os.WriteFile(filepath.Join(dir, "ShanheNotes-Setup-x64.exe"), installer, 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "ShanheNotes-Android.apk"), apk, 0644); err != nil {
		t.Fatal(err)
	}
	s := &server{store: newMemStore(nil), auth: a, dist: dist, downloads: dir}
	s.routes()
	h := s.handler()

	rec := doRequest(t, h, http.MethodGet, "/api/v1/downloads", "", nil)
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("downloads list = %d, headers %v", rec.Code, rec.Header())
	}
	var out struct {
		Items []downloadItem `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Items) != len(downloadSpecs) {
		t.Fatalf("downloads list body = %s (%v)", rec.Body.String(), err)
	}
	byID := make(map[string]downloadItem, len(out.Items))
	for _, item := range out.Items {
		byID[item.ID] = item
	}
	sum := sha256.Sum256(installer)
	setup := byID["windows-setup"]
	if !setup.Available || setup.Size != int64(len(installer)) ||
		setup.SHA256 != hex.EncodeToString(sum[:]) || setup.URL != "/downloads/ShanheNotes-Setup-x64.exe" ||
		setup.BuiltAt == "" {
		t.Fatalf("windows setup = %+v", setup)
	}
	if portable := byID["windows-portable"]; portable.Available || portable.Size != 0 || portable.SHA256 != "" {
		t.Fatalf("missing portable = %+v", portable)
	}
	if android := byID["android"]; !android.Available || android.Size != int64(len(apk)) {
		t.Fatalf("android = %+v", android)
	}

	rec = doRequest(t, h, http.MethodGet, "/downloads/ShanheNotes-Android.apk", "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != string(apk) {
		t.Fatalf("download apk = %d %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "application/vnd.android.package-archive" {
		t.Fatalf("apk content type = %q", got)
	}
	if got := rec.Header().Get("Content-Disposition"); got != `attachment; filename="ShanheNotes-Android.apk"` {
		t.Fatalf("apk disposition = %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); !strings.Contains(got, "public") {
		t.Fatalf("apk cache control = %q", got)
	}
	rec = doRequest(t, h, http.MethodGet, "/downloads/ShanheNotes-Setup-x64.exe", "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != string(installer) {
		t.Fatalf("download setup = %d %q", rec.Code, rec.Body.String())
	}

	for _, path := range []string{
		"/downloads/ShanheNotes-Windows-x64.zip",
		"/downloads/other.exe",
		"/downloads/..%2Fsecret.txt",
	} {
		if rec := doRequest(t, h, http.MethodGet, path, "", nil); rec.Code != http.StatusNotFound {
			t.Fatalf("download %s = %d", path, rec.Code)
		}
	}

	// Without a downloads directory the catalog still answers, with every item unavailable.
	s.downloads = ""
	for _, item := range s.downloadItems() {
		if item.Available {
			t.Fatalf("no-dir item available: %+v", item)
		}
	}

	for _, path := range []string{"/download", "/download/"} {
		rec = doRequest(t, h, http.MethodGet, path, "", nil)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "notes") {
			t.Fatalf("download page %s = %d", path, rec.Code)
		}
	}
}
