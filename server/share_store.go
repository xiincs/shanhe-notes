package main

import (
	"database/sql"
	"errors"
	"time"
)

// Share credentials are deliberately separate from note. Neither the note
// endpoints nor device snapshots should ever serialize a token or hash.
type noteShare struct {
	Token        string
	PasswordHash string
	Expires      int64
}

func (a noteShare) active() bool {
	return a.Token != "" && (a.Expires == 0 || time.Now().Unix() < a.Expires)
}

type shareStore interface {
	getShare(id int64) (noteShare, error)
	findShare(key string) (int64, noteShare, error)
	setShare(id int64, a noteShare) error
}

func (s *memStore) getShare(id int64) (noteShare, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.notes[id]; !ok {
		return noteShare{}, errNotFound
	}
	return s.shares[id], nil
}

func (s *memStore) findShare(key string) (int64, noteShare, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for id, a := range s.shares {
		if a.Token == key {
			return id, a, nil
		}
	}
	return 0, noteShare{}, errNotFound
}

func (s *memStore) setShare(id int64, a noteShare) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.notes[id]; !ok {
		return errNotFound
	}
	old := s.shares[id]
	set := func(v noteShare) {
		if v.Token == "" {
			delete(s.shares, id)
		} else {
			s.shares[id] = v
		}
	}
	set(a)
	if err := s.persist(); err != nil {
		set(old)
		return err
	}
	return nil
}

func (s *mysqlStore) getShare(id int64) (noteShare, error) {
	var a noteShare
	err := s.db.QueryRow(`SELECT COALESCE(share_token, ''), share_password, share_expires FROM notes WHERE id = ?`, id).
		Scan(&a.Token, &a.PasswordHash, &a.Expires)
	if errors.Is(err, sql.ErrNoRows) {
		return noteShare{}, errNotFound
	}
	return a, err
}

func (s *mysqlStore) findShare(key string) (int64, noteShare, error) {
	a := noteShare{Token: key}
	var id int64
	err := s.db.QueryRow(`SELECT id, share_password, share_expires FROM notes WHERE share_token = ?`, key).
		Scan(&id, &a.PasswordHash, &a.Expires)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, noteShare{}, errNotFound
	}
	return id, a, err
}

func (s *mysqlStore) setShare(id int64, a noteShare) error {
	result, err := s.db.Exec(`UPDATE notes SET share_token = NULLIF(?, ''), share_password = ?, share_expires = ? WHERE id = ?`,
		a.Token, a.PasswordHash, a.Expires, id)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err == nil && changed == 0 {
		// Removing an already-revoked link is idempotent.
		_, err = s.getShare(id)
	}
	return err
}
