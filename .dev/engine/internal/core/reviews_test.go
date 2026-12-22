package core

// Unit tests of the review side of the hub, through the fixture (a real project found by the
// scan, a real linked worktree outside its folder), without HTTP. Each test asserts what the
// contract (../../../contract/README.md) and the hub's design decisions say, not what the code
// happens to do.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// ---- helpers (prefixed rv so they do not clash with other test files of the package; the git,
// file, ref and refusal helpers of that prefix live in fixture_test.go) ----

// rvWorktree makes another worktree of the fixture's project and answers the fixture as seen from
// it: its write, hash, check, mark and approve are of that worktree.
func rvWorktree(f *fx, name string) *fx {
	f.t.Helper()
	return f.other(name)
}

// rvItem answers a project's item as Items lists it, nil when it is not listed.
func rvItem(t *testing.T, e *Engine, project, item string) *Item {
	t.Helper()
	items, err := e.Items(project, "", "")
	if err != nil {
		t.Fatalf("Items(%s): %v", project, err)
	}
	for i := range items {
		if items[i].Item == item {
			return &items[i]
		}
	}
	return nil
}

func rvNeed(t *testing.T, e *Engine, agent, item, kind string) *ReviewResult {
	t.Helper()
	r, err := e.Review(agent, item, kind, true, "")
	if err != nil {
		t.Fatalf("Review(%s, %s, need) : %v", item, kind, err)
	}
	return r
}

// rvIsRepo says whether dir is the top of a git checkout of its own (a repository or a worktree).
func rvIsRepo(t *testing.T, dir string) bool {
	t.Helper()
	top, err := rvGitTry(dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return false
	}
	a, _ := filepath.EvalSymlinks(top)
	b, _ := filepath.EvalSymlinks(dir)
	return a == b
}

// rvPathRefusal checks that err is a 4xx refusal of the item's path itself: not the gate's, which
// would refuse an unchecked code item whatever its path.
func rvPathRefusal(t *testing.T, what string, err error) {
	t.Helper()
	rvAnyRefusal(t, what, err)
	var ce *Error
	if errors.As(err, &ce) && ce.Code == "unchecked" {
		t.Errorf("%s: refused by the gate (%s), want a refusal of the path", what, ce.Message)
	}
}

// ---- review: need true / false per kind ----

func TestReviewsNeedTrueAndFalseForDocKinds(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	f.write("openspec/notes/plan.md", "# Plan\n\nline\n")
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n\\begin{document}hi\\end{document}\n")
	rvWriteBytes(t, filepath.Join(f.docs, "paper", "main.pdf"), rvPDF(false))
	cases := []struct{ rel, kind string }{
		{"openspec/notes/plan.md", "markdown"}, {"openspec/paper/main.tex", "latex"}, {"openspec/paper/main.pdf", "pdf"},
	}

	for _, c := range cases {
		item := f.item(c.rel)
		r, err := e.Review(f.agent, item, c.kind, true, "")
		if err != nil {
			t.Errorf("Review %s %s need: %v", c.kind, item, err)
			continue
		}
		if r.Item != item || r.State != "needs_review" {
			t.Errorf("Review result %+v", r)
		}
		it := rvItem(t, e, p.ID, item)
		if it == nil {
			t.Errorf("%s not listed by Items", item)
			continue
		}
		if it.Kind != c.kind || it.State != "needs_review" || it.By != "cc" || it.Worktree != f.wt || it.Base != "" || it.Open != "" {
			t.Errorf("row of %s: %+v", item, it)
		}
		if want := rvHash(t, filepath.Join(f.dir, filepath.FromSlash(c.rel))); it.Hash != want {
			t.Errorf("hash of %s: got %q want git blob %q", item, it.Hash, want)
		}
	}
	inbox, err := e.Inbox()
	if err != nil || len(inbox) != 3 {
		t.Fatalf("Inbox: want 3 entries, got %d %v", len(inbox), err)
	}
	for _, en := range inbox {
		if en.Type != "item" || en.Item == nil || en.Item.State != "needs_review" {
			t.Errorf("inbox entry %+v", en)
		}
	}
	if _, err := e.Items(p.ID, "pdf", ""); err != nil {
		t.Errorf("Items kind pdf: %v", err)
	}
	if got, _ := e.Items(p.ID, "latex", ""); len(got) != 1 || got[0].Item != f.doc("paper/main.tex") {
		t.Errorf("Items kind latex: %+v", got)
	}

	// need: false is refused while master has something to decide: each file is new here.
	// (The PDF of the document goes back to standing open for comments: below.)
	for _, c := range cases[:2] {
		_, err := e.Review(f.agent, f.item(c.rel), c.kind, false, "")
		rvRefusal(t, "need false of the new file "+c.rel, err, http.StatusConflict, "")
		if rvItem(t, e, p.ID, f.item(c.rel)) == nil {
			t.Errorf("%s left review by a refused need false", c.rel)
		}
	}
	// Once the files are what they are compared with, need: false takes each out, with its comments.
	f.merge()
	f.look()
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = ?`, p.ID); n != 3 {
		t.Fatalf("%d rows once the marked files stand in the baseline, want the 3 marked", n)
	}
	h := f.hash("openspec/notes/plan.md")
	if _, err := e.Comment(p.ID, f.doc("notes/plan.md"), nil, "fix this", h); err != nil {
		t.Fatalf("Comment: %v", err)
	}
	for _, c := range cases {
		item := f.item(c.rel)
		r, err := e.Review(f.agent, item, c.kind, false, "")
		if err != nil {
			t.Errorf("Review %s need false: %v", item, err)
			continue
		}
		if c.kind == "pdf" {
			// The PDF of a document is taken out of review into standing open for comments.
			if r.Removed || r.State != "standing" {
				t.Errorf("need false of the document's PDF: %+v", r)
			}
			if it := rvItem(t, e, p.ID, item); it == nil || it.State != "standing" {
				t.Errorf("%s does not stand open after need false: %+v", item, it)
			}
			continue
		}
		if !r.Removed {
			t.Errorf("need false result: %+v", r)
		}
		if rvItem(t, e, p.ID, item) != nil {
			t.Errorf("%s still listed after need false", item)
		}
	}
	if n := rvCount(t, e, `SELECT count(*) FROM comments WHERE project = ?`, p.ID); n != 0 {
		t.Errorf("need false left %d comments", n)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = ? AND state != 'standing'`, p.ID); n != 0 {
		t.Errorf("need false left %d rows", n)
	}
	// Files are never touched by review.
	if _, err := os.Stat(filepath.Join(f.docs, "notes", "plan.md")); err != nil {
		t.Errorf("file removed by need false: %v", err)
	}
}

