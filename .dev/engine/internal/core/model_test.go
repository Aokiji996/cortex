package core

// Tests of the model the contract's Projects, Worktrees and Which items are reviewed sections
// describe: projects found by a scan of <workspace>/01-projects, worktrees read from git wherever
// they lie, items named <worktree>:<path>, their kind by where the path lies, and evidence.

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
)

func mdProjects(t *testing.T, e *Engine) map[string]Project {
	t.Helper()
	ps, err := e.Projects()
	if err != nil {
		t.Fatalf("Projects: %v", err)
	}
	out := map[string]Project{}
	for _, p := range ps {
		out[p.ID] = p
	}
	return out
}

func mdWorktreeNames(t *testing.T, e *Engine, project string) []string {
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

// ---- projects are found, never made ----

func TestScanFindsAProjectThatFits(t *testing.T) {
	ws := filepath.Join(t.TempDir(), "ws")
	fxMakeProject(t, ws, "depth") // there before the hub starts
	e := fxOpen(t, Config{Workspace: ws})
	events := addEvents(t, e)
	ps := mdProjects(t, e)
	p, ok := ps["depth"]
	if !ok || len(ps) != 1 {
		t.Fatalf("the scan at the start found %+v, want depth alone", ps)
	}
	repo := filepath.Join(ws, "01-projects", "depth")
	if p.Repo != repo || p.Docs != filepath.Join(repo, "openspec") || !p.There || p.Priority != 0 || p.Held != 0 || p.At == "" {
		t.Errorf("the project is %+v, want repo %s, docs its openspec folder, there, priority 0", p, repo)
	}
	// One that appears while the hub runs is found at the next look, and the stream says so.
	fxMakeProject(t, ws, "flow")
	fxLook(e)
	if !fxNamed(addDrain(events), "projects.changed") {
		t.Error("a project that appeared was not told on the stream (projects.changed)")
	}
	if _, ok := mdProjects(t, e)["flow"]; !ok {
		t.Error("a project that appeared while the hub runs was not found")
	}
}

func TestScanTakesOnlyFoldersThatFit(t *testing.T) {
	ws := filepath.Join(t.TempDir(), "ws")
	top := filepath.Join(ws, "01-projects")
	good := fxMakeProject(t, ws, "good")
	// No openspec folder.
	rvWrite(t, filepath.Join(top, "nospec", "README.md"), "x\n")
	rvGit(t, filepath.Join(top, "nospec"), "init", "-q")
	// openspec, but no git repository.
	rvWrite(t, filepath.Join(top, "nogit", "openspec", "a.md"), "x\n")
	// openspec is a file, not a folder.
	rvWrite(t, filepath.Join(top, "specfile", "openspec"), "x\n")
	rvGit(t, filepath.Join(top, "specfile"), "init", "-q")
	// A name that breaks the rule.
	rvWrite(t, filepath.Join(top, "Bad.Name", "openspec", "a.md"), "x\n")
	rvGit(t, filepath.Join(top, "Bad.Name"), "init", "-q")
	// A linked worktree placed among the projects: its .git is a file, so it is no project.
	rvGit(t, good, "worktree", "add", "-q", "-b", "side", filepath.Join(top, "linked"))
	// A link to a project's folder is no folder.
	if err := os.Symlink(good, filepath.Join(top, "alias")); err != nil {
		t.Fatal(err)
	}
	// A plain file.
	rvWrite(t, filepath.Join(top, "file"), "x\n")
	e := fxOpen(t, Config{Workspace: ws})
	ps := mdProjects(t, e)
	if len(ps) != 1 || !ps["good"].There {
		t.Fatalf("the scan found %+v, want good alone", ps)
	}
	if _, err := os.Stat(filepath.Join(top, "linked", "openspec")); err != nil {
		t.Fatalf("the fixture's linked worktree holds no openspec: %v", err)
	}
	// The hub makes nothing: no folder of the workspace changed.
	if _, err := os.Stat(filepath.Join(top, "nogit", ".git")); err == nil {
		t.Error("the hub ran git init in a folder")
	}
}

func TestProjectThatGoesAndComesBack(t *testing.T) {
	f := newFx(t)
	f.write("openspec/notes.md", "# notes\n")
	f.mark("openspec/notes.md")
	if _, err := f.e.SetProjectPriority("demo", 7); err != nil {
		t.Fatal(err)
	}
	events := addEvents(t, f.e)
	away := f.p.Repo + ".away"
	if err := os.Rename(f.p.Repo, away); err != nil {
		t.Fatal(err)
	}
	f.look()
	p := mdProjects(t, f.e)["demo"]
	if p.There || p.Priority != 7 || p.Repo != f.p.Repo {
		t.Fatalf("a project whose folder is gone is listed as %+v, want there false with its row kept", p)
	}
	if !fxNamed(addDrain(events), "projects.changed") {
		t.Error("a project that went was not told on the stream")
	}
	// Nothing of it waits, and no tool takes it.
	if in, err := f.e.Inbox(); err != nil || len(in) != 0 {
		t.Errorf("the inbox lists %d entries of a project that is gone (%v)", len(in), err)
	}
	_, err := f.e.Review(f.agent, f.doc("notes.md"), "", true, "")
	addWantWords(t, "a mark in a project that is gone", err, 404, "demo", "gone")
	_, err = f.e.Send("demo", SendIn{Rounds: []RoundIn{{Item: f.doc("notes.md"), Hash: "x", Comments: []CommentIn{{Text: "c"}}}}})
	dlvWantStatus(t, "a Send to a project that is gone", err, 404)
	// Its rows stay: a folder that comes back loses nothing.
	if err := os.Rename(away, f.p.Repo); err != nil {
		t.Fatal(err)
	}
	f.look()
	p = mdProjects(t, f.e)["demo"]
	if !p.There || p.Priority != 7 {
		t.Fatalf("a project whose folder came back is %+v, want there with priority 7", p)
	}
	it := f.get(f.doc("notes.md"))
	if it == nil || it.State != "needs_review" || !it.Marked {
		t.Errorf("the item of a project that came back is %+v, want it as it was", it)
	}
	if in, _ := f.e.Inbox(); len(in) != 1 {
		t.Errorf("the inbox lists %d entries once the project is back, want 1", len(in))
	}
}

func TestDeleteForgetsOnlyAProjectThatIsGone(t *testing.T) {
	f := newFx(t)
	f.write("openspec/notes.md", "# notes\n")
	f.mark("openspec/notes.md")
	if _, err := f.e.Approve("demo", f.doc("notes.md"), f.hash("openspec/notes.md")); err != nil {
		t.Fatal(err)
	}
	refs := rvGit(t, f.p.Repo, "for-each-ref", "refs/hub/")
	if refs == "" {
		t.Fatal("the approval kept no ref")
	}
	err := f.e.DeleteProject("demo")
	addWantWords(t, "delete of a project that is there", err, 409, "demo", "there")
	// The folder no longer fits (its openspec is gone): it can be forgotten, and its repository,
	// still reachable, loses the hub's refs and nothing else.
	if err := os.Rename(filepath.Join(f.p.Repo, "openspec"), filepath.Join(f.p.Repo, "spec-moved")); err != nil {
		t.Fatal(err)
	}
	head := rvGit(t, f.p.Repo, "rev-parse", "HEAD")
	if err := f.e.DeleteProject("demo"); err != nil {
		t.Fatalf("delete of a project that is gone: %v", err)
	}
	if ps := mdProjects(t, f.e); len(ps) != 0 {
		t.Errorf("the project is still listed after its delete: %+v", ps)
	}
	if got := rvGit(t, f.p.Repo, "for-each-ref", "refs/hub/"); got != "" {
		t.Errorf("the hub's refs stayed in a repository it could reach: %s", got)
	}
	if got := rvGit(t, f.p.Repo, "rev-parse", "HEAD"); got != head {
		t.Error("the delete touched the repository's history")
	}
	for _, table := range []string{"reviews", "comments", "questions", "checks", "notices"} {
		var n int
		f.e.db.QueryRow(`SELECT count(*) FROM ` + table + ` WHERE project = 'demo'`).Scan(&n)
		if n != 0 {
			t.Errorf("%d rows of %s stayed after the delete", n, table)
		}
	}
	dlvWantStatus(t, "delete of a project the store does not know", f.e.DeleteProject("demo"), 404)
	// A folder that comes back is found again, as new.
	if err := os.Rename(filepath.Join(f.p.Repo, "spec-moved"), filepath.Join(f.p.Repo, "openspec")); err != nil {
		t.Fatal(err)
	}
	if p := mdProjects(t, f.e)["demo"]; !p.There {
		t.Error("a folder that fits again was not found again")
	}
}

func TestNoProjectNamesTheProjects(t *testing.T) {
	f := newFx(t)
	fxProject(t, f.e, "flow")
	_, err := f.e.Items("nope", "", "")
	addWantWords(t, "items of no project", err, 404, "nope", "demo", "flow")
}

// ---- worktrees are read from git, wherever they lie ----

func TestWorktreesLieOutsideTheRepository(t *testing.T) {
	f := newFx(t)
	if strings.HasPrefix(f.dir, f.p.Repo+string(filepath.Separator)) {
		t.Fatalf("the fixture's worktree %s lies inside the project %s", f.dir, f.p.Repo)
	}
	second := fxWorktree(t, f.p, "add-head")
	// One inside the repository's folder is a worktree like any other.
	inside := filepath.Join(f.p.Repo, ".worktrees", "inner")
	rvGit(t, f.p.Repo, "worktree", "add", "-q", "-b", "wt-inner", inside)
	ws, err := f.e.Worktrees("demo")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]WorktreeState{}
	for _, w := range ws {
		got[w.Name] = w
	}
	if len(ws) != 3 || got["w1"].Path != f.dir || got["add-head"].Path != second || got["inner"].Path != inside {
		t.Fatalf("the worktrees are %+v, want w1, add-head and inner with their folders", ws)
	}
	if w := got["add-head"]; w.Branch != "wt-add-head" || w.Head != rvGit(t, second, "rev-parse", "HEAD") {
		t.Errorf("add-head is %+v, want its branch and the commit its HEAD names", w)
	}
	// The main checkout is no worktree here, and nothing in it is watched.
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "merged.md"), "# changed in the main checkout\n")
	rvWrite(t, filepath.Join(second, "src", "loss.py"), "x = 1\n")
	f.look()
	if names := f.names(); !reflect.DeepEqual(names, []string{"add-head:src/loss.py"}) {
		t.Errorf("the items are %v, want the worktree's file alone and nothing of the main checkout", names)
	}
}

