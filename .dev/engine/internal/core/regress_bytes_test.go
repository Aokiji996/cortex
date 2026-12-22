package core

// Regression tests of the "bytes" findings: how the hub reads an item's file, hashes it,
// serves it and keeps it. Each test replays a finding's scenario and asserts the fixed
// behaviour, on the files of a worktree: a document (w1:openspec/...) or code (w1:src/...).
// Every top-level name starts with RgBytes so it cannot clash.

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
	"hub/internal/sys/systest"
)

// RgBytesHashOf answers the hash Items reports for an item ("" when it has none). An item that
// is not listed fails the test.
func RgBytesHashOf(t *testing.T, e *Engine, project, item string) string {
	t.Helper()
	items, err := e.Items(project, "", "")
	if err != nil {
		t.Errorf("Items: %v", err)
		return ""
	}
	for _, it := range items {
		if it.Item == item {
			return it.Hash
		}
	}
	t.Errorf("%s is not in Items: %+v", item, items)
	return ""
}

// RgBytesNoObject fails when the object store of repo holds blob or keeps any hub ref.
func RgBytesNoObject(t *testing.T, repo, blob, what string) {
	t.Helper()
	if _, err := rvGitTry(repo, "cat-file", "-e", blob); err == nil {
		t.Errorf("%s: the repository %s holds blob %s", what, repo, blob)
	}
	if refs, err := gitx.Refs(repo); err != nil || len(refs) != 0 {
		t.Errorf("%s: the repository %s keeps hub refs %v (err %v)", what, repo, refs, err)
	}
}

// RgBytesWithin runs f and fails when it takes longer than d. It answers whether f
// came back in time.
func RgBytesWithin(t *testing.T, d time.Duration, what string, f func()) bool {
	t.Helper()
	done := make(chan struct{})
	go func() { defer close(done); f() }()
	select {
	case <-done:
		return true
	case <-time.After(d):
		t.Errorf("%s did not come back within %v", what, d)
		return false
	}
}

// Findings 13 and 16: hashing an item no longer runs git, so it needs no git process under the
// hub's lock. With no git on PATH at all, Items, Inbox, File and Comment still answer the
// hash of the file's bytes.
func TestRgBytesHashRunsNoGit(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	const n = 40
	for i := 0; i < n; i++ {
		f.write("openspec/d/"+string(rune('a'+i%26))+strings.Repeat("x", i/26)+".md", "line\n")
	}
	entries, _ := os.ReadDir(filepath.Join(f.docs, "d"))
	for _, en := range entries {
		if _, err := e.Review(f.agent, f.doc("d/"+en.Name()), "", true, ""); err != nil {
			t.Fatalf("Review: %v", err)
		}
	}
	f.look() // what a look reads from git (the worktrees, what the files are compared with) is known
	want := gitx.BlobHash([]byte("line\n"))
	t.Setenv("PATH", t.TempDir()) // no git from here on
	if _, err := exec.LookPath("git"); err == nil {
		t.Fatal("git is still on PATH")
	}
	start := time.Now()
	items, err := e.Items("b", "", "")
	if err != nil {
		t.Fatalf("Items: %v", err)
	}
	if len(items) != n {
		t.Fatalf("Items answered %d items, want %d", len(items), n)
	}
	for _, it := range items {
		if it.Hash != want {
			t.Fatalf("without git, %s has hash %q, want %s", it.Item, it.Hash, want)
		}
	}
	inbox, err := e.Inbox()
	if err != nil || len(inbox) != n || inbox[0].Item == nil || inbox[0].Item.Hash != want {
		t.Fatalf("Inbox without git: %d entries, err %v", len(inbox), err)
	}
	if _, h, _, err := e.File("b", f.doc("d/a.md"), false); err != nil || h != want {
		t.Fatalf("File without git: hash %q, err %v", h, err)
	}
	if _, err := e.Comment("b", f.doc("d/a.md"), nil, "fix", want); err != nil {
		t.Fatalf("Comment without git: %v", err)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Errorf("Items, Inbox, File and Comment over %d items took %v", n, d)
	}
	// A look that cannot ask git reads no worktree, and so changes nothing: no item leaves.
	f.look()
	f.look()
	items, err = e.Items("b", "", "")
	if err != nil || len(items) != n {
		t.Fatalf("after a look without git: %d items, err %v, want %d", len(items), err, n)
	}
	for _, it := range items {
		if it.Hash != want {
			t.Fatalf("after a look without git, %s has hash %q, want %s", it.Item, it.Hash, want)
		}
	}
}

