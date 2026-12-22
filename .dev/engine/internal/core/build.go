package core

// Builds. The hub builds the PDF of every LaTeX document under openspec/, in every worktree and
// in the main checkout of every project that is there, whenever a file the document is built
// from changes, whoever changed it. A document is a .tex file that holds \documentclass; its
// sources are the files of its folder and below that a paper is built from. latexmk runs in the
// document's folder and writes into a folder of the hub's own, under the store; the PDF is put
// beside the main file, in one move, only when the build stands. A failed build keeps the last
// good PDF. The hub never commits.

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
)

const (
	buildsFolder = "build" // the folder of the store that holds every build's files
	mainBuilds   = "@main" // the main checkout's place in it: no worktree's name starts with @
	// maxDocuments is how many documents of one checkout are built.
	maxDocuments = 32
	// maxSources and maxSourceDepth bound the walk of one document's folder.
	maxSources     = 5000
	maxSourceDepth = 16
	// maxBuildLines is how many lines of a log a build carries.
	maxBuildLines = 20
	// builtKept is how many pairs of sources and PDF the store keeps of one project.
	builtKept = 200
	// buildsAtOnce is how many builds run at a time in all.
	buildsAtOnce = 2
)

// The defaults of Config.BuildSettle and Config.BuildLimit.
const (
	buildSettle = 2 * time.Second
	buildLimit  = 5 * time.Minute
)

// buildEvery is how often the hub looks at the documents.
var buildEvery = time.Second

// sourceEndings are the endings of the files a document is built from.
var sourceEndings = map[string]bool{".tex": true, ".bib": true, ".bst": true, ".cls": true, ".sty": true, ".clo": true, ".def": true,
	".cfg": true, ".bbx": true, ".cbx": true, ".lbx": true, ".tikz": true, ".eps": true, ".ps": true, ".pdf": true, ".png": true,
	".jpg": true, ".jpeg": true, ".svg": true}

// rcNames are the names of a document's own latexmk settings, the first that is there.
var rcNames = []string{"latexmkrc", ".latexmkrc"}

// Build is the build of one LaTeX document as items and the builds request answer it: the
// worktree it lies in ("" for the main checkout), the document and its PDF by their paths from
// the checkout's top, its state (built, waiting, building or failed) and since when; for a failed
// build the log's error lines, for a built one the log's lines that name an undefined reference
// or citation.
type Build struct {
	Worktree  string   `json:"worktree"`
	Document  string   `json:"document"`
	PDF       string   `json:"pdf"`
	State     string   `json:"state"`
	Since     string   `json:"since"`
	Errors    []string `json:"errors,omitempty"`
	Undefined []string `json:"undefined,omitempty"`
}

// buildKey names a document: its project, its worktree ("" for the main checkout) and its path
// from the checkout's top.
type buildKey struct{ project, wt, doc string }

// buildDoc is what the hub knows of a document while it runs.
type buildDoc struct {
	dir       string    // the checkout's folder, links resolved
	sig       string    // the hash of its sources at the last look
	pdf       string    // the hash of the PDF beside it at the last look; "" for none
	moved     time.Time // when its sources last changed
	state     string
	since     string
	errors    []string
	undefined []string
	running   bool
	// failedSig and failedPDF are the sources and the PDF the last failed build stood on: it is
	// built again only when one of them is another.
	failedSig, failedPDF string
	// clean says the build folder holds what a build that stood left: the next build goes on
	// from it. Any other build starts in an empty folder.
	clean bool
	// mapped is the hash of the PDF the SyncTeX data in the build folder maps (read from the
	// folder once, mappedRead); "" for none. side says the build that runs is one apart, which
	// makes that data for the PDF there and puts nothing; sideFor is the PDF the last one was made
	// for, so that a build apart that failed is not run again for the same PDF.
	mapped     string
	mappedRead bool
	side       bool
	sideFor    string
}

// bmark is a file as a look found it: read again only when it moved.
type bmark struct {
	size int64
	mod  time.Time
	ino  uint64
	hash string // the git blob of its bytes
	doc  bool   // a .tex that holds \documentclass
}

// builder is the hub's builds: the documents it knows, and what runs.
type builder struct {
	program string
	synctex string // the program that reads SyncTeX data; "" for none
	settle  time.Duration
	limit   time.Duration

	mu      sync.Mutex
	docs    map[buildKey]*buildDoc
	marks   map[string]bmark           // a file's full path -> where it stood
	known   map[string]map[string]bool // project -> sources and PDF, as the store keeps them
	undef   map[string][]string        // project, sources and PDF -> what the build that put it found undefined
	ignored map[string]ignoredAt       // a checkout's folder -> which of its documents git ignores
	slots   chan struct{}              // one per build that may run
	ctx     context.Context            // ended when the hub stops
	cancel  context.CancelFunc
	running sync.WaitGroup
	end     chan struct{} // closed when the look has stopped
}

