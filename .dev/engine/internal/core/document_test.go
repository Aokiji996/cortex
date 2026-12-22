package core

// Tests of which PDF is a latex item's compiled PDF (reviews.go compiledPlace): the PDF of the
// document the source belongs to, found walking up to the openspec folder of its worktree, and
// served, named, kept at approval and read from the baseline as that one. Every top-level helper
// starts with doc.

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"hub/internal/gitx"
)

// The paper's files, each by its path from the worktree's top.
const (
	docMain    = "openspec/paper/main.tex"
	docMainPdf = "openspec/paper/main.pdf"
	docSection = "openspec/paper/sections/02-method.tex"
)

const docMainTex = "% the paper\n\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\end{document}\n"

// docPaper writes, in the worktree of a new fixture, a paper of a main document with its PDF and
// one section. The section's time is an hour ago, the PDF's a minute after it.
func docPaper(t *testing.T, pdf []byte) *fx {
	t.Helper()
	f := newFx(t)
	f.write(docMain, docMainTex)
	f.write(docSection, "\\section{Method}\nWe freeze the encoder.\n")
	docBytes(f, docMainPdf, pdf)
	docTimes(t, f, docSection, docMainPdf, time.Minute)
	return f
}

// docBytes writes a file of the worktree, by its path from the worktree's top.
func docBytes(f *fx, rel string, content []byte) {
	f.t.Helper()
	rvWriteBytes(f.t, filepath.Join(f.dir, filepath.FromSlash(rel)), content)
}

// docTimes sets the source's time to an hour ago and the PDF's to that plus after.
func docTimes(t *testing.T, f *fx, tex, pdf string, after time.Duration) {
	t.Helper()
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(filepath.Join(f.dir, filepath.FromSlash(tex)), at, at); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(f.dir, filepath.FromSlash(pdf)), at.Add(after), at.Add(after)); err != nil {
		t.Fatal(err)
	}
}

// docCompiled serves the compiled PDF of a latex item as it is now.
func docCompiled(f *fx, rel string) (*Served, error) {
	return f.e.Serve(f.p.ID, f.item(rel), true, false)
}

func TestSectionCompiledIsTheDocuments(t *testing.T) {
	whole := cmpPDF("the whole paper")
	f := docPaper(t, whole)
	f.mark(docSection)
	s, err := docCompiled(f, docSection)
	if err != nil {
		t.Fatalf("Serve(compiled) of a section: %v", err)
	}
	if string(s.Content) != string(whole) || s.Kind != "pdf" || s.Compiled != docMainPdf || s.Hash != gitx.BlobHash(whole) || s.Stale {
		t.Fatalf("the section's compiled PDF: %d bytes, kind %s, named %q, stale %v; want the whole paper's, named %s", len(s.Content), s.Kind, s.Compiled, s.Stale, docMainPdf)
	}
	// A section two folders down, and one beside the document, belong to it too.
	for _, rel := range []string{"openspec/paper/sections/appendix/a.tex", "openspec/paper/abstract.tex"} {
		f.write(rel, "\\section{More}\n")
		f.mark(rel)
		if s, err := docCompiled(f, rel); err != nil || s.Compiled != docMainPdf {
			t.Errorf("%s: its compiled PDF is %+v, %v; want %s", rel, s, err, docMainPdf)
		}
	}
	// A PDF cut out beside the section is not what is shown: the document's is.
	docBytes(f, "openspec/paper/sections/02-method.pdf", cmpPDF("cut out"))
	if s, err := docCompiled(f, docSection); err != nil || s.Compiled != docMainPdf {
		t.Errorf("with a PDF cut out beside the section: %+v, %v; want %s", s, err, docMainPdf)
	}
	// Of two documents in one folder, the one that names the section.
	f.write("openspec/paper/a-supplement.tex", "\\documentclass{article}\n\\begin{document}\n\\input{sections/09-more}\n\\end{document}\n")
	docBytes(f, "openspec/paper/a-supplement.pdf", cmpPDF("supplement"))
	if s, err := docCompiled(f, docSection); err != nil || s.Compiled != docMainPdf {
		t.Errorf("beside a second document that does not name it: %+v, %v; want %s", s, err, docMainPdf)
	}
	f.write("openspec/paper/sections/09-more.tex", "\\section{More}\n")
	f.mark("openspec/paper/sections/09-more.tex")
	if s, err := docCompiled(f, "openspec/paper/sections/09-more.tex"); err != nil || s.Compiled != "openspec/paper/a-supplement.pdf" {
		t.Errorf("the supplement's section: %+v, %v; want openspec/paper/a-supplement.pdf", s, err)
	}
}