// RgBytesReleaser opens path for writing, again and again, so that whatever waits to open the
// named pipe there for reading goes on. It stops when the test ends.
func RgBytesReleaser(t *testing.T, path string) {
	quit := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-quit:
				return
			case <-time.After(10 * time.Millisecond):
			}
			if f, err := os.OpenFile(path, os.O_WRONLY|syscall.O_NONBLOCK, 0); err == nil {
				f.Close()
			}
		}
	}()
	t.Cleanup(func() { close(quit); wg.Wait() })
}

// Finding 16 (and 13): after review an item's path becomes a named pipe. A look at the item must
// not wait on the pipe (opening one for reading waits for a writer), and the rest of the hub,
// held by the same lock, must stay free.
func TestRgBytesFifoDoesNotStallTheEngine(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	item := f.doc("a.md")
	doc := filepath.Join(f.docs, "a.md")
	f.write("openspec/a.md", "one\n")
	f.mark("openspec/a.md")
	os.Remove(doc)
	if err := systest.Mkfifo(doc); err != nil {
		t.Skipf("mkfifo: %v", err)
	}
	looks := []struct {
		what    string
		refused bool // the look must fail on a pipe
		within  time.Duration
		f       func() error
	}{
		{"Items", false, 2 * time.Second, func() error { _, err := e.Items("b", "", ""); return err }},
		{"Inbox", false, 2 * time.Second, func() error { _, err := e.Inbox(); return err }},
		// The hub's own look runs git as well: it gets longer, and must still come back.
		{"the hub's own look", false, 10 * time.Second, func() error { f.look(); return nil }},
		{"File", true, 2 * time.Second, func() error { _, _, _, err := e.File("b", item, false); return err }},
		{"Diff", true, 2 * time.Second, func() error { _, err := e.Diff("b", item); return err }},
		{"Comment", true, 2 * time.Second, func() error { _, err := e.Comment("b", item, nil, "x", gitx.BlobHash([]byte("one\n"))); return err }},
		{"Approve", true, 2 * time.Second, func() error { _, err := e.Approve("b", item, gitx.BlobHash([]byte("one\n"))); return err }},
	}
	for _, l := range looks {
		done := make(chan error, 1)
		go func() { done <- l.f() }()
		select {
		case err := <-done:
			if l.refused && err == nil {
				t.Errorf("%s accepted a named pipe as the item's file", l.what)
			}
		case <-time.After(l.within):
			proj := make(chan struct{})
			go func() { e.Projects(); close(proj) }()
			held := false
			select {
			case <-proj:
			case <-time.After(500 * time.Millisecond):
				held = true
			}
			t.Errorf("%s waited on a named pipe at the item's path for %v (hub lock held, Projects() blocked: %v): "+
				"the file is opened before it is checked to be a plain file", l.what, l.within, held)
			RgBytesReleaser(t, doc)
			<-done
			return
		}
	}
	if h := RgBytesHashOf(t, e, "b", item); h != "" {
		t.Errorf("a named pipe got hash %q", h)
	}
}

// Finding 16: a link to /dev/zero, or a file larger than MaxFile, is never read whole: looks come
// back at once, without a hash, and File, Approve and Diff refuse it.
func TestRgBytesEndlessOrHugeFileIsRefusedFast(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	zero := func(path string) error { return os.Symlink("/dev/zero", path) }
	huge := func(path string) error {
		file, err := os.Create(path)
		if err != nil {
			return err
		}
		defer file.Close()
		return file.Truncate(MaxFile + 1) // sparse: no disk is used
	}
	for _, c := range []struct {
		rel  string
		make func(path string) error
	}{
		{"openspec/zero.md", zero},
		{"openspec/huge.md", huge},
		{"src/zero.py", zero},
		{"src/huge.py", huge},
	} {
		if sys.Windows && strings.Contains(c.rel, "zero") {
			continue // no /dev/zero there
		}
		path := filepath.Join(f.dir, filepath.FromSlash(c.rel))
		item := f.item(c.rel)
		f.write(c.rel, "small\n")
		f.mark(c.rel)
		os.Remove(path)
		if err := c.make(path); err != nil {
			t.Fatalf("make %s: %v", c.rel, err)
		}
		RgBytesWithin(t, 2*time.Second, "looks at "+c.rel, func() {
			if h := RgBytesHashOf(t, e, "b", item); h != "" {
				t.Errorf("%s got hash %q", c.rel, h)
			}
			if _, _, _, err := e.File("b", item, false); err == nil {
				t.Errorf("File served %s", c.rel)
			}
			if _, err := e.Approve("b", item, gitx.BlobHash([]byte("small\n"))); err == nil {
				t.Errorf("Approve accepted %s", c.rel)
			}
			if _, err := e.Diff("b", item); err == nil {
				t.Errorf("Diff read %s", c.rel)
			}
		})
		// The hub's own look reads it no more than they do, and gives it no hash.
		RgBytesWithin(t, 10*time.Second, "the hub's look at "+c.rel, func() {
			f.look()
			if h := RgBytesHashOf(t, e, "b", item); h != "" {
				t.Errorf("after a look %s got hash %q", c.rel, h)
			}
		})
		// Put in review anew is refused as well.
		if _, err := e.Review(f.agent, item, "", true, ""); err == nil {
			t.Errorf("Review accepted %s", c.rel)
		}
	}
}

