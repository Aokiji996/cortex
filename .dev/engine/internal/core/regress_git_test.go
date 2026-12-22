package core

// Regression tests of the "git" theme of the first review (findings 6, 18, 25, 27, 29, 30, 31,
// 34 and 36): where the hub's refs/hub/approved/<blob> refs are written and when they are
// deleted. Each test replays a finding's scenario and asserts what the contract
// (../../../contract/README.md) says must happen instead. A project is one repository now: the
// bases of its documents (w1:openspec/...) and of its code (w1:src/...) are kept there together.

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"hub/internal/gitx"
)

// RgGitApprove puts a file of the fixture's worktree in review, as its agent does, and approves
// it as it is now; it answers the base.
func RgGitApprove(t *testing.T, f *fx, rel string) string {
	t.Helper()
	f.mark(rel)
	return RgGitApproveItem(t, f, f.item(rel))
}

// RgGitApproveIn approves a changed file of another worktree of the fixture's project, which no
// agent marked: it waits by itself at the next look. It answers the base.
func RgGitApproveIn(t *testing.T, f *fx, worktree, rel string) string {
	t.Helper()
	f.look()
	return RgGitApproveItem(t, f, worktree+":"+rel)
}

// RgGitApproveItem approves an item in review as its file is now; it answers the base.
func RgGitApproveItem(t *testing.T, f *fx, item string) string {
	t.Helper()
	it := f.get(item)
	if it == nil || it.Hash == "" {
		t.Fatalf("%s is not listed with a hash: %+v", item, it)
	}
	got, err := f.e.Approve(f.p.ID, item, it.Hash)
	if err != nil {
		t.Fatalf("Approve(%s): %v", item, err)
	}
	return got.Base
}

// RgGitSorted answers blobs in the order rvRefs lists them.
func RgGitSorted(blobs ...string) []string {
	sort.Strings(blobs)
	return blobs
}

// RgGitHasObject says whether the repository at dir holds an object.
func RgGitHasObject(dir, blob string) bool {
	_, err := rvGitTry(dir, "cat-file", "-e", blob)
	return err == nil
}

// RgGitPrune makes git drop every object no ref keeps, as a later gc would.
func RgGitPrune(t *testing.T, dir string) {
	t.Helper()
	rvGit(t, dir, "reflog", "expire", "--expire=now", "--all")
	rvGit(t, dir, "gc", "-q", "--prune=now")
}

// RgGitGone makes a project's folder no project's folder any more: its openspec folder is moved
// away, and its repository can still be reached. Only such a project is forgotten. It answers how
// to bring the folder back.
func RgGitGone(t *testing.T, p *Project) (back func()) {
	t.Helper()
	spec, moved := filepath.Join(p.Repo, "openspec"), filepath.Join(p.Repo, "spec-moved")
	if err := os.Rename(spec, moved); err != nil {
		t.Fatal(err)
	}
	return func() {
		t.Helper()
		if err := os.Rename(moved, spec); err != nil {
			t.Fatal(err)
		}
	}
}

// ---- findings 6, 25, 29: two projects never share a repository, so never each other's refs ----