func TestCompiledOfADocumentItself(t *testing.T) {
	whole := cmpPDF("the whole paper")
	f := docPaper(t, whole)
	f.mark(docMain)
	s, err := docCompiled(f, docMain)
	if err != nil || s.Compiled != docMainPdf || string(s.Content) != string(whole) {
		t.Fatalf("the document's own compiled PDF: %+v, %v", s, err)
	}
	// A document inside another's folder is its own: its PDF, not the outer one's.
	inner := cmpPDF("the poster")
	f.write("openspec/paper/poster/poster.tex", "\\documentclass{beamer}\n\\begin{document}\nx\n\\end{document}\n")
	docBytes(f, "openspec/paper/poster/poster.pdf", inner)
	f.mark("openspec/paper/poster/poster.tex")
	if s, err := docCompiled(f, "openspec/paper/poster/poster.tex"); err != nil || s.Compiled != "openspec/paper/poster/poster.pdf" || string(s.Content) != string(inner) {
		t.Errorf("a document inside another's folder: %+v, %v", s, err)
	}
	// A \documentclass in a comment makes no document.
	f.write("openspec/notes/draft.tex", "% \\documentclass{article}\nplain words\n")
	docBytes(f, "openspec/notes/draft.pdf", cmpPDF("draft"))
	f.write("openspec/notes/part.tex", "a part\n")
	f.mark("openspec/notes/part.tex")
	_, err = docCompiled(f, "openspec/notes/part.tex")
	addWantWords(t, "a part beside a .tex that only comments \\documentclass", err, http.StatusNotFound, "notes/part.pdf")
}

func TestCompiledFallsBackToItsOwnStem(t *testing.T) {
	f := newFx(t)
	// A document at the worktree's top, outside openspec/, is none to belong to: the walk up stops
	// at the worktree's openspec folder.
	f.write("main.tex", "\\documentclass{article}\n\\begin{document}\n\\input{openspec/notes/bare}\n\\end{document}\n")
	docBytes(f, "main.pdf", cmpPDF("outside openspec"))
	// A lone .tex with no \documentclass anywhere above it, and its PDF beside it.
	own := cmpPDF("own")
	f.write("openspec/notes/formula.tex", "$a^2 + b^2 = c^2$\n")
	docBytes(f, "openspec/notes/formula.pdf", own)
	f.mark("openspec/notes/formula.tex")
	s, err := docCompiled(f, "openspec/notes/formula.tex")
	if err != nil || s.Compiled != "openspec/notes/formula.pdf" || string(s.Content) != string(own) {
		t.Fatalf("a lone .tex with its PDF beside it: %+v, %v", s, err)
	}
	// None beside it and no document above: not found, as a PDF that is not there.
	f.write("openspec/notes/bare.tex", "bare\n")
	f.mark("openspec/notes/bare.tex")
	_, err = docCompiled(f, "openspec/notes/bare.tex")
	addWantWords(t, "a .tex with no PDF anywhere", err, http.StatusNotFound, "notes/bare.pdf")
	// A document whose PDF was never built is no document to belong to: the section's own stem.
	f.write("openspec/talk/main.tex", docMainTex)
	f.write("openspec/talk/sections/02-method.tex", "\\section{Method}\n")
	f.mark("openspec/talk/sections/02-method.tex")
	_, err = docCompiled(f, "openspec/talk/sections/02-method.tex")
	addWantWords(t, "a section of a document never built", err, http.StatusNotFound, "talk/sections/02-method.pdf")
}

// The walk up from a section reaches the openspec folder of its worktree, and goes no further.
func TestDocCompiledWalksUpToTheOpenspecFolder(t *testing.T) {
	f := newFx(t)
	const section = "openspec/book/part/ch1.tex"
	f.write("outer.tex", "\\documentclass{book}\n\\begin{document}\n\\input{openspec/book/part/ch1}\n\\end{document}\n")
	docBytes(f, "outer.pdf", cmpPDF("outside openspec"))
	f.write("openspec/book.tex", "\\documentclass{book}\n\\begin{document}\n\\input{book/part/ch1}\n\\end{document}\n")
	docBytes(f, "openspec/book.pdf", cmpPDF("the book"))
	f.write(section, "\\chapter{One}\n")
	f.mark(section)
	if s, err := docCompiled(f, section); err != nil || s.Compiled != "openspec/book.pdf" {
		t.Fatalf("a section of a document that lies in the openspec folder itself: %+v, %v; want openspec/book.pdf", s, err)
	}
	if err := os.Remove(filepath.Join(f.docs, "book.pdf")); err != nil {
		t.Fatal(err)
	}
	_, err := docCompiled(f, section)
	addWantWords(t, "a section with a document only above the openspec folder", err, http.StatusNotFound, "book/part/ch1.pdf")
}

