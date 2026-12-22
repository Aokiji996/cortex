package index

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"

	"cortexpapers/internal/fail"
	"cortexpapers/internal/zotero"
)

// Collection counts papers filed directly in a collection and across its subtree.
type Collection struct {
	Key    string `json:"key"`
	Name   string `json:"name"`
	Path   string `json:"path"`
	Parent string `json:"parent"`
	Items  int    `json:"items"`
	Total  int    `json:"total"`
}

// Paper holds the mapped Zotero item and the key of its PDF attachment.
type Paper struct {
	zotero.Paper
	PDF string `json:"pdf"`
}

// Read is a complete read of Zotero. Once published, its maps and their contents never change:
// whoever holds one may read it without a lock.
type Read struct {
	Problem     string                `json:"problem"`
	API         string                `json:"api"`
	Excluded    []string              `json:"excluded"`
	Version     int64                 `json:"version"`
	ReadAt      string                `json:"read_at"`
	Items       map[string]Paper      `json:"items"`
	Collections map[string]Collection `json:"collections"`
	// The import script also recognizes identifiers in Zotero's raw archive and extra fields.
	CandidateArxiv map[string]string `json:"candidate_arxiv,omitempty"`
	omitted        string            // keys of unreadable rows, shown only in the live state
}

type look struct {
	done chan struct{}
	full bool
}

const noZotero = "Zotero is not running, or its local API is off: "

func (x *Index) openPapers() {
	x.state = State{State: "off", Problem: "the papers service reads no Zotero: start it with --zotero-api " + zotero.DefaultAPI, Excluded: slices.Clone(x.cfg.Exclude)}
	if x.cfg.API == "" {
		return
	}
	var saved Read
	b, err := os.ReadFile(filepath.Join(x.cfg.VarDir, "papers.json"))
	if err == nil && json.Unmarshal(b, &saved) == nil && saved.usable(x.cfg) {
		x.read = &saved
	}
	x.state = x.read.state(x.state.Excluded, "Zotero was not looked at yet since the service started: ")
	x.mu.Lock()
	x.startLook(true)
	x.mu.Unlock()
}

func (idx *Read) usable(cfg Config) bool {
	_, err := time.Parse(timeLayout, idx.ReadAt)
	if err != nil || idx.Version < 0 || idx.Items == nil || idx.Collections == nil ||
		idx.API != cfg.API || !slices.Equal(idx.Excluded, cfg.Exclude) {
		return false
	}
	for key, c := range idx.Collections {
		if key == "" || key != c.Key {
			return false
		}
		// A parent must exist and its path must be strictly shorter, ruling out cycles.
		if c.Parent != "" {
			p, ok := idx.Collections[c.Parent]
			if !ok || c.Path != p.Path+"/"+c.Name {
				return false
			}
		}
	}
	for key, item := range idx.Items {
		if key == "" || key != item.Key || item.Authors == nil || item.Collections == nil {
			return false
		}
		if item.PDF != "" && !attachmentKey.MatchString(item.PDF) {
			return false
		}
		for _, k := range item.Collections {
			if _, ok := idx.Collections[k]; !ok {
				return false
			}
		}
	}
	return true
}

func (idx *Read) state(excluded []string, reason string) State {
	if idx == nil {
		return State{State: "none", Excluded: excluded, Problem: reason + "the library is empty until it answers"}
	}
	s := State{State: "ok", Excluded: excluded, Version: idx.Version, ReadAt: idx.ReadAt,
		Items: len(idx.Items), Collections: len(idx.Collections), Problem: idx.Problem}
	if reason != "" {
		s.State = "stale"
		s.Problem = reason + "the library is shown as of " + idx.ReadAt
		if idx.Problem != "" {
			s.Problem += "; " + idx.Problem
		}
	}
	return s
}

