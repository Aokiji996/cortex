package core

import (
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
)

// The vault is the folder of master's notes (by default <workspace>/00-brain). The hub reads
// its folders for the page, read only, with the guards of tree and doc, and knows nothing of its
// layout: the page names the folder it shows. Its one write is the box of a task-list line
// (tick.go).

// VaultDir is a folder of the vault, named from the vault's top, with the folder that holds it.
type VaultDir struct {
	Path   string `json:"path"`
	Parent string `json:"parent"`
}

// VaultTree is a folder of the vault as the page reads it: every folder under it and every plain
// file whose ending is one of tree's or a picture's, named from the vault's top.
type VaultTree struct {
	Root      string     `json:"root"`
	Vault     string     `json:"vault"`
	Exists    bool       `json:"exists"`
	Truncated bool       `json:"truncated"`
	Dirs      []VaultDir `json:"dirs"`
	Files     []TreeFile `json:"files"`
}

// VaultServed is one file of the vault as doc serves it: its bytes, their hash, its type.
type VaultServed struct {
	Content []byte
	Hash    string
	Type    string
}

// vaultEvery is how often the folders the page asked for are walked again; vaultKeep is how long
// a folder is watched after the page last asked for it. Vars, so that a test can lower them.
var (
	vaultEvery = 5 * time.Second
	vaultKeep  = 10 * time.Minute
)

// vaultWatch is a folder the page asked for: when it last asked, and its listing at the last look.
type vaultWatch struct {
	asked time.Time
	sig   string
}

// Vault answers the vault's folder, as the hub was started with it.
func (e *Engine) Vault() string { return e.cfg.Vault }

// vaultThere refuses everything of the vault when its folder is not there.
func (e *Engine) vaultThere() error {
	if e.cfg.Vault == "" {
		return conflict("no vault: the hub was started without one")
	}
	if st, err := os.Stat(e.cfg.Vault); err != nil || !st.IsDir() {
		return conflict("no vault at %s", e.cfg.Vault)
	}
	return nil
}

// vaultRoot checks a folder of the vault as the page names it: from the vault's top, one or more
// names, none empty, . or .., or starting with a dot.
func vaultRoot(root string) ([]string, error) {
	bad := invalid("a vault folder is named from the vault's top, with no hidden or empty part: %q is not", root)
	if root == "" || strings.ContainsAny(root, "\x00\r\n") {
		return nil, bad
	}
	parts := strings.Split(root, "/")
	for _, p := range parts {
		if p == "" || strings.HasPrefix(p, ".") {
			return nil, bad
		}
	}
	return parts, nil
}

// pinDir opens the folder name inside top, refusing a link or anything but a folder, and making
// sure the folder opened is the one looked at: a link put in its place meanwhile is never entered.
func pinDir(top *os.Root, name string) (*os.Root, error) {
	expected, err := top.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !expected.IsDir() {
		if expected.Mode()&fs.ModeSymlink != 0 {
			return nil, errVaultLink
		}
		return nil, fs.ErrNotExist
	}
	root, err := top.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	actual, err := root.Stat(".")
	if err != nil || !os.SameFile(expected, actual) {
		root.Close()
		return nil, errVaultLink
	}
	return root, nil
}

var errVaultLink = errors.New("reached through a link")

// openVaultDir opens a folder of the vault by its parts, following no link on the way.
func (e *Engine) openVaultDir(parts []string) (*os.Root, error) {
	dir, err := os.OpenRoot(e.cfg.Vault)
	if err != nil {
		return nil, err
	}
	for _, name := range parts {
		child, err := pinDir(dir, name)
		dir.Close()
		if err != nil {
			return nil, err
		}
		dir = child
	}
	return dir, nil
}

// VaultTree lists a folder of the vault; an empty root is the vault's top. Nothing whose name starts with a dot is listed or entered,
// no link (symbolic, or a file with other names) is listed or followed, and the walk stops at
// tree's bounds, saying so. The folder is watched for ten minutes from this call: a change of its
// listing is told on the stream (vault.changed).
func (e *Engine) VaultTree(root string) (*VaultTree, error) {
	var parts []string
	if root != "" {
		var err error
		if parts, err = vaultRoot(root); err != nil {
			return nil, err
		}
	}
	if err := e.vaultThere(); err != nil {
		return nil, err
	}
	t, err := e.walkVault(root, parts)
	if err != nil {
		return nil, err
	}
	e.vaultMu.Lock()
	if w, ok := e.vaultWatched[root]; ok {
		w.asked = time.Now()
	} else {
		e.vaultWatched[root] = &vaultWatch{asked: time.Now(), sig: t.sig()}
	}
	e.vaultMu.Unlock()
	return t, nil
}

