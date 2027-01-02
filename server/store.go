package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/go-sql-driver/mysql"
)

//go:embed schema.sql
var mysqlSchema string

var errStale = errors.New("note changed")

// DATETIME has second precision. Keep revisions distinct for rapid saves.
func nextRevision(previous string) string {
	now := nowUTC()
	if now > previous {
		return now
	}
	t, _ := time.Parse(timeLayout, previous)
	return t.Add(time.Second).Format(timeLayout)
}

type store interface {
	shareStore
	all() ([]note, error)
	get(id int64) (note, error)
	create(n note) (note, error)
	update(id int64, n note, version string) (note, error)
	move(moves []noteMove) ([]note, error)
	delete(id int64, version string) error
	saveMedia(data []byte, ext string) (string, error)
	readMedia(name string) ([]byte, string, bool, error)
}

func token(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// Keep the numeric wire format (including old bookmarks) and stay within
// Number.MAX_SAFE_INTEGER on the web, in WebViews and in IndexedDB.
func randomNoteID() int64 {
	var b [8]byte
	rand.Read(b[:])
	return (1 << 52) | int64(binary.BigEndian.Uint64(b[:])&((1<<52)-1))
}

func cloneNote(n note) note {
	n.Tags = append([]string{}, n.Tags...)
	return n
}

type memMedia struct {
	data []byte
	mime string
}

// memStore backs local preview and tests when no MySQL DSN is configured.
type memStore struct {
	dir    string
	mu     sync.RWMutex
	notes  map[int64]note
	shares map[int64]noteShare
	media  map[string]memMedia
}

func newMemStore(seed []note) *memStore {
	s := &memStore{notes: make(map[int64]note, len(seed)), media: make(map[string]memMedia), shares: make(map[int64]noteShare)}
	for _, n := range seed {
		if n.ID == 0 {
			n.ID = s.unusedID()
		}
		s.notes[n.ID] = cloneNote(n)
	}
	return s
}

func (s *memStore) unusedID() int64 {
	for {
		id := randomNoteID()
		if _, used := s.notes[id]; !used {
			return id
		}
	}
}

func (s *memStore) titleTaken(title string, excludeID int64) bool {
	for id, n := range s.notes {
		if id != excludeID && strings.EqualFold(n.Title, title) {
			return true
		}
	}
	return false
}

func (s *memStore) all() ([]note, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	list := make([]note, 0, len(s.notes))
	for _, n := range s.notes {
		n.Shared = s.shares[n.ID].active()
		list = append(list, cloneNote(n))
	}
	sortNotes(list, "")
	return list, nil
}

func (s *memStore) get(id int64) (note, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	n, ok := s.notes[id]
	if !ok {
		return note{}, errNotFound
	}
	n.Shared = s.shares[id].active()
	return cloneNote(n), nil
}

func (s *memStore) create(n note) (note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.titleTaken(n.Title, 0) {
		return note{}, errConflict
	}
	n = cloneNote(n)
	n.ID = s.unusedID()
	now := nowUTC()
	n.CreatedAt, n.UpdatedAt = now, now
	s.notes[n.ID] = n
	if err := s.persist(); err != nil {
		delete(s.notes, n.ID)
		return note{}, err
	}
	return cloneNote(n), nil
}

func (s *memStore) update(id int64, n note, version string) (note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	existing, ok := s.notes[id]
	if !ok {
		return note{}, errNotFound
	}
	if existing.UpdatedAt != version {
		return note{}, errStale
	}
	if s.titleTaken(n.Title, id) {
		return note{}, errConflict
	}
	n = cloneNote(n)
	n.ID = id
	n.CreatedAt = existing.CreatedAt
	n.UpdatedAt = nextRevision(existing.UpdatedAt)
	s.notes[id] = n
	if err := s.persist(); err != nil {
		s.notes[id] = existing
		return note{}, err
	}
	n.Shared = s.shares[id].active()
	return cloneNote(n), nil
}

// Both stores hold write locks on the affected notes until the batch is saved.
func prepareMoves(moves []noteMove, current map[int64]note) ([]note, error) {
	updated := make([]note, len(moves))
	for i, m := range moves {
		n, ok := current[m.ID]
		if !ok {
			return nil, errNotFound
		}
		if n.UpdatedAt != m.UpdatedAt {
			return nil, errStale
		}
		n.Notebook = m.Notebook
		n.UpdatedAt = nextRevision(n.UpdatedAt)
		updated[i] = n
	}
	return updated, nil
}

func (s *memStore) move(moves []noteMove) ([]note, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	updated, err := prepareMoves(moves, s.notes)
	if err != nil {
		return nil, err
	}
	previous := make([]note, len(updated))
	for i, n := range updated {
		previous[i] = s.notes[n.ID]
		s.notes[n.ID] = n
		updated[i] = cloneNote(n)
		updated[i].Shared = s.shares[n.ID].active()
	}
	if err := s.persist(); err != nil {
		for _, n := range previous {
			s.notes[n.ID] = n
		}
		return nil, err
	}
	return updated, nil
}

func (s *memStore) delete(id int64, version string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.notes[id]; !ok {
		return errNotFound
	}
	if s.notes[id].UpdatedAt != version {
		return errStale
	}
	old := s.notes[id]
	share, hadShare := s.shares[id]
	delete(s.notes, id)
	delete(s.shares, id)
	if err := s.persist(); err != nil {
		s.notes[id] = old
		if hadShare {
			s.shares[id] = share
		}
		return err
	}
	return nil
}

func (s *memStore) saveMedia(data []byte, ext string) (string, error) {
	mime := mediaMime[ext]
	if mime == "" {
		return "", errors.New("unsupported media type")
	}
	name := token(15) + "." + ext
	if s.dir != "" {
		return name, os.WriteFile(filepath.Join(s.dir, "assets", name), data, 0600)
	}
	s.mu.Lock()
	s.media[name] = memMedia{data: append([]byte(nil), data...), mime: mime}
	s.mu.Unlock()
	return name, nil
}

func (s *memStore) readMedia(name string) ([]byte, string, bool, error) {
	if !mediaName.MatchString(name) {
		return nil, "", false, nil
	}
	if s.dir != "" {
		b, err := os.ReadFile(filepath.Join(s.dir, "assets", name))
		if errors.Is(err, os.ErrNotExist) {
			b, err = os.ReadFile(filepath.Join(s.dir, "media", name))
		}
		if errors.Is(err, os.ErrNotExist) {
			return nil, "", false, nil
		}
		return b, mediaMime[filepath.Ext(name)[1:]], err == nil, err
	}
	s.mu.RLock()
	item, ok := s.media[name]
	s.mu.RUnlock()
	if !ok {
		return nil, "", false, nil
	}
	return item.data, item.mime, true, nil
}

var mediaMime = map[string]string{"jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp", "svg": "image/svg+xml"}

type mysqlStore struct {
	db *sql.DB
}

func openStore(dsn string, seed fs.FS) (store, error) {
	seedNotes, err := loadSeed(seed)
	if err != nil {
		return nil, err
	}
	if dsn == "" {
		return newMemStore(seedNotes), nil
	}
	return openMySQLStore(dsn, seedNotes)
}

func openMySQLStore(dsn string, seed []note) (*mysqlStore, error) {
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(2)
	db.SetConnMaxLifetime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err = db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("notes database unavailable: %w", err)
	}
	for _, statement := range strings.Split(mysqlSchema, ";") {
		if strings.TrimSpace(statement) == "" {
			continue
		}
		if _, err = db.ExecContext(ctx, statement); err != nil && !isDuplicateColumn(err) {
			_ = db.Close()
			return nil, fmt.Errorf("notes database migration: %w", err)
		}
	}
	// Existing IDs never change. Remove the legacy database generator once.
	var extra string
	err = db.QueryRowContext(ctx, `SELECT EXTRA FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notes' AND COLUMN_NAME = 'id'`).Scan(&extra)
	if err == nil && strings.Contains(extra, "auto_increment") {
		_, err = db.ExecContext(ctx, "ALTER TABLE notes MODIFY id BIGINT UNSIGNED NOT NULL")
	}
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("notes ID migration: %w", err)
	}
	s := &mysqlStore{db: db}
	if err = s.seed(ctx, seed); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// seed copies the bundled notes into an empty database exactly once.