// Two projects that approve the same content each keep their own ref: one project's "no need of
// review" and its deletion never touch the other's base, also after git gc.
func TestRgGitTwoProjectsKeepTheirOwnBases(t *testing.T) {
	e := fxOpen(t, Config{})
	f1, f2 := fxOn(t, e, "p1", "w1"), fxOn(t, e, "p2", "w1")
	for _, f := range []*fx{f1, f2} {
		// a.go stands in the baseline, so its item can be taken out once it is that again.
		f.write("src/a.go", "package a // start\n")
		f.merge()
		f.write("src/a.go", "package a\n")
		f.write("openspec/d.md", "same doc\n")
	}
	b1 := RgGitApprove(t, f1, "src/a.go")
	b2 := RgGitApprove(t, f2, "src/a.go")
	d2 := RgGitApprove(t, f2, "openspec/d.md")
	d1 := RgGitApprove(t, f1, "openspec/d.md")
	if b1 != b2 || d1 != d2 {
		t.Fatalf("the same content hashed differently: %s %s, %s %s", b1, b2, d1, d2)
	}
	// p1's file is again what it started as: its agent takes it out, and p1 lets that base go.
	f1.write("src/a.go", "package a // start\n")
	if _, err := e.Review(f1.agent, f1.item("src/a.go"), "", false, ""); err != nil {
		t.Fatal(err)
	}
	if refs := f1.refs(); !reflect.DeepEqual(refs, []string{d1}) {
		t.Errorf("p1's refs after its code item left review %v want [%s]", refs, d1)
	}
	RgGitGone(t, f1.p)
	if err := e.DeleteProject("p1"); err != nil {
		t.Fatal(err)
	}
	if refs := rvAllRefs(t, f1.p.Repo); len(refs) != 0 {
		t.Errorf("p1's repository keeps refs after its deletion: %v", refs)
	}
	if refs, want := f2.refs(), RgGitSorted(b2, d2); !reflect.DeepEqual(refs, want) {
		t.Errorf("p2's refs %v want %v", refs, want)
	}
	RgGitPrune(t, f2.p.Repo)
	f2.write("src/a.go", "package a // edited\n")
	if out, err := e.Diff("p2", f2.item("src/a.go")); err != nil || !strings.Contains(out, "+package a // edited") {
		t.Errorf("p2's diff after p1 left: %v\n%s", err, out)
	}
	if _, err := e.Diff("p2", f2.doc("d.md")); err != nil {
		t.Errorf("p2's docs diff after p1 left: %v", err)
	}
}

// A linked worktree shares its repository's refs. A folder among the projects that is a linked
// worktree of another project's repository, or a link to that project's folder, would share that
// project's refs/hub/: it is no project of its own, and nothing that names it as one takes the
// other's bases.
func TestRgGitLinkedWorktreeOfAnotherProjectIsNoFolderOfItsOwn(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "a", "w1")
	e := f.e
	f.write("src/x.go", "package x\n")
	base := RgGitApprove(t, f, "src/x.go")

	linked := filepath.Join(e.Workspace(), "01-projects", "b")
	rvGit(t, f.p.Repo, "worktree", "add", "-q", "-b", "b-main", linked)
	if st, err := os.Stat(filepath.Join(linked, "openspec")); err != nil || !st.IsDir() {
		t.Fatalf("the fixture's linked worktree holds no openspec folder: %v", err)
	}
	// And a link to a's folder, which is a's repository under another name.
	if err := os.Symlink(f.p.Repo, filepath.Join(e.Workspace(), "01-projects", "c")); err != nil {
		t.Fatal(err)
	}
	f.look()
	ps, err := e.Projects()
	if err != nil {
		t.Fatal(err)
	}
	if len(ps) != 1 || ps[0].ID != "a" {
		t.Errorf("a project was made on a linked worktree of project a's repository, or on a link to it, which shares a's refs: %+v", ps)
	}
	for _, id := range []string{"b", "c"} {
		_, err = e.Items(id, "", "")
		rvRefusal(t, "the items of "+id+", a folder that shares a's repository", err, http.StatusNotFound, "not_found")
		rvRefusal(t, "delete "+id+", a folder that shares a's repository", e.DeleteProject(id), http.StatusNotFound, "not_found")
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{base}) {
		t.Errorf("naming b as a project removed a's approved base: a's refs %v want [%s]", refs, base)
	}
	if _, err := e.Diff("a", f.item("src/x.go")); err != nil {
		t.Errorf("a's diff after b was named as a project: %v", err)
	}
}

// ---- finding 18: a folder that lost its .git never sends blobs or refs into an enclosing repo ----

