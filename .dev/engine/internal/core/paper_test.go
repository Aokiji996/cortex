package core

// The PDF of a LaTeX document stands open for master's comments at any time (paper.go), and a
// comment on a region of it is found in the document's sources: by SyncTeX with the machine's own
// latexmk and synctex where it has them, by the words under it otherwise.

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const paperPDF = "openspec/paper/main.pdf"

// paperFx writes a small paper with a PDF beside its main file into the worktree, and looks.
func paperFx(t *testing.T, cfg Config) *fx {
	t.Helper()
	f := fxOn(t, fxOpen(t, cfg), "demo", "w1")
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n\\begin{document}\nWords.\n\\end{document}\n")
	rvWriteBytes(t, filepath.Join(f.dir, filepath.FromSlash(paperPDF)), rvPDF(false))
	f.look()
	return f
}

// region is a comment's anchor on a region of a page.
func region(page int, rect [4]float64, quote string) json.RawMessage {
	raw, _ := json.Marshal(map[string]any{"page": page, "rect": rect, "quote": quote})
	return raw
}

func TestThePDFOfADocumentStandsOpenAndWaitsForNoOne(t *testing.T) {
	var mu sync.Mutex
	var woken []Wake
	f := paperFx(t, Config{Wake: func(_ context.Context, w Wake) error {
		mu.Lock()
		defer mu.Unlock()
		woken = append(woken, w)
		return nil
	}})
	if _, err := f.e.Take("cc", TakeIn{Dir: f.dir, Terminal: "term-1", Agent: f.agent}); err != nil {
		t.Fatal(err)
	}
	it := f.get(f.item(paperPDF))
	if it == nil || it.State != "standing" || it.Kind != "pdf" || it.By != "" {
		t.Fatalf("the PDF beside main.tex is a standing item: %+v", it)
	}
	if it.Paper == nil || it.Paper.Document != "openspec/paper/main.tex" || it.Paper.Pages != 1 || it.Paper.Modified == "" {
		t.Fatalf("the standing item says its paper: %+v", it.Paper)
	}
	if f.inInbox(it.Item) {
		t.Fatal("a standing item is not in the inbox")
	}
	// main.tex waits; master approves it and sends: the worktree is settled, the standing PDF
	// counting for nothing.
	if s := f.state(); s.Waits != 1 {
		t.Fatalf("only main.tex waits: %+v", s)
	}
	f.approve("openspec/paper/main.tex")
	f.sendHeld()
	f.read()
	if s := f.state(); !s.Settled || s.Waits != 0 || s.Commented != 0 {
		t.Fatalf("a standing PDF holds back nothing: %+v", s)
	}
	// Master's comment on a region: sent, kept until read, read with the holder's read, and the
	// holder woken.
	mu.Lock()
	woken = nil
	mu.Unlock()
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{{Anchor: region(1, [4]float64{0.1, 0.1, 0.3, 0.05}, "Elsewhere entirely"), Text: "Say more here."}}}}})
	it = f.get(it.Item)
	if it.State != "standing" || len(it.Comments) != 1 {
		t.Fatalf("a comment leaves the PDF standing and stays on it: %+v", it)
	}
	if c := it.Comments[0]; c.Where == "" || c.Source == nil || c.Source.Unresolved == "" {
		t.Fatalf("with no SyncTeX and no word of the sources under it, the comment says why it has no place: %+v", c)
	}
	if s := f.state(); s.Settled || s.Unread != 1 || s.Waits != 0 || s.Commented != 0 {
		t.Fatalf("the comment is unread, waits for no one, and holds the worktree back from settled: %+v", s)
	}
	if f.inInbox(it.Item) {
		t.Fatal("a standing item with comments is not in the inbox")
	}
	mu.Lock()
	n := len(woken)
	mu.Unlock()
	dlvEventually(t, "the holder is woken", 2*time.Second, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(woken) > n || n > 0
	})
	r := f.read()
	if len(r.Comments) != 1 || r.Comments[0].State != "standing" || r.Comments[0].Comments[0].Text != "Say more here." {
		t.Fatalf("read brings the comment on the standing PDF: %+v", r.Comments)
	}
	if !strings.Contains(r.Next, "standing") {
		t.Fatalf("read says how a comment on the paper's PDF is dealt with: %q", r.Next)
	}
	// No approval of a standing item.
	_, err := f.e.ApproveOne(f.p.ID, ApproveIn{Item: it.Item, Hash: it.Hash})
	addWantWords(t, "approve a standing PDF", err, 400, "waits for no decision")
	// Dealt with: taken out, its comments drop, and it stands open again.
	res, err := f.e.Review(f.agent, paperPDF, "", false, "")
	if err != nil || res.State != "standing" {
		t.Fatalf("need: false on the standing PDF: %+v %v", res, err)
	}
	if it = f.get(it.Item); it == nil || it.State != "standing" || len(it.Comments) != 0 {
		t.Fatalf("taken out, the PDF stands open with no comments: %+v", it)
	}
	if s := f.state(); !s.Settled {
		t.Fatalf("its comments dealt with, the worktree is settled again: %+v", s)
	}
	// The last gate: put in review, it waits and takes master's approval.
	f.mark(paperPDF)
	if it = f.get(it.Item); it.State != "needs_review" || !f.inInbox(it.Item) {
		t.Fatalf("put in review, the PDF waits: %+v", it)
	}
	f.approve(paperPDF)
	if it = f.get(it.Item); it.State != "approved" {
		t.Fatalf("approved: %+v", it)
	}
	// Taken out after that, it stands open again.
	if res, err := f.e.Review(f.agent, paperPDF, "", false, ""); err != nil || res.State != "standing" {
		t.Fatalf("need: false on the approved PDF of a document: %+v %v", res, err)
	}
	if s := f.state(); s.Held != 0 {
		t.Fatalf("the approval it held for the Send went with it: %+v", s)
	}
}

