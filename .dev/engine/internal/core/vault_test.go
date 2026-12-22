package core

// Tests of the vault read for the page: a folder's listing with its guards and bounds, one file
// served, and the watch that tells the stream of a folder whose listing changed. The vault is no
// project: nothing in it is an item, and its link to a project's openspec folder is not followed.
// Every top-level name starts with vt or TestVault.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/gitx"
)

// vtOpen is a hub with a vault in a temporary folder.
func vtOpen(t *testing.T) (*Engine, string) {
	t.Helper()
	vault := filepath.Join(t.TempDir(), "00-brain")
	if err := os.MkdirAll(vault, 0o755); err != nil {
		t.Fatal(err)
	}
	return fxOpen(t, Config{Vault: vault}), vault
}

func vtWrite(t *testing.T, vault, rel string, content []byte) string {
	t.Helper()
	p := filepath.Join(vault, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	// Put there whole, as Obsidian and the scripts do: a look between the file's making and its
	// writing would see two changes.
	whole := filepath.Join(t.TempDir(), "whole")
	if err := os.WriteFile(whole, content, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(whole, p); err != nil {
		t.Fatal(err)
	}
	return p
}

func vtPaths(tr *VaultTree) (dirs, files []string) {
	for _, d := range tr.Dirs {
		dirs = append(dirs, d.Path+"<"+d.Parent)
	}
	for _, f := range tr.Files {
		files = append(files, f.Path)
	}
	return
}

var vtPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

func TestVaultTreeListsAFolder(t *testing.T) {
	e, vault := vtOpen(t)
	outside := t.TempDir()
	vtWrite(t, outside, "secret.md", []byte("secret\n"))
	vtWrite(t, vault, "05-math/topics.md", []byte("# Topics\n"))
	vtWrite(t, vault, "05-math/3D Gaussian Splatting.md", []byte("# 3DGS\n"))
	vtWrite(t, vault, "05-math/figs/plot.png", vtPNG)
	vtWrite(t, vault, "05-math/figs/plot.svg", []byte("<svg/>"))
	vtWrite(t, vault, "05-math/paper.pdf", []byte("%PDF-1.4\n"))
	vtWrite(t, vault, "05-math/code.py", []byte("x = 1\n"))
	vtWrite(t, vault, "05-math/.hidden.md", []byte("h\n"))
	vtWrite(t, vault, "05-math/.obsidian/app.md", []byte("h\n"))
	vtWrite(t, vault, "02-papers/other.md", []byte("o\n"))
	os.MkdirAll(filepath.Join(vault, "05-math", "empty"), 0o755)
	os.Symlink(filepath.Join(outside, "secret.md"), filepath.Join(vault, "05-math", "link.md"))
	os.Symlink(outside, filepath.Join(vault, "05-math", "linked"))
	os.Link(filepath.Join(outside, "secret.md"), filepath.Join(vault, "05-math", "hard.md"))
	tr, err := e.VaultTree("05-math")
	if err != nil {
		t.Fatal(err)
	}
	if tr.Root != "05-math" || tr.Vault != "00-brain" || !tr.Exists || tr.Truncated {
		t.Fatalf("the tree: %+v", tr)
	}
	dirs, files := vtPaths(tr)
	if got := strings.Join(dirs, ","); got != "05-math/empty<05-math,05-math/figs<05-math" {
		t.Errorf("folders: %s", got)
	}
	if got := strings.Join(files, ","); got != "05-math/3D Gaussian Splatting.md,05-math/figs/plot.png,05-math/figs/plot.svg,05-math/paper.pdf,05-math/topics.md" {
		t.Errorf("files: %s", got)
	}
	for _, f := range tr.Files {
		if f.Path == "05-math/topics.md" && (f.Size != 9 || f.ModifiedAt == "") {
			t.Errorf("topics.md listed as %+v", f)
		}
	}
	// A deeper folder is named from the vault's top too.
	tr, err = e.VaultTree("05-math/figs")
	if err != nil || !tr.Exists || len(tr.Files) != 2 || tr.Files[0].Path != "05-math/figs/plot.png" || len(tr.Dirs) != 0 {
		t.Errorf("05-math/figs: %+v, %v", tr, err)
	}
	// A folder that is not there, or that is a link or a file, is not there.
	for _, root := range []string{"04-learn", "05-math/linked", "05-math/topics.md", "05-math/nothing/deeper"} {
		tr, err := e.VaultTree(root)
		if err != nil || tr.Exists || len(tr.Files) != 0 || len(tr.Dirs) != 0 {
			t.Errorf("%s: %+v, %v", root, tr, err)
		}
	}
	none, _ := e.VaultTree("04-learn")
	b, _ := json.Marshal(none)
	if !strings.Contains(string(b), `"dirs":[]`) || !strings.Contains(string(b), `"files":[]`) || !strings.Contains(string(b), `"exists":false`) {
		t.Errorf("a folder not there as JSON: %s", b)
	}
}

func TestVaultRootsRefused(t *testing.T) {
	e, _ := vtOpen(t)
	for _, root := range []string{".", "..", ".obsidian", "05-math/.git", "a/../b", "a//b", "/etc", "05-math/", "./05-math", "a\nb"} {
		_, err := e.VaultTree(root)
		addWantWords(t, "root "+root, err, http.StatusBadRequest, "a vault folder is named from the vault's top, with no hidden or empty part")
	}
}

// An empty root is the vault's top: every folder and file under it, named from the top, a folder
// at the top with the top ("") as its parent.
func TestVaultTopIsTheEmptyRoot(t *testing.T) {
	e, vault := vtOpen(t)
	rvWrite(t, filepath.Join(vault, "05-math", "topics.md"), "# topics\n")
	rvWrite(t, filepath.Join(vault, "top.md"), "# top\n")
	rvWrite(t, filepath.Join(vault, ".obsidian", "app.json"), "{}\n")
	tr, err := e.VaultTree("")
	if err != nil || !tr.Exists || tr.Root != "" {
		t.Fatalf("the vault's top: %+v, %v", tr, err)
	}
	dirs, files := map[string]string{}, map[string]bool{}
	for _, d := range tr.Dirs {
		dirs[d.Path] = d.Parent
	}
	for _, f := range tr.Files {
		files[f.Path] = true
	}
	if parent, ok := dirs["05-math"]; !ok || parent != "" {
		t.Errorf("the folders of the top: %v, want 05-math with the top as its parent", dirs)
	}
	if !files["top.md"] || !files["05-math/topics.md"] || files[".obsidian/app.json"] {
		t.Errorf("the files of the top: %v", files)
	}
	for path := range dirs {
		if strings.HasPrefix(path, "/") || strings.HasPrefix(path, ".") {
			t.Errorf("a folder of the top is named %q", path)
		}
	}
}

func TestVaultNotThere(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "00-brain")
	e := fxOpen(t, Config{Vault: missing})
	_, err := e.VaultTree("05-math")
	addWantWords(t, "tree", err, http.StatusConflict, "no vault at "+missing)
	_, err = e.VaultDoc("05-math/a.md")
	addWantWords(t, "doc", err, http.StatusConflict, "no vault at "+missing)
	_, err = e.Tick(TickIn{Path: "04-learn/index.md", Line: 1, Was: ptr("- [ ] a"), Checked: ptr(true)})
	addWantWords(t, "tick", err, http.StatusConflict, "no vault at "+missing)
	// A hub without a vault refuses alike.
	e2 := fxOpen(t, Config{})
	_, err = e2.VaultTree("05-math")
	dlvWantStatus(t, "tree with no vault", err, http.StatusConflict)
}

func TestVaultTreeBounds(t *testing.T) {
	e, vault := vtOpen(t)
	for i := 0; i < 5; i++ {
		vtWrite(t, vault, "05-math/f"+string(rune('a'+i))+".md", []byte("x\n"))
	}
	old := maxTreeFiles
	maxTreeFiles = 3
	defer func() { maxTreeFiles = old }()
	tr, err := e.VaultTree("05-math")
	if err != nil || !tr.Truncated || len(tr.Files) != 3 {
		t.Fatalf("past 3 files: truncated %v, %d files, %v", tr.Truncated, len(tr.Files), err)
	}
	maxTreeFiles = old
	deep := "05-deep"
	for i := 0; i < 4; i++ {
		deep += "/d"
	}
	vtWrite(t, vault, deep+"/x.md", []byte("x\n"))
	oldDepth := maxTreeDepth
	maxTreeDepth = 2
	defer func() { maxTreeDepth = oldDepth }()
	tr, err = e.VaultTree("05-deep")
	if err != nil || !tr.Truncated || len(tr.Files) != 0 || len(tr.Dirs) != 2 {
		t.Fatalf("past 2 deep: %+v, %v", tr, err)
	}
	oldWalk := maxTreeWalk
	maxTreeWalk = 2
	defer func() { maxTreeWalk = oldWalk }()
	tr, _ = e.VaultTree("05-math")
	if !tr.Truncated {
		t.Errorf("past 2 entries the walk is not said truncated")
	}
}

func TestVaultDocServesOneFile(t *testing.T) {
	e, vault := vtOpen(t)
	outside := t.TempDir()
	vtWrite(t, outside, "secret.md", []byte("secret\n"))
	text := []byte("# Topics\n\nGaussians.\n")
	vtWrite(t, vault, "05-math/topics.md", text)
	vtWrite(t, vault, "05-math/figs/plot.png", vtPNG)
	vtWrite(t, vault, "05-math/figs/plot.svg", []byte("<svg/>"))
	vtWrite(t, vault, "05-math/paper.pdf", []byte("%PDF-1.4\n"))
	vtWrite(t, vault, "05-math/fake.pdf", []byte("not a pdf\n"))
	vtWrite(t, vault, "05-math/binary.md", []byte("a\x00b"))
	vtWrite(t, vault, "05-math/code.py", []byte("x = 1\n"))
	vtWrite(t, vault, "05-math/.hidden.md", []byte("h\n"))
	vtWrite(t, vault, "top.md", []byte("top\n"))
	os.Symlink(filepath.Join(outside, "secret.md"), filepath.Join(vault, "05-math", "link.md"))
	os.Symlink(outside, filepath.Join(vault, "05-math", "linked"))
	os.Link(filepath.Join(outside, "secret.md"), filepath.Join(vault, "05-math", "hard.md"))
	f, err := e.VaultDoc("05-math/topics.md")
	if err != nil {
		t.Fatal(err)
	}
	if string(f.Content) != string(text) || f.Hash != gitx.BlobHash(text) || f.Type != "text/plain; charset=utf-8" {
		t.Errorf("topics.md served as %+v", f)
	}
	for path, want := range map[string]string{"05-math/figs/plot.png": "image/png", "05-math/figs/plot.svg": "image/svg+xml", "05-math/paper.pdf": "application/pdf"} {
		f, err := e.VaultDoc(path)
		if err != nil || f.Type != want {
			t.Errorf("%s served as %+v, %v; want %s", path, f, err, want)
		}
	}
	for _, path := range []string{"05-math/fake.pdf", "05-math/binary.md", "05-math/code.py", "05-math/.hidden.md", "top.md",
		"05-math/link.md", "05-math/linked/secret.md", "05-math/hard.md", "05-math/none.md", "05-math/figs", "../etc/passwd.md", "05-math/../top.md", ""} {
		_, err := e.VaultDoc(path)
		addWantWords(t, path, err, http.StatusNotFound, "no file")
	}
}

func TestVaultChangedTold(t *testing.T) {
	oldEvery := vaultEvery
	vaultEvery = 30 * time.Millisecond
	t.Cleanup(func() { vaultEvery = oldEvery }) // after the hub's own Close, registered below
	e, vault := vtOpen(t)
	vtWrite(t, vault, "05-math/topics.md", []byte("# Topics\n"))
	vtWrite(t, vault, "02-papers/a.md", []byte("a\n"))
	evs := addEvents(t, e)
	if _, err := e.VaultTree("05-math"); err != nil {
		t.Fatal(err)
	}
	roots := func(within time.Duration) []string {
		var out []string
		deadline := time.Now().Add(within)
		for time.Now().Before(deadline) {
			for _, ev := range addDrain(evs) {
				if ev.Name == "vault.changed" {
					out = append(out, ev.Data.(map[string]any)["root"].(string))
				}
			}
			time.Sleep(10 * time.Millisecond)
		}
		return out
	}
	if got := roots(200 * time.Millisecond); len(got) != 0 {
		t.Fatalf("nothing changed, yet %v was told", got)
	}
	vtWrite(t, vault, "05-math/new chapter.md", []byte("# New\n"))
	vtWrite(t, vault, "02-papers/b.md", []byte("b\n")) // a folder the page never asked for
	if got := roots(300 * time.Millisecond); strings.Join(got, ",") != "05-math" {
		t.Fatalf("a new chapter told %v, want one 05-math", got)
	}
	// A new empty folder is a change of the listing too.
	os.MkdirAll(filepath.Join(vault, "05-math", "later"), 0o755)
	if got := roots(300 * time.Millisecond); strings.Join(got, ",") != "05-math" {
		t.Fatalf("a new folder told %v", got)
	}
	// A folder not asked for within the keep is no longer watched.
	e.vaultMu.Lock()
	e.vaultWatched["05-math"].asked = time.Now().Add(-vaultKeep - time.Second)
	e.vaultMu.Unlock()
	time.Sleep(100 * time.Millisecond)
	vtWrite(t, vault, "05-math/after.md", []byte("x\n"))
	if got := roots(200 * time.Millisecond); len(got) != 0 {
		t.Fatalf("a folder not asked for any more told %v", got)
	}
}

// The vault's 01-project/<project> is a link to that project's openspec folder, for master's
// reading in Obsidian. The hub follows no link: the vault lists nothing behind it and serves
// nothing through it, and nothing of the vault is an item.
func TestVaultFollowsNoLinkToAProject(t *testing.T) {
	e, vault := vtOpen(t)
	f := fxOn(t, e, "demo", "w1")
	if err := os.MkdirAll(filepath.Join(vault, "01-project"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(f.p.Docs, filepath.Join(vault, "01-project", "demo")); err != nil {
		t.Fatal(err)
	}
	vtWrite(t, vault, "01-project/README.md", []byte("# Projects\n"))
	tr, err := e.VaultTree("01-project")
	if err != nil || !tr.Exists {
		t.Fatalf("the vault's 01-project: %+v, %v", tr, err)
	}
	if dirs, files := vtPaths(tr); len(dirs) != 0 || strings.Join(files, ",") != "01-project/README.md" {
		t.Errorf("the vault's 01-project lists folders %v and files %v, want the README alone: a link is no folder", dirs, files)
	}
	if tr, err := e.VaultTree("01-project/demo"); err != nil || tr.Exists || len(tr.Files) != 0 {
		t.Errorf("the vault's link to a project's openspec folder: %+v, %v, want not there", tr, err)
	}
	_, err = e.VaultDoc("01-project/demo/project.md")
	addWantWords(t, "a doc behind the vault's link to a project", err, http.StatusNotFound, "no file")
	// The page shows the project's merged docs through tree and doc.
	if d, err := e.Doc("demo", "", "project.md"); err != nil || string(d.Content) != "# demo\n" {
		t.Errorf("the project's merged doc: %+v, %v", d, err)
	}
	// Nothing in the vault is an item: a look puts nothing of it in review.
	vtWrite(t, vault, "04-learn/index.md", []byte("- [ ] a\n"))
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("the items are %v, want none: nothing in the vault is an item", names)
	}
}