// tick starts a look when the last one is older than cfg.Every.
func (x *Index) tick() {
	if x.cfg.API == "" {
		return
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.look == nil && x.ctx.Err() == nil && time.Since(x.lastLook) >= x.cfg.Every {
		x.startLook(false)
	}
}

// Called with mu held. The channel serializes looks and lets Close wait for the last one.
func (x *Index) startLook(force bool) *look {
	idx, before, oldFailure := x.read, x.state, x.failure
	force = force || before.State != "ok"
	l := &look{done: make(chan struct{})}
	x.look = l
	x.looks.Add(1)
	go func() {
		defer x.looks.Done()
		defer func() {
			x.mu.Lock()
			x.look = nil
			close(l.done)
			x.mu.Unlock()
		}()
		next, err := x.checkPapers(idx, force)
		if x.ctx.Err() != nil {
			return
		}
		l.full = next != nil || err != nil // seen by waiters after done closes
		if next != nil {
			if saveErr := next.save(x.cfg.VarDir); saveErr != nil {
				x.cfg.Log.Line("papers", "problem", "could not save papers.json", "why", saveErr)
			}
		}
		held := idx
		if next != nil {
			held = next
		}
		var failure, reason string
		if err != nil {
			failure = err.Error()
			var unavailable *zotero.UnavailableError
			if errors.As(err, &unavailable) {
				reason = noZotero
			} else {
				reason = "Zotero answered, but its library could not be read (" + failure + "): "
			}
		}
		state := held.state(before.Excluded, reason)
		state.CheckedAt = x.ts()
		logProblem := state.Problem
		if held != nil {
			state.Problem += held.omitted
		}
		statusChanged := before.State != state.State || before.Problem != state.Problem
		if statusChanged || failure != oldFailure {
			x.cfg.Log.Line("papers", "problem", logProblem, "state", state.State, "reason", failure)
		}
		changed := statusChanged || before.Version != state.Version ||
			(next != nil && idx != nil && (!reflect.DeepEqual(idx.Items, next.Items) ||
				!maps.Equal(idx.Collections, next.Collections) || !maps.Equal(idx.CandidateArxiv, next.CandidateArxiv)))

		x.mu.Lock()
		x.read, x.state, x.failure = held, state, failure
		x.lastLook = time.Now()
		if changed {
			x.emit("papers.changed", x.stateLocked())
		}
		x.mu.Unlock()
		if changed && x.cfg.LibraryChanged != nil {
			x.cfg.LibraryChanged()
		}
	}()
	return l
}

func (idx *Read) save(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(dir, "papers.json.new")
	// Discard a partial write left by an interrupted look before creating its replacement.
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(idx)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), filepath.Join(dir, "papers.json"))
}

// Refresh reads the folder, then Zotero whole, and answers the state after it (POST
// /v1/papers/refresh). A failed look answers its state too.
func (x *Index) Refresh(ctx context.Context) State {
	if ctx.Err() == nil {
		x.pollFolders()
		x.carryMarks()
	}
	for {
		x.mu.Lock()
		if x.cfg.API == "" || x.ctx.Err() != nil || ctx.Err() != nil {
			x.mu.Unlock()
			return x.State()
		}
		l := x.look
		if l == nil {
			l = x.startLook(true)
		}
		x.mu.Unlock()
		select {
		case <-ctx.Done():
			return x.State()
		case <-l.done:
			if l.full {
				return x.State()
			}
			// A version check alone cannot satisfy an explicit refresh.
		}
	}
}

// A version change invalidates the whole attempt, including pages already read.
func (x *Index) checkPapers(held *Read, force bool) (*Read, error) {
	for attempt := range 2 {
		version, err := x.client.Version(x.ctx)
		if err != nil {
			return nil, err
		}
		if attempt == 0 && !force && held != nil && held.Version == version {
			return nil, nil
		}
		next, err := x.readPapers(x.ctx, x.client, version)
		if !errors.Is(err, zotero.ErrVersionChanged) {
			return next, err
		}
	}
	return nil, zotero.ErrVersionChanged
}

func (x *Index) readPapers(ctx context.Context, client zotero.Client, version int64) (*Read, error) {
	collections, cv, err := client.Collections(ctx)
	if err != nil {
		return nil, err
	}
	if cv != version {
		return nil, zotero.ErrVersionChanged
	}
	items, iv, skippedItems, err := client.TopItems(ctx)
	if err != nil {
		return nil, err
	}
	if iv != version {
		return nil, zotero.ErrVersionChanged
	}
	attachments, av, skippedAttachments, err := client.Attachments(ctx)
	if err != nil {
		return nil, err
	}
	if av != version {
		return nil, zotero.ErrVersionChanged
	}
	idx := buildPapers(x.cfg, collections, items, attachments, append(skippedItems, skippedAttachments...))
	idx.Version, idx.ReadAt = version, x.ts()
	return idx, nil
}

// Count repairs once per affected paper, parent link, ring or omitted row.
type papersRepairs struct {
	missingCollection, missingParent, rings, discarded int
	unreadable                                         []string
}