func TestWorktreeNamesThatDoNotFitOrRepeat(t *testing.T) {
	log := &ntLog{}
	e := fxOpen(t, Config{Log: log.logf})
	p := fxProject(t, e, "demo")
	base := filepath.Dir(fxWorktreeDir(p, "x"))
	first := filepath.Join(base, "a", "same")
	later := filepath.Join(base, "b", "same")
	bad := filepath.Join(base, "_bad")
	for i, dir := range []string{later, first, bad} {
		if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
			t.Fatal(err)
		}
		rvGit(t, p.Repo, "worktree", "add", "-q", "-b", fmt.Sprintf("b%d", i), dir)
	}
	for _, dir := range []string{first, later, bad} {
		rvWrite(t, filepath.Join(dir, "src", "f.py"), "x = 1\n")
	}
	for i := 0; i < 3; i++ {
		fxLook(e)
	}
	ws, err := e.Worktrees("demo")
	if err != nil {
		t.Fatal(err)
	}
	if len(ws) != 1 || ws[0].Name != "same" || ws[0].Path != first {
		t.Fatalf("the worktrees are %+v, want the one named same that comes first by path", ws)
	}
	items, _ := e.Items("demo", "", "")
	if len(items) != 1 || items[0].Item != "same:src/f.py" {
		t.Errorf("the items are %+v, want the first worktree's file alone", items)
	}
	// Each one left out is said once in the log, however often the hub looks.
	if n := log.count(later, "left out"); n != 1 {
		t.Errorf("the worktree whose name is taken was said %d times in the log, want once", n)
	}
	if n := log.count(bad, "left out"); n != 1 {
		t.Errorf("the worktree whose name does not fit was said %d times in the log, want once", n)
	}
}

