package core

import (
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"hub/internal/sys"
)

// docExts are the endings the vault lists and serves beside pictures, each with the kind its bytes
// are checked as: text, or a PDF.
var docExts = map[string]string{".md": "markdown", ".markdown": "markdown", ".tex": "markdown", ".bib": "markdown",
	".txt": "markdown", ".yaml": "markdown", ".yml": "markdown", ".pdf": "pdf"}

// The bounds of one walk of an openspec folder; vars, so that a test can lower them.
var (
	maxTreeFiles = 5000
	maxTreeWalk  = 50000
	maxTreeDepth = 32
)

// TreeFile is one file of an openspec folder as tree lists it, its path from that folder.
type TreeFile struct {
	Path       string `json:"path"`
	Size       int64  `json:"size"`
	ModifiedAt string `json:"modified_at"`
	// Type is what the file is by its ending: markdown, latex, pdf, image, text or other; Evidence
	// says it is evidence. The vault's tree says neither.
	Type     string `json:"type,omitempty"`
	Evidence bool   `json:"evidence,omitempty"`
}

// Tree is an openspec folder as master reads it: the files the page shows, not items. Worktree
// names the worktree it is of; empty for the main checkout, what is merged. Docs is the folder.
type Tree struct {
	Project   string     `json:"project"`
	Worktree  string     `json:"worktree"`
	Docs      string     `json:"docs"`
	Exists    bool       `json:"exists"`
	Truncated bool       `json:"truncated"`
	Files     []TreeFile `json:"files"`
}

// docsRoot is a checkout whose openspec folder tree and doc read: a worktree, or the main checkout.
type docsRoot struct {
	wt   string // the worktree's name; "" for the main checkout
	dir  string // the checkout's folder
	docs string // its openspec folder
	repo string // the project's repository
}

// docsRootLocked answers the checkout tree and doc read: the worktree named, or the main checkout
// when none is.
func (e *Engine) docsRootLocked(p *Project, worktree string) (*docsRoot, error) {
	if worktree == "" {
		return &docsRoot{dir: p.Repo, docs: p.Docs, repo: p.Repo}, nil
	}
	w, err := e.worktreeLocked(p, worktree)
	if err != nil {
		return nil, err
	}
	return &docsRoot{wt: w.Name, dir: w.Dir, docs: filepath.Join(w.Dir, docsFolder), repo: p.Repo}, nil
}

// docsRoot answers a project's checkout under the hub's lock, and only that.
func (e *Engine) docsRoot(project, worktree string) (*Project, *docsRoot, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.project(project)
	if err != nil {
		return nil, nil, err
	}
	if !p.There && worktree != "" {
		return nil, nil, notFound("project %q is gone: it has no worktrees", project)
	}
	root, err := e.docsRootLocked(p, worktree)
	return p, root, err
}

// Tree lists every plain file of an openspec folder, by path, each with its type and whether it is
// evidence: the main checkout's folder, what is merged, or with worktree that worktree's as it is
// now. A file that says nothing of the content (a LaTeX build file, a paper.yaml, OpenSpec's
// config.yaml, a file under openspec/schemas/, a file git ignores) is not listed. Nothing whose name starts with a dot is listed
// or entered, no link (symbolic, or a file with other names) is listed or followed, and the walk
// stops at its bounds, saying so. It reads names and sizes only: no file is opened, and nothing is kept.
func (e *Engine) Tree(project, worktree string) (*Tree, error) {
	p, r, err := e.docsRoot(project, worktree)
	if err != nil {
		return nil, err
	}
	t := &Tree{Project: p.ID, Worktree: r.wt, Docs: r.docs, Files: []TreeFile{}}
	if st, err := os.Lstat(r.docs); err != nil || !st.IsDir() {
		return t, nil
	}
	root, err := os.OpenRoot(r.docs)
	if err != nil {
		return nil, invalid("the openspec folder of %s cannot be read: %v", p.ID, err)
	}
	defer root.Close()
	t.Exists = true
	looked := 0
	err = fs.WalkDir(root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if name == "." {
			return err // the folder itself cannot be read: said
		}
		if err != nil {
			return nil // a folder inside that cannot be read is left out
		}
		if looked++; looked > maxTreeWalk {
			t.Truncated = true
			return fs.SkipAll
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if strings.Count(name, "/")+1 > maxTreeDepth {
				t.Truncated = true
				return fs.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil // a link, a pipe or a device
		}
		info, err := d.Info()
		if err != nil {
			return nil // gone since the folder was read
		}
		if sys.OtherNamesAt(filepath.Join(r.docs, filepath.FromSlash(name)), info) {
			return nil // a hard link: a second name of a file that may lie elsewhere
		}
		t.Files = append(t.Files, TreeFile{Path: name, Size: info.Size(), ModifiedAt: info.ModTime().UTC().Format("2006-01-02T15:04:05.000Z"),
			Type: treeType(name), Evidence: evidencePath(docsFolder + "/" + name)})
		return nil
	})
	if err != nil {
		return nil, invalid("the openspec folder of %s cannot be read: %v", p.ID, err)
	}
	// A file that says nothing of the content is not listed: asked of git once for all of them.
	there := map[string]bool{}
	paths := make([]string, len(t.Files))
	for i, f := range t.Files {
		paths[i] = docsFolder + "/" + f.Path
		there[paths[i]] = true
	}
	if skip := e.leftOutOf(r.dir, paths, func(tex string) bool { return there[tex] }); len(skip) > 0 {
		kept := t.Files[:0]
		for i, f := range t.Files {
			if skip[paths[i]] == "" {
				kept = append(kept, f)
			}
		}
		t.Files = kept
	}
	sort.Slice(t.Files, func(i, j int) bool { return t.Files[i].Path < t.Files[j].Path })
	if len(t.Files) > maxTreeFiles {
		t.Files, t.Truncated = t.Files[:maxTreeFiles], true
	}
	return t, nil
}