// ignoredAt is what git said of a checkout's documents, and when.
type ignoredAt struct {
	asked string
	at    time.Time
	out   map[string]bool
}

// newBuilder answers the hub's builds for a config; nil when nothing is built.
func newBuilder(cfg Config) *builder {
	if cfg.Latexmk == "" {
		return nil
	}
	b := &builder{program: cfg.Latexmk, synctex: cfg.Synctex, settle: cfg.BuildSettle, limit: cfg.BuildLimit, docs: map[buildKey]*buildDoc{},
		marks: map[string]bmark{}, known: map[string]map[string]bool{}, undef: map[string][]string{}, ignored: map[string]ignoredAt{},
		slots: make(chan struct{}, buildsAtOnce), end: make(chan struct{})}
	if b.settle <= 0 {
		b.settle = buildSettle
	}
	if b.limit <= 0 {
		b.limit = buildLimit
	}
	b.ctx, b.cancel = context.WithCancel(context.Background())
	return b
}

// BuildState says whether LaTeX documents are built: "ready" or "off".
func (e *Engine) BuildState() string {
	if e.builder == nil {
		return "off"
	}
	return "ready"
}

// SynctexState says whether a comment on a document's PDF is found in its sources by SyncTeX:
// "ready", or "off" where the hub builds nothing or has no synctex program.
func (e *Engine) SynctexState() string {
	if e.builder == nil || e.builder.synctex == "" {
		return "off"
	}
	return "ready"
}

// buildTick looks at the documents every second until the hub stops.
func (e *Engine) buildTick() {
	defer close(e.builder.end)
	t := time.NewTicker(buildEvery)
	defer t.Stop()
	for {
		select {
		case <-e.stop:
			return
		case <-t.C:
			e.buildLook()
		}
	}
}

// buildCheckout is one checkout a look reads: a worktree, or a project's main checkout.
type buildCheckout struct {
	project, wt, dir string
}

