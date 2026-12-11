package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

// The event log keeps this many of the newest events: enough to replay a day, small
// enough never to need cleaning by hand.
const eventsKept = 20000

const schema = `
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY, type TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS views (
  collection TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (collection, key));
CREATE TABLE IF NOT EXISTS watches (
  kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, seen_at INTEGER NOT NULL,
  PRIMARY KEY (kind, key));
`

// Store is the desk's SQLite database: the event log, the durable part of the read model
// (what a client sees the moment it connects) and what clients asked to watch.
type Store struct {
	db *sql.DB
}

func OpenStore(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	dsn := "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	// One connection: every write is serialised by the bus anyway, and SQLite has one writer.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("create schema in %s: %w", path, err)
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) LastSeq() (int64, error) {
	var seq sql.NullInt64
	err := s.db.QueryRow("SELECT MAX(seq) FROM events").Scan(&seq)
	return seq.Int64, err
}

// Record keeps the event and the durable patches it caused in one transaction, so the
// log and the views never disagree.
func (s *Store) Record(event Event, patches []Patch) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO events (seq, type, at, data) VALUES (?, ?, ?, ?)",
		event.Seq, event.Type, event.At, string(event.Data)); err != nil {
		return err
	}
	for _, p := range patches {
		if !durable[p.Collection] {
			continue
		}
		if p.Value == nil {
			_, err = tx.Exec("DELETE FROM views WHERE collection = ? AND key = ?", p.Collection, p.Key)
		} else {
			_, err = tx.Exec(`INSERT INTO views (collection, key, value, updated_at) VALUES (?, ?, ?, ?)
				ON CONFLICT (collection, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
				p.Collection, p.Key, string(p.Value), event.At)
		}
		if err != nil {
			return err
		}
	}
	if event.Seq%1000 == 0 {
		if _, err := tx.Exec("DELETE FROM events WHERE seq <= ?", event.Seq-eventsKept); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) Views() ([]Patch, error) {
	rows, err := s.db.Query("SELECT collection, key, value FROM views")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Patch
	for rows.Next() {
		var p Patch
		var value string
		if err := rows.Scan(&p.Collection, &p.Key, &value); err != nil {
			return nil, err
		}
		if durable[p.Collection] && json.Valid([]byte(value)) {
			p.Value = json.RawMessage(value)
			out = append(out, p)
		}
	}
	return out, rows.Err()
}

func (s *Store) SaveWatch(kind, key, value string, seenAt int64) error {
	_, err := s.db.Exec(`INSERT INTO watches (kind, key, value, seen_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (kind, key) DO UPDATE SET value = excluded.value, seen_at = excluded.seen_at`,
		kind, key, value, seenAt)
	return err
}

func (s *Store) DropWatchesBefore(seenAt int64) error {
	_, err := s.db.Exec("DELETE FROM watches WHERE seen_at < ?", seenAt)
	return err
}

type watchRow struct {
	Kind, Key, Value string
	SeenAt           int64
}

func (s *Store) Watches() ([]watchRow, error) {
	rows, err := s.db.Query("SELECT kind, key, value, seen_at FROM watches")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []watchRow
	for rows.Next() {
		var w watchRow
		if err := rows.Scan(&w.Kind, &w.Key, &w.Value, &w.SeenAt); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}