func (p papersRepairs) problem() string {
	var words []string
	add := func(n int, one, many string) {
		if n == 1 {
			words = append(words, "1 "+one)
		} else if n > 1 {
			words = append(words, fmt.Sprintf("%d %s", n, many))
		}
	}
	add(p.missingCollection, "paper is filed in a collection Zotero does not list, and its unlisted filing is ignored",
		"papers are filed in collections Zotero does not list, and their unlisted filings are ignored")
	add(p.missingParent, "collection lies under one Zotero does not list, and is shown at the top",
		"collections lie under one Zotero does not list, and are shown at the top")
	add(p.rings, "ring of collection parents is opened at its smallest key",
		"rings of collection parents are each opened at their smallest key")
	add(p.discarded, "row with no key or a key already taken is left out",
		"rows with no key or a key already taken are left out")
	add(len(p.unreadable), "row could not be read and is left out", "rows could not be read and are left out")
	return strings.Join(words, "; ")
}

func (p papersRepairs) omittedKeys() string {
	var keys []string
	for _, key := range p.unreadable {
		if key == "" {
			continue
		}
		keys = append(keys, fmt.Sprintf("%q", key))
		if len(keys) == 10 {
			break
		}
	}
	if len(keys) == 0 {
		return ""
	}
	words := ": " + strings.Join(keys, ", ")
	if remaining := len(p.unreadable) - len(keys); remaining > 0 {
		words += fmt.Sprintf(" and %d more", remaining)
	}
	return words
}

// Each listing has its own keys. Keep the first row in API order, before applying filters.
func uniqueRows[T any](rows []T, key func(T) string, repairs *papersRepairs) []T {
	seen := make(map[string]bool, len(rows))
	out := make([]T, 0, len(rows))
	for _, row := range rows {
		k := key(row)
		if k == "" || seen[k] {
			repairs.discarded++
			continue
		}
		seen[k] = true
		out = append(out, row)
	}
	return out
}

// Follow each parent link once. Revisiting a key in this chain closes a ring.
// Revisiting a key from an earlier chain joins a tree already repaired.
func repairPaperParents(listed map[string]*Collection, repairs *papersRepairs) {
	visited := make(map[string]bool, len(listed))
	for _, key := range slices.Sorted(maps.Keys(listed)) {
		var chain []string
		for key != "" && !visited[key] {
			visited[key] = true
			chain = append(chain, key)
			c := listed[key]
			if c.Parent != "" && listed[c.Parent] == nil {
				c.Parent = ""
				repairs.missingParent++
			}
			key = c.Parent
		}
		if i := slices.Index(chain, key); i >= 0 {
			listed[slices.Min(chain[i:])].Parent = ""
			repairs.rings++
		}
	}
}

func buildPapers(cfg Config, collections []zotero.Collection, items []zotero.Item, attachments []zotero.Attachment, unreadable []string) *Read {
	idx := &Read{API: cfg.API, Excluded: cfg.Exclude,
		Items: make(map[string]Paper), Collections: make(map[string]Collection)}
	repairs := papersRepairs{unreadable: unreadable}
	listed := make(map[string]*Collection, len(collections))
	for _, r := range uniqueRows(collections, func(c zotero.Collection) string { return c.Key }, &repairs) {
		listed[r.Key] = &Collection{Key: r.Key, Parent: string(*r.Data.ParentCollection), Name: r.Data.Name}
	}
	repairPaperParents(listed, &repairs)
	children := make(map[string][]*Collection)
	for _, c := range listed {
		children[c.Parent] = append(children[c.Parent], c)
	}
	var walk func(parent, prefix string)
	walk = func(parent, prefix string) {
		for _, c := range children[parent] {
			c.Path = prefix + c.Name
			if slices.Contains(cfg.Exclude, c.Path) {
				continue
			}
			idx.Collections[c.Key] = *c
			walk(c.Key, c.Path+"/")
		}
	}
	walk("", "")

	for _, r := range uniqueRows(items, func(i zotero.Item) string { return i.Key }, &repairs) {
		p, ok := r.Paper()
		if !ok {
			continue
		}
		hasListed, hasMissing := false, false
		filed := []string{}
		counted := map[string]bool{}
		for _, k := range p.Collections {
			if listed[k] == nil {
				hasMissing = true
				continue
			}
			hasListed = true
			c, ok := idx.Collections[k]
			if !ok || slices.Contains(filed, k) {
				continue
			}
			filed = append(filed, k)
			c.Items++
			idx.Collections[k] = c
			for k != "" && !counted[k] {
				counted[k] = true
				c := idx.Collections[k]
				c.Total++
				idx.Collections[k] = c
				k = c.Parent
			}
		}
		if hasListed && len(filed) == 0 {
			continue
		}
		if hasMissing {
			repairs.missingCollection++
		}
		p.Collections = filed
		idx.Items[p.Key] = Paper{Paper: p}
		if arxiv := ArxivIn(r.Data.ArchiveID+" "+r.Data.Extra, p.URL, p.DOI); arxiv != "" && arxiv != strings.ToLower(p.Arxiv) {
			if idx.CandidateArxiv == nil {
				idx.CandidateArxiv = make(map[string]string)
			}
			idx.CandidateArxiv[p.Key] = arxiv
		}
	}
	idx.findPDFs(uniqueRows(attachments, func(a zotero.Attachment) string { return a.Key }, &repairs))
	idx.Problem = repairs.problem()
	idx.omitted = repairs.omittedKeys()
	return idx
}

