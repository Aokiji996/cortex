package core

// Tests of the tree of an openspec folder: tree lists the files of the main checkout's openspec
// folder (what is merged) or of a worktree's, doc serves one of them whether it is in review or
// not, and asset serves the pictures of a markdown doc, in review or listed by tree. Every test
// that reads a folder runs twice: on the main checkout (worktree "") and on a worktree. Every
// top-level name starts with tree or TestTree / TestDoc / TestAssetOf.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
	"hub/internal/sys/systest"
)

// treeRoot is a checkout whose openspec folder tree and doc read: the main checkout, or a worktree.
type treeRoot struct {
	f    *fx
	wt   string // the worktree's name as tree takes it; "" for the main checkout
	dir  string // the checkout's folder
	docs string // its openspec folder
	// otherDocs is the openspec folder of the other checkout: the worktree's for the main checkout,
	// the main checkout's for the worktree.
	otherDocs string
}

// treeEach runs a test on the main checkout's openspec folder and on a worktree's, each on a
// fixture of its own: project demo with its worktree w1, whose doc openspec/a.md is in review.
// Either folder holds a.md and project.md.
func treeEach(t *testing.T, test func(t *testing.T, r *treeRoot)) {
	t.Helper()
	for _, name := range []string{"merged", "worktree"} {
		t.Run(name, func(t *testing.T) {
			f := newFx(t)
			f.write("openspec/a.md", "one\n")
			f.mark("openspec/a.md")
			rvWrite(t, filepath.Join(f.p.Docs, "a.md"), "one\n")
			r := &treeRoot{f: f, wt: f.wt, dir: f.dir, docs: f.docs, otherDocs: f.p.Docs}
			if name == "merged" {
				r.wt, r.dir, r.docs, r.otherDocs = "", f.p.Repo, f.p.Docs, f.docs
			}
			test(t, r)
		})
	}
}

// write writes a file of the root's openspec folder, by its path from that folder.
func (r *treeRoot) write(rel, content string) {
	r.f.t.Helper()
	rvWrite(r.f.t, filepath.Join(r.docs, filepath.FromSlash(rel)), content)
}

func (r *treeRoot) writeBytes(rel string, content []byte) {
	r.f.t.Helper()
	rvWriteBytes(r.f.t, filepath.Join(r.docs, filepath.FromSlash(rel)), content)
}

// abs answers where a path of the root's openspec folder lies.
func (r *treeRoot) abs(rel string) string { return filepath.Join(r.docs, filepath.FromSlash(rel)) }

// paths answers the root's tree and the paths it lists.
func (r *treeRoot) paths() (*Tree, []string) {
	r.f.t.Helper()
	return treePaths(r.f.t, r.f.e, r.f.p.ID, r.wt)
}

func (r *treeRoot) doc(rel string) (*Served, error) { return r.f.e.Doc(r.f.p.ID, r.wt, rel) }

// asset asks for a picture linked from a markdown doc that the root's tree lists.
func (r *treeRoot) asset(doc, link string) ([]byte, string, error) {
	return r.f.e.Asset(r.f.p.ID, r.wt, doc, link)
}

// treePaths answers the paths a tree lists, failing the test on a refusal. worktree is "" for the
// main checkout.
func treePaths(t *testing.T, e *Engine, project, worktree string) (*Tree, []string) {
	t.Helper()
	tr, err := e.Tree(project, worktree)
	if err != nil {
		t.Fatalf("Tree(%s, %q): %v", project, worktree, err)
	}
	var out []string
	for _, f := range tr.Files {
		out = append(out, f.Path)
	}
	return tr, out
}