func TestAStandingPDFGoesWithItsDocument(t *testing.T) {
	f := paperFx(t, Config{})
	fxGrace(f.e, time.Millisecond)
	if f.get(f.item(paperPDF)) == nil {
		t.Fatal("no standing item")
	}
	// No longer a document: after the grace, the standing row goes.
	f.write("openspec/paper/main.tex", "% \\documentclass{article}\nNo document.\n")
	f.look()
	time.Sleep(5 * time.Millisecond)
	f.look()
	if it := f.get(f.item(paperPDF)); it != nil && it.State == "standing" {
		t.Fatalf("the PDF of no document stands no more: %+v", it)
	}
}

func TestTheMainCheckoutTakesNoComment(t *testing.T) {
	f := newFx(t)
	rvWrite(t, filepath.Join(f.p.Repo, "openspec", "paper", "main.tex"), "\\documentclass{article}\n\\begin{document}\nX\n\\end{document}\n")
	rvWriteBytes(t, filepath.Join(f.p.Repo, "openspec", "paper", "main.pdf"), rvPDF(false))
	fxCommit(t, f.p.Repo)
	f.look()
	for _, it := range mustItems(t, f) {
		if strings.HasSuffix(it.Item, "main.pdf") {
			t.Fatalf("a PDF of the main checkout is no item: %+v", it)
		}
	}
	// A round naming a file of no worktree is refused.
	_, err := f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: ":openspec/paper/main.pdf", Hash: "x", Comments: []CommentIn{{Text: "no"}}}}})
	rvAnyRefusal(t, "a comment on the main checkout's PDF", err)
}

