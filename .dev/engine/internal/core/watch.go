package core

// Every changed file of every worktree waits. The hub watches the worktrees of every project
// that is there and lists every file that differs from what it is compared with: what master last
// approved of it, else the baseline, the file at the merge base of the worktree's HEAD and the
// main checkout's HEAD. Evidence takes no decision. The main checkout is never watched.

import (
	"bytes"
	"database/sql"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
)

// goneHash is the hash of a deletion: a file that was approved or stands in what it is compared
// with, gone for the grace.
const goneHash = "gone"

// evidenceNames are the folders of an OpenSpec change that hold evidence.
var evidenceNames = map[string]bool{"experiments": true, "findings": true, "records": true}

// evidencePath says whether a path from a worktree's top is evidence: everything under a folder
// experiments, findings or records of openspec/changes/<change>/ (also where the change lies
// under openspec/changes/archive/), and everything in openspec/ideas/<idea>/ but the file idea.md
// itself. openspec/experiments/ is no evidence: a record there is settled.
func evidencePath(rel string) bool {
	parts := strings.Split(rel, "/")
	if len(parts) < 4 || parts[0] != docsFolder {
		return false
	}
	switch parts[1] {
	case "changes":
		at := 2 // where the change's own name stands
		if parts[2] == "archive" {
			at = 3
		}
		return len(parts) > at+2 && evidenceNames[parts[at+1]]
	case "ideas":
		return !(len(parts) == 4 && parts[3] == "idea.md")
	}
	return false
}

// hiddenPath says whether a part of a path starts with a dot: what tree neither lists nor enters.
func hiddenPath(rel string) bool {
	for _, part := range strings.Split(rel, "/") {
		if strings.HasPrefix(part, ".") {
			return true
		}
	}
	return false
}

// isEvidence says whether an item's file is evidence: by its path as it is written, or where its
// links lead.
func isEvidence(pl *place) bool {
	if pl.side == "outer" {
		return false
	}
	if evidencePath(pl.rel) {
		return true
	}
	top, err1 := filepath.EvalSymlinks(pl.dir)
	real, err2 := filepath.EvalSymlinks(pl.abs())
	if err1 != nil || err2 != nil || !within(real, top) {
		return false
	}
	rel, _ := filepath.Rel(top, real)
	return evidencePath(filepath.ToSlash(rel))
}

// evidenceRefusal is the words for a decision on evidence.
func evidenceRefusal(item string) error {
	return invalid("%s is evidence: master reads it and decides nothing on it; link it from the doc it backs", item)
}

// watchedPlace says whether an item's file is one the watch looks at: a file of a worktree, not
// evidence, with no part hidden by a dot.
func watchedPlace(pl *place) bool {
	return pl.side != "outer" && !hiddenPath(pl.rel) && !evidencePath(pl.rel)
}

// fileGone says whether an item's file is not there: no such file, a dangling link, a folder on
// the way that became a file.
func fileGone(pl *place) bool {
	_, err := os.Stat(pl.abs())
	return gone(err)
}

// ---- kinds by what a file holds ----

// pictureFormats are the pictures reviewed, by their ending: the format's name and its type.
var pictureFormats = map[string][2]string{".png": {"PNG", "image/png"}, ".jpg": {"JPEG", "image/jpeg"},
	".jpeg": {"JPEG", "image/jpeg"}, ".gif": {"GIF", "image/gif"}, ".webp": {"WebP", "image/webp"}}

// pictureType answers the type of a picture whose ending and first bytes agree; "" otherwise.
func pictureType(rel string, content []byte) string {
	f, ok := pictureFormats[strings.ToLower(path.Ext(rel))]
	if !ok {
		return ""
	}
	var yes bool
	switch f[0] {
	case "PNG":
		yes = bytes.HasPrefix(content, []byte("\x89PNG\r\n\x1a\n"))
	case "JPEG":
		yes = bytes.HasPrefix(content, []byte{0xff, 0xd8, 0xff})
	case "GIF":
		yes = bytes.HasPrefix(content, []byte("GIF87a")) || bytes.HasPrefix(content, []byte("GIF89a"))
	case "WebP":
		yes = len(content) >= 12 && bytes.Equal(content[:4], []byte("RIFF")) && bytes.Equal(content[8:12], []byte("WEBP"))
	}
	if !yes {
		return ""
	}
	return f[1]
}