func TestTreeListsEveryFile(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		e := r.f.e
		for rel, content := range map[string]string{
			"changes/depth/proposal.md":         "# Goal\n",
			"specs/Notes.MD":                    "notes\n",
			"paper/sections/02-method.tex":      "\\section{Method}\n",
			"paper/main.tex":                    "\\documentclass{article}\n",
			"paper/main.pdf":                    "%PDF-1.4\n",
			"paper/references.bib":              "@article{a}\n",
			"paper/paper.yaml":                  "a: 1\n",
			"paper/main.aux":                    "aux\n",
			"paper/main.log":                    "log\n",
			"paper/main.synctex.gz":             "gz",
			"paper/run.log":                     "a run's log\n",
			"paper/other.aux":                   "aux\n",
			"config.yaml":                       "schema: research\n",
			"related/venues.yaml":               "venue: none\n",
			"changes/depth/figures/loss.png":    "png",
			"changes/depth/run.py":              "print(1)\n",
			"paper/review_pages/p-1.png":        "png",
			"changes/depth/empty-folder/.keep":  "",
			".gitignore":                        "*.tmp\n",
			"scratch/x.tmp":                     "ignored\n",
			"changes/depth/findings/lr.md":      "# lr\n",
			"changes/archive/old/records/r.md":  "# r\n",
			"ideas/sparse/notes.md":             "notes\n",
			"ideas/sparse/idea.md":              "# idea\n",
			"experiments/run.md":                "# settled\n",
			"findings/x.md":                     "# x\n",
			"changes/depth/specs/records/sp.md": "# spec\n",
		} {
			r.write(rel, content)
		}
		if err := os.MkdirAll(r.abs("empty"), 0o755); err != nil {
			t.Fatal(err)
		}
		at := time.Date(2026, 12, 8, 9, 14, 3, 120e6, time.UTC)
		if err := os.Chtimes(r.abs("changes/depth/proposal.md"), at, at); err != nil {
			t.Fatal(err)
		}
		tr, got := r.paths()
		// Every plain file is listed, with its type by its ending; none that says nothing of the
		// content: no build file of main.tex, no paper.yaml, no OpenSpec config.yaml, no file git ignores. A .log and an .aux
		// with no .tex of their stem beside them are files like any other.
		want := []string{"a.md", "changes/archive/old/records/r.md", "changes/depth/figures/loss.png", "changes/depth/findings/lr.md",
			"changes/depth/proposal.md", "changes/depth/run.py", "changes/depth/specs/records/sp.md", "experiments/run.md",
			"findings/x.md", "ideas/sparse/idea.md", "ideas/sparse/notes.md", "paper/main.pdf", "paper/main.tex", "paper/other.aux",
			"paper/references.bib", "paper/review_pages/p-1.png", "paper/run.log", "paper/sections/02-method.tex", "project.md", "related/venues.yaml",
			"specs/Notes.MD"}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("the tree lists\n%q, want\n%q", got, want)
		}
		if !sort.StringsAreSorted(got) {
			t.Errorf("the tree is not sorted by path: %q", got)
		}
		if tr.Project != "demo" || tr.Worktree != r.wt || tr.Docs != r.docs || !tr.Exists || tr.Truncated {
			t.Errorf("the tree answered %+v, want project demo, worktree %q, the folder %s, exists, not truncated", tr, r.wt, r.docs)
		}
		for _, f := range tr.Files {
			if f.Path == "changes/depth/proposal.md" && (f.Size != int64(len("# Goal\n")) || f.ModifiedAt != "2026-12-08T09:14:03.120Z") {
				t.Errorf("proposal.md listed as %+v, want its size 7 and time 2026-12-08T09:14:03.120Z", f)
			}
		}
		types := map[string]string{}
		// Evidence is what lies under experiments, findings or records of a change (also an archived
		// one) and in an idea's folder beside its idea.md; nothing else.
		evidence := map[string]bool{"changes/depth/findings/lr.md": true, "changes/archive/old/records/r.md": true, "ideas/sparse/notes.md": true}
		for _, f := range tr.Files {
			types[f.Path] = f.Type
			if f.Evidence != evidence[f.Path] {
				t.Errorf("%s is listed with evidence %v, want %v", f.Path, f.Evidence, evidence[f.Path])
			}
		}
		for path, want := range map[string]string{"changes/depth/proposal.md": "markdown", "specs/Notes.MD": "markdown", "paper/sections/02-method.tex": "latex",
			"paper/main.tex": "latex", "paper/main.pdf": "pdf", "changes/depth/figures/loss.png": "image", "changes/depth/run.py": "text",
			"paper/references.bib": "text", "related/venues.yaml": "text", "paper/run.log": "text", "paper/other.aux": "other"} {
			if types[path] != want {
				t.Errorf("%s has type %q, want %q", path, types[path], want)
			}
		}
		// The tree names no evidence folders any more: each file says whether it is evidence.
		b, _ := json.Marshal(tr)
		if strings.Contains(string(b), "evidence_folders") {
			t.Errorf("the tree still answers evidence_folders: %s", b)
		}
		// The tree puts nothing in review and changes nothing.
		if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 1 {
			t.Errorf("the store holds %d rows after a tree, want the one in review", n)
		}
	})
}