// walkVault walks one folder of the vault. It reads names and sizes only: no file is opened.
func (e *Engine) walkVault(root string, parts []string) (*VaultTree, error) {
	t := &VaultTree{Root: root, Vault: filepath.Base(e.cfg.Vault), Dirs: []VaultDir{}, Files: []TreeFile{}}
	dir, err := e.openVaultDir(parts)
	if err != nil {
		return t, nil // not there, no folder, or reached through a link: exists is false
	}
	defer dir.Close()
	t.Exists = true
	looked := 0
	err = fs.WalkDir(dir.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if name == "." {
			return err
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
		full := name
		if root != "" {
			full = root + "/" + name
		}
		if d.IsDir() {
			if strings.Count(name, "/")+1 > maxTreeDepth {
				t.Truncated = true
				return fs.SkipDir
			}
			parent := path.Dir(full)
			if parent == "." {
				parent = "" // the vault's top
			}
			t.Dirs = append(t.Dirs, VaultDir{Path: full, Parent: parent})
			return nil
		}
		if !d.Type().IsRegular() {
			return nil // a link, a pipe or a device
		}
		ext := strings.ToLower(path.Ext(name))
		if _, ok := docExts[ext]; !ok {
			if _, ok := pictures[ext]; !ok {
				return nil
			}
		}
		info, err := d.Info()
		if err != nil || sys.OtherNamesAt(filepath.Join(e.cfg.Vault, filepath.FromSlash(full)), info) {
			return nil // gone since the folder was read, or a hard link
		}
		t.Files = append(t.Files, TreeFile{Path: full, Size: info.Size(), ModifiedAt: info.ModTime().UTC().Format("2006-01-02T15:04:05.000Z")})
		return nil
	})
	if err != nil {
		return nil, invalid("%s cannot be read: %v", root, err)
	}
	sort.Slice(t.Dirs, func(i, j int) bool { return t.Dirs[i].Path < t.Dirs[j].Path })
	sort.Slice(t.Files, func(i, j int) bool { return t.Files[i].Path < t.Files[j].Path })
	if len(t.Files) > maxTreeFiles {
		t.Files, t.Truncated = t.Files[:maxTreeFiles], true
	}
	return t, nil
}

// sig is a listing as the watch compares it: its folders and its files' paths, sizes and times.
func (t *VaultTree) sig() string {
	h := sha1.New()
	fmt.Fprintf(h, "%v %v\n", t.Exists, t.Truncated)
	for _, d := range t.Dirs {
		fmt.Fprintf(h, "d %s\n", d.Path)
	}
	for _, f := range t.Files {
		fmt.Fprintf(h, "f %s %d %s\n", f.Path, f.Size, f.ModifiedAt)
	}
	return hex.EncodeToString(h.Sum(nil))
}

// vaultTick walks again, every few seconds, each folder the page asked for in the last ten
// minutes, and tells the stream of each whose listing changed.
func (e *Engine) vaultTick() {
	defer close(e.vaultDone)
	t := time.NewTicker(vaultEvery)
	defer t.Stop()
	for {
		select {
		case <-e.stop:
			return
		case <-t.C:
			e.vaultLook()
		}
	}
}

