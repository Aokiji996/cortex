// Package core is the hub itself: the store, the projects it finds in the workspace, their
// worktrees as git lists them, the one holder of each, the review of every changed file of every
// worktree, master's comments and approvals, the holders' questions, the inbox, and what master
// sent kept for each worktree's holder until its read. It knows nothing of OpenSpec's rules or of
// how agents work.
package core

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

var nameRule = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

// Config is what the hub is started with.
type Config struct {
	Var       string // the store's folder
	Workspace string // the workspace whose 01-projects and 03-present folders hold the projects
	Vault     string // the vault's folder, read for the page; "" for none
	Notify    *Notifier
	Log       func(format string, a ...any)
	// MissingGrace is how long a file must stay gone before the hub acts on it (its deletion waits
	// for master, or its item leaves review); 0 is the default of ten seconds.
	MissingGrace time.Duration
	// PickupAfter is how long what master sent may stay unread by the holder of its worktree before
	// it stands as not picked up; 0 is the default of five minutes.
	PickupAfter time.Duration
	// Wake wakes a holder that named a terminal, after master sent something for its worktree; nil
	// wakes no one. It is called outside the hub's lock and is given at most ten seconds.
	Wake func(ctx context.Context, w Wake) error
	// Latexmk is the program that builds LaTeX documents; "" builds none. BuildSettle is how long
	// a document's sources must stand unchanged before it is built (0: two seconds), BuildLimit
	// how long one build may take (0: five minutes).
	Latexmk     string
	BuildSettle time.Duration
	// Synctex is the program that reads a build's SyncTeX data (synctex), by which a comment on a
	// region of a document's PDF is found in its sources; "" for none: then by its words alone.
	Synctex    string
	BuildLimit time.Duration
}

// The default of Config.PickupAfter.
const pickupAfter = 5 * time.Minute

// Engine is the running hub.
type Engine struct {
	cfg Config
	db  *sql.DB
	mu  sync.Mutex

	// Known while the hub runs only.
	missing   map[string]time.Time // item key -> when its file was first seen gone
	seen      map[string]mark      // item key -> where its file stood at the last look
	subs      map[chan Event]struct{}
	stop      chan struct{}
	ticked    chan struct{}  // closed when the tick has stopped
	vaultDone chan struct{}  // closed when the vault's watch has stopped
	pickupEnd chan struct{}  // closed when the pickup's tick has stopped
	waking    sync.WaitGroup // the wakes under way

	// The vault's folders the page asked for, and the lock of their walks (vault.go, tick.go).
	vaultMu      sync.Mutex
	vaultWatched map[string]*vaultWatch
	vaultWalkMu  sync.Mutex
	closed       bool
	started      time.Time

	// The watch of every changed file (watch.go). watchMu holds one pass at a time and guards
	// wmarks; treesMu guards trees; bases and deleted are guarded by mu.
	watchMu sync.Mutex
	wmarks  map[string]wmark             // a watched file's full path -> where it stood and what it held
	treesMu sync.Mutex                   // guards trees
	trees   map[string]map[string]string // repository and commit -> the blob of each file
	bases   map[string]string            // project and worktree -> the merge base of the last look
	deleted map[string]bool              // item key -> made a deletion by the watch, and told as one
	looked  map[string]bool              // project -> the watch has looked at it in this run

	// The projects and worktrees as the last look found them (projects.go, worktrees.go), guarded
	// by mu; said is guarded by saidMu.
	there    map[string]bool       // project -> its folder is there and fits
	wts      map[string][]worktree // project -> its worktrees, by name
	wtsAt    map[string]time.Time  // project -> when its worktrees were last listed
	wtMissed map[string]time.Time  // project and a name git did not list -> when it was last looked for
	goneGen  map[string]int64      // project and worktree -> the gen of the last holder of a worktree that went while the hub ran
	wtTold   map[string]string     // project -> its worktrees' entries as the stream was last told of them
	saidMu   sync.Mutex
	said     map[string]bool // what was said once in the log

	// The builds of the LaTeX documents (build.go); nil when nothing is built.
	builder *builder
}