// The tree of the main checkout and the tree of a worktree are two folders: each lists its own.
func TestTreeOfTheMainCheckoutAndOfAWorktree(t *testing.T) {
	f := newFx(t)
	f.write("openspec/changes/add-head/proposal.md", "# in the worktree\n")
	rvWrite(t, filepath.Join(f.p.Docs, "specs", "method", "spec.md"), "# merged\n")
	other := fxWorktree(t, f.p, "other")
	rvWrite(t, filepath.Join(other, "openspec", "notes.md"), "# other\n")
	for _, c := range []struct {
		wt, docs string
		want     []string
	}{
		{"", f.p.Docs, []string{"project.md", "specs/method/spec.md"}},
		{"w1", f.docs, []string{"changes/add-head/proposal.md", "project.md"}},
		{"other", filepath.Join(other, "openspec"), []string{"notes.md", "project.md"}},
	} {
		tr, got := treePaths(t, f.e, "demo", c.wt)
		if !reflect.DeepEqual(got, c.want) || tr.Worktree != c.wt || tr.Docs != c.docs {
			t.Errorf("the tree of worktree %q lists %q of %s (worktree %q), want %q of %s", c.wt, got, tr.Docs, tr.Worktree, c.want, c.docs)
		}
	}
	// A doc is read from the folder asked for, and from no other.
	if d, err := f.e.Doc("demo", "", "specs/method/spec.md"); err != nil || string(d.Content) != "# merged\n" {
		t.Errorf("the merged doc answered %+v, %v", d, err)
	}
	_, err := f.e.Doc("demo", "w1", "specs/method/spec.md")
	dlvWantStatus(t, "a doc of the main checkout asked of a worktree", err, http.StatusNotFound)
	if d, err := f.e.Doc("demo", "w1", "changes/add-head/proposal.md"); err != nil || string(d.Content) != "# in the worktree\n" {
		t.Errorf("the worktree's doc answered %+v, %v", d, err)
	}
	_, err = f.e.Doc("demo", "", "changes/add-head/proposal.md")
	dlvWantStatus(t, "a doc of a worktree asked of the main checkout", err, http.StatusNotFound)
	// The path of a tree and of a doc is from the openspec folder, not from the checkout's top.
	_, err = f.e.Doc("demo", "w1", "openspec/changes/add-head/proposal.md")
	dlvWantStatus(t, "a doc named from the worktree's top", err, http.StatusNotFound)
}

func TestTreeHidesDotsAndLinks(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		r.write(".obsidian/w.md", "x\n")
		r.write("notes/.draft.md", "x\n")
		r.write("notes/kept.md", "x\n")
		outside := t.TempDir()
		rvWrite(t, filepath.Join(outside, "secret.md"), "outside\n")
		rvWrite(t, filepath.Join(outside, "dir", "a.md"), "outside\n")
		for link, target := range map[string]string{
			"leak.md":         filepath.Join(outside, "secret.md"),
			"notes/inside.md": r.abs("notes/kept.md"),
			"linked":          filepath.Join(outside, "dir"),
			"looped":          r.abs("notes"),
		} {
			if err := os.Symlink(target, r.abs(link)); err != nil {
				t.Fatal(err)
			}
		}
		if err := systest.Mkfifo(r.abs("pipe.md")); err != nil && !sys.Windows { // Windows keeps no pipe in a folder
			t.Fatal(err)
		}
		done := make(chan []string, 1)
		go func() {
			tr, err := r.f.e.Tree("demo", r.wt)
			if err != nil {
				t.Errorf("Tree: %v", err)
				done <- nil
				return
			}
			var out []string
			for _, f := range tr.Files {
				out = append(out, f.Path)
			}
			done <- out
		}()
		select {
		case got := <-done:
			if want := []string{"a.md", "notes/kept.md", "project.md"}; !reflect.DeepEqual(got, want) {
				t.Errorf("the tree lists %q, want %q: nothing hidden, no link, no pipe", got, want)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("the tree hangs on a named pipe")
		}
	})
}

