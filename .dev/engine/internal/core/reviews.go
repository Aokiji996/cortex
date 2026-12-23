package core

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
)

// Kinds are the kinds of review; the value is the side that holds the item: docs for a document
// (a file under openspec/ of its worktree), code for any other file, outer for an outer thing.
var Kinds = map[string]string{"markdown": "docs", "latex": "docs", "pdf": "docs", "image": "docs", "text": "docs", "code": "code", "outer": "outer"}

// sideKinds lists, per side, its kinds as SQL.
var sideKinds = map[string]string{"docs": `('markdown','latex','pdf','image','text')`, "code": `('code')`, "outer": `('outer')`}

// MaxFile is the largest file that is reviewed.
const MaxFile = 64 << 20

// missingGrace is how long a file must stay gone before its item leaves review, so that a
// checkout, a rebase or an editor's save never drops it.
var missingGrace = 10 * time.Second

// place is where an item's file lies.
type place struct {
	item  string // the item, written the one way the hub keeps it: <worktree>:<path>
	side  string // docs | code | outer
	wt    string // the worktree the item belongs to; "" for a file of the main checkout
	dir   string // the worktree's folder, links resolved
	rel   string // the file inside dir, forward slashes
	store string // the repository whose object store and refs keep its bases
	root  string // the folder the file must lie in where links lead: its worktree
	// oneName refuses a file with other names (a hard link), which may lie outside root: a doc
	// read as tree lists it, where no link is followed.
	oneName bool
}

func (pl *place) abs() string { return filepath.Join(pl.dir, filepath.FromSlash(pl.rel)) }

// at answers the place of another file of the same worktree.
func (pl *place) at(rel string) *place {
	return &place{item: pl.wt + ":" + rel, side: sideOf(rel), wt: pl.wt, dir: pl.dir, rel: rel, store: pl.store, root: pl.root}
}

// underDocs says whether a path from a worktree's top lies under its openspec folder.
func underDocs(rel string) bool { return strings.HasPrefix(rel, docsFolder+"/") }

// sideOf answers the side of a file by its path from its worktree's top: docs under openspec/,
// code anywhere else.
func sideOf(rel string) string {
	if underDocs(rel) {
		return "docs"
	}
	return "code"
}

// cleanRel checks a path inside a folder and writes it with forward slashes.
func cleanRel(rel string) (string, error) {
	if rel == "" || strings.ContainsAny(rel, "\x00\r\n") || filepath.IsAbs(rel) || strings.HasPrefix(rel, "/") {
		return "", invalid("%q is no path inside the folder: give it from the folder's top, without a leading /", rel)
	}
	parts := strings.Split(filepath.ToSlash(rel), "/")
	for _, p := range parts {
		switch p {
		case "", ".", "..":
			return "", invalid("%q is no plain path inside the folder (no empty, . or .. parts)", rel)
		case ".git":
			return "", invalid("%q lies in .git, which is never reviewed", rel)
		}
	}
	return strings.Join(parts, "/"), nil
}

// splitItem cuts an item into its worktree and what it names there.
func splitItem(item string) (wt, rest string, err error) {
	wt, rest, found := strings.Cut(item, ":")
	if !found || wt == "" || rest == "" {
		return "", "", invalid("an item is <worktree>:<path>, the path from the worktree's top; %q is not", item)
	}
	return wt, rest, nil
}

// resolveLocked finds where an item of a kind lies. It checks the worktree and the path only, not
// that the file is there. A document kind names a file under openspec/, code a file anywhere
// else.
func (e *Engine) resolveLocked(p *Project, item, kind string) (*place, error) {
	side, ok := Kinds[kind]
	if !ok {
		return nil, invalid("kind is markdown, latex, pdf, image, text, code or outer; %q is none", kind)
	}
	pl, err := e.placeLocked(p, item, side == "outer")
	if err != nil {
		return nil, err
	}
	if pl.side != side {
		if pl.side == "docs" {
			return nil, invalid("%s lies under openspec/: it is reviewed as a document (markdown, latex, pdf, image or text), not as %s", pl.item, kind)
		}
		return nil, invalid("%s lies outside openspec/: it is reviewed as code, not as %s", pl.item, kind)
	}
	return pl, nil
}

// placeLocked finds where an item lies: an outer thing by its name, a file by its path, its side
// by where the path lies.
func (e *Engine) placeLocked(p *Project, item string, outer bool) (*place, error) {
	wt, rest, err := splitItem(item)
	if err != nil {
		return nil, err
	}
	w, err := e.worktreeLocked(p, wt)
	if err != nil {
		return nil, err
	}
	if outer {
		name := strings.TrimSpace(rest)
		if name == "" || len(name) > 200 || strings.ContainsAny(name, "\r\n\x00") {
			return nil, invalid("an outer thing is named in one line of at most 200 characters")
		}
		return &place{item: wt + ":" + name, side: "outer", wt: wt}, nil
	}
	rel, err := cleanRel(rest)
	if err != nil {
		return nil, err
	}
	// One file has one name: a file of a worktree whose folder lies inside this one is that
	// worktree's.
	abs := filepath.Join(w.Dir, filepath.FromSlash(rel))
	for _, o := range e.worktreesLocked(p) {
		if o.Name == w.Name || !strings.HasPrefix(o.Dir, w.Dir+string(filepath.Separator)) {
			continue
		}
		if in, ok := strings.CutPrefix(abs, o.Dir+string(filepath.Separator)); ok {
			return nil, invalid("%s:%s lies in the worktree %s: it is %s:%s", wt, rel, o.Name, o.Name, filepath.ToSlash(in))
		}
	}
	return &place{item: wt + ":" + rel, side: sideOf(rel), wt: wt, dir: w.Dir, rel: rel, store: p.Repo, root: w.Dir}, nil
}

