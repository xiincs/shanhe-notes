package main

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// The downloadable clients are fixed artifacts. Only these names are ever
// served, so the download directory can stay a flat folder of build outputs.
type downloadSpec struct {
	ID          string
	Platform    string
	Kind        string
	File        string
	ContentType string
}

var downloadSpecs = []downloadSpec{
	{"windows-setup", "windows", "installer", "ShanheNotes-Setup-x64.exe", "application/vnd.microsoft.portable-executable"},
	{"windows-portable", "windows", "portable", "ShanheNotes-Windows-x64.zip", "application/zip"},
	{"android", "android", "apk", "ShanheNotes-Android.apk", "application/vnd.android.package-archive"},
}

type downloadItem struct {
	ID        string `json:"id"`
	Platform  string `json:"platform"`
	Kind      string `json:"kind"`
	File      string `json:"file"`
	URL       string `json:"url"`
	Available bool   `json:"available"`
	Size      int64  `json:"size,omitempty"`
	SHA256    string `json:"sha256,omitempty"`
	BuiltAt   string `json:"builtAt,omitempty"`
}

type digestEntry struct {
	size    int64
	modTime time.Time
	sum     string
}

var digestCache = struct {
	sync.Mutex
	entries map[string]digestEntry
}{entries: make(map[string]digestEntry)}

func fileSHA256(path string, info os.FileInfo) (string, error) {
	digestCache.Lock()
	entry, ok := digestCache.entries[path]
	digestCache.Unlock()
	if ok && entry.size == info.Size() && entry.modTime.Equal(info.ModTime()) {
		return entry.sum, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	digestCache.Lock()
	digestCache.entries[path] = digestEntry{size: info.Size(), modTime: info.ModTime(), sum: sum}
	digestCache.Unlock()
	return sum, nil
}

func (s *server) downloadItems() []downloadItem {
	items := make([]downloadItem, 0, len(downloadSpecs))
	for _, spec := range downloadSpecs {
		item := downloadItem{
			ID:       spec.ID,
			Platform: spec.Platform,
			Kind:     spec.Kind,
			File:     spec.File,
			URL:      "/downloads/" + spec.File,
		}
		if s.downloads != "" {
			path := filepath.Join(s.downloads, spec.File)
			if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
				item.Available = true
				item.Size = info.Size()
				item.BuiltAt = info.ModTime().UTC().Format(time.RFC3339)
				if sum, err := fileSHA256(path, info); err == nil {
					item.SHA256 = sum
				}
			}
		}
		items = append(items, item)
	}
	return items
}

func (s *server) downloadList(w http.ResponseWriter, r *http.Request) {
	jsonResponse(w, http.StatusOK, map[string]any{"items": s.downloadItems()})
}

func (s *server) downloadFile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	var spec *downloadSpec
	for i := range downloadSpecs {
		if downloadSpecs[i].File == name {
			spec = &downloadSpecs[i]
			break
		}
	}
	if spec == nil || s.downloads == "" {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(filepath.Join(s.downloads, spec.File))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", spec.ContentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+spec.File+`"`)
	w.Header().Set("Cache-Control", "public, max-age=300")
	http.ServeContent(w, r, spec.File, info.ModTime(), f)
}
