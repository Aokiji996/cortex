package core

// Regression tests of the second round of fixes: one test (or a few) per fix, each replaying the
// scenario the fix is about and asserting the fixed behaviour, on the files of a worktree. Every
// top-level name starts with Rg2 (or TestRg2) so that it cannot clash with other test files of
// the package.

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys/systest"
)

// ---- helpers ----

// Rg2Open opens a hub on a store folder of the caller's own, with the given grace for a
// gone file (0 for the default). Its workspace is the folder ws beside the store, so the same
// store folder opens the same workspace again. With a notifier, master is away: Notify sends.
func Rg2Open(t *testing.T, varDir string, grace time.Duration, n *Notifier) *Engine {
	t.Helper()
	e := fxOpen(t, Config{Var: varDir, Workspace: filepath.Join(filepath.Dir(varDir), "ws"), MissingGrace: grace, Notify: n})
	if n != nil {
		if _, err := e.SetAway(true); err != nil {
			t.Fatalf("SetAway: %v", err)
		}
	}
	return e
}

// Rg2Engine opens a hub on temporary folders, with project "r2", its worktree w1 and the
// agent that works there.
func Rg2Engine(t *testing.T, grace time.Duration) *fx {
	t.Helper()
	return fxOn(t, Rg2Open(t, filepath.Join(t.TempDir(), "var"), grace, nil), "r2", "w1")
}

// Rg2Refused fails unless err is a hub refusal with the given status.
func Rg2Refused(t *testing.T, what string, err error, status int) {
	t.Helper()
	if err == nil {
		t.Errorf("%s: accepted, want a refusal with status %d", what, status)
		return
	}
	var ce *Error
	if !errors.As(err, &ce) {
		t.Errorf("%s: %T %v, want a hub refusal with status %d", what, err, err, status)
		return
	}
	if ce.Status != status {
		t.Errorf("%s: refused %d %s (%s), want status %d", what, ce.Status, ce.Code, ce.Message, status)
	}
}

// Rg2Listed answers whether Items lists the item (and its hash).
func Rg2Listed(t *testing.T, e *Engine, project, item string) (bool, string) {
	t.Helper()
	items, err := e.Items(project, "", "")
	if err != nil {
		t.Fatalf("Items: %v", err)
	}
	for _, it := range items {
		if it.Item == item {
			return true, it.Hash
		}
	}
	return false, ""
}

// Rg2WorktreeNames answers the names of a project's worktrees, as Worktrees lists them.
func Rg2WorktreeNames(t *testing.T, e *Engine, project string) []string {
	t.Helper()
	ws, err := e.Worktrees(project)
	if err != nil {
		t.Fatalf("Worktrees: %v", err)
	}
	names := []string{}
	for _, w := range ws {
		names = append(names, w.Name)
	}
	return names
}

// Rg2InTime runs f and fails when it does not come back within d; when it hangs, release is run
// so that the test can end.
func Rg2InTime(t *testing.T, d time.Duration, what string, f func(), release func()) {
	t.Helper()
	done := make(chan struct{})
	go func() { defer close(done); f() }()
	select {
	case <-done:
	case <-time.After(d):
		t.Errorf("%s did not come back within %v", what, d)
		if release != nil {
			release()
		}
		<-done
	}
}

// ---- fix 1: read stats the resolved path and refuses non-regular files before opening ----