func TestReviewsNeedTrueDropsCommentsAndKeepsBase(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	rel, item := "openspec/a.md", f.doc("a.md")
	f.write(rel, "one\n")
	rvNeed(t, e, f.agent, item, "markdown")
	h1 := f.hash(rel)
	if _, err := e.Approve(p.ID, item, h1); err != nil {
		t.Fatalf("Approve: %v", err)
	}
	f.write(rel, "one\ntwo\n")
	h2 := f.hash(rel)
	if _, err := e.Comment(p.ID, item, nil, "more", h2); err != nil {
		t.Fatalf("Comment: %v", err)
	}
	if it := rvItem(t, e, p.ID, item); it == nil || len(it.Comments) != 1 {
		t.Fatalf("the comment is not on the item: %+v", it)
	}
	// The agent puts it in review again: comments dropped, by is the agent's type, base kept.
	rvNeed(t, e, f.agent, item, "markdown")
	it := rvItem(t, e, p.ID, item)
	if it == nil {
		t.Fatal("a.md not listed")
	}
	if it.State != "needs_review" || it.By != "cc" || len(it.Comments) != 0 {
		t.Errorf("after review again: %+v", it)
	}
	if it.Base != h1 {
		t.Errorf("base must stay the content master last approved: got %q want %q", it.Base, h1)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM comments WHERE project = ? AND item = ?`, p.ID, item); n != 0 {
		t.Errorf("comments left in the store: %d", n)
	}
}

func TestReviewsCodeItemsInRepoAndWorktree(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	// src/main.go stands in what w1 is compared with; the worktree feat starts from there.
	f.write("src/main.go", "package main\n")
	f.merge()
	g := rvWorktree(f, "feat")
	g.write("src/feat.go", "package feat\n")

	f.check("src/main.go")
	r := rvNeed(t, e, f.agent, "w1:src/main.go", "code")
	if r.Item != "w1:src/main.go" || r.State != "needs_review" {
		t.Errorf("item of w1: %+v", r)
	}
	g.check("src/feat.go")
	r = rvNeed(t, e, g.agent, "feat:src/feat.go", "code")
	if r.Item != "feat:src/feat.go" {
		t.Errorf("item of feat: %+v", r)
	}
	items, err := e.Items(p.ID, "code", "")
	if err != nil || len(items) != 2 {
		t.Fatalf("Items code: %+v %v", items, err)
	}
	for _, it := range items {
		var path string
		switch it.Item {
		case "w1:src/main.go":
			path = filepath.Join(f.dir, "src", "main.go")
		case "feat:src/feat.go":
			path = filepath.Join(g.dir, "src", "feat.go")
		default:
			t.Errorf("unexpected item %q", it.Item)
			continue
		}
		if it.Kind != "code" || it.Hash != rvHash(t, path) {
			t.Errorf("code item %+v (want hash %s)", it, rvHash(t, path))
		}
		content, h, kind, err := e.File(p.ID, it.Item, false)
		want, _ := os.ReadFile(path)
		if err != nil || string(content) != string(want) || h != it.Hash || kind != "code" {
			t.Errorf("File(%s) = %q %s %s %v; want the bytes of %s", it.Item, content, h, kind, err, path)
		}
	}
	if got, err := e.Items(p.ID, "code", "feat"); err != nil || len(got) != 1 || got[0].Item != "feat:src/feat.go" {
		t.Errorf("Items code of feat: %+v %v", got, err)
	}
	// Approving a worktree file keeps its blob under the repository's hub refs.
	h := g.hash("src/feat.go")
	if _, err := e.Approve(p.ID, "feat:src/feat.go", h); err != nil {
		t.Fatalf("Approve worktree item: %v", err)
	}
	if got := rvRefs(t, p.Repo); !reflect.DeepEqual(got, []string{h}) {
		t.Errorf("refs after worktree approval: %v want [%s]", got, h)
	}
	// Master names an item whole: one without a worktree part, of the main checkout, or naming a
	// worktree that is not there, is refused. A holder's path is from its own worktree's top, so
	// its names of the main checkout or of no worktree are files that are not there.
	_, err = e.Approve(p.ID, "src/main.go", f.hash("src/main.go"))
	rvPathRefusal(t, "code item without <worktree>:", err)
	_, err = e.Approve(p.ID, ".:src/main.go", f.hash("src/main.go"))
	rvPathRefusal(t, "code item of the main checkout", err)
	_, err = e.Approve(p.ID, "nope:src/main.go", f.hash("src/main.go"))
	rvPathRefusal(t, "code item in a missing worktree", err)
	_, err = e.Review(f.agent, ".:src/main.go", "code", true, "")
	rvPathRefusal(t, "a holder's name of the main checkout", err)
	_, err = e.Review(f.agent, "nope:src/main.go", "code", true, "")
	rvPathRefusal(t, "a holder's name of a missing worktree", err)
	// Need false for code: the file is what it is compared with.
	if _, err := e.Review(f.agent, "w1:src/main.go", "code", false, ""); err != nil {
		t.Errorf("need false code: %v", err)
	}
	if rvItem(t, e, p.ID, "w1:src/main.go") != nil {
		t.Errorf("w1:src/main.go still listed")
	}
}

func TestReviewsOuterItems(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	item := f.item("the demo page")
	_, err := e.Review(f.agent, item, "outer", true, "")
	rvRefusal(t, "outer without open", err, http.StatusBadRequest, "invalid")
	_, err = e.Review(f.agent, item, "outer", true, "   ")
	rvRefusal(t, "outer with blank open", err, http.StatusBadRequest, "invalid")
	if rvItem(t, e, p.ID, item) != nil {
		t.Fatalf("a refused outer thing was stored")
	}
	r, err := e.Review(f.agent, item, "outer", true, "http://127.0.0.1:8000/demo")
	if err != nil {
		t.Fatalf("outer with open: %v", err)
	}
	if r.State != "needs_review" {
		t.Errorf("outer result %+v", r)
	}
	it := rvItem(t, e, p.ID, item)
	if it == nil || it.Kind != "outer" || it.Worktree != f.wt || it.Open != "http://127.0.0.1:8000/demo" || it.Base != "" || it.Hash != "" {
		t.Fatalf("outer row %+v", it)
	}
	// An outer thing has no file, no diff, no hash: approve with none, base stays empty.
	if _, _, _, err := e.File(p.ID, item, false); err == nil {
		t.Errorf("File of an outer thing must be refused")
	}
	if _, err := e.Diff(p.ID, item); err == nil {
		t.Errorf("Diff of an outer thing must be refused")
	}
	got, err := e.Approve(p.ID, item, "")
	if err != nil {
		t.Fatalf("Approve outer: %v", err)
	}
	if got.State != "approved" || got.Base != "" {
		t.Errorf("approved outer: %+v", got)
	}
	if refs := rvAllRefs(t, p.Repo); len(refs) != 0 {
		t.Errorf("outer approval wrote refs in the repository: %v", refs)
	}
	if _, err := e.Review(f.agent, item, "outer", false, ""); err != nil {
		t.Errorf("need false outer: %v", err)
	}
	if rvItem(t, e, p.ID, item) != nil {
		t.Errorf("outer still listed after need false")
	}
}

func TestReviewsRefusesUnknownKindAndMissingFile(t *testing.T) {
	f := newFx(t)
	e := f.e
	f.write("openspec/a.md", "x\n")
	_, err := e.Review(f.agent, f.doc("a.md"), "word", true, "")
	rvRefusal(t, "unknown kind", err, http.StatusBadRequest, "invalid")
	// A file's kind is what its path gives: one that is not that kind is refused, and only an
	// outer thing needs its kind said.
	_, err = e.Review(f.agent, f.doc("a.md"), "text", true, "")
	rvRefusal(t, "a kind that is not the path's", err, http.StatusBadRequest, "invalid")
	_, err = e.Review(f.agent, f.item("the demo page"), "", true, "http://127.0.0.1:8000/demo")
	rvAnyRefusal(t, "an outer thing without kind", err)
	_, err = e.Review(f.agent, f.doc("missing.md"), "markdown", true, "")
	rvAnyRefusal(t, "missing file", err)
	_, err = e.Review("demo/nobody", f.doc("a.md"), "markdown", true, "")
	rvAnyRefusal(t, "agent that never joined", err)
	if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 0 {
		t.Errorf("refused reviews stored %d rows", n)
	}
}

// ---- path refusals ----

func TestReviewsRefusesPathsOutsideTheFolder(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	outside := t.TempDir()
	rvWrite(t, filepath.Join(outside, "secret.md"), "secret\n")
	rvWrite(t, filepath.Join(outside, "dir", "s.md"), "secret\n")
	f.write("openspec/ok.md", "ok\n")
	f.write("ok.go", "package ok\n")
	rvWrite(t, filepath.Join(p.Repo, "ok.go"), "package ok\n") // the main checkout holds no items
	if err := os.Symlink(filepath.Join(outside, "secret.md"), filepath.Join(f.docs, "link.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "dir"), filepath.Join(f.docs, "linkdir")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret.md"), filepath.Join(f.dir, "link.go")); err != nil {
		t.Fatal(err)
	}
	// A sibling folder whose name starts like the worktree's: ../<worktree>-x must not pass.
	sib := f.dir + "-x"
	rvWrite(t, filepath.Join(sib, "s.md"), "s\n")
	rvWrite(t, filepath.Join(sib, "openspec", "s.md"), "s\n")

	docsItems := []string{
		"w1:../secret.md",
		"w1:openspec/../../secret.md",
		"w1:openspec/a/../../../secret.md",
		"w1:openspec/a/../ok.md",
		"w1:..",
		"w1:openspec/..",
		"w1:" + filepath.Join(outside, "secret.md"),
		"w1:/openspec/ok.md",
		"w1:.git/config",
		"w1:openspec/sub/.git/x.md",
		"w1:openspec/link.md",
		"w1:openspec/linkdir/s.md",
		"w1:../" + filepath.Base(sib) + "/s.md",
		"w1:openspec/../../" + filepath.Base(sib) + "/openspec/s.md",
		"",
	}
	for _, item := range docsItems {
		_, err := e.Review(f.agent, item, "", true, "")
		rvPathRefusal(t, fmt.Sprintf("docs item %q", item), err)
		_, err = e.Review(f.agent, item, "markdown", true, "")
		rvPathRefusal(t, fmt.Sprintf("docs item %q as markdown", item), err)
	}
	codeItems := []string{
		"w1:../secret.md",
		"w1:" + filepath.Join(outside, "secret.md"),
		"w1:.git/config",
		"w1:.git/HEAD",
		"w1:.git",
		"..:ok.go",
		"../..:ok.go",
		"/tmp:ok.go",
		".:ok.go",
		"w1:link.go",
		"w1:",
	}
	for _, item := range codeItems {
		_, err := e.Review(f.agent, item, "code", true, "")
		rvPathRefusal(t, fmt.Sprintf("code item %q", item), err)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 0 {
		rows, _ := e.Items(p.ID, "", "")
		t.Errorf("refused paths stored %d rows: %+v", n, rows)
	}
	// The plain ones pass.
	rvNeed(t, e, f.agent, f.doc("ok.md"), "markdown")
	f.check("ok.go")
	rvNeed(t, e, f.agent, f.item("ok.go"), "code")
	// A link that stays inside the folder is fine.
	if err := os.Symlink("ok.md", filepath.Join(f.docs, "inside.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Review(f.agent, f.doc("inside.md"), "markdown", true, ""); err != nil {
		t.Errorf("a link inside the folder was refused: %v", err)
	}
}

// ---- binary files and PDFs ----

func TestReviewsBinaryRefusedPDFAccepted(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01")
	rvWriteBytes(t, filepath.Join(f.docs, "fig.png"), png)
	rvWriteBytes(t, filepath.Join(f.docs, "notes.md"), []byte("text\x00more\n"))
	rvWriteBytes(t, filepath.Join(f.dir, "a.out"), []byte("\x7fELF\x02\x01\x01\x00\x00\x00"))
	rvWriteBytes(t, filepath.Join(f.docs, "paper.pdf"), rvPDF(true))
	rvWriteBytes(t, filepath.Join(f.docs, "plain.pdf"), rvPDF(false))
	f.write("openspec/fake.pdf", "this is no pdf\n")
	f.write("openspec/readme.md", "# readme\n")
	// A NUL beyond the first 8 KB does not make a file binary.
	late := append(bytes.Repeat([]byte("a"), 10000), 0, 'b', '\n')
	rvWriteBytes(t, filepath.Join(f.docs, "late.md"), late)

	for _, c := range []struct{ item, kind string }{
		{f.doc("fig.png"), "markdown"}, {f.doc("notes.md"), "markdown"}, {f.doc("fig.png"), "latex"}, {f.item("a.out"), "code"},
		{f.doc("fake.pdf"), "pdf"}, {f.doc("readme.md"), "pdf"},
		// With no kind said, a binary file that is no PDF and no picture is refused as what it is.
		{f.doc("notes.md"), ""}, {f.item("a.out"), ""},
	} {
		_, err := e.Review(f.agent, c.item, c.kind, true, "")
		rvRefusal(t, fmt.Sprintf("%s as %q", c.item, c.kind), err, http.StatusBadRequest, "invalid")
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 0 {
		t.Errorf("refused files stored %d rows", n)
	}
	for _, item := range []string{f.doc("paper.pdf"), f.doc("plain.pdf")} {
		if _, err := e.Review(f.agent, item, "pdf", true, ""); err != nil {
			t.Errorf("PDF %s refused: %v", item, err)
		}
	}
	if _, err := e.Review(f.agent, f.doc("late.md"), "markdown", true, ""); err != nil {
		t.Errorf("a NUL beyond 8 KB made late.md binary: %v", err)
	}
	// A PDF is approved like any file: its blob is kept.
	h := rvHash(t, filepath.Join(f.docs, "paper.pdf"))
	if _, err := e.Approve(p.ID, f.doc("paper.pdf"), h); err != nil {
		t.Fatalf("Approve PDF: %v", err)
	}
	if got := rvRefs(t, p.Repo); !reflect.DeepEqual(got, []string{h}) {
		t.Errorf("refs after PDF approval %v want [%s]", got, h)
	}
}

// ---- comments ----

func TestReviewsCommentRules(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	rel, item := "openspec/a.md", f.doc("a.md")
	f.write(rel, "alpha\nbeta\n")
	rvNeed(t, e, f.agent, item, "markdown")
	h := f.hash(rel)

	// Hash required for a file.
	_, err := e.Comment(p.ID, item, nil, "no hash", "")
	rvAnyRefusal(t, "comment without hash", err)
	var ce *Error
	if errors.As(err, &ce) && ce.Code == "changed" {
		t.Errorf("a missing hash is no change of the file: got code changed")
	}
	// Wrong hash: 409 changed.
	_, err = e.Comment(p.ID, item, nil, "stale", strings.Repeat("0", 40))
	rvRefusal(t, "comment with wrong hash", err, http.StatusConflict, "changed")
	// The file changed after master was shown it: 409 changed.
	f.write(rel, "alpha\nbeta\ngamma\n")
	_, err = e.Comment(p.ID, item, nil, "stale", h)
	rvRefusal(t, "comment on a changed file", err, http.StatusConflict, "changed")
	if it := rvItem(t, e, p.ID, item); it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
		t.Fatalf("refused comments changed the item: %+v", it)
	}
	h = f.hash(rel)

	// Anchor must be a JSON object.
	for _, bad := range []string{`[1,2]`, `"lines 1-2"`, `42`, `true`, `{not json`} {
		_, err := e.Comment(p.ID, item, json.RawMessage(bad), "x", h)
		rvRefusal(t, fmt.Sprintf("anchor %s", bad), err, http.StatusBadRequest, "invalid")
	}
	if it := rvItem(t, e, p.ID, item); len(it.Comments) != 0 {
		t.Fatalf("refused anchors stored comments: %+v", it.Comments)
	}

	anchor := json.RawMessage(`{"lines":[1,2],"quote":"alpha beta"}`)
	got, err := e.Comment(p.ID, item, anchor, "  say more  ", h)
	if err != nil {
		t.Fatalf("Comment with anchor: %v", err)
	}
	if got.State != "commented" || len(got.Comments) != 1 {
		t.Fatalf("after comment: %+v", got)
	}
	var wantA, gotA any
	json.Unmarshal(anchor, &wantA)
	if err := json.Unmarshal(got.Comments[0].Anchor, &gotA); err != nil || !reflect.DeepEqual(wantA, gotA) {
		t.Errorf("anchor kept as %s, want %s", got.Comments[0].Anchor, anchor)
	}
	if got.Comments[0].Text != "say more" {
		t.Errorf("comment text %q", got.Comments[0].Text)
	}
	// A null anchor is the whole item.
	got, err = e.Comment(p.ID, item, json.RawMessage(`null`), "whole", h)
	if err != nil || len(got.Comments) != 2 || len(got.Comments[1].Anchor) != 0 {
		t.Errorf("null anchor: %+v %v", got, err)
	}
	// Quick reject: an empty (or blank) text is stored as "rejected".
	for _, txt := range []string{"", "   \n"} {
		got, err = e.Comment(p.ID, item, nil, txt, h)
		if err != nil {
			t.Fatalf("quick reject %q: %v", txt, err)
		}
		last := got.Comments[len(got.Comments)-1]
		if got.State != "commented" || last.Text != "rejected" {
			t.Errorf("quick reject: state %s text %q", got.State, last.Text)
		}
	}
	// A comment leaves the item out of the inbox.
	if f.inInbox(item) {
		t.Errorf("a commented item is still in the inbox")
	}
	// A comment on an item not in review is refused.
	f.write("openspec/other.md", "o\n")
	_, err = e.Comment(p.ID, f.doc("other.md"), nil, "x", f.hash("openspec/other.md"))
	rvRefusal(t, "comment on an item not in review", err, http.StatusNotFound, "not_found")
	_, err = e.Comment("noproject", item, nil, "x", h)
	rvRefusal(t, "comment in a project that is not there", err, http.StatusNotFound, "not_found")
}

func TestReviewsCommentOnOuterHasNoAnchorAndNoHash(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	item := f.item("dashboard")
	if _, err := e.Review(f.agent, item, "outer", true, "xdg-open http://localhost:9000"); err != nil {
		t.Fatal(err)
	}
	_, err := e.Comment(p.ID, item, json.RawMessage(`{"x":1}`), "here", "")
	rvRefusal(t, "anchor on an outer thing", err, http.StatusBadRequest, "invalid")
	got, err := e.Comment(p.ID, item, nil, "the button is wrong", "")
	if err != nil {
		t.Fatalf("comment on outer without hash: %v", err)
	}
	if got.State != "commented" || len(got.Comments) != 1 || got.Comments[0].Text != "the button is wrong" || len(got.Comments[0].Anchor) != 0 {
		t.Errorf("outer comment: %+v", got)
	}
	got, err = e.Comment(p.ID, item, nil, "", "")
	if err != nil || got.Comments[len(got.Comments)-1].Text != "rejected" {
		t.Errorf("quick reject of outer: %+v %v", got, err)
	}
}

// ---- approve ----

func TestReviewsApproveKeepsBlobUnderRef(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	rel, item := "openspec/a.md", f.doc("a.md")
	f.write(rel, "first\n")
	rvNeed(t, e, f.agent, item, "markdown")
	h := f.hash(rel)
	heads := func() string {
		return rvGit(t, p.Repo, "rev-parse", "HEAD") + " " + rvGit(t, f.dir, "rev-parse", "HEAD") + "\n" +
			rvGit(t, p.Repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/")
	}
	before := heads()

	_, err := e.Approve(p.ID, item, "")
	rvAnyRefusal(t, "approve without hash", err)
	_, err = e.Approve(p.ID, item, strings.Repeat("1", 40))
	rvRefusal(t, "approve with wrong hash", err, http.StatusConflict, "changed")
	if it := rvItem(t, e, p.ID, item); it.State != "needs_review" || it.Base != "" {
		t.Errorf("refused approve changed the row: %+v", it)
	}
	if refs := rvAllRefs(t, p.Repo); len(refs) != 0 {
		t.Errorf("refused approve left refs: %v", refs)
	}

	got, err := e.Approve(p.ID, item, h)
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if got.State != "approved" || got.Base != h {
		t.Errorf("approved row: %+v (want base %s)", got, h)
	}
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, []string{h}) {
		t.Errorf("refs %v want [%s]", refs, h)
	}
	if typ := rvGit(t, p.Repo, "cat-file", "-t", "refs/hub/approved/"+h); typ != "blob" {
		t.Errorf("ref points at a %s, want a blob", typ)
	}
	if body := rvGit(t, p.Repo, "cat-file", "-p", h); body != "first" {
		t.Errorf("kept blob holds %q", body)
	}
	// The hub never commits: no HEAD moved, and no branch appeared or moved.
	if after := heads(); after != before {
		t.Errorf("the approval changed git's commits or branches:\n%s\nwas\n%s", after, before)
	}
	// An approved item leaves the inbox.
	inbox, _ := e.Inbox()
	if len(inbox) != 0 {
		t.Errorf("inbox after approve: %+v", inbox)
	}
	// Approving an item not in review is refused.
	_, err = e.Approve(p.ID, f.doc("nothere.md"), h)
	rvRefusal(t, "approve an item not in review", err, http.StatusNotFound, "not_found")
}

func TestReviewsApproveFileChangedAfterShownIsRefused(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	item := f.item("x.go")
	f.write("x.go", "package x\n")
	f.check("x.go")
	rvNeed(t, e, f.agent, item, "code")
	shown := rvItem(t, e, p.ID, item).Hash
	f.write("x.go", "package x // edited\n")
	_, err := e.Approve(p.ID, item, shown)
	rvRefusal(t, "approve a file that changed since it was shown", err, http.StatusConflict, "changed")
	it := rvItem(t, e, p.ID, item)
	if it.State != "needs_review" || it.Base != "" || it.Hash != f.hash("x.go") {
		t.Errorf("after refused approve: %+v", it)
	}
	if refs := rvAllRefs(t, p.Repo); len(refs) != 0 {
		t.Errorf("refused approve left refs: %v", refs)
	}
}

func TestReviewsReapproveAfterEditDropsOldRef(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	rel, item := "openspec/a.md", f.doc("a.md")
	f.write(rel, "v1\n")
	rvNeed(t, e, f.agent, item, "markdown")
	h1 := f.hash(rel)
	if _, err := e.Approve(p.ID, item, h1); err != nil {
		t.Fatal(err)
	}
	f.write(rel, "v2\n")
	rvNeed(t, e, f.agent, item, "markdown")
	h2 := f.hash(rel)
	got, err := e.Approve(p.ID, item, h2)
	if err != nil {
		t.Fatalf("re-approve: %v", err)
	}
	if got.Base != h2 {
		t.Errorf("base after re-approve %s want %s", got.Base, h2)
	}
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, []string{h2}) {
		t.Errorf("refs after re-approve %v want only [%s]", refs, h2)
	}
	// Approving the same content again keeps the one ref.
	if _, err := e.Approve(p.ID, item, h2); err != nil {
		t.Fatalf("approve again: %v", err)
	}
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, []string{h2}) {
		t.Errorf("refs after approving the same content %v want [%s]", refs, h2)
	}
}

func TestReviewsReapproveKeepsRefSharedByAnotherItem(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	ra, rb := "openspec/a.md", "openspec/b.md"
	a, b := f.item(ra), f.item(rb)
	f.write(ra, "same\n")
	f.write(rb, "same\n")
	rvNeed(t, e, f.agent, a, "markdown")
	rvNeed(t, e, f.agent, b, "markdown")
	hs := f.hash(ra)
	if _, err := e.Approve(p.ID, a, hs); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Approve(p.ID, b, hs); err != nil {
		t.Fatal(err)
	}
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, []string{hs}) {
		t.Fatalf("refs %v want [%s]", refs, hs)
	}
	f.write(ra, "a changed\n")
	ha := f.hash(ra)
	if _, err := e.Approve(p.ID, a, ha); err != nil {
		t.Fatal(err)
	}
	want := []string{ha, hs}
	sort.Strings(want)
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, want) {
		t.Errorf("b.md still uses %s: refs %v want %v", hs, refs, want)
	}
	f.write(rb, "b changed\n")
	hb := f.hash(rb)
	if _, err := e.Approve(p.ID, b, hb); err != nil {
		t.Fatal(err)
	}
	want = []string{ha, hb}
	sort.Strings(want)
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, want) {
		t.Errorf("no item uses %s any more: refs %v want %v", hs, refs, want)
	}
}

// The same blob approved in two repositories (a document of one project, a code file of
// another): each repository keeps its own ref, so re-approving the document must delete its
// repository's old ref even though an item still uses that blob in the other repository.
func TestReviewsReapproveDropsOldRefPerRepository(t *testing.T) {
	e := fxOpen(t, Config{})
	d, c := fxOn(t, e, "cross", "w1"), fxOn(t, e, "other", "w1")
	d.write("openspec/x.md", "shared content\n")
	c.write("x.md", "shared content\n")
	rvNeed(t, e, d.agent, d.doc("x.md"), "markdown")
	c.check("x.md")
	rvNeed(t, e, c.agent, c.item("x.md"), "code")
	hs := d.hash("openspec/x.md")
	if _, err := e.Approve(d.p.ID, d.doc("x.md"), hs); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Approve(c.p.ID, c.item("x.md"), hs); err != nil {
		t.Fatal(err)
	}
	if refs := rvRefs(t, d.p.Repo); !reflect.DeepEqual(refs, []string{hs}) {
		t.Fatalf("refs of the document's repository %v", refs)
	}
	if refs := rvRefs(t, c.p.Repo); !reflect.DeepEqual(refs, []string{hs}) {
		t.Fatalf("refs of the code's repository %v", refs)
	}
	d.write("openspec/x.md", "docs edited\n")
	hd := d.hash("openspec/x.md")
	if _, err := e.Approve(d.p.ID, d.doc("x.md"), hd); err != nil {
		t.Fatal(err)
	}
	if refs := rvRefs(t, d.p.Repo); !reflect.DeepEqual(refs, []string{hd}) {
		t.Errorf("the document's repository: the replaced base's ref must be deleted: refs %v want [%s]", refs, hd)
	}
	if refs := rvRefs(t, c.p.Repo); !reflect.DeepEqual(refs, []string{hs}) {
		t.Errorf("the other repository's ref must stay: refs %v want [%s]", refs, hs)
	}
}

// ---- diff ----

func TestReviewsDiffEmptyBaseThenSinceApproval(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	rel, item := "openspec/a.md", f.doc("a.md")
	f.write(rel, "alpha\nbeta\ndelta\n")
	rvNeed(t, e, f.agent, item, "markdown")

	out, err := e.Diff(p.ID, item)
	if err != nil {
		t.Fatalf("Diff empty base: %v", err)
	}
	for _, want := range []string{"+alpha", "+beta", "+delta"} {
		if !rvHasLine(out, want) {
			t.Errorf("empty-base diff lacks %q:\n%s", want, out)
		}
	}
	for _, l := range strings.Split(out, "\n") {
		if strings.HasPrefix(l, "-") && !strings.HasPrefix(l, "---") {
			t.Errorf("empty-base diff removes a line %q:\n%s", l, out)
		}
	}

	h := f.hash(rel)
	if _, err := e.Approve(p.ID, item, h); err != nil {
		t.Fatal(err)
	}
	out, err = e.Diff(p.ID, item)
	if err != nil {
		t.Fatalf("Diff right after approve: %v", err)
	}
	if strings.Contains(out, "\n+") || strings.Contains(out, "\n-alpha") {
		t.Errorf("diff right after approve should hold no change:\n%s", out)
	}

	f.write(rel, "alpha\ngamma\ndelta\n")
	out, err = e.Diff(p.ID, item)
	if err != nil {
		t.Fatalf("Diff after edit: %v", err)
	}
	if !rvHasLine(out, "-beta") || !rvHasLine(out, "+gamma") {
		t.Errorf("diff after edit lacks the edit:\n%s", out)
	}
	for _, not := range []string{"+alpha", "-alpha", "+delta", "-delta"} {
		if rvHasLine(out, not) {
			t.Errorf("diff after edit shows unchanged line as %q:\n%s", not, out)
		}
	}
	// The kept blob is untouched by the edit and by diffing.
	if refs := rvRefs(t, p.Repo); !reflect.DeepEqual(refs, []string{h}) {
		t.Errorf("refs after diff %v want [%s]", refs, h)
	}
}

func TestReviewsDiffOfCodeInWorktree(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	item := f.item("lib.go")
	f.write("lib.go", "package lib\n\nfunc A() {}\n")
	f.check("lib.go")
	rvNeed(t, e, f.agent, item, "code")
	if _, err := e.Approve(p.ID, item, f.hash("lib.go")); err != nil {
		t.Fatal(err)
	}
	f.write("lib.go", "package lib\n\nfunc A() {}\n\nfunc B() {}\n")
	out, err := e.Diff(p.ID, item)
	if err != nil {
		t.Fatalf("Diff: %v", err)
	}
	if !rvHasLine(out, "+func B() {}") || rvHasLine(out, "+func A() {}") || rvHasLine(out, "+package lib") {
		t.Errorf("worktree diff:\n%s", out)
	}
}

func rvHasLine(out, line string) bool {
	for _, l := range strings.Split(out, "\n") {
		if l == line {
			return true
		}
	}
	return false
}

// ---- a deleted file leaves review ----

// A file that master never approved and that does not stand in what it is compared with leaves
// review with its comments when it is gone (the fixture's grace is a moment): at the next look.
func TestReviewsDeletedFileDroppedByItems(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	doc, keep, code := f.doc("a.md"), f.doc("keep.md"), f.item("src/x.go")
	f.write("openspec/a.md", "a\n")
	f.write("openspec/keep.md", "k\n")
	f.write("src/x.go", "package src\n")
	rvNeed(t, e, f.agent, doc, "markdown")
	rvNeed(t, e, f.agent, keep, "markdown")
	f.check("src/x.go")
	rvNeed(t, e, f.agent, code, "code")
	if _, err := e.Comment(p.ID, doc, json.RawMessage(`{"lines":[1,1]}`), "why", f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Comment(p.ID, code, nil, "", f.hash("src/x.go")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.docs, "a.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.dir, "src", "x.go")); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	items, err := e.Items(p.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Item != keep {
		t.Errorf("Items after deleting files: %+v", items)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM comments WHERE project = ?`, p.ID); n != 0 {
		t.Errorf("comments of deleted files left: %d", n)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = ? AND item IN (?, ?)`, p.ID, doc, code); n != 0 {
		t.Errorf("rows of deleted files left: %d", n)
	}
}

func TestReviewsDeletedFileDroppedByInbox(t *testing.T) {
	f := newFx(t)
	e, p := f.e, f.p
	a, b := f.doc("a.md"), f.doc("b.md")
	f.write("openspec/a.md", "a\n")
	f.write("openspec/b.md", "b\n")
	rvNeed(t, e, f.agent, a, "markdown")
	rvNeed(t, e, f.agent, b, "markdown")
	if inbox, _ := e.Inbox(); len(inbox) != 2 {
		t.Fatalf("inbox before: %+v", inbox)
	}
	if err := os.Remove(filepath.Join(f.docs, "a.md")); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	inbox, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	if len(inbox) != 1 || inbox[0].Item == nil || inbox[0].Item.Item != b {
		t.Errorf("inbox after deleting a.md: %+v", inbox)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE project = ? AND item = ?`, p.ID, a); n != 0 {
		t.Errorf("row of a.md left")
	}
	// The outer thing has no file and is never swept.
	site := f.item("site")
	if _, err := e.Review(f.agent, site, "outer", true, "https://example.invalid"); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	if it := rvItem(t, e, p.ID, site); it == nil {
		t.Errorf("an outer thing was swept as a gone file")
	}
}

// ---- delete a project ----

// Delete forgets a project that is gone: its rows and the hub's refs in its repository, which
// can still be reached here (the folder no longer fits: its openspec moved away). Files and
// history stay.
func TestReviewsDeleteProjectRemovesRowsAndRefsKeepsFiles(t *testing.T) {
	e := fxOpen(t, Config{})
	f := fxOn(t, e, "del", "w1")
	o := fxOn(t, e, "keep", "w1")
	g := rvWorktree(f, "f")
	p, other := f.p, o.p
	head := rvGit(t, p.Repo, "rev-parse", "HEAD")
	files := map[string]string{
		filepath.Join(f.docs, "a.md"): "doc\n",
		filepath.Join(f.dir, "m.go"):  "package m\n",
		filepath.Join(g.dir, "w.go"):  "package w\n",
		filepath.Join(o.docs, "o.md"): "other\n",
	}
	for path, c := range files {
		rvWrite(t, path, c)
	}
	f.mark("openspec/a.md")
	f.mark("m.go")
	g.mark("w.go")
	o.mark("openspec/o.md")
	app := f.item("app")
	if _, err := e.Review(f.agent, app, "outer", true, "make run"); err != nil {
		t.Fatal(err)
	}
	f.approve("openspec/a.md")
	f.approve("m.go")
	g.approve("w.go")
	o.approve("openspec/o.md")
	if _, err := e.Comment(p.ID, app, nil, "looks off", ""); err != nil {
		t.Fatal(err)
	}
	opts := []Option{{Label: "yes", Detail: "ship it now"}, {Label: "no", Detail: "wait a day"}}
	q1, err := e.Ask(f.agent, AskInput{Question: "go on?", Options: opts})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.Ask(f.agent, AskInput{Question: "which?", Options: opts}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AnswerQuestion(q1.ID, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	if len(rvRefs(t, p.Repo)) != 3 {
		t.Fatalf("setup refs: %v", rvRefs(t, p.Repo))
	}
	if n, k := rvCount(t, e, `SELECT count(*) FROM holders WHERE project = ?`, p.ID), rvCount(t, e, `SELECT count(*) FROM holders WHERE project = ?`, other.ID); n != 2 || k != 1 {
		t.Fatalf("setup holders: %d of %s and %d of %s, want 2 and 1", n, p.ID, k, other.ID)
	}
	// A ref of the hub's namespace of another shape is removed too ("every refs/hub ref").
	blob := rvGit(t, f.dir, "hash-object", "-w", "m.go")
	rvGit(t, p.Repo, "update-ref", "refs/hub/other/x", blob)

	// While its folder is there, a project is not forgotten.
	rvRefusal(t, "delete a project that is there", e.DeleteProject(p.ID), http.StatusConflict, "")
	if len(rvAllRefs(t, p.Repo)) != 4 {
		t.Fatalf("a refused delete touched the refs: %v", rvAllRefs(t, p.Repo))
	}
	moved := filepath.Join(p.Repo, "spec-moved")
	if err := os.Rename(filepath.Join(p.Repo, "openspec"), moved); err != nil {
		t.Fatal(err)
	}
	if err := e.DeleteProject(p.ID); err != nil {
		t.Fatalf("DeleteProject: %v", err)
	}
	ps, _ := e.Projects()
	if len(ps) != 1 || ps[0].ID != "keep" {
		t.Errorf("projects after delete: %+v", ps)
	}
	for _, table := range []string{"holders", "reviews", "comments", "questions", "checks", "notices"} {
		if n := rvCount(t, e, `SELECT count(*) FROM `+table+` WHERE project = ?`, p.ID); n != 0 {
			t.Errorf("%d rows of %s left in %s", n, p.ID, table)
		}
	}
	if n := rvCount(t, e, `SELECT count(*) FROM projects WHERE id = ?`, p.ID); n != 0 {
		t.Errorf("project row left")
	}
	if refs := rvAllRefs(t, p.Repo); len(refs) != 0 {
		t.Errorf("refs left in the repository: %v", refs)
	}
	for _, wt := range []string{f.dir, g.dir} {
		if refs := rvAllRefs(t, wt); len(refs) != 0 {
			t.Errorf("refs left seen from the worktree %s: %v", wt, refs)
		}
	}
	// Files and history stay.
	for path, c := range files {
		if b, err := os.ReadFile(path); err != nil || string(b) != c {
			t.Errorf("file %s touched by delete: %q %v", path, b, err)
		}
	}
	if !rvIsRepo(t, p.Repo) || !rvIsRepo(t, f.dir) || !rvIsRepo(t, g.dir) {
		t.Errorf("the repository or a worktree was removed")
	}
	if got := rvGit(t, p.Repo, "rev-parse", "HEAD"); got != head {
		t.Errorf("repo history changed: %s -> %s", head, got)
	}
	// It never shows again: no inbox entries, no items.
	inbox, _ := e.Inbox()
	for _, en := range inbox {
		if (en.Item != nil && en.Item.Project == p.ID) || (en.Question != nil && en.Question.Project == p.ID) {
			t.Errorf("inbox still names the deleted project: %+v", en)
		}
	}
	_, err = e.Items(p.ID, "", "")
	rvRefusal(t, "Items of a deleted project", err, http.StatusNotFound, "not_found")
	_, err = e.Review(f.agent, f.doc("a.md"), "markdown", true, "")
	rvAnyRefusal(t, "review by an agent of a deleted project", err)
	// The other project is untouched.
	if it := rvItem(t, e, other.ID, o.doc("o.md")); it == nil || it.State != "approved" {
		t.Errorf("other project's item: %+v", it)
	}
	if refs := rvRefs(t, other.Repo); len(refs) != 1 {
		t.Errorf("other project's refs: %v", refs)
	}
	if st := o.state(); st.Holder == nil || st.Holder.Gen != 1 || e.Holds("cc", o.agent) != nil {
		t.Errorf("other project's holder: %+v, %v", st.Holder, e.Holds("cc", o.agent))
	}
	err = e.DeleteProject(p.ID)
	rvRefusal(t, "delete a project that is not there", err, http.StatusNotFound, "not_found")
	// A folder that fits again is found again, as it is, and as new: nothing of before comes back.
	if err := os.Rename(moved, filepath.Join(p.Repo, "openspec")); err != nil {
		t.Fatal(err)
	}
	if again := fxFind(t, e, p.ID); !again.There || again.Repo != p.Repo {
		t.Errorf("the folder that fits again was found as %+v", again)
	}
	if it := rvItem(t, e, p.ID, f.doc("a.md")); it != nil {
		t.Errorf("an item of the deleted project came back: %+v", it)
	}
	// Its worktrees are held by no agent: the ids of before name no holder, and the agent that
	// takes one is its first holder, with nothing to read.
	for _, w := range []*fx{f, g} {
		if st := w.state(); st.Holder != nil || st.Unread != 0 {
			t.Errorf("the worktree %s of the project found again: %+v, want no holder and nothing unread", w.wt, st)
		}
		rvRefusal(t, "an agent id of before the delete, for "+w.wt, e.Holds("cc", w.agent), http.StatusNotFound, "not_found")
	}
	if r := f.take("cx"); r.Agent != AgentID(p.ID, f.wt, 1) || r.Replaced != nil || r.Unread != 0 {
		t.Errorf("the first take after the project was found again: %+v", r)
	}
}