// read reads an item's file once, after checking that it lies inside its folder where links
// lead, outside .git, and is a plain file of at most MaxFile bytes. It answers the bytes and
// their git blob hash. Every look at a file goes through it.
func (pl *place) read() ([]byte, string, error) {
	if pl.side == "outer" {
		return nil, "", nil
	}
	info, err := os.Stat(pl.dir)
	if err != nil || !info.IsDir() {
		return nil, "", notFound("the folder of %s is not there", pl.item)
	}
	realRoot, err := filepath.EvalSymlinks(pl.root)
	if err != nil {
		return nil, "", notFound("the folder of %s is not there", pl.item)
	}
	real, err := filepath.EvalSymlinks(pl.abs())
	if err != nil {
		return nil, "", notFound("no file at %s", pl.item)
	}
	if !within(real, realRoot) {
		return nil, "", invalid("%s leads outside its folder", pl.item)
	}
	rel, _ := filepath.Rel(realRoot, real)
	for _, part := range strings.Split(filepath.ToSlash(rel), "/") {
		if part == ".git" {
			return nil, "", invalid("%s leads into .git, which is never reviewed", pl.item)
		}
	}
	// The type is checked before the file is opened, and it is opened without waiting: a named
	// pipe or a device never holds the hub.
	if st, err := os.Stat(real); err != nil || !st.Mode().IsRegular() {
		return nil, "", invalid("%s is no plain file", pl.item)
	}
	f, err := os.OpenFile(real, os.O_RDONLY|sys.NoWait, 0)
	if err != nil {
		return nil, "", invalid("%s cannot be read", pl.item)
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil || !st.Mode().IsRegular() {
		return nil, "", invalid("%s is no plain file", pl.item)
	} else if pl.oneName && sys.OpenOtherNames(f) {
		return nil, "", notFound("%s has other names (a hard link): the tree lists no link", pl.item)
	} else if st.Size() > MaxFile {
		return nil, "", invalid("%s is larger than %d MB, the most that is reviewed", pl.item, MaxFile>>20)
	}
	content, err := io.ReadAll(io.LimitReader(f, MaxFile+1))
	if err != nil || len(content) > MaxFile {
		return nil, "", invalid("%s cannot be read whole", pl.item)
	}
	return content, gitx.BlobHash(content), nil
}

// checkKind makes sure content fits its kind: a PDF for kind pdf, a picture whose first bytes say
// so for kind image, text for every other kind.
func checkKind(pl *place, kind string, content []byte) error {
	isPDF := strings.EqualFold(filepath.Ext(pl.rel), ".pdf") && bytes.HasPrefix(content, []byte("%PDF"))
	switch kind {
	case "pdf":
		if !isPDF {
			return invalid("%s is no PDF (a .pdf file that starts with %%PDF)", pl.item)
		}
		return nil
	case "image":
		f, ok := pictureFormats[strings.ToLower(filepath.Ext(pl.rel))]
		if !ok {
			return invalid("%s is no picture: a picture is a .png, .jpg, .jpeg, .gif or .webp file", pl.item)
		}
		if pictureType(pl.rel, content) == "" {
			return invalid("%s is no %s picture: its first bytes say otherwise", pl.item, f[0])
		}
		return nil
	}
	if binary(content) {
		return invalid("%s is a binary file: only text files, PDFs and pictures (kind image) are reviewed", pl.item)
	}
	return nil
}

// checkRepo makes sure the worktree holding the file and the project's repository are each the
// top of a git checkout of their own, so the hub's refs never land in an enclosing repository.
func checkRepo(pl *place) error {
	if pl.side == "outer" {
		return nil
	}
	if !gitx.IsOwnRepo(pl.dir) || !gitx.IsOwnRepo(pl.store) {
		return invalid("the folder of %s is no git repository of its own", pl.item)
	}
	return nil
}

// row reads one item's row; nil when it has none.
func (e *Engine) row(project, item string) (*Item, error) {
	it := Item{Project: project, Item: item}
	err := e.db.QueryRow(`SELECT worktree, kind, state, "by", base, open, at, compiled, held, note, note_done, marked, decided, last FROM reviews WHERE project = ? AND item = ?`, project, item).
		Scan(&it.Worktree, &it.Kind, &it.State, &it.By, &it.Base, &it.Open, &it.At, &it.Compiled, &it.Held, &it.Note, &it.NoteDone, &it.marked, &it.decided, &it.Last)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &it, err
}

// findRow finds the row of an item as a caller wrote it: as kept, or written the hub's way.
func (e *Engine) findRow(p *Project, item, kind string) (*Item, *place, error) {
	it, err := e.row(p.ID, item)
	if err != nil {
		return nil, nil, err
	}
	if it == nil && kind != "" {
		if pl, err := e.resolveLocked(p, item, kind); err == nil {
			if it, err = e.row(p.ID, pl.item); err != nil {
				return nil, nil, err
			}
		}
	}
	if it == nil {
		return nil, nil, notFound("%s is not in review in %s", item, p.ID)
	}
	pl, err := e.resolveLocked(p, it.Item, it.Kind)
	if err != nil {
		return nil, nil, err
	}
	return it, pl, nil
}

// ReviewResult is what review answers.
type ReviewResult struct {
	Item    string `json:"item"`
	Kind    string `json:"kind,omitempty"`
	State   string `json:"state"`
	Removed bool   `json:"removed,omitempty"`
	Settled bool   `json:"settled,omitempty"`
}

// Review is a holder's call on an item of its worktree, named by its path from the worktree's top
// or by its whole name: need puts the item in review, !need takes it out. Either drops the item's
// comments. kind is needed for an outer thing only: a file's kind is what its path, its ending and
// its first bytes say, and a kind given for it must be that one.
func (e *Engine) Review(agentID, item, kind string, need bool, open string) (*ReviewResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	a, p, err := e.agentLocked(agentID)
	if err != nil {
		return nil, err
	}
	if item, err = e.ownItemLocked(p, a.Worktree, item); err != nil {
		return nil, err
	}
	if kind != "" {
		if _, ok := Kinds[kind]; !ok {
			return nil, invalid("kind is markdown, latex, pdf, image, text, code or outer; %q is none", kind)
		}
	}
	if !need {
		it, pl, err := e.findRow(p, item, kind)
		if err != nil {
			return nil, err
		}
		if kind != "" && Kinds[kind] != Kinds[it.Kind] {
			return nil, notFound("%s is not in review as %s in %s (it is in review as %s)", item, kind, p.ID, it.Kind)
		}
		if it.Kind == "pdf" && (it.State == "standing" || paperDocument(pl) != "") {
			// The PDF of a document goes back to standing: its comments are dealt with, and it
			// stays open for master's comments.
			return e.standLocked(p, it)
		}
		if it.State != "evidence" && watchedPlace(pl) {
			if err := e.mayTakeOutLocked(p, pl, it); err != nil {
				return nil, err
			}
		}
		if err := e.removeRowLocked(p, it); err != nil {
			return nil, err
		}
		return &ReviewResult{Item: it.Item, Removed: true}, nil
	}
	pl, err := e.placeLocked(p, item, kind == "outer")
	if err != nil {
		return nil, err
	}
	open = strings.TrimSpace(open)
	marked := now()
	if kind == "outer" {
		if open == "" || len(open) > 2000 || strings.ContainsAny(open, "\r\n\x00") {
			return nil, invalid("an outer thing needs open: one line saying how master opens it (a URL, a command or a full path)")
		}
	} else {
		open = ""
		if isEvidence(pl) {
			return nil, evidenceRefusal(pl.item)
		}
		if why := e.leftOutPlace(pl); why != "" {
			return nil, leftOutRefusal(pl.item, why)
		}
		content, hash, err := pl.read()
		if err != nil {
			return nil, err
		}
		marked = hash
		is, err := kindOfFile(pl, content)
		if err != nil {
			return nil, err
		}
		if kind != "" && kind != is {
			return nil, invalid("%s is reviewed as %s, by where it lies, its ending and its first bytes, not as %s: leave kind out", pl.item, is, kind)
		}
		kind = is
		if err := checkRepo(pl); err != nil {
			return nil, err
		}
	}
	old, err := e.row(p.ID, pl.item)
	if err != nil {
		return nil, err
	}
	at, base := now(), ""
	if old != nil {
		if Kinds[old.Kind] != pl.side {
			return nil, conflict("%s is in review already as %s; take that out first (need: false), or name this one otherwise", pl.item, old.Kind)
		}
		base = old.Base
		if old.State == "needs_review" {
			at = old.At
		}
	}
	gen := ""
	if old != nil {
		gen = old.marked
	}
	if err := e.gateLocked(p, a, pl, marked, "put it in review"); err != nil {
		return nil, err
	}
	err = e.tx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`INSERT INTO reviews (project, item, worktree, kind, state, "by", base, open, at, marked) VALUES (?, ?, ?, ?, 'needs_review', ?, ?, ?, ?, ?)
			ON CONFLICT (project, item) DO UPDATE SET kind = excluded.kind, state = 'needs_review', "by" = excluded."by", base = excluded.base, open = excluded.open, at = excluded.at,
				news = 0, held = 0, note = '', note_done = 0, marked = excluded.marked, unchecked = 0`,
			p.ID, pl.item, pl.wt, kind, a.Client, base, open, at, marked); err != nil {
			return err
		}
		if pl.side == "outer" {
			// The check made since the last mark stands on the item as now marked.
			if err := useOuterCheck(tx, p.ID, pl.item, gen, marked); err != nil {
				return err
			}
		}
		_, err := tx.Exec(`DELETE FROM comments WHERE project = ? AND item = ?`, p.ID, pl.item)
		return err
	})
	if err != nil {
		return nil, err
	}
	delete(e.missing, itemKey(p.ID, pl.item))
	// A mark is told by Notify: also the mark of a file that waits already, no agent having marked
	// it as it is now.
	if (old == nil || old.State != "needs_review" || old.marked != marked) && e.cfg.Notify != nil {
		e.cfg.Notify.Added(itemKey(p.ID, pl.item), p.ID)
	}
	e.changedLocked(p.ID, pl.item)
	if old != nil && old.Held {
		// The held approval it replaces is never told.
		e.heldChangedLocked(p.ID)
	}
	e.worktreesChangedLocked(p.ID)
	return &ReviewResult{Item: pl.item, Kind: kind, State: "needs_review"}, nil
}