// The workspace is itself a repository. A project's folder that lost its .git is no project any
// more: every call on it is refused, and nothing lands in the workspace's repository.
func TestRgGitFolderThatLostItsGitNeverWritesIntoTheWorkspace(t *testing.T) {
	e := fxOpen(t, Config{})
	ws := e.Workspace()
	rvGit(t, ws, "init", "-q") // the workspace is itself a repository
	f := fxOn(t, e, "lost", "w1")
	if top, _ := filepath.EvalSymlinks(rvGit(t, f.p.Repo, "rev-parse", "--show-toplevel")); top != f.p.Repo {
		t.Fatalf("the project's folder is no repository of its own: its top is %s", top)
	}
	f.write("openspec/a.md", "before\n")
	RgGitApprove(t, f, "openspec/a.md")
	f.write("openspec/a.md", "after\n")
	f.mark("openspec/a.md")
	f.write("src/c.go", "package c\n")
	f.mark("src/c.go")

	if err := os.RemoveAll(filepath.Join(f.p.Repo, ".git")); err != nil {
		t.Fatal(err)
	}
	if top, _ := filepath.EvalSymlinks(rvGit(t, f.p.Repo, "rev-parse", "--show-toplevel")); top != ws {
		t.Fatalf("the fixture's folder does not fall back to the workspace's repository under plain git: its top is %s", top)
	}
	pdf := rvPDF(true)
	rvWriteBytes(t, filepath.Join(f.docs, "x.pdf"), pdf)
	_, err := e.Review(f.agent, f.doc("x.pdf"), "", true, "")
	rvAnyRefusal(t, "mark a pdf in a project that lost its .git", err)
	f.write("openspec/b.md", "new\n")
	_, err = e.Review(f.agent, f.doc("b.md"), "", true, "")
	rvAnyRefusal(t, "mark a doc in a project that lost its .git", err)

	_, err = e.Approve("lost", f.doc("a.md"), gitx.BlobHash([]byte("after\n")))
	rvAnyRefusal(t, "approve a doc marked before its project lost its .git", err)
	_, err = e.Approve("lost", f.item("src/c.go"), gitx.BlobHash([]byte("package c\n")))
	rvAnyRefusal(t, "approve code marked before its project lost its .git", err)
	_, err = e.Diff("lost", f.doc("a.md"))
	rvAnyRefusal(t, "diff a doc in a project that lost its .git", err)
	_, err = e.Diff("lost", f.item("src/c.go"))
	rvAnyRefusal(t, "diff code in a project that lost its .git", err)
	f.look()
	f.look()
	// A project whose folder no longer fits is gone: master forgets it.
	if err := e.DeleteProject("lost"); err != nil {
		t.Errorf("DeleteProject: %v", err)
	}

	if refs := rvAllRefs(t, ws); len(refs) != 0 {
		t.Errorf("hub refs landed in the workspace repository: %v", refs)
	}
	for what, content := range map[string][]byte{"x.pdf": pdf, "a.md": []byte("after\n"), "c.go": []byte("package c\n")} {
		if blob := gitx.BlobHash(content); RgGitHasObject(ws, blob) {
			t.Errorf("the blob of %s landed in the workspace repository", what)
		}
	}
}