// buildLook is one look at every document: which there are, whether each is built, and which
// build starts now.
func (e *Engine) buildLook() {
	b := e.builder
	if b == nil {
		return
	}
	e.mu.Lock()
	if e.closed {
		e.mu.Unlock()
		return
	}
	var checkouts []buildCheckout
	listed := map[string]map[string]bool{} // project -> the names its build folder may hold
	if all, err := e.projectsLocked(); err == nil {
		for i := range all {
			p := &all[i]
			if !p.There {
				continue
			}
			names := map[string]bool{mainBuilds: true}
			if dir, err := filepath.EvalSymlinks(p.Repo); err == nil {
				checkouts = append(checkouts, buildCheckout{p.ID, "", dir})
			}
			for _, w := range e.worktreesLocked(p) {
				checkouts = append(checkouts, buildCheckout{p.ID, w.Name, w.Dir})
				names[w.Name] = true
			}
			listed[p.ID] = names
		}
	}
	e.mu.Unlock()

	type found struct {
		key      buildKey
		dir      string
		sig, pdf string
		docs     map[string]bool
	}
	var all []found
	looked := map[string]bool{} // project and worktree -> its folder was read
	touched := map[string]bool{}
	for _, c := range checkouts {
		docs, ok := e.documentsOf(c.dir, touched)
		if !ok {
			continue
		}
		looked[c.project+"\x1f"+c.wt] = true
		set := map[string]bool{}
		for _, d := range docs {
			set[d] = true
		}
		if len(docs) > maxDocuments {
			e.sayOnce("%s holds %d LaTeX documents in %s: the first %d by path are built", c.dir, len(docs), docsFolder, maxDocuments)
			docs = docs[:maxDocuments]
		}
		for _, d := range docs {
			sig, pdf := b.standOf(c.dir, d, set, touched)
			all = append(all, found{buildKey{c.project, c.wt, d}, c.dir, sig, pdf, set})
		}
	}

	var changed []buildKey
	type start struct {
		key  buildKey
		dir  string
		sig  string
		docs map[string]bool
		wipe bool
		side string // a build apart, for the SyncTeX data of the PDF of this hash
	}
	var starts []start
	b.mu.Lock()
	for abs := range b.marks {
		if !touched[abs] {
			delete(b.marks, abs)
		}
	}
	seen := map[buildKey]bool{}
	now := time.Now()
	for _, f := range all {
		seen[f.key] = true
		d := b.docs[f.key]
		if d == nil {
			d = &buildDoc{moved: now}
			b.docs[f.key] = d
		}
		if d.sig != f.sig {
			d.sig, d.moved = f.sig, now
		}
		d.dir, d.pdf = f.dir, f.pdf
		if d.running {
			continue
		}
		was := d.state
		switch {
		case f.pdf != "" && e.knownBuildLocked(f.key.project, f.sig, f.pdf):
			d.set("built")
			d.undefined = b.undef[f.key.project+"\x1f"+f.sig+"\x1f"+f.pdf]
			// A PDF built from its sources as they are, for which the build folder holds no SyncTeX
			// data (a new worktree, a merge, a wiped folder): the data is made by a build apart,
			// which puts no PDF over the one there.
			if !d.mappedRead {
				d.mapped, d.mappedRead = readMapped(e.buildFolder(f.key)), true
			}
			if b.synctex != "" && d.mapped != f.pdf && d.sideFor != f.pdf {
				select {
				case b.slots <- struct{}{}:
					d.running, d.side, d.sideFor = true, true, f.pdf
					starts = append(starts, start{f.key, f.dir, f.sig, f.docs, !d.clean, f.pdf})
					d.clean = false
				default:
				}
			}
		case d.state == "failed" && d.failedSig == f.sig && d.failedPDF == f.pdf:
		default:
			d.set("waiting")
			if now.Sub(d.moved) < b.settle {
				break
			}
			select {
			case b.slots <- struct{}{}:
				d.running = true
				d.set("building")
				starts = append(starts, start{f.key, f.dir, f.sig, f.docs, !d.clean, ""})
				d.clean = false
			default:
			}
		}
		if d.state != was {
			changed = append(changed, f.key)
		}
	}
	// A document that is gone, and a checkout that is gone, take their builds with them.
	var gone []buildKey
	for key, d := range b.docs {
		if seen[key] || d.running {
			continue
		}
		names, ok := listed[key.project]
		wt := key.wt
		if wt == "" {
			wt = mainBuilds
		}
		if looked[key.project+"\x1f"+key.wt] || !ok || !names[wt] {
			delete(b.docs, key)
			gone = append(gone, key)
			changed = append(changed, key)
		}
	}
	for _, s := range starts {
		b.running.Add(1)
		if s.side != "" {
			go e.runApart(s.key, s.dir, s.sig, s.side, s.docs, s.wipe)
			continue
		}
		go e.runBuild(s.key, s.dir, s.sig, s.docs, s.wipe)
	}
	b.mu.Unlock()

	for _, key := range gone {
		os.RemoveAll(e.buildFolder(key))
	}
	for project, names := range listed {
		entries, err := os.ReadDir(filepath.Join(e.cfg.Var, buildsFolder, project))
		if err != nil {
			continue
		}
		for _, en := range entries {
			if !names[en.Name()] {
				os.RemoveAll(filepath.Join(e.cfg.Var, buildsFolder, project, en.Name()))
			}
		}
	}
	e.buildsChanged(changed)
}

// set gives a document its state, with since when; what an earlier state carried goes.
func (d *buildDoc) set(state string) {
	if d.state == state {
		return
	}
	d.state, d.since = state, now()
	d.errors, d.undefined = nil, nil
}

