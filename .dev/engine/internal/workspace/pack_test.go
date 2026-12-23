package workspace

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"hub/internal/sys"
	"hub/internal/sys/systest"
)

func init() { systest.RealTemp() }

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func gitOK(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := git(dir, append([]string{"-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"}, args...)...)
	must(t, err)
	return out
}

// full is a workspace in use: a project and a paper, each with its links; the project with a worktree
// in the home folder as Orca makes them and one inside its own folder, both with work that is not
// committed; the vault's link; a key; the hub's store with what it wrote last still in its log.
func full(t *testing.T) (w *W, home string, store *sql.DB) {
	t.Helper()
	w, _ = open(t)
	home, _ = os.UserHomeDir()
	for _, f := range []string{"CLAUDE.md", "AGENTS.md", ".mcp.json", ".agents/skills/a/SKILL.md", ".codex/x", ".claude/skills/a", ".ckpts/w.pt", ".data/set.bin",
		".dev/preset/presets/research.yaml", ".dev/engine/go.mod", ".dev/project/gitignore", ".dev/project/gitignore-paper",
		".conda/pkgs/big", ".uv/env", ".uv/cache/big", ".settings/env", ".dev/ui/node_modules/x/index.js", ".dev/bin/openspec-pkg/node_modules/y/index.js", "02-daily/note.md"} {
		write(t, w.path(filepath.FromSlash(f)), "text of "+f+"\n")
	}
	write(t, filepath.Join(home, ".codex", "config.toml"), "")
	must(t, w.presetLink())
	gitOK(t, w.Root, "commit", "-q", "--allow-empty", "-m", "start")
	for _, p := range []string{"01-projects/depth", "03-present/iccv"} {
		dir := w.path(filepath.FromSlash(p))
		write(t, filepath.Join(dir, "openspec", "config.yaml"), "presets:\n  - path: "+w.path(".dev", "preset")+"\n    use: [research]\n")
		write(t, filepath.Join(dir, "src.py"), "one\n")
		gitOK(t, dir, "init", "-q", "-b", "main")
		if _, err := w.Link(dir); err != nil {
			t.Fatal(err)
		}
		gitOK(t, dir, "add", "-A")
		gitOK(t, dir, "commit", "-q", "-m", "start")
	}
	depth := w.path("01-projects", "depth")
	for name, at := range map[string]string{"far": filepath.Join(home, "orca", "workspaces", "depth", "far"), "near": filepath.Join(depth, ".worktrees", "near")} {
		gitOK(t, depth, "worktree", "add", "-q", "-b", name, at)
		if _, err := w.Link(at); err != nil {
			t.Fatal(err)
		}
		write(t, filepath.Join(at, "new.py"), "not committed in "+name+"\n")
	}
	must(t, os.MkdirAll(w.path("00-brain", "01-project"), 0o755))
	must(t, symlink(filepath.Join(depth, "openspec"), w.path("00-brain", "01-project", "depth")))
	must(t, os.MkdirAll(w.path(".dev", "var"), 0o755))
	store, err := sql.Open("sqlite", "file:"+filepath.ToSlash(w.path(".dev", "var", "hub.db"))+"?_pragma=journal_mode(WAL)")
	must(t, err)
	t.Cleanup(func() { store.Close() })
	_, err = store.Exec(`CREATE TABLE said (what TEXT); INSERT INTO said VALUES ('the last word')`)
	must(t, err)
	return w, home, store
}

// unpackInto does what `tar -xzf` does.
func unpackInto(t *testing.T, file, dir string) {
	t.Helper()
	f, err := os.Open(file)
	must(t, err)
	defer f.Close()
	zip, err := gzip.NewReader(f)
	must(t, err)
	for r := tar.NewReader(zip); ; {
		h, err := r.Next()
		if errors.Is(err, io.EOF) {
			return
		}
		must(t, err)
		at := filepath.Join(dir, filepath.FromSlash(h.Name))
		must(t, os.MkdirAll(filepath.Dir(at), 0o755))
		switch h.Typeflag {
		case tar.TypeDir:
			must(t, os.MkdirAll(at, 0o755))
		case tar.TypeSymlink:
			must(t, os.Symlink(filepath.FromSlash(h.Linkname), at))
		default:
			b, err := io.ReadAll(r)
			must(t, err)
			must(t, os.WriteFile(at, b, os.FileMode(h.Mode)))
		}
	}
}

