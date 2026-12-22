package core

// Tests of the files that say nothing of the content (leftout.go): under the openspec folder of a
// worktree, a LaTeX build file beside its .tex, a paper.yaml, OpenSpec's config.yaml and a file
// git ignores never wait, cannot be put in review and are not listed by tree. Every top-level helper starts with lo.

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// loWrite writes files of the worktree's openspec folder, each with a line of its own.
func loWrite(t *testing.T, f *fx, rels ...string) {
	t.Helper()
	for _, rel := range rels {
		f.write("openspec/"+rel, "content of "+rel+"\n")
	}
}

// loRemove deletes a file of the worktree's openspec folder.
func loRemove(f *fx, rel string) error {
	return os.Remove(filepath.Join(f.docs, filepath.FromSlash(rel)))
}

// loNames answers the items of the project, sorted, each without the worktree's openspec folder
// before its path; an item that lies elsewhere keeps its whole name.
func loNames(f *fx) []string {
	f.t.Helper()
	got := f.names()
	for i, item := range got {
		got[i] = strings.TrimPrefix(item, f.doc(""))
	}
	slices.Sort(got)
	return got
}

// loTree answers the tree of the worktree's openspec folder and its paths, sorted.
func loTree(t *testing.T, f *fx) (*Tree, []string) {
	t.Helper()
	tr, err := f.e.Tree(f.p.ID, f.wt)
	if err != nil {
		t.Fatalf("Tree(%s, %s): %v", f.p.ID, f.wt, err)
	}
	var out []string
	for _, file := range tr.Files {
		out = append(out, file.Path)
	}
	slices.Sort(out)
	return tr, out
}

// loWant fails unless err is a refusal of status and code whose words hold each of words.
func loWant(t *testing.T, what string, err error, status int, code string, words ...string) {
	t.Helper()
	var ce *Error
	if !errors.As(err, &ce) {
		t.Fatalf("%s: got %v, want a refusal %d %s", what, err, status, code)
	}
	if ce.Status != status || (code != "" && ce.Code != code) {
		t.Fatalf("%s: got %d %s (%s), want %d %s", what, ce.Status, ce.Code, ce.Message, status, code)
	}
	for _, w := range words {
		if !strings.Contains(ce.Message, w) {
			t.Errorf("%s: the words %q do not say %q", what, ce.Message, w)
		}
	}
}

func TestBuildFilesNeverWait(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "paper/main.tex", "paper/main.aux", "paper/main.log", "paper/main.synctex.gz", "paper/main.run.xml",
		"paper/main.fdb_latexmk", "paper/main.bbl", "paper/notes.md", "changes/c/findings/run.log", "runs/run.log", "paper/other.aux")
	rvWriteBytes(t, filepath.Join(f.docs, "paper/main.pdf"), rvPDF(false))
	f.look()
	got := loNames(f)
	// main.tex and notes.md wait; a .log with no .tex of its stem beside it is a file like any
	// other (runs/run.log), and so is an .aux with none (paper/other.aux); the PDF built from
	// main.tex belongs to that latex item.
	want := []string{"paper/main.tex", "paper/notes.md", "paper/other.aux", "runs/run.log"}
	if !slices.Equal(got, want) {
		t.Fatalf("the items after a look: %v, want %v", got, want)
	}
	for _, build := range []string{"paper/main.aux", "paper/main.log", "paper/main.synctex.gz"} {
		if f.inInbox(f.doc(build)) {
			t.Errorf("%s waits in the inbox", build)
		}
	}
	tr, paths := loTree(t, f)
	wantTree := []string{"changes/c/findings/run.log", "paper/main.pdf", "paper/main.tex", "paper/notes.md", "paper/other.aux", "project.md", "runs/run.log"}
	if !slices.Equal(paths, wantTree) {
		t.Fatalf("the tree lists %v, want %v", paths, wantTree)
	}
	for _, file := range tr.Files {
		if file.Path == "changes/c/findings/run.log" && !file.Evidence {
			t.Errorf("changes/c/findings/run.log is listed without evidence: %+v", file)
		}
	}
	// A build file that changes, and one that goes, makes no item.
	loWrite(t, f, "paper/main.aux")
	f.write("openspec/paper/main.aux", "changed\n")
	fxGrace(f.e, 0)
	f.look()
	if err := loRemove(f, "paper/main.log"); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	if got = loNames(f); !slices.Equal(got, want) {
		t.Fatalf("the items after a build file changed and one went: %v, want %v", got, want)
	}
}

