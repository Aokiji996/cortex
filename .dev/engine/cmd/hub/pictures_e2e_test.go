package main

// End-to-end tests of pictures: a picture in review is served as its own type, inert and never
// kept by the browser, now and as master approved it; doc serves one too. Every top-level name
// starts with picE2E or TestPicturesE2E.

import (
	"bytes"
	"net/url"
	"strings"
	"testing"
)

var picE2EPNG = append([]byte("\x89PNG\r\n\x1a\n"), 0, 0, 0, 13, 'I', 'H', 'D', 'R', 9, 9)

func TestPicturesE2EServedInert(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "pic")
	writeFile(t, f.doc("figures/chart.png"), picE2EPNG)
	// A text file named like a picture is no picture: its first bytes say so.
	writeFile(t, f.doc("figures/fake.png"), []byte("no picture\n"))
	chart, fake := f.docItem("figures/chart.png"), f.docItem("figures/fake.png")
	f.waits(t, chart, fake)
	if it := e.item(t, "pic", chart); it.Kind != "image" {
		t.Fatalf("the picture waits as %+v, want kind image", it)
	}
	if it := e.item(t, "pic", fake); it.Kind != "text" {
		t.Errorf("the text file named .png waits as %+v, want kind text", it)
	}
	inert := func(what string, r httpResp) {
		t.Helper()
		h := r.header
		if r.status != 200 || !bytes.Equal(r.body, picE2EPNG) || h.Get("Content-Type") != "image/png" || h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Content-Security-Policy") != "sandbox" || h.Get("Cache-Control") != "no-store" {
			t.Errorf("%s: HTTP %d %v", what, r.status, h)
		}
	}
	file := "/v1/projects/pic/file?item=" + url.QueryEscape(chart)
	r := e.do(t, "GET", file, nil)
	inert("the picture in review", r)
	hash := r.header.Get("X-Hub-Hash")
	if hash != f.hash(t, "openspec/figures/chart.png") {
		t.Errorf("the picture's hash is %q", hash)
	}
	// The text file named .png is sent as text, never as a picture.
	if r := e.do(t, "GET", "/v1/projects/pic/file?item="+url.QueryEscape(fake), nil); r.status != 200 || r.header.Get("Content-Type") != "text/plain; charset=utf-8" ||
		r.header.Get("Content-Security-Policy") != "sandbox" {
		t.Errorf("the text file named .png: HTTP %d %v", r.status, r.header)
	}
	if r := e.do(t, "POST", "/v1/projects/pic/approve", map[string]any{"item": chart, "hash": hash}); r.status != 200 {
		t.Fatalf("approve the picture: HTTP %d %s", r.status, r.body)
	}
	r = e.do(t, "GET", file+"&base=1", nil)
	inert("the approved picture", r)
	if r.header.Get("X-Hub-Base") != "approved" || r.header.Get("X-Hub-Hash") != hash {
		t.Errorf("base=1 of the approved picture says %q with hash %q", r.header.Get("X-Hub-Base"), r.header.Get("X-Hub-Hash"))
	}
	inert("doc of the picture", e.do(t, "GET", "/v1/projects/pic/doc?worktree=w1&path="+url.QueryEscape("figures/chart.png"), nil))
	// The picture lies in the worktree alone: what is merged does not hold it.
	if r := e.do(t, "GET", "/v1/projects/pic/doc?path="+url.QueryEscape("figures/chart.png"), nil); r.status != 404 {
		t.Errorf("doc of a picture of the worktree, without worktree: HTTP %d %s, want 404", r.status, r.body)
	}

	// An agent's mark of it as a picture is refused in words: a file's kind is what its ending and
	// its first bytes say.
	f.hold(t)
	out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/figures/fake.png", "kind": "image", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/figures/fake.png is reviewed as text") || !strings.Contains(out.Text, "its first bytes") ||
		!strings.Contains(out.Text, "not as image") {
		t.Errorf("a text named .png put in review as image: %+v", out)
	}
	if it := e.item(t, "pic", fake); it == nil || it.Kind != "text" || it.Marked || it.By != "" {
		t.Errorf("the refused mark changed the item: %+v", it)
	}
	// With no kind it is put in review as what it is, and the real picture as a picture.
	f.mark(t, "openspec/figures/fake.png")
	if it := e.item(t, "pic", fake); it == nil || it.Kind != "text" || !it.Marked || it.By != "cc" {
		t.Errorf("the text file named .png, marked: %+v", it)
	}
	writeFile(t, f.doc("figures/chart.png"), append(append([]byte{}, picE2EPNG...), 7))
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/figures/chart.png", "kind": "image", "need": true})
	if it := e.item(t, "pic", chart); it == nil || it.Kind != "image" || it.State != "needs_review" || !it.Marked || it.By != "cc" || it.Last != "approved" {
		t.Errorf("the changed picture, marked: %+v", it)
	}
	// The one master approved is still served beside it.
	inert("the approved picture beside the changed one", e.do(t, "GET", file+"&base=1", nil))
}