// settled looks at a workspace that was moved: everything works from where it lies now.
func settled(t *testing.T, w *W, far string) {
	t.Helper()
	depth, near := w.path("01-projects", "depth"), w.path("01-projects", "depth", ".worktrees", "near")
	for _, dir := range []string{depth, w.path("03-present", "iccv"), near, far} {
		for _, name := range links[:runLinks] {
			if to, _ := os.Readlink(filepath.Join(dir, name)); !leadsTo(filepath.Join(dir, name), w.path(name)) {
				t.Errorf("%s in %s leads to %q, want %s", name, dir, to, w.path(name))
			}
		}
		// (git writes a worktree's files with this system's line ends: the project has no .gitattributes)
		if got := strings.ReplaceAll(read(t, filepath.Join(dir, "openspec", "config.yaml")), "\r\n", "\n"); got != "presets:\n  - path: ../.claude/preset\n    use: [research]\n" {
			t.Errorf("the config of %s is\n%s", dir, got)
		}
		if b, err := os.ReadFile(filepath.Join(dir, "openspec", "..", ".claude", "preset", "presets", "research.yaml")); err != nil || len(b) == 0 {
			t.Errorf("the preset cannot be read from %s: %v", dir, err)
		}
	}
	for name, dir := range map[string]string{"near": near, "far": far} {
		if !of(depth, dir) {
			t.Errorf("%s is no worktree of its project any more", dir)
		}
		if got := gitOK(t, dir, "status", "--porcelain"); !strings.Contains(got, "?? new.py") || strings.Contains(got, "src.py") {
			t.Errorf("git status in %s says\n%s", dir, got)
		}
		if got := gitOK(t, dir, "rev-parse", "--abbrev-ref", "HEAD"); got != name {
			t.Errorf("%s is on the branch %s", dir, got)
		}
		if got := read(t, filepath.Join(dir, "new.py")); got != "not committed in "+name+"\n" {
			t.Errorf("the work not committed in %s is %q", dir, got)
		}
	}
	if at := w.path("00-brain", "01-project", "depth"); !leadsTo(at, filepath.Join(depth, "openspec")) {
		t.Error("the vault's link leads elsewhere")
	}
}

// again runs Settle once more: a workspace that is right is left alone, without a word.
func again(t *testing.T, w *W) {
	t.Helper()
	var said bytes.Buffer
	w.Out, w.Err = &said, &said
	must(t, w.Settle())
	if said.Len() > 0 {
		t.Errorf("a second run says\n%s", said.String())
	}
}

func TestAPackMakesTheWorkspaceOnAnotherDevice(t *testing.T) {
	old, oldHome, store := full(t)
	file := filepath.Join(t.TempDir(), "all.tar.gz")
	must(t, old.Pack(Pack{File: file}))
	if st, err := os.Stat(file); err != nil || (!sys.Windows && st.Mode().Perm() != 0o600) {
		t.Fatalf("the file: %v, %v", st, err)
	}
	if err := old.Pack(Pack{File: file}); err == nil {
		t.Error("a pack was written over another")
	}
	if err := old.Pack(Pack{File: old.path("inside.tar.gz")}); err == nil {
		t.Error("a pack was written into the workspace it packs")
	}

	// The other device: another home folder, and nothing at the old places.
	store.Close()
	must(t, os.Rename(old.Root, old.Root+"-gone"))
	must(t, os.Rename(oldHome, oldHome+"-gone"))
	home := filepath.Join(t.TempDir(), "someone else")
	must(t, os.MkdirAll(filepath.Join(home, ".codex"), 0o755))
	write(t, filepath.Join(home, ".codex", "config.toml"), "")
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("CODEX_HOME", filepath.Join(home, ".codex"))
	unpackInto(t, file, home)
	var said bytes.Buffer
	w, err := Open(filepath.Join(home, packed), &said, &said)
	must(t, err)
	must(t, w.Settle())
	far := filepath.Join(home, "orca", "workspaces", "depth", "far")
	settled(t, w, far)
	if t.Failed() {
		t.Logf("it said\n%s", said.String())
	}
	for _, f := range []string{".settings/env", ".data/set.bin", ".ckpts/w.pt", "02-daily/note.md", ".uv/env", ".dev/bin/openspec-pkg/node_modules/y/index.js"} {
		if got := read(t, w.path(filepath.FromSlash(f))); got != "text of "+f+"\n" {
			t.Errorf("%s holds %q", f, got)
		}
	}
	for _, f := range []string{".conda", ".uv/cache", ".dev/ui/node_modules", ".dev/var/hub.db-wal", ".dev/var/moved/worktrees"} {
		if taken(w.path(filepath.FromSlash(f))) {
			t.Errorf("%s came along", f)
		}
	}
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(w.path(".dev", "var", "hub.db")))
	must(t, err)
	defer db.Close()
	var what string
	if err := db.QueryRow(`SELECT what FROM said`).Scan(&what); err != nil || what != "the last word" {
		t.Errorf("the hub's store lost what it wrote last: %q, %v", what, err)
	}
	if got := gitOK(t, w.path("01-projects", "depth"), "config", "core.fileMode"); got != map[bool]string{true: "false", false: "true"}[sys.Windows] {
		t.Errorf("git takes the disk's modes: %s", got)
	}
	config, _ := codexConfig()
	if !strings.Contains(read(t, config), trustHeader(far)) {
		t.Error("Codex does not trust the worktree on the new device")
	}
	again(t, w)
}