func TestBuildFileOfADeletedSourceNeverWaits(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "paper/main.tex", "paper/main.aux")
	// What the worktree is compared with holds both files.
	f.merge()
	f.look()
	fxGrace(f.e, 0)
	if err := loRemove(f, "paper/main.tex"); err != nil {
		t.Fatal(err)
	}
	if err := loRemove(f, "paper/main.aux"); err != nil {
		t.Fatal(err)
	}
	f.look()
	f.look()
	if got := loNames(f); !slices.Equal(got, []string{"paper/main.tex"}) {
		t.Fatalf("after the source and its build file went: %v, want only the source's deletion", got)
	}
	if it := f.get(f.doc("paper/main.tex")); it == nil || !it.Gone {
		t.Fatalf("the source that went: %+v, want it waiting as a deletion", it)
	}
}

func TestPaperYamlNeverWaits(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "changes/indoor/paper/paper.yaml", "paper.yaml", "changes/indoor/proposal.md", "changes/indoor/paper/venue.yaml")
	f.look()
	if got, want := loNames(f), []string{"changes/indoor/paper/venue.yaml", "changes/indoor/proposal.md"}; !slices.Equal(got, want) {
		t.Fatalf("the items: %v, want %v (no paper.yaml)", got, want)
	}
	_, paths := loTree(t, f)
	if slices.Contains(paths, "paper.yaml") || slices.Contains(paths, "changes/indoor/paper/paper.yaml") {
		t.Fatalf("the tree lists a paper.yaml: %v", paths)
	}
	item := f.doc("changes/indoor/paper/paper.yaml")
	_, err := f.e.Review(f.agent, item, "text", true, "")
	loWant(t, "a mark on paper.yaml", err, http.StatusBadRequest, "invalid", item+": a paper.yaml holds settings, not content: master does not review it")
	_, err = f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: item, Hash: f.hash("openspec/changes/indoor/paper/paper.yaml")}})
	loWant(t, "a check of paper.yaml", err, http.StatusBadRequest, "invalid", item, "a paper.yaml holds settings, not content")
	// Outside openspec/, a paper.yaml is a file like any other: it waits as code, and is marked.
	f.write("conf/paper.yaml", "venue: none\n")
	f.look()
	if it := f.get(f.item("conf/paper.yaml")); it == nil || it.Kind != "code" || it.State != "needs_review" {
		t.Fatalf("a paper.yaml outside openspec/: %+v, want it waiting as code", it)
	}
	f.check("conf/paper.yaml")
	if _, err := f.e.Review(f.agent, f.item("conf/paper.yaml"), "", true, ""); err != nil {
		t.Fatalf("a mark on a paper.yaml outside openspec/: %v", err)
	}
}

func TestOpenSpecConfigNeverWaits(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "config.yaml")
	f.merge()
	f.look()
	// The worktree changes OpenSpec's configuration alone, and writes a config.yml beside it.
	f.write("openspec/config.yaml", "schema: spec-driven\npresets:\n  - use: [paper]\n")
	loWrite(t, f, "config.yml")
	f.look()
	if got := loNames(f); len(got) != 0 {
		t.Fatalf("the items: %v, want none", got)
	}
	if st := f.state(); st.Waits != 0 || st.Settled {
		t.Fatalf("a worktree that changed only openspec/config.yaml: %+v, want nothing waiting and not settled", st)
	}
	if f.inInbox(f.doc("config.yaml")) {
		t.Error("openspec/config.yaml waits in the inbox")
	}
	_, paths := loTree(t, f)
	if slices.Contains(paths, "config.yaml") || slices.Contains(paths, "config.yml") {
		t.Fatalf("the tree lists OpenSpec's configuration: %v", paths)
	}
	item := f.doc("config.yaml")
	_, err := f.e.Review(f.agent, item, "text", true, "")
	loWant(t, "a mark on config.yaml", err, http.StatusBadRequest, "invalid", item+": OpenSpec's configuration of the project holds settings, not content: master does not review it")
	_, err = f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: item, Hash: f.hash("openspec/config.yaml")}})
	loWant(t, "a check of config.yaml", err, http.StatusBadRequest, "invalid", item, "OpenSpec's configuration")
	// A config.yaml deeper in openspec/ is a file like any other: it waits.
	loWrite(t, f, "changes/c/config.yaml")
	f.look()
	if got := loNames(f); !slices.Equal(got, []string{"changes/c/config.yaml"}) {
		t.Fatalf("the items after a config.yaml in a change: %v, want it alone", got)
	}
}