// buildsChanged tells the stream of each document whose build changed its state.
func (e *Engine) buildsChanged(keys []buildKey) {
	if len(keys) == 0 {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, k := range keys {
		e.emit("builds.changed", map[string]any{"project": k.project, "worktree": k.wt, "document": k.doc})
	}
}

// buildFolder is the hub's own folder for a document's build.
func (e *Engine) buildFolder(key buildKey) string {
	wt := key.wt
	if wt == "" {
		wt = mainBuilds
	}
	sum := sha256.Sum256([]byte(key.doc))
	return filepath.Join(e.cfg.Var, buildsFolder, key.project, wt, hex.EncodeToString(sum[:8]))
}

// ---- which documents there are, and where each stands ----

// markOf looks at one plain file, reading it again only when it moved; ok is false for a file
// that is not there or is no plain file.
func (b *builder) markOf(abs string, touched map[string]bool) (bmark, bool) {
	st, err := os.Lstat(abs)
	if err != nil || !st.Mode().IsRegular() {
		return bmark{}, false
	}
	ino := sys.Inode(st)
	touched[abs] = true
	b.mu.Lock()
	m, ok := b.marks[abs]
	b.mu.Unlock()
	if ok && m.size == st.Size() && m.mod.Equal(st.ModTime()) && m.ino == ino {
		return m, true
	}
	m = bmark{size: st.Size(), mod: st.ModTime(), ino: ino}
	if st.Size() > MaxFile {
		// Too large to read at every change: where it stands says whether it changed.
		m.hash = fmt.Sprintf("large:%d:%d", st.Size(), st.ModTime().UnixNano())
	} else {
		f, err := os.OpenFile(abs, os.O_RDONLY|sys.NoWait|sys.NoFollow, 0)
		if err != nil {
			return bmark{}, false
		}
		content, err := io.ReadAll(io.LimitReader(f, MaxFile+1))
		f.Close()
		if err != nil {
			return bmark{}, false
		}
		m.hash = gitx.BlobHash(content)
		if strings.EqualFold(filepath.Ext(abs), ".tex") {
			head := content
			if len(head) > maxDocumentRead {
				head = head[:maxDocumentRead]
			}
			_, m.doc = uncommented(head)
		}
	}
	b.mu.Lock()
	b.marks[abs] = m
	b.mu.Unlock()
	return m, true
}

// documentsOf answers the LaTeX documents of a checkout, by path from its top: every .tex under
// openspec/ that holds \documentclass, no link, no evidence, no part of its path starting with a
// dot, and not ignored by git. ok is false when the folder cannot be read.
func (e *Engine) documentsOf(dir string, touched map[string]bool) ([]string, bool) {
	b := e.builder
	top := filepath.Join(dir, docsFolder)
	if st, err := os.Lstat(top); err != nil {
		return nil, gone(err)
	} else if !st.IsDir() {
		return nil, true
	}
	var docs []string
	n := 0
	var walk func(rel string, depth int)
	walk = func(rel string, depth int) {
		entries, err := os.ReadDir(filepath.Join(dir, filepath.FromSlash(rel)))
		if err != nil {
			return
		}
		for _, en := range entries {
			name := en.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			if n++; n > maxTreeWalk {
				return
			}
			at := rel + "/" + name
			switch {
			case en.IsDir():
				// A folder of evidence holds no document: it is not walked.
				if depth < maxTreeDepth && !evidencePath(at+"/x.tex") {
					walk(at, depth+1)
				}
			case en.Type().IsRegular() && strings.EqualFold(path.Ext(name), ".tex") && !evidencePath(at):
				if m, ok := b.markOf(filepath.Join(dir, filepath.FromSlash(at)), touched); ok && m.doc {
					docs = append(docs, at)
				}
			}
		}
	}
	walk(docsFolder, 0)
	sort.Strings(docs)
	if len(docs) == 0 {
		return docs, true
	}
	// What git ignores is asked once for the documents found, and again when they are others or
	// half a minute passed.
	asked := strings.Join(docs, "\x00")
	b.mu.Lock()
	ig, ok := b.ignored[dir]
	b.mu.Unlock()
	if !ok || ig.asked != asked || time.Since(ig.at) > 30*time.Second {
		out, err := gitx.Ignored(dir, docs)
		if err != nil {
			out = map[string]bool{}
		}
		ig = ignoredAt{asked: asked, at: time.Now(), out: out}
		b.mu.Lock()
		b.ignored[dir] = ig
		b.mu.Unlock()
	}
	kept := docs[:0]
	for _, d := range docs {
		if !ig.out[d] {
			kept = append(kept, d)
		}
	}
	return kept, true
}

// standOf answers where a document stands: the hash of its sources and the hash of the PDF
// beside it ("" for none). Its sources are the files of its folder and below with a source's
// ending, and its own latexmk settings; the PDF of a document of its own folder is none, nor is
// a link or what lies under a name starting with a dot. docs are the checkout's documents.
func (b *builder) standOf(dir, doc string, docs map[string]bool, touched map[string]bool) (sig, pdf string) {
	folder := path.Dir(doc)
	var lines []string
	add := func(rel string) {
		if m, ok := b.markOf(filepath.Join(dir, filepath.FromSlash(rel)), touched); ok {
			lines = append(lines, strings.TrimPrefix(rel, folder+"/")+"\x00"+m.hash)
		}
	}
	for _, rc := range rcNames {
		add(folder + "/" + rc)
	}
	n := 0
	var walk func(rel string, depth int)
	walk = func(rel string, depth int) {
		entries, err := os.ReadDir(filepath.Join(dir, filepath.FromSlash(rel)))
		if err != nil {
			return
		}
		for _, en := range entries {
			name := en.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			at := rel + "/" + name
			if en.IsDir() {
				if depth < maxSourceDepth {
					walk(at, depth+1)
				}
				continue
			}
			ext := strings.ToLower(path.Ext(name))
			if !en.Type().IsRegular() || !sourceEndings[ext] {
				continue
			}
			if ext == ".pdf" && rel == folder && docs[strings.TrimSuffix(at, path.Ext(at))+".tex"] {
				// The document's own PDF, or that of a document beside it: built, not a source.
				// The PDF of a document in a folder below (a figure that is a document of its
				// own) is a source: when it is put, this document is built again.
				continue
			}
			if n++; n > maxSources {
				return
			}
			add(at)
		}
	}
	walk(folder, 0)
	sort.Strings(lines)
	h := sha256.New()
	io.WriteString(h, "document "+path.Base(doc)+"\n")
	for _, l := range lines {
		io.WriteString(h, l+"\n")
	}
	if m, ok := b.markOf(filepath.Join(dir, filepath.FromSlash(pdfOf(doc))), touched); ok {
		pdf = m.hash
	}
	return hex.EncodeToString(h.Sum(nil)), pdf
}

// pdfOf answers the PDF of a document: the file of its stem beside it.
func pdfOf(doc string) string { return strings.TrimSuffix(doc, path.Ext(doc)) + ".pdf" }

// ---- what the store keeps ----

// knownBuildLocked says whether the hub put the PDF pdf for the sources sig in this project. It
// is called with the builder's lock held.
func (e *Engine) knownBuildLocked(project, sig, pdf string) bool {
	b := e.builder
	pairs, ok := b.known[project]
	if !ok {
		pairs = map[string]bool{}
		if rows, err := e.db.Query(`SELECT sources, pdf FROM built WHERE project = ?`, project); err == nil {
			for rows.Next() {
				var s, p string
				rows.Scan(&s, &p)
				pairs[s+"\x1f"+p] = true
			}
			rows.Close()
		}
		b.known[project] = pairs
	}
	return pairs[sig+"\x1f"+pdf]
}

// keepBuildLocked keeps a pair of sources and the PDF put for them, the newest of a project. It
// is called with the builder's lock held.
func (e *Engine) keepBuildLocked(project, sig, pdf string) {
	e.knownBuildLocked(project, sig, pdf)
	e.builder.known[project][sig+"\x1f"+pdf] = true
	if _, err := e.db.Exec(`INSERT OR REPLACE INTO built (project, sources, pdf, at) VALUES (?, ?, ?, ?)`, project, sig, pdf, now()); err != nil {
		e.cfg.Log("keep the build of %s: %v", project, err)
		return
	}
	e.db.Exec(`DELETE FROM built WHERE project = ?1 AND rowid NOT IN (SELECT rowid FROM built WHERE project = ?1 ORDER BY at DESC, rowid DESC LIMIT ?2)`, project, builtKept)
}

// ---- one build ----

// tail keeps the last bytes written to it.
type tail struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > 64<<10 {
		t.buf = t.buf[len(t.buf)-(64<<10):]
	}
	return len(p), nil
}

