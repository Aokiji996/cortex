package main

// End-to-end tests of the tree of a project's merged docs through HTTP: GET tree, GET and HEAD
// doc; and of the PDF kept at a latex item's approval.

import (
	"bytes"
	"encoding/json"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
)

func TestDocsE2ETreeAndDoc(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "tree")
	// What is merged: the main checkout's openspec folder.
	merged := filepath.Join(f.repo, "openspec")
	doc := func(rel string) string { return filepath.Join(merged, filepath.FromSlash(rel)) }
	writeFile(t, doc("specs/depth/spec.md"), []byte("# Spec\n"))
	writeFile(t, doc("specs/depth/figures/loss.png"), []byte("\x89PNG\r\n\x1a\n\x00"))
	writeFile(t, doc("paper/main.tex"), []byte("\\documentclass{article}\n"))
	writeFile(t, doc("paper/main.aux"), []byte("aux\n"))
	writeFile(t, doc(".obsidian/workspace.md"), []byte("hidden\n"))
	before := e.do(t, "GET", "/v1/projects/tree/items", nil)

	r := e.do(t, "GET", "/v1/projects/tree/tree", nil)
	if r.status != 200 {
		t.Fatalf("tree: HTTP %d %s", r.status, r.body)
	}
	var tr struct {
		Project   string `json:"project"`
		Worktree  string `json:"worktree"`
		Docs      string `json:"docs"`
		Exists    bool   `json:"exists"`
		Truncated bool   `json:"truncated"`
		Files     []struct {
			Path       string `json:"path"`
			Size       int64  `json:"size"`
			ModifiedAt string `json:"modified_at"`
		} `json:"files"`
	}
	r.decode(t, &tr)
	var paths []string
	for _, x := range tr.Files {
		paths = append(paths, x.Path)
		if x.ModifiedAt == "" || !strings.HasSuffix(x.ModifiedAt, "Z") {
			t.Errorf("%s has no time: %+v", x.Path, x)
		}
	}
	// A LaTeX build file beside its source says nothing of the content: it is not listed.
	if got := strings.Join(paths, " "); got != "paper/main.tex project.md specs/depth/figures/loss.png specs/depth/spec.md" || tr.Project != "tree" ||
		tr.Worktree != "" || tr.Docs != merged || !tr.Exists || tr.Truncated {
		t.Errorf("tree answered %s", r.body)
	}
	if r := addGet(t, "HEAD", e.url+"/v1/projects/tree/tree"); r.status != 200 {
		t.Errorf("HEAD tree: HTTP %d", r.status)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/tree", nil); r.status != 404 {
		t.Errorf("the tree of no project: HTTP %d %s", r.status, r.body)
	}

	docURL := "/v1/projects/tree/doc?path=" + url.QueryEscape("specs/depth/spec.md")
	r = e.do(t, "GET", docURL, nil)
	h := r.header
	if r.status != 200 || string(r.body) != "# Spec\n" || h.Get("Content-Type") != "text/plain; charset=utf-8" ||
		h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Content-Security-Policy") != "sandbox" ||
		h.Get("Cache-Control") != "no-store" || h.Get("X-Hub-Hash") != e2eHash(t, merged, "specs/depth/spec.md") {
		t.Errorf("doc: HTTP %d %q %v", r.status, r.body, h)
	}
	if head := addGet(t, "HEAD", e.url+docURL); head.status != 200 || len(head.body) != 0 || head.header.Get("X-Hub-Hash") != h.Get("X-Hub-Hash") {
		t.Errorf("HEAD doc: HTTP %d, %d bytes, hash %q", head.status, len(head.body), head.header.Get("X-Hub-Hash"))
	}
	// A picture is served as its own type; a binary file of no picture is refused.
	if r := e.do(t, "GET", "/v1/projects/tree/doc?path="+url.QueryEscape("specs/depth/figures/loss.png"), nil); r.status != 200 ||
		r.header.Get("Content-Type") != "image/png" || r.header.Get("Content-Security-Policy") != "sandbox" {
		t.Errorf("doc of a picture: HTTP %d %v", r.status, r.header)
	}
	writeFile(t, doc("paper/model.pt"), []byte("\x00\x01weights"))
	for path, status := range map[string]int{"paper/model.pt": 400, ".obsidian/workspace.md": 404, "../x.md": 400, "paper/none.md": 404} {
		if r := e.do(t, "GET", "/v1/projects/tree/doc?path="+url.QueryEscape(path), nil); r.status != status {
			t.Errorf("doc %s: HTTP %d %s, want %d", path, r.status, r.body, status)
		}
	}
	// The picture of a doc not in review is served.
	if r := e.do(t, "GET", "/v1/projects/tree/asset?item="+url.QueryEscape("specs/depth/spec.md")+"&path=figures/loss.png", nil); r.status != 200 {
		t.Errorf("the picture of a doc not in review: HTTP %d %s", r.status, r.body)
	}
	// None of it put anything in review: the main checkout is never watched, also over two looks.
	if after := e.do(t, "GET", "/v1/projects/tree/items", nil); !bytes.Equal(before.body, after.body) {
		t.Errorf("reading the tree changed the items:\n%s\n%s", before.body, after.body)
	}
	// A file of the worktree does wait meanwhile, so the looks were made; the merged docs do not.
	writeFile(t, f.doc("notes.md"), []byte("# Notes\n"))
	f.waits(t, f.docItem("notes.md"))
	if items := e.items(t, "tree"); len(items) != 1 {
		t.Errorf("a file of the main checkout waits for master: %+v", items)
	}
}