func TestOpenSpecSchemasNeverWait(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "schemas/research/schema.yaml", "schemas/research/templates/proposal.md")
	f.merge()
	f.look()
	// The worktree changes the project's own schema, its template, and adds a file to it.
	f.write("openspec/schemas/research/schema.yaml", "name: research\nversion: 2\n")
	f.write("openspec/schemas/research/templates/proposal.md", "# Proposal\n\n## Why\n")
	loWrite(t, f, "schemas/research/templates/design.md")
	f.look()
	if got := loNames(f); len(got) != 0 {
		t.Fatalf("the items: %v, want none", got)
	}
	if st := f.state(); st.Waits != 0 || st.Settled {
		t.Fatalf("a worktree that changed only openspec/schemas/: %+v, want nothing waiting and not settled", st)
	}
	_, paths := loTree(t, f)
	for _, p := range paths {
		if strings.HasPrefix(p, "schemas/") {
			t.Fatalf("the tree lists a file of the project's OpenSpec schemas: %v", paths)
		}
	}
	item := f.doc("schemas/research/templates/proposal.md")
	_, err := f.e.Review(f.agent, item, "markdown", true, "")
	loWant(t, "a mark on a schema's template", err, http.StatusBadRequest, "invalid", item+": an OpenSpec schema of the project holds the form of its changes, not content: master does not review it")
	_, err = f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: item, Hash: f.hash("openspec/schemas/research/templates/proposal.md")}})
	loWant(t, "a check of a schema's template", err, http.StatusBadRequest, "invalid", item, "an OpenSpec schema")
	// A folder named schemas deeper in openspec/ is a folder like any other: its files wait.
	loWrite(t, f, "changes/c/schemas/notes.md")
	f.look()
	if got := loNames(f); !slices.Equal(got, []string{"changes/c/schemas/notes.md"}) {
		t.Fatalf("the items after a schemas folder in a change: %v, want its file alone", got)
	}
}

func TestSettledWithOpenSpecConfigChanged(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "config.yaml")
	f.merge()
	f.look()
	f.write("openspec/config.yaml", "schema: spec-driven\n")
	loWrite(t, f, "changes/c/proposal.md")
	f.look()
	if got := loNames(f); !slices.Equal(got, []string{"changes/c/proposal.md"}) {
		t.Fatalf("the items: %v, want the proposal alone", got)
	}
	f.approve("openspec/changes/c/proposal.md")
	f.send(SendIn{})
	if st := f.state(); !st.Settled || st.Waits != 0 || st.Approved != 1 {
		t.Fatalf("a worktree with its document approved and sent and config.yaml changed: %+v, want it settled", st)
	}
}

func TestIgnoredFilesNeverWait(t *testing.T) {
	f := newFx(t)
	f.write("openspec/.gitignore", "*.tmp\nbuild/\n")
	loWrite(t, f, "notes.md", "scratch.tmp", "changes/depth/x.tmp", "build/out.txt", "kept.txt")
	// A file git tracks is never ignored, whatever the ignore rules say.
	loWrite(t, f, "tracked.tmp")
	rvGit(t, f.dir, "add", "-f", "openspec/tracked.tmp")
	f.look()
	if got, want := loNames(f), []string{"kept.txt", "notes.md", "tracked.tmp"}; !slices.Equal(got, want) {
		t.Fatalf("the items: %v, want %v", got, want)
	}
	_, paths := loTree(t, f)
	if want := []string{"kept.txt", "notes.md", "project.md", "tracked.tmp"}; !slices.Equal(paths, want) {
		t.Fatalf("the tree lists %v, want %v", paths, want)
	}
	_, err := f.e.Review(f.agent, f.doc("scratch.tmp"), "text", true, "")
	loWant(t, "a mark on an ignored file", err, http.StatusBadRequest, "invalid", f.doc("scratch.tmp")+": git ignores it: master does not review it")
	_, err = f.e.Review(f.agent, f.doc("build/out.txt"), "text", true, "")
	loWant(t, "a mark on a file of an ignored folder", err, http.StatusBadRequest, "invalid", f.doc("build/out.txt")+": git ignores it")
}

