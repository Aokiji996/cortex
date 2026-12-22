package main

// End-to-end tests of the fixes to the additions, over HTTP and MCP against the real program: the
// page's own folder, a one-comment body with comments null, and a picture link to another place.

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hub/internal/sys"
)

// TestAddFixE2EPageServesNoLinkOrListing: the page's own files are served from its folder only:
// a link that leads out of it and a folder with no index.html are 404, with the page's headers.
// A folder given through a link of its own is served as it is.
func TestAddFixE2EPageServesNoLinkOrListing(t *testing.T) {
	t.Parallel()
	base := t.TempDir()
	ui := filepath.Join(base, "dist")
	writeFile(t, filepath.Join(ui, "index.html"), []byte("<!doctype html><title>hub</title>"))
	writeFile(t, filepath.Join(ui, "assets", "app.js"), []byte("console.log('page')\n"))
	writeFile(t, filepath.Join(ui, "pdfjs", "pdf.worker.mjs"), []byte("// the worker\n"))
	writeFile(t, filepath.Join(ui, "docs", "index.html"), []byte("<!doctype html><title>docs</title>"))
	outside := t.TempDir()
	writeFile(t, filepath.Join(outside, "secret.txt"), []byte("outside the ui folder"))
	for link, target := range map[string]string{
		"leak.txt":       filepath.Join(outside, "secret.txt"),
		"out":            outside,
		"inner.js":       filepath.Join(ui, "assets", "app.js"),
		"assets/same.js": "app.js",
	} {
		if err := os.Symlink(target, filepath.Join(ui, filepath.FromSlash(link))); err != nil {
			t.Fatal(err)
		}
	}
	given := filepath.Join(base, "current") // the folder named through a link, as a deployment may
	if err := os.Symlink(ui, given); err != nil {
		t.Fatal(err)
	}
	e := addStartEngine(t, "--ui", given)

	cases := []struct {
		path   string
		status int
		body   string
	}{
		{"/", 200, "<!doctype html><title>hub</title>"},
		{"/assets/app.js", 200, "console.log('page')\n"},
		{"/pdfjs/pdf.worker.mjs", 200, "// the worker\n"},
		{"/inner.js", 200, "console.log('page')\n"},
		{"/assets/same.js", 200, "console.log('page')\n"},
		{"/docs/", 200, "<!doctype html><title>docs</title>"},
		{"/leak.txt", 404, ""},
		{"/out/secret.txt", 404, ""},
		{"/out/", 404, ""},
		{"/pdfjs/", 404, ""},
		{"/assets/", 404, ""},
		{"/assets", 404, ""},
	}
	for _, c := range cases {
		r := addGet(t, "GET", e.url+c.path)
		if r.status != c.status {
			t.Errorf("GET %s: HTTP %d %q, want %d", c.path, r.status, r.body, c.status)
			continue
		}
		if c.body != "" && string(r.body) != c.body {
			t.Errorf("GET %s answered %q, want %q", c.path, r.body, c.body)
		}
		if strings.Contains(string(r.body), "outside the ui folder") || strings.Contains(string(r.body), "<a href=") {
			t.Errorf("GET %s showed %q", c.path, r.body)
		}
		if r.header.Get("X-Frame-Options") != "DENY" || r.header.Get("Cache-Control") != "no-cache" {
			t.Errorf("GET %s: the page's headers are missing: %v", c.path, r.header)
		}
	}
}