// Findings 15 and 32: a.md passes review, then is replaced by a symlink to a secret outside the
// worktree. File, Comment, Approve and Diff refuse it, Items shows no hash, and neither the
// secret's blob nor any hub ref lands in the project's repository.
func TestRgBytesSymlinkSwappedInAfterReview(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	secret := []byte("API_KEY=very-secret\n")
	secretPath := filepath.Join(e.Workspace(), ".settings", "env")
	rvWriteBytes(t, secretPath, secret)
	secretHash := gitx.BlobHash(secret)
	item := f.doc("a.md")
	doc := filepath.Join(f.docs, "a.md")
	f.write("openspec/a.md", "plain\n")
	f.mark("openspec/a.md")
	for _, target := range []string{secretPath, mustRel(t, f.docs, secretPath)} {
		os.Remove(doc)
		if err := os.Symlink(target, doc); err != nil {
			t.Fatal(err)
		}
		if b, err := os.ReadFile(doc); err != nil || !bytes.Equal(b, secret) {
			t.Fatalf("fixture: the link does not lead to the secret: %q %v", b, err)
		}
		f.look() // the hub's own look follows no link either
		if h := RgBytesHashOf(t, e, "b", item); h != "" {
			t.Errorf("link %s: Items shows hash %q (the secret's is %s)", target, h, secretHash)
		}
		if b, h, _, err := e.File("b", item, false); err == nil {
			t.Errorf("link %s: File served %q with hash %s", target, b, h)
		}
		if _, err := e.Comment("b", item, nil, "x", secretHash); err == nil {
			t.Errorf("link %s: Comment accepted the secret's hash", target)
		}
		if _, err := e.Approve("b", item, secretHash); err == nil {
			t.Errorf("link %s: Approve accepted the secret's hash", target)
		}
		if out, err := e.Diff("b", item); err == nil {
			t.Errorf("link %s: Diff read the secret: %q", target, out)
		}
		RgBytesNoObject(t, f.p.Repo, secretHash, "link "+target)
	}
	// A link to the worktree's own .git (in a linked worktree, the file that names the
	// repository) and a link into the repository's .git folder are refused the same way.
	for _, target := range []string{filepath.Join(f.dir, ".git"), "../.git", filepath.Join(f.p.Repo, ".git", "config"), filepath.Join(f.p.Repo, ".git", "HEAD")} {
		os.Remove(doc)
		if err := os.Symlink(target, doc); err != nil {
			t.Fatal(err)
		}
		held, err := os.ReadFile(doc)
		if err != nil || len(held) == 0 {
			t.Fatalf("fixture: the link to %s leads to no file: %v", target, err)
		}
		f.look()
		if h := RgBytesHashOf(t, e, "b", item); h != "" {
			t.Errorf("a link to %s: Items shows hash %q", target, h)
		}
		if b, _, _, err := e.File("b", item, false); err == nil {
			t.Errorf("a link to %s was served: %q", target, b)
		}
		if _, err := e.Approve("b", item, gitx.BlobHash(held)); err == nil {
			t.Errorf("a link to %s was approved", target)
		}
		if _, err := e.Diff("b", item); err == nil {
			t.Errorf("Diff read a link to %s", target)
		}
		if refs, err := gitx.Refs(f.p.Repo); err != nil || len(refs) != 0 {
			t.Errorf("a link to %s: the repository keeps hub refs %v (err %v)", target, refs, err)
		}
	}
}