// Open opens the store in cfg.Var and starts the hub's tick.
func Open(cfg Config) (*Engine, error) {
	if cfg.Log == nil {
		cfg.Log = func(string, ...any) {}
	}
	if cfg.MissingGrace <= 0 {
		cfg.MissingGrace = missingGrace
	}
	if cfg.PickupAfter <= 0 {
		cfg.PickupAfter = pickupAfter
	}
	if err := os.MkdirAll(cfg.Var, 0o755); err != nil {
		return nil, err
	}
	db, err := openStore(filepath.Join(cfg.Var, "hub.db"))
	if err != nil {
		return nil, err
	}
	e := &Engine{cfg: cfg, db: db, missing: map[string]time.Time{}, seen: map[string]mark{},
		subs: map[chan Event]struct{}{}, stop: make(chan struct{}), ticked: make(chan struct{}), started: time.Now(),
		vaultDone: make(chan struct{}), pickupEnd: make(chan struct{}), vaultWatched: map[string]*vaultWatch{},
		wmarks: map[string]wmark{}, trees: map[string]map[string]string{}, bases: map[string]string{}, deleted: map[string]bool{}, looked: map[string]bool{},
		there: map[string]bool{}, wts: map[string][]worktree{}, wtsAt: map[string]time.Time{}, wtMissed: map[string]time.Time{}, goneGen: map[string]int64{}, wtTold: map[string]string{}, said: map[string]bool{}}
	// What master sent and was not read is kept across a restart: only the settled notices go.
	if _, err := db.Exec(`DELETE FROM notices WHERE kind = 'not_picked_up' AND settled != ''`); err != nil {
		db.Close()
		return nil, err
	}
	// The projects are found, never made: the workspace's folder is read now and at every tick.
	e.mu.Lock()
	e.scanLocked()
	e.notePickupLocked()
	e.mu.Unlock()
	if n := cfg.Notify; n != nil {
		n.inbox, n.away, n.follow, n.say, n.changed = e.inboxKeys, e.isAway, e.followAway, e.say, e.notifyChanged
		// What was told is kept in the store: after a start, only what stands and was never told
		// waits to be told.
		current := e.inboxKeys()
		e.mu.Lock()
		on := e.awayLocked().Away
		e.mu.Unlock()
		n.load(db, on, current)
		for key, project := range current {
			n.Added(key, project)
		}
	}
	// The first look only notes where the files stand: it is what later looks compare with.
	e.mu.Lock()
	e.lookLocked(false)
	e.mu.Unlock()
	go e.tick()
	go e.vaultTick()
	go e.pickupTick()
	if e.builder = newBuilder(cfg); e.builder != nil {
		go e.buildTick()
	}
	return e, nil
}

// Stop ends the tick; the store stays open. Notify sends nothing more.
func (e *Engine) Stop() {
	e.mu.Lock()
	select {
	case <-e.stop:
	default:
		close(e.stop)
	}
	e.mu.Unlock()
	if e.cfg.Notify != nil {
		e.cfg.Notify.halt()
	}
	// A build under way is stopped: it puts nothing.
	if e.builder != nil {
		e.builder.cancel()
	}
}

// Close stops the hub and closes the store, once nothing uses it any more.
func (e *Engine) Close() error {
	e.Stop()
	<-e.ticked
	<-e.vaultDone
	<-e.pickupEnd
	e.waking.Wait()
	if e.builder != nil {
		<-e.builder.end
		e.builder.running.Wait()
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return nil
	}
	e.closed = true
	return e.db.Close()
}

// Workspace is the workspace whose 01-projects and 03-present folders the hub reads.
func (e *Engine) Workspace() string { return e.cfg.Workspace }

// NotifyState says whether Notify can tell master: "ready", "not ready: <NAME> not set", "not
// ready: <why>" for a channel that reads no settings folder, or "off" for a hub that runs
// without Notify. It says nothing of the away switch.
func (e *Engine) NotifyState() string {
	if e.cfg.Notify == nil || e.cfg.Notify.Channel == nil {
		return "off"
	}
	return e.cfg.Notify.State()
}

// tickEvery is how often the hub looks at the files in review.
var tickEvery = 3 * time.Second

// tick looks, every few seconds, at the workspace's projects, their worktrees and their files.
func (e *Engine) tick() {
	defer close(e.ticked)
	t := time.NewTicker(tickEvery)
	defer t.Stop()
	for {
		select {
		case <-e.stop:
			return
		case <-t.C:
			e.tickOnce(e.stop)
		}
	}
}

// tickOnce is one look: projects that came or went, items whose file has been gone for a while,
// files in review that changed on disk, and every changed file of every worktree.
func (e *Engine) tickOnce(stop <-chan struct{}) {
	e.mu.Lock()
	e.scanLocked()
	e.sweepLocked("", true)
	e.lookLocked(true)
	e.mu.Unlock()
	e.watchOnce(stop)
}

