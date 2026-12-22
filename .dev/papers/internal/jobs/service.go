// Package jobs is the Console of the library: the jobs master starts (a search, the mail check,
// the venue watch, a sync, an import of candidates), the preview each one shows before it writes
// and master's decision on it, the candidates the finders file, and the lines that tell the
// project's coordinator of a job through the hub.
package jobs

import (
	"context"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/engine"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
	"cortexpapers/internal/runlog"
)

//go:embed schema.sql
var schema string

// Library is what the jobs read of the papers index: Zotero's last whole read with its state,
// and the anchors of the upkeep folder.
type Library interface {
	Library() (*index.Read, index.State)
	Anchors() []index.Anchor
}

type Config struct {
	VarDir    string        // where papers.db is kept
	Engine    engine.Client // the hub: the projects, and where the lines for the coordinator go
	Library   Library
	Emit      func(name string, data any) // job.changed, candidate.changed
	Log       *runlog.Log
	Now       func() time.Time
	Every     time.Duration // how often ended work is settled; 0: 30 s
	TellEvery time.Duration // how soon a line the hub did not take is sent again; 0: 10 s
}

type Service struct {
	cfg    Config
	db     *sql.DB
	teller *engine.Teller
	emitMu sync.Mutex // events leave in the order their changes were committed
}

const timeLayout = "2006-01-02T15:04:05.000Z"

// DefaultEvery is how often the work of ended jobs is settled.
const DefaultEvery = 30 * time.Second

// Open opens <VarDir>/papers.db, brings a store of the earlier service up to this one, rebuilds
// the candidates' matching forms from what they show, and settles the candidate work of jobs
// that ended without it.
func Open(cfg Config) (*Service, error) {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Every <= 0 {
		cfg.Every = DefaultEvery
	}
	if cfg.Library == nil {
		return nil, errors.New("the jobs need the papers index")
	}
	if err := os.MkdirAll(cfg.VarDir, 0o700); err != nil {
		return nil, err
	}
	path := filepath.Join(cfg.VarDir, "papers.db")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(on)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := openStore(db, cfg.Log); err != nil {
		db.Close()
		return nil, errors.New(path + ": " + err.Error())
	}
	s := &Service{cfg: cfg, db: db}
	s.teller = &engine.Teller{Client: cfg.Engine, Box: outbox{db}, Every: cfg.TellEvery, Log: cfg.Log, Told: s.told}
	if err := candidates.RebuildForms(db); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.settle(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Service) Close() error { return s.db.Close() }

// Run tells the coordinator what waits and settles ended work, until ctx ends.
func (s *Service) Run(ctx context.Context) {
	done := make(chan struct{})
	go func() { s.teller.Run(ctx); close(done) }()
	t := time.NewTicker(s.cfg.Every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			<-done
			return
		case <-t.C:
			s.Tick(ctx)
		}
	}
}

// Tick settles the candidate work of ended jobs.
func (s *Service) Tick(ctx context.Context) {
	if err := s.settle(); err != nil {
		s.cfg.Log.Line("jobs", "problem", err)
	}
}

// Flush sends at once what waits for the coordinator (the tests' way to wait for the teller).
func (s *Service) Flush(ctx context.Context) (int, error) { return s.teller.Flush(ctx) }

func (s *Service) now() time.Time { return s.cfg.Now().UTC() }
func (s *Service) ts() string     { return s.now().Format(timeLayout) }

func (s *Service) emit(name string, data any) {
	if s.cfg.Emit != nil {
		s.cfg.Emit(name, data)
	}
}

func (s *Service) library() candidates.Library {
	read, state := s.cfg.Library.Library()
	return candidates.NewLibrary(read, state.State == "ok")
}

// hubProject holds a project route to a project the hub knows and whose folder is there.
func (s *Service) hubProject(ctx context.Context, project string) error {
	if _, err := s.cfg.Engine.Project(ctx, project); err != nil {
		return engineFailure(err, project)
	}
	return nil
}