// binary says whether content is no text: a NUL byte in its first 8 KB.
func binary(content []byte) bool {
	head := content
	if len(head) > 8192 {
		head = head[:8192]
	}
	return bytes.IndexByte(head, 0) >= 0
}

// docKind answers the kind of review of a file under openspec/ by its ending and what it holds:
// markdown, latex, pdf, image or text; "" for a binary file that is none of them.
func docKind(rel string, content []byte) string {
	ext := strings.ToLower(path.Ext(rel))
	if ext == ".pdf" && bytes.HasPrefix(content, []byte("%PDF")) {
		return "pdf"
	}
	if pictureType(rel, content) != "" {
		return "image"
	}
	if binary(content) {
		return ""
	}
	switch ext {
	case ".md", ".markdown":
		return "markdown"
	case ".tex":
		return "latex"
	}
	return "text"
}

// fileKind answers the kind of a file of a worktree: docKind under openspec/ (docs), code for a
// text file anywhere else; "" for a file that is not watched.
func fileKind(docs bool, rel string, content []byte) string {
	if docs {
		return docKind(rel, content)
	}
	if binary(content) {
		return ""
	}
	return "code"
}

// textEndings are the endings tree calls text without reading the file.
var textEndings = map[string]bool{".txt": true, ".bib": true, ".yaml": true, ".yml": true, ".json": true, ".jsonl": true,
	".csv": true, ".tsv": true, ".log": true, ".py": true, ".ipynb": true, ".sh": true, ".bash": true, ".js": true,
	".mjs": true, ".cjs": true, ".ts": true, ".tsx": true, ".jsx": true, ".go": true, ".rs": true, ".c": true, ".h": true,
	".cc": true, ".cpp": true, ".hpp": true, ".cu": true, ".java": true, ".kt": true, ".r": true, ".jl": true, ".m": true,
	".sql": true, ".toml": true, ".ini": true, ".cfg": true, ".conf": true, ".xml": true, ".html": true, ".htm": true,
	".css": true, ".scss": true, ".svg": true, ".rst": true, ".org": true, ".sty": true, ".cls": true, ".bst": true,
	".bbl": true, ".lua": true, ".rb": true, ".php": true, ".swift": true, ".scala": true, ".proto": true, ".diff": true,
	".patch": true, ".env.example": true, ".gitignore": true, ".dockerfile": true, ".mk": true, ".cmake": true}

// treeType answers what tree calls a file by its ending alone.
func treeType(rel string) string {
	ext := strings.ToLower(path.Ext(rel))
	switch {
	case ext == ".md" || ext == ".markdown":
		return "markdown"
	case ext == ".tex":
		return "latex"
	case ext == ".pdf":
		return "pdf"
	case pictureFormats[ext][0] != "":
		return "image"
	case textEndings[ext]:
		return "text"
	}
	return "other"
}

// ---- what a file is compared with ----

// filesOf answers the blob of every file of a commit of the repository at store, read once per
// commit; nil when it cannot be read.
func (e *Engine) filesOf(store, commit string) map[string]string {
	key := store + "\x1f" + commit
	e.treesMu.Lock()
	files, ok := e.trees[key]
	e.treesMu.Unlock()
	if ok {
		return files
	}
	files, err := gitx.Files(store, commit)
	if err != nil {
		e.cfg.Log("read the files of %s in %s: %v", commit, store, err)
		return nil
	}
	e.treesMu.Lock()
	if len(e.trees) > 256 {
		e.trees = map[string]map[string]string{}
	}
	e.trees[key] = files
	e.treesMu.Unlock()
	return files
}

// mergeBaseLocked answers the merge base of a worktree's HEAD and the main checkout's HEAD, as the
// last look found it, or found now.
func (e *Engine) mergeBaseLocked(p *Project, pl *place) string {
	key := p.ID + "\x1f" + pl.wt
	if c, ok := e.bases[key]; ok {
		return c
	}
	c := gitx.MergeBase(p.Repo, gitx.Head(pl.dir), gitx.Head(p.Repo))
	e.bases[key] = c
	return c
}

// baselineLocked answers the blob of an item's file in its baseline, and whether the baseline has
// the file: for a watched place only.
func (e *Engine) baselineLocked(p *Project, pl *place) (string, bool) {
	if !watchedPlace(pl) {
		return "", false
	}
	var files map[string]string
	if c := e.mergeBaseLocked(p, pl); c != "" {
		files = e.filesOf(p.Repo, c)
	}
	blob, ok := files[pl.rel]
	return blob, ok
}