func TestTreeOfAFolderThatIsNotThere(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		e := r.f.e
		if err := os.RemoveAll(r.docs); err != nil {
			t.Fatal(err)
		}
		tr, err := e.Tree("demo", r.wt)
		if err != nil {
			t.Fatalf("Tree: %v", err)
		}
		if tr.Exists || tr.Truncated || tr.Files == nil || len(tr.Files) != 0 {
			t.Errorf("the tree of a folder that is not there: %+v", tr)
		}
		b, _ := json.Marshal(tr)
		if !strings.Contains(string(b), `"files":[]`) || !strings.Contains(string(b), `"exists":false`) {
			t.Errorf("the tree reads %s, want files [] and exists false", b)
		}
		// A file where the folder should be is no folder either.
		rvWrite(t, r.docs, "a file\n")
		if tr, err := e.Tree("demo", r.wt); err != nil || tr.Exists {
			t.Errorf("the tree of a file in the folder's place: %+v, %v", tr, err)
		}
		// Nor is a link to a folder: no link is followed, and nothing behind it is served.
		elsewhere := t.TempDir()
		rvWrite(t, filepath.Join(elsewhere, "x.md"), "elsewhere\n")
		if err := os.Remove(r.docs); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(elsewhere, r.docs); err != nil {
			t.Fatal(err)
		}
		if tr, err := e.Tree("demo", r.wt); err != nil || tr.Exists || len(tr.Files) != 0 {
			t.Errorf("the tree of a link in the folder's place: %+v, %v", tr, err)
		}
		if d, err := r.doc("x.md"); err == nil {
			t.Errorf("a doc behind a link in the folder's place was served: %q", d.Content)
		} else {
			dlvWantStatus(t, "a doc behind a link in the folder's place", err, http.StatusNotFound)
		}
		if r.wt == "" {
			// A main checkout without its openspec folder is no project's folder: the project is gone,
			// and a project that is gone has no worktrees.
			_, err := e.Tree("demo", "w1")
			addWantWords(t, "the tree of a worktree of a project that is gone", err, http.StatusNotFound, "gone")
			return
		}
		// The main checkout's folder is another one: it is still there.
		if tr, err := e.Tree("demo", ""); err != nil || !tr.Exists || len(tr.Files) != 2 {
			t.Errorf("the tree of the main checkout, once a worktree's folder is gone: %+v, %v", tr, err)
		}
	})
}

func TestTreeIsCut(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		for _, rel := range []string{"b.md", "c.md", "d.md", "e/f.md", "x/y/z/deep.md"} {
			r.write(rel, "x\n")
		}
		cut := func(v *int, n int) {
			old := *v
			*v = n
			t.Cleanup(func() { *v = old })
		}

		tr, got := r.paths()
		if tr.Truncated || len(got) != 7 {
			t.Fatalf("the whole tree: %q truncated %v, want 7 files", got, tr.Truncated)
		}

		cut(&maxTreeFiles, 3)
		if tr, got := r.paths(); !tr.Truncated || !reflect.DeepEqual(got, []string{"a.md", "b.md", "c.md"}) {
			t.Errorf("at most 3 files: %q truncated %v, want the first 3 by path, truncated", got, tr.Truncated)
		}
		maxTreeFiles = 5000

		cut(&maxTreeWalk, 5)
		if tr, got := r.paths(); !tr.Truncated || len(got) > 5 {
			t.Errorf("at most 5 entries: %q truncated %v", got, tr.Truncated)
		}
		maxTreeWalk = 50000

		cut(&maxTreeDepth, 2)
		tr, got = r.paths()
		if !tr.Truncated {
			t.Errorf("a doc three folders down is not said cut: %q", got)
		}
		for _, g := range got {
			if g == "x/y/z/deep.md" {
				t.Errorf("a doc three folders down is listed with a depth of 2: %q", got)
			}
		}
		if len(got) != 6 {
			t.Errorf("with a depth of 2 the tree lists %q, want the 6 docs above", got)
		}
	})
}

// The bounds the contract names are the ones a walk stops at.
func TestTreeBoundsAreTheContracts(t *testing.T) {
	if maxTreeFiles != 5000 || maxTreeWalk != 50000 || maxTreeDepth != 32 {
		t.Errorf("a tree is cut past %d files, %d entries or %d folders deep, want 5,000, 50,000 and 32", maxTreeFiles, maxTreeWalk, maxTreeDepth)
	}
}

