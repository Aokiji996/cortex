package core

// A comment on a passage of a paper's source (sources.go): kept with the paper, on its PDF, at the
// file and the lines master gave; sent, read, woken and dealt with like a comment on the PDF.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// sourcesFx commits a paper (its main file, a section, a bibliography and its PDF) in the main
// checkout and makes the worktree w2 off it, so that none of its sources is in review there.
func sourcesFx(t *testing.T, cfg Config) *fx {
	t.Helper()
	f := fxOn(t, fxOpen(t, cfg), "demo", "w1")
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "paper", "main.tex"), "\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\bibliography{refs}\n\\end{document}\n")
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "paper", "sections", "02-method.tex"), "\\section{Method}\nWe train a large model\non a small dataset.\nIt converges quickly.\n")
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "paper", "refs.bib"), "@article{a,\n  title={A},\n}\n")
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "other", "x.tex"), "Elsewhere.\n")
	rvWriteBytes(t, filepath.Join(f.p.Repo, "openspec", "paper", "main.pdf"), rvPDF(false))
	fxCommit(t, f.p.Repo)
	g := f.other("w2")
	g.look()
	return g
}

// passage is a comment's anchor on a passage of a source.
func passage(file string, lines [2]int, quote string) json.RawMessage {
	a := map[string]any{"lines": lines, "quote": quote}
	if file != "" {
		a["file"] = file
	}
	raw, _ := json.Marshal(a)
	return raw
}

const method = "openspec/paper/sections/02-method.tex"

