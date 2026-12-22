package core

// Tests of the additions: the settings Notify needs, the base and the pictures served, a round of
// comments, the item in items.changed, the look at files on disk, the next line of take and read,
// a call that names no project, and a holder's place over a restart.

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ---- 5: whether Notify can send ----

// addChannel is a channel that says which setting it lacks.
type addChannel struct{ missing string }

func (c *addChannel) Name() string                       { return "add" }
func (c *addChannel) Send(context.Context, string) error { return nil }
func (c *addChannel) Missing() string                    { return c.missing }

func TestAddNotifyStateAndWorkspace(t *testing.T) {
	ws := filepath.Join(t.TempDir(), "ws")
	off := fxOpen(t, Config{Workspace: ws})
	if got := off.NotifyState(); got != "off" {
		t.Errorf("a hub with no Notify says %q, want off", got)
	}
	if got := off.Workspace(); got != ws {
		t.Errorf("Workspace() = %q, want %q", got, ws)
	}

	ch := &addChannel{}
	e := fxOpen(t, Config{Notify: NewNotifier(time.Hour, ch, nil)})
	if got := e.NotifyState(); got != "ready" {
		t.Errorf("a channel that lacks nothing says %q, want ready", got)
	}
	ch.missing = "QQBOT_CLIENT_SECRET"
	if got := e.NotifyState(); got != "not ready: QQBOT_CLIENT_SECRET not set" {
		t.Errorf("a channel that lacks a setting says %q, want it named", got)
	}
	// A channel that cannot say what it lacks counts as ready.
	plain := fxOpen(t, Config{Notify: NewNotifier(time.Hour, &dlvChannel{}, nil)})
	if got := plain.NotifyState(); got != "ready" {
		t.Errorf("a channel with no settings to check says %q, want ready", got)
	}
}

// ---- 7: the bytes master last approved ----

