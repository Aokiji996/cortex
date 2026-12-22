package core

// Tests of the PDF kept beside a latex item at master's approval (reviews.compiled), and of
// file?compiled=1&base=1, which serves it. Every top-level name starts with cmp or TestCompiled.

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"hub/internal/gitx"
)

// The section's source, its PDF and a markdown doc beside them, each by its path from the
// worktree's top.
const (
	cmpTex = "openspec/paper/sections/02-method.tex"
	cmpPdf = "openspec/paper/sections/02-method.pdf"
	cmpDoc = "openspec/a.md"
)

// cmpSection writes, in the worktree of a new fixture, a markdown doc, the section's source and
// its PDF, the PDF written a minute after the source, and puts the doc and the source in review.
func cmpSection(t *testing.T, pdf []byte) *fx {
	t.Helper()
	f := newFx(t)
	f.write(cmpDoc, "one\n")
	f.mark(cmpDoc)
	cmpWrite(t, f, "\\section{Method}\nWe freeze the encoder.\n", pdf, time.Minute)
	f.mark(cmpTex)
	return f
}

// cmpWrite writes the source and the PDF; the PDF's time is the source's plus after.
func cmpWrite(t *testing.T, f *fx, tex string, pdf []byte, after time.Duration) {
	t.Helper()
	texPath, pdfPath := filepath.Join(f.dir, filepath.FromSlash(cmpTex)), filepath.Join(f.dir, filepath.FromSlash(cmpPdf))
	rvWrite(t, texPath, tex)
	rvWriteBytes(t, pdfPath, pdf)
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(texPath, at, at); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(pdfPath, at.Add(after), at.Add(after)); err != nil {
		t.Fatal(err)
	}
}

func cmpApprove(t *testing.T, f *fx, compiled string) {
	t.Helper()
	if _, err := f.e.ApproveShown(f.p.ID, f.item(cmpTex), f.hash(cmpTex), compiled); err != nil {
		t.Fatalf("ApproveShown(%q): %v", compiled, err)
	}
}

// cmpKept serves the section's compiled PDF as master approved it.
func cmpKept(f *fx) (*Served, error) {
	return f.e.Serve(f.p.ID, f.item(cmpTex), true, true)
}

func TestCompiledKeptAtApproval(t *testing.T) {
	first := cmpPDF("first")
	f := cmpSection(t, first)
	shown := gitx.BlobHash(first)
	cmpApprove(t, f, shown)
	if it := f.get(f.item(cmpTex)); it == nil || it.State != "approved" || it.Base == "" {
		t.Fatalf("the section after approval: %+v", it)
	}
	if !slices.Contains(f.refs(), shown) {
		t.Errorf("no ref keeps the PDF shown: %v", f.refs())
	}
	rebuilt := cmpPDF("rebuilt")
	rvWriteBytes(t, filepath.Join(f.dir, filepath.FromSlash(cmpPdf)), rebuilt)

	s, err := cmpKept(f)
	if err != nil {
		t.Fatalf("Serve(compiled, base): %v", err)
	}
	if string(s.Content) != string(first) || s.Kind != "pdf" || s.Hash != shown || s.Stale {
		t.Errorf("the kept PDF answered %d bytes kind %s hash %s, want the first bytes as pdf with hash %s", len(s.Content), s.Kind, s.Hash, shown)
	}
	now, err := f.e.Serve(f.p.ID, f.item(cmpTex), true, false)
	if err != nil || string(now.Content) != string(rebuilt) {
		t.Errorf("the PDF as it is now answered %+v, %v", now, err)
	}
	// The kept PDF is in no answer an agent reads.
	if it := f.get(f.item(cmpTex)); it.Compiled != "" {
		t.Errorf("the item as listed carries its compiled PDF %q", it.Compiled)
	}
	// A second approval of the section as it stands is the same one: the kept PDF stays.
	cmpApprove(t, f, "none")
	if s, err := cmpKept(f); err != nil || s.Hash != shown {
		t.Errorf("after a repeated approval the kept PDF answered %+v, %v", s, err)
	}
}

func TestCompiledOtherShownKeepsNone(t *testing.T) {
	for _, compiled := range []string{gitx.BlobHash([]byte("another PDF")), "none"} {
		f := cmpSection(t, cmpPDF("first"))
		cmpApprove(t, f, compiled)
		if it := f.get(f.item(cmpTex)); it == nil || it.State != "approved" || it.Base == "" {
			t.Errorf("compiled %q: the section is not approved with its base: %+v", compiled, it)
		}
		_, err := cmpKept(f)
		addWantWords(t, "compiled "+compiled, err, http.StatusNotFound, "no PDF was kept", f.item(cmpTex))
		if refs := f.refs(); slices.Contains(refs, gitx.BlobHash(cmpPDF("first"))) {
			t.Errorf("compiled %q: the PDF beside the section is kept: %v", compiled, refs)
		}
	}
}