// approvedDeletion says that master approved an item's file being gone: the file is then compared
// with nothing, and one that comes back is new.
func approvedDeletion(it *Item) bool {
	return it != nil && it.Base == "" && it.decided == goneHash && it.Last == "approved"
}

// deletionLocked says whether an item is a deletion now: its file is gone, and the watch made it a
// deletion after the grace, or master approved or commented on it as one. A file gone for a
// shorter time is no deletion: the gap changes nothing.
func (e *Engine) deletionLocked(p *Project, pl *place, it *Item) bool {
	if it == nil || !watchedPlace(pl) || !fileGone(pl) {
		return false
	}
	return approvedDeletion(it) || (it.State == "commented" && it.decided == goneHash) || e.deleted[itemKey(p.ID, it.Item)]
}

// noteStands says that master's note on an item's approval waits to be made.
func noteStands(it *Item) bool { return it.State == "approved" && it.Note != "" && !it.NoteDone }

// ---- the watch ----

// wmark is where a watched file stood at a look and what it held: enough to read it again only
// when it moved.
type wmark struct {
	size int64
	mod  time.Time
	ino  uint64
	hash string
	lf   string // on Windows, the hash with each CRLF as LF, for a file that has one; else ""
	kind string // the kind of review its bytes give; "" for a file that is not watched
	doc  bool   // a .tex that holds \documentclass: a LaTeX document
}

// is says whether the file is the blob git holds. Git for Windows writes a checked-out file with
// CRLF by its own default, so there a file that differs in its line endings alone is unchanged.
func (m wmark) is(blob string) bool { return m.hash == blob || m.lf != "" && m.lf == blob }

// withLF answers content with each CRLF as LF on Windows, and says whether that changed it.
func withLF(content []byte) ([]byte, bool) {
	if !sys.Windows || !bytes.Contains(content, []byte("\r\n")) {
		return content, false
	}
	return bytes.ReplaceAll(content, []byte("\r\n"), []byte("\n")), true
}

// lfHash is the blob hash of what withLF answers; "" where that changes nothing.
func lfHash(content []byte) string {
	if lf, changed := withLF(content); changed {
		return gitx.BlobHash(lf)
	}
	return ""
}

// wplace is a watched worktree as one look found it.
type wplace struct {
	wt       string            // the worktree's name
	dir      string            // its folder, links resolved
	base     string            // the commit its files are compared with when master decided none
	baseline map[string]string // the blob of each file of base
	files    map[string]wmark  // the plain files there now, of a watched kind
	skip     map[string]string // the files under openspec/ that are left out, each with why (leftout.go)
	papers   []string          // the PDFs beside their LaTeX documents, each a standing item
}

// wsnap is a watched project as one look found it, read without the hub's lock.
type wsnap struct {
	project, repo string
	places        []*wplace
	worktrees     []worktree // the worktrees there now; nil when they could not be listed
	listed        bool
}

// watchOnce looks at every project that is there once: what changed on disk is listed, what came
// back to what it is compared with leaves review, a file gone for the grace is a deletion, and a
// worktree that is gone takes what it held with it. The folders are read without the hub's
// lock; the store is changed with it. A pass ends early when stop is closed.
func (e *Engine) watchOnce(stop <-chan struct{}) {
	e.watchMu.Lock()
	defer e.watchMu.Unlock()
	e.mu.Lock()
	var projects []Project
	items := map[string]map[string][]string{} // project -> worktree -> the paths of its file items
	if all, err := e.projectsLocked(); err == nil {
		for _, p := range all {
			if !p.There {
				continue
			}
			projects = append(projects, p)
			byWt := map[string][]string{}
			if rows, err := e.db.Query(`SELECT worktree, item FROM reviews WHERE project = ? AND kind != 'outer'`, p.ID); err == nil {
				for rows.Next() {
					var wt, item string
					rows.Scan(&wt, &item)
					byWt[wt] = append(byWt[wt], strings.TrimPrefix(item, wt+":"))
				}
				rows.Close()
			}
			items[p.ID] = byWt
		}
	}
	e.mu.Unlock()
	touched := map[string]bool{}
	var snaps []*wsnap
	for i := range projects {
		select {
		case <-stop:
			return
		default:
		}
		snaps = append(snaps, e.snapshot(&projects[i], touched, items[projects[i].ID]))
	}
	e.mu.Lock()
	for _, s := range snaps {
		e.reconcileLocked(s, touched)
	}
	e.mu.Unlock()
	for abs := range e.wmarks {
		if !touched[abs] {
			delete(e.wmarks, abs)
		}
	}
}