// runBuild builds one document: latexmk in the document's folder, every file it writes in the
// hub's own folder, and the PDF put beside the main file when the build stands.
func (e *Engine) runBuild(key buildKey, dir, sig string, docs map[string]bool, wipe bool) {
	b := e.builder
	defer b.running.Done()
	defer func() { <-b.slots }()
	errs, undefined, pdf, stopped := e.build(key, dir, wipe, true)
	if stopped {
		b.mu.Lock()
		if d := b.docs[key]; d != nil {
			d.running = false
		}
		b.mu.Unlock()
		return
	}
	// The sources as they stand now: a build that a change overtook is put, and built again.
	after, _ := b.standOf(dir, key.doc, docs, map[string]bool{})
	b.mu.Lock()
	d := b.docs[key]
	if d == nil {
		b.mu.Unlock()
		return
	}
	d.running = false
	// The SyncTeX data in the build folder maps the PDF this build put; after a failed build, none.
	d.mapped, d.mappedRead = "", true
	if errs == nil {
		d.mapped = noteMapped(e.buildFolder(key), key.doc, pdf)
	}
	switch {
	case errs != nil:
		d.set("failed")
		d.errors, d.failedSig, d.failedPDF = errs, sig, d.pdf
	case after != sig:
		d.pdf, d.clean = pdf, true
		d.set("waiting")
	default:
		e.keepBuildLocked(key.project, sig, pdf)
		if len(undefined) > 0 {
			b.undef[key.project+"\x1f"+sig+"\x1f"+pdf] = undefined
		}
		d.pdf, d.clean = pdf, true
		d.set("built")
		d.undefined = undefined
	}
	b.mu.Unlock()
	e.buildsChanged([]buildKey{key})
}