func mustItems(t *testing.T, f *fx) []Item {
	t.Helper()
	items, err := f.e.Items(f.p.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	return items
}

func TestAWorktreeNobodyHoldsKeepsCommentsOnItsPaper(t *testing.T) {
	f := newFx(t)
	dir := fxWorktree(t, f.p, "w2")
	dlvWrite(t, dir, "openspec/paper/main.tex", "\\documentclass{article}\n\\begin{document}\nY\n\\end{document}\n")
	rvWriteBytes(t, filepath.Join(dir, filepath.FromSlash(paperPDF)), rvPDF(false))
	f.look()
	item := "w2:" + paperPDF
	it := f.get(item)
	if it == nil || it.State != "standing" {
		t.Fatalf("the PDF of a worktree nobody holds stands open too: %+v", it)
	}
	f.send(SendIn{Rounds: []RoundIn{{Item: item, Hash: it.Hash, Comments: []CommentIn{{Text: "On the whole paper."}}}}})
	r, err := f.e.Take("cx", TakeIn{Dir: dir})
	if err != nil || r.Unread != 1 {
		t.Fatalf("the one that takes the worktree finds the comment unread: %+v %v", r, err)
	}
	read, err := f.e.Read(context.Background(), r.Agent)
	if err != nil || len(read.Comments) != 1 || read.Comments[0].Item != item {
		t.Fatalf("and reads it: %+v %v", read, err)
	}
}

func TestACommentOnThePDFIsFoundByItsWords(t *testing.T) {
	f := paperFx(t, Config{})
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n\\begin{document}\n\\input{sections/method}\n\\end{document}\n")
	f.write("openspec/paper/sections/method.tex", "\\section{Method}\nWe train a \\emph{large} model\non a small dataset. It con-\nverges quickly.\n")
	f.look()
	it := f.get(f.item(paperPDF))
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{
		{Anchor: region(1, [4]float64{0.1, 0.2, 0.5, 0.04}, "a large model on a small dataset. It con- verges"), Text: "Which dataset?"},
		{Anchor: region(1, [4]float64{0.5, 0.5, 0, 0}, ""), Text: "A point with no words."},
	}}}})
	cs := f.get(it.Item).Comments
	if s := cs[0].Source; s == nil || s.File != "openspec/paper/sections/method.tex" || s.By != "words" || fmt.Sprint(s.Lines) != "[2 3]" {
		t.Fatalf("the words under the region name the section and its lines: %+v", s)
	}
	if s := cs[1].Source; s == nil || s.File != "" || !strings.Contains(s.Unresolved, "no words") {
		t.Fatalf("a point with no words says why it has no place: %+v", s)
	}
	raw, _ := json.Marshal(cs[0])
	if strings.Contains(string(raw), `"pdf"`) {
		t.Fatalf("no answer carries what the store keeps of the PDF: %s", raw)
	}
}

func TestPDFFactsReadPackedPages(t *testing.T) {
	f := pdfFactsOf("x", rvPDF(false))
	if f.pages != 1 || f.w != 200 || f.h != 200 {
		t.Fatalf("a plain PDF: %+v", f)
	}
}

// realPaper builds a two-section paper with the machine's own latexmk and synctex, and answers
// the fixture once it is built. It skips where the machine has neither.
func realPaper(t *testing.T, synctex bool) *fx {
	t.Helper()
	prog, err := exec.LookPath("latexmk")
	if err != nil {
		t.Skip("no latexmk on this machine")
	}
	if _, err := exec.LookPath("pdflatex"); err != nil {
		t.Skip("no pdflatex on this machine")
	}
	cfg := Config{Latexmk: prog, BuildSettle: time.Millisecond}
	if synctex {
		st, err := exec.LookPath("synctex")
		if err != nil {
			t.Skip("no synctex on this machine")
		}
		cfg.Synctex = st
	}
	f := fxOn(t, fxOpen(t, cfg), "demo", "w1")
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nThe first paragraph of the paper says hello.\n\n\\input{sections/method}\n\\end{document}\n")
	f.write("openspec/paper/sections/method.tex", "\\section{Method}\nWe train a large model on a small dataset.\n\nA second paragraph stands here and converges quickly.\n")
	untilBuilt(t, f, "w1")
	f.look()
	return f
}