func TestACommentOnAPaperSourceIsKeptWithThePaper(t *testing.T) {
	var mu sync.Mutex
	woken := 0
	f := sourcesFx(t, Config{Wake: func(context.Context, Wake) error { mu.Lock(); woken++; mu.Unlock(); return nil }})
	if _, err := f.e.Take("cc", TakeIn{Dir: f.dir, Terminal: "term-2", Agent: f.agent}); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{"openspec/paper/main.tex", method, "openspec/paper/refs.bib"} {
		if f.get(f.item(rel)) != nil {
			t.Fatalf("%s stands as in the main checkout: not in review", rel)
		}
	}
	pdf := f.get(f.item(paperPDF))
	if pdf == nil || pdf.State != "standing" {
		t.Fatalf("the paper's PDF stands open: %+v", pdf)
	}
	// settled first: a note of the worktree approved and sent
	f.write("openspec/notes.md", "# Notes\n")
	f.look()
	f.approve("openspec/notes.md")
	f.sendHeld()
	f.read()
	if s := f.state(); !s.Settled {
		t.Fatalf("settled before the comments: %+v", s)
	}

	// A round on the section, which is not in review, with the section's hash: kept on the PDF.
	res := f.send(SendIn{Rounds: []RoundIn{
		{Item: f.item(method), Hash: f.hash(method), Comments: []CommentIn{{Anchor: passage("", [2]int{2, 3}, "large model on a small"), Text: "Which dataset?"}}},
		{Item: f.item("openspec/paper/refs.bib"), Hash: f.hash("openspec/paper/refs.bib"), Comments: []CommentIn{{Kind: "explain", Anchor: passage("", [2]int{2, 2}, "title")}}},
		{Item: pdf.Item, Hash: pdf.Hash, Comments: []CommentIn{
			{Anchor: region(1, [4]float64{0.1, 0.1, 0.3, 0.05}, "Elsewhere entirely"), Text: "On the PDF."},
			{Anchor: passage("openspec/paper/main.tex", [2]int{3, 3}, "input"), Text: "Named on the PDF itself."},
		}},
	}})
	if res.Comments != 4 || len(res.Items) != 1 || res.Items[0].Item != pdf.Item {
		t.Fatalf("the Send carried four comments, all on the paper's PDF: %+v", res)
	}
	if f.get(f.item(method)) != nil {
		t.Fatal("a comment on a source makes no item of it")
	}
	pdf = f.get(pdf.Item)
	if pdf.State != "standing" || len(pdf.Comments) != 4 {
		t.Fatalf("the PDF stands, holding the four comments: %+v", pdf)
	}
	byText := map[string]Comment{}
	for _, c := range pdf.Comments {
		byText[c.Text] = c
	}
	c := byText["Which dataset?"]
	var a map[string]any
	if err := json.Unmarshal(c.Anchor, &a); err != nil || a["file"] != method || fmt.Sprint(a["lines"]) != "[2 3]" || a["quote"] != "large model on a small" {
		t.Fatalf("the anchor names the file and keeps the passage as given: %s", c.Anchor)
	}
	if s := c.Source; s == nil || s.File != method || fmt.Sprint(s.Lines) != "[2 3]" || s.By != "master" {
		t.Fatalf("its source is the passage master gave: %+v", s)
	}
	if c.Where != "in "+method+", lines 2–3" {
		t.Fatalf("where names the file and the lines: %q", c.Where)
	}
	if e := byText["Explain this passage"]; e.Kind != "explain" || e.Source == nil || e.Source.File != "openspec/paper/refs.bib" || e.Where != "in openspec/paper/refs.bib, line 2" {
		t.Fatalf("an explain on the bibliography: %+v", e)
	}
	if d := byText["Named on the PDF itself."]; d.Source == nil || d.Source.By != "master" || d.Source.File != "openspec/paper/main.tex" {
		t.Fatalf("an anchor that names the file on the PDF's own round: %+v", d)
	}
	if r := byText["On the PDF."]; r.Source == nil || r.Source.By == "master" || !strings.HasPrefix(r.Where, "on page 1") {
		t.Fatalf("a region is found as before: %+v", r)
	}
	// settled is held back while they stand; the holder is woken and reads them with their anchors
	if s := f.state(); s.Settled || s.Unread != 4 {
		t.Fatalf("four unread comments hold the worktree back: %+v", s)
	}
	dlvEventually(t, "the holder is woken", slow(2e9), func() bool { mu.Lock(); defer mu.Unlock(); return woken > 0 })
	items, err := f.e.Items(f.p.ID, "", f.wt)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, it := range items {
		for _, cm := range it.Comments {
			if cm.Text == "Which dataset?" && cm.Source != nil && cm.Source.By == "master" && cm.Where != "" {
				found = true
			}
		}
	}
	if !found {
		t.Fatalf("items answers the comment with its source and where: %+v", items)
	}
	r := f.read()
	if len(r.Comments) != 1 || r.Comments[0].Item != pdf.Item || len(r.Comments[0].Comments) != 4 {
		t.Fatalf("read brings the four on the paper's PDF: %+v", r.Comments)
	}
	for _, cm := range r.Comments[0].Comments {
		if cm.Text == "Which dataset?" && (cm.Source == nil || cm.Source.File != method || !strings.Contains(string(cm.Anchor), `"file"`)) {
			t.Fatalf("read answers the anchor and the source: %+v", cm)
		}
	}
	if s := f.state(); s.Settled || s.Unread != 0 {
		t.Fatalf("read, but not dealt with: %+v", s)
	}
	// dealt with: need false on the PDF drops them all, and the worktree is settled again
	if res, err := f.e.Review(f.agent, paperPDF, "", false, ""); err != nil || res.State != "standing" {
		t.Fatalf("need: false: %+v %v", res, err)
	}
	if pdf = f.get(pdf.Item); len(pdf.Comments) != 0 {
		t.Fatalf("their comments drop: %+v", pdf.Comments)
	}
	if s := f.state(); !s.Settled {
		t.Fatalf("settled again: %+v", s)
	}
}