// A named pipe or a folder at an item's path is refused at once, by every look and by review,
// without opening it (opening a pipe for reading waits for a writer, under the hub's lock).
func TestRg2ReadRefusesNonRegularBeforeOpening(t *testing.T) {
	f := Rg2Engine(t, time.Hour)
	e := f.e
	item := f.doc("a.md")
	doc := filepath.Join(f.docs, "a.md")
	f.write("openspec/a.md", "one\n")
	hash := gitx.BlobHash([]byte("one\n"))
	f.mark("openspec/a.md")
	os.Remove(doc)
	if err := systest.Mkfifo(doc); err != nil {
		t.Skipf("mkfifo: %v", err)
	}
	// A pipe reached through a link inside the folder is the same: the resolved path is checked.
	if err := os.Symlink("a.md", filepath.Join(f.docs, "via.md")); err != nil {
		t.Fatal(err)
	}
	release := func() { RgBytesReleaser(t, doc) }
	var err error
	Rg2InTime(t, 2*time.Second, "File on a pipe", func() { _, _, _, err = e.File("r2", item, false) }, release)
	Rg2Refused(t, "File on a pipe", err, http.StatusBadRequest)
	Rg2InTime(t, 2*time.Second, "Comment on a pipe", func() { _, err = e.Comment("r2", item, nil, "x", hash) }, release)
	Rg2Refused(t, "Comment on a pipe", err, http.StatusBadRequest)
	Rg2InTime(t, 2*time.Second, "Approve on a pipe", func() { _, err = e.Approve("r2", item, hash) }, release)
	Rg2Refused(t, "Approve on a pipe", err, http.StatusBadRequest)
	Rg2InTime(t, 2*time.Second, "Review need:true on a pipe", func() { _, err = e.Review(f.agent, item, "", true, "") }, release)
	Rg2Refused(t, "Review need:true on a pipe", err, http.StatusBadRequest)
	Rg2InTime(t, 2*time.Second, "Review need:true on a link to a pipe", func() { _, err = e.Review(f.agent, f.doc("via.md"), "", true, "") }, release)
	Rg2Refused(t, "Review need:true on a link to a pipe", err, http.StatusBadRequest)
	// The hub's own look opens no pipe either, and leaves the item as it is.
	Rg2InTime(t, 10*time.Second, "the hub's look with a pipe", func() { f.look(); f.look() }, release)
	var items []Item
	Rg2InTime(t, 2*time.Second, "Items with a pipe", func() { items, err = e.Items("r2", "", "") }, release)
	if err != nil {
		t.Fatalf("Items with a pipe: %v", err)
	}
	listed := false
	for _, it := range items {
		if it.Item == item {
			listed = true
			if it.Hash != "" {
				t.Errorf("a.md as a pipe got hash %q, want none", it.Hash)
			}
		}
	}
	if !listed {
		t.Errorf("a.md as a pipe left review: it is there (no grace passed), only unreadable")
	}

	// A folder is no plain file either.
	if err := os.MkdirAll(filepath.Join(f.docs, "dir.md"), 0o755); err != nil {
		t.Fatal(err)
	}
	Rg2InTime(t, 2*time.Second, "Review on a folder", func() { _, err = e.Review(f.agent, f.doc("dir.md"), "", true, "") }, nil)
	Rg2Refused(t, "Review need:true on a folder", err, http.StatusBadRequest)
}

// ---- fix 2: the workspace and the folder worktrees lie in may be reached through links; a link
// to a worktree's folder is no worktree ----

func TestRg2ProjectFoldersMayBeLinks(t *testing.T) {
	root := t.TempDir()
	realWs, realOrca := filepath.Join(root, "real", "ws"), filepath.Join(root, "real", "orca")
	for _, d := range []string{realWs, realOrca, filepath.Join(root, "linked")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// The workspace the hub is given is a link, and so is the folder the worktrees lie in.
	ws := filepath.Join(root, "linked", "ws")
	if err := os.Symlink(realWs, ws); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(realOrca, filepath.Join(root, "linked", "orca")); err != nil {
		t.Fatal(err)
	}
	e := fxOpen(t, Config{Workspace: ws})
	f := fxOn(t, e, "ln", "w1")
	realRepo := filepath.Join(realWs, "01-projects", "ln")
	if f.p.Repo != filepath.Join(ws, "01-projects", "ln") || !f.p.There {
		t.Fatalf("the project of a linked workspace is %+v, want it there at %s", f.p, filepath.Join(ws, "01-projects", "ln"))
	}
	if want := filepath.Join(realOrca, "workspaces", "ln", "w1"); f.dir != want {
		t.Fatalf("the fixture's worktree lies at %s, want %s behind the link", f.dir, want)
	}

	f.write("openspec/a.md", "alpha\n")
	if _, err := e.Review(f.agent, f.doc("a.md"), "", true, ""); err != nil {
		t.Fatalf("Review a doc of a worktree reached through a link: %v", err)
	}
	want := gitx.BlobHash([]byte("alpha\n"))
	if ok, h := Rg2Listed(t, e, "ln", f.doc("a.md")); !ok || h != want {
		t.Errorf("a.md of a worktree reached through a link: listed %v hash %q, want %q", ok, h, want)
	}
	if _, err := e.Approve("ln", f.doc("a.md"), want); err != nil {
		t.Errorf("Approve in a linked workspace: %v", err)
	} else if refs := rvRefs(t, realRepo); len(refs) != 1 || refs[0] != want {
		t.Errorf("the base of a.md: refs %v in the real repository, want [%s]", refs, want)
	}
	if _, err := e.Diff("ln", f.doc("a.md")); err != nil {
		t.Errorf("Diff in a linked workspace: %v", err)
	}

	f.write("src/x.go", "package x\n")
	f.mark("src/x.go")
	if _, err := e.Approve("ln", f.item("src/x.go"), gitx.BlobHash([]byte("package x\n"))); err != nil {
		t.Errorf("Approve code in a linked workspace: %v", err)
	}

	// Another real worktree of that repository is watched; a link to its folder, beside it, is no
	// worktree: git does not list it.
	wt := fxWorktree(t, f.p, "real")
	rvWrite(t, filepath.Join(wt, "src", "y.go"), "package y\n")
	f.look()
	if ok, h := Rg2Listed(t, e, "ln", "real:src/y.go"); !ok || h != gitx.BlobHash([]byte("package y\n")) {
		t.Errorf("code in another worktree of a linked workspace: listed %v hash %q", ok, h)
	}
	if err := os.Symlink(wt, filepath.Join(filepath.Dir(wt), "alias")); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(filepath.Dir(wt), "alias", "src", "y.go")); err != nil || string(b) != "package y\n" {
		t.Fatalf("fixture: the alias does not lead to the worktree: %q %v", b, err)
	}
	_, err := e.Review(f.agent, "alias:src/y.go", "", true, "")
	Rg2Refused(t, "Review through a link to a worktree's folder", err, http.StatusNotFound)
	f.look()
	if ok, _ := Rg2Listed(t, e, "ln", "alias:src/y.go"); ok {
		t.Errorf("alias:src/y.go is in review through a link to a worktree's folder")
	}
	if names := Rg2WorktreeNames(t, e, "ln"); !reflect.DeepEqual(names, []string{"real", "w1"}) {
		t.Errorf("the worktrees of a linked workspace are %v, want real and w1", names)
	}
}

