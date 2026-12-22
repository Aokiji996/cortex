package core

// The builds of LaTeX documents, tested with a program that stands in for latexmk (it reads the
// command line the hub gives it, and fails where the main file holds the word BROKEN), and once
// with the real latexmk where the machine has it.

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/sys/systest"
)

func init() { buildEvery = time.Hour }

// fakeLatexmk is the stand-in: it writes <outdir>/<stem>.log and, unless the main file holds
// BROKEN, <outdir>/<stem>.pdf, whose bytes say what the sources held. It notes each call in
// $FAKE_CALLS as "<folder>|<rc file>|<main file>", and waits while a file "hold" lies in the
// document's folder.
const fakeLatexmk = `#!/bin/sh
out=""; main=""; rc=""
while [ $# -gt 0 ]; do
	case "$1" in
		-outdir=*) out="${1#-outdir=}" ;;
		-r) rc="$2"; shift ;;
		-e) shift ;;
		-*) ;;
		*) main="$1" ;;
	esac
	shift
done
stem="${main%.tex}"
echo "$PWD|$rc|$main" >> "$FAKE_CALLS"
while [ -e hold ]; do sleep 0.02; done
if grep -q BROKEN "$main"; then
	printf '%s\n' "This is pdfTeX" "./$main:3: Undefined control sequence." 'l.3 \broken' "" "more of the log" > "$out/$stem.log"
	echo "Latexmk: Errors, so I did not complete making targets"
	exit 12
fi
printf '%s\n' "LaTeX Warning: Citation 'knuth84' on page 1 undefined on input line 2." > "$out/$stem.log"
{ printf '%%PDF-1.4\n'; cat "$main"; find . -name '*.tex' ! -name "$main" | sort | xargs cat 2>/dev/null; } > "$out/$stem.pdf"
`

// bfx is a hub that builds with the stand-in, one project and one worktree of it.
type bfx struct {
	*fx
	calls string // the file the stand-in notes its calls in
	paper string // the paper's folder in the worktree
}

// newBfx opens a hub that builds with the stand-in and makes project demo with worktree w1.
func newBfx(t *testing.T, cfg Config) *bfx {
	t.Helper()
	bin := t.TempDir()
	prog := systest.Script(t, filepath.Join(bin, "latexmk"), fakeLatexmk)
	calls := filepath.Join(bin, "calls")
	t.Setenv("FAKE_CALLS", calls)
	cfg.Latexmk = prog
	if cfg.BuildSettle == 0 {
		cfg.BuildSettle = time.Millisecond
	}
	f := fxOn(t, fxOpen(t, cfg), "demo", "w1")
	return &bfx{fx: f, calls: calls, paper: filepath.Join(f.docs, "paper")}
}

const texMain = "\\documentclass{article}\n\\begin{document}\n\\input{sections/01-intro}\n\\end{document}\n"

// write writes the small paper: main.tex and one section.
func (b *bfx) write() {
	b.t.Helper()
	rvWrite(b.t, filepath.Join(b.paper, "main.tex"), texMain)
	rvWrite(b.t, filepath.Join(b.paper, "sections", "01-intro.tex"), "\\section{Intro}\nWords.\n")
}

// called answers the stand-in's calls so far.
func (b *bfx) called() []string {
	raw, err := os.ReadFile(b.calls)
	if err != nil {
		return nil
	}
	return strings.Split(strings.TrimSpace(string(raw)), "\n")
}

// build answers the build of a document of a worktree; nil when the hub knows none.
func (b *bfx) build(wt, doc string) *Build {
	b.t.Helper()
	r, err := b.e.Stand(StandIn{Project: b.p.ID})
	if err != nil {
		b.t.Fatalf("items: %v", err)
	}
	for i := range r.Builds {
		if r.Builds[i].Worktree == wt && r.Builds[i].Document == doc {
			return &r.Builds[i]
		}
	}
	return nil
}