// runApart builds a document whose PDF is the build of its sources as they are, only for the
// SyncTeX data of that PDF: the build's own PDF is not put, and the document's state does not
// move. The data stands for the PDF there (of hash pdf) when the sources did not change meanwhile.
func (e *Engine) runApart(key buildKey, dir, sig, pdf string, docs map[string]bool, wipe bool) {
	b := e.builder
	defer b.running.Done()
	defer func() { <-b.slots }()
	errs, _, _, stopped := e.build(key, dir, wipe, false)
	after := ""
	if !stopped && errs == nil {
		after, _ = b.standOf(dir, key.doc, docs, map[string]bool{})
	}
	b.mu.Lock()
	if d := b.docs[key]; d != nil {
		d.running, d.side = false, false
		d.mapped, d.mappedRead = "", true
		if !stopped && errs == nil && after == sig && d.pdf == pdf {
			d.mapped, d.clean = noteMapped(e.buildFolder(key), key.doc, pdf), true
		} else if errs != nil {
			e.cfg.Log("the SyncTeX data of %s in %s could not be made: %s", key.doc, key.project, strings.Join(errs, " / "))
		}
	}
	b.mu.Unlock()
}

// mappedName is the file of a build folder that names the PDF its SyncTeX data maps.
const mappedName = "hub-synctex"

// readMapped answers the hash of the PDF the SyncTeX data of a build folder maps; "" for none.
func readMapped(out string) string {
	raw, err := os.ReadFile(filepath.Join(out, mappedName))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// noteMapped notes in a build folder that its SyncTeX data maps the PDF of hash pdf, where the
// folder holds that data, and answers what the folder maps now.
func noteMapped(out, doc, pdf string) string {
	stem := strings.TrimSuffix(path.Base(doc), path.Ext(doc))
	if _, err := os.Stat(filepath.Join(out, stem+".synctex.gz")); err != nil || pdf == "" {
		os.Remove(filepath.Join(out, mappedName))
		return ""
	}
	if os.WriteFile(filepath.Join(out, mappedName), []byte(pdf+"\n"), 0o644) != nil {
		return ""
	}
	return pdf
}

// mappedLocked answers the build folder of a document of a checkout, the hash of the PDF its
// SyncTeX data maps ("" for none), and whether a build apart makes that data now for the PDF of
// hash pdf. It is called with the hub's lock held.
func (e *Engine) mappedLocked(key buildKey, pdf string) (out, mapped string, making bool) {
	out = e.buildFolder(key)
	b := e.builder
	if b == nil {
		return out, "", false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	d := b.docs[key]
	if d == nil {
		return out, readMapped(out), false
	}
	if !d.mappedRead {
		d.mapped, d.mappedRead = readMapped(out), true
	}
	// A build apart for this PDF that runs, or waits for a free slot, makes the data.
	making = b.synctex != "" && d.mapped != pdf && d.pdf == pdf && (d.side || (d.state == "built" && d.sideFor != pdf))
	return out, d.mapped, making
}

// build runs latexmk for a document and, with put, puts its PDF. It answers the error lines of a
// build that failed (nil for one that stands), what the log names as undefined, the hash of the
// PDF it made, and whether the hub stopped meanwhile.
func (e *Engine) build(key buildKey, dir string, wipe, put bool) (errs, undefined []string, pdf string, stopped bool) {
	b := e.builder
	fail := func(format string, a ...any) ([]string, []string, string, bool) {
		return []string{fmt.Sprintf(format, a...)}, nil, "", false
	}
	docAbs := filepath.Join(dir, filepath.FromSlash(key.doc))
	docDir, name := filepath.Dir(docAbs), filepath.Base(docAbs)
	stem := strings.TrimSuffix(name, filepath.Ext(name))
	// The document's folder lies in its checkout where links lead.
	if real, err := filepath.EvalSymlinks(docDir); err != nil || (real != dir && !within(real, dir)) {
		return fail("the folder of %s is not inside its checkout", key.doc)
	}
	out := e.buildFolder(key)
	if wipe {
		os.RemoveAll(out)
	}
	if err := os.MkdirAll(out, 0o755); err != nil {
		return fail("the build folder cannot be made: %v", err)
	}
	// What the folder's SyncTeX data mapped is no longer known once a build writes it again.
	os.Remove(filepath.Join(out, mappedName))
	// A file that TeX writes for a file of a folder below (\include{sections/method}) needs that
	// folder in the build folder too.
	mirrorFolders(docDir, out, 0)
	args := []string{"-norc"}
	for _, rc := range rcNames {
		if st, err := os.Lstat(filepath.Join(docDir, rc)); err == nil && st.Mode().IsRegular() {
			args = append(args, "-r", rc)
			break
		}
	}
	args = append(args, "-e", "$pdf_mode = 1 unless $pdf_mode;", "-synctex=1", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error",
		"-outdir="+out, name)
	ctx, cancel := context.WithTimeout(b.ctx, b.limit)
	defer cancel()
	cmd := exec.CommandContext(ctx, b.program, args...)
	cmd.Dir = docDir
	// A log line is not broken at 79 characters, so an error's line is read whole.
	cmd.Env = append(os.Environ(), "max_print_line=1000", "error_line=254", "half_error_line=238")
	printed := &tail{}
	cmd.Stdout, cmd.Stderr = printed, printed
	// latexmk starts programs of its own: the whole group is stopped with it.
	sys.StopWhole(cmd)
	cmd.WaitDelay = 2 * time.Second
	err := cmd.Run()
	if b.ctx.Err() != nil {
		return nil, nil, "", true
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return fail("the build took longer than %s and was stopped", b.limit)
	}
	log, _ := readHead(filepath.Join(out, stem+".log"), 16<<20)
	if err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) {
			return fail("%s could not be started: %v", filepath.Base(b.program), err)
		}
		return buildErrors(log, string(printed.buf)), nil, "", false
	}
	content, rerr := readHead(filepath.Join(out, stem+".pdf"), MaxFile+1)
	if rerr != nil || len(content) > MaxFile || !bytes.HasPrefix(content, []byte("%PDF")) {
		lines := buildErrors(log, string(printed.buf))
		return append([]string{"the build ended clean and wrote no PDF"}, lines...), nil, "", false
	}
	if !put {
		return nil, nil, gitx.BlobHash(content), false
	}
	if err := putFile(filepath.Join(docDir, stem+".pdf"), content); err != nil {
		return fail("the PDF cannot be put beside %s: %v", name, err)
	}
	return nil, buildUndefined(log), gitx.BlobHash(content), false
}