// standLocked takes a document's PDF out of review: it stands open for master's comments again,
// its comments and any approval waiting for the Send dropped, the base master last approved kept.
func (e *Engine) standLocked(p *Project, it *Item) (*ReviewResult, error) {
	var held bool
	e.db.QueryRow(`SELECT held FROM reviews WHERE project = ? AND item = ?`, p.ID, it.Item).Scan(&held)
	err := e.tx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`UPDATE reviews SET state = 'standing', "by" = '', marked = '', held = 0, news = 0, note = '', note_done = 0, unchecked = 0, at = ?
			WHERE project = ? AND item = ?`, now(), p.ID, it.Item); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM comments WHERE project = ? AND item = ?`, p.ID, it.Item)
		return err
	})
	if err != nil {
		return nil, err
	}
	if e.cfg.Notify != nil {
		e.cfg.Notify.Removed(itemKey(p.ID, it.Item))
	}
	e.changedLocked(p.ID, it.Item)
	if held {
		e.heldChangedLocked(p.ID)
	}
	e.worktreesChangedLocked(p.ID)
	return &ReviewResult{Item: it.Item, Kind: it.Kind, State: "standing"}, nil
}

// kindOfFile answers the kind a file is reviewed as, by where it lies, its ending and its first
// bytes; a refusal for a binary file that is no PDF and no picture under openspec/, and for any
// binary file elsewhere.
func kindOfFile(pl *place, content []byte) (string, error) {
	if kind := fileKind(pl.side == "docs", pl.rel, content); kind != "" {
		return kind, nil
	}
	if pl.side == "docs" {
		return "", invalid("%s is a binary file: under openspec/ only text files, PDFs (.pdf) and pictures (.png, .jpg, .jpeg, .gif, .webp) are reviewed", pl.item)
	}
	return "", invalid("%s is a binary file: outside openspec/ only text files are reviewed, as code", pl.item)
}

// tx runs f in one transaction.
func (e *Engine) tx(f func(*sql.Tx) error) error {
	tx, err := e.db.Begin()
	if err != nil {
		return err
	}
	if err := f(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

// removeRowLocked takes an item out of review with its comments, then lets its base and its
// compiled PDF go.
func (e *Engine) removeRowLocked(p *Project, it *Item) error {
	var held bool
	e.db.QueryRow(`SELECT held FROM reviews WHERE project = ? AND item = ?`, p.ID, it.Item).Scan(&held)
	err := e.tx(func(tx *sql.Tx) error {
		if _, err := tx.Exec(`DELETE FROM reviews WHERE project = ? AND item = ?`, p.ID, it.Item); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM comments WHERE project = ? AND item = ?`, p.ID, it.Item)
		return err
	})
	if err != nil {
		return err
	}
	delete(e.missing, itemKey(p.ID, it.Item))
	e.dropBaseLocked(p, it.Base)
	e.dropBaseLocked(p, it.Compiled)
	if e.cfg.Notify != nil {
		e.cfg.Notify.Removed(itemKey(p.ID, it.Item))
	}
	e.changedLocked(p.ID, it.Item)
	if held {
		e.heldChangedLocked(p.ID)
	}
	e.worktreesChangedLocked(p.ID)
	return nil
}