// until looks again and again until the document's build is in the state asked for.
func (b *bfx) until(wt, doc, state string) *Build {
	b.t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for {
		b.e.buildLook()
		got := b.build(wt, doc)
		if got != nil && got.State == state {
			return got
		}
		if time.Now().After(deadline) {
			b.t.Fatalf("the build of %s in %q did not come to %s: %+v", doc, wt, state, got)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

const paperDoc = "openspec/paper/main.tex"

func TestBuildPutsThePDFBesideTheMainFile(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	got := b.until("w1", paperDoc, "built")
	if got.PDF != "openspec/paper/main.pdf" || got.Since == "" {
		t.Fatalf("the build is %+v", got)
	}
	if len(got.Undefined) != 1 || !strings.Contains(got.Undefined[0], "knuth84") {
		t.Fatalf("a built document says what its log names undefined: %+v", got.Undefined)
	}
	pdf, err := os.ReadFile(filepath.Join(b.paper, "main.pdf"))
	if err != nil || !bytes.HasPrefix(pdf, []byte("%PDF")) || !bytes.Contains(pdf, []byte("Words.")) {
		t.Fatalf("the PDF beside the main file: %v %q", err, pdf)
	}
	// The paper's folder gets the PDF and nothing else: no build file, no hidden file left.
	entries, _ := os.ReadDir(b.paper)
	var names []string
	for _, en := range entries {
		names = append(names, en.Name())
	}
	if strings.Join(names, " ") != "main.pdf main.tex sections" {
		t.Fatalf("the paper's folder holds %v", names)
	}
	if calls := b.called(); len(calls) != 1 || !strings.HasSuffix(calls[0], "/openspec/paper||main.tex") {
		t.Fatalf("latexmk was called in the document's folder, once: %v", calls)
	}
	// A look at a document that is built starts nothing.
	b.e.buildLook()
	b.e.buildLook()
	if calls := b.called(); len(calls) != 1 {
		t.Fatalf("a built document was built again: %v", calls)
	}
	// The PDF beside its .tex never waits for master by itself.
	fxLook(b.e)
	items, _ := b.e.Items(b.p.ID, "", "w1")
	for _, it := range items {
		if strings.HasSuffix(it.Item, "main.pdf") && it.State != "standing" {
			t.Fatalf("the built PDF waits for master: %+v", it)
		}
	}
}

func TestBuildFailedKeepsTheLastGoodPDF(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	b.until("w1", paperDoc, "built")
	good, _ := os.ReadFile(filepath.Join(b.paper, "main.pdf"))
	rvWrite(t, filepath.Join(b.paper, "main.tex"), texMain+"% BROKEN\n")
	got := b.until("w1", paperDoc, "failed")
	want := []string{"./main.tex:3: Undefined control sequence.", `l.3 \broken`}
	if strings.Join(got.Errors, "\n") != strings.Join(want, "\n") {
		t.Fatalf("the error lines are %q, want %q", got.Errors, want)
	}
	if now, _ := os.ReadFile(filepath.Join(b.paper, "main.pdf")); !bytes.Equal(now, good) {
		t.Fatal("a failed build changed the PDF")
	}
	// It is not built again until a source changes.
	n := len(b.called())
	b.e.buildLook()
	b.e.buildLook()
	if len(b.called()) != n || b.build("w1", paperDoc).State != "failed" {
		t.Fatalf("a failed document was built again with no change: %v", b.called())
	}
	rvWrite(t, filepath.Join(b.paper, "main.tex"), texMain)
	if got := b.until("w1", paperDoc, "built"); len(got.Errors) != 0 {
		t.Fatalf("a built document carries errors: %+v", got)
	}
}

func TestBuildAChangeDuringABuildBuildsOnceMore(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	rvWrite(t, filepath.Join(b.paper, "hold"), "")
	b.until("w1", paperDoc, "building")
	// One build at a time per document: looks during the build start no second one.
	b.e.buildLook()
	b.e.buildLook()
	if n := len(b.called()); n != 1 {
		t.Fatalf("%d builds of one document at a time", n)
	}
	rvWrite(t, filepath.Join(b.paper, "sections", "01-intro.tex"), "\\section{Intro}\nLater words.\n")
	os.Remove(filepath.Join(b.paper, "hold"))
	b.until("w1", paperDoc, "built")
	if n := len(b.called()); n != 2 {
		t.Fatalf("a change during a build makes one more build: %d builds", n)
	}
	if pdf, _ := os.ReadFile(filepath.Join(b.paper, "main.pdf")); !bytes.Contains(pdf, []byte("Later words.")) {
		t.Fatalf("the PDF is not of the sources as they are: %q", pdf)
	}
}

func TestBuildWaitsUntilTheSourcesSettled(t *testing.T) {
	b := newBfx(t, Config{BuildSettle: time.Hour})
	b.write()
	b.e.buildLook()
	b.e.buildLook()
	if got := b.build("w1", paperDoc); got == nil || got.State != "waiting" {
		t.Fatalf("a document whose sources just changed waits: %+v", got)
	}
	if calls := b.called(); len(calls) != 0 {
		t.Fatalf("it was built before its sources settled: %v", calls)
	}
}

func TestBuildSourcesAndPDFThatTheHubKnowsNeedNoBuild(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	b.until("w1", paperDoc, "built")
	pdf, _ := os.ReadFile(filepath.Join(b.paper, "main.pdf"))
	// Another worktree that holds the same sources and the PDF the hub put for them.
	w2 := b.other("w2")
	paper2 := filepath.Join(w2.docs, "paper")
	rvWrite(t, filepath.Join(paper2, "main.tex"), texMain)
	rvWrite(t, filepath.Join(paper2, "sections", "01-intro.tex"), "\\section{Intro}\nWords.\n")
	rvWriteBytes(t, filepath.Join(paper2, "main.pdf"), pdf)
	b.until("w2", paperDoc, "built")
	if n := len(b.called()); n != 1 {
		t.Fatalf("a checkout that holds sources and PDF the hub knows was built: %v", b.called())
	}
	// The pairs are kept in the store: a hub started again builds nothing.
	cfg := b.e.cfg
	b.e.Close()
	e2, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer e2.Close()
	e2.buildLook()
	e2.buildLook()
	r, err := e2.Stand(StandIn{Project: "demo"})
	if err != nil || len(r.Builds) != 2 || r.Builds[0].State != "built" || r.Builds[1].State != "built" {
		t.Fatalf("after a restart: %v %+v", err, r)
	}
	if n := len(b.called()); n != 1 {
		t.Fatalf("a hub started again built what was built: %v", b.called())
	}
	// A PDF that did not come from the hub is no build of the sources: the document is built
	// again, and the hub's PDF takes its place.
	rvWrite(t, filepath.Join(paper2, "main.pdf"), "%PDF-1.4\nby hand\n")
	deadline := time.Now().Add(15 * time.Second)
	for len(b.called()) < 2 {
		if time.Now().After(deadline) {
			t.Fatalf("a PDF put by hand counts as built: %v", b.called())
		}
		e2.buildLook()
		time.Sleep(10 * time.Millisecond)
	}
	if calls := b.called(); !strings.Contains(calls[1], "/w2/openspec/paper|") {
		t.Fatalf("the document built again is not the one whose PDF was put by hand: %v", calls)
	}
}

func TestBuildFollowsTheDocumentsOwnLatexmkrc(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	rvWrite(t, filepath.Join(b.paper, "latexmkrc"), "$pdf_mode = 5;\n")
	b.until("w1", paperDoc, "built")
	if calls := b.called(); len(calls) != 1 || !strings.HasSuffix(calls[0], "|latexmkrc|main.tex") {
		t.Fatalf("the document's latexmkrc was not given to latexmk: %v", calls)
	}
	// It is a source: a change of it builds the document again.
	rvWrite(t, filepath.Join(b.paper, "latexmkrc"), "$pdf_mode = 4;\n")
	b.e.buildLook()
	if got := b.build("w1", paperDoc); got.State == "built" {
		t.Fatalf("a changed latexmkrc leaves the document built: %+v", got)
	}
	b.until("w1", paperDoc, "built")
	if n := len(b.called()); n != 2 {
		t.Fatalf("%d builds, want 2", n)
	}
}

func TestBuildOnlyDocumentsUnderOpenspec(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	doc := "\\documentclass{article}\n\\begin{document}x\\end{document}\n"
	// No document: a .tex without \documentclass, one that names it in a comment only, a file
	// outside openspec/, evidence, a file under a name starting with a dot, a file git ignores.
	rvWrite(t, filepath.Join(b.docs, "notes", "part.tex"), "\\section{Part}\n")
	rvWrite(t, filepath.Join(b.docs, "notes", "commented.tex"), "% \\documentclass{article}\n\\section{Part}\n")
	rvWrite(t, filepath.Join(b.dir, "src", "outside.tex"), doc)
	rvWrite(t, filepath.Join(b.docs, "changes", "write-paper", "findings", "other.tex"), doc)
	rvWrite(t, filepath.Join(b.docs, ".hidden", "h.tex"), doc)
	rvWrite(t, filepath.Join(b.docs, "ignored", "i.tex"), doc)
	rvWrite(t, filepath.Join(b.dir, ".gitignore"), "/openspec/ignored/\n")
	// A second document, in a folder of its own.
	rvWrite(t, filepath.Join(b.docs, "letter", "reply.tex"), doc)
	b.until("w1", paperDoc, "built")
	b.until("w1", "openspec/letter/reply.tex", "built")
	r, _ := b.e.Stand(StandIn{Project: b.p.ID, Worktree: "w1"})
	var docs []string
	for _, x := range r.Builds {
		docs = append(docs, x.Document)
	}
	if strings.Join(docs, " ") != "openspec/letter/reply.tex openspec/paper/main.tex" {
		t.Fatalf("the documents built are %v", docs)
	}
	// items of one worktree answers that worktree's builds; with no worktree, the main checkout's
	// too, under the worktree "".
	rvWrite(t, filepath.Join(b.p.Repo, "openspec", "paper", "main.tex"), doc)
	b.until("", paperDoc, "built")
	if _, err := os.Stat(filepath.Join(b.p.Repo, "openspec", "paper", "main.pdf")); err != nil {
		t.Fatalf("the main checkout's document was not built: %v", err)
	}
	if r, _ := b.e.Stand(StandIn{Project: b.p.ID, Worktree: "w1"}); len(r.Builds) != 2 {
		t.Fatalf("one worktree's builds: %+v", r.Builds)
	}
	if r, _ := b.e.Stand(StandIn{Agent: b.agent}); len(r.Builds) != 2 {
		t.Fatalf("a holder's builds: %+v", r.Builds)
	}
}

func TestBuildAFigureThatIsADocumentBuildsThePaperAgain(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	const figure = "openspec/paper/figures/diagram.tex"
	rvWrite(t, filepath.Join(b.paper, "figures", "diagram.tex"), "\\documentclass{standalone}\n\\begin{document}x\\end{document}\n")
	// A second document beside the main file: neither is a source of the other.
	rvWrite(t, filepath.Join(b.paper, "supplement.tex"), "\\documentclass{article}\n\\begin{document}more\\end{document}\n")
	// They come to rest: every document built, and no build started by the looks after.
	deadline := time.Now().Add(20 * time.Second)
	for rest, last := 0, -1; rest < 5; {
		b.e.buildLook()
		time.Sleep(20 * time.Millisecond)
		built := 0
		for _, doc := range []string{paperDoc, figure, "openspec/paper/supplement.tex"} {
			if got := b.build("w1", doc); got != nil && got.State == "built" {
				built++
			}
		}
		if n := len(b.called()); built == 3 && n == last {
			rest++
		} else {
			rest, last = 0, n
		}
		if time.Now().After(deadline) {
			t.Fatalf("the builds do not come to rest: %v", b.called())
		}
	}
	count := map[string]int{}
	for _, c := range b.called() {
		count[c[strings.LastIndex(c, "/")+1:]]++
	}
	// The figure's PDF is a source of the paper: the paper is built again once it was put. The
	// supplement beside the main file is built once, and so is the figure.
	if count["figures||diagram.tex"] != 1 || count["paper||supplement.tex"] != 1 || count["paper||main.tex"] != 2 {
		t.Fatalf("the builds were %v", count)
	}
}

func TestBuildThatTakesTooLongIsStopped(t *testing.T) {
	b := newBfx(t, Config{BuildLimit: 300 * time.Millisecond})
	b.write()
	rvWrite(t, filepath.Join(b.paper, "hold"), "")
	got := b.until("w1", paperDoc, "failed")
	if len(got.Errors) != 1 || !strings.Contains(got.Errors[0], "took longer than 300ms") {
		t.Fatalf("the errors of a build that was stopped: %q", got.Errors)
	}
	if _, err := os.Stat(filepath.Join(b.paper, "main.pdf")); err == nil {
		t.Fatal("a build that was stopped put a PDF")
	}
}

func TestBuildOfTheDocumentAnItemBelongsTo(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	rvWrite(t, filepath.Join(b.paper, "main.tex"), texMain+"% BROKEN\n")
	b.until("w1", paperDoc, "failed")
	// No PDF yet: a section's build is still its document's.
	for _, item := range []string{"w1:openspec/paper/sections/01-intro.tex", "w1:" + paperDoc} {
		got, err := b.e.Builds(b.p.ID, "", item)
		if err != nil || len(got) != 1 || got[0].Document != paperDoc || got[0].State != "failed" {
			t.Fatalf("the build of %s: %v %+v", item, err, got)
		}
	}
	rvWrite(t, filepath.Join(b.paper, "main.tex"), texMain)
	b.until("w1", paperDoc, "built")
	got, err := b.e.Builds(b.p.ID, "", "w1:openspec/paper/sections/01-intro.tex")
	if err != nil || len(got) != 1 || got[0].State != "built" {
		t.Fatalf("the build of a section: %v %+v", err, got)
	}
	// A file that belongs to no document has none; a worktree that is not there is refused.
	rvWrite(t, filepath.Join(b.docs, "notes", "alone.tex"), "\\section{Alone}\n")
	if got, err := b.e.Builds(b.p.ID, "", "w1:openspec/notes/alone.tex"); err != nil || len(got) != 0 {
		t.Fatalf("a .tex of no document: %v %+v", err, got)
	}
	if _, err := b.e.Builds(b.p.ID, "nowhere", ""); err == nil {
		t.Fatal("the builds of a worktree that is not there were answered")
	}
	// A built PDF is not stale, whatever the files' times say.
	fxLook(b.e)
	old := time.Now().Add(-time.Hour)
	os.Chtimes(filepath.Join(b.paper, "main.pdf"), old, old)
	b.e.buildLook()
	f, err := b.e.Serve(b.p.ID, "w1:openspec/paper/sections/01-intro.tex", true, false)
	if err != nil || f.Stale {
		t.Fatalf("the PDF of a built document is called stale: %v %+v", err, f)
	}
}

func TestBuildsGoWithTheirWorktree(t *testing.T) {
	b := newBfx(t, Config{})
	b.write()
	b.until("w1", paperDoc, "built")
	folder := filepath.Join(b.e.cfg.Var, "build", "demo", "w1")
	if _, err := os.Stat(folder); err != nil {
		t.Fatalf("the build folder of the worktree: %v", err)
	}
	rvGit(t, b.p.Repo, "worktree", "remove", "--force", b.dir)
	fxLook(b.e)
	b.e.buildLook()
	if got := b.build("w1", paperDoc); got != nil {
		t.Fatalf("a worktree that is gone keeps its build: %+v", got)
	}
	if _, err := os.Stat(folder); err == nil {
		t.Fatal("a worktree that is gone keeps its build folder")
	}
}

func TestBuildOffBuildsNothing(t *testing.T) {
	f := newFx(t)
	rvWrite(t, filepath.Join(f.docs, "paper", "main.tex"), texMain)
	f.e.buildLook()
	r, err := f.e.Stand(StandIn{Project: f.p.ID})
	if err != nil || r.Builds == nil || len(r.Builds) != 0 {
		t.Fatalf("a hub that builds nothing answers builds %+v (%v)", r.Builds, err)
	}
	if f.e.BuildState() != "off" {
		t.Fatalf("BuildState is %q", f.e.BuildState())
	}
	if got, err := f.e.Builds(f.p.ID, "", ""); err != nil || len(got) != 0 {
		t.Fatalf("Builds: %v %+v", err, got)
	}
}

func TestBuildErrorLines(t *testing.T) {
	log := "This is pdfTeX\n(./main.tex\n./sections/02.tex:14: Undefined control sequence.\nl.14 \\foo\n       bar\n\n! LaTeX Error: File `x.sty' not found.\n\nType X to quit\n./sections/02.tex:14: Undefined control sequence.\n"
	got := buildErrors([]byte(log), "printed")
	want := []string{"./sections/02.tex:14: Undefined control sequence.", `l.14 \foo`, "       bar", "! LaTeX Error: File `x.sty' not found."}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("got %q, want %q", got, want)
	}
	// A log with no error line: the last lines latexmk printed.
	got = buildErrors([]byte("all fine\n"), "one\n\ntwo\n")
	if strings.Join(got, "|") != "one|two" {
		t.Fatalf("got %q", got)
	}
	// At most twenty lines.
	var many strings.Builder
	for i := 0; i < 40; i++ {
		many.WriteString("! Error number ")
		many.WriteByte(byte('a' + i%26))
		many.WriteByte(byte('a' + i/26))
		many.WriteString("\n")
	}
	if got := buildErrors([]byte(many.String()), ""); len(got) != maxBuildLines {
		t.Fatalf("%d lines", len(got))
	}
}

// TestBuildWithTheRealLatexmk builds a small paper with a bibliography with the machine's own
// latexmk: the PDF appears, a broken edit keeps it and says the error, and a latexmkrc is
// followed.
func TestBuildWithTheRealLatexmk(t *testing.T) {
	prog, err := exec.LookPath("latexmk")
	if err != nil {
		t.Skip("no latexmk on this machine")
	}
	if _, err := exec.LookPath("pdflatex"); err != nil {
		t.Skip("no pdflatex on this machine")
	}
	f := fxOn(t, fxOpen(t, Config{Latexmk: prog, BuildSettle: time.Millisecond}), "demo", "w1")
	b := &bfx{fx: f, paper: filepath.Join(f.docs, "paper")}
	rvWrite(t, filepath.Join(b.paper, "main.tex"), "\\documentclass{article}\n\\begin{document}\n\\title{Trial}\\author{A}\\maketitle\n\\input{sections/01-intro}\n\\include{sections/02-method}\n\\bibliographystyle{plain}\n\\bibliography{references}\n\\end{document}\n")
	rvWrite(t, filepath.Join(b.paper, "sections", "01-intro.tex"), "\\section{Intro}\\label{sec:intro}\nWe cite \\cite{knuth84} and see Section~\\ref{sec:method}.\n")
	rvWrite(t, filepath.Join(b.paper, "sections", "02-method.tex"), "\\section{Method}\\label{sec:method}\nText.\n")
	rvWrite(t, filepath.Join(b.paper, "references.bib"), "@book{knuth84, author={Donald E. Knuth}, title={The TeXbook}, publisher={Addison-Wesley}, year={1984}}\n")
	untilLong := func(state string) *Build {
		t.Helper()
		deadline := time.Now().Add(3 * time.Minute)
		for {
			b.e.buildLook()
			if got := b.build("w1", paperDoc); got != nil && got.State == state {
				return got
			}
			if time.Now().After(deadline) {
				t.Fatalf("the build did not come to %s: %+v", state, b.build("w1", paperDoc))
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	got := untilLong("built")
	if len(got.Undefined) != 0 {
		t.Fatalf("the citation and the reference are resolved after latexmk's passes: %q", got.Undefined)
	}
	good, err := os.ReadFile(filepath.Join(b.paper, "main.pdf"))
	if err != nil || !bytes.HasPrefix(good, []byte("%PDF")) {
		t.Fatalf("the PDF: %v", err)
	}
	entries, _ := os.ReadDir(b.paper)
	var names []string
	for _, en := range entries {
		names = append(names, en.Name())
	}
	if strings.Join(names, " ") != "main.pdf main.tex references.bib sections" {
		t.Fatalf("the paper's folder holds %v", names)
	}
	// The bibliography was made, in the hub's own folder.
	out := b.e.buildFolder(buildKey{"demo", "w1", paperDoc})
	if bbl, err := os.ReadFile(filepath.Join(out, "main.bbl")); err != nil || !bytes.Contains(bbl, []byte("Knuth")) {
		t.Fatalf("no bibliography in the build folder: %v", err)
	}
	// An undefined citation is said with the built document.
	rvWrite(t, filepath.Join(b.paper, "sections", "02-method.tex"), "\\section{Method}\\label{sec:method}\nText \\cite{nobody99}.\n")
	b.e.buildLook()
	untilLong("built")
	if got := b.build("w1", paperDoc); len(got.Undefined) == 0 || !strings.Contains(got.Undefined[0], "nobody99") {
		t.Fatalf("an undefined citation is not said: %+v", got)
	}
	good, _ = os.ReadFile(filepath.Join(b.paper, "main.pdf"))
	// A broken edit: the last good PDF stays, and the error is said with its file and line.
	rvWrite(t, filepath.Join(b.paper, "sections", "02-method.tex"), "\\section{Method}\\label{sec:method}\nText \\notacommand.\n")
	got = untilLong("failed")
	if !strings.Contains(strings.Join(got.Errors, "\n"), "sections/02-method.tex:2: Undefined control sequence") {
		t.Fatalf("the error lines: %q", got.Errors)
	}
	if now, _ := os.ReadFile(filepath.Join(b.paper, "main.pdf")); !bytes.Equal(now, good) {
		t.Fatal("a failed build changed the PDF")
	}
	// Mended, with a latexmkrc that asks for xelatex: it is followed.
	rvWrite(t, filepath.Join(b.paper, "sections", "02-method.tex"), "\\section{Method}\\label{sec:method}\nText.\n")
	if _, err := exec.LookPath("xelatex"); err != nil {
		untilLong("built")
		return
	}
	rvWrite(t, filepath.Join(b.paper, "latexmkrc"), "$pdf_mode = 5;\n")
	untilLong("built")
	if _, err := os.Stat(filepath.Join(out, "main.xdv")); err != nil {
		t.Fatalf("the latexmkrc that asks for xelatex was not followed: %v", err)
	}
}