// A worktree whose folder became a link to another worktree's folder gives that worktree's files
// no second name: the link is no worktree of its own.
func TestRg2WorktreeFolderLinkedToAnotherWorktreeIsNoSecondName(t *testing.T) {
	f := Rg2Engine(t, 0)
	e := f.e
	other := fxWorktree(t, f.p, "real")
	alias := fxWorktree(t, f.p, "alias")
	rvWrite(t, filepath.Join(other, "openspec", "n.md"), "# n\n")
	if err := os.RemoveAll(alias); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(other, alias); err != nil {
		t.Fatal(err)
	}
	if list := rvGit(t, f.p.Repo, "worktree", "list", "--porcelain"); !strings.Contains(list, "worktree "+filepath.ToSlash(alias)+"\n") {
		t.Fatalf("fixture: git no longer lists the worktree whose folder became a link:\n%s", list)
	}
	f.look()
	f.look()
	if names := f.names(); len(names) != 1 || names[0] != "real:openspec/n.md" {
		t.Errorf("the items are %v, want real:openspec/n.md alone: one file has one name", names)
	}
	_, err := e.Review(f.agent, "alias:openspec/n.md", "", true, "")
	rvAnyRefusal(t, "Review through a worktree folder that is a link to another worktree", err)
	if ok, _ := Rg2Listed(t, e, "r2", "alias:openspec/n.md"); ok {
		t.Errorf("alias:openspec/n.md is in review through a linked worktree folder")
	}
	if names := Rg2WorktreeNames(t, e, "r2"); !reflect.DeepEqual(names, []string{"real", "w1"}) {
		t.Errorf("the worktrees are %v, want real and w1: a link to real's folder is no worktree of its own", names)
	}
}

// ---- fix 3: a dangling link counts as gone (after the grace) ----