// readHead reads a plain file, at most max bytes of it.
func readHead(abs string, max int64) ([]byte, error) {
	f, err := os.Open(abs)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, max))
}

// mirrorFolders makes, in to, every folder that from holds, but one whose name starts with a
// dot and one a link leads to.
func mirrorFolders(from, to string, depth int) {
	entries, err := os.ReadDir(from)
	if err != nil {
		return
	}
	for _, en := range entries {
		if !en.IsDir() || strings.HasPrefix(en.Name(), ".") {
			continue
		}
		if os.MkdirAll(filepath.Join(to, en.Name()), 0o755) == nil && depth < maxSourceDepth {
			mirrorFolders(filepath.Join(from, en.Name()), filepath.Join(to, en.Name()), depth+1)
		}
	}
}

// putFile puts content at abs in one move: written whole under a hidden name beside it, then
// moved onto it. It is refused where something other than a plain file stands at abs.
func putFile(abs string, content []byte) error {
	if st, err := os.Lstat(abs); err == nil && !st.Mode().IsRegular() {
		return fmt.Errorf("%s is no plain file", filepath.Base(abs))
	}
	var r [6]byte
	rand.Read(r[:])
	tmp := filepath.Join(filepath.Dir(abs), "."+filepath.Base(abs)+".hub-"+hex.EncodeToString(r[:]))
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	_, err = f.Write(content)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp, abs)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// errorLine is a line of a log that says an error: TeX's own (!) or one named by file and line.
var errorLine = regexp.MustCompile(`^(!|[^\s:][^:]*:\d+: )`)

// undefinedLine is a line of a log that names an undefined reference or citation.
var undefinedLine = regexp.MustCompile(`^(LaTeX|Package \S+) Warning: (Citation|Reference) .*undefined`)

// logLines cuts a log into its lines, each of at most 300 characters and of valid text.
func logLines(log []byte) []string {
	lines := strings.Split(strings.ToValidUTF8(string(log), "?"), "\n")
	for i, l := range lines {
		l = strings.TrimRight(l, " \t\r")
		if r := []rune(l); len(r) > 300 {
			l = string(r[:300]) + "…"
		}
		lines[i] = l
	}
	return lines
}