// snapshot reads a project's worktrees: the files of each, and what each is compared with when
// master decided none. A worktree that cannot be read is left out, and nothing of it changes.
func (e *Engine) snapshot(p *Project, touched map[string]bool, items map[string][]string) *wsnap {
	s := &wsnap{project: p.ID, repo: p.Repo}
	list, err := e.listWorktrees(p)
	if err != nil {
		e.sayOnce("list the worktrees of %s: %v", p.ID, err)
		return s
	}
	s.worktrees, s.listed = list, true
	main := gitx.Head(p.Repo)
	for _, w := range list {
		wp := &wplace{wt: w.Name, dir: w.Dir}
		wp.base = gitx.MergeBase(p.Repo, w.Head, main)
		if wp.baseline = e.filesOf(p.Repo, wp.base); wp.baseline == nil {
			continue
		}
		if wp.files = e.listPlace(wp, touched, items[w.Name]); wp.files != nil {
			s.places = append(s.places, wp)
		}
	}
	return s
}

// listPlace answers the watched files of a worktree: what git tracks or would track there, no part
// hidden by a dot, no evidence, plain files with one name of at most MaxFile bytes, of a watched
// kind; a PDF beside a .tex of the same name belongs to that latex item. Under openspec/, a file
// that says nothing of the content is left out (wp.skip), asked of git once for the folder's
// files, its baseline's and the items given. nil when the folder cannot be listed.
func (e *Engine) listPlace(wp *wplace, touched map[string]bool, items []string) map[string]wmark {
	names, err := gitx.Listed(wp.dir)
	if err != nil {
		return nil
	}
	there := map[string]bool{}
	var paths []string
	add := func(rel string) {
		if underDocs(rel) && !there[rel] && !hiddenPath(rel) && !evidencePath(rel) {
			there[rel] = true
			paths = append(paths, rel)
		}
	}
	for _, rel := range names {
		add(rel)
	}
	for rel := range wp.baseline {
		add(rel)
	}
	for _, rel := range items {
		if _, err := cleanRel(rel); err == nil {
			add(rel)
		}
	}
	// A build file whose .tex went with it is still that .tex's: the baseline's files count.
	wp.skip = e.leftOutOf(wp.dir, paths, func(tex string) bool { _, ok := wp.baseline[tex]; return ok || there[tex] })
	out := map[string]wmark{}
	for _, rel := range names {
		if hiddenPath(rel) || evidencePath(rel) || wp.skip[rel] != "" {
			continue
		}
		if m, ok := e.markFile(filepath.Join(wp.dir, filepath.FromSlash(rel)), rel, touched); ok && m.kind != "" {
			out[rel] = m
		}
	}
	for rel, m := range out {
		if m.kind == "pdf" && out[strings.TrimSuffix(rel, path.Ext(rel))+".tex"].kind == "latex" {
			// The PDF of a LaTeX document is open for master's comments at any time.
			if path.Ext(rel) == ".pdf" && out[strings.TrimSuffix(rel, ".pdf")+".tex"].doc {
				wp.papers = append(wp.papers, rel)
			}
			delete(out, rel)
		}
	}
	sort.Strings(wp.papers)
	if len(wp.papers) > maxDocuments {
		wp.papers = wp.papers[:maxDocuments]
	}
	return out
}