func TestTreeOfNoProject(t *testing.T) {
	f := newFx(t)
	e := f.e
	_, err := e.Tree("nope", "")
	addWantWords(t, "the tree of a project that is not there", err, http.StatusNotFound, "no project")
	_, err = e.Doc("nope", "", "a.md")
	dlvWantStatus(t, "a doc of a project that is not there", err, http.StatusNotFound)
	_, _, err = e.Asset("nope", "", "a.md", "x.png")
	dlvWantStatus(t, "a picture of a project that is not there", err, http.StatusNotFound)
	// A worktree that is not there is refused with the project's worktrees named.
	_, err = e.Tree("demo", "nope")
	addWantWords(t, "the tree of a worktree that is not there", err, http.StatusNotFound, "no worktree", "nope", "w1")
	_, err = e.Doc("demo", "nope", "project.md")
	addWantWords(t, "a doc of a worktree that is not there", err, http.StatusNotFound, "no worktree", "nope", "w1")
	_, _, err = e.Asset("demo", "nope", "project.md", "x.png")
	addWantWords(t, "a picture of a worktree that is not there", err, http.StatusNotFound, "no worktree", "nope", "w1")
}

func TestDocServesAFileNotInReview(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		e := r.f.e
		const goal = "# Goal\n\nnot in review\n"
		r.write("specs/goal.md", goal)
		f, err := r.doc("specs/goal.md")
		if err != nil {
			t.Fatalf("Doc: %v", err)
		}
		if string(f.Content) != goal || f.Hash != gitx.BlobHash([]byte(goal)) || f.Kind != "text" {
			t.Errorf("the doc answered %q hash %s kind %s", f.Content, f.Hash, f.Kind)
		}
		rows := 1
		if r.wt != "" {
			// Only a worktree's file can be in review: nothing of the main checkout is an item.
			r.f.mark("openspec/specs/goal.md")
			rows = 2
			served, err := e.Serve("demo", r.f.doc("specs/goal.md"), false, false)
			if err != nil || served.Hash != f.Hash {
				t.Errorf("the item's file hashes %+v, %v; want the doc's hash %s", served, err, f.Hash)
			}
			if again, err := r.doc("specs/goal.md"); err != nil || again.Hash != f.Hash {
				t.Errorf("the doc once in review: %+v, %v", again, err)
			}
		}
		pdf := rvPDF(true)
		r.writeBytes("paper/main.pdf", pdf)
		if f, err := r.doc("paper/main.pdf"); err != nil || f.Kind != "pdf" || string(f.Content) != string(pdf) {
			t.Errorf("the PDF answered %+v, %v", f, err)
		}
		png := fxPNG("a picture")
		r.writeBytes("paper/plot.png", png)
		if f, err := r.doc("paper/plot.png"); err != nil || f.Kind != "image" || f.Type != "image/png" || string(f.Content) != string(png) {
			t.Errorf("the picture answered %+v, %v", f, err)
		}
		// An upper-case ending is read too.
		r.write("Notes.MD", "notes\n")
		if f, err := r.doc("Notes.MD"); err != nil || f.Kind != "text" {
			t.Errorf("Notes.MD answered %+v, %v", f, err)
		}
		if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != rows {
			t.Errorf("the store holds %d rows after the docs, want the %d put in review", n, rows)
		}
	})
}

func TestDocRefuses(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		r.write(".obsidian/x.md", "x\n")
		r.writeBytes("x.png", []byte("png"))
		r.write("notes/kept.md", "x\n")
		outside := filepath.Join(t.TempDir(), "out.md")
		rvWrite(t, outside, "outside\n")
		if err := os.Symlink(outside, r.abs("leak.md")); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(r.abs("notes/kept.md"), r.abs("inside.md")); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(r.abs("notes"), r.abs("linked")); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(r.abs("d.md"), 0o755); err != nil {
			t.Fatal(err)
		}
		r.writeBytes("zero.md", []byte("text\x00binary\n"))
		r.write("fake.pdf", "no pdf\n")
		big := r.abs("big.md")
		rvWriteBytes(t, big, nil)
		if err := os.Truncate(big, MaxFile+1); err != nil {
			t.Fatal(err)
		}
		cases := []struct {
			path   string
			status int
			words  string
		}{
			{"", http.StatusBadRequest, "no path"},
			{"/etc/passwd.md", http.StatusBadRequest, "no path"},
			{"../x.md", http.StatusBadRequest, "no plain path"},
			{"notes/../a.md", http.StatusBadRequest, "no plain path"},
			{".git/x.md", http.StatusBadRequest, ".git"},
			{".obsidian/x.md", http.StatusNotFound, "hidden"},
			{"notes/.draft.md", http.StatusNotFound, "hidden"},
			{"x.png", http.StatusBadRequest, "no PNG picture: its first bytes say otherwise"},
			{"leak.md", http.StatusNotFound, "through a link"},
			{"inside.md", http.StatusNotFound, "through a link"},
			{"linked/kept.md", http.StatusNotFound, "through a link"},
			{"missing.md", http.StatusNotFound, "no file at"},
			{"d.md", http.StatusBadRequest, "no plain file"},
			{"zero.md", http.StatusBadRequest, "binary"},
			{"fake.pdf", http.StatusBadRequest, "no PDF"},
			{"big.md", http.StatusBadRequest, "larger than"},
		}
		for _, c := range cases {
			_, err := r.doc(c.path)
			addWantWords(t, "Doc("+c.path+")", err, c.status, c.words)
		}
	})
}