func TestSectionApprovalKeepsTheDocumentsPDF(t *testing.T) {
	whole := cmpPDF("the whole paper")
	f := docPaper(t, whole)
	f.mark(docSection)
	shown := gitx.BlobHash(whole)
	if _, err := f.e.ApproveShown(f.p.ID, f.item(docSection), f.hash(docSection), shown); err != nil {
		t.Fatalf("approve the section with the document's PDF as shown: %v", err)
	}
	if !slices.Contains(f.refs(), shown) {
		t.Fatalf("no ref keeps the document's PDF: %v", f.refs())
	}
	rebuilt := cmpPDF("rebuilt")
	docBytes(f, docMainPdf, rebuilt)
	s, err := f.e.Serve(f.p.ID, f.item(docSection), true, true)
	if err != nil || string(s.Content) != string(whole) || s.Base != "approved" || s.Hash != shown {
		t.Fatalf("compiled and base of the approved section: %+v, %v; want the whole paper's PDF as approved", s, err)
	}
	if now, err := docCompiled(f, docSection); err != nil || string(now.Content) != string(rebuilt) || now.Compiled != docMainPdf {
		t.Errorf("the compiled PDF as it is now: %+v, %v", now, err)
	}
	// A second section approved with the same PDF shares it: dropping one keeps the other's.
	const results = "openspec/paper/sections/03-results.tex"
	f.write(results, "\\section{Results}\n")
	docBytes(f, docMainPdf, whole)
	docTimes(t, f, results, docMainPdf, time.Minute)
	f.mark(results)
	if _, err := f.e.Approve(f.p.ID, f.item(results), f.hash(results)); err != nil {
		t.Fatal(err)
	}
	// An agent takes an item out only when master has nothing to decide on it: the worktree is
	// merged, so each section is again what it is compared with.
	f.merge()
	f.look()
	if _, err := f.e.Review(f.agent, f.item(docSection), "latex", false, ""); err != nil {
		t.Fatalf("take the first section out: %v", err)
	}
	if !slices.Contains(f.refs(), shown) {
		t.Errorf("the PDF two sections kept went with the first: %v", f.refs())
	}
	if s, err := f.e.Serve(f.p.ID, f.item(results), true, true); err != nil || s.Hash != shown {
		t.Errorf("the second section's kept PDF: %+v, %v", s, err)
	}
}

// A section never approved: compiled and base answer the document's PDF in what the worktree is
// compared with.
func TestSectionBaselineIsTheDocumentsPDF(t *testing.T) {
	before := cmpPDF("before")
	f := docPaper(t, before)
	f.merge()
	f.look()
	f.write(docSection, "\\section{Method}\nWe freeze the encoder for five epochs.\n")
	docBytes(f, docMainPdf, cmpPDF("after"))
	f.look()
	if it := f.get(f.item(docSection)); it == nil || it.State != "needs_review" {
		t.Fatalf("the changed section does not wait: %+v", it)
	}
	// The document's PDF changed with it and waits for no one by itself: it is main.tex's.
	if it := f.get(f.item(docMainPdf)); it != nil && it.State != "standing" {
		t.Fatalf("the document's PDF waits by itself: %+v", it)
	}
	s, err := f.e.Serve(f.p.ID, f.item(docSection), true, true)
	if err != nil || string(s.Content) != string(before) || s.Base != "baseline" || s.Compiled != docMainPdf {
		t.Fatalf("compiled and base of a section never approved: %+v, %v; want the document's PDF of the baseline", s, err)
	}
}

func TestCompiledStaleAgainstTheSection(t *testing.T) {
	f := docPaper(t, cmpPDF("whole"))
	f.mark(docSection)
	// The document's PDF was built after the section was written: not stale, though main.tex is
	// newer than both.
	if s, err := docCompiled(f, docSection); err != nil || s.Stale {
		t.Fatalf("a PDF built after the section: %+v, %v", s, err)
	}
	// The section written after the build: stale.
	docTimes(t, f, docSection, docMainPdf, -time.Minute)
	if s, err := docCompiled(f, docSection); err != nil || !s.Stale {
		t.Fatalf("a PDF built before the section's last change: %+v, %v", s, err)
	}
	// Approved without being shown, a stale PDF is not kept.
	if _, err := f.e.Approve(f.p.ID, f.item(docSection), f.hash(docSection)); err != nil {
		t.Fatal(err)
	}
	_, err := f.e.Serve(f.p.ID, f.item(docSection), true, true)
	addWantWords(t, "a stale PDF, approved without being shown", err, http.StatusNotFound, "no PDF was kept")
}

// An agent may still put the document's PDF in review as an item of its own.
func TestDocumentsPDFIsItsOwnItemWhenMarked(t *testing.T) {
	f := docPaper(t, cmpPDF("whole"))
	f.look()
	if it := f.get(f.item(docMainPdf)); it != nil && it.State != "standing" {
		t.Fatalf("the PDF built from main.tex waits by itself: %+v", it)
	}
	f.mark(docMainPdf)
	if it := f.get(f.item(docMainPdf)); it == nil || it.Kind != "pdf" || it.State != "needs_review" || !it.Marked {
		t.Fatalf("the document's PDF, marked: %+v", it)
	}
}