// dropBaseLocked deletes the ref of a blob no item of the project uses any more, as its
// base or as its compiled PDF. When that cannot be told, the ref is kept: a ref left behind costs
// little, one lost costs a base.
func (e *Engine) dropBaseLocked(p *Project, blob string) {
	if blob == "" {
		return
	}
	var n int
	if err := e.db.QueryRow(`SELECT count(*) FROM reviews WHERE project = ? AND (base = ? OR compiled = ?)`, p.ID, blob, blob).Scan(&n); err != nil {
		e.cfg.Log("keep base %s of %s: %v", blob, p.ID, err)
		return
	}
	if n > 0 {
		return
	}
	if err := gitx.Drop(p.Repo, blob); err != nil {
		e.cfg.Log("drop base %s of %s: %v", blob, p.ID, err)
	}
}

// changedLocked tells the stream that an item changed, and the inbox with it.
func (e *Engine) changedLocked(project, item string) {
	e.tellItemLocked(project, item)
	e.emit("inbox.changed", map[string]any{"project": project})
}

// tellItemLocked sends items.changed with the item as the list of items answers it: with its
// hash and its comments, and nothing for one that left review. Where its file stands on disk is
// noted before the file is read, so a change after this is seen by the next look.
func (e *Engine) tellItemLocked(project, item string) {
	key := itemKey(project, item)
	delete(e.seen, key)
	var review *Item
	if row, _ := e.row(project, item); row != nil {
		if p, err := e.project(project); err == nil && row.Kind != "outer" {
			if pl, err := e.resolveLocked(p, row.Item, row.Kind); err == nil {
				if m, ok := markOf(pl); ok {
					e.seen[key] = m
				}
			}
		}
		if items, err := e.itemsLocked(true, `WHERE project = ? AND item = ?`, project, item); err == nil && len(items) == 1 {
			review = &items[0]
			if m, ok := e.seen[key]; ok {
				m.hash = review.Hash
				e.seen[key] = m
			}
		}
	}
	e.emit("items.changed", map[string]any{"project": project, "item": item, "review": review})
}

// mark is where a file stood at a look: enough to notice that it moved, without reading it, and
// the hash last told of it, to tell a real change from a touch.
type mark struct {
	size int64
	mod  time.Time
	hash string
}

func markOf(pl *place) (mark, bool) {
	st, err := os.Stat(pl.abs())
	if err != nil || !st.Mode().IsRegular() {
		return mark{}, false
	}
	return mark{size: st.Size(), mod: st.ModTime()}, true
}

// lookLocked looks at the file of every file-backed item in review and, with tell, sends
// items.changed for one that changed on disk since the last look. It reads no file that did not
// move, and one that moved (a touch, the same bytes saved again) only to see whether its bytes
// are still those told. The first look, without tell, reads each file once to note its hash. A
// file that is not there is left to the sweep, and told when it is back.
func (e *Engine) lookLocked(tell bool) {
	rows, err := e.db.Query(`SELECT project, item, kind FROM reviews WHERE kind != 'outer'`)
	if err != nil {
		return
	}
	type row struct{ project, item, kind string }
	var all []row
	for rows.Next() {
		var r row
		rows.Scan(&r.project, &r.item, &r.kind)
		all = append(all, r)
	}
	rows.Close()
	projects := map[string]*Project{}
	live := map[string]bool{}
	for _, r := range all {
		key := itemKey(r.project, r.item)
		live[key] = true
		p := projects[r.project]
		if p == nil {
			if p, err = e.project(r.project); err != nil {
				continue
			}
			projects[r.project] = p
		}
		pl, err := e.resolveLocked(p, r.item, r.kind)
		if err != nil {
			continue
		}
		m, ok := markOf(pl)
		if !ok {
			continue
		}
		old, had := e.seen[key]
		if had && old.size == m.size && old.mod.Equal(m.mod) {
			continue
		}
		if !tell || (had && old.hash != "") {
			if _, hash, err := pl.read(); err == nil {
				if !tell || hash == old.hash {
					m.hash = hash
					e.seen[key] = m
					continue
				}
			}
		}
		e.seen[key] = m
		if tell {
			e.tellItemLocked(r.project, r.item)
		}
	}
	for key := range e.seen {
		if !live[key] {
			delete(e.seen, key)
		}
	}
}

// sameAsShown reads an item's file and refuses when it is no longer what master was shown.
func sameAsShown(pl *place, hash string) ([]byte, error) {
	if pl.side == "outer" {
		return nil, nil
	}
	if hash == "" {
		return nil, invalid("hash is required: the hash of the file as master was shown it")
	}
	content, cur, err := pl.read()
	if err != nil {
		return nil, err
	}
	if cur != hash {
		return nil, changed("%s changed since it was shown: look at it again", pl.item)
	}
	return content, nil
}