func TestAssetOfADocNotInReview(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		e := r.f.e
		png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
		r.write("specs/depth/goal.md", "![loss](figures/loss.png)\n")
		r.writeBytes("specs/depth/figures/loss.png", png)
		r.write("specs/depth/main.tex", "\\includegraphics{figures/loss.png}\n")
		r.write(".obsidian/a.md", "![x](../specs/depth/figures/loss.png)\n")
		if err := os.Symlink(r.abs("specs"), r.abs("linked")); err != nil {
			t.Fatal(err)
		}
		content, ctype, err := r.asset("specs/depth/goal.md", "figures/loss.png")
		if err != nil || string(content) != string(png) || ctype != "image/png" {
			t.Errorf("the picture of a doc not in review answered %q as %q, %v", content, ctype, err)
		}
		for _, c := range []struct{ item, link string }{
			{"specs/depth/main.tex", "figures/loss.png"},
			{".obsidian/a.md", "../specs/depth/figures/loss.png"},
			{"linked/depth/goal.md", "figures/loss.png"},
			{"specs/depth/none.md", "figures/loss.png"},
			{"specs/depth/goal.md", "figures/none.png"},
			{"../goal.md", "figures/loss.png"},
			{"openspec/specs/depth/goal.md", "figures/loss.png"}, // a doc's path is from the openspec folder
		} {
			_, _, err := r.asset(c.item, c.link)
			dlvWantStatus(t, "Asset("+c.item+", "+c.link+")", err, http.StatusNotFound)
		}
		_, _, err = r.asset("specs/depth/main.tex", "figures/loss.png")
		addWantWords(t, "the picture of a tex not in review", err, http.StatusNotFound, "neither a markdown item in review nor a markdown doc")

		// A link that starts with / is from the openspec folder's top.
		if content, _, err := r.asset("specs/depth/goal.md", "/specs/depth/figures/loss.png"); err != nil || string(content) != string(png) {
			t.Errorf("a link from the openspec folder's top answered %q, %v", content, err)
		}
		// The link is resolved from the doc's folder and may leave the openspec folder, while it
		// stays inside the doc's checkout.
		rvWriteBytes(t, filepath.Join(r.dir, "assets", "logo.png"), png)
		if content, _, err := r.asset("specs/depth/goal.md", "../../../assets/logo.png"); err != nil || string(content) != string(png) {
			t.Errorf("a picture of the doc's checkout outside its openspec folder answered %q, %v", content, err)
		}
		// It never leaves the checkout: not by its path, and not through a link.
		rvWriteBytes(t, filepath.Join(filepath.Dir(r.dir), "beside.png"), png)
		outside := filepath.Join(t.TempDir(), "outside.png")
		rvWriteBytes(t, outside, png)
		if err := os.Symlink(outside, r.abs("specs/depth/figures/leak.png")); err != nil {
			t.Fatal(err)
		}
		// A picture that only the other checkout holds is no picture of this doc.
		rvWriteBytes(t, filepath.Join(r.otherDocs, "specs", "depth", "figures", "there.png"), png)
		for _, link := range []string{"../../../../beside.png", "/../../beside.png", "figures/leak.png", "figures/there.png", "/specs/depth/figures/there.png"} {
			content, _, err := r.asset("specs/depth/goal.md", link)
			if content != nil {
				t.Errorf("Asset(%s) served a picture from outside the doc's checkout", link)
			}
			dlvWantStatus(t, "Asset("+link+")", err, http.StatusNotFound)
		}
		if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 1 {
			t.Errorf("the store holds %d rows after the pictures, want the one in review", n)
		}
		if r.wt == "" {
			return
		}
		// Once the doc is in review, the item names it too, with no worktree beside it.
		r.f.mark("openspec/specs/depth/goal.md")
		content, ctype, err = e.Asset("demo", "", r.f.doc("specs/depth/goal.md"), "figures/loss.png")
		if err != nil || string(content) != string(png) || ctype != "image/png" {
			t.Errorf("the picture of the item in review answered %q as %q, %v", content, ctype, err)
		}
		if content, _, err := r.asset("specs/depth/goal.md", "figures/loss.png"); err != nil || string(content) != string(png) {
			t.Errorf("the picture of the doc by its path, once in review, answered %q, %v", content, err)
		}
	})
}