// Doc answers one file that tree lists, in review or not, as it is now: its bytes, their hash, and
// kind text, pdf or image (with the type a picture is sent as). rel is its path from the openspec
// folder of worktree, or of the main checkout when worktree is empty. It is read with the guards
// of every look at a file; nothing is kept. Any other binary file is refused.
func (e *Engine) Doc(project, worktree, rel string) (*Served, error) {
	_, r, err := e.docsRoot(project, worktree)
	if err != nil {
		return nil, err
	}
	pl, err := docPlace(r, rel)
	if err != nil {
		return nil, err
	}
	content, hash, err := pl.read()
	if err != nil {
		return nil, err
	}
	ext := strings.ToLower(path.Ext(pl.rel))
	kind := "text"
	switch {
	case ext == ".pdf":
		kind = "pdf"
	case pictureFormats[ext][0] != "":
		kind = "image"
	}
	if err := checkKind(pl, kind, content); err != nil {
		return nil, err
	}
	f := &Served{Content: content, Hash: hash, Kind: kind}
	if kind == "image" {
		f.Type = pictureType(pl.rel, content)
	}
	return f, nil
}

// docPlace checks a path of an openspec folder as tree lists it: a plain path, no part hidden by a
// dot, and no link on the way. It checks the path only; a file that is not there, and a file with
// other names (a hard link), are left to place.read.
func docPlace(r *docsRoot, rel string) (*place, error) {
	clean, err := cleanRel(rel)
	if err != nil {
		return nil, err
	}
	for _, part := range strings.Split(clean, "/") {
		if strings.HasPrefix(part, ".") {
			return nil, notFound("%s is hidden: no file or folder whose name starts with a dot is read", clean)
		}
	}
	if st, err := os.Lstat(r.docs); err == nil && !st.IsDir() {
		return nil, notFound("%s is reached through a link: the tree lists no link", clean)
	}
	pl := &place{item: clean, side: "docs", wt: r.wt, dir: r.docs, rel: clean, store: r.repo, root: r.docs, oneName: true}
	realDocs, err1 := filepath.EvalSymlinks(r.docs)
	real, err2 := filepath.EvalSymlinks(pl.abs())
	if err1 == nil && err2 == nil && real != filepath.Join(realDocs, filepath.FromSlash(clean)) {
		return nil, notFound("%s is reached through a link: the tree lists no link", clean)
	}
	return pl, nil
}

// markdownDoc answers the place of a markdown doc of an openspec folder, as tree lists it and as a
// plain file there with one name; nil for anything else.
func markdownDoc(r *docsRoot, item string) *place {
	pl, err := docPlace(r, item)
	if err != nil {
		return nil
	}
	if ext := strings.ToLower(path.Ext(pl.rel)); ext != ".md" && ext != ".markdown" {
		return nil
	}
	if st, err := os.Lstat(pl.abs()); err != nil || !st.Mode().IsRegular() || sys.OtherNamesAt(pl.abs(), st) {
		return nil
	}
	return pl
}
