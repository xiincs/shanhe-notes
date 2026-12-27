package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:4191", "listen address")
	dist := flag.String("dist", "../dist", "Vite build directory")
	downloads := flag.String("downloads", "../dist-native", "native installer directory served at /downloads/")
	seed := flag.String("seed", "content", "seed content directory for an empty database")
	baseURL := flag.String("base-url", "", "public site URL for RSS")
	localData := flag.Bool("local-data", false, "persist local notes in the user config directory")
	hash := flag.Bool("hash-password", false, "read owner password from stdin and print its hash")
	flag.Parse()
	if *hash {
		printPasswordHash()
		return
	}
	origin := strings.TrimRight(os.Getenv("NOTES_URL"), "/")
	a, err := newAuth(origin, *addr)
	if err != nil {
		log.Fatal(err)
	}
	if !a.local && os.Getenv("NOTES_MYSQL_DSN") == "" {
		log.Fatal("NOTES_MYSQL_DSN is required for persistent production storage")
	}
	st, err := openStore(os.Getenv("NOTES_MYSQL_DSN"), os.DirFS(*seed))
	if err != nil {
		log.Fatal(err)
	}
	if *baseURL == "" {
		*baseURL = origin
	}
	if *localData {
		mem, ok := st.(*memStore)
		if !a.local || !ok {
			log.Fatal("-local-data requires local mode without MySQL")
		}
		dir, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		if err = mem.enableLocal(filepath.Join(dir, "ShanheNotes")); err != nil {
			log.Fatal(err)
		}
	}
	s := &server{store: st, auth: a, dist: *dist, baseURL: *baseURL, downloads: *downloads}
	s.routes()
	all, err := st.all()
	if err != nil {
		log.Fatal(err)
	}
	mode := "memory, editable"
	if _, ok := st.(*mysqlStore); ok {
		mode = "mysql"
	}
	if *localData {
		mode = "local files"
	}
	if a.local {
		mode += ", local owner"
	}
	log.Printf("Notes http://%s (%d notes, storage: %s)", *addr, len(all), mode)
	srv := http.Server{Addr: *addr, Handler: s.handler(), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