// markFile looks at one file: a plain file with one name of at most MaxFile bytes, read again only
// when it moved since the last look. ok is false for a file that is not there, or is no such file.
func (e *Engine) markFile(abs, rel string, touched map[string]bool) (wmark, bool) {
	st, err := os.Lstat(abs)
	if err != nil || !st.Mode().IsRegular() || sys.OtherNames(st) || st.Size() > MaxFile {
		return wmark{}, false
	}
	ino := sys.Inode(st)
	touched[abs] = true
	if m, ok := e.wmarks[abs]; ok && m.size == st.Size() && m.mod.Equal(st.ModTime()) && m.ino == ino {
		return m, true
	}
	f, err := os.OpenFile(abs, os.O_RDONLY|sys.NoWait|sys.NoFollow, 0)
	if err != nil {
		return wmark{}, false
	}
	defer f.Close()
	if fst, err := f.Stat(); err != nil || !fst.Mode().IsRegular() || sys.OpenOtherNames(f) {
		return wmark{}, false
	}
	content, err := io.ReadAll(io.LimitReader(f, MaxFile+1))
	if err != nil || len(content) > MaxFile {
		return wmark{}, false
	}
	m := wmark{size: st.Size(), mod: st.ModTime(), ino: ino, hash: gitx.BlobHash(content), kind: fileKind(underDocs(rel), rel, content)}
	if m.kind == "latex" {
		head := content
		if len(head) > maxDocumentRead {
			head = head[:maxDocumentRead]
		}
		_, m.doc = uncommented(head)
	}
	m.lf = lfHash(content)
	e.wmarks[abs] = m
	return m, true
}