// The same for a worktree: its folder lies in a folder that is itself a repository and loses its
// .git, the file that names the project's repository. Nothing of it is marked, approved or diffed
// any more, nothing lands in the enclosing repository, and the worktree is gone with what it held.
func TestRgGitWorktreeThatLostItsGitNeverWritesIntoAnEnclosingRepository(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "lost", "w1")
	e := f.e
	outer := filepath.Dir(f.dir)
	rvGit(t, outer, "init", "-q") // the folder the worktrees lie in is itself a repository
	f.write("openspec/a.md", "before\n")
	base := RgGitApprove(t, f, "openspec/a.md")
	f.write("openspec/a.md", "after\n")
	f.mark("openspec/a.md")
	f.write("src/c.go", "package c\n")
	f.mark("src/c.go")
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{base}) {
		t.Fatalf("the project's refs before the worktree lost its .git %v want [%s]", refs, base)
	}

	if err := os.Remove(filepath.Join(f.dir, ".git")); err != nil {
		t.Fatal(err)
	}
	if top, _ := filepath.EvalSymlinks(rvGit(t, f.dir, "rev-parse", "--show-toplevel")); top != outer {
		t.Fatalf("the fixture's worktree does not fall back to the enclosing repository under plain git: its top is %s", top)
	}
	pdf := rvPDF(true)
	rvWriteBytes(t, filepath.Join(f.docs, "x.pdf"), pdf)
	_, err := e.Review(f.agent, f.doc("x.pdf"), "", true, "")
	rvAnyRefusal(t, "mark a pdf in a worktree that lost its .git", err)
	f.write("openspec/b.md", "new\n")
	_, err = e.Review(f.agent, f.doc("b.md"), "", true, "")
	rvAnyRefusal(t, "mark a doc in a worktree that lost its .git", err)

	_, err = e.Approve("lost", f.doc("a.md"), gitx.BlobHash([]byte("after\n")))
	rvAnyRefusal(t, "approve a doc marked before its worktree lost its .git", err)
	_, err = e.Approve("lost", f.item("src/c.go"), gitx.BlobHash([]byte("package c\n")))
	rvAnyRefusal(t, "approve code marked before its worktree lost its .git", err)
	_, err = e.Diff("lost", f.doc("a.md"))
	rvAnyRefusal(t, "diff a doc in a worktree that lost its .git", err)
	_, err = e.Diff("lost", f.item("src/c.go"))
	rvAnyRefusal(t, "diff code in a worktree that lost its .git", err)
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{base}) {
		t.Errorf("the project's refs after the refused calls %v want [%s]", refs, base)
	}

	// The folder is no worktree of the project's repository any more: it is gone, with its items
	// and the base they kept.
	f.look()
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("items of a worktree that lost its .git stay in review: %v", names)
	}
	if ws, err := e.Worktrees("lost"); err != nil || len(ws) != 0 {
		t.Errorf("a folder that lost its .git is still a worktree: %+v (%v)", ws, err)
	}
	if refs := rvAllRefs(t, f.p.Repo); len(refs) != 0 {
		t.Errorf("the bases of a worktree that is gone stay in the repository: %v", refs)
	}
	if refs := rvAllRefs(t, outer); len(refs) != 0 {
		t.Errorf("hub refs landed in the enclosing repository: %v", refs)
	}
	for what, content := range map[string][]byte{"x.pdf": pdf, "a.md": []byte("after\n"), "b.md": []byte("new\n"), "c.go": []byte("package c\n")} {
		if blob := gitx.BlobHash(content); RgGitHasObject(outer, blob) {
			t.Errorf("the blob of %s landed in the enclosing repository", what)
		}
	}
}