// compiledPlace is where the compiled PDF of a latex item lies: the PDF of the document the source
// belongs to. Walking up from the item's own folder to the openspec folder of its worktree, it is
// the PDF of the first .tex that holds \documentclass and has a PDF of its stem beside it: the
// item itself when it is such a document, else, of several in one folder, the one that names the
// item, else the first by name (sections/02-method.tex gives main.pdf beside main.tex, one folder
// up). Where none is found it is the PDF of the item's own stem beside it, there or not.
func compiledPlace(pl *place) *place {
	own := pl.at(strings.TrimSuffix(pl.rel, path.Ext(pl.rel)) + ".pdf")
	if pl.side != "docs" {
		return own
	}
	for dir := path.Dir(pl.rel); ; dir = path.Dir(dir) {
		if doc := documentIn(pl, dir); doc != "" {
			return pl.at(strings.TrimSuffix(doc, path.Ext(doc)) + ".pdf")
		}
		if dir == docsFolder || dir == "." || dir == "/" {
			return own
		}
	}
}

// maxDocumentLook bounds how many .tex files of one folder are read to find the document, and how
// much of each.
const (
	maxDocumentLook = 64
	maxDocumentRead = 1 << 20
)

// documentIn answers the .tex of folder dir (a path in the item's worktree)
// that is a document with its PDF beside it and that the item belongs to; "" for none.
func documentIn(pl *place, dir string) string {
	entries, err := os.ReadDir(filepath.Join(pl.dir, filepath.FromSlash(dir)))
	if err != nil {
		return ""
	}
	names := map[string]bool{}
	for _, en := range entries {
		if en.Type().IsRegular() {
			names[en.Name()] = true
		}
	}
	// What a document writes to take the item in: its path from the document's folder, without
	// its ending.
	want := strings.TrimSuffix(pl.rel, path.Ext(pl.rel))
	if dir != "." {
		want = strings.TrimPrefix(want, dir+"/")
	}
	first, looked := "", 0
	for _, en := range entries { // ReadDir answers them by name
		name := en.Name()
		if !names[name] || !strings.EqualFold(path.Ext(name), ".tex") || !names[strings.TrimSuffix(name, path.Ext(name))+".pdf"] {
			continue
		}
		if looked++; looked > maxDocumentLook {
			break
		}
		rel := path.Join(dir, name)
		content, _, err := pl.at(rel).read()
		if err != nil {
			continue
		}
		if len(content) > maxDocumentRead {
			content = content[:maxDocumentRead]
		}
		text, isDoc := uncommented(content)
		if !isDoc {
			continue
		}
		if rel == pl.rel {
			return rel // the item is the document
		}
		if namesFile(text, want) {
			return rel
		}
		if first == "" {
			first = rel
		}
	}
	return first
}

// namesFile says whether a LaTeX source names the file want (a path from the source's folder,
// without its ending) in braces, however it is spelt there: with spaces around it, a leading ./,
// the .tex ending, or its folder and its name in two braces (\import{sections/}{02-method}).
func namesFile(text, want string) bool {
	folder := "" // the braces just before, when they name a folder
	for {
		open := strings.IndexByte(text, '{')
		if open < 0 {
			return false
		}
		if strings.TrimSpace(text[:open]) != "" {
			folder = "" // something stands between the two braces
		}
		text = text[open+1:]
		end := strings.IndexAny(text, "{}")
		if end < 0 {
			return false
		}
		if text[end] == '{' {
			folder = ""
			continue // braces inside braces: the inner ones are looked at by themselves
		}
		name := strings.TrimSpace(text[:end])
		text = text[end+1:]
		for _, n := range []string{name, folder + name} {
			if n = strings.TrimSuffix(path.Clean(n), ".tex"); n == want {
				return true
			}
		}
		folder = ""
		if strings.HasSuffix(name, "/") {
			folder = name
		}
	}
}

// uncommented answers a LaTeX source without its comments, and whether it holds \documentclass.
func uncommented(content []byte) (string, bool) {
	var b strings.Builder
	for _, line := range strings.Split(string(content), "\n") {
		for i := 0; i < len(line); i++ {
			if line[i] == '%' && (i == 0 || line[i-1] != '\\') {
				line = line[:i]
				break
			}
		}
		b.WriteString(line)
		b.WriteByte('\n')
	}
	text := b.String()
	return text, strings.Contains(text, `\documentclass`)
}

// keepCompiledLocked keeps, at the approval of a latex item, its compiled PDF (the PDF of the
// document it belongs to, compiledPlace) in git as the base keeps the source, and answers its
// blob; "" when none is kept. It keeps the PDF when it hashes as compiled, the PDF master was
// shown, or, with no compiled given, when it is no older than the source. It never fails the
// approval: whatever goes wrong keeps no PDF.
func (e *Engine) keepCompiledLocked(p *Project, pl *place, it *Item, compiled string) string {
	if it.Kind != "latex" || compiled == "none" {
		return ""
	}
	cpl := compiledPlace(pl)
	content, hash, err := cpl.read()
	if err != nil || checkKind(cpl, "pdf", content) != nil {
		return ""
	}
	if compiled != "" && hash != compiled {
		return ""
	}
	if compiled == "" && older(cpl.abs(), pl.abs()) {
		return ""
	}
	blob, err := gitx.Keep(cpl.store, content)
	if err != nil {
		e.cfg.Log("keep the PDF of %s in %s: %v", it.Item, p.ID, err)
		return ""
	}
	if blob != hash {
		e.dropBaseLocked(p, blob)
		return ""
	}
	return blob
}