func TestMarkOnBuildFileRefused(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "changes/p/paper/main.tex", "changes/p/paper/main.aux", "changes/p/paper/run.log")
	aux := f.doc("changes/p/paper/main.aux")
	_, err := f.e.Review(f.agent, aux, "text", true, "")
	loWant(t, "a mark on a build file", err, http.StatusBadRequest, "invalid", aux+": a build file of main.tex: master does not review it")
	if it := f.get(aux); it != nil {
		t.Fatalf("a refused mark made an item: %+v", it)
	}
	// A check of it is refused the same way, by either form of its name: no checker reads what
	// master never reviews. Nothing is recorded, also not for the file checked with it.
	const auxRel, logRel = "openspec/changes/p/paper/main.aux", "openspec/changes/p/paper/run.log"
	for _, name := range []string{aux, auxRel} {
		_, err = f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: logRel, Hash: f.hash(logRel)}, {Item: name, Hash: f.hash(auxRel), Kind: "text"}})
		loWant(t, "a check of a build file named "+name, err, http.StatusBadRequest, "invalid", aux, "a build file of main.tex")
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM checks`); n != 0 {
		t.Fatalf("%d checks recorded by a refused check, want none", n)
	}
	// A .log with no .tex of its stem beside it is no build file: it is checked and marked.
	f.check(logRel)
	if _, err := f.e.Review(f.agent, f.doc("changes/p/paper/run.log"), "text", true, ""); err != nil {
		t.Fatalf("a mark on a run's log: %v", err)
	}
}

func TestOldBuildItemDropped(t *testing.T) {
	f := newFx(t)
	loWrite(t, f, "paper/main.tex", "paper/main.aux", "paper/paper.yaml", "config.yaml", "old.tmp")
	f.look()
	// Items as a hub before this rule made them (old.tmp waits already: nothing ignored it).
	at := now()
	old := []string{f.doc("paper/main.aux"), f.doc("paper/paper.yaml"), f.doc("config.yaml"), f.doc("old.tmp")}
	for _, item := range old {
		if _, err := f.e.db.Exec(`INSERT OR IGNORE INTO reviews (project, item, worktree, kind, state, "by", at) VALUES (?, ?, ?, 'text', 'needs_review', '', ?)`, f.p.ID, item, f.wt, at); err != nil {
			t.Fatal(err)
		}
	}
	f.write("openspec/.gitignore", "*.tmp\n")
	for _, item := range old {
		if !f.inInbox(item) {
			t.Fatalf("the old item %s does not wait before the look", item)
		}
	}
	events := addEvents(t, f.e)
	f.look()
	if got := loNames(f); !slices.Equal(got, []string{"paper/main.tex"}) {
		t.Fatalf("the items after the first look: %v, want only paper/main.tex", got)
	}
	left := map[string]bool{}
	inbox := false
	for _, ev := range addDrain(events) {
		d, _ := ev.Data.(map[string]any)
		if ev.Name == "items.changed" && d["review"] == (*Item)(nil) {
			left[d["item"].(string)] = true
		}
		if ev.Name == "inbox.changed" && d["project"] == f.p.ID {
			inbox = true
		}
	}
	for _, item := range old {
		if !left[item] {
			t.Errorf("no items.changed said that %s left review: %v", item, left)
		}
	}
	if !inbox {
		t.Error("no inbox.changed for the dropped items")
	}
}

func TestBuildOf(t *testing.T) {
	there := func(names ...string) func(string) bool {
		return func(tex string) bool { return slices.Contains(names, tex) }
	}
	for _, c := range []struct {
		rel  string
		has  []string
		want string
	}{
		{"main.aux", []string{"main.tex"}, "main.tex"},
		{"paper/main.synctex.gz", []string{"paper/main.tex"}, "paper/main.tex"},
		{"paper/main.run.xml", []string{"paper/main.tex"}, "paper/main.tex"},
		{"paper/main.fdb_latexmk", []string{"paper/main.tex"}, "paper/main.tex"},
		{"paper/main.log", []string{"main.tex"}, ""},       // the .tex lies in another folder
		{"paper/main.pdf", []string{"paper/main.tex"}, ""}, // the PDF is the content
		{"paper/main.tex", []string{"paper/main.tex"}, ""},
		{"paper/.aux", []string{"paper/.tex"}, ""},
		{"run.log", nil, ""},
		{"a.b.toc", []string{"a.b.tex"}, "a.b.tex"},
	} {
		if got := buildOf(c.rel, there(c.has...)); got != c.want {
			t.Errorf("buildOf(%q) beside %v = %q, want %q", c.rel, c.has, got, c.want)
		}
	}
}
