package core

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// schema is the whole store: the tables of the contract and nothing else. projects.repo is the
// project's folder and projects.priority master's order, higher standing higher. holders holds
// the agent that holds each worktree: its type (client), the Orca terminal it runs in (empty when
// it named none), since when, and gen, which counts the worktree's holders from 1. reviews.item is
// <worktree>:<path> for a file and <worktree>:<name> for an outer thing; reviews.worktree,
// questions.worktree and notices.worktree are the worktree the row belongs to. reviews.held is
// set by master's approval until master's Send carries it; reviews.news is set by that Send
// until the worktree's holder has read the approval; comments.read is set when the holder has
// read the comment; reviews.by, questions.by and checks.by are an agent's type (cc, cx or ag);
// reviews.note is master's note on the approval and
// reviews.note_done says the agent made it; reviews.compiled is, for a latex item, the blob of
// the PDF beside it as master approved it. comments.kind is comment, explain or approve;
// comments.source is, for a comment on a region of a LaTeX document's PDF, where the hub found
// that place in the document's sources at the Send (JSON, Source), empty for any other.
// reviews.state is needs_review, commented, approved, evidence, or standing: the PDF of a LaTeX
// document of a worktree, open for master's comments at any time and waiting for no one.
// reviews.marked is the hash of the file when an agent last put it in review, empty when no
// agent did since it changed (for an outer thing, the time); reviews.decided is the hash master
// last decided on (gone for a deletion) and reviews.last how: approved or commented;
// reviews.unchecked says master approved the item while no clean check stood on what master
// approved. checks holds the newest clean check of each item: the hash its checker read (for an
// outer thing, where its marks stood). notices holds what needs master besides items and
// questions: things done, and what master sent that was not read (not_picked_up: text is why,
// once it stands). settings holds master's away switch and since when; told what Notify told,
// so a restart tells nothing twice; messages the messages that failed, may have arrived
// (unsure) or are held by the platform, each with the keys of what it named, its first try
// (since) and its last (at), and a reason cleaned of keys: no message's words and no value of a
// setting. built holds, for each PDF the hub put, the hash of the sources it was built from
// beside the hash of the PDF: a checkout that holds both is not built again. coordinators holds,
// for each project whose coordinator named one, the Orca terminal that coordinator runs in.
const schema = `
CREATE TABLE IF NOT EXISTS projects (
  id         TEXT PRIMARY KEY,
  repo       TEXT NOT NULL,
  priority   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS holders (
  project  TEXT NOT NULL,
  worktree TEXT NOT NULL,
  client   TEXT NOT NULL,
  terminal TEXT NOT NULL DEFAULT '',
  gen      INTEGER NOT NULL,
  since    TEXT NOT NULL,
  PRIMARY KEY (project, worktree)
);
CREATE TABLE IF NOT EXISTS reviews (
  project   TEXT NOT NULL,
  item      TEXT NOT NULL,
  worktree  TEXT NOT NULL,
  kind      TEXT NOT NULL,
  state     TEXT NOT NULL,
  "by"      TEXT NOT NULL,
  base      TEXT NOT NULL DEFAULT '',
  compiled  TEXT NOT NULL DEFAULT '',
  open      TEXT NOT NULL DEFAULT '',
  at        TEXT NOT NULL,
  news      INTEGER NOT NULL DEFAULT 0,
  held      INTEGER NOT NULL DEFAULT 0,
  note      TEXT NOT NULL DEFAULT '',
  note_done INTEGER NOT NULL DEFAULT 0,
  marked    TEXT NOT NULL DEFAULT '',
  decided   TEXT NOT NULL DEFAULT '',
  last      TEXT NOT NULL DEFAULT '',
  unchecked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project, item)
);
CREATE INDEX IF NOT EXISTS reviews_worktree ON reviews (project, worktree);
CREATE TABLE IF NOT EXISTS comments (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  item    TEXT NOT NULL,
  kind    TEXT NOT NULL DEFAULT 'comment',
  anchor  TEXT NOT NULL DEFAULT '',
  text    TEXT NOT NULL,
  at      TEXT NOT NULL,
  read    INTEGER NOT NULL DEFAULT 0,
  source  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS comments_item ON comments (project, item);
CREATE TABLE IF NOT EXISTS questions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project     TEXT NOT NULL,
  worktree    TEXT NOT NULL,
  "by"        TEXT NOT NULL,
  question    TEXT NOT NULL,
  context     TEXT NOT NULL DEFAULT '',
  options     TEXT NOT NULL,
  choose      TEXT NOT NULL DEFAULT 'one',
  least       INTEGER NOT NULL DEFAULT 0,
  most        INTEGER NOT NULL DEFAULT 0,
  answer      TEXT NOT NULL DEFAULT '',
  at          TEXT NOT NULL,
  answered_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS checks (
  project TEXT NOT NULL,
  item    TEXT NOT NULL,
  hash    TEXT NOT NULL,
  "by"    TEXT NOT NULL,
  at      TEXT NOT NULL,
  PRIMARY KEY (project, item)
);
CREATE TABLE IF NOT EXISTS notices (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  project  TEXT NOT NULL,
  worktree TEXT NOT NULL,
  kind     TEXT NOT NULL,
  agent    TEXT NOT NULL DEFAULT '',
  text     TEXT NOT NULL DEFAULT '',
  at       TEXT NOT NULL,
  settled  TEXT NOT NULL DEFAULT '',
  known    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS notices_project ON notices (project, kind);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS told (
  key     TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  keys    TEXT NOT NULL,
  state   TEXT NOT NULL,
  tries   INTEGER NOT NULL DEFAULT 0,
  reason  TEXT NOT NULL DEFAULT '',
  since   TEXT NOT NULL DEFAULT '',
  at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS built (
  project TEXT NOT NULL,
  sources TEXT NOT NULL,
  pdf     TEXT NOT NULL,
  at      TEXT NOT NULL,
  PRIMARY KEY (project, sources, pdf)
);
CREATE TABLE IF NOT EXISTS coordinators (
  project  TEXT PRIMARY KEY,
  terminal TEXT NOT NULL,
  since    TEXT NOT NULL
);
`