func (s *mysqlStore) seed(ctx context.Context, seed []note) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var marker string
	err = tx.QueryRowContext(ctx, `SELECT v FROM notes_meta WHERE k = 'seeded'`).Scan(&marker)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	for _, n := range seed {
		if _, err = insertNote(ctx, tx, n); err != nil {
			return err
		}
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO notes_meta (k, v) VALUES ('seeded', '1')`); err != nil {
		return err
	}
	return tx.Commit()
}

func mysqlTime(value string) string {
	if t, err := time.Parse(timeLayout, value); err == nil {
		return t.Format("2006-01-02 15:04:05")
	}
	return time.Now().UTC().Format("2006-01-02 15:04:05")
}

const noteSummaryColumns = `id, notebook, title, summary, tags_json, visibility, pinned, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ'), DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%sZ'),
    (share_token IS NOT NULL AND (share_expires = 0 OR share_expires > UNIX_TIMESTAMP()))`
const noteColumns = noteSummaryColumns + `, body`

func scanNote(row interface{ Scan(...any) error }) (note, error) {
	var n note
	var tags string
	var pinned int
	if err := row.Scan(&n.ID, &n.Notebook, &n.Title, &n.Summary, &tags, &n.Visibility, &pinned, &n.CreatedAt, &n.UpdatedAt, &n.Shared, &n.Body); err != nil {
		return n, err
	}
	if tags != "" {
		if err := json.Unmarshal([]byte(tags), &n.Tags); err != nil {
			return n, fmt.Errorf("invalid tags for note #%d: %w", n.ID, err)
		}
	}
	if n.Tags == nil {
		n.Tags = []string{}
	}
	n.Pinned = pinned != 0
	return n, nil
}

func (s *mysqlStore) all() ([]note, error) {
	rows, err := s.db.Query(`SELECT ` + noteColumns + ` FROM notes`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := make([]note, 0)
	for rows.Next() {
		n, err := scanNote(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, n)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sortNotes(list, "")
	return list, nil
}

func (s *mysqlStore) get(id int64) (note, error) {
	n, err := scanNote(s.db.QueryRow(`SELECT `+noteColumns+` FROM notes WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return note{}, errNotFound
	}
	return n, err
}