// watchRowsLocked reads every row of a project as the watch reads it.
func (e *Engine) watchRowsLocked(project string) (map[string]*Item, error) {
	rows, err := e.db.Query(`SELECT item, worktree, kind, state, "by", base, compiled, held, note, note_done, marked, decided, last, news FROM reviews WHERE project = ?`, project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*Item{}
	for rows.Next() {
		it := &Item{Project: project}
		if err := rows.Scan(&it.Item, &it.Worktree, &it.Kind, &it.State, &it.By, &it.Base, &it.Compiled, &it.Held, &it.Note, &it.NoteDone, &it.marked, &it.decided, &it.Last, &it.News); err != nil {
			return nil, err
		}
		out[it.Item] = it
	}
	return out, rows.Err()
}

// watchPass is what one reconcile of a project changed: the items to tell, and whether the count
// of approvals waiting for Send moved.
type watchPass struct {
	told []string
	held bool
}

// reconcileLocked brings a project's items in line with what its worktrees hold now.
func (e *Engine) reconcileLocked(s *wsnap, touched map[string]bool) {
	p, err := e.project(s.project)
	if err != nil || p.Repo != s.repo || !p.There {
		return
	}
	if s.listed {
		e.keepWorktreesLocked(p.ID, s.worktrees)
	}
	rows, err := e.watchRowsLocked(p.ID)
	if err != nil {
		return
	}
	w := &watchPass{}
	visited := map[string]bool{}
	for _, wp := range s.places {
		e.bases[p.ID+"\x1f"+wp.wt] = wp.base
		cand := map[string]bool{}
		for rel, m := range wp.files {
			if blob, ok := wp.baseline[rel]; !ok || !m.is(blob) {
				cand[rel] = true
			}
		}
		for rel := range wp.baseline {
			if _, ok := wp.files[rel]; !ok {
				cand[rel] = true
			}
		}
		for item, it := range rows {
			if it.Worktree == wp.wt && it.Kind != "outer" {
				cand[strings.TrimPrefix(item, wp.wt+":")] = true
			}
		}
		names := make([]string, 0, len(cand))
		for rel := range cand {
			names = append(names, rel)
		}
		sort.Strings(names)
		for _, rel := range names {
			item := wp.wt + ":" + rel
			visited[itemKey(p.ID, item)] = true
			e.watchItemLocked(p, wp, rel, item, rows[item], w, touched)
		}
		e.standingLocked(p, wp, rows, w)
	}
	// A worktree that is gone takes what it held with it, after the grace: no deletion of files.
	if s.listed {
		there := map[string]bool{}
		for _, wt := range s.worktrees {
			there[wt.Name] = true
			delete(e.missing, "w:"+p.ID+"\x1f"+wt.Name)
			visited["w:"+p.ID+"\x1f"+wt.Name] = true
		}
		for _, wt := range e.heldWorktreesLocked(p.ID) {
			if there[wt] {
				continue
			}
			key := "w:" + p.ID + "\x1f" + wt
			visited[key] = true
			if e.graceLocked(key) {
				e.dropWorktreeLocked(p, wt)
				delete(e.missing, key)
			}
		}
	}
	// What the watch noted of a file it no longer looks at is forgotten.
	for key := range e.missing {
		if (strings.HasPrefix(key, "i:"+p.ID+"\x1f") || strings.HasPrefix(key, "w:"+p.ID+"\x1f")) && !visited[key] {
			// A row the watch does not look at keeps what the sweep noted of it.
			if _, isRow := rows[strings.TrimPrefix(key, "i:"+p.ID+"\x1f")]; !isRow || strings.HasPrefix(key, "w:") {
				delete(e.missing, key)
			}
		}
	}
	for key := range e.deleted {
		if strings.HasPrefix(key, "i:"+p.ID+"\x1f") && !visited[key] {
			delete(e.deleted, key)
		}
	}
	e.looked[p.ID] = true
	for _, item := range w.told {
		e.tellItemLocked(p.ID, item)
	}
	if len(w.told) > 0 {
		e.emit("inbox.changed", map[string]any{"project": p.ID})
	}
	if w.held {
		e.heldChangedLocked(p.ID)
	}
	e.worktreesChangedLocked(p.ID)
}

// heldWorktreesLocked answers the names of the worktrees the store holds something of.
func (e *Engine) heldWorktreesLocked(project string) []string {
	names, _ := e.names(`SELECT worktree FROM reviews WHERE project = ?1 UNION SELECT worktree FROM questions WHERE project = ?1
		UNION SELECT worktree FROM notices WHERE project = ?1 UNION SELECT worktree FROM holders WHERE project = ?1`, project)
	return names
}

// dropWorktreeLocked forgets a worktree that is gone: its items, their comments, its questions,
// its checks, its notices and its holder. The bases its items kept are let go.
func (e *Engine) dropWorktreeLocked(p *Project, wt string) {
	prefix := wt + ":"
	type row struct{ item, base, compiled string }
	var items []row
	if rows, err := e.db.Query(`SELECT item, base, compiled FROM reviews WHERE project = ? AND worktree = ?`, p.ID, wt); err == nil {
		for rows.Next() {
			var r row
			rows.Scan(&r.item, &r.base, &r.compiled)
			items = append(items, r)
		}
		rows.Close()
	}
	var questions, notices []int64
	for _, q := range []struct {
		sql string
		ids *[]int64
	}{{`SELECT id FROM questions WHERE project = ? AND worktree = ?`, &questions}, {`SELECT id FROM notices WHERE project = ? AND worktree = ?`, &notices}} {
		if rows, err := e.db.Query(q.sql, p.ID, wt); err == nil {
			for rows.Next() {
				var id int64
				rows.Scan(&id)
				*q.ids = append(*q.ids, id)
			}
			rows.Close()
		}
	}
	// Its holder goes with it; the count of its holders is kept while the hub runs, so that a
	// worktree made again under the name gives no id an agent of before still has.
	if h, err := e.holderLocked(p.ID, wt); err == nil && h != nil {
		e.goneGen[p.ID+"\x1f"+wt] = h.Gen
	}
	err := e.tx(func(tx *sql.Tx) error {
		for _, q := range []string{`DELETE FROM reviews WHERE project = ? AND worktree = ?`, `DELETE FROM questions WHERE project = ? AND worktree = ?`,
			`DELETE FROM notices WHERE project = ? AND worktree = ?`, `DELETE FROM holders WHERE project = ? AND worktree = ?`} {
			if _, err := tx.Exec(q, p.ID, wt); err != nil {
				return err
			}
		}
		for _, q := range []string{`DELETE FROM comments WHERE project = ? AND substr(item, 1, ?) = ?`, `DELETE FROM checks WHERE project = ? AND substr(item, 1, ?) = ?`} {
			if _, err := tx.Exec(q, p.ID, len(prefix), prefix); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		e.cfg.Log("forget the worktree %s of %s: %v", wt, p.ID, err)
		return
	}
	for _, r := range items {
		key := itemKey(p.ID, r.item)
		delete(e.missing, key)
		delete(e.deleted, key)
		delete(e.seen, key)
		for _, blob := range []string{r.base, r.compiled} {
			e.dropBaseLocked(p, blob)
		}
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(key)
		}
		e.emit("items.changed", map[string]any{"project": p.ID, "item": r.item, "review": nil})
	}
	for _, id := range questions {
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(questionKey(id))
		}
	}
	for _, id := range notices {
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(pickupKey(id))
		}
	}
	delete(e.bases, p.ID+"\x1f"+wt)
	e.emit("inbox.changed", map[string]any{"project": p.ID})
	if len(questions) > 0 {
		e.emit("questions.changed", map[string]any{"project": p.ID})
	}
	if len(notices) > 0 {
		e.emit("notices.changed", map[string]any{"project": p.ID})
	}
	e.heldChangedLocked(p.ID)
}