// Variables a caller's shell carries (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE ...) never point the
// hub's git at another repository.
func TestRgGitInheritedGitVariablesAreIgnored(t *testing.T) {
	other := t.TempDir()
	rvGit(t, other, "init", "-q")
	rvWrite(t, filepath.Join(other, "src", "theirs.go"), "package theirs\n")
	// The fixture's folders are made by plain git, before the variables are set: the hub makes
	// no repository and no worktree.
	f := fxOn(t, fxOpen(t, Config{}), "env", "w1")
	e := f.e
	t.Setenv("GIT_DIR", filepath.Join(other, ".git"))
	t.Setenv("GIT_WORK_TREE", other)
	t.Setenv("GIT_INDEX_FILE", filepath.Join(other, ".git", "index"))
	t.Setenv("GIT_CEILING_DIRECTORIES", "")
	unset := func() {
		for _, k := range []string{"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_CEILING_DIRECTORIES"} {
			os.Unsetenv(k) // t.Setenv restores them when the test ends
		}
	}
	f.write("openspec/a.md", "doc\n")
	f.write("src/a.go", "package a\n")
	f.write("src/b.go", "package b\n") // no agent marks it: the look finds it
	f.mark("openspec/a.md")            // the fixture's helpers run no git of their own
	f.mark("src/a.go")
	d, errD := e.Approve("env", f.doc("a.md"), gitx.BlobHash([]byte("doc\n")))
	c, errC := e.Approve("env", f.item("src/a.go"), gitx.BlobHash([]byte("package a\n")))
	_, errDiff := e.Diff("env", f.doc("a.md"))
	f.look()
	names := f.names()
	wts, errWts := e.Worktrees("env")
	unset()
	if errD != nil || errC != nil || errDiff != nil || errWts != nil {
		t.Fatalf("approve, diff or worktrees with GIT_* set: %v / %v / %v / %v", errD, errC, errDiff, errWts)
	}
	if len(wts) != 1 || wts[0].Name != "w1" || wts[0].Path != f.dir {
		t.Errorf("the worktrees with GIT_* set are %+v, want w1 at %s", wts, f.dir)
	}
	sort.Strings(names)
	if want := []string{f.doc("a.md"), f.item("src/a.go"), f.item("src/b.go")}; !reflect.DeepEqual(names, want) {
		t.Errorf("the items after a look with GIT_* set are %v, want %v", names, want)
	}
	if refs, want := f.refs(), RgGitSorted(d.Base, c.Base); !reflect.DeepEqual(refs, want) {
		t.Errorf("the project's refs %v want %v", refs, want)
	}
	if refs := rvAllRefs(t, other); len(refs) != 0 {
		t.Errorf("refs landed in the repository GIT_DIR named: %v", refs)
	}
	for what, content := range map[string]string{"a.md": "doc\n", "a.go": "package a\n"} {
		if RgGitHasObject(other, gitx.BlobHash([]byte(content))) {
			t.Errorf("the blob of %s landed in the repository GIT_DIR named", what)
		}
	}
}

// ---- findings 27, 30: a removed worktree's bases are dropped from the repository ----

func TestRgGitRemovedWorktreeDropsItsBases(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "wt", "w1")
	e := f.e
	w2 := fxWorktree(t, f.p, "w2")
	keep := fxWorktree(t, f.p, "keep")

	f.write("src/a.go", "package a // w1\n")
	rvWrite(t, filepath.Join(w2, "src", "a.go"), "package a // w2\n")
	f.write("src/s.go", "package s\n")
	rvWrite(t, filepath.Join(keep, "src", "s.go"), "package s\n")
	a1 := RgGitApprove(t, f, "src/a.go")
	a2 := RgGitApproveIn(t, f, "w2", "src/a.go")
	s := RgGitApprove(t, f, "src/s.go")
	if got := RgGitApproveIn(t, f, "keep", "src/s.go"); got != s {
		t.Fatalf("the same content hashed differently: %s %s", got, s)
	}
	want := RgGitSorted(a1, a2, s)
	if refs := f.refs(); !reflect.DeepEqual(refs, want) {
		t.Fatalf("the worktrees' bases are not kept in the repository: refs %v want %v", refs, want)
	}

	// The routine end of a task: git worktree remove. And a worktree folder deleted by hand.
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", f.dir)
	if err := os.RemoveAll(w2); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	items, err := e.Items("wt", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Item != "keep:src/s.go" {
		t.Errorf("after the worktrees went: items %+v want only keep:src/s.go", items)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{s}) {
		t.Errorf("refs of removed worktrees leak: refs %v want only [%s] (keep:src/s.go still uses it)", refs, s)
	}
	RgGitPrune(t, f.p.Repo)
	if _, err := e.Diff("wt", "keep:src/s.go"); err != nil {
		t.Errorf("the shared base was lost with the worktree: %v", err)
	}
}