func isDuplicate(err error) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1062
}

// isDuplicateColumn ignores "Duplicate column name" so schema.sql can carry
// idempotent ALTER TABLE upgrades for deployments created before a column existed.
func isDuplicateColumn(err error) bool {
	var mysqlErr *mysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1060
}

func (s *mysqlStore) create(n note) (note, error) {
	now := nowUTC()
	n.CreatedAt, n.UpdatedAt = now, now
	return insertNote(context.Background(), s.db, n)
}

func insertNote(ctx context.Context, db interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, n note) (note, error) {
	if n.Tags == nil {
		n.Tags = []string{}
	}
	tags, _ := json.Marshal(n.Tags)
	for range 5 {
		n.ID = randomNoteID()
		_, err := db.ExecContext(ctx,
			`INSERT INTO notes (id, notebook, title, summary, body, tags_json, visibility, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			n.ID, n.Notebook, n.Title, n.Summary, n.Body, string(tags), n.Visibility, n.Pinned, mysqlTime(n.CreatedAt), mysqlTime(n.UpdatedAt))
		if err == nil {
			return n, nil
		}
		if !isDuplicate(err) {
			return note{}, err
		}
		// Only retry a primary-key collision. The duplicate title itself can
		// contain the word PRIMARY, so match the key at the end of the error.
		if !strings.HasSuffix(err.Error(), "'PRIMARY'") && !strings.HasSuffix(err.Error(), ".PRIMARY'") {
			return note{}, errConflict
		}
	}
	return note{}, errors.New("could not allocate a note ID")
}

func (s *mysqlStore) update(id int64, n note, version string) (note, error) {
	existing, err := s.get(id)
	if err != nil {
		return note{}, err
	}
	if existing.UpdatedAt != version {
		return note{}, errStale
	}
	n.ID = id
	n.CreatedAt = existing.CreatedAt
	n.UpdatedAt = nextRevision(existing.UpdatedAt)
	n.Shared = existing.Shared
	if n.Tags == nil {
		n.Tags = []string{}
	}
	tags, _ := json.Marshal(n.Tags)
	res, err := s.db.Exec(
		`UPDATE notes SET notebook = ?, title = ?, summary = ?, body = ?, tags_json = ?, visibility = ?, pinned = ?, updated_at = ? WHERE id = ? AND updated_at = ?`,
		n.Notebook, n.Title, n.Summary, n.Body, string(tags), n.Visibility, n.Pinned, mysqlTime(n.UpdatedAt), id, mysqlTime(version))
	if isDuplicate(err) {
		return note{}, errConflict
	}
	if err != nil {
		return note{}, err
	}
	count, err := res.RowsAffected()
	if err != nil {
		return note{}, err
	}
	if count != 1 {
		return note{}, errStale
	}
	return n, nil
}

func (s *mysqlStore) move(moves []noteMove) ([]note, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// Lock in primary-key order, without loading any of the note bodies.
	ids := make([]any, len(moves))
	for i, m := range moves {
		ids[i] = m.ID
	}
	params := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	rows, err := tx.Query(`SELECT `+noteSummaryColumns+`, '' AS body FROM notes WHERE id IN (`+params+`) ORDER BY id FOR UPDATE`, ids...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	current := make(map[int64]note, len(moves))
	for rows.Next() {
		n, err := scanNote(rows)
		if err != nil {
			return nil, err
		}
		current[n.ID] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	updated, err := prepareMoves(moves, current)
	if err != nil {
		return nil, err
	}
	stmt, err := tx.Prepare(`UPDATE notes SET notebook = ?, updated_at = ? WHERE id = ?`)
	if err != nil {
		return nil, err
	}
	defer stmt.Close()
	for _, n := range updated {
		if _, err := stmt.Exec(n.Notebook, mysqlTime(n.UpdatedAt), n.ID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *mysqlStore) delete(id int64, version string) error {
	existing, err := s.get(id)
	if err != nil {
		return err
	}
	if existing.UpdatedAt != version {
		return errStale
	}
	res, err := s.db.Exec("DELETE FROM notes WHERE id = ? AND updated_at = ?", id, mysqlTime(version))
	if err != nil {
		return err
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return errNotFound
	}
	return nil
}

func (s *mysqlStore) saveMedia(data []byte, ext string) (string, error) {
	mime := mediaMime[ext]
	if mime == "" {
		return "", errors.New("unsupported media type")
	}
	name := token(15) + "." + ext
	if _, err := s.db.Exec(`INSERT INTO notes_media (name, mime, size, data, created_at) VALUES (?, ?, ?, ?, ?)`,
		name, mime, len(data), data, mysqlTime(nowUTC())); err != nil {
		return "", err
	}
	return name, nil
}

func (s *mysqlStore) readMedia(name string) ([]byte, string, bool, error) {
	if !mediaName.MatchString(name) {
		return nil, "", false, nil
	}
	var mime string
	var data []byte
	err := s.db.QueryRow(`SELECT mime, data FROM notes_media WHERE name = ?`, name).Scan(&mime, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", false, nil
	}
	if err != nil {
		return nil, "", false, err
	}
	return data, mime, true, nil
}