func TestAddBaseFile(t *testing.T) {
	f := apvSetup(t)
	e, a := f.e, f.doc("a.md")
	// A file master never approved is compared with the file where its worktree started: a new
	// file has none there.
	_, err := e.Serve(f.p.ID, a, false, true)
	addWantWords(t, "the base of a new item never approved", err, http.StatusNotFound, "is new")

	// Bytes that a trim or a text filter would change: they come back as they were approved.
	const approved = "one\r\ntwo  \n\n\n"
	f.write(apvDoc, approved)
	apvApprove(t, f, apvDoc)
	f.write(apvDoc, "changed since\n")

	s, err := e.Serve(f.p.ID, a, false, true)
	if err != nil {
		t.Fatalf("Serve base: %v", err)
	}
	it := apvItem(t, f, a)
	if string(s.Content) != approved || s.Hash != it.Base || s.Hash == "" || s.Kind != "markdown" || s.Stale {
		t.Errorf("the base answered %q hash %s kind %s, want the approved bytes with base %s", s.Content, s.Hash, s.Kind, it.Base)
	}
	now, err := e.Serve(f.p.ID, a, false, false)
	if err != nil || string(now.Content) != "changed since\n" || now.Hash == s.Hash {
		t.Errorf("the file as it is now answered %+v, %v", now, err)
	}
	if rvCount(t, e, `SELECT count(*) FROM reviews WHERE state = 'approved'`) != 1 {
		t.Errorf("reading the base changed the item's state")
	}

	_, err = e.Serve(f.p.ID, a, true, true)
	addWantWords(t, "base together with compiled", err, http.StatusBadRequest, "compiled", "base")
	_, err = e.Serve(f.p.ID, f.doc("nope.md"), false, true)
	dlvWantStatus(t, "the base of an item not in review", err, http.StatusNotFound)
	if _, err := e.Review(f.agent, f.item("the demo"), "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	_, err = e.Serve(f.p.ID, f.item("the demo"), false, true)
	dlvWantStatus(t, "the base of an outer thing", err, http.StatusBadRequest)

	// A base whose blob is gone from the repository is refused in words, never answered wrong.
	if _, err := rvGitTry(f.p.Repo, "update-ref", "-d", "refs/hub/approved/"+it.Base); err != nil {
		t.Fatal(err)
	}
	_, err = e.Serve(f.p.ID, a, false, true)
	addWantWords(t, "a base that is gone from the repository", err, http.StatusBadRequest, "cannot be read")
}

// TestAddBaseFileOfWorktree: the base of a file of any worktree is read from the project's
// repository itself, whose refs every worktree shares.
func TestAddBaseFileOfWorktree(t *testing.T) {
	f := newFx(t)
	feat := sndOther(t, f, "feat")
	item := feat.item("src/x.go")
	feat.write("src/x.go", "package x\n")
	feat.mark("src/x.go")
	if _, err := f.e.Approve(f.p.ID, item, feat.hash("src/x.go")); err != nil {
		t.Fatalf("Approve: %v", err)
	}
	feat.write("src/x.go", "package x\n\nvar y = 1\n")
	s, err := f.e.Serve(f.p.ID, item, false, true)
	if err != nil || string(s.Content) != "package x\n" || s.Kind != "code" {
		t.Fatalf("the base of a worktree's file answered %+v, %v", s, err)
	}
}

// ---- 8: a compiled PDF older than its source ----

func TestAddCompiledStale(t *testing.T) {
	f := apvSetup(t)
	e, item := f.e, f.doc("paper/main.tex")
	tex, pdf := filepath.Join(f.docs, "paper", "main.tex"), filepath.Join(f.docs, "paper", "main.pdf")
	rvWrite(t, tex, "\\documentclass{article}\n")
	rvWriteBytes(t, pdf, rvPDF(true))
	f.mark("openspec/paper/main.tex")
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	stale := func(texAt, pdfAt time.Time) bool {
		t.Helper()
		if err := os.Chtimes(tex, texAt, texAt); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(pdf, pdfAt, pdfAt); err != nil {
			t.Fatal(err)
		}
		s, err := e.Serve(f.p.ID, item, true, false)
		if err != nil || s.Kind != "pdf" || len(s.Content) == 0 {
			t.Fatalf("the compiled PDF answered %+v, %v", s, err)
		}
		return s.Stale
	}
	if !stale(at, at.Add(-time.Minute)) {
		t.Errorf("a PDF written a minute before its source is not said stale")
	}
	if stale(at, at.Add(time.Minute)) {
		t.Errorf("a PDF written after its source is said stale")
	}
	if stale(at, at) {
		t.Errorf("a PDF as old as its source is said stale")
	}
	// The source itself is never stale, whatever the PDF's time.
	os.Chtimes(pdf, at.Add(-time.Minute), at.Add(-time.Minute))
	if s, err := e.Serve(f.p.ID, item, false, false); err != nil || s.Stale || s.Kind != "latex" {
		t.Errorf("the source answered %+v, %v", s, err)
	}
	if content, _, kind, err := e.File(f.p.ID, item, true); err != nil || kind != "pdf" || len(content) == 0 {
		t.Errorf("File with compiled answered kind %q, %v", kind, err)
	}
}

// ---- 9: a doc's pictures ----

func TestAddAsset(t *testing.T) {
	f := apvSetup(t)
	e, plan := f.e, f.doc("notes/plan.md")
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
	f.write("openspec/notes/plan.md", "![fig](figs/a.png)\n")
	f.mark("openspec/notes/plan.md")
	rvWriteBytes(t, filepath.Join(f.docs, "notes", "figs", "a.png"), png)
	rvWriteBytes(t, filepath.Join(f.docs, "notes", "figs", "my pic.JPG"), []byte("jpg bytes"))
	rvWriteBytes(t, filepath.Join(f.docs, "notes", "100%.gif"), []byte("gif bytes"))
	rvWriteBytes(t, filepath.Join(f.docs, "top.svg"), []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"))
	rvWriteBytes(t, filepath.Join(f.docs, "shared", "b.webp"), []byte("webp bytes"))
	rvWriteBytes(t, filepath.Join(f.docs, "shared", "c.jpeg"), []byte("jpeg bytes"))
	rvWrite(t, filepath.Join(f.docs, "notes", "secret.txt"), "no picture\n")
	rvWrite(t, filepath.Join(f.docs, "notes", "other.md"), "another doc\n")
	// A picture of the worktree that lies outside its openspec folder.
	rvWriteBytes(t, filepath.Join(f.dir, "assets", "logo.png"), []byte("logo bytes"))
	// Pictures hidden by a dot, under openspec and at the worktree's top.
	rvWriteBytes(t, filepath.Join(f.docs, ".obsidian", "x.png"), png)
	rvWriteBytes(t, filepath.Join(f.dir, ".hidden", "x.png"), png)
	outside := filepath.Join(t.TempDir(), "out.png")
	rvWriteBytes(t, outside, []byte("outside the worktree"))
	rvWriteBytes(t, filepath.Join(filepath.Dir(f.dir), "sibling.png"), []byte("beside the worktree's folder"))
	if err := os.Symlink(outside, filepath.Join(f.docs, "notes", "leak.png")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(f.docs, "top.svg"), filepath.Join(f.docs, "notes", "inside.svg")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(f.docs, "notes", "dir.png"), 0o755); err != nil {
		t.Fatal(err)
	}

	served := []struct{ link, ctype, content string }{
		{"figs/a.png", "image/png", string(png)},
		{"./figs/a.png", "image/png", string(png)},
		{"figs/../figs/a.png", "image/png", string(png)},
		{"figs/a.png?raw=true", "image/png", string(png)},
		{"figs/a.png#top", "image/png", string(png)},
		{"figs/my%20pic.JPG", "image/jpeg", "jpg bytes"},
		{"figs/my pic.JPG", "image/jpeg", "jpg bytes"},
		{"100%.gif", "image/gif", "gif bytes"},
		{"../top.svg", "image/svg+xml", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"},
		{"/top.svg", "image/svg+xml", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"},
		{"/shared/b.webp", "image/webp", "webp bytes"},
		{"../shared/c.jpeg", "image/jpeg", "jpeg bytes"},
		{"inside.svg", "image/svg+xml", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"},
		{"../../assets/logo.png", "image/png", "logo bytes"}, // inside the worktree
	}
	for _, c := range served {
		content, ctype, err := e.Asset(f.p.ID, "", plan, c.link)
		if err != nil || string(content) != c.content || ctype != c.ctype {
			t.Errorf("Asset(%q) answered %q as %q, %v; want %q as %q", c.link, content, ctype, err, c.content, c.ctype)
		}
	}

	refused := []string{
		"", "figs/none.png", "secret.txt", "other.md", "figs", "dir.png",
		"../../../sibling.png", "../../../../../../etc/passwd", "/../sibling.png", "..", ".",
		"leak.png", outside, "../.obsidian/x.png", "/.obsidian/x.png", "../../.hidden/x.png", "../../.git/x.png", "/.git/x.png",
		"http://example.com/a.png", "https://example.com/a.png", "file:///etc/passwd.png", "data:image/png;base64,AAAA",
		"//example.com/a.png", "javascript:alert(1).png", "figs/a.png\x00.txt", "figs/a.png\n",
		"?figs/a.png", "#figs/a.png", "figs/a.png%2F..%2F..%2Fsecret.txt",
	}
	for _, link := range refused {
		_, _, err := e.Asset(f.p.ID, "", plan, link)
		dlvWantStatus(t, "Asset("+link+")", err, http.StatusNotFound)
	}

	// A markdown doc of the worktree's openspec folder that is not in review has its pictures too
	// (as tree lists it, by its path from that folder); a text file that is no markdown doc has
	// none.
	if content, _, err := e.Asset(f.p.ID, f.wt, "notes/other.md", "figs/a.png"); err != nil || string(content) != string(png) {
		t.Errorf("the picture of a markdown doc that is not in review answered %q, %v", content, err)
	}
	_, _, err := e.Asset(f.p.ID, f.wt, "notes/secret.txt", "figs/a.png")
	dlvWantStatus(t, "the picture of a text file that is not in review", err, http.StatusNotFound)
	_, _, err = e.Asset("nope", "", plan, "figs/a.png")
	dlvWantStatus(t, "the picture of a project that is not there", err, http.StatusNotFound)
	f.write("openspec/notes/paper.tex", "\\documentclass{article}\n")
	f.mark("openspec/notes/paper.tex")
	_, _, err = e.Asset(f.p.ID, "", f.doc("notes/paper.tex"), "figs/a.png")
	dlvWantStatus(t, "the picture of a latex item", err, http.StatusNotFound)
	if _, err := e.Review(f.agent, f.item("the demo"), "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	_, _, err = e.Asset(f.p.ID, "", f.item("the demo"), "figs/a.png")
	dlvWantStatus(t, "the picture of an outer thing", err, http.StatusNotFound)

	// A picture too large to be looked at is not served.
	big := filepath.Join(f.docs, "notes", "big.png")
	rvWriteBytes(t, big, nil)
	if err := os.Truncate(big, MaxFile+1); err != nil {
		t.Fatal(err)
	}
	_, _, err = e.Asset(f.p.ID, "", plan, "big.png")
	dlvWantStatus(t, "a picture larger than the most that is read", err, http.StatusNotFound)

	// Nothing of this wrote to the store.
	if n := rvCount(t, e, `SELECT count(*) FROM reviews`); n != 4 {
		t.Errorf("the store holds %d rows after the pictures, want the 4 put in review", n)
	}
	if it := apvItem(t, f, plan); it.State != "needs_review" || len(it.Comments) != 0 {
		t.Errorf("serving pictures changed the item: %+v", it)
	}
}

// ---- 11: a round of comments ----

func TestAddCommentsRound(t *testing.T) {
	f := apvSetup(t)
	e, a := f.e, f.doc("a.md")
	hash := f.hash(apvDoc)
	events := addEvents(t, e)

	round := []CommentIn{
		{Anchor: json.RawMessage(`{"lines":[1,1],"quote":"one"}`), Text: " first "},
		{Text: "second, on the whole doc"},
		{Anchor: json.RawMessage(`null`), Text: ""},
	}
	it, err := e.Comments(f.p.ID, a, hash, round)
	if err != nil {
		t.Fatalf("Comments: %v", err)
	}
	if it.State != "commented" || len(it.Comments) != 3 {
		t.Fatalf("after a round of three the item is %+v", it)
	}
	if it.Comments[0].Text != "first" || string(it.Comments[0].Anchor) != `{"lines":[1,1],"quote":"one"}` ||
		it.Comments[1].Text != "second, on the whole doc" || it.Comments[1].Anchor != nil ||
		it.Comments[2].Text != "rejected" || it.Comments[2].Anchor != nil {
		t.Errorf("the round was kept as %+v", it.Comments)
	}
	if it.Comments[0].At != it.Comments[2].At || it.At != it.Comments[0].At {
		t.Errorf("a round is one moment: comments at %s and %s, the item at %s", it.Comments[0].At, it.Comments[2].At, it.At)
	}
	// One items.changed.
	evs := addDrain(events)
	if n := len(addItemEvents(t, evs)); n != 1 {
		t.Errorf("a round of three sent %d items.changed, want 1 (events %+v)", n, evs)
	}
	// The round reaches the holder whole, each comment as it is kept. (Woken once: the wake's.)
	r := sndTold(t, f, "the round of three", 3, 0, 0)
	if len(r.Comments) != 1 || r.Comments[0].Item != a || r.Comments[0].Kind != "markdown" || r.Comments[0].State != "commented" {
		t.Fatalf("the holder's read of the round: %+v", r.Comments)
	}
	for i, c := range r.Comments[0].Comments {
		if c.Kind != "comment" || c.Text != it.Comments[i].Text || string(c.Anchor) != string(it.Comments[i].Anchor) || c.ID != it.Comments[i].ID || c.At != it.Comments[i].At {
			t.Errorf("comment %d reads %+v, the item keeps %+v", i+1, c, it.Comments[i])
		}
	}
	// The read tells the item once more, its comments now read.
	read := addItemEvents(t, addDrain(events))
	if len(read) != 1 || read[0]["item"] != a {
		t.Fatalf("the holder's read sent %d items.changed, want 1 for a.md: %v", len(read), read)
	}
	if review, _ := read[0]["review"].(map[string]any); review == nil || len(review["comments"].([]any)) != 3 {
		t.Errorf("the item told after the read: %v", read[0])
	} else {
		for i, c := range review["comments"].([]any) {
			if c.(map[string]any)["read"] != true {
				t.Errorf("the item told after the read carries comment %d as not read", i+1)
			}
		}
	}

	// A round is written whole or not at all.
	before := rvCount(t, e, `SELECT count(*) FROM comments`)
	bad := []struct {
		what   string
		round  []CommentIn
		hash   string
		status int
		word   string
	}{
		{"an empty round", []CommentIn{}, hash, http.StatusBadRequest, "at least one"},
		{"no round", nil, hash, http.StatusBadRequest, "at least one"},
		{"a round of 201", make([]CommentIn, MaxRound+1), hash, http.StatusBadRequest, "at most 200"},
		{"an anchor that is no object", []CommentIn{{Text: "ok"}, {Anchor: json.RawMessage(`[1,2]`), Text: "bad"}}, hash, http.StatusBadRequest, "comment 2: anchor is a JSON object"},
		{"an anchor that is no JSON", []CommentIn{{Anchor: json.RawMessage(`{`), Text: "bad"}, {Text: "ok"}}, hash, http.StatusBadRequest, "comment 1"},
		{"a hash that is no longer the file's", []CommentIn{{Text: "ok"}, {Text: "ok too"}}, strings.Repeat("0", 40), http.StatusConflict, "changed"},
		{"no hash", []CommentIn{{Text: "ok"}}, "", http.StatusBadRequest, "hash"},
	}
	for _, c := range bad {
		_, err := e.Comments(f.p.ID, a, c.hash, c.round)
		addWantWords(t, c.what, err, c.status, c.word)
	}
	if after := rvCount(t, e, `SELECT count(*) FROM comments`); after != before {
		t.Errorf("refused rounds wrote %d comments", after-before)
	}
	if n := len(addItemEvents(t, addDrain(events))); n != 0 {
		t.Errorf("refused rounds sent %d items.changed", n)
	}

	// A round of exactly 200 is taken.
	full := make([]CommentIn, MaxRound)
	for i := range full {
		full[i].Text = "c"
	}
	if it, err := e.Comments(f.p.ID, a, hash, full); err != nil || len(it.Comments) != 3+MaxRound {
		t.Errorf("a round of %d: %v", MaxRound, err)
	}
	// The item holds the round read before and this one; this one alone is unread.
	sndUnread(t, f, "a round after a round that was read", MaxRound)

	// An outer thing takes a round with no anchors only.
	demo := f.item("the demo")
	if _, err := e.Review(f.agent, demo, "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	_, err = e.Comments(f.p.ID, demo, "", []CommentIn{{Text: "whole"}, {Anchor: json.RawMessage(`{"lines":[1,1]}`), Text: "anchored"}})
	addWantWords(t, "an anchor on an outer thing", err, http.StatusBadRequest, "comment 2", "outer")
	if it, err := e.Comments(f.p.ID, demo, "", []CommentIn{{Text: "whole"}, {Text: ""}}); err != nil || len(it.Comments) != 2 || it.State != "commented" {
		t.Errorf("a round on an outer thing: %+v, %v", it, err)
	}

	// One comment still works as it did, and says its refusals in the same words.
	b := f.doc("b.md")
	f.write("openspec/b.md", "two\n")
	f.mark("openspec/b.md")
	_, err = e.Comment(f.p.ID, b, json.RawMessage(`"x"`), "bad", f.hash("openspec/b.md"))
	if err == nil || err.Error() != "anchor is a JSON object" {
		t.Errorf("one comment with a bad anchor: %v", err)
	}
	if it, err := e.Comment(f.p.ID, b, nil, "", f.hash("openspec/b.md")); err != nil || len(it.Comments) != 1 || it.Comments[0].Text != "rejected" {
		t.Errorf("a quick reject: %+v, %v", it, err)
	}
}

// ---- 12: items.changed carries the item ----

func TestAddItemsChangedCarriesTheItem(t *testing.T) {
	f := apvSetup(t)
	e, b := f.e, f.doc("b.md")
	// b.md stands in what it is compared with, so that its agent may take it out of review at the
	// end: master then has nothing to decide on it.
	f.write("openspec/b.md", "two\n")
	f.merge()
	f.look()
	events := addEvents(t, e)
	last := func(what string) map[string]any {
		t.Helper()
		evs := addItemEvents(t, addDrain(events))
		if len(evs) != 1 {
			t.Fatalf("%s sent %d items.changed, want 1", what, len(evs))
		}
		if evs[0]["project"] != f.p.ID {
			t.Errorf("%s: the event names project %v", what, evs[0]["project"])
		}
		return evs[0]
	}
	// same compares the event's item with the item as the list of items answers it.
	same := func(what string, ev map[string]any, item string) map[string]any {
		t.Helper()
		review, ok := ev["review"].(map[string]any)
		if !ok {
			t.Fatalf("%s: the event carries review %v, want the item", what, ev["review"])
		}
		items, err := e.Items(f.p.ID, "", "")
		if err != nil {
			t.Fatal(err)
		}
		for _, it := range items {
			if it.Item != item {
				continue
			}
			wantB, _ := json.Marshal(it)
			var want map[string]any
			json.Unmarshal(wantB, &want)
			got, _ := json.Marshal(review)
			wantB, _ = json.Marshal(want)
			if string(got) != string(wantB) {
				t.Errorf("%s: the event's item is\n%s\nthe list answers\n%s", what, got, wantB)
			}
			return review
		}
		t.Fatalf("%s: %s is not listed", what, item)
		return nil
	}

	f.mark("openspec/b.md")
	r := same("review", last("review"), b)
	hash := f.hash("openspec/b.md")
	if r["hash"] != hash || r["state"] != "needs_review" {
		t.Errorf("the event after review carries hash %v state %v, want %s needs_review", r["hash"], r["state"], hash)
	}
	if cs, ok := r["comments"].([]any); !ok || len(cs) != 0 {
		t.Errorf("the event after review carries comments %v, want an empty list", r["comments"])
	}

	if _, err := e.Comment(f.p.ID, b, json.RawMessage(`{"lines":[1,1],"quote":"two"}`), "why two", hash); err != nil {
		t.Fatal(err)
	}
	r = same("comment", last("comment"), b)
	cs, _ := r["comments"].([]any)
	if len(cs) != 1 || r["hash"] != hash || r["state"] != "commented" {
		t.Fatalf("the event after a comment carries %v", r)
	}
	if c := cs[0].(map[string]any); c["text"] != "why two" || c["anchor"] == nil {
		t.Errorf("the event's comment is %v", c)
	}

	// An approval clears the comments of earlier Sends and waits for master's Send.
	if _, err := e.Approve(f.p.ID, b, hash); err != nil {
		t.Fatal(err)
	}
	r = same("approve", last("approve"), b)
	if r["state"] != "approved" || r["base"] != hash || r["hash"] != hash || len(r["comments"].([]any)) != 0 || r["held"] != true {
		t.Errorf("the event after approve carries %v", r)
	}

	// An outer thing has no hash; an item that left review has no item.
	demo := f.item("the demo")
	if _, err := e.Review(f.agent, demo, "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	r = same("an outer thing", last("an outer thing"), demo)
	if _, has := r["hash"]; has || r["open"] != "http://127.0.0.1:1/demo" {
		t.Errorf("the event of an outer thing carries %v", r)
	}
	if _, err := e.Review(f.agent, b, "", false, ""); err != nil {
		t.Fatal(err)
	}
	if ev := last("need false"); ev["review"] != nil || ev["item"] != b {
		t.Errorf("the event of an item that left review carries %v", ev)
	}
}

// ---- 13: a file that changed on disk ----

func TestAddLookTellsAFileThatChanged(t *testing.T) {
	f := apvSetup(t)
	e, a := f.e, f.doc("a.md")
	// A file that is gone for a moment is no deletion here: the hub's own grace stands.
	fxGrace(e, 10*time.Second)
	doc := filepath.Join(f.docs, "a.md")
	if _, err := e.Review(f.agent, f.item("the demo"), "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	f.write("openspec/still.md", "stays\n")
	f.mark("openspec/still.md")
	events := addEvents(t, e)

	// Nothing moved: no look sends anything.
	for i := 0; i < 3; i++ {
		f.look()
	}
	if evs := addDrain(events); len(evs) != 0 {
		t.Fatalf("looks at files that did not change sent %+v", evs)
	}

	// The file changes on disk: the next look sends the item as it is now, once.
	f.write(apvDoc, "one\nand more\n")
	f.look()
	evs := addDrain(events)
	changed := addItemEvents(t, evs)
	if len(changed) != 1 || len(evs) != 1 {
		t.Fatalf("the look after a change sent %+v, want one items.changed and nothing else", evs)
	}
	review, _ := changed[0]["review"].(map[string]any)
	if changed[0]["item"] != a || review == nil || review["hash"] != rvHash(t, doc) || review["state"] != "needs_review" {
		t.Errorf("the event of the changed file carries %v, want a.md with its hash now", changed[0])
	}
	f.look()
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("a second look at the same file sent %+v", evs)
	}
	// A change on disk gives the holder nothing to read, and a read that brings nothing tells
	// nothing. (That it wakes no holder: the wake's.)
	sndNothing(t, f, "a change on disk")
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("a read that brings nothing sent %+v", evs)
	}

	// The same size and bytes at another time (a touch) is no change; the same time and size is
	// not even read.
	st, _ := os.Stat(doc)
	later := st.ModTime().Add(2 * time.Second)
	if err := os.Chtimes(doc, later, later); err != nil {
		t.Fatal(err)
	}
	f.look()
	if n := len(addItemEvents(t, addDrain(events))); n != 0 {
		t.Errorf("a file touched without a change sent %d items.changed, want 0", n)
	}
	rvWrite(t, doc, "ONE\nAND MORE\n") // the same size
	if err := os.Chtimes(doc, later, later); err != nil {
		t.Fatal(err)
	}
	f.look()
	if n := len(addItemEvents(t, addDrain(events))); n != 0 {
		t.Errorf("a file with the size and time it had sent %d items.changed: the look hashes files", n)
	}

	// A change the hub told already (the agent put the item in review again) is not told twice.
	f.write(apvDoc, "a third text\n")
	f.mark(apvDoc)
	if n := len(addItemEvents(t, addDrain(events))); n != 1 {
		t.Fatalf("review sent %d items.changed, want 1", n)
	}
	f.look()
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("the look after a review of the changed file sent %+v", evs)
	}

	// A file that is gone for less than the grace changes nothing; when it is back as it was,
	// nothing is sent.
	content, _ := os.ReadFile(doc)
	st, _ = os.Stat(doc)
	os.Remove(doc)
	f.look()
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("the look at a file that is gone sent %+v", evs)
	}
	rvWriteBytes(t, doc, content)
	os.Chtimes(doc, st.ModTime(), st.ModTime())
	f.look()
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("a file that came back as it was sent %+v", evs)
	}
}

// TestAddLookFirstLookSendsNothing: a hub that starts on a store with items in review notes
// where their files stand, and sends items.changed only for what changes after that.
func TestAddLookFirstLookSendsNothing(t *testing.T) {
	root := t.TempDir()
	cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
	e1 := fxOpen(t, cfg)
	f := fxOn(t, e1, "look", "w1")
	f.write("openspec/a.md", "one\n")
	f.write("openspec/b.md", "two\n")
	f.mark("openspec/a.md")
	f.mark("openspec/b.md")
	e1.Close()
	// The files change while no hub runs.
	f.write("openspec/a.md", "one, changed while the hub was away\n")

	e := fxOpen(t, cfg)
	f.e = e
	events := addEvents(t, e)
	f.look()
	f.look()
	if evs := addDrain(events); len(evs) != 0 {
		t.Fatalf("the first looks after a start sent %+v", evs)
	}
	f.write("openspec/b.md", "two, changed while it runs\n")
	f.look()
	changed := addItemEvents(t, addDrain(events))
	if len(changed) != 1 || changed[0]["item"] != f.doc("b.md") {
		t.Errorf("the look after a change sent %v, want one items.changed for b.md", changed)
	}
}

// ---- 14: the next line of take and read ----

// TestAddNextOfTakeAndRead: take and read end with a line that says what to do next. There is one
// kind of agent, so the line depends on what is there alone: nothing, something to work from, or
// a settled worktree (which holders_test.go asserts).
func TestAddNextOfTakeAndRead(t *testing.T) {
	f := apvSetup(t)
	tk, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent})
	if err != nil || tk.Agent != f.agent {
		t.Fatalf("take: %+v, %v", tk, err)
	}
	for _, w := range []string{"You hold demo/w1", "read", "items"} {
		if !strings.Contains(tk.Next, w) {
			t.Errorf("take says next %q, want it to say %q", tk.Next, w)
		}
	}
	const nothing = "Nothing waits for you."
	if r := f.read(); r.Next != nothing {
		t.Errorf("an empty read says next %q, want %q", r.Next, nothing)
	}
	// With a comment there, and with a noted approval there, the line says what to do with each.
	hdSend(f, apvDoc, "more")
	withComment := f.read()
	if strings.HasPrefix(withComment.Next, "Nothing") {
		t.Errorf("a read that brings a comment says next %q", withComment.Next)
	}
	for _, w := range []string{"review need: true", "explain", "settle: true", "items"} {
		if !strings.Contains(withComment.Next, w) {
			t.Errorf("a read that brings something says next %q, want it to say %q", withComment.Next, w)
		}
	}
	if r := f.read(); r.Next != nothing {
		t.Errorf("a second read says next %q, want %q", r.Next, nothing)
	}
	f.mark(apvDoc)
	f.approve(apvDoc, "one word less")
	f.send(SendIn{})
	if r := f.read(); r.Next != withComment.Next {
		t.Errorf("a read that brings an approval says next %q, want what a read that brings a comment says", r.Next)
	}
	// A check ends with its own line.
	f.write("src/x.py", "x = 1\n")
	ck, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: "src/x.py", Hash: f.hash("src/x.py")}})
	if err != nil || !strings.Contains(ck.Next, "Checked") || !strings.Contains(ck.Next, "new check") {
		t.Errorf("a check says next %+v, %v", ck, err)
	}
}