func TestWorktreeThatGoesTakesItsRows(t *testing.T) {
	f := newFx(t)
	other := fxWorktree(t, f.p, "other")
	f.write("openspec/notes.md", "# notes\n")
	f.write("src/a.py", "a = 1\n")
	rvWrite(t, filepath.Join(other, "src", "b.py"), "b = 1\n")
	f.mark("openspec/notes.md")
	f.mark("src/a.py")
	if _, err := f.e.Review(f.agent, f.item("the demo page"), "outer", true, "http://127.0.0.1:1/"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.e.Comments("demo", f.doc("notes.md"), f.hash("openspec/notes.md"), []CommentIn{{Text: "tighter"}}); err != nil {
		t.Fatal(err)
	}
	f.look()
	if got := len(f.names()); got != 4 {
		t.Fatalf("%d items before the worktree goes, want 4: %v", got, f.names())
	}
	events := addEvents(t, f.e)
	// The folder is gone: git lists it as prunable, and it is gone here too.
	if err := os.RemoveAll(f.dir); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	if names := f.names(); !reflect.DeepEqual(names, []string{"other:src/b.py"}) {
		t.Fatalf("the items are %v once w1 is gone, want those of the other worktree alone", names)
	}
	for _, table := range []string{"comments", "checks"} {
		var n int
		f.e.db.QueryRow(`SELECT count(*) FROM ` + table + ` WHERE project = 'demo' AND item LIKE 'w1:%'`).Scan(&n)
		if n != 0 {
			t.Errorf("%d rows of %s of the worktree that is gone stayed", n, table)
		}
	}
	if got := mdWorktreeNames(t, f.e, "demo"); !reflect.DeepEqual(got, []string{"other"}) {
		t.Errorf("the worktrees are %v, want other alone", got)
	}
	evs := addDrain(events)
	if !fxNamed(evs, "worktrees.changed") || !fxNamed(evs, "items.changed") || !fxNamed(evs, "inbox.changed") {
		t.Errorf("a worktree that went was not told on the stream: %v", evs)
	}
	_, err := f.e.Items("demo", "", "w1")
	addWantWords(t, "items of a worktree that is gone", err, 404, "w1", "other")
}

// ---- an item's kind is decided by its path ----

func TestKindsByPath(t *testing.T) {
	f := newFx(t)
	png := fxPNG("rest")
	files := map[string][]byte{
		"openspec/specs/method/spec.md": []byte("# spec\n"),
		"openspec/paper/main.tex":       []byte("\\documentclass{article}\n"),
		"openspec/paper/figure.pdf":     []byte("%PDF-1.4 figure"),
		"openspec/paper/plot.png":       png,
		"openspec/related/refs.bib":     []byte("@article{a}\n"),
		"openspec/related/venues.yaml":  []byte("venue: none\n"),
		"openspec/blob.bin":             {0, 1, 2, 3},
		"openspec/fake.png":             []byte("not a picture\n"),
		"src/loss.py":                   []byte("x = 1\n"),
		"README.md":                     []byte("# readme outside openspec\n"),
		"docs/paper.tex":                []byte("\\documentclass{article}\n"),
		"assets/logo.png":               png,
		"data/model.bin":                {0, 1, 2, 3},
		".hidden/notes.md":              []byte("# hidden\n"),
		"openspec/.obsidian/app.json":   []byte("{}\n"),
	}
	for rel, content := range files {
		rvWriteBytes(t, filepath.Join(f.dir, filepath.FromSlash(rel)), content)
	}
	f.look()
	want := map[string]string{
		"w1:openspec/specs/method/spec.md": "markdown",
		"w1:openspec/paper/main.tex":       "latex",
		"w1:openspec/paper/figure.pdf":     "pdf",
		"w1:openspec/paper/plot.png":       "image",
		"w1:openspec/related/refs.bib":     "text",
		"w1:openspec/related/venues.yaml":  "text",
		"w1:openspec/fake.png":             "text", // its first bytes say it is no picture
		"w1:src/loss.py":                   "code",
		"w1:README.md":                     "code",
		"w1:docs/paper.tex":                "code",
	}
	items, err := f.e.Items("demo", "", "")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, it := range items {
		got[it.Item] = it.Kind
		if it.Worktree != "w1" || it.State != "needs_review" || it.By != "" || it.Marked {
			t.Errorf("%s is %+v, want an unmarked item of w1 that waits", it.Item, it)
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("the kinds are\n%v\nwant\n%v", got, want)
	}
	// kind=docs is every document kind, kind=code what VS Code asks for.
	docs, _ := f.e.Items("demo", "docs", "")
	code, _ := f.e.Items("demo", "code", "w1")
	if len(docs) != 7 || len(code) != 3 {
		t.Errorf("kind=docs lists %d items and kind=code %d, want 7 and 3", len(docs), len(code))
	}
	// An agent's mark takes the kind the path gives; a kind that is not that one is refused, and
	// so is a binary file that is no document.
	if r, err := f.e.Review(f.agent, "w1:openspec/related/venues.yaml", "", true, ""); err != nil || r.Kind != "text" {
		t.Errorf("a mark with no kind: %+v, %v, want kind text", r, err)
	}
	_, err = f.e.Review(f.agent, "w1:openspec/specs/method/spec.md", "code", true, "")
	addWantWords(t, "a document marked as code", err, 400, "markdown", "not as code")
	_, err = f.e.Review(f.agent, "w1:openspec/blob.bin", "", true, "")
	addWantWords(t, "a binary file under openspec", err, 400, "binary")
	_, err = f.e.Review(f.agent, "w1:assets/logo.png", "", true, "")
	addWantWords(t, "a picture outside openspec", err, 400, "binary", "outside openspec/")
	// An agent names an item by its path from the worktree's top, or whole.
	if r, err := f.e.Review(f.agent, "openspec/related/refs.bib", "", true, ""); err != nil || r.Item != "w1:openspec/related/refs.bib" {
		t.Errorf("a mark by the path from the worktree's top: %+v, %v", r, err)
	}
}

// ---- evidence ----

func TestEvidenceRules(t *testing.T) {
	cases := map[string]bool{
		"openspec/changes/add-head/experiments/2026-01-02-run.md":         true,
		"openspec/changes/add-head/experiments/deep/log.txt":              true,
		"openspec/changes/add-head/findings/lr.md":                        true,
		"openspec/changes/add-head/records/r.md":                          true,
		"openspec/changes/archive/2026-01-02-add-head/experiments/run.md": true,
		"openspec/changes/archive/2026-01-02-add-head/findings/lr.md":     true,
		"openspec/ideas/sparse-head/notes.md":                             true,
		"openspec/ideas/sparse-head/sub/idea.md":                          true,
		"openspec/ideas/sparse-head/idea.md":                              false,
		"openspec/ideas/README.md":                                        false,
		"openspec/experiments/protocol-depth.md":                          false, // settled: it waits
		"openspec/experiments/2026-01-02-run.md":                          false,
		"openspec/changes/add-head/proposal.md":                           false,
		"openspec/changes/add-head/specs/experiments/spec.md":             false, // a capability named experiments
		"openspec/changes/add-head/experiments":                           false, // a file of that name
		"openspec/changes/archive/experiments/x.md":                       false, // a change named experiments, archived
		"openspec/changes/archive/2026-01-02-add-head/tasks.md":           false,
		"openspec/findings/x.md":                                          false,
		"openspec/specs/records/spec.md":                                  false,
		"experiments/run.md":                                              false, // outside openspec: code
		"src/findings/x.py":                                               false,
	}
	for rel, want := range cases {
		if got := evidencePath(rel); got != want {
			t.Errorf("evidencePath(%q) = %v, want %v", rel, got, want)
		}
	}
}

func TestEvidenceTakesNoDecision(t *testing.T) {
	f := newFx(t)
	run := "openspec/changes/add-head/experiments/run.md"
	note := "openspec/ideas/sparse/notes.md"
	idea := "openspec/ideas/sparse/idea.md"
	settled := "openspec/experiments/depth.md"
	for _, rel := range []string{run, note, idea, settled, "openspec/changes/add-head/proposal.md"} {
		f.write(rel, "# "+rel+"\n")
	}
	f.look()
	names := f.names()
	sort.Strings(names)
	want := []string{f.item("openspec/changes/add-head/proposal.md"), f.item(settled), f.item(idea)}
	sort.Strings(want)
	if !reflect.DeepEqual(names, want) {
		t.Fatalf("the items are %v, want %v: evidence is never listed for review", names, want)
	}
	// Never put in review, never checked, never approved.
	for _, rel := range []string{run, note} {
		_, err := f.e.Review(f.agent, f.item(rel), "", true, "")
		addWantWords(t, "a mark of evidence "+rel, err, 400, "evidence")
		_, err = f.e.Check(f.checker, "demo", "w1", []CheckIn{{Item: f.item(rel), Hash: f.hash(rel), Kind: "markdown"}})
		addWantWords(t, "a check of evidence "+rel, err, 400, "evidence")
		_, err = f.e.Approve("demo", f.item(rel), f.hash(rel))
		addWantWords(t, "an approval of evidence "+rel, err, 400, "evidence")
	}
	// Master's comments on it make an item in state evidence, which waits for no one.
	it, err := f.e.Comments("demo", f.item(run), f.hash(run), []CommentIn{{Text: "which seed?"}})
	if err != nil {
		t.Fatalf("a comment on evidence: %v", err)
	}
	if it.State != "evidence" || it.Kind != "markdown" || it.Worktree != "w1" || len(it.Comments) != 1 {
		t.Fatalf("the item master's comment made is %+v, want state evidence with the comment", it)
	}
	if in, _ := f.e.Inbox(); len(in) != 3 {
		t.Errorf("the inbox holds %d entries, want the 3 that wait: evidence waits for no one", len(in))
	}
	_, err = f.e.Approve("demo", f.item(run), f.hash(run))
	addWantWords(t, "an approval of an evidence item", err, 400, "evidence")
	// A change of the evidence file brings nothing to review.
	f.write(run, "# changed\n")
	f.look()
	if it := f.get(f.item(run)); it == nil || it.State != "evidence" {
		t.Errorf("the evidence item after its file changed is %+v, want it still in state evidence", it)
	}
	// The agent takes it out once it has dealt with the comment.
	if _, err := f.e.Review(f.agent, f.item(run), "", false, ""); err != nil {
		t.Errorf("taking an evidence item out: %v", err)
	}
	// A settled record under openspec/experiments/ is no evidence: it is approved like any document.
	if _, err := f.e.Approve("demo", f.item(settled), f.hash(settled)); err != nil {
		t.Errorf("an approval of a settled record: %v", err)
	}
	// The tree marks evidence, of the worktree's openspec folder.
	tree, err := f.e.Tree("demo", "w1")
	if err != nil {
		t.Fatal(err)
	}
	marked := map[string]bool{}
	for _, file := range tree.Files {
		marked[file.Path] = file.Evidence
	}
	if !marked["changes/add-head/experiments/run.md"] || !marked["ideas/sparse/notes.md"] || marked["ideas/sparse/idea.md"] || marked["experiments/depth.md"] {
		t.Errorf("the tree marks evidence as %v", marked)
	}
}

// A deletion of a file master approved is master's to decide, also where what the file is
// compared with never held it: its agent does not take it out.
func TestDeletionOfAnApprovedFileIsNotTakenOut(t *testing.T) {
	f := newFx(t)
	f.write("openspec/n.md", "# n\n")
	f.look()
	f.approve("openspec/n.md")
	f.send(SendIn{})
	if err := os.Remove(filepath.Join(f.docs, "n.md")); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	it := f.get(f.doc("n.md"))
	if it == nil || !it.Gone || it.State != "needs_review" || it.Last != "approved" {
		t.Fatalf("the deleted file is %+v, want it waiting as a deletion", it)
	}
	_, err := f.e.Review(f.agent, f.doc("n.md"), "", false, "")
	addWantWords(t, "taking out a deletion of an approved file", err, 409, "was deleted", "master decides")
	if it := f.get(f.doc("n.md")); it == nil || !it.Gone {
		t.Fatalf("the deletion left review: %+v", it)
	}
}

// A store that an earlier hub made is refused at the start, in words, and left as it is.
func TestStoreOfAnEarlierHubIsRefused(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "hub.db")
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, docs TEXT NOT NULL, repo TEXT NOT NULL, space TEXT NOT NULL DEFAULT '');
		INSERT INTO projects (id, docs, repo) VALUES ('old', '/d', '/r')`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	_, err = Open(Config{Var: dir, Workspace: filepath.Join(dir, "ws")})
	if err == nil || !strings.Contains(err.Error(), "earlier hub") || !strings.Contains(err.Error(), path) {
		t.Fatalf("a store of an earlier hub opens with %v, want a refusal that names it", err)
	}
	db, err = sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM projects WHERE id = 'old'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("the earlier store was changed: %d rows, %v", n, err)
	}
	var tables int
	if err := db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'holders'`).Scan(&tables); err != nil || tables != 0 {
		t.Fatalf("the hub made its tables in the earlier store: %d, %v", tables, err)
	}
}