// graceLocked notes when a file was first seen gone and says whether it has been gone for the
// grace.
func (e *Engine) graceLocked(key string) bool {
	since, ok := e.missing[key]
	if !ok {
		since = time.Now()
		e.missing[key] = since
	}
	return time.Since(since) >= e.cfg.MissingGrace
}

// set changes an item's row as the watch decides it.
func (e *Engine) set(project, item, sets string, args ...any) bool {
	_, err := e.db.Exec(`UPDATE reviews SET `+sets+` WHERE project = ? AND item = ?`, append(args, project, item)...)
	if err != nil {
		e.cfg.Log("watch %s of %s: %v", item, project, err)
		return false
	}
	return true
}

// watchItemLocked brings one item in line with its file.
func (e *Engine) watchItemLocked(p *Project, wp *wplace, rel, item string, row *Item, w *watchPass, touched map[string]bool) {
	side := sideOf(rel)
	if row != nil && (Kinds[row.Kind] != side || row.State == "evidence" || row.State == "standing") {
		return // evidence, and a standing PDF (paper.go), wait for no one
	}
	if hiddenPath(rel) || evidencePath(rel) {
		return
	}
	pl := &place{item: item, side: side, wt: wp.wt, dir: wp.dir, rel: rel, store: p.Repo, root: wp.dir}
	key := itemKey(p.ID, item)
	if wp.skip[rel] != "" {
		// A file that says nothing of the content never waits: an item it had from before goes.
		delete(e.missing, key)
		delete(e.deleted, key)
		if row != nil {
			w.held = w.held || row.Held
			e.removeRowLocked(p, row)
		}
		return
	}
	tell := func() { w.told = append(w.told, item) }
	out := func() {
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(key)
		}
	}
	// What it is compared with: what master last approved, else the baseline of this look.
	ref, refOK := "", false
	switch {
	case row != nil && row.Base != "":
		ref, refOK = row.Base, true
	case approvedDeletion(row):
	default:
		ref, refOK = wp.baseline[rel]
	}
	abs := pl.abs()
	m, present := e.markFile(abs, rel, touched)
	if !present {
		if !fileGone(pl) {
			return // there, but no plain file with one name: not watched
		}
		if row == nil && !refOK {
			delete(e.missing, key)
			return
		}
		if !refOK {
			if approvedDeletion(row) || !e.graceLocked(key) {
				return
			}
			// A file in neither what master approved nor the baseline, gone: it leaves review.
			if row.Held {
				w.held = true
			}
			e.removeRowLocked(p, row)
			return
		}
		if row != nil && row.State == "needs_review" && !e.looked[p.ID] {
			// Gone and waiting when the hub started: it waited as a deletion before, or the
			// grace has passed since. It is a deletion now, and told again only if it changes.
			e.deleted[key] = true
		}
		if !e.graceLocked(key) {
			return
		}
		at := now()
		switch {
		case row == nil:
			kind := e.goneKindLocked(p, wp, rel)
			if kind == "" {
				return
			}
			if _, err := e.db.Exec(`INSERT INTO reviews (project, item, worktree, kind, state, "by", at) VALUES (?, ?, ?, ?, 'needs_review', '', ?)`, p.ID, item, wp.wt, kind, at); err != nil {
				e.cfg.Log("watch %s of %s: %v", item, p.ID, err)
				return
			}
		case row.State == "approved":
			if !e.set(p.ID, item, `state = 'needs_review', held = 0, news = 0, note = '', note_done = 0, marked = '', last = 'approved', at = ?`, at) {
				return
			}
			w.held = w.held || row.Held
		case row.State == "commented" && row.decided != goneHash:
			if !e.set(p.ID, item, `state = 'needs_review', marked = '', last = 'commented', at = ?`, at) {
				return
			}
		case row.State == "needs_review" && row.marked != "":
			e.set(p.ID, item, `marked = ''`)
		}
		if !e.deleted[key] {
			e.deleted[key] = true
			tell()
		}
		return
	}
	delete(e.missing, key)
	wasDeleted := e.deleted[key]
	delete(e.deleted, key)
	if wasDeleted {
		tell()
	}
	cur := m.hash
	changed := !refOK || !m.is(ref)
	if row == nil {
		if !changed || m.kind == "" {
			return
		}
		if m.kind == "pdf" {
			if st, err := os.Lstat(filepath.Join(wp.dir, filepath.FromSlash(strings.TrimSuffix(rel, path.Ext(rel))+".tex"))); err == nil && st.Mode().IsRegular() {
				return // the PDF of a latex item
			}
		}
		var other int
		e.db.QueryRow(`SELECT count(*) FROM reviews WHERE project = ? AND item = ?`, p.ID, item).Scan(&other)
		if other > 0 {
			return // one item, one name: the name is in review on another side
		}
		if _, err := e.db.Exec(`INSERT INTO reviews (project, item, worktree, kind, state, "by", at) VALUES (?, ?, ?, ?, 'needs_review', '', ?)`, p.ID, item, wp.wt, m.kind, now()); err != nil {
			e.cfg.Log("watch %s of %s: %v", item, p.ID, err)
			return
		}
		tell()
		return
	}
	switch row.State {
	case "needs_review":
		markedNow := row.marked != "" && row.marked == cur
		switch {
		case !changed && !markedNow && row.Base != "":
			// Again what master approved: it is approved again, and nothing is told to agents.
			if e.set(p.ID, item, `state = 'approved', held = 0, news = 0, marked = '', last = 'approved', at = ?`, now()) {
				out()
				tell()
			}
		case !changed && !markedNow:
			// Again what it is compared with: nothing for master to decide.
			e.removeRowLocked(p, row)
		case row.marked != "" && !markedNow:
			// No agent put it in review since it changed. The look told the change, and an item
			// says marked only while its file is the one marked: nothing more is told.
			e.set(p.ID, item, `marked = ''`)
		}
	case "approved":
		if !changed || (noteStands(row) && !approvedDeletion(row)) {
			return
		}
		if e.set(p.ID, item, `state = 'needs_review', held = 0, news = 0, marked = '', last = 'approved', at = ?`, now()) {
			w.held = w.held || row.Held
			tell()
		}
	case "commented":
		if cur == row.decided {
			return
		}
		if e.set(p.ID, item, `state = 'needs_review', marked = '', last = 'commented', at = ?`, now()) {
			tell()
		}
	}
}

