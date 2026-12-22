package core

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"
)

// A repository's diff driver never runs inside the hub, even when .gitattributes binds it to
// every path: for a document and for code, new, and changed since master approved it.
func TestRg3DiffRunsNoTextconv(t *testing.T) {
	f := Rg2Engine(t, 0)
	e := f.e
	marker := filepath.Join(t.TempDir(), "textconv-ran")
	// The repository's settings hold for every one of its worktrees.
	rvGit(t, f.p.Repo, "config", "diff.evil.textconv", "sh -c 'touch "+filepath.ToSlash(marker)+"; cat \"$0\"'")
	f.write(".gitattributes", "* diff=evil\n")
	// The fixture is live: plain git runs the driver on a diff of the worktree's file.
	f.write("openspec/probe.md", "probe\n")
	rvGitTry(f.dir, "diff", "--no-index", "--textconv", "/dev/null", "openspec/probe.md")
	if _, err := os.Stat(marker); err != nil {
		t.Fatalf("fixture: the textconv did not run for git itself: %v", err)
	}
	os.Remove(marker)
	os.Remove(filepath.Join(f.docs, "probe.md"))

	for _, rel := range []string{"openspec/a.md", "src/a.py"} {
		f.write(rel, "one\n")
		f.mark(rel)
		if _, err := e.Diff(f.p.ID, f.item(rel)); err != nil {
			t.Fatal(err)
		}
		f.approve(rel)
		f.write(rel, "two\n")
		f.look()
		if _, err := e.Diff(f.p.ID, f.item(rel)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(marker); err == nil {
		t.Fatalf("the repository's textconv ran inside the hub's Diff")
	}
}

// A file whose folder became a file, or that sits behind a loop of links, has left review.
func TestRg3NotDirAndLoopAreGone(t *testing.T) {
	f := Rg2Engine(t, 0)
	e := f.e
	f.write("openspec/a/b.md", "one\n")
	f.write("openspec/l/c.md", "two\n")
	for _, rel := range []string{"openspec/a/b.md", "openspec/l/c.md"} {
		f.mark(rel)
	}
	os.RemoveAll(filepath.Join(f.docs, "a"))
	os.WriteFile(filepath.Join(f.docs, "a"), []byte("a file now\n"), 0o644)
	os.RemoveAll(filepath.Join(f.docs, "l"))
	os.Symlink(filepath.Join(f.docs, "l"), filepath.Join(f.docs, "l")) // a link to itself
	f.look()
	f.look()
	items, _ := e.Items(f.p.ID, "", "")
	for _, it := range items {
		if it.Item == f.doc("a/b.md") || it.Item == f.doc("l/c.md") {
			t.Errorf("a gone file is still in review: %+v", it)
		}
	}
	// What waits is the file the folder became: a changed file of the worktree like any other.
	if names := f.names(); !reflect.DeepEqual(names, []string{f.doc("a")}) {
		t.Fatalf("the items are %v, want the file the folder became alone", names)
	}
}

type rg3Channel struct {
	mu   sync.Mutex
	sent []string
}

func (c *rg3Channel) Name() string { return "test" }
func (c *rg3Channel) Send(_ context.Context, text string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sent = append(c.sent, text)
	return nil
}

// What entered the inbox and was not told when the hub stopped is told after it starts again.
func TestRg3RestartTellsWhatWasNotTold(t *testing.T) {
	varDir := filepath.Join(t.TempDir(), "var")
	e := Rg2Open(t, varDir, 0, NewNotifier(time.Hour, &rg3Channel{}, nil))
	f := fxOn(t, e, "r3", "w1")
	f.write("openspec/a.md", "one\n")
	f.mark("openspec/a.md")
	e.Close()
	ch := &rg3Channel{}
	Rg2Open(t, varDir, 0, NewNotifier(50*time.Millisecond, ch, nil))
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		ch.mu.Lock()
		n := len(ch.sent)
		ch.mu.Unlock()
		if n > 0 {
			if ch.sent[0] != "r3 · to review: w1:openspec/a.md" {
				t.Fatalf("told %q", ch.sent[0])
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("w1:openspec/a.md waits in the inbox after the restart but master was never told")
}

// A worktree's file is one item, named through its worktree only: a worktree whose folder lies
// inside another worktree's folder is no folder of that one, and its files are no files of it.
func TestRg3WorktreeFileHasOneName(t *testing.T) {
	f := Rg2Engine(t, 0)
	e := f.e
	inner := filepath.Join(f.docs, "inner")
	rvGit(t, f.p.Repo, "worktree", "add", "-q", "-b", "wt-inner", inner)
	rvWrite(t, filepath.Join(inner, "notes.md"), "# notes\n")
	f.look()
	if names := f.names(); !reflect.DeepEqual(names, []string{"inner:notes.md"}) {
		t.Fatalf("the items are %v, want the inner worktree's file under its own name alone", names)
	}
	_, err := e.Review(f.agent, f.doc("inner/notes.md"), "", true, "")
	Rg2Refused(t, "a worktree's file named through the worktree its folder lies in", err, 400)
	f.look()
	if names := f.names(); !reflect.DeepEqual(names, []string{"inner:notes.md"}) {
		t.Errorf("the items are %v, want inner:notes.md alone: one file has one name", names)
	}
}
