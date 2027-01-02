package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// Local mode is single-process. Keep private files outside the public web root.
type localSnapshot struct {
	Notes  map[int64]note
	Shares map[int64]noteShare `json:",omitempty"`
}

func (s *memStore) enableLocal(dir string) error {
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0700); err != nil {
		return err
	}
	s.dir = dir
	b, err := os.ReadFile(filepath.Join(dir, "notes.json"))
	if errors.Is(err, os.ErrNotExist) {
		return s.persist()
	}
	if err != nil {
		return err
	}
	var data localSnapshot
	if err = json.Unmarshal(b, &data); err != nil {
		return err
	}
	if data.Notes == nil {
		return errors.New("invalid local notebook")
	}
	for id, n := range data.Notes {
		if id <= 0 || id != n.ID {
			return errors.New("invalid local note id")
		}
	}
	s.notes = data.Notes
	if data.Shares != nil {
		s.shares = data.Shares
	}
	return nil
}

// Called under the write lock, or at startup before serving requests.
func (s *memStore) persist() error {
	if s.dir == "" {
		return nil
	}
	tmp, err := os.CreateTemp(s.dir, "notes-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = json.NewEncoder(tmp).Encode(localSnapshot{Notes: s.notes, Shares: s.shares})
	if err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), filepath.Join(s.dir, "notes.json"))
}