func TestRg2DanglingLinkLeavesAfterTheGrace(t *testing.T) {
	const grace = 400 * time.Millisecond
	f := Rg2Engine(t, grace)
	e := f.e
	// c.md stands in what the worktree's files are compared with; a.md and b.md are new.
	f.write("openspec/c.md", "c\n")
	f.merge()
	f.write("openspec/a.md", "a\n")
	f.write("openspec/real.md", "r\n")
	if err := os.Symlink("real.md", filepath.Join(f.docs, "b.md")); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{"a.md", "b.md"} {
		if _, err := e.Review(f.agent, f.doc(rel), "", true, ""); err != nil {
			t.Fatalf("Review %s: %v", rel, err)
		}
	}
	// a.md and c.md become links to nothing; b.md stays a link to a file that is there.
	for _, rel := range []string{"a.md", "c.md"} {
		os.Remove(filepath.Join(f.docs, rel))
		if err := os.Symlink("gone.md", filepath.Join(f.docs, rel)); err != nil {
			t.Fatal(err)
		}
	}
	f.look()
	if ok, _ := Rg2Listed(t, e, "r2", f.doc("a.md")); !ok {
		t.Fatalf("a.md left review at once when it became a dangling link: the grace must hold it")
	}
	if ok, _ := Rg2Listed(t, e, "r2", f.doc("c.md")); ok {
		t.Fatalf("c.md waits as a deletion at once when it became a dangling link: the grace must pass first")
	}
	time.Sleep(grace + 200*time.Millisecond)
	f.look()
	if ok, _ := Rg2Listed(t, e, "r2", f.doc("a.md")); ok {
		t.Errorf("a.md, a dangling link for longer than the grace, is still in review (a dangling link must count as gone)")
	}
	if ok, h := Rg2Listed(t, e, "r2", f.doc("b.md")); !ok || h != gitx.BlobHash([]byte("r\n")) {
		t.Errorf("b.md, a link to a file that is there: listed %v hash %q, want listed with the target's hash", ok, h)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = 'r2' AND item = ?`, f.doc("a.md")); n != 0 {
		t.Errorf("a.md still has %d row(s)", n)
	}
	// A file that stands in what it is compared with, gone the same way, is a deletion master decides.
	if it := f.get(f.doc("c.md")); it == nil || !it.Gone || it.Hash != goneHash || it.State != "needs_review" {
		t.Errorf("c.md, a file of the baseline that became a dangling link, is %+v after the grace, want it waiting as a deletion", it)
	}
}

// ---- fix 4: read takes a context and changes nothing when it is cancelled ----

// Rg2Commented puts an outer thing of the worktree in review by its holder and has master comment
// on it: a Send of that one comment.
func Rg2Commented(f *fx, name string) {
	f.t.Helper()
	if _, err := f.e.Review(f.agent, name, "outer", true, "https://example.invalid/"+name); err != nil {
		f.t.Fatalf("Review %s: %v", name, err)
	}
	if _, err := f.e.Comment(f.p.ID, f.item(name), nil, "Fix "+name+".", ""); err != nil {
		f.t.Fatalf("Comment %s: %v", name, err)
	}
}

// Rg2Unread fails unless the worktree lists that many things its holder has not read.
func Rg2Unread(f *fx, what string, want int) {
	f.t.Helper()
	if got := f.state().Unread; got != want {
		f.t.Errorf("%s: %s lists %d unread, want %d", what, f.wt, got, want)
	}
}

// Rg2Read answers whether items shows the holder the one comment on an outer thing of its
// worktree as read.
func Rg2Read(f *fx, in StandIn, name string) bool {
	f.t.Helper()
	st, err := f.e.Stand(in)
	if err != nil {
		f.t.Fatalf("items %+v: %v", in, err)
	}
	for _, it := range st.Items {
		if it.Item == f.item(name) {
			if len(it.Comments) != 1 {
				f.t.Fatalf("items %+v shows %d comments on %s, want 1", in, len(it.Comments), it.Item)
			}
			return it.Comments[0].Read
		}
	}
	f.t.Fatalf("items %+v does not list %s: %+v", in, f.item(name), st.Items)
	return false
}

// That a read whose caller went away marks nothing read, and that the read after it brings
// everything, is TestReadMarksEverythingReadTogether. What this adds: the refusal is the
// context's own error, the answered question is not dropped, and nothing is told on the stream.
func TestRg2CancelledReadIsTheContextsErrorAndTellsNothing(t *testing.T) {
	f := Rg2Engine(t, 0)
	Rg2Commented(f, "page")
	q := hdAsk(f, "Port?")
	if _, err := f.e.AnswerQuestion(q, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	evs := addEvents(t, f.e)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r, err := f.e.Read(ctx, f.agent)
	if r != nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("Read with a cancelled context: %+v, %v; want context.Canceled", r, err)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM questions WHERE id = ?`, q); n != 1 {
		t.Errorf("a cancelled read dropped the answered question (%d rows left)", n)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments WHERE read = 1`); n != 0 {
		t.Errorf("a cancelled read marked %d comments read", n)
	}
	if told := addDrain(evs); len(told) != 0 {
		t.Errorf("a cancelled read told the stream %+v", told)
	}
	Rg2Unread(f, "after a cancelled read (a comment and an answer)", 2)

	got := f.read()
	if len(got.Comments) != 1 || len(got.Answers) != 1 || got.Answers[0].ID != q {
		t.Errorf("the read after the cancelled one: %d items with comments, %d answers; want 1 and 1", len(got.Comments), len(got.Answers))
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM questions WHERE id = ?`, q); n != 0 {
		t.Errorf("the answered question was not dropped by the holder's read")
	}
	Rg2Unread(f, "after the read", 0)
}

// ---- fix 5: items marks nothing read, only read does ----

