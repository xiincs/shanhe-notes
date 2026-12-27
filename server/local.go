package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// Local mode is single-process. Keep private files outside the public web root.
type localSnapshot struct {
	NextID int64
	Notes  map[int64]note
}

func (s *memStore) enableLocal(dir string) error {
	if err := os.MkdirAll(filepath.Join(dir, "media"), 0700); err != nil {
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
	if data.Notes == nil || data.NextID < 1 {
		return errors.New("invalid local notebook")
	}
	for id, n := range data.Notes {
		if id <= 0 || id >= data.NextID || id != n.ID {
			return errors.New("invalid local note id")
		}
	}
	s.notes = data.Notes
	s.nextID = data.NextID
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
	err = json.NewEncoder(tmp).Encode(localSnapshot{s.nextID, s.notes})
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