// ---- finding 31: a blob has one ref, counted over every item of the project ----

// A document and a code file of the same content share one ref in the project's repository: it
// stays while either uses it, also after git gc, and goes when neither does.
func TestRgGitBaseCountIsPerObjectStore(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "side", "w1")
	e := f.e
	// Both files stand in the baseline, so each item can be taken out once its file is that again.
	f.write("openspec/x.md", "start\n")
	f.write("src/x.md", "start\n")
	f.merge()
	f.write("openspec/x.md", "same\n")
	f.write("src/x.md", "same\n")
	b := RgGitApprove(t, f, "openspec/x.md")
	if got := RgGitApprove(t, f, "src/x.md"); got != b {
		t.Fatalf("the same content hashed differently: %s %s", got, b)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{b}) {
		t.Fatalf("refs with both items approved %v want [%s]", refs, b)
	}
	f.write("src/x.md", "start\n")
	if _, err := e.Review(f.agent, f.item("src/x.md"), "", false, ""); err != nil {
		t.Fatal(err)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{b}) {
		t.Errorf("the docs item's base lost its ref when the code item left review: refs %v want [%s]", refs, b)
	}

	// An item may not change side: its row and its base stay what they are.
	_, err := e.Review(f.agent, f.doc("x.md"), "outer", true, "https://example.invalid/x")
	rvRefusal(t, "mark openspec/x.md as an outer thing while it is a doc in review", err, http.StatusConflict, "conflict")
	if it := f.get(f.doc("x.md")); it == nil || it.Kind != "markdown" || it.Base != b || it.State != "approved" {
		t.Errorf("a refused change of side changed the row: %+v", it)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{b}) {
		t.Errorf("refs after the refused change of side %v want [%s]", refs, b)
	}
	RgGitPrune(t, f.p.Repo)
	f.write("openspec/x.md", "edited\n")
	if out, err := e.Diff("side", f.doc("x.md")); err != nil || !strings.Contains(out, "-same") || !strings.Contains(out, "+edited") {
		t.Errorf("the docs item's diff after gc: %v\n%s", err, out)
	}
	f.write("openspec/x.md", "start\n")
	if _, err := e.Review(f.agent, f.doc("x.md"), "", false, ""); err != nil {
		t.Fatal(err)
	}
	if refs := rvAllRefs(t, f.p.Repo); len(refs) != 0 {
		t.Errorf("the repository keeps a ref nothing uses: %v", refs)
	}
}

// Approve's refused path (a repository that does not hash as SHA-1 git does) leaves no ref.
func TestRgGitRefusedApproveLeavesNoRef(t *testing.T) {
	e := fxOpen(t, Config{})
	repo := filepath.Join(e.Workspace(), "01-projects", "r256")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := rvGitTry(repo, "init", "-q", "-b", "main", "--object-format=sha256"); err != nil {
		t.Skipf("git cannot make a sha256 repository here: %v", err)
	}
	f := fxOn(t, e, "r256", "w1") // the fixture fills the repository that is there
	if got := rvGit(t, f.p.Repo, "rev-parse", "--show-object-format"); got != "sha256" {
		t.Fatalf("the fixture's repository hashes as %s, want sha256", got)
	}
	f.write("src/a.go", "package a\n")
	f.mark("src/a.go")
	_, err := e.Approve("r256", f.item("src/a.go"), gitx.BlobHash([]byte("package a\n")))
	rvAnyRefusal(t, "approve in a sha256 repository", err)
	if refs := rvAllRefs(t, f.p.Repo); len(refs) != 0 {
		t.Errorf("a refused approval left refs: %v", refs)
	}
	if it := f.get(f.item("src/a.go")); it == nil || it.Base != "" || it.State != "needs_review" {
		t.Errorf("a refused approval changed the row: %+v", it)
	}
}

// ---- finding 34: a failed delete keeps rows and refs together ----