func TestAWorkspaceMovedOnThisMachineIsPutRight(t *testing.T) {
	old, home, store := full(t)
	must(t, old.home())
	store.Close()
	root := filepath.Join(filepath.Dir(old.Root), "renamed")
	must(t, os.Rename(old.Root, root))
	var said bytes.Buffer
	w, err := Open(root, &said, &said)
	must(t, err)
	must(t, w.home())
	if at := filepath.Join(home, ".cortex"); !leadsTo(at, w.Root) {
		t.Error("~/.cortex still leads to the folder that is gone")
	}
	must(t, w.Settle())
	settled(t, w, filepath.Join(home, "orca", "workspaces", "depth", "far"))
	again(t, w)
}

// A copy beside the workspace is a workspace of its own: what lies outside stays with the first one.
func TestACopyTakesNothingFromTheFirst(t *testing.T) {
	first, home, store := full(t)
	file := filepath.Join(t.TempDir(), "all.tar.gz")
	must(t, first.Pack(Pack{File: file}))
	store.Close()
	far := filepath.Join(home, "orca", "workspaces", "depth", "far")
	before, config := read(t, filepath.Join(far, ".git")), read(t, filepath.Join(far, "openspec", "config.yaml"))
	dir := t.TempDir()
	unpackInto(t, file, dir)
	var said bytes.Buffer
	w, err := Open(filepath.Join(dir, packed), &said, &said)
	must(t, err)
	if err := w.home(); err != nil {
		t.Fatal(err)
	}
	must(t, w.Settle())
	depth := first.path("01-projects", "depth")
	if read(t, filepath.Join(far, ".git")) != before || !of(depth, far) || !of(depth, filepath.Join(depth, ".worktrees", "near")) || !leadsTo(filepath.Join(far, "CLAUDE.md"), first.path("CLAUDE.md")) {
		t.Errorf("the copy took the first workspace's worktrees; it said\n%s", said.String())
	}
	if read(t, filepath.Join(far, "openspec", "config.yaml")) != config || strings.Contains(said.String(), "REFUSED") {
		t.Errorf("the copy went into the first workspace's worktree; it said\n%s", said.String())
	}
	if near := w.path("01-projects", "depth", ".worktrees", "near"); !of(w.path("01-projects", "depth"), near) || !leadsTo(filepath.Join(near, "CLAUDE.md"), w.path("CLAUDE.md")) {
		t.Errorf("the copy's own worktree is not its own; it said\n%s", said.String())
	}
	if !strings.Contains(said.String(), "something else is already there") {
		t.Errorf("the worktree that waits is not named:\n%s", said.String())
	}
}

// A worktree outside whose repository is still there is that one's, also when the two no longer
// name each other: git's own repair is for that.
func TestAWorktreeOfAnotherRepositoryIsLeftToIt(t *testing.T) {
	first, home, store := full(t)
	store.Close()
	far, depth := filepath.Join(home, "orca", "workspaces", "depth", "far"), first.path("01-projects", "depth")
	second := first.path("01-projects", "second")
	must(t, os.MkdirAll(filepath.Join(second, ".git", "worktrees", "far"), 0o755))
	write(t, filepath.Join(depth, ".git", "worktrees", "far", "gitdir"), filepath.ToSlash(filepath.Join(home, "elsewhere", ".git"))+"\n")
	before := read(t, filepath.Join(far, ".git"))
	if joined, err := first.join(second, far); err != nil || joined || read(t, filepath.Join(far, ".git")) != before {
		t.Errorf("another repository took the worktree: %v, %v", joined, err)
	}
}