func mustRel(t *testing.T, base, target string) string {
	t.Helper()
	r, err := filepath.Rel(base, target)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// Findings 15 and 32 for a code item: the same swap outside openspec/.
func TestRgBytesSymlinkSwappedInCodeItem(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	secret := []byte("token=abc\n")
	secretPath := filepath.Join(e.Workspace(), "outside", "id_rsa")
	rvWriteBytes(t, secretPath, secret)
	item := f.item("src/x.go")
	src := filepath.Join(f.dir, "src", "x.go")
	f.write("src/x.go", "package x\n")
	f.mark("src/x.go")
	os.Remove(src)
	if err := os.Symlink(secretPath, src); err != nil {
		t.Fatal(err)
	}
	f.look()
	if h := RgBytesHashOf(t, e, "b", item); h != "" {
		t.Errorf("Items shows hash %q for a link to the secret", h)
	}
	if b, _, _, err := e.File("b", item, false); err == nil {
		t.Errorf("File served the secret: %q", b)
	}
	if _, err := e.Approve("b", item, gitx.BlobHash(secret)); err == nil {
		t.Errorf("Approve accepted the secret")
	}
	if _, err := e.Diff("b", item); err == nil {
		t.Errorf("Diff read the secret")
	}
	RgBytesNoObject(t, f.p.Repo, gitx.BlobHash(secret), "code link")
}

// Finding 24: a worktree whose folder became a link to another repository, a folder of a worktree
// that links to a .git folder, and a file that links to .git: none lets a file of elsewhere into
// review, by an agent's mark or by the hub's own look.
func TestRgBytesLinkedFoldersCannotBringOtherFilesIn(t *testing.T) {
	log := &ntLog{}
	f := fxOn(t, fxOpen(t, Config{Log: log.logf}), "b", "w1")
	e := f.e
	other := filepath.Join(filepath.Dir(e.Workspace()), "other")
	rvWrite(t, filepath.Join(other, ".settings", "env"), "KEY=1\n")
	rvWrite(t, filepath.Join(other, "src", "env.py"), "KEY = 2\n")
	rvWrite(t, filepath.Join(other, "openspec", "env.md"), "KEY 3\n")
	rvGit(t, other, "init", "-q")

	// A worktree of the project whose folder became a link to another repository's top: git
	// still lists it, but that folder is no worktree of the project's repository.
	x := fxWorktree(t, f.p, "x")
	if err := os.RemoveAll(x); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, x); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(x, "src", "env.py")); err != nil || string(b) != "KEY = 2\n" {
		t.Fatalf("fixture: the linked worktree folder does not lead to the other repository: %q %v", b, err)
	}
	if list := rvGit(t, f.p.Repo, "worktree", "list", "--porcelain"); !strings.Contains(list, "worktree "+filepath.ToSlash(x)+"\n") {
		t.Fatalf("fixture: git no longer lists the worktree whose folder became a link:\n%s", list)
	}
	f.look()
	for _, item := range []string{"x:.settings/env", "x:src/env.py", "x:openspec/env.md"} {
		r, err := e.Review(f.agent, item, "", true, "")
		if err == nil {
			t.Errorf("a file of a linked worktree folder entered review: %+v", r)
		}
	}
	f.look()
	if ws, err := e.Worktrees("b"); err != nil || len(ws) != 1 || ws[0].Name != "w1" {
		t.Errorf("there are %d worktrees (%v), want w1 alone: a folder of another repository is no worktree", len(ws), err)
	}
	if n := log.count(x, "left out"); n != 1 {
		t.Errorf("the worktree whose folder is of another repository was said %d times in the log, want once", n)
	}

	// A folder of the worktree that links to a .git folder inside the worktree (a repository
	// nested there), item openspec/g/config.
	nested := filepath.Join(f.dir, "vendor", "lib")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	rvGit(t, nested, "init", "-q")
	if err := os.Symlink(filepath.Join(nested, ".git"), filepath.Join(f.docs, "g")); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(f.docs, "g", "config")); err != nil || len(b) == 0 {
		t.Fatalf("fixture: openspec/g/config leads to no file: %v", err)
	}
	if r, err := e.Review(f.agent, f.doc("g/config"), "", true, ""); err == nil {
		t.Errorf("a file of .git entered review through a linked folder: %+v", r)
	}
	// The same to the .git folder of the project's repository, which lies outside the worktree.
	if err := os.Symlink(filepath.Join(f.p.Repo, ".git"), filepath.Join(f.docs, "r")); err != nil {
		t.Fatal(err)
	}
	if r, err := e.Review(f.agent, f.doc("r/config"), "", true, ""); err == nil {
		t.Errorf("a file of the repository's .git entered review through a linked folder: %+v", r)
	}
	// A relative link of a file to the worktree's own .git, and .git named as it is.
	if err := os.Symlink("../.git", filepath.Join(f.docs, "h.md")); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(f.docs, "h.md")); err != nil || !strings.HasPrefix(string(b), "gitdir:") {
		t.Fatalf("fixture: openspec/h.md does not lead to the worktree's .git: %q %v", b, err)
	}
	if r, err := e.Review(f.agent, f.doc("h.md"), "", true, ""); err == nil {
		t.Errorf("a link into .git entered review: %+v", r)
	}
	for _, rel := range []string{".git", "vendor/lib/.git/config"} {
		if r, err := e.Review(f.agent, f.item(rel), "", true, ""); err == nil {
			t.Errorf("%s entered review: %+v", rel, r)
		}
	}
	f.look()
	f.look()
	if items, _ := e.Items("b", "", ""); len(items) != 0 {
		t.Errorf("items in review: %+v", items)
	}
	for _, repo := range []string{other, nested, f.p.Repo} {
		if refs, _ := gitx.Refs(repo); len(refs) != 0 {
			t.Errorf("hub refs in %s: %v", repo, refs)
		}
	}
}