// untilBuilt looks until the paper of a worktree is built.
func untilBuilt(t *testing.T, f *fx, wt string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Minute)
	for {
		f.e.buildLook()
		bs, _ := f.e.Builds(f.p.ID, wt, "")
		if len(bs) == 1 && bs[0].State == "built" {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("the paper of %s was not built: %+v", wt, bs)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// lineRect asks synctex where a line of a source is typeset, and answers its box on page 1 as
// fractions of the page.
func lineRect(t *testing.T, f *fx, wt, dir, rel string, line int) [4]float64 {
	t.Helper()
	out := f.e.buildFolder(buildKey{f.p.ID, wt, "openspec/paper/main.tex"})
	raw, err := exec.Command("synctex", "view", "-i", fmt.Sprintf("%d:0:%s", line, filepath.Join(dir, filepath.FromSlash(rel))), "-o", filepath.Join(out, "main.pdf"), "-d", out).Output()
	if err != nil {
		t.Fatalf("synctex view: %v", err)
	}
	vals := map[string]float64{}
	for _, l := range strings.Split(string(raw), "\n") {
		for _, k := range []string{"h", "v", "W", "H"} {
			if v, ok := strings.CutPrefix(l, k+":"); ok {
				if _, had := vals[k]; !had {
					vals[k], _ = strconv.ParseFloat(v, 64)
				}
			}
		}
	}
	content, _ := os.ReadFile(filepath.Join(out, "main.pdf"))
	pf := pdfFactsOf("test-real", content)
	if pf.w == 0 || vals["W"] == 0 {
		t.Fatalf("no box for line %d of %s: %q (page %+v)", line, rel, raw, pf)
	}
	// v is the line's base line; H its height above it.
	return [4]float64{vals["h"] / pf.w, (vals["v"] - vals["H"]) / pf.h, vals["W"] / pf.w, vals["H"] / pf.h}
}

func TestACommentOnThePDFIsFoundBySyncTeX(t *testing.T) {
	f := realPaper(t, true)
	if f.e.SynctexState() != "ready" {
		t.Fatal("synctex is ready")
	}
	it := f.get(f.item(paperPDF))
	if it == nil || it.State != "standing" || it.Paper == nil || it.Paper.Pages != 1 {
		t.Fatalf("the built paper's PDF stands open: %+v", it)
	}
	rect := lineRect(t, f, "w1", f.dir, "openspec/paper/sections/method.tex", 4)
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{
		{Anchor: region(1, rect, ""), Text: "On the second paragraph."},
	}}}})
	c := f.get(it.Item).Comments[0]
	if c.Source == nil || c.Source.By != "synctex" || c.Source.File != "openspec/paper/sections/method.tex" || len(c.Source.Lines) != 2 || c.Source.Lines[0] > 4 || c.Source.Lines[1] < 4 {
		t.Fatalf("SyncTeX finds the section and the line: %+v", c.Source)
	}
	r := f.read()
	if s := r.Comments[0].Comments[0].Source; s == nil || s.File != "openspec/paper/sections/method.tex" {
		t.Fatalf("read carries the place: %+v", r.Comments)
	}
	// A comment in the PDF beside the latex item is found the same way.
	f.mark("openspec/paper/sections/method.tex")
	f.send(SendIn{Rounds: []RoundIn{{Item: f.item("openspec/paper/sections/method.tex"), Hash: f.hash("openspec/paper/sections/method.tex"), Comments: []CommentIn{
		{Anchor: region(1, rect, "A second paragraph"), Text: "Beside the source."},
	}}}})
	c = f.get(f.item("openspec/paper/sections/method.tex")).Comments[0]
	if c.Source == nil || c.Source.By != "synctex" || c.Source.File != "openspec/paper/sections/method.tex" || c.Source.Lines[0] != 4 {
		t.Fatalf("a region of the PDF beside a latex item is found by SyncTeX: %+v", c.Source)
	}
}

func TestANewWorktreeGetsSyncTeXDataByABuildApart(t *testing.T) {
	f := realPaper(t, true)
	// The paper merged; a new worktree holds its sources and its PDF as built: no build puts a
	// PDF there, and the SyncTeX data is made apart.
	f.merge()
	dir := fxWorktree(t, f.p, "w2")
	pdfPath := filepath.Join(dir, filepath.FromSlash(paperPDF))
	before, err := os.Stat(pdfPath)
	if err != nil {
		t.Fatal(err)
	}
	hash := dlvHash(t, dir, paperPDF)
	f.look()
	untilBuilt(t, f, "w2")
	key := buildKey{f.p.ID, "w2", "openspec/paper/main.tex"}
	deadline := time.Now().Add(3 * time.Minute)
	for {
		f.e.buildLook()
		f.e.mu.Lock()
		_, mapped, _ := f.e.mappedLocked(key, hash)
		f.e.mu.Unlock()
		if mapped == hash {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("no SyncTeX data was made for the new worktree's PDF (mapped %q)", mapped)
		}
		time.Sleep(50 * time.Millisecond)
	}
	if after, _ := os.Stat(pdfPath); !after.ModTime().Equal(before.ModTime()) || dlvHash(t, dir, paperPDF) != hash {
		t.Fatal("the build apart put a PDF over the one there")
	}
	rect := lineRect(t, f, "w2", dir, "openspec/paper/main.tex", 4)
	f.send(SendIn{Rounds: []RoundIn{{Item: "w2:" + paperPDF, Hash: hash, Comments: []CommentIn{{Anchor: region(1, rect, ""), Text: "Intro."}}}}})
	c := f.get("w2:" + paperPDF).Comments[0]
	if c.Source == nil || c.Source.By != "synctex" || c.Source.File != "openspec/paper/main.tex" || c.Source.Lines[0] > 4 || c.Source.Lines[1] < 4 {
		t.Fatalf("the new worktree's comment is found by SyncTeX: %+v", c.Source)
	}
}