var attachmentKey = regexp.MustCompile(`^[A-Z0-9]{8}$`)

// Zotero's timestamps are copied verbatim. Compare instants so a fractional second
// or an offset does not change the order of the same date on the page.
func compareAdded(a, b string) int {
	at, _ := time.Parse(time.RFC3339Nano, a)
	bt, _ := time.Parse(time.RFC3339Nano, b)
	return at.Compare(bt)
}

func (idx *Read) findPDFs(rows []zotero.Attachment) {
	slices.SortFunc(rows, func(a, b zotero.Attachment) int {
		return cmp.Or(compareAdded(a.Data.DateAdded, b.Data.DateAdded), strings.Compare(a.Key, b.Key))
	})
	for _, r := range rows {
		d := r.Data
		item, ok := idx.Items[string(d.ParentItem)]
		if !ok || item.PDF != "" || d.ContentType != "application/pdf" || !attachmentKey.MatchString(r.Key) {
			continue
		}
		switch d.LinkMode {
		case "imported_file", "imported_url", "linked_file":
			item.PDF = r.Key
			idx.Items[item.Key] = item
		}
	}
}

// Library answers the last whole read (nil before there is one) and the state beside it. The
// read is never changed once published: the candidates read it without a lock.
func (x *Index) Library() (*Read, State) {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.read, x.stateLocked()
}

// Collections answers GET /v1/papers/collections, by path.
func (x *Index) Collections() []Collection {
	out := []Collection{}
	if idx, _ := x.Library(); idx != nil {
		for _, c := range idx.Collections {
			out = append(out, c)
		}
	}
	slices.SortFunc(out, func(a, b Collection) int {
		return cmp.Or(strings.Compare(a.Path, b.Path), strings.Compare(a.Key, b.Key))
	})
	return out
}

func (idx *Read) filedIn(p Paper, collection string) bool {
	for _, k := range p.Collections {
		for k != "" {
			if k == collection {
				return true
			}
			k = idx.Collections[k].Parent
		}
	}
	return false
}

func (p Paper) matches(q string) bool {
	if q == "" {
		return true
	}
	for _, field := range []string{p.Title, p.Citekey, p.Venue, p.Year} {
		if strings.Contains(strings.ToLower(field), q) {
			return true
		}
	}
	for _, author := range p.Authors {
		if strings.Contains(strings.ToLower(author), q) {
			return true
		}
	}
	return false
}

func (p Paper) clone() Paper {
	p.Authors = slices.Clone(p.Authors)
	p.Collections = slices.Clone(p.Collections)
	return p
}

func (x *Index) snapshot() (*Read, folderIndex, map[string]Mark) {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.read, x.docs, x.marks
}

// Items answers GET /v1/papers/items: newest added first; a collection holds its descendants'
// papers; q matches title, citekey, venue, year or an author, ignoring case.
func (x *Index) Items(collection, q string) ([]LibraryPaper, error) {
	idx, docs, marks := x.snapshot()
	if collection != "" && (idx == nil || idx.Collections[collection].Key == "") {
		return nil, fail.NotFound("no collection %s in Zotero's library", collection)
	}
	out := []LibraryPaper{}
	if idx == nil {
		return out, nil
	}
	q = strings.ToLower(q)
	for _, p := range idx.Items {
		if (collection == "" || idx.filedIn(p, collection)) && p.matches(q) {
			out = append(out, docs.paper(p, marks))
		}
	}
	slices.SortFunc(out, func(a, b LibraryPaper) int {
		return cmp.Or(compareAdded(b.Added, a.Added), strings.Compare(b.Added, a.Added), strings.Compare(a.Key, b.Key))
	})
	return out, nil
}

// Paper answers GET /v1/papers/items/{key}.
func (x *Index) Paper(key string) (LibraryPaper, error) {
	if idx, docs, marks := x.snapshot(); idx != nil {
		if p, ok := idx.Items[key]; ok {
			return docs.paper(p, marks), nil
		}
	}
	return LibraryPaper{}, fail.NotFound("no paper %s in Zotero's library", key)
}