// ---- 15: a call that names no project ----

// TestAddNoProjectNamedNamesTheProjects: a tool's call that names no project is refused with the
// projects named, by name, and one that names no worktree with the project's worktrees; nothing
// is made by either.
func TestAddNoProjectNamedNamesTheProjects(t *testing.T) {
	e := fxOpen(t, Config{})
	one := []CheckIn{{Item: "src/x.py", Hash: strings.Repeat("0", 40)}}
	_, err := e.Stand(StandIn{})
	addWantWords(t, "items of no project, none there", err, http.StatusBadRequest, "name a project", "there are no projects yet")
	_, err = e.Check("cx", "", "", one)
	addWantWords(t, "a check of no project, none there", err, http.StatusBadRequest, "name the project", "there are no projects yet")
	fxProject(t, e, "beta")
	alpha := fxProject(t, e, "alpha")
	_, err = e.Stand(StandIn{})
	addWantWords(t, "items of no project", err, http.StatusBadRequest, "name a project", "the projects are: alpha, beta")
	_, err = e.Stand(StandIn{Worktree: "w1", Kind: "code"})
	addWantWords(t, "items of a worktree of no project", err, http.StatusBadRequest, "the projects are: alpha, beta")
	_, err = e.Check("cx", "", "w1", one)
	addWantWords(t, "a check of no project", err, http.StatusBadRequest, "name the project", "the projects are: alpha, beta")
	_, err = e.Check("cx", "alpha", "", one)
	addWantWords(t, "a check of no worktree, none there", err, http.StatusBadRequest, "name the worktree", "it has no worktrees")
	fxWorktree(t, alpha, "w2")
	fxWorktree(t, alpha, "w1")
	_, err = e.Check("cx", "alpha", "", one)
	addWantWords(t, "a check of no worktree", err, http.StatusBadRequest, "name the worktree", "its worktrees are: w1, w2")
	if ps, _ := e.Projects(); len(ps) != 2 {
		t.Errorf("a call with no project made one: %+v", ps)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM holders`) + rvCount(t, e, `SELECT count(*) FROM checks`); n != 0 {
		t.Errorf("the refused calls wrote %d rows", n)
	}
}

// ---- 4: a holder's place over a restart ----

// TestAddHolderKeepsItsPlaceOverARestart: the holders are kept in the store. After a restart the
// worktree's holder is who it was, its id is taken as before with no new take, the agent it
// replaced is still refused, and what master sent before the restart is still there to read.
func TestAddHolderKeepsItsPlaceOverARestart(t *testing.T) {
	root := t.TempDir()
	cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
	e1 := fxOpen(t, cfg)
	f := fxOn(t, e1, "demo", "w1")
	old := f.agent
	moved, err := e1.Take("cx", TakeIn{Dir: f.dir, Terminal: "term_7"})
	if err != nil || moved.Agent != "demo/w1~2" {
		t.Fatalf("the take that moves the worktree to cx: %+v, %v", moved, err)
	}
	f.agent, f.checker = moved.Agent, "cc"
	hdDoc(f, "openspec/a.md", "# a\n")
	q := hdAsk(f, "kept?")
	hdSend(f, "openspec/a.md", "kept over the restart")
	if _, err := e1.AnswerQuestion(q, nil, "yes"); err != nil {
		t.Fatal(err)
	}
	before := f.state()
	if before.Holder == nil || before.Unread != 2 {
		t.Fatalf("the worktree before the restart: %+v", before)
	}
	e1.Close()

	e := fxOpen(t, cfg)
	f.e = e
	st := f.state()
	if st.Holder == nil || *st.Holder != *before.Holder || st.Holder.Client != "cx" || st.Holder.Terminal != "term_7" || st.Holder.Gen != 2 {
		t.Fatalf("the holder after the restart is %+v, want the one before, %+v", st.Holder, before.Holder)
	}
	if st.Unread != 2 || st.UnreadSince != before.UnreadSince {
		t.Errorf("after the restart %d are unread since %q, want 2 since %q", st.Unread, st.UnreadSince, before.UnreadSince)
	}
	// The holder's id is taken with no new take; the agent it replaced is refused as before.
	if err := e.Holds("cx", f.agent); err != nil {
		t.Errorf("the holder's id after the restart: %v", err)
	}
	rvRefusal(t, "the replaced agent's id after the restart", e.Holds("cc", old), http.StatusConflict, "replaced")
	_, err = e.Read(context.Background(), old)
	rvRefusal(t, "the replaced agent's read after the restart", err, http.StatusConflict, "replaced")
	addWantWords(t, "the replaced agent's read after the restart", err, http.StatusConflict, "cx", before.Holder.Since)
	// Taking again what its id holds changes nothing, as before the restart.
	again, err := e.Take("cx", TakeIn{Dir: f.dir, Agent: f.agent})
	if err != nil || again.Agent != f.agent || again.Replaced != nil || again.Unread != 2 {
		t.Fatalf("the holder's take after the restart: %+v, %v", again, err)
	}
	if h := f.state().Holder; h == nil || *h != *before.Holder {
		t.Errorf("the holder's own take after the restart changed the holder: %+v", h)
	}
	// What master sent before the restart is read after it.
	r := sndTold(t, f, "what master sent before the restart", 1, 0, 1)
	sndWant(t, "the comment read after the restart", sndSaid(r), f.doc("a.md")+" markdown commented: [comment] kept over the restart")
	if a := r.Answers[0]; a.ID != q || a.Answer == nil || a.Answer.Text != "yes" {
		t.Errorf("the answer read after the restart: %+v", a)
	}
	if _, err := e.Review(f.agent, "openspec/a.md", "", true, ""); err != nil {
		t.Errorf("the holder's mark after the restart: %v", err)
	}
}