// TestDocsE2ECompiledKeptAtApproval: approve with compiled is refused (400) on a markdown item; the
// PDF master was shown beside a latex item is kept at its approval and served by
// file?compiled=1&base=1 after a rebuild; no answer carries the kept PDF's blob.
func TestDocsE2ECompiledKeptAtApproval(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "kept")
	pdf := append(append([]byte{}, rgContractPDF...), []byte("% first\n")...)
	writeFile(t, f.doc("paper/main.pdf"), pdf)
	writeFile(t, f.doc("paper/main.tex"), []byte("\\documentclass{article}\n"))
	writeFile(t, f.doc("a.md"), []byte("a\n"))
	tex, md := f.docItem("paper/main.tex"), f.docItem("a.md")
	f.waits(t, tex, md)
	file := "/v1/projects/kept/file?item=" + url.QueryEscape(tex)

	// Never approved, and what it is compared with holds no PDF: none is kept.
	if r := e.do(t, "GET", file+"&compiled=1&base=1", nil); r.status != 404 || !strings.Contains(string(r.body), "never approved") {
		t.Errorf("the kept PDF of a source never approved: HTTP %d %s", r.status, r.body)
	}
	shown := e.do(t, "GET", file+"&compiled=1", nil).header.Get("X-Hub-Hash")
	if shown != f.hash(t, "openspec/paper/main.pdf") {
		t.Fatalf("the compiled PDF's hash is %q", shown)
	}
	mdIt := e.item(t, "kept", md)
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"item": md, "hash": mdIt.Hash, "compiled": shown}); r.status != 400 {
		t.Errorf("compiled on a markdown item: HTTP %d %s, want 400", r.status, r.body)
	}
	if it := e.item(t, "kept", md); it == nil || it.State != "needs_review" {
		t.Errorf("the refused approval changed the markdown item: %+v", it)
	}
	// In a list too, and the list is all or nothing: the latex item beside it stays as it was.
	it := e.item(t, "kept", tex)
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"items": []map[string]any{
		{"item": tex, "hash": it.Hash, "compiled": shown}, {"item": md, "hash": mdIt.Hash, "compiled": shown}}}); r.status != 400 || !strings.Contains(string(r.body), md) {
		t.Errorf("compiled on a markdown item of a list: HTTP %d %s, want 400 naming it", r.status, r.body)
	}
	if got := e.item(t, "kept", tex); got == nil || got.State != "needs_review" {
		t.Errorf("a refused list approved one of its items: %+v", got)
	}
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"item": tex, "hash": it.Hash, "compiled": shown}); r.status != 200 {
		t.Fatalf("approve with compiled: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"item": md, "hash": mdIt.Hash}); r.status != 200 {
		t.Fatalf("approve a.md: HTTP %d %s", r.status, r.body)
	}
	// The PDF is kept in git as the base is: a blob alive by the hub's own ref.
	if !RgRobustHasRef(hubRefs(t, f.repo), shown) {
		t.Errorf("the kept PDF has no ref: %v", hubRefs(t, f.repo))
	}
	writeFile(t, f.doc("paper/main.pdf"), append(append([]byte{}, rgContractPDF...), []byte("% rebuilt\n")...))
	r := e.do(t, "GET", file+"&compiled=1&base=1", nil)
	if r.status != 200 || !bytes.Equal(r.body, pdf) || r.header.Get("Content-Type") != "application/pdf" ||
		r.header.Get("X-Hub-Hash") != shown || r.header.Get("X-Hub-Base") != "approved" || r.header.Get("Content-Security-Policy") != "sandbox" {
		t.Errorf("the kept PDF: HTTP %d, %d bytes, %v", r.status, len(r.body), r.header)
	}
	// As it is now, it is the rebuilt one.
	if r := e.do(t, "GET", file+"&compiled=1", nil); r.status != 200 || r.header.Get("X-Hub-Hash") == shown {
		t.Errorf("the compiled PDF after a rebuild: HTTP %d, hash %q", r.status, r.header.Get("X-Hub-Hash"))
	}
	if r := e.do(t, "GET", "/v1/projects/kept/file?item="+url.QueryEscape(md)+"&compiled=1&base=1", nil); r.status != 400 {
		t.Errorf("compiled and base on a markdown item: HTTP %d %s", r.status, r.body)
	}
	// A latex item with no PDF beside it is approved with compiled "none": none is kept.
	writeFile(t, f.doc("notes/n.tex"), []byte("\\section{N}\n"))
	bare := f.docItem("notes/n.tex")
	f.waits(t, bare)
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"item": bare, "hash": f.hash(t, "openspec/notes/n.tex"), "compiled": "none"}); r.status != 200 {
		t.Fatalf("approve with compiled none: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/kept/file?item="+url.QueryEscape(bare)+"&compiled=1&base=1", nil); r.status != 404 {
		t.Errorf("the kept PDF of a source approved with none: HTTP %d %s, want 404", r.status, r.body)
	}
	// No answer carries the kept PDF's blob.
	for _, path := range []string{"/v1/projects/kept/items", "/v1/projects/kept/worktrees/w1"} {
		items := e.do(t, "GET", path, nil)
		if strings.Contains(string(items.body), `"compiled"`) || strings.Contains(string(items.body), shown) {
			t.Errorf("GET %s carries the kept PDF: %s", path, items.body)
		}
	}
	var raw []map[string]any
	// The three approved, and the paper's PDF standing open for comments.
	if err := json.Unmarshal(e.do(t, "GET", "/v1/projects/kept/items", nil).body, &raw); err != nil || len(raw) != 4 {
		t.Fatalf("the items: %v %v", raw, err)
	}
}