// openStore opens (or makes) the SQLite file at path. A store of an earlier hub, whose tables are
// of another shape, is not read and not changed: there is no way up from it.
func openStore(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(on)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	// The tables an earlier hub made stand in the way of this one's: look before making any.
	for _, probe := range []string{`SELECT repo, priority, created_at FROM projects LIMIT 0`, `SELECT worktree, marked, unchecked FROM reviews LIMIT 0`,
		`SELECT read FROM comments LIMIT 0`, `SELECT worktree FROM questions LIMIT 0`, `SELECT worktree FROM notices LIMIT 0`} {
		if _, err := db.Exec(probe); err != nil && !strings.Contains(err.Error(), "no such table") {
			db.Close()
			return nil, fmt.Errorf("the store %s was made by an earlier hub and is not read by this one: move it away, and the hub makes a new one", path)
		}
	}
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("store: %w", err)
	}
	// A store made before a comment kept its place in the source gets the column, empty: the one
	// way up the store takes.
	if _, err := db.Exec(`SELECT source FROM comments LIMIT 0`); err != nil && strings.Contains(err.Error(), "no such column") {
		if _, err := db.Exec(`ALTER TABLE comments ADD COLUMN source TEXT NOT NULL DEFAULT ''`); err != nil {
			db.Close()
			return nil, fmt.Errorf("store: %w", err)
		}
	}
	return db, nil
}

// storeTime is how the store writes a time.
const storeTime = "2006-01-02T15:04:05.000Z"

// now is the time as the store keeps it.
func now() string { return time.Now().UTC().Format(storeTime) }