func TestCompiledFromInbox(t *testing.T) {
	newer := cmpPDF("newer")
	f := cmpSection(t, newer)
	if _, err := f.e.Approve(f.p.ID, f.item(cmpTex), f.hash(cmpTex)); err != nil {
		t.Fatal(err)
	}
	if s, err := cmpKept(f); err != nil || string(s.Content) != string(newer) {
		t.Fatalf("a PDF newer than its source, approved from the inbox: %+v, %v", s, err)
	}

	// A PDF built before the source's last change is not kept: the one kept at the approval before
	// stays what the PDF is compared with.
	older := cmpPDF("older")
	cmpWrite(t, f, "\\section{Method}\nWe freeze the encoder for five epochs.\n", older, -time.Minute)
	f.mark(cmpTex)
	if _, err := f.e.Approve(f.p.ID, f.item(cmpTex), f.hash(cmpTex)); err != nil {
		t.Fatal(err)
	}
	if s, err := cmpKept(f); err != nil || string(s.Content) != string(newer) {
		t.Errorf("a PDF older than its source: the PDF kept before answered %+v, %v", s, err)
	}
	if refs := f.refs(); !slices.Contains(refs, gitx.BlobHash(newer)) || slices.Contains(refs, gitx.BlobHash(older)) {
		t.Errorf("refs after an approval that kept no new PDF: %v", refs)
	}

	// No PDF beside the section: approved, the PDF kept before stays.
	if err := os.Remove(filepath.Join(f.dir, filepath.FromSlash(cmpPdf))); err != nil {
		t.Fatal(err)
	}
	f.write(cmpTex, "\\section{Method}\nThird.\n")
	f.mark(cmpTex)
	if _, err := f.e.Approve(f.p.ID, f.item(cmpTex), f.hash(cmpTex)); err != nil {
		t.Fatalf("an approval with no PDF beside the section: %v", err)
	}
	if s, err := cmpKept(f); err != nil || string(s.Content) != string(newer) {
		t.Errorf("no PDF beside the section: the PDF kept before answered %+v, %v", s, err)
	}
}

func TestCompiledRefusals(t *testing.T) {
	f := cmpSection(t, cmpPDF("first"))
	refsBefore := f.refs()

	// compiled on an item that is not latex: refused before anything is kept.
	_, err := f.e.ApproveShown(f.p.ID, f.item(cmpDoc), f.hash(cmpDoc), gitx.BlobHash(cmpPDF("first")))
	addWantWords(t, "compiled on a markdown item", err, http.StatusBadRequest, "compiled", f.item(cmpDoc)+" is markdown")
	if it := f.get(f.item(cmpDoc)); it.State != "needs_review" || it.Base != "" {
		t.Errorf("the refused approval changed the item: %+v", it)
	}
	if refs := f.refs(); !slices.Equal(refs, refsBefore) {
		t.Errorf("the refused approval kept a ref: %v, before %v", refs, refsBefore)
	}

	// compiled and base on a pdf item.
	const results = "openspec/results.pdf"
	rvWriteBytes(t, filepath.Join(f.dir, filepath.FromSlash(results)), cmpPDF("results"))
	f.mark(results)
	f.approve(results)
	f.sendHeld()
	_, err = f.e.Serve(f.p.ID, f.item(results), true, true)
	addWantWords(t, "compiled and base on a pdf item", err, http.StatusBadRequest, "compiled", "base", "latex")

	// On a latex item never approved.
	_, err = cmpKept(f)
	addWantWords(t, "compiled and base on a section never approved", err, http.StatusNotFound, "never approved")

	// The kept blob's ref deleted.
	shown := gitx.BlobHash(cmpPDF("first"))
	cmpApprove(t, f, shown)
	if _, err := rvGitTry(f.p.Repo, "update-ref", "-d", "refs/hub/approved/"+shown); err != nil {
		t.Fatal(err)
	}
	_, err = cmpKept(f)
	addWantWords(t, "a kept PDF gone from the repository", err, http.StatusBadRequest, "cannot be read")
}