func TestACommentOnASourceIsRefusedWhereItNamesNoSource(t *testing.T) {
	f := sourcesFx(t, Config{})
	f.write("openspec/paper/main.aux", "\\relax\n")
	f.write("openspec/paper/.hidden.tex", "hidden\n")
	if err := os.Symlink("sections/02-method.tex", filepath.Join(f.dir, "openspec", "paper", "link.tex")); err != nil {
		t.Skip("no symbolic links here:", err)
	}
	f.look()
	pdf := f.get(f.item(paperPDF))
	on := func(anchor json.RawMessage) error {
		_, err := f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: pdf.Item, Hash: pdf.Hash, Comments: []CommentIn{{Anchor: anchor, Text: "x"}}}}})
		return err
	}
	for _, c := range []struct {
		file  string
		words string
	}{
		{"openspec/other/x.tex", "outside openspec/paper/"},
		{"openspec/paper/../other/x.tex", "no plain path"},
		{"../w1/openspec/paper/main.tex", "no plain path"},
		{"/etc/passwd", "no path from the worktree's top"},
		{"openspec/paper/link.tex", "through a link"},
		{"openspec/paper/main.aux", "build file of main.tex"},
		{"openspec/paper/main.pdf", "no .tex or .bib"},
		{"openspec/paper/missing.tex", "not there"},
		{"openspec/paper/.hidden.tex", "hidden by a dot"},
	} {
		addWantWords(t, "file "+c.file, on(passage(c.file, [2]int{1, 1}, "x")), 400, c.file, c.words)
	}
	addWantWords(t, "lines past the end", on(passage(method, [2]int{3, 9}, "x")), 400, "holds 4 lines")
	addWantWords(t, "lines backwards", on(passage(method, [2]int{3, 2}, "x")), 400, "first line before its last")
	addWantWords(t, "a file and a page", on(json.RawMessage(`{"file":"`+method+`","page":1,"rect":[0,0,0,0]}`)), 400, "not both")
	addWantWords(t, "a file with no lines", on(json.RawMessage(`{"file":"`+method+`","quote":"x"}`)), 400, "gives its lines")
	if len(f.get(pdf.Item).Comments) != 0 {
		t.Fatal("nothing refused is kept")
	}

	// A round on the source: its hash is the source's; a region or no anchor is no passage of it.
	round := func(hash string, cm CommentIn) error {
		_, err := f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: f.item(method), Hash: hash, Comments: []CommentIn{cm}}}})
		return err
	}
	err := round(pdf.Hash, CommentIn{Anchor: passage("", [2]int{2, 2}, "large"), Text: "x"})
	dlvWantStatus(t, "a round on the source with another hash", err, 409)
	if !strings.Contains(err.Error(), f.item(method)) {
		t.Errorf("the refusal names the source: %v", err)
	}
	addWantWords(t, "a region on the source's round", round(f.hash(method), CommentIn{Anchor: region(1, [4]float64{0, 0, 0, 0}, ""), Text: "x"}), 400, "not both")
	addWantWords(t, "a comment on the whole source", round(f.hash(method), CommentIn{Text: "x"}), 400, "on a passage of it")
	addWantWords(t, "another file named on the source's round", round(f.hash(method), CommentIn{Anchor: passage("openspec/paper/main.tex", [2]int{1, 1}, "x"), Text: "x"}), 400, "another file")
	// A file named on any other item than a paper's PDF is refused.
	f.write("openspec/notes.md", "# Notes\nOne.\n")
	f.look()
	_, err = f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: f.item("openspec/notes.md"), Hash: f.hash("openspec/notes.md"), Comments: []CommentIn{{Anchor: passage(method, [2]int{1, 1}, "x"), Text: "x"}}}}})
	addWantWords(t, "a file on a markdown item", err, 400, "only a comment on a paper's PDF")
	// A file that is no source of a paper is not in review, as before.
	_, err = f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: f.item("openspec/other/x.tex"), Hash: f.hash("openspec/other/x.tex"), Comments: []CommentIn{{Anchor: passage("", [2]int{1, 1}, "Elsewhere"), Text: "x"}}}}})
	addWantWords(t, "a .tex of no paper", err, 404, "is not in review")
	if len(f.get(pdf.Item).Comments) != 0 {
		t.Fatal("nothing refused is kept")
	}
}

func TestACommentOnASourceInReviewIsItsOwn(t *testing.T) {
	f := sourcesFx(t, Config{})
	f.write(method, "\\section{Method}\nWe train a larger model\non a small dataset.\nIt converges quickly.\n")
	f.look()
	sec := f.get(f.item(method))
	if sec == nil || sec.Kind != "latex" || sec.State != "needs_review" {
		t.Fatalf("the changed section is in review: %+v", sec)
	}
	pdf := f.get(f.item(paperPDF))
	f.send(SendIn{Rounds: []RoundIn{{Item: sec.Item, Hash: sec.Hash, Comments: []CommentIn{{Anchor: passage("", [2]int{2, 2}, "larger"), Text: "Why larger?"}}}}})
	if sec = f.get(sec.Item); sec.State != "commented" || len(sec.Comments) != 1 || sec.Comments[0].Source != nil {
		t.Fatalf("a round on a source in review is its own, as before: %+v", sec)
	}
	if len(f.get(pdf.Item).Comments) != 0 {
		t.Fatal("and nothing of it goes to the PDF")
	}
	// The PDF's own round may still name it: the place is the paper's, whatever the file's review.
	f.send(SendIn{Rounds: []RoundIn{{Item: pdf.Item, Hash: pdf.Hash, Comments: []CommentIn{{Anchor: passage(method, [2]int{2, 2}, "larger"), Text: "On the paper."}}}}})
	if cs := f.get(pdf.Item).Comments; len(cs) != 1 || cs[0].Source == nil || cs[0].Source.By != "master" {
		t.Fatalf("a passage named on the PDF is taken for a file in review too: %+v", cs)
	}
}