// goneKindLocked answers the kind of a deleted file of the baseline: by its ending, or, for an
// ending that says nothing, by its bytes in the baseline; "" for a file that is not watched.
func (e *Engine) goneKindLocked(p *Project, wp *wplace, rel string) string {
	docs := underDocs(rel)
	ext := strings.ToLower(path.Ext(rel))
	if docs {
		switch {
		case ext == ".md" || ext == ".markdown":
			return "markdown"
		case ext == ".tex":
			return "latex"
		case ext == ".pdf":
			stem := strings.TrimSuffix(rel, path.Ext(rel))
			if _, ok := wp.baseline[stem+".tex"]; ok {
				return ""
			}
			if st, err := os.Lstat(filepath.Join(wp.dir, filepath.FromSlash(stem+".tex"))); err == nil && st.Mode().IsRegular() {
				return ""
			}
		}
	}
	content, err := gitx.Object(p.Repo, wp.baseline[rel])
	if err != nil {
		return ""
	}
	return fileKind(docs, rel, content)
}

// mayTakeOutLocked refuses to take an item out of review (need: false) where master has something
// to decide on it: its file differs from what it would be compared with without its row, the
// baseline, or it is a deletion of a file the baseline holds or master approved.
func (e *Engine) mayTakeOutLocked(p *Project, pl *place, it *Item) error {
	blob, inBase := e.baselineLocked(p, pl)
	content, cur, err := pl.read()
	if err != nil {
		if !fileGone(pl) || !(inBase || (it.Base != "" && !approvedDeletion(it))) {
			return nil
		}
		return conflict("%s was deleted: master decides on the deletion; every changed file waits for master", pl.item)
	}
	if inBase && (cur == blob || lfHash(content) == blob) {
		return nil
	}
	switch {
	case it.Base != "" && cur == it.Base:
		return conflict("%s is as master approved it, which is not where it started: the approval stays, as what the file is compared with", pl.item)
	case it.Base != "":
		return conflict("%s differs from what master last approved: every changed file waits for master", pl.item)
	}
	return conflict("%s differs from where it started (the start of its worktree's branch): every changed file waits for master", pl.item)
}