func TestCompiledReplacedAndDropped(t *testing.T) {
	a, b := cmpPDF("a"), cmpPDF("b")
	f := cmpSection(t, a)
	cmpApprove(t, f, gitx.BlobHash(a))
	cmpWrite(t, f, "\\section{Method}\nchanged\n", b, time.Minute)
	f.mark(cmpTex)
	cmpApprove(t, f, gitx.BlobHash(b))
	refs := f.refs()
	if slices.Contains(refs, gitx.BlobHash(a)) || !slices.Contains(refs, gitx.BlobHash(b)) {
		t.Errorf("after the second approval the refs are %v: want B's (%s), not A's (%s)", refs, gitx.BlobHash(b), gitx.BlobHash(a))
	}

	// The same bytes B are also a pdf item's base. The pdf item taken out of review leaves B's
	// ref, the section's kept PDF.
	f.mark(cmpPdf)
	f.approve(cmpPdf)
	f.sendHeld()
	// An agent takes an item out only when master has nothing to decide on it: the worktree is
	// merged, so the section and its PDF are again what they are compared with.
	f.merge()
	f.look()
	if _, err := f.e.Review(f.agent, f.item(cmpPdf), "pdf", false, ""); err != nil {
		t.Fatal(err)
	}
	if s, err := cmpKept(f); err != nil || string(s.Content) != string(b) {
		t.Errorf("the pdf item taken out dropped the section's kept PDF: %+v, %v", s, err)
	}
	// And the section taken out of review leaves B's ref, the pdf item's base.
	f.mark(cmpPdf)
	f.approve(cmpPdf)
	f.sendHeld()
	if _, err := f.e.Review(f.agent, f.item(cmpTex), "latex", false, ""); err != nil {
		t.Fatal(err)
	}
	if refs := f.refs(); !slices.Contains(refs, gitx.BlobHash(b)) {
		t.Errorf("the section taken out dropped the ref the pdf item's base still uses: %v", refs)
	}
	if s, err := f.e.Serve(f.p.ID, f.item(cmpPdf), false, true); err != nil || string(s.Content) != string(b) {
		t.Errorf("the pdf item's base after the section left: %+v, %v", s, err)
	}
	// The pdf item taken out too: nothing keeps B.
	if _, err := f.e.Review(f.agent, f.item(cmpPdf), "pdf", false, ""); err != nil {
		t.Fatal(err)
	}
	if refs := f.refs(); slices.Contains(refs, gitx.BlobHash(b)) {
		t.Errorf("B's ref stays when no item uses it: %v", refs)
	}
}

// A section whose source is deleted waits as a deletion and keeps, until master decides, what it
// held; master's approval of the deletion lets its base and its kept PDF go.
func TestCompiledLeavesWithAGoneSource(t *testing.T) {
	pdf := cmpPDF("first")
	f := cmpSection(t, pdf)
	cmpApprove(t, f, gitx.BlobHash(pdf))
	f.sendHeld()
	base := f.hash(cmpTex)
	if err := os.Remove(filepath.Join(f.dir, filepath.FromSlash(cmpTex))); err != nil {
		t.Fatal(err)
	}
	// The file has been gone for the grace: the approved section is a deletion master decides.
	f.look()
	f.look()
	it := f.get(f.item(cmpTex))
	if it == nil || it.State != "needs_review" || !it.Gone || it.Last != "approved" {
		t.Fatalf("the approved section whose source is gone: %+v, want it waiting as a deletion", it)
	}
	if s, err := cmpKept(f); err != nil || string(s.Content) != string(pdf) {
		t.Errorf("the kept PDF of a deletion that waits: %+v, %v; want what master approved", s, err)
	}
	wtApprove(t, f, f.item(cmpTex), "gone")
	if it := f.get(f.item(cmpTex)); it == nil || it.State != "approved" || !it.Gone || it.Base != "" {
		t.Fatalf("the section after its deletion was approved: %+v", it)
	}
	if refs := f.refs(); slices.Contains(refs, gitx.BlobHash(pdf)) || slices.Contains(refs, base) {
		t.Errorf("the base and the kept PDF of a section whose deletion master approved stay: %v", refs)
	}
}

// A worktree that goes takes its items with it, and their kept PDFs.
func TestCompiledLeavesWithItsWorktree(t *testing.T) {
	pdf := cmpPDF("first")
	f := cmpSection(t, pdf)
	cmpApprove(t, f, gitx.BlobHash(pdf))
	if !slices.Contains(f.refs(), gitx.BlobHash(pdf)) {
		t.Fatalf("no ref keeps the PDF shown: %v", f.refs())
	}
	fxGrace(f.e, 0)
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", f.dir)
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Fatalf("the items of a worktree that is gone: %v", names)
	}
	if refs := f.refs(); len(refs) != 0 {
		t.Errorf("the base and the kept PDF of a section whose worktree went stay: %v", refs)
	}
}