// buildErrors answers the error lines of a failed build: each line of the log that starts with
// ! or with <file>:<line>:, with the two lines after it, at most maxBuildLines; where the log
// holds none, the last lines latexmk printed.
func buildErrors(log []byte, printed string) []string {
	out := []string{}
	said := map[string]bool{}
	lines := logLines(log)
	for i := 0; i < len(lines) && len(out) < maxBuildLines; i++ {
		if !errorLine.MatchString(lines[i]) || said[lines[i]] {
			continue
		}
		said[lines[i]] = true
		out = append(out, lines[i])
		for j := i + 1; j <= i+2 && j < len(lines) && len(out) < maxBuildLines; j++ {
			if lines[j] == "" || errorLine.MatchString(lines[j]) {
				break
			}
			out = append(out, lines[j])
		}
	}
	if len(out) > 0 {
		return out
	}
	var last []string
	for _, l := range logLines([]byte(printed)) {
		if l != "" {
			last = append(last, l)
		}
	}
	if len(last) > 15 {
		last = last[len(last)-15:]
	}
	if len(last) == 0 {
		last = []string{"the build failed and said nothing"}
	}
	return last
}

// buildUndefined answers the lines of a log that name an undefined reference or citation, each
// once, at most maxBuildLines.
func buildUndefined(log []byte) []string {
	var out []string
	said := map[string]bool{}
	for _, l := range logLines(log) {
		if len(out) == maxBuildLines {
			break
		}
		if undefinedLine.MatchString(l) && !said[l] {
			said[l] = true
			out = append(out, l)
		}
	}
	return out
}

// ---- what is answered ----

// buildsLocked answers the builds of a project, by worktree and document; of one worktree when
// all is false. It is called with the hub's lock held.
func (e *Engine) buildsLocked(project, worktree string, all bool) []Build {
	out := []Build{}
	b := e.builder
	if b == nil {
		return out
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	for key, d := range b.docs {
		if key.project != project || (!all && key.wt != worktree) || d.state == "" {
			continue
		}
		out = append(out, Build{Worktree: key.wt, Document: key.doc, PDF: pdfOf(key.doc), State: d.state, Since: d.since,
			Errors: d.errors, Undefined: d.undefined})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Worktree != out[j].Worktree {
			return out[i].Worktree < out[j].Worktree
		}
		return out[i].Document < out[j].Document
	})
	return out
}

// builtLocked says whether a document of a checkout is built: the PDF beside it is the build of
// its sources as they are.
func (e *Engine) builtLocked(project, worktree, doc string) bool {
	b := e.builder
	if b == nil {
		return false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	d := b.docs[buildKey{project, worktree, doc}]
	return d != nil && d.state == "built"
}

// Builds answers the builds of a project's LaTeX documents: all of them, those of one worktree,
// or, with item, the one build of the document a latex item belongs to.
func (e *Engine) Builds(project, worktree, item string) ([]Build, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.project(project)
	if err != nil {
		return nil, err
	}
	if !p.There {
		return []Build{}, nil
	}
	if item == "" {
		if worktree != "" {
			if _, err := e.worktreeLocked(p, worktree); err != nil {
				return nil, err
			}
		}
		return e.buildsLocked(p.ID, worktree, worktree == ""), nil
	}
	pl, err := e.placeLocked(p, item, false)
	if err != nil {
		return nil, err
	}
	doc := e.documentOfLocked(p, pl)
	for _, b := range e.buildsLocked(p.ID, pl.wt, false) {
		if b.Document == doc {
			return []Build{b}, nil
		}
	}
	return []Build{}, nil
}

// documentOfLocked answers the document a latex item belongs to, by its path from the worktree's
// top: the document whose PDF is the item's compiled PDF, or, while none has a PDF yet, the
// document found the same way among those the hub builds; "" for none.
func (e *Engine) documentOfLocked(p *Project, pl *place) string {
	if pl.side != "docs" {
		return ""
	}
	known := map[string]bool{}
	for _, b := range e.buildsLocked(p.ID, pl.wt, false) {
		known[b.Document] = true
	}
	cpl := compiledPlace(pl)
	if doc := strings.TrimSuffix(cpl.rel, path.Ext(cpl.rel)) + ".tex"; known[doc] {
		if st, err := os.Lstat(cpl.abs()); err == nil && st.Mode().IsRegular() {
			return doc
		}
	}
	if known[pl.rel] {
		return pl.rel
	}
	for dir := path.Dir(pl.rel); ; dir = path.Dir(dir) {
		var here []string
		for doc := range known {
			if path.Dir(doc) == dir {
				here = append(here, doc)
			}
		}
		sort.Strings(here)
		want := strings.TrimPrefix(strings.TrimSuffix(pl.rel, path.Ext(pl.rel)), dir+"/")
		for _, doc := range here {
			if content, _, err := pl.at(doc).read(); err == nil {
				if len(content) > maxDocumentRead {
					content = content[:maxDocumentRead]
				}
				if text, _ := uncommented(content); namesFile(text, want) {
					return doc
				}
			}
		}
		if len(here) > 0 {
			return here[0]
		}
		if dir == docsFolder || dir == "." || dir == "/" {
			return ""
		}
	}
}