func TestWithoutSyncTeXAPlaceIsFoundByWordsOrSaid(t *testing.T) {
	f := realPaper(t, false)
	if f.e.SynctexState() != "off" {
		t.Fatal("synctex is off")
	}
	it := f.get(f.item(paperPDF))
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{
		{Anchor: region(1, [4]float64{0.2, 0.3, 0.5, 0.03}, "We train a large model"), Text: "Words."},
		{Anchor: region(1, [4]float64{0.2, 0.9, 0.1, 0.03}, ""), Text: "Nothing under it."},
	}}}})
	cs := f.get(it.Item).Comments
	if s := cs[0].Source; s == nil || s.By != "words" || s.File != "openspec/paper/sections/method.tex" || s.Lines[0] != 2 {
		t.Fatalf("without SyncTeX the words find the place: %+v", s)
	}
	if s := cs[1].Source; s == nil || !strings.Contains(s.Unresolved, "SyncTeX is off") {
		t.Fatalf("a place not found says why: %+v", s)
	}
	if !strings.Contains(cs[1].Where, "page 1") {
		t.Fatalf("and carries its page and region: %q", cs[1].Where)
	}
}

func TestASyncTeXFoundNothingOnAFigure(t *testing.T) {
	f := realPaper(t, true)
	it := f.get(f.item(paperPDF))
	// The bottom of the page, and a box under the last line: nothing is typeset there. SyncTeX names
	// \end{document} for such a place, which is no line of the paper's own.
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{
		{Anchor: region(1, [4]float64{0.9, 0.97, 0, 0}, ""), Text: "Margin."},
		{Anchor: region(1, [4]float64{0.05, 0.9, 0.1, 0.05}, ""), Text: "Under the text."},
	}}}})
	for i, s := range []*Source{f.get(it.Item).Comments[0].Source, f.get(it.Item).Comments[1].Source} {
		if s == nil || s.File != "" || !strings.Contains(s.Unresolved, "no line of the sources is typeset at that place") {
			t.Fatalf("comment %d: a place where nothing is typeset says so: %+v", i+1, s)
		}
	}
}

func TestThePDFMasterCommentedOnIsNotTheBuild(t *testing.T) {
	f := realPaper(t, true)
	it := f.get(f.item(paperPDF))
	// The PDF is replaced by one the hub did not build: its SyncTeX data maps another.
	rvWriteBytes(t, filepath.Join(f.dir, filepath.FromSlash(paperPDF)), rvPDF(false))
	f.look()
	it = f.get(it.Item)
	f.send(SendIn{Rounds: []RoundIn{{Item: it.Item, Hash: it.Hash, Comments: []CommentIn{
		{Anchor: region(1, [4]float64{0.2, 0.3, 0.1, 0.03}, ""), Text: "On another PDF."},
	}}}})
	if s := f.get(it.Item).Comments[0].Source; s == nil || !strings.Contains(s.Unresolved, "not the build of its sources") {
		t.Fatalf("a PDF that is not the build says so: %+v", s)
	}
}

func TestAStoreOfBeforeGetsTheSourceColumn(t *testing.T) {
	path := filepath.Join(t.TempDir(), "hub.db")
	db, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`ALTER TABLE comments DROP COLUMN source`); err != nil {
		t.Fatalf("make a store of before: %v", err)
	}
	db.Exec(`INSERT INTO comments (project, item, text, at) VALUES ('p', 'w:a.md', 'kept', 'now')`)
	db.Close()
	if db, err = openStore(path); err != nil {
		t.Fatalf("a store of before is read: %v", err)
	}
	defer db.Close()
	var text, source string
	if err := db.QueryRow(`SELECT text, source FROM comments`).Scan(&text, &source); err != nil || text != "kept" || source != "" {
		t.Fatalf("its comments stand, with no source: %q %q %v", text, source, err)
	}
}