func TestAListWritesNothingAndNamesWhatStays(t *testing.T) {
	w, home, _ := full(t)
	write(t, w.path(localServers), `{"servers":{"zotero":{"url":"http://127.0.0.1:8943/mcp"},"far":{"url":"https://example.org/mcp"},"own":{"command":"x"}}}`)
	outside := filepath.Join(t.TempDir(), "disk")
	must(t, os.MkdirAll(outside, 0o755))
	must(t, symlink(outside, w.path(".data", "disk")))
	var said bytes.Buffer
	w.Out, w.Err = &said, &said
	must(t, w.Pack(Pack{List: true, NoData: false}))
	for _, want := range []string{".conda: ", ".dev/ui/node_modules: ", ".data/disk: a link to " + outside, filepath.Join(home, "orca", "workspaces", "depth", "far"), "the MCP servers zotero run on this machine", "would    pack "} {
		if !strings.Contains(said.String(), want) {
			t.Errorf("it does not say %q:\n%s", want, said.String())
		}
	}
	if files, _ := filepath.Glob(filepath.Join(home, "*.gz*")); len(files) > 0 {
		t.Errorf("a list wrote %v", files)
	}
	said.Reset()
	must(t, w.Pack(Pack{List: true, NoData: true}))
	if !strings.Contains(said.String(), "--no-data") {
		t.Errorf("--no-data is not said:\n%s", said.String())
	}
}

// tar makes a link before the folder it leads to, and Windows then takes it for a link to a file.
// Zotero writes its database while it is open, so a pack waits for its end.
func TestAPackWaitsUntilZoteroIsClosed(t *testing.T) {
	w, said := open(t)
	zotero := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer func(was string) { zoteroOpen = was }(zoteroOpen)
	zoteroOpen = zotero.URL
	file := filepath.Join(t.TempDir(), "all.tar.gz")
	must(t, w.Pack(Pack{File: file})) // its library lies elsewhere
	if !strings.Contains(said.String(), "Zotero's library") {
		t.Errorf("it does not say that the library stays:\n%s", said)
	}
	must(t, os.Remove(file))
	write(t, w.path(".zotero", "zotero.sqlite"), "x")
	said.Reset()
	if err := w.Pack(Pack{File: file}); err == nil || !strings.Contains(err.Error(), "close it") || taken(file) {
		t.Errorf("a pack was made beside an open Zotero: %v", err)
	}
	must(t, w.Pack(Pack{List: true}))
	if !strings.Contains(said.String(), "close it before you pack") {
		t.Errorf("a list does not say it:\n%s", said)
	}
	zotero.Close()
	must(t, w.Pack(Pack{File: file}))
	home := t.TempDir()
	unpackInto(t, file, home)
	said.Reset()
	there, err := Open(filepath.Join(home, packed), said, said)
	must(t, err)
	must(t, there.Settle())
	if got := read(t, there.path(".zotero", "zotero.sqlite")); got != "x" || !strings.Contains(said.String(), "Data Directory Location") {
		t.Errorf("the library is %q and it says:\n%s", got, said)
	}
}

// The servers Cortex runs come back by cortex setup: only another program's are left to the user.
func TestAPackNamesTheServersOfOthersAlone(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	w, said := open(t)
	write(t, w.path(localServers), `{"servers":{"zotero":{"url":"http://127.0.0.1:9001/mcp","run":true},"mine":{"url":"http://127.0.0.1:9002/mcp"}}}`)
	user, _ := os.UserHomeDir()
	for _, name := range []string{"cortex-mcp-zotero", "my-own"} {
		write(t, filepath.Join(user, ".config", "systemd", "user", name+".service"), "ExecStart="+w.Root+"/x\n")
	}
	must(t, w.Pack(Pack{List: true}))
	if got := said.String(); !strings.Contains(got, "the MCP servers mine run") || !strings.Contains(got, "your own service my-own.service") || strings.Contains(got, "zotero") {
		t.Errorf("it says:\n%s", got)
	}
}

func TestSetupMendsLinksMadeBeforeTheirFolders(t *testing.T) {
	w, said := open(t)
	first, second := w.path(".agents", "skills", "openspec"), w.path(".claude", "skills", "openspec")
	for _, at := range []string{first, second} {
		must(t, os.MkdirAll(filepath.Dir(at), 0o755))
	}
	must(t, os.Symlink(filepath.Join("..", "..", ".claude", "skills", "openspec"), first)) // to the other link
	must(t, os.Symlink(filepath.Join("..", "..", ".dev", "library", "openspec"), second))
	write(t, w.path(".dev", "library", "openspec", "SKILL.md"), "read me\n")
	if err := w.Setup(Setup{NoService: true, NoVSCode: true}); err != nil {
		t.Fatalf("%v\n%s", err, said)
	}
	for _, at := range []string{first, second} {
		if got := read(t, filepath.Join(at, "SKILL.md")); got != "read me\n" {
			t.Errorf("%s holds %q", at, got)
		}
	}
}