// TestAddFixE2ECommentsNullIsOneComment: a one-comment body that also carries comments: null is
// one comment, as before the round of comments came. The item is a changed file no agent marked,
// of a worktree nobody holds: what master sent is kept for the agent that takes it.
func TestAddFixE2ECommentsNullIsOneComment(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "cnull")
	writeFile(t, f.doc("a.md"), []byte("alpha\nbeta\n"))
	item := f.docItem("a.md")
	hash := f.hash(t, "openspec/a.md")
	f.waits(t, item)
	anchor := map[string]any{"lines": []int{2, 2}, "quote": "beta"}
	for _, c := range []struct {
		body map[string]any
		want string
	}{
		{map[string]any{"item": item, "hash": hash, "text": "why beta", "comments": nil}, "why beta"},
		{map[string]any{"item": item, "hash": hash, "anchor": anchor, "text": "and here", "comments": nil}, "and here"},
		{map[string]any{"item": item, "hash": hash, "comments": nil}, "rejected"},
	} {
		r := e.do(t, "POST", "/v1/projects/cnull/comments", c.body)
		if r.status != 201 {
			t.Fatalf("POST comments %v: HTTP %d %s, want 201", c.body, r.status, r.body)
		}
		var got itemT
		r.decode(t, &got)
		if n := len(got.Comments); n == 0 || got.Comments[n-1].Text != c.want || got.State != "commented" {
			t.Errorf("POST comments %v answered %+v, want a last comment %q", c.body, got, c.want)
		}
	}
	// Both forms in one body are still refused.
	r := e.do(t, "POST", "/v1/projects/cnull/comments", map[string]any{"item": item, "hash": hash, "text": "x",
		"comments": []map[string]any{{"text": "y"}}})
	if r.status != 400 {
		t.Errorf("a body with text and a list of comments: HTTP %d %s, want 400", r.status, r.body)
	}
	if it := e.item(t, "cnull", item); it == nil || len(it.Comments) != 3 {
		t.Errorf("after the three comments and the refused body the item holds %+v", it)
	}
	// Nobody holds the worktree: the three comments wait, unread, for the agent that takes it.
	if w := f.worktree(t, "w1"); w.Holder != nil || w.Unread != 3 || w.Commented != 1 {
		t.Fatalf("the worktree nobody holds after master's comments: %+v, want 3 unread", w)
	}
	if tk := f.hold(t); tk.Unread != 3 || tk.Replaced != nil {
		t.Fatalf("the take of the worktree answered %+v, want 3 things to read", tk)
	}
	rd := f.read(t)
	if len(rd.Comments) != 1 || len(rd.Comments[0].Comments) != 3 || rd.Comments[0].Comments[1].Text != "and here" {
		t.Fatalf("the read of the agent that took the worktree: %+v, want the three comments", rd.Comments)
	}
	var a map[string]any
	if json.Unmarshal(rd.Comments[0].Comments[1].Anchor, &a) != nil || a["quote"] != "beta" || len(rd.Comments[0].Comments[0].Anchor) != 0 {
		t.Errorf("the anchors as read: %s and %s", rd.Comments[0].Comments[0].Anchor, rd.Comments[0].Comments[1].Anchor)
	}
}

// TestAddFixE2EAssetRefusesAnotherPlace: a picture link with a URL scheme or to //host is 404,
// also where a file lies at the place the link would reach as a path.
func TestAddFixE2EAssetRefusesAnotherPlace(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "farpics")
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
	for _, rel := range []string{"notes/http:/example.com/a.png", "notes/https:/example.com/a.png", "notes/x:a.png", "h/a.png"} {
		if sys.Windows && strings.Contains(rel, ":") {
			continue // no such name there: the links below are refused all the same
		}
		writeFile(t, f.doc(rel), png)
	}
	writeFile(t, f.doc("notes/plan.md"), []byte("![a](http://example.com/a.png) ![b](//h/a.png)\n"))
	item := f.docItem("notes/plan.md")
	f.waits(t, item)
	asset := func(link string) httpResp {
		t.Helper()
		return e.do(t, "GET", "/v1/projects/farpics/asset?item="+url.QueryEscape(item)+"&path="+url.QueryEscape(link), nil)
	}
	if r := asset("/h/a.png"); r.status != 200 || string(r.body) != string(png) {
		t.Fatalf("a plain link to a picture that is there: HTTP %d, want 200", r.status)
	}
	if r := asset("x%3Aa.png"); r.status != 404 {
		t.Errorf("a link whose escaped form names a scheme: HTTP %d %s, want 404", r.status, r.body)
	}
	for _, link := range []string{"http://example.com/a.png", "https://example.com/a.png", "x:a.png", "//h/a.png", "///h/a.png"} {
		if r := asset(link); r.status != 404 {
			t.Errorf("GET asset %q: HTTP %d %s, want 404", link, r.status, r.body)
		}
	}
}
