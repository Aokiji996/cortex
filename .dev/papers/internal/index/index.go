// Package index is the papers index: Zotero's library as its local API answers it, joined with
// the papers' reads (the reads folder: the library project's openspec/papers as its main checkout
// has it) and with the papers' notes, the venue watch record and the anchors of the upkeep folder,
// the vault's 02-papers. It reads Zotero and the two folders only. It writes its own saved read,
// <var>/papers.json, and what master says of a paper by a press on the page: one line of the
// paper's note in the vault, or <var>/marks.json while the paper has no note.
package index

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"cortexpapers/internal/runlog"
	"cortexpapers/internal/zotero"
)

// Config names what the index reads.
type Config struct {
	API     string        // Zotero's local API; empty reads no Zotero (state "off")
	Exclude []string      // collection paths left out with their subtrees; nil: zotero.DefaultExclude
	Every   time.Duration // how often the folders are read and Zotero's version looked at
	VarDir  string        // where papers.json is kept
	Folder  string        // the reads folder, a full path; empty reads no reads
	Upkeep  string        // the upkeep folder (the notes, library/venue-watch.json, anchors/), a full path; empty reads none
	HTTP    *http.Client  // how Zotero is reached; nil: directly, never through a proxy
	Log     *runlog.Log
	Emit    func(name string, data any) // papers.changed
	// LibraryChanged is called after a look that changed the library, outside the index's
	// lock, so that what is kept beside the library (the candidates) can be looked at again.
	LibraryChanged func()
	Now            func() time.Time
}

// State is GET /v1/papers: the last look at Zotero, the reads of the folder, and what is wrong.
type State struct {
	Folder      string   `json:"folder"`
	Upkeep      string   `json:"upkeep"`
	Reads       int      `json:"reads"`
	Unkeyed     []string `json:"unkeyed"`
	State       string   `json:"state"`
	Version     int64    `json:"version"`
	ReadAt      string   `json:"read_at"`
	CheckedAt   string   `json:"checked_at"`
	Items       int      `json:"items"`
	Collections int      `json:"collections"`
	Excluded    []string `json:"excluded"`
	Problem     string   `json:"problem"`
}

type Index struct {
	cfg    Config
	client zotero.Client
	ctx    context.Context
	cancel context.CancelFunc
	loop   sync.WaitGroup // the timer
	looks  sync.WaitGroup // the looks at Zotero

	mu       sync.Mutex // guards what follows
	read     *Read
	state    State
	failure  string
	look     *look
	lastLook time.Time
	docs     folderIndex
	marks    map[string]Mark // never changed once published: a new mark is a new map
	// carryProblem is why a kept mark could not be written into the note made since.
	carryProblem string

	pollMu sync.Mutex // one read of the folders at a time
	polled bool

	markMu       sync.Mutex // one press or carried mark at a time; taken before pollMu and mu
	marksProblem string     // why the kept marks could not be read; set once, before anything is served
}

const timeLayout = "2006-01-02T15:04:05.000Z"

// DefaultEvery is how often the folder is read and Zotero's version is looked at.
const DefaultEvery = 60 * time.Second

// newIndex makes an index that has read nothing and looks at nothing yet.
func newIndex(cfg Config) *Index {
	if cfg.Every <= 0 {
		cfg.Every = DefaultEvery
	}
	if cfg.Exclude == nil {
		cfg.Exclude = strings.Split(zotero.DefaultExclude, ",")
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Index{cfg: cfg, client: zotero.Client{Base: cfg.API, HTTP: cfg.HTTP}, ctx: ctx, cancel: cancel}
}

// Open reads the saved read and the folders, starts the first look at Zotero, and looks again
// every cfg.Every until Close.
func Open(cfg Config) (*Index, error) {
	if cfg.API != "" && !zotero.LocalAPI(cfg.API) {
		return nil, errors.New("the Zotero API is read on this machine only (http://127.0.0.1:<port>/…): " + cfg.API)
	}
	if cfg.Folder != "" && !filepath.IsAbs(cfg.Folder) {
		return nil, errors.New("the reads folder is named by its full path: " + cfg.Folder)
	}
	if cfg.Upkeep != "" && !filepath.IsAbs(cfg.Upkeep) {
		return nil, errors.New("the upkeep folder is named by its full path: " + cfg.Upkeep)
	}
	x := newIndex(cfg)
	x.openMarks()
	x.pollFolders()
	x.openPapers()
	x.loop.Add(1)
	go x.run()
	return x, nil
}

func (x *Index) run() {
	defer x.loop.Done()
	period := min(x.cfg.Every, time.Second)
	t := time.NewTicker(period)
	defer t.Stop()
	lastPoll := time.Now()
	for {
		select {
		case <-x.ctx.Done():
			return
		case <-t.C:
			if time.Since(lastPoll) >= x.cfg.Every {
				x.pollFolders()
				x.carryMarks()
				lastPoll = time.Now()
			}
			x.tick()
		}
	}
}

// Close stops the timer and waits for a look under way: what it read is given up.
func (x *Index) Close() error {
	x.cancel()
	x.loop.Wait()
	x.looks.Wait()
	return nil
}

func (x *Index) ts() string { return x.cfg.Now().UTC().Format(timeLayout) }

func (x *Index) emit(name string, data any) {
	if x.cfg.Emit != nil {
		x.cfg.Emit(name, data)
	}
}

// State answers GET /v1/papers.
func (x *Index) State() State {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.stateLocked()
}

func (x *Index) stateLocked() State {
	s := x.docs.state(x.state)
	s.Excluded = slices.Clone(s.Excluded)
	s.Folder, s.Upkeep = x.cfg.Folder, x.cfg.Upkeep
	for _, p := range []string{x.marksProblem, x.carryProblem} {
		if p != "" {
			s.Problem = strings.TrimPrefix(s.Problem+"; "+p, "; ")
		}
	}
	return s
}