// A hard link is a second name of a file, which may lie outside the openspec folder: tree lists
// none and doc serves none, as with a symbolic link. A file with one name is served as before.
func TestTreeAndDocLeaveOutAHardLink(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		outside := filepath.Join(t.TempDir(), "secret.md")
		rvWrite(t, outside, "SECRET\n")
		if err := os.Link(outside, r.abs("hard.md")); err != nil {
			t.Skipf("no hard link across these folders: %v", err)
		}
		r.write("notes/kept.md", "x\n")
		if err := os.Link(r.abs("notes/kept.md"), r.abs("notes/twin.md")); err != nil {
			t.Fatal(err)
		}
		_, got := r.paths()
		if want := []string{"a.md", "project.md"}; !reflect.DeepEqual(got, want) {
			t.Errorf("the tree lists %q, want %q: no file with a second name", got, want)
		}
		for _, rel := range []string{"hard.md", "notes/kept.md", "notes/twin.md"} {
			f, err := r.doc(rel)
			if f != nil && strings.Contains(string(f.Content), "SECRET") {
				t.Errorf("doc served the file outside the openspec folder through %s", rel)
			}
			addWantWords(t, "Doc("+rel+")", err, http.StatusNotFound, "other names", "hard link")
		}
		if f, err := r.doc("a.md"); err != nil || f == nil {
			t.Errorf("a file with one name is refused: %v", err)
		}
	})
}

// A picture in a hidden folder is not served, from any doc, as the tree reads nothing hidden.
func TestAssetOfAHiddenFolderIsNotServed(t *testing.T) {
	treeEach(t, func(t *testing.T, r *treeRoot) {
		e := r.f.e
		png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
		r.write("specs/depth/goal.md", "![x](../../.trash/p.png)\n")
		r.writeBytes(".trash/p.png", png)
		r.writeBytes("specs/depth/.obsidian/q.png", png)
		r.writeBytes("specs/depth/figures/ok.png", png)
		// Hidden outside the openspec folder too, at the checkout's top.
		rvWriteBytes(t, filepath.Join(r.dir, ".cache", "c.png"), png)
		for _, link := range []string{"/.trash/p.png", "../../.trash/p.png", ".obsidian/q.png", "/specs/depth/.obsidian/q.png", "%2Etrash/p.png",
			"../../%2Etrash/p.png", "../../../.cache/c.png"} {
			content, _, err := r.asset("specs/depth/goal.md", link)
			if content != nil {
				t.Errorf("Asset(%s) served a picture of a hidden folder", link)
			}
			dlvWantStatus(t, "Asset("+link+")", err, http.StatusNotFound)
		}
		// a.md of the worktree is in review: the same holds for a markdown item in review.
		rvWriteBytes(t, filepath.Join(r.f.docs, ".trash", "a.png"), png)
		rvWriteBytes(t, filepath.Join(r.f.docs, "figures", "ok.png"), png)
		_, _, err := e.Asset("demo", "", r.f.doc("a.md"), ".trash/a.png")
		dlvWantStatus(t, "Asset(w1:openspec/a.md, .trash/a.png)", err, http.StatusNotFound)
		if _, _, err := e.Asset("demo", "", r.f.doc("a.md"), "figures/ok.png"); err != nil {
			t.Errorf("a picture in a plain folder, linked from an item in review, is refused: %v", err)
		}
		if _, _, err := r.asset("specs/depth/goal.md", "figures/ok.png"); err != nil {
			t.Errorf("a picture in a plain folder is refused: %v", err)
		}
	})
}