func TestRgGitFailedDeleteKeepsRowsAndRefs(t *testing.T) {
	f := fxOn(t, fxOpen(t, Config{}), "del", "w1")
	e := f.e
	f.write("openspec/a.md", "doc\n")
	f.write("src/a.go", "package a\n")
	d := RgGitApprove(t, f, "openspec/a.md")
	c := RgGitApprove(t, f, "src/a.go")
	want := RgGitSorted(d, c)

	// The project's folder no longer fits, so it may be forgotten. The transaction fails half
	// way, after the project's row was deleted.
	back := RgGitGone(t, f.p)
	if _, err := e.db.Exec(`CREATE TRIGGER rg_git_boom BEFORE DELETE ON reviews BEGIN SELECT RAISE(ABORT, 'disk full'); END`); err != nil {
		t.Fatal(err)
	}
	if err := e.DeleteProject("del"); err == nil {
		t.Fatalf("DeleteProject succeeded although its transaction failed")
	}
	if n := rvCount(t, e, `SELECT count(*) FROM projects WHERE id = 'del'`); n != 1 {
		t.Errorf("a failed delete removed the project's row (%d left)", n)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = 'del' AND base != ''`); n != 2 {
		t.Errorf("a failed delete removed review rows with bases (%d left, want 2)", n)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, want) {
		t.Errorf("a failed delete removed the repository's refs: %v want %v", refs, want)
	}
	// The folder comes back: nothing of the project was lost.
	back()
	RgGitPrune(t, f.p.Repo)
	if _, err := e.Diff("del", f.doc("a.md")); err != nil {
		t.Errorf("diff after a failed delete and gc: %v", err)
	}
	if _, err := e.Diff("del", f.item("src/a.go")); err != nil {
		t.Errorf("code diff after a failed delete and gc: %v", err)
	}

	if _, err := e.db.Exec(`DROP TRIGGER rg_git_boom`); err != nil {
		t.Fatal(err)
	}
	RgGitGone(t, f.p)
	if err := e.DeleteProject("del"); err != nil {
		t.Fatalf("DeleteProject: %v", err)
	}
	if refs := rvAllRefs(t, f.p.Repo); len(refs) != 0 {
		t.Errorf("refs left after the delete: %v", refs)
	}
}

// ---- finding 36: a count that fails keeps the ref ----

func TestRgGitFailedCountKeepsTheRef(t *testing.T) {
	log := &ntLog{}
	e := fxOpen(t, Config{Log: log.logf})
	f := fxOn(t, e, "cnt", "w1")
	f.write("openspec/a.md", "same\n")
	f.write("openspec/b.md", "same\n")
	b := RgGitApprove(t, f, "openspec/a.md")
	RgGitApprove(t, f, "openspec/b.md")

	// The count cannot be made: b.md still uses the blob, and nobody can tell.
	e.mu.Lock()
	_, err1 := e.db.Exec(`ALTER TABLE reviews RENAME TO rg_git_reviews`)
	if err1 == nil {
		e.dropBaseLocked(f.p, b)
	}
	_, err2 := e.db.Exec(`ALTER TABLE rg_git_reviews RENAME TO reviews`)
	e.mu.Unlock()
	if err1 != nil || err2 != nil {
		t.Fatalf("rename the table: %v / %v", err1, err2)
	}
	if refs := f.refs(); !reflect.DeepEqual(refs, []string{b}) {
		t.Errorf("a failed count deleted a ref still in use: refs %v want [%s]", refs, b)
	}
	if log.count("keep base", b) == 0 {
		t.Errorf("a failed count was not logged:\n%s", log.all())
	}

	// Close waits for the tick, so no sweep counts on a closed store.
	if err := e.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-e.ticked:
	default:
		t.Errorf("Close returned while the tick still runs")
	}
	if err := e.Close(); err != nil && !errors.Is(err, os.ErrClosed) {
		t.Errorf("a second Close: %v", err)
	}
}