// Items lists a project's items in review: of one kind (docs names every document kind), of one
// worktree, or all.
func (e *Engine) Items(project, kind, worktree string) ([]Item, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.project(project)
	if err != nil {
		return nil, err
	}
	where, args := `WHERE project = ?`, []any{project}
	switch {
	case kind == "docs":
		where += ` AND kind IN ` + sideKinds["docs"]
	case kind != "":
		if _, ok := Kinds[kind]; !ok {
			return nil, invalid("kind is docs, markdown, latex, pdf, image, text, code or outer; %q is none", kind)
		}
		where, args = where+` AND kind = ?`, append(args, kind)
	}
	if worktree != "" {
		if _, err := e.worktreeLocked(p, worktree); err != nil {
			return nil, err
		}
		where, args = where+` AND worktree = ?`, append(args, worktree)
	}
	e.sweepLocked(project, true)
	return e.itemsLocked(true, where, args...)
}

func (e *Engine) itemLocked(p *Project, item string) (*Item, error) {
	items, err := e.itemsLocked(true, `WHERE project = ? AND item = ?`, p.ID, item)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, notFound("%s is not in review in %s", item, p.ID)
	}
	return &items[0], nil
}

// itemsLocked reads rows, each with its comments, and with its file's hash now when asked.
func (e *Engine) itemsLocked(withHash bool, where string, args ...any) ([]Item, error) {
	rows, err := e.db.Query(`SELECT project, item, worktree, kind, state, "by", base, open, at, news, held, note, note_done, marked, decided, last, unchecked,
		COALESCE((SELECT c.hash FROM checks c WHERE c.project = reviews.project AND c.item = reviews.item), ''),
		COALESCE((SELECT c."by" FROM checks c WHERE c.project = reviews.project AND c.item = reviews.item), ''),
		COALESCE((SELECT c.at FROM checks c WHERE c.project = reviews.project AND c.item = reviews.item), '')
		FROM reviews `+where+` ORDER BY at, project, item`, args...)
	if err != nil {
		return nil, err
	}
	out := []Item{}
	for rows.Next() {
		var it Item
		if err := rows.Scan(&it.Project, &it.Item, &it.Worktree, &it.Kind, &it.State, &it.By, &it.Base, &it.Open, &it.At, &it.News, &it.Held, &it.Note, &it.NoteDone, &it.marked, &it.decided, &it.Last,
			&it.Unchecked, &it.checkHash, &it.checkBy, &it.checkAt); err != nil {
			rows.Close()
			return nil, err
		}
		it.Unchecked = it.Unchecked && it.State == "approved"
		out = append(out, it)
	}
	rows.Close()
	projects := map[string]*Project{}
	holders := map[string]map[string]*Holder{}
	for i := range out {
		it := &out[i]
		if it.Comments, err = e.commentsLocked(it.Project, it.Item); err != nil {
			return nil, err
		}
		for j := range it.Comments {
			it.Comments[j].Where = regionWhere(it, it.Comments[j].Anchor)
			if it.Comments[j].Where == "" && it.Kind == "pdf" {
				it.Comments[j].Where = sourceWhere(it.Comments[j].Anchor)
			}
		}
		e.settleSourcesLocked(it)
		// A check stands only while its checker's type is not the type of the worktree's holder.
		hs, ok := holders[it.Project]
		if !ok {
			if hs, err = e.holdersLocked(it.Project); err != nil {
				return nil, err
			}
			holders[it.Project] = hs
		}
		if h := hs[it.Worktree]; h != nil {
			it.holder = h.Client
		}
		if it.Kind == "outer" {
			it.Marked = it.marked != ""
			it.Check = it.standingCheck(it.holder)
			continue
		}
		if !withHash {
			continue
		}
		p := projects[it.Project]
		if p == nil {
			if p, err = e.project(it.Project); err != nil {
				continue
			}
			projects[it.Project] = p
		}
		if !p.There {
			continue // nothing of a project that is gone is looked at
		}
		pl, err := e.resolveLocked(p, it.Item, it.Kind)
		if err != nil {
			continue
		}
		e.factsLocked(p, pl, it)
	}
	return out, nil
}

// factsLocked fills in an item's hash and the facts that rest on its file: whether an agent marked
// it as it is now, whether it is a deletion, and whether it stands in what it is compared with.
func (e *Engine) factsLocked(p *Project, pl *place, it *Item) {
	content, hash, err := pl.read()
	if it.Hash = hash; err != nil && e.deletionLocked(p, pl, it) {
		it.Hash, it.Gone = goneHash, true
	}
	if it.Kind == "pdf" && err == nil {
		it.Paper = paperOf(pl, hash, content)
	}
	it.Marked = it.marked != "" && it.marked == it.Hash && !it.Gone
	it.Check = it.standingCheck(it.holder)
	switch {
	case it.Base != "":
		it.Baseline = true
	case approvedDeletion(it):
	default:
		_, it.Baseline = e.baselineLocked(p, pl)
	}
}