// vaultLook is one pass of the watch. A tick waits for it, so that one change is told once.
func (e *Engine) vaultLook() {
	e.vaultWalkMu.Lock()
	defer e.vaultWalkMu.Unlock()
	e.vaultMu.Lock()
	roots := []string{}
	for root, w := range e.vaultWatched {
		if time.Since(w.asked) > vaultKeep {
			delete(e.vaultWatched, root)
			continue
		}
		roots = append(roots, root)
	}
	e.vaultMu.Unlock()
	sort.Strings(roots)
	var changed []string
	for _, root := range roots {
		parts, _ := vaultRoot(root)
		if e.vaultThere() != nil {
			return
		}
		t, err := e.walkVault(root, parts)
		if err != nil {
			continue
		}
		sig := t.sig()
		e.vaultMu.Lock()
		if w, ok := e.vaultWatched[root]; ok && w.sig != sig {
			w.sig = sig
			changed = append(changed, root)
		}
		e.vaultMu.Unlock()
	}
	if len(changed) == 0 {
		return
	}
	e.mu.Lock()
	for _, root := range changed {
		e.emit("vault.changed", map[string]any{"root": root})
	}
	e.mu.Unlock()
}

// VaultDoc answers one file that vault/tree of some folder would list: its bytes, their hash and
// its type. Anything else is not found.
func (e *Engine) VaultDoc(rel string) (*VaultServed, error) {
	if err := e.vaultThere(); err != nil {
		return nil, err
	}
	none := notFound("no file %q in the vault", rel)
	parts, err := vaultRoot(rel)
	if err != nil || len(parts) < 2 {
		return nil, none
	}
	ext := strings.ToLower(path.Ext(rel))
	ctype, kind := pictures[ext], docExts[ext]
	if ctype == "" && kind == "" {
		return nil, none
	}
	f, _, err := e.openVaultFile(parts, false)
	if err != nil {
		return nil, none
	}
	defer f.Close()
	content, err := io.ReadAll(io.LimitReader(f, MaxFile+1))
	if err != nil || len(content) > MaxFile {
		return nil, none
	}
	if ctype == "" {
		if err := checkKind(&place{item: rel, rel: rel}, kind, content); err != nil {
			return nil, none
		}
		ctype = "text/plain; charset=utf-8"
		if kind == "pdf" {
			ctype = "application/pdf"
		}
	}
	return &VaultServed{Content: content, Hash: gitx.BlobHash(content), Type: ctype}, nil
}

// openVaultFile opens a plain file of the vault by its parts, following no link on the way and
// refusing a file with other names; with write, for reading and writing, refusing a read-only
// file. It answers the file and its name as the page gave it, or a refusal that says why.
func (e *Engine) openVaultFile(parts []string, write bool) (*os.File, os.FileInfo, error) {
	rel := strings.Join(parts, "/")
	dir, err := e.openVaultDir(parts[:len(parts)-1])
	if err != nil {
		if errors.Is(err, errVaultLink) {
			return nil, nil, conflict("%s is reached through a link: only a plain file of the vault is written", rel)
		}
		return nil, nil, notFound("no file %q in the vault", rel)
	}
	defer dir.Close()
	name := parts[len(parts)-1]
	entry, err := dir.Lstat(name)
	if err != nil {
		return nil, nil, notFound("no file %q in the vault", rel)
	}
	if entry.Mode()&fs.ModeSymlink != 0 {
		return nil, nil, conflict("%s is a link: only a plain file of the vault is written", rel)
	}
	if !entry.Mode().IsRegular() {
		return nil, nil, notFound("no file %q in the vault", rel)
	}
	if sys.OtherNames(entry) {
		return nil, nil, conflict("%s has other names (a hard link): only a file of one name is written", rel)
	}
	if entry.Size() > MaxFile {
		return nil, nil, conflict("%s is larger than %d MB", rel, MaxFile>>20)
	}
	flag := os.O_RDONLY
	if write {
		if entry.Mode().Perm()&0o222 == 0 {
			return nil, nil, conflict("%s is read-only", rel)
		}
		flag = os.O_RDWR
	}
	f, err := dir.OpenFile(name, flag|sys.NoWait|sys.NoFollow, 0)
	if err != nil {
		if write && errors.Is(err, fs.ErrPermission) {
			return nil, nil, conflict("%s is read-only", rel)
		}
		return nil, nil, notFound("no file %q in the vault", rel)
	}
	if sys.OpenOtherNames(f) { // Windows tells it of an open file only
		f.Close()
		return nil, nil, conflict("%s has other names (a hard link): only a file of one name is written", rel)
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(entry, info) {
		f.Close()
		return nil, nil, conflict("%s changed while it was opened: it is read again", rel)
	}
	return f, info, nil
}