// Findings 26 and 37: the bytes File answers and the hash it answers come from one read, so the
// hash always names what is served, while the file keeps flipping between A and B. An approval
// with A's hash while B is on disk is refused.
func TestRgBytesFileHashNamesTheServedBytes(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	item := f.doc("a.md")
	doc := filepath.Join(f.docs, "a.md")
	A, B := []byte("version A\n"), []byte("version B, longer\nwith two lines\n")
	rvWriteBytes(t, doc, A)
	f.mark("openspec/a.md")
	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		tmp := doc + ".tmp"
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			c := A
			if i%2 == 1 {
				c = B
			}
			os.WriteFile(tmp, c, 0o644)
			os.Rename(tmp, doc)
		}
	}()
	seen := map[string]bool{}
	for i := 0; i < 300; i++ {
		b, h, _, err := e.File("b", item, false)
		if err != nil {
			continue // between write and rename the file may be briefly gone
		}
		if gitx.BlobHash(b) != h {
			close(stop)
			wg.Wait()
			t.Fatalf("File served %q with hash %s, which is not the hash of those bytes", b, h)
		}
		seen[string(b)] = true
	}
	close(stop)
	wg.Wait()
	if len(seen) < 2 {
		t.Logf("only saw %d versions; the race was not exercised fully", len(seen))
	}
	// Master was shown A (hash H_A); the agent wrote B. Approving with H_A is refused.
	rvWriteBytes(t, doc, B)
	if _, err := e.Approve("b", item, gitx.BlobHash(A)); err == nil {
		t.Errorf("Approve with A's hash passed while B is on disk")
	}
	// Shown B, approved B: the base is B's exact bytes.
	b, h, _, err := e.File("b", item, false)
	if err != nil || !bytes.Equal(b, B) {
		t.Fatalf("File: %q %v", b, err)
	}
	it, err := e.Approve("b", item, h)
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if it.Base != gitx.BlobHash(B) {
		t.Errorf("base %s, want %s", it.Base, gitx.BlobHash(B))
	}
}