// emit sends an event to every stream reader; a reader that does not keep up is dropped.
func (e *Engine) emit(name string, data any) {
	for c := range e.subs {
		select {
		case c <- Event{name, data}:
		default:
			delete(e.subs, c)
			close(c)
		}
	}
}

// Subscribe answers a channel of events and the function that ends it.
func (e *Engine) Subscribe() (<-chan Event, func()) {
	c := make(chan Event, 256)
	e.mu.Lock()
	e.subs[c] = struct{}{}
	e.mu.Unlock()
	return c, func() {
		e.mu.Lock()
		if _, ok := e.subs[c]; ok {
			delete(e.subs, c)
			close(c)
		}
		e.mu.Unlock()
	}
}

// within says whether path lies inside dir (not dir itself).
func within(path, dir string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// ---- inbox ----

// Inbox is every item in needs_review, every question not answered and every done notice not yet
// known, of the projects that are there, by the priority of the project, higher first, then
// oldest first.
func (e *Engine) Inbox() ([]InboxEntry, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.sweepLocked("", true)
	return e.inboxLocked()
}

func (e *Engine) inboxLocked() ([]InboxEntry, error) {
	priority := map[string]int64{}
	ps, err := e.projectsLocked()
	if err != nil {
		return nil, err
	}
	for _, p := range ps {
		if p.There {
			priority[p.ID] = p.Priority
		}
	}
	items, err := e.itemsLocked(true, `WHERE state = 'needs_review'`)
	if err != nil {
		return nil, err
	}
	qs, err := e.questionsLocked(`WHERE answer = ''`)
	if err != nil {
		return nil, err
	}
	ns, err := e.noticesLocked(`WHERE kind = 'done' AND known = '' AND settled = ''`)
	if err != nil {
		return nil, err
	}
	out := []InboxEntry{}
	for i := range items {
		if _, ok := priority[items[i].Project]; ok {
			out = append(out, InboxEntry{Type: "item", At: items[i].At, Item: &items[i]})
		}
	}
	for i := range qs {
		if _, ok := priority[qs[i].Project]; ok {
			out = append(out, InboxEntry{Type: "question", At: qs[i].At, Question: &qs[i]})
		}
	}
	for i := range ns {
		if _, ok := priority[ns[i].Project]; ok {
			out = append(out, InboxEntry{Type: "notice", At: ns[i].At, Notice: &ns[i]})
		}
	}
	of := func(en InboxEntry) int64 {
		switch {
		case en.Item != nil:
			return priority[en.Item.Project]
		case en.Question != nil:
			return priority[en.Question.Project]
		case en.Notice != nil:
			return priority[en.Notice.Project]
		}
		return 0
	}
	sort.SliceStable(out, func(i, j int) bool {
		if pi, pj := of(out[i]), of(out[j]); pi != pj {
			return pi > pj
		}
		return out[i].At < out[j].At
	})
	return out, nil
}

// inboxKeys answers the keys of what stands to be told now, per project, for Notify; nothing once
// the hub closed.
func (e *Engine) inboxKeys() map[string]string {
	e.mu.Lock()
	defer e.mu.Unlock()
	keys := map[string]string{}
	if e.closed {
		return keys
	}
	// Every changed file waits, and only what an agent marked is told.
	rows, err := e.db.Query(`SELECT project, item FROM reviews WHERE state = 'needs_review' AND marked != ''`)
	if err == nil {
		for rows.Next() {
			var p, it string
			rows.Scan(&p, &it)
			keys[itemKey(p, it)] = p
		}
		rows.Close()
	}
	rows, err = e.db.Query(`SELECT project, id FROM questions WHERE answer = ''`)
	if err == nil {
		for rows.Next() {
			var p string
			var id int64
			rows.Scan(&p, &id)
			keys[questionKey(id)] = p
		}
		rows.Close()
	}
	// What master sent that was not read (once it stands) is told too; things done is not.
	rows, err = e.db.Query(`SELECT id, project FROM notices WHERE settled = '' AND kind = 'not_picked_up' AND text != ''`)
	if err == nil {
		for rows.Next() {
			var id int64
			var p string
			rows.Scan(&id, &p)
			keys[pickupKey(id)] = p
		}
		rows.Close()
	}
	// Nothing of a project that is gone is told.
	for key, p := range keys {
		if !e.there[p] {
			delete(keys, key)
		}
	}
	return keys
}
