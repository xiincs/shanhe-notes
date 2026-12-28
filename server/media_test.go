package main

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func uploadAsset(t *testing.T, h http.Handler, owner *http.Cookie, name string, data []byte) string {
	t.Helper()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	part, err := w.CreateFormFile("file", name)
	if err != nil {
		t.Fatal(err)
	}
	part.Write(data)
	w.Close()
	rec := doRequest(t, h, "POST", "/api/v1/admin/media", body.String(), map[string]string{
		"Origin": testOrigin, "Content-Type": w.FormDataContentType(),
	}, owner)
	var out struct{ URL string }
	if rec.Code != 201 || json.Unmarshal(rec.Body.Bytes(), &out) != nil || out.URL == "" {
		t.Fatalf("upload: %d %s", rec.Code, rec.Body.String())
	}
	return out.URL
}

const sampleSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3200 50"><text x="0" y="20">清晰</text></svg>`

func TestSVGOriginal(t *testing.T) {
	h := newTestServer(t)
	owner := localLogin(t, h)
	data := []byte("\xef\xbb\xbf<?xml version=\"1.0\"?>\r\n<!-- 保留原文 -->\r\n" + sampleSVG)
	url := uploadAsset(t, h, owner, "chart.SVG", data)
	if !strings.HasSuffix(url, ".svg") {
		t.Fatal(url)
	}
	rec := doRequest(t, h, "GET", url, "", nil, owner)
	if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), data) || rec.Header().Get("Content-Type") != "image/svg+xml" ||
		!strings.Contains(rec.Header().Get("Content-Security-Policy"), "sandbox") || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("SVG: %d %v", rec.Code, rec.Header())
	}
	if rec := doRequest(t, h, "GET", url, "", nil); rec.Code != 404 {
		t.Fatal("private SVG accessible")
	}
	for _, bad := range []string{
		"<html></html>", sampleSVG + sampleSVG, strings.TrimSuffix(sampleSVG, "</svg>"),
		strings.Replace(sampleSVG, "<text", "<script/><text", 1),
		strings.Replace(sampleSVG, "<text", "<text onload='alert(1)'", 1),
		strings.Replace(sampleSVG, "<text", "<a href='javascript:bad()'/><text", 1),
		"<?xml-stylesheet href='example'?>" + sampleSVG,
		"<!DOCTYPE svg [<!ENTITY x 'x'>]>" + sampleSVG,
	} {
		if _, err := imageExtension([]byte(bad)); err == nil {
			t.Fatalf("unexpectedly accepted %q", bad)
		}
	}
}

func TestLegacyLocalIDs(t *testing.T) {
	dir := t.TempDir()
	legacy := `{"NextID":8,"Notes":{"7":{"id":7,"title":"旧笔记","body":"保留"}}}`
	if err := os.WriteFile(filepath.Join(dir, "notes.json"), []byte(legacy), 0600); err != nil {
		t.Fatal(err)
	}
	s := newMemStore(nil)
	if err := s.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	fresh, err := s.create(note{Title: "新笔记"})
	if err != nil || fresh.ID < 1<<52 || fresh.ID >= 1<<53 {
		t.Fatal(err, fresh)
	}
	restart := newMemStore(nil)
	if err = restart.enableLocal(dir); err != nil {
		t.Fatal(err)
	}
	if n, err := restart.get(7); err != nil || n.Body != "保留" {
		t.Fatal(n, err)
	}
	if n, err := restart.get(fresh.ID); err != nil || n.Title != "新笔记" {
		t.Fatal(n, err)
	}
}