// Finding 33: clean filters of .gitattributes are never run. With a custom filter (that leaves a
// marker and rewrites the content) on *.md and an lfs filter whose program is missing but
// required on *.pdf, items are hashed, approved and diffed by their exact bytes, the bases in the
// object store hold those bytes, and the filter program never runs.
func TestRgBytesCleanFiltersAreNeverRun(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "b", "w1")
	e := f.e
	marker := filepath.Join(filepath.Dir(e.Workspace()), "filter-ran")
	cfg := [][2]string{
		{"filter.evil.clean", "sh -c 'touch " + filepath.ToSlash(marker) + "; echo rewritten'"},
		{"filter.evil.smudge", "cat"},
		{"filter.evil.required", "true"},
		{"filter.lfs.clean", "git-lfs-not-installed-anywhere clean -- %f"},
		{"filter.lfs.smudge", "git-lfs-not-installed-anywhere smudge -- %f"},
		{"filter.lfs.process", "git-lfs-not-installed-anywhere filter-process"},
		{"filter.lfs.required", "true"},
		{"diff.evil.textconv", "sh -c 'touch " + filepath.ToSlash(marker) + "; cat'"},
	}
	// The repository's settings hold for every one of its worktrees.
	for _, kv := range cfg {
		rvGit(t, f.p.Repo, "config", kv[0], kv[1])
	}
	f.write(".gitattributes", "*.md filter=evil diff=evil\n*.pdf filter=lfs diff=lfs merge=lfs -text\n")
	// The fixture is live: git itself runs the filter on a path-bound hash in the worktree.
	if out, err := rvGitTry(f.dir, "hash-object", "--path=openspec/x.md", "--stdin"); err != nil {
		t.Logf("fixture hash-object: %s %v", out, err)
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("fixture: the evil filter did not run for git itself: %v", err)
	}
	os.Remove(marker)

	md := []byte("# Title\n\nbody\n")
	pdf := append([]byte("%PDF-1.4\n"), bytes.Repeat([]byte{0x00, 0xff, 0x10}, 100)...)
	rvWriteBytes(t, filepath.Join(f.docs, "a.md"), md)
	rvWriteBytes(t, filepath.Join(f.docs, "a.pdf"), pdf)
	rvWriteBytes(t, filepath.Join(f.dir, "src", "notes.md"), md) // code: a text file outside openspec/
	for _, c := range []struct {
		rel, kind string
		content   []byte
	}{{"openspec/a.md", "markdown", md}, {"openspec/a.pdf", "pdf", pdf}, {"src/notes.md", "code", md}} {
		item := f.item(c.rel)
		f.mark(c.rel)
		f.look()
		want := gitx.BlobHash(c.content)
		if it := f.get(item); it == nil || it.Kind != c.kind || it.Hash != want {
			t.Errorf("%s: listed as %+v, want kind %s and the hash of its bytes %s", c.rel, it, c.kind, want)
		}
		if h := RgBytesHashOf(t, e, "b", item); h != want {
			t.Errorf("%s: Items hash %s, want the hash of its bytes %s", c.rel, h, want)
		}
		if _, err := e.Comment("b", item, json.RawMessage(`{"line":1}`), "note", want); err != nil {
			t.Errorf("%s: Comment refused: %v", c.rel, err)
		}
		it, err := e.Approve("b", item, want)
		if err != nil {
			t.Fatalf("%s: Approve refused under a filter: %v", c.rel, err)
		}
		if it.Base != want {
			t.Errorf("%s: base %s, want %s", c.rel, it.Base, want)
		}
		if b, err := exec.Command("git", "-C", f.p.Repo, "cat-file", "blob", want).Output(); err != nil || !bytes.Equal(b, c.content) {
			t.Errorf("%s: the base blob does not hold the exact bytes: %q (err %v)", c.rel, b, err)
		}
		if refs, _ := gitx.Refs(f.p.Repo); !strings.Contains(strings.Join(refs, " "), want) {
			t.Errorf("%s: base %s is not kept under a hub ref: %v", c.rel, want, refs)
		}
	}
	// A change, the look that finds it and its diff do not run the filter or the textconv either.
	f.write("openspec/a.md", "# Title\n\nbody changed\n")
	f.look()
	if it := f.get(f.doc("a.md")); it == nil || it.State != "needs_review" || it.Hash != gitx.BlobHash([]byte("# Title\n\nbody changed\n")) {
		t.Errorf("the changed doc after a look is %+v, want it waiting with the hash of its bytes", it)
	}
	out, err := e.Diff("b", f.doc("a.md"))
	if err != nil {
		t.Fatalf("Diff: %v", err)
	}
	if !strings.Contains(out, "+body changed") || !strings.Contains(out, "-body") || strings.Contains(out, "rewritten") {
		t.Errorf("Diff does not show the exact bytes: %q", out)
	}
	if _, err := os.Stat(marker); err == nil {
		t.Errorf("a clean filter or textconv of the repository ran during hash, approve, look or diff")
	}
}