func (e *Engine) commentsLocked(project, item string) ([]Comment, error) {
	rows, err := e.db.Query(`SELECT id, kind, anchor, text, at, read, source FROM comments WHERE project = ? AND item = ? ORDER BY id`, project, item)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Comment{}
	for rows.Next() {
		var c Comment
		var anchor, source string
		if err := rows.Scan(&c.ID, &c.Kind, &anchor, &c.Text, &c.At, &c.Read, &source); err != nil {
			return nil, err
		}
		c.Source = readSource(source)
		if anchor != "" {
			c.Anchor = json.RawMessage(anchor)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// Served is a file as the hub serves it to master.
type Served struct {
	Content []byte
	Hash    string // the git blob of Content
	Kind    string // the item's kind; pdf for the compiled PDF of a latex item
	Stale   bool   // a compiled PDF that is older than the item's source
	// Compiled names, for a latex item's compiled PDF, the file it is: its path from the worktree's
	// top (the PDF of the document the source belongs to); "" where it is not known.
	Compiled string
	// Base says, for the bytes an item is compared with, what they are: approved (what master last
	// approved) or baseline (the file in what it is compared with, for a file master never
	// approved).
	Base string
	// Type is the type a picture is sent as; "" for any other file.
	Type string
}

// File answers an item's file as it is now: its bytes, their hash and its kind. With compiled,
// for a latex item, it answers its compiled PDF: the PDF of the document it belongs to.
func (e *Engine) File(project, item string, compiled bool) (content []byte, hash, kind string, err error) {
	f, err := e.Serve(project, item, compiled, false)
	if err != nil {
		return nil, "", "", err
	}
	return f.Content, f.Hash, f.Kind, nil
}

// goneFile is the refusal of a deleted item's file: 404, with the code gone.
func goneFile(item string) error {
	return &Error{Status: 404, Code: "gone", Message: item + " was deleted: it waits as a deletion; base=1 answers what it held"}
}

// Serve answers an item's file as File does. With base it answers instead the bytes master last
// approved, read from the repository that keeps them, with the base as their hash; a file master
// never approved answers the file in what it is compared with.
// With compiled and base, for a latex item, it answers the compiled PDF that was kept at master's
// approval, or, never approved, that document's PDF in what the item is compared with.
func (e *Engine) Serve(project, item string, compiled, base bool) (*Served, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return nil, err
	}
	it, pl, err := e.findRow(p, item, "")
	if err != nil {
		return nil, err
	}
	if pl.side == "outer" {
		return nil, invalid("%s is an outer thing: it has no file here; master opens %s", it.Item, it.Open)
	}
	if compiled && base {
		// The PDF beside a latex item as master approved it.
		if it.Kind != "latex" {
			return nil, invalid("compiled and base go together only for a latex item: its compiled PDF as master approved it")
		}
		if it.Base == "" && watchedPlace(pl) && !approvedDeletion(it) {
			// Never approved: its document's PDF in what it is compared with.
			cpl := compiledPlace(pl)
			blob, ok := e.baselineLocked(p, cpl)
			if !ok {
				return nil, notFound("%s was never approved, and what it is compared with holds no %s", it.Item, cpl.rel)
			}
			content, err := gitx.Object(cpl.store, blob)
			if err != nil || gitx.BlobHash(content) != blob {
				return nil, invalid("%s in what %s is compared with cannot be read from its repository", cpl.rel, it.Item)
			}
			return &Served{Content: content, Hash: blob, Kind: "pdf", Base: "baseline", Compiled: cpl.rel}, nil
		}
		if it.Base == "" {
			return nil, notFound("%s was never approved: it has no base", it.Item)
		}
		if it.Compiled == "" {
			return nil, notFound("no PDF was kept at any approval of %s", it.Item)
		}
		content, err := gitx.Blob(pl.store, it.Compiled)
		if err != nil || gitx.BlobHash(content) != it.Compiled {
			return nil, invalid("the approved PDF of %s cannot be read from its repository", it.Item)
		}
		return &Served{Content: content, Hash: it.Compiled, Kind: "pdf", Base: "approved"}, nil
	}
	if base {
		if it.Base == "" {
			if !watchedPlace(pl) || approvedDeletion(it) {
				return nil, notFound("%s was never approved: it has no base", it.Item)
			}
			blob, ok := e.baselineLocked(p, pl)
			if !ok {
				return nil, notFound("%s is new: what it is compared with does not hold it", it.Item)
			}
			content, err := gitx.Object(pl.store, blob)
			if err != nil || gitx.BlobHash(content) != blob {
				return nil, invalid("%s in what it is compared with cannot be read from its repository", it.Item)
			}
			return &Served{Content: content, Hash: blob, Kind: it.Kind, Base: "baseline", Type: pictureType(pl.rel, content)}, nil
		}
		content, err := gitx.Blob(pl.store, it.Base)
		if err != nil || gitx.BlobHash(content) != it.Base {
			return nil, invalid("the base of %s cannot be read from its repository", it.Item)
		}
		return &Served{Content: content, Hash: it.Base, Kind: it.Kind, Base: "approved", Type: pictureType(pl.rel, content)}, nil
	}
	f := &Served{Kind: it.Kind}
	if compiled {
		if it.Kind != "latex" {
			return nil, invalid("only a latex item has a compiled PDF")
		}
		source := pl.abs()
		pl = compiledPlace(pl)
		f.Kind, f.Compiled = "pdf", pl.rel
		// A PDF the hub knows as the build of its sources as they are is not stale, whatever the
		// files' times say.
		f.Stale = older(pl.abs(), source) && !e.builtLocked(p.ID, pl.wt, strings.TrimSuffix(pl.rel, path.Ext(pl.rel))+".tex")
	}
	if f.Content, f.Hash, err = pl.read(); err != nil {
		if !compiled && e.deletionLocked(p, pl, it) {
			return nil, goneFile(it.Item)
		}
		return nil, err
	}
	if compiled {
		if err := checkKind(pl, "pdf", f.Content); err != nil {
			return nil, err
		}
	}
	if it.Kind == "image" && !compiled {
		f.Type = pictureType(pl.rel, f.Content)
	}
	return f, nil
}

// older says whether the file at a was last written before the file at b.
func older(a, b string) bool {
	sa, err1 := os.Stat(a)
	sb, err2 := os.Stat(b)
	return err1 == nil && err2 == nil && sa.ModTime().Before(sb.ModTime())
}

// pictures are the files asset serves, each with the type it is sent as.
var pictures = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml"}

var schemeRule = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*:`)

// Asset answers a picture that a markdown doc links to, with the type it is sent as. The doc is a
// markdown item in review (item, <worktree>:<path>), or, with docs, a markdown file that tree
// lists: item is then its path from the openspec folder of worktree, or of the main checkout when
// worktree is empty. link is the link as the doc writes it, resolved from the doc's folder; one
// that starts with / is from the openspec folder's top. The picture lies inside the doc's worktree
// (or the main checkout) and is read with the guards of every look at a file. Whatever is no such
// picture is not found. Asset reads only: it changes nothing in the store.
func (e *Engine) Asset(project, worktree, item, link string) (content []byte, ctype string, err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return nil, "", err
	}
	var doc *place // the doc, as a file of its worktree or of the main checkout
	if it, pl, err := e.findRow(p, item, ""); err == nil && worktree == "" {
		if it.Kind != "markdown" {
			return nil, "", notFound("%s is no markdown item: only a markdown doc's pictures are served", it.Item)
		}
		doc = pl
	} else {
		var ce *Error
		if err != nil && !errors.As(err, &ce) {
			return nil, "", err
		}
		// A markdown doc that tree lists stands in for the item.
		root, err := e.docsRootLocked(p, worktree)
		if err != nil {
			return nil, "", err
		}
		listed := markdownDoc(root, item)
		if listed == nil {
			return nil, "", notFound("%s is neither a markdown item in review nor a markdown doc that tree lists", item)
		}
		doc = &place{item: item, side: "docs", wt: root.wt, dir: root.dir, rel: docsFolder + "/" + listed.rel, store: p.Repo, root: root.dir}
	}
	// A query or a fragment is no part of the file's name.
	if i := strings.IndexAny(link, "?#"); i >= 0 {
		link = link[:i]
	}
	// The link is tried as it is written, then as a browser reads it (%20 for a space).
	links := []string{link}
	if plain, err := url.PathUnescape(link); err == nil && plain != link {
		links = append(links, plain)
	}
	for _, l := range links {
		rel, ok := assetRel(doc.rel, l)
		if !ok {
			continue
		}
		ctype, ok := pictures[strings.ToLower(path.Ext(rel))]
		if !ok {
			continue
		}
		if content, _, err := doc.at(rel).read(); err == nil {
			return content, ctype, nil
		}
	}
	return nil, "", notFound("%s links to no picture %q in its worktree (.png .jpg .jpeg .gif .webp .svg)", item, link)
}

// assetRel resolves a link written in the doc at itemRel (a path from its worktree's top) to a
// path from that top. A link that starts with / is from the openspec folder's top. It refuses an
// address of another place (a scheme, //host), a path that leaves the worktree, and a path with a
// part hidden by a dot.
func assetRel(itemRel, link string) (string, bool) {
	if link == "" || strings.ContainsAny(link, "\x00\r\n") || schemeRule.MatchString(link) || strings.HasPrefix(link, "//") {
		return "", false
	}
	joined := path.Join(path.Dir(itemRel), link)
	if strings.HasPrefix(link, "/") {
		joined = path.Join(docsFolder, path.Clean("/"+strings.TrimLeft(link, "/")))
	}
	if joined == "." || joined == ".." || strings.HasPrefix(joined, "../") {
		return "", false
	}
	rel, err := cleanRel(joined)
	if err != nil {
		return "", false
	}
	// Nothing whose name starts with a dot is read, as in tree and doc.
	for _, part := range strings.Split(rel, "/") {
		if strings.HasPrefix(part, ".") {
			return "", false
		}
	}
	return rel, true
}

// Diff answers the diff between master's last approval of an item, or, for a file master never
// approved, what it is compared with, and its file now.
func (e *Engine) Diff(project, item string) (string, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return "", err
	}
	it, pl, err := e.findRow(p, item, "")
	if err != nil {
		return "", err
	}
	if pl.side == "outer" {
		return "", invalid("%s is an outer thing: it has no diff", it.Item)
	}
	// A deletion is diffed to nothing: what it held, taken away.
	content, _, err := pl.read()
	if err != nil {
		if !e.deletionLocked(p, pl, it) {
			return "", err
		}
		content = []byte{}
	}
	if err := checkRepo(pl); err != nil {
		return "", err
	}
	// A file master never approved is diffed from what it is compared with.
	from := it.Base
	if from == "" && !approvedDeletion(it) {
		from, _ = e.baselineLocked(p, pl)
		// Not every line is a change where git alone wrote the CRLF.
		if lf, changed := withLF(content); changed {
			if start, err := gitx.Object(pl.store, from); err == nil && !bytes.Contains(start, []byte("\r\n")) {
				content = lf
			}
		}
	}
	out, err := gitx.Diff(pl.store, from, content, pl.item)
	if err != nil {
		return "", invalid("%s cannot be diffed: %v", pl.item, err)
	}
	return out, nil
}

// sweepLocked drops the rows of items the watch does not look at (evidence master commented on, a
// file hidden by a dot that an agent marked) whose file has been gone for missingGrace, of one
// project or all. look says whether this look counts as one that saw the file gone.
func (e *Engine) sweepLocked(project string, look bool) {
	where, args := `WHERE kind != 'outer'`, []any{}
	if project != "" {
		where, args = where+` AND project = ?`, append(args, project)
	}
	rows, err := e.db.Query(`SELECT project, item, kind, base, compiled FROM reviews `+where, args...)
	if err != nil {
		return
	}
	type row struct {
		p  string
		it Item
	}
	var all []row
	for rows.Next() {
		var r row
		rows.Scan(&r.p, &r.it.Item, &r.it.Kind, &r.it.Base, &r.it.Compiled)
		all = append(all, r)
	}
	rows.Close()
	projects := map[string]*Project{}
	for _, r := range all {
		p := projects[r.p]
		if p == nil {
			var err error
			if p, err = e.project(r.p); err != nil {
				continue
			}
			projects[r.p] = p
		}
		if !p.There {
			continue
		}
		pl, err := e.resolveLocked(p, r.it.Item, r.it.Kind)
		if err != nil {
			continue
		}
		if watchedPlace(pl) {
			continue // the watch decides on the files it looks at
		}
		key := itemKey(p.ID, r.it.Item)
		if _, err := os.Stat(pl.abs()); !gone(err) {
			delete(e.missing, key)
			continue
		}
		since, seen := e.missing[key]
		if !seen {
			if !look {
				continue
			}
			since = time.Now()
			e.missing[key] = since
		}
		if time.Since(since) >= e.cfg.MissingGrace {
			it := r.it
			e.removeRowLocked(p, &it)
		}
	}
}

// gone says whether a look at a file found it not there: no such file, a dangling link, a folder
// on the way that became a file, or a loop of links. A file that cannot be read is not gone.
func gone(err error) bool {
	return errors.Is(err, os.ErrNotExist) || sys.NoSuchPlace(err)
}

func itemKey(project, item string) string { return "i:" + project + "\x1f" + item }