func TestRg2ItemsMarksNothingOnlyReadDoes(t *testing.T) {
	f := Rg2Engine(t, 0)
	g := f.other("w2")
	Rg2Commented(f, "page")
	Rg2Commented(g, "page")
	// items marks nothing read, however often and in whatever form it is asked: an items whose
	// answer is lost must lose nothing.
	for i := 0; i < 3; i++ {
		for _, in := range []StandIn{{Agent: f.agent}, {Project: "r2"}, {Project: "r2", Worktree: "w1"}, {Agent: f.agent, Kind: "outer", State: "commented"}} {
			if Rg2Read(f, in, "page") {
				t.Fatalf("items %+v, call %d, shows a comment its holder never read as read", in, i+1)
			}
		}
		Rg2Unread(f, "after items", 1)
	}
	// Nor does anything else that answers the items or the worktree: the page's list, the
	// worktree's page, the inbox, and a take of what the id holds, which still counts it.
	if it := f.get(f.item("page")); it == nil || len(it.Comments) != 1 || it.Comments[0].Read {
		t.Fatalf("the page's items: %+v", it)
	}
	if page, err := f.e.Worktree("r2", "w1"); err != nil || page.Worktree.Unread != 1 {
		t.Fatalf("the worktree's page: %+v, %v", page, err)
	}
	if _, err := f.e.Inbox(); err != nil {
		t.Fatal(err)
	}
	if r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent}); err != nil || r.Agent != f.agent || r.Unread != 1 {
		t.Fatalf("a take of what the id holds: %+v, %v; want the same id and 1 unread", r, err)
	}
	Rg2Unread(f, "after every call but read", 1)
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments WHERE read = 1`); n != 0 {
		t.Fatalf("%d comments are marked read before any read", n)
	}
	// The holder's read marks what it read, of its own worktree alone.
	if r := f.read(); len(r.Comments) != 1 || r.Comments[0].Item != f.item("page") {
		t.Fatalf("the holder's read: %+v", r)
	}
	Rg2Unread(f, "after its holder's read", 0)
	Rg2Unread(g, "after the read of another worktree's holder", 1)
	if !Rg2Read(f, StandIn{Agent: f.agent}, "page") {
		t.Errorf("items shows the comment its holder read as not read")
	}
	if Rg2Read(g, StandIn{Agent: g.agent}, "page") {
		t.Errorf("the read of w1's holder marked the comment on w2's item read")
	}
	// A comment that comes after the read is unread, and items still marks nothing.
	Rg2Commented(f, "page-2")
	for i := 0; i < 2; i++ {
		if Rg2Read(f, StandIn{Agent: f.agent}, "page-2") || !Rg2Read(f, StandIn{Agent: f.agent}, "page") {
			t.Errorf("items, call %d after a new comment: the new one must be unread and the old one read", i+1)
		}
		Rg2Unread(f, "after a new comment and items", 1)
	}
	if r := f.read(); len(r.Comments) != 1 || r.Comments[0].Item != f.item("page-2") {
		t.Errorf("the read after a new comment brings %+v, want the new comment alone", r.Comments)
	}
}

// ---- fix 6: a take that replaces the holder tells again what is still open; a take of what the
// id holds, and a take of another worktree, clear nothing ----

func TestRg2TakeTellsAgainOnlyWhenItReplaces(t *testing.T) {
	f := Rg2Engine(t, 0)
	g := f.other("w2")
	Rg2Commented(f, "page")
	Rg2Commented(g, "page")
	for _, w := range []*fx{f, g} {
		if r := w.read(); len(r.Comments) != 1 {
			t.Fatalf("the read of %s's holder: %+v", w.wt, r)
		}
		Rg2Unread(w, "after its holder's read", 0)
	}
	// The session that holds the worktree takes it again with its id: nothing changes, and what
	// it read stays read.
	if r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent}); err != nil || r.Agent != f.agent || r.Replaced != nil || r.Unread != 0 {
		t.Fatalf("a take of what the id holds: %+v, %v", r, err)
	}
	Rg2Unread(f, "after a take of what the id holds", 0)
	if r := f.read(); len(r.Comments) != 0 {
		t.Errorf("the read after a take of what the id holds brings %+v again", r.Comments)
	}
	// A session that names no id (as one that lost it with its context) is a new holder, also of
	// the same type: it is told again the comment that still stands on the item. Every such take
	// tells again.
	old := f.agent
	for i := 0; i < 2; i++ {
		r := f.take("cc")
		if r.Agent == f.agent || r.Replaced == nil || r.Replaced.Client != "cc" || r.Unread != 1 {
			t.Fatalf("take %d with no id: %+v, want a new holder with 1 unread", i+1, r)
		}
		f.agent = r.Agent
		Rg2Unread(f, "after a take that replaced the holder", 1)
		got := f.read()
		if len(got.Comments) != 1 || got.Comments[0].Item != f.item("page") || len(got.Comments[0].Comments) != 1 || got.Comments[0].Comments[0].Text != "Fix page." {
			t.Errorf("the new holder's read after take %d: %+v", i+1, got)
		}
		Rg2Unread(f, "after the new holder's read", 0)
	}
	_, err := f.e.Read(context.Background(), old)
	rvRefusal(t, "a read with the id of before the takes", err, http.StatusConflict, "replaced")
	// A take of one worktree clears nothing of what another worktree's holder read.
	Rg2Unread(g, "after takes of another worktree", 0)
	if r := g.read(); len(r.Comments) != 0 {
		t.Errorf("the holder of w2 is told again after takes of w1: %+v", r.Comments)
	}
	if err := f.e.Holds("cc", g.agent); err != nil {
		t.Errorf("the holder of w2 after takes of w1: %v", err)
	}
}

// ---- fix 9: review need:false with a kind refuses a row of another side ----

func TestRg2TakeOutWithAKindOfAnotherSideIsRefused(t *testing.T) {
	f := Rg2Engine(t, time.Hour)
	e := f.e
	// The files stand in the baseline: an item of a file that is what it started as may be taken out.
	f.write("openspec/b.md", "b\n")
	f.write("src/c.md", "c\n")
	f.merge()

	// An outer thing and a doc can be named alike: the kind says which one is meant.
	outer := f.doc("a.md")
	if _, err := e.Review(f.agent, outer, "outer", true, "https://example.invalid/a"); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"markdown", "latex", "pdf", "code"} {
		_, err := e.Review(f.agent, outer, kind, false, "")
		Rg2Refused(t, "need:false as "+kind+" on an outer row", err, http.StatusNotFound)
	}
	if it := f.get(outer); it == nil || it.Kind != "outer" {
		t.Fatalf("the outer row after refused take-outs: %+v, want it still in review", it)
	}
	if r, err := e.Review(f.agent, outer, "outer", false, ""); err != nil || !r.Removed {
		t.Errorf("need:false as outer: %+v, %v; want removed", r, err)
	}

	// A doc's row is not taken out as an outer thing or as code, but is as another doc kind.
	f.mark("openspec/b.md")
	for _, kind := range []string{"outer", "code"} {
		_, err := e.Review(f.agent, f.doc("b.md"), kind, false, "")
		Rg2Refused(t, "need:false as "+kind+" on a markdown row", err, http.StatusNotFound)
	}
	if it := f.get(f.doc("b.md")); it == nil || it.Kind != "markdown" {
		t.Fatalf("the markdown row after refused take-outs: %+v", it)
	}
	if r, err := e.Review(f.agent, f.doc("b.md"), "latex", false, ""); err != nil || !r.Removed {
		t.Errorf("need:false as latex on a markdown row (same side): %+v, %v; want removed", r, err)
	}

	// A code row named like a doc is taken out as code only.
	f.mark("src/c.md")
	_, err := e.Review(f.agent, f.item("src/c.md"), "outer", false, "")
	Rg2Refused(t, "need:false as outer on a code row", err, http.StatusNotFound)
	_, err = e.Review(f.agent, f.item("src/c.md"), "markdown", false, "")
	Rg2Refused(t, "need:false as markdown on a code row", err, http.StatusNotFound)
	if it := f.get(f.item("src/c.md")); it == nil || it.Kind != "code" {
		t.Fatalf("the code row after refused take-outs: %+v", it)
	}
	if r, err := e.Review(f.agent, f.item("src/c.md"), "code", false, ""); err != nil || !r.Removed {
		t.Errorf("need:false as code: %+v, %v; want removed", r, err)
	}
}

// ---- fix 10: a new arrival re-arms the notifier earlier; a failing channel never spins ----

// Rg2Channel is a fake channel whose sends can fail and can be held until released.
type Rg2Channel struct {
	mu      sync.Mutex
	fail    int           // how many of the next sends fail
	hold    chan struct{} // when set, a send waits on it (one receive per send)
	started chan string   // when set, each send says its text here as it starts
	calls   []string
	sent    []string
}

func (c *Rg2Channel) Name() string { return "rg2-fake" }

func (c *Rg2Channel) Send(ctx context.Context, text string) error {
	c.mu.Lock()
	c.calls = append(c.calls, text)
	hold, started := c.hold, c.started
	c.mu.Unlock()
	if started != nil {
		started <- text
	}
	if hold != nil {
		select {
		case <-hold:
		case <-ctx.Done():
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.fail > 0 {
		c.fail--
		return context.DeadlineExceeded
	}
	c.sent = append(c.sent, text)
	return nil
}

func (c *Rg2Channel) snapshot() (calls, sent []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.calls...), append([]string(nil), c.sent...)
}

// Rg2Inbox is a fake inbox for a notifier alone.
type Rg2Inbox struct {
	mu   sync.Mutex
	keys map[string]string
}

func (b *Rg2Inbox) set(key, project string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.keys[key] = project
}

func (b *Rg2Inbox) clear() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.keys = map[string]string{}
}

func (b *Rg2Inbox) get() map[string]string {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := map[string]string{}
	for k, p := range b.keys {
		out[k] = p
	}
	return out
}

func Rg2Notifier(t *testing.T, after time.Duration, ch Channel) (*Notifier, *Rg2Inbox) {
	n := NewNotifier(after, ch, nil)
	in := &Rg2Inbox{keys: map[string]string{}}
	n.inbox = in.get
	t.Cleanup(func() {
		in.clear()
		n.mu.Lock()
		for k := range n.pending {
			delete(n.pending, k)
		}
		if n.timer != nil {
			n.timer.Stop()
		}
		n.mu.Unlock()
	})
	return n, in
}

// Rg2Armed waits until the notifier is not sending and has a timer armed.
func Rg2Armed(t *testing.T, n *Notifier) time.Time {
	t.Helper()
	var due time.Time
	dlvEventually(t, "the notifier re-armed after its send", 3*time.Second, func() bool {
		n.mu.Lock()
		defer n.mu.Unlock()
		due = n.due
		return !n.firing && n.timer != nil
	})
	return due
}

// After failures the retry is far off; a new arrival must not wait for it.
func TestRg2NewArrivalIsNotHeldByTheBackoff(t *testing.T) {
	ch := &Rg2Channel{fail: 3}
	n, in := Rg2Notifier(t, time.Millisecond, ch)
	in.set("q:1", "p")
	n.Added("q:1", "p")
	dlvEventually(t, "three failed sends", 5*time.Second, func() bool {
		calls, _ := ch.snapshot()
		return len(calls) >= 3
	})
	due := Rg2Armed(t, n)
	if left := time.Until(due); left < 200*time.Millisecond {
		t.Fatalf("after three failures the retry is due in %v; the test needs a back-off of some 400ms", left)
	}
	start := time.Now()
	in.set("q:2", "p")
	n.Added("q:2", "p")
	dlvEventually(t, "the send of the new arrival", 3*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) >= 1
	})
	if took := time.Since(start); took > 150*time.Millisecond {
		t.Errorf("the new arrival was told %v after it came, held by the back-off of earlier failures", took)
	}
	if _, sent := ch.snapshot(); sent[0] != "p: 2 questions" {
		t.Errorf("the send: %q, want both questions", sent[0])
	}
}

// An arrival during a send that then fails is a new arrival too: it must not wait for the back-off
// that send's failure (on top of earlier ones) brings.
func TestRg2ArrivalDuringAFailingSendIsNotHeldByTheBackoff(t *testing.T) {
	ch := &Rg2Channel{fail: 4}
	n, in := Rg2Notifier(t, time.Millisecond, ch)
	in.set("q:1", "p")
	n.Added("q:1", "p")
	dlvEventually(t, "three failed sends", 5*time.Second, func() bool {
		calls, _ := ch.snapshot()
		return len(calls) >= 3
	})
	Rg2Armed(t, n)
	hold, started := make(chan struct{}), make(chan string, 4)
	ch.mu.Lock()
	ch.hold, ch.started = hold, started
	ch.mu.Unlock()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatalf("the fourth (failing) send did not start")
	}
	in.set("q:2", "p")
	n.Added("q:2", "p")
	ch.mu.Lock()
	ch.hold, ch.started = nil, nil
	ch.mu.Unlock()
	start := time.Now()
	close(hold)
	dlvEventually(t, "the send after the arrival", 5*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) >= 1
	})
	if took := time.Since(start); took > 300*time.Millisecond {
		t.Errorf("an arrival during a failing send was told %v after that send failed: held by the back-off "+
			"(four failures: 800ms), as Added does not arm while firing and fire's re-arm uses the back-off", took)
	}
}

// With notify-after 0 a failing channel is tried again at most every 50ms, doubling.
func TestRg2FailingChannelWithNoGatheringNeverSpins(t *testing.T) {
	ch := &Rg2Channel{fail: 1 << 30}
	n, in := Rg2Notifier(t, 0, ch)
	in.set("q:1", "p")
	n.Added("q:1", "p")
	time.Sleep(500 * time.Millisecond)
	calls, _ := ch.snapshot()
	// Sends at 0, ~100ms and ~300ms (then ~700ms): never more than a handful.
	if len(calls) < 1 || len(calls) > 5 {
		t.Errorf("a failing channel with notify-after 0 was tried %d times in 500ms, want 1 to 5", len(calls))
	}
	n.mu.Lock()
	wait := time.Until(n.due)
	n.mu.Unlock()
	if wait < 0 {
		wait = 0
	}
	if wait > 2*time.Second {
		t.Errorf("the next retry is %v away, want under 2s", wait)
	}
}

// ---- fix 11: git runs with no hook and no fsmonitor of the repository ----

func TestRg2GitRunsNoHookAndNoFsmonitor(t *testing.T) {
	e := fxOpen(t, Config{})
	// Two projects: one runs hooks from its repository's .git/hooks, the other from a hooksPath
	// of its own. A repository's hooks and settings hold for every one of its worktrees.
	own, pathed := fxOn(t, e, "hk", "w1"), fxOn(t, e, "hkp", "w1")
	both := []*fx{own, pathed}
	root := filepath.Dir(e.Workspace())
	marks := filepath.Join(root, "marks")
	if err := os.MkdirAll(marks, 0o755); err != nil {
		t.Fatal(err)
	}
	script := func(path, marker string) {
		rvWriteBytes(t, path, []byte("#!/bin/sh\necho ran >> "+systest.InScript(filepath.Join(marks, marker))+"\nexit 1\n"))
		if err := os.Chmod(path, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// What the fixture's own git has to do is done before the hooks are there: each of them exits
	// 1, and so refuses every ref plain git writes. x.go stands in the baseline, so its item can
	// be taken out once it is that again.
	for _, f := range both {
		f.write("src/x.go", "package x // start\n")
		f.merge()
	}
	for _, h := range []string{"reference-transaction", "post-index-change"} {
		script(filepath.Join(own.p.Repo, ".git", "hooks", h), "own-hook")
		script(filepath.Join(root, "hooks", h), "path-hook")
	}
	rvGit(t, pathed.p.Repo, "config", "core.hooksPath", filepath.Join(root, "hooks"))
	script(filepath.Join(root, "fsmonitor.sh"), "fsmonitor")
	for _, f := range both {
		rvGit(t, f.p.Repo, "config", "core.fsmonitor", filepath.Join(root, "fsmonitor.sh"))
	}
	// The hooks are live: plain git runs them, in the worktree as in the main checkout.
	for _, f := range both {
		blob := rvGit(t, f.dir, "hash-object", "-w", "--stdin")
		rvGitTry(f.dir, "update-ref", "refs/rg2/probe", blob)
		rvGitTry(f.dir, "update-ref", "-d", "refs/rg2/probe")
	}
	for _, m := range []string{"own-hook", "path-hook"} {
		if _, err := os.Stat(filepath.Join(marks, m)); err != nil {
			t.Fatalf("the fixture's %s did not run under plain git: %v", m, err)
		}
	}
	os.RemoveAll(marks)
	os.MkdirAll(marks, 0o755)

	for _, f := range both {
		id := f.p.ID
		f.write("openspec/a.md", "alpha\n")
		f.write("src/x.go", "package x\n")
		for _, c := range []struct{ rel, content string }{{"openspec/a.md", "alpha\n"}, {"src/x.go", "package x\n"}} {
			f.mark(c.rel)
			if _, err := e.Approve(id, f.item(c.rel), gitx.BlobHash([]byte(c.content))); err != nil {
				t.Fatalf("Approve %s of %s: %v", c.rel, id, err)
			}
			if _, err := e.Diff(id, f.item(c.rel)); err != nil {
				t.Errorf("Diff %s of %s: %v", c.rel, id, err)
			}
		}
		if refs := f.refs(); len(refs) != 2 {
			t.Errorf("%s: the approvals kept refs %v, want two: a hook that exits 1 would have refused them", id, refs)
		}
		// The hub's own look lists the worktrees and their files with git.
		f.write("openspec/a.md", "beta\n")
		f.write("src/new.go", "package x\n")
		f.look()
		if it := f.get(f.item("src/new.go")); it == nil {
			t.Errorf("%s: the look did not find the new file", id)
		}
		if _, err := e.Diff(id, f.doc("a.md")); err != nil {
			t.Errorf("Diff a.md of %s after an edit: %v", id, err)
		}
		f.write("src/x.go", "package x // start\n")
		if _, err := e.Review(f.agent, f.item("src/x.go"), "", false, ""); err != nil {
			t.Errorf("take x.go of %s out: %v", id, err)
		}
		if refs := f.refs(); len(refs) != 1 {
			t.Errorf("%s: refs %v after x.go left review, want the one of a.md: a hook that exits 1 would have kept the other", id, refs)
		}
		RgGitGone(t, f.p)
		if err := e.DeleteProject(id); err != nil {
			t.Errorf("DeleteProject %s: %v", id, err)
		}
	}
	entries, _ := os.ReadDir(marks)
	for _, en := range entries {
		b, _ := os.ReadFile(filepath.Join(marks, en.Name()))
		t.Errorf("the hub's git ran the repository's %s (%d runs)", en.Name(), strings.Count(string(b), "ran"))
	}
	// The refs the hooks would have refused (they exit 1) were written and removed all the same.
	for _, f := range both {
		if refs := rvAllRefs(t, f.p.Repo); len(refs) != 0 {
			t.Errorf("refs left in the repository of %s after the project was deleted: %v", f.p.ID, refs)
		}
	}
}