// engineFailure words what the hub answered when the service needed it.
func engineFailure(err error, project string) error {
	var refused *engine.Refused
	if errors.As(err, &refused) && refused.Status == http.StatusNotFound {
		return fail.NotFound("no project %s", project)
	}
	var fe *fail.Error
	if errors.As(err, &fe) {
		return fe
	}
	return fail.Unavailable("the hub is needed for this and did not answer as it should: %v", err)
}

// LibraryChanged tells every project that holds candidates to read them again: which are in
// the library may have changed.
func (s *Service) LibraryChanged() {
	projects, err := candidates.Projects(s.db)
	if err != nil {
		s.cfg.Log.Line("jobs", "problem", err)
		return
	}
	for _, project := range projects {
		s.emitCandidates(project, nil)
	}
}

// settle files the open runs and frees the import holds of jobs that ended without it (a store
// written by a service stopped in between), then tells the stream.
func (s *Service) settle() error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	jobs, err := queryJobs(tx, `state IN ('done','failed','stopped') AND id IN (
		SELECT job FROM candidate_batches WHERE filed_at=''
		UNION SELECT import_job FROM candidates WHERE import_job IS NOT NULL)`)
	if err != nil {
		return err
	}
	projects := map[string][]int64{}
	for _, j := range jobs {
		changed, err := candidates.FinishWork(tx, j.ID, j.State == "done", s.ts())
		if err != nil {
			return err
		}
		projects[j.Project] = append(projects[j.Project], changed...)
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	for project, changed := range projects {
		s.candidatesChanged(project, changed...)
	}
	return nil
}

func toJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func sha(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// jobKey names a job in the outbox; jobOfKey reads it back (0 for a key that names none).
func jobKey(id int64) string { return "job:" + strconv.FormatInt(id, 10) }

func jobOfKey(key string) int64 {
	rest, ok := strings.CutPrefix(key, "job:")
	if !ok {
		return 0
	}
	id, _ := strconv.ParseInt(rest, 10, 64)
	return id
}

// told is called when the hub took a line: the job says when its coordinator was last told,
// once no other line of it waits.
func (s *Service) told(p engine.Pending) {
	id := jobOfKey(p.Key)
	if id == 0 {
		return
	}
	res, err := s.db.Exec(`UPDATE jobs SET told = ?1 WHERE id = ?2 AND NOT EXISTS (SELECT 1 FROM outbox WHERE key = ?3)`, s.ts(), id, p.Key)
	if err != nil {
		s.cfg.Log.Line("jobs", "problem", err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.changed(id)
	}
}

// outbox keeps the lines the hub has not taken in papers.db, so that a restart loses none.
type outbox struct{ db *sql.DB }

func (o outbox) Add(project, key, line string) (engine.Pending, error) {
	tx, err := o.db.Begin()
	if err != nil {
		return engine.Pending{}, err
	}
	defer tx.Rollback()
	p, err := addLine(tx, project, key, line, time.Now().UTC().Format(timeLayout))
	if err != nil {
		return p, err
	}
	return p, tx.Commit()
}

func addLine(tx *sql.Tx, project, key, line, at string) (engine.Pending, error) {
	p := engine.Pending{Project: project, Key: key, Line: line}
	err := tx.QueryRow(`INSERT INTO outbox (project, key, title, renew, at) VALUES (?,?,?,1,?) RETURNING id`, project, key, line, at).Scan(&p.ID)
	return p, err
}

func (o outbox) List() ([]engine.Pending, error) {
	rows, err := o.db.Query(`SELECT id, project, key, title FROM outbox ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []engine.Pending
	for rows.Next() {
		var p engine.Pending
		if err := rows.Scan(&p.ID, &p.Project, &p.Key, &p.Line); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (o outbox) Remove(id int64) error {
	_, err := o.db.Exec(`DELETE FROM outbox WHERE id = ?`, id)
	return err
}
