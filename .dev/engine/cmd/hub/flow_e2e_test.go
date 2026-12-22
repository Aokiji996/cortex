package main

// The flows of e2e_test.go that need a worktree's holder, through a real hub and real MCP servers:
// the whole review flow (mark, inbox, comment, read, mark again, approve with the base kept in
// git, the Send, edit, diff, a stale hash), binary files, PDFs and outer things, questions end to
// end, what a refusal names, and Notify through a stand-in for QQ. Every top-level helper starts
// with flow.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// flowCommentT is a comment with the facts commentT lacks: its kind and whether the holder read it.
type flowCommentT struct {
	ID     int64           `json:"id"`
	Kind   string          `json:"kind"`
	Anchor json.RawMessage `json:"anchor"`
	Text   string          `json:"text"`
	Read   bool            `json:"read"`
}

// flowStandT is what the tool items answers.
type flowStandT struct {
	Project string `json:"project"`
	Items   []struct {
		Item     string         `json:"item"`
		Kind     string         `json:"kind"`
		State    string         `json:"state"`
		Comments []flowCommentT `json:"comments"`
	} `json:"items"`
	Worktrees []e2eWorktreeT `json:"worktrees"`
}

// flowStandIn starts a stand-in server of a test (for QQ, or for the hub itself), never on one of
// this machine's live ports: a free port that happens to be one is left and another taken.
func flowStandIn(t *testing.T, h http.Handler) *httptest.Server {
	t.Helper()
	for {
		srv := httptest.NewServer(h)
		if !onLivePort(srv.URL) {
			t.Cleanup(srv.Close)
			return srv
		}
		srv.Close()
	}
}

// flowInboxItem answers the item's entry of the inbox; nil when it is not there.
func flowInboxItem(t *testing.T, e *engineProc, project, item string) *itemT {
	t.Helper()
	for _, en := range e.inbox(t) {
		if en.Type == "item" && en.Item != nil && en.Item.Project == project && en.Item.Item == item {
			return en.Item
		}
	}
	return nil
}

// flowFile is the request of an item's file.
func flowFile(project, item string) string {
	return "/v1/projects/" + project + "/file?item=" + url.QueryEscape(item)
}

// TestE2EReviewFlow: mark, inbox, master's comment, its delivery to the worktree's holder (unread,
// items, read), a mark again, approve with the base kept in git, the Send, an edit, the diff, a
// stale hash refused, the quick reject, a second approval and a take-out that is refused.
func TestE2EReviewFlow(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "e2e")
	f.hold(t)
	const rel = "openspec/notes/plan.md"
	item := f.item(rel)
	v1 := []byte("# Plan\n\nold line\n\nend\n")
	writeFile(t, f.path(rel), v1)
	hash1 := f.hash(t, rel)
	head := mustGit(t, f.dir, "rev-parse", "HEAD")

	var marked struct {
		Item  string `json:"item"`
		Kind  string `json:"kind"`
		State string `json:"state"`
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": rel, "need": true}).decode(t, &marked)
	if marked.Item != item || marked.Kind != "markdown" || marked.State != "needs_review" {
		t.Fatalf("review need true answered %+v, want %s, markdown, needs_review", marked, item)
	}

	t.Run("inbox shows the marked doc", func(t *testing.T) {
		found := flowInboxItem(t, e, "e2e", item)
		if found == nil {
			t.Fatalf("the inbox lacks %s after its holder marked it: %+v", item, e.inbox(t))
		}
		if found.State != "needs_review" || found.Kind != "markdown" || found.By != "cc" || found.Worktree != "w1" || !found.Marked {
			t.Errorf("inbox item: %+v; want needs_review, markdown, by cc, of w1, marked", found)
		}
		if found.Hash != hash1 {
			t.Errorf("inbox item hash %q, want the git blob %q", found.Hash, hash1)
		}
		r := e.do(t, "GET", flowFile("e2e", item), nil)
		if r.status != 200 || !bytes.Equal(r.body, v1) {
			t.Errorf("GET file: HTTP %d, body %q; want 200 and the file", r.status, r.body)
		}
		if h := r.header.Get("X-Hub-Hash"); h != hash1 {
			t.Errorf("GET file hash header %q, want %q", h, hash1)
		}
	})

	t.Run("a comment reaches the worktree's holder", func(t *testing.T) {
		if w := f.worktree(t, "w1"); w.Unread != 0 || w.Waits != 1 {
			t.Fatalf("the worktree before any comment: %+v", w)
		}
		anchor := map[string]any{"lines": []int{3, 3}, "quote": "old line"}
		r := e.do(t, "POST", "/v1/projects/e2e/comments", map[string]any{"item": item, "anchor": anchor, "text": "Say why.", "hash": hash1})
		if r.status != 201 {
			t.Fatalf("POST comment: HTTP %d %s", r.status, r.body)
		}
		if it := e.item(t, "e2e", item); it == nil || it.State != "commented" || it.Last != "commented" {
			t.Errorf("after a comment the item is %+v, want state commented", it)
		}
		if flowInboxItem(t, e, "e2e", item) != nil {
			t.Errorf("the commented item is still in the inbox")
		}
		// The worktree says it: one thing its holder has not read.
		w := f.worktree(t, "w1")
		if w.Unread != 1 || w.UnreadSince == "" || w.Commented != 1 || w.Waits != 0 {
			t.Fatalf("the worktree after the comment: %+v, want 1 unread, 1 commented", w)
		}
		// items shows the comment and marks nothing read, whoever asks.
		for _, c := range []*mcpClient{f.checker, f.mcp} {
			var st flowStandT
			c.ok(t, "items", map[string]any{"project": "e2e", "worktree": "w1"}).decode(t, &st)
			if len(st.Items) != 1 || len(st.Items[0].Comments) != 1 || st.Items[0].Comments[0].Read || st.Items[0].Comments[0].Text != "Say why." ||
				len(st.Worktrees) != 1 || st.Worktrees[0].Unread != 1 {
				t.Fatalf("items before the read: %+v", st)
			}
		}
		if w := f.worktree(t, "w1"); w.Unread != 1 {
			t.Fatalf("items marked something read: unread %d, want 1", w.Unread)
		}
		// read brings it, with the anchor master gave, and marks it read.
		var rd struct {
			Comments []struct {
				Item     string         `json:"item"`
				Kind     string         `json:"kind"`
				State    string         `json:"state"`
				Base     *string        `json:"base"`
				Comments []flowCommentT `json:"comments"`
			} `json:"comments"`
			Approved []json.RawMessage `json:"approved"`
			Answers  []json.RawMessage `json:"answers"`
			Settled  bool              `json:"settled"`
		}
		f.mcp.ok(t, "read", map[string]any{"agent": f.agent}).decode(t, &rd)
		if len(rd.Comments) != 1 || rd.Comments[0].Item != item || rd.Comments[0].Kind != "markdown" || rd.Comments[0].State != "commented" ||
			len(rd.Comments[0].Comments) != 1 || rd.Comments[0].Comments[0].Text != "Say why." || rd.Comments[0].Comments[0].Kind != "comment" {
			t.Fatalf("read: %+v; want %s with the one comment", rd, item)
		}
		if rd.Comments[0].Base == nil || *rd.Comments[0].Base != "" {
			t.Errorf("read: the item's base is %v, want the empty base of an item never approved", rd.Comments[0].Base)
		}
		if rd.Approved == nil || rd.Answers == nil || len(rd.Approved) != 0 || len(rd.Answers) != 0 || rd.Settled {
			t.Errorf("read brought more than the comment: approved %s, answers %s, settled %v", rd.Approved, rd.Answers, rd.Settled)
		}
		var a map[string]any
		if json.Unmarshal(rd.Comments[0].Comments[0].Anchor, &a) != nil || a["quote"] != "old line" {
			t.Errorf("read: the comment's anchor is %s, want the one master gave", rd.Comments[0].Comments[0].Anchor)
		}
		if w := f.worktree(t, "w1"); w.Unread != 0 || w.UnreadSince != "" || w.Commented != 1 {
			t.Errorf("the worktree after the read: %+v, want nothing unread and the item still commented", w)
		}
		if again := f.read(t); len(again.Comments) != 0 || again.Next != "Nothing waits for you." {
			t.Errorf("a second read brought %+v, want nothing (already read)", again)
		}
		// The comment stands on the item until it is dealt with, and says that it was read.
		var st flowStandT
		f.mcp.ok(t, "items", map[string]any{"agent": f.agent}).decode(t, &st)
		if len(st.Items) != 1 || st.Items[0].State != "commented" || len(st.Items[0].Comments) != 1 || !st.Items[0].Comments[0].Read {
			t.Errorf("items after the read: %+v, want the comment still there, read", st.Items)
		}
	})

	t.Run("marking again drops the comments", func(t *testing.T) {
		f.mark(t, rel)
		it := e.item(t, "e2e", item)
		if it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
			t.Fatalf("after the second mark the item is %+v, want needs_review without comments", it)
		}
		if flowInboxItem(t, e, "e2e", item) == nil {
			t.Errorf("the item marked again is not in the inbox")
		}
		if rd := f.read(t); len(rd.Comments) != 0 {
			t.Errorf("read after the second mark: %+v, want no comments", rd.Comments)
		}
	})

	t.Run("approve keeps the base in git without a commit", func(t *testing.T) {
		r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": item, "hash": hash1})
		if r.status != 200 {
			t.Fatalf("approve: HTTP %d %s", r.status, r.body)
		}
		it := e.item(t, "e2e", item)
		if it == nil || it.State != "approved" || it.Base == nil || *it.Base != hash1 || !it.Held {
			t.Fatalf("after approve the item is %+v, want approved with base %s, held for the Send", it, hash1)
		}
		refs := hubRefs(t, f.repo)
		if len(refs) != 1 || refs[0] != "refs/hub/approved/"+hash1 {
			t.Errorf("refs after approve: %v, want [refs/hub/approved/%s]", refs, hash1)
		}
		if got := mustGit(t, f.repo, "cat-file", "-p", hash1); got != strings.TrimSpace(string(v1)) {
			t.Errorf("the kept blob holds %q", got)
		}
		// The hub made no commit and staged nothing: the file is as untracked as it was.
		if got := mustGit(t, f.dir, "rev-parse", "HEAD"); got != head {
			t.Errorf("the worktree's HEAD moved from %s to %s: the hub never commits", head, got)
		}
		if got := mustGit(t, f.dir, "status", "--porcelain", "--untracked-files=all"); got != "?? "+rel {
			t.Errorf("git status of the worktree after approve: %q, want the doc untracked", got)
		}
		if got := mustGit(t, f.repo, "rev-list", "--all", "--count"); got != "1" {
			t.Errorf("the repository holds %s commits after approve, want the 1 it started with", got)
		}
		if flowInboxItem(t, e, "e2e", item) != nil {
			t.Errorf("the approved item is still in the inbox")
		}
	})

	t.Run("the approval is told at master's Send", func(t *testing.T) {
		if p := e.project(t, "e2e"); p == nil || p.Held != 1 {
			t.Fatalf("the project before the Send: %+v, want 1 approval held", p)
		}
		if w := f.worktree(t, "w1"); w.Held != 1 || w.Unread != 0 || w.Approved != 1 || w.Settled {
			t.Fatalf("the worktree before the Send: %+v, want 1 held, nothing unread, not settled", w)
		}
		if rd := f.read(t); len(rd.Approved) != 0 || rd.Settled {
			t.Fatalf("read before master's Send brought %+v", rd)
		}
		r := e.do(t, "POST", "/v1/projects/e2e/send", map[string]any{})
		var sent struct {
			Items     []itemT `json:"items"`
			Comments  int     `json:"comments"`
			Approvals int     `json:"approvals"`
			Answers   int     `json:"answers"`
		}
		r.decode(t, &sent)
		if r.status != 200 || sent.Approvals != 1 || sent.Comments != 0 || sent.Answers != 0 || len(sent.Items) != 1 || sent.Items[0].Item != item || sent.Items[0].Held {
			t.Fatalf("send: HTTP %d %s", r.status, r.body)
		}
		if w := f.worktree(t, "w1"); w.Held != 0 || w.Unread != 1 || !w.Settled {
			t.Fatalf("the worktree after the Send: %+v, want nothing held, 1 unread, settled", w)
		}
		rd := f.read(t)
		if len(rd.Approved) != 1 || rd.Approved[0].Item != item || rd.Approved[0].Kind != "markdown" || rd.Approved[0].Note != "" || !rd.Settled || len(rd.Comments) != 0 {
			t.Fatalf("read after the Send: %+v, want the one approval and the worktree settled", rd)
		}
		if again := f.read(t); len(again.Approved) != 0 {
			t.Errorf("the approval is told twice: %+v", again.Approved)
		}
		if r := e.do(t, "POST", "/v1/projects/e2e/send", map[string]any{}); r.status != 400 {
			t.Errorf("a Send of nothing: HTTP %d %s, want 400", r.status, r.body)
		}
	})

	v2 := []byte("# Plan\n\nnew line\n\nend\n")
	writeFile(t, f.path(rel), v2)
	hash2 := f.hash(t, rel)

	t.Run("an approved item waits again when its file changes", func(t *testing.T) {
		var it *itemT
		if !waitUntil(e2eWatchWait, func() bool {
			it = e.item(t, "e2e", item)
			return it != nil && it.State == "needs_review"
		}) {
			t.Fatalf("the approved item whose file changed does not wait again within %s: %+v", e2eWatchWait, it)
		}
		if it.Hash != hash2 || it.Last != "approved" || it.Marked || it.Base == nil || *it.Base != hash1 {
			t.Errorf("the item that waits again: %+v, want the hash now %s, last approved, not marked, base %s", it, hash2, hash1)
		}
		if w := f.worktree(t, "w1"); w.Settled || w.Waits != 1 {
			t.Errorf("the worktree whose approved file changed: %+v, want it no longer settled", w)
		}
	})

	t.Run("diff shows the edit since the base", func(t *testing.T) {
		r := e.do(t, "GET", "/v1/projects/e2e/diff?item="+url.QueryEscape(item), nil)
		if r.status != 200 {
			t.Fatalf("GET diff: HTTP %d %s", r.status, r.body)
		}
		d := string(r.body)
		if !strings.Contains(d, "-old line") || !strings.Contains(d, "+new line") {
			t.Errorf("the diff does not show the edit:\n%s", d)
		}
		if strings.Contains(d, "+# Plan") {
			t.Errorf("the diff is not taken from the base (the whole file reads as added):\n%s", d)
		}
	})

	t.Run("a stale hash is refused as changed", func(t *testing.T) {
		r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": item, "hash": hash1})
		if r.status != 409 || r.errCode() != "changed" {
			t.Errorf("approve with the old hash: HTTP %d code %q, want 409 changed (%s)", r.status, r.errCode(), r.body)
		}
		r = e.do(t, "POST", "/v1/projects/e2e/comments", map[string]any{"item": item, "text": "", "hash": hash1})
		if r.status != 409 || r.errCode() != "changed" {
			t.Errorf("quick reject with the old hash: HTTP %d code %q, want 409 changed (%s)", r.status, r.errCode(), r.body)
		}
		it := e.item(t, "e2e", item)
		if it == nil || it.State != "needs_review" || it.Base == nil || *it.Base != hash1 || len(it.Comments) != 0 {
			t.Errorf("a refused decision changed the item: %+v", it)
		}
		if refs := hubRefs(t, f.repo); len(refs) != 1 || refs[0] != "refs/hub/approved/"+hash1 {
			t.Errorf("a refused approve changed the refs: %v", refs)
		}
		if w := f.worktree(t, "w1"); w.Unread != 0 {
			t.Errorf("a refused decision gave the holder something to read: %+v", w)
		}
	})

	t.Run("quick reject stores rejected", func(t *testing.T) {
		r := e.do(t, "POST", "/v1/projects/e2e/comments", map[string]any{"item": item, "text": "", "hash": hash2})
		if r.status != 201 {
			t.Fatalf("quick reject: HTTP %d %s", r.status, r.body)
		}
		it := e.item(t, "e2e", item)
		if it == nil || it.State != "commented" || len(it.Comments) != 1 || it.Comments[0].Text != "rejected" || it.Last != "commented" {
			t.Errorf("after quick reject the item is %+v, want commented with one comment \"rejected\"", it)
		}
		if w := f.worktree(t, "w1"); w.Unread != 1 {
			t.Errorf("the worktree after the quick reject: %+v, want 1 unread", w)
		}
	})

	t.Run("approving again replaces the base's ref", func(t *testing.T) {
		r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": item, "hash": hash2})
		if r.status != 200 {
			t.Fatalf("approve with the new hash: HTTP %d %s", r.status, r.body)
		}
		if refs := hubRefs(t, f.repo); len(refs) != 1 || refs[0] != "refs/hub/approved/"+hash2 {
			t.Errorf("refs after the second approve: %v, want only refs/hub/approved/%s", refs, hash2)
		}
		r = e.do(t, "GET", "/v1/projects/e2e/diff?item="+url.QueryEscape(item), nil)
		if r.status != 200 || strings.TrimSpace(string(r.body)) != "" {
			t.Errorf("diff right after approval: HTTP %d %q, want empty", r.status, r.body)
		}
		// What master approved answers the comment of the Send before: it is dropped, read or not.
		it := e.item(t, "e2e", item)
		if it == nil || it.State != "approved" || len(it.Comments) != 0 || it.Base == nil || *it.Base != hash2 {
			t.Errorf("the item approved again: %+v, want approved with base %s and no comment", it, hash2)
		}
		if w := f.worktree(t, "w1"); w.Unread != 0 || w.Held != 1 {
			t.Errorf("the worktree after the second approval: %+v, want nothing unread until the Send", w)
		}
	})

	t.Run("an item master decides on is not taken out", func(t *testing.T) {
		out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": rel, "need": false})
		if !out.IsErr || !strings.Contains(out.Text, item) || !strings.Contains(out.Text, "not where it started") {
			t.Errorf("need false on an approved file that is new: isError=%v %q, want a refusal that names it", out.IsErr, out.Text)
		}
		if it := e.item(t, "e2e", item); it == nil || it.State != "approved" {
			t.Errorf("after the refused need false the item is %+v", it)
		}
		if b, _ := os.ReadFile(f.path(rel)); !bytes.Equal(b, v2) {
			t.Errorf("need false touched the file: %q", b)
		}
	})
}

// TestE2EBinaryAndPDF: text files, PDFs and pictures only; an item that changes while it waits is
// shown as it is now; an outer thing needs open and has no hash; a new file that is gone leaves
// review.
func TestE2EBinaryAndPDF(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "e2e")
	f.hold(t)

	writeFile(t, f.doc("data/blob.md"), []byte("head\x00tail\n"))
	out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/data/blob.md", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/data/blob.md is a binary file") {
		t.Errorf("a binary doc: isError=%v %q, want a refusal that says it is a binary file", out.IsErr, out.Text)
	}
	writeFile(t, f.path("bin/tool"), append([]byte("\x7fELF"), make([]byte, 64)...))
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "bin/tool", "kind": "code", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:bin/tool is a binary file") {
		t.Errorf("a binary code file: isError=%v %q, want a refusal that says it is a binary file", out.IsErr, out.Text)
	}
	if items := e.items(t, "e2e"); len(items) != 0 {
		t.Errorf("refused files are listed: %+v", items)
	}

	pdf := []byte("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Length 4 >>\nstream\n\x00\x01\x02\x03\nendstream\nendobj\n%%EOF\n")
	writeFile(t, f.doc("paper/main.pdf"), pdf)
	const pdfItem = "w1:openspec/paper/main.pdf"
	f.mark(t, "openspec/paper/main.pdf")
	it := e.item(t, "e2e", pdfItem)
	if it == nil || it.Kind != "pdf" || it.State != "needs_review" || it.By != "cc" {
		t.Fatalf("the PDF is not in review: %+v", it)
	}
	r := e.do(t, "GET", flowFile("e2e", pdfItem), nil)
	if r.status != 200 || !bytes.Equal(r.body, pdf) || r.header.Get("Content-Type") != "application/pdf" {
		t.Errorf("GET the PDF: HTTP %d, %d bytes as %q", r.status, len(r.body), r.header.Get("Content-Type"))
	}
	// A kind that is not the file's own is refused: the path, the ending and the first bytes say it.
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/paper/main.pdf", "kind": "markdown", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "is reviewed as pdf") {
		t.Errorf("a PDF marked as markdown: isError=%v %q, want a refusal that says it is reviewed as pdf", out.IsErr, out.Text)
	}

	t.Run("an item that changes while it waits is shown as it is now", func(t *testing.T) {
		writeFile(t, f.doc("live.md"), []byte("first\n"))
		f.mark(t, "openspec/live.md")
		writeFile(t, f.doc("live.md"), []byte("second\n"))
		want := f.hash(t, "openspec/live.md")
		found := flowInboxItem(t, e, "e2e", f.docItem("live.md"))
		if found == nil || found.Hash != want {
			t.Errorf("the inbox shows %+v, want live.md with the hash of its content now (%s)", found, want)
		}
		r := e.do(t, "GET", flowFile("e2e", f.docItem("live.md")), nil)
		if string(r.body) != "second\n" || r.header.Get("X-Hub-Hash") != want {
			t.Errorf("GET file shows %q with hash %q, want the content now", r.body, r.header.Get("X-Hub-Hash"))
		}
	})

	t.Run("an outer thing needs open and is approved without a hash", func(t *testing.T) {
		const outer = "w1:demo page"
		if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "demo page", "kind": "outer", "need": true}); !out.IsErr || !strings.Contains(out.Text, "needs open") {
			t.Errorf("an outer thing without open: isError=%v %q, want a refusal that asks for open", out.IsErr, out.Text)
		}
		// An outer thing is never gated: no check is asked for.
		f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "demo page", "kind": "outer", "need": true, "open": "http://127.0.0.1:9/demo"})
		it := e.item(t, "e2e", outer)
		if it == nil || it.Kind != "outer" || it.Open != "http://127.0.0.1:9/demo" || it.Hash != "" || it.By != "cc" || it.Worktree != "w1" {
			t.Fatalf("the outer thing is listed as %+v", it)
		}
		if r := e.do(t, "GET", flowFile("e2e", outer), nil); r.status != 400 {
			t.Errorf("GET the file of an outer thing: HTTP %d %s, want 400", r.status, r.body)
		}
		if r := e.do(t, "GET", "/v1/projects/e2e/diff?item="+url.QueryEscape(outer), nil); r.status != 400 {
			t.Errorf("GET the diff of an outer thing: HTTP %d %s, want 400", r.status, r.body)
		}
		if r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": outer}); r.status != 200 {
			t.Fatalf("approve an outer thing without a hash: HTTP %d %s", r.status, r.body)
		}
		it = e.item(t, "e2e", outer)
		if it == nil || it.State != "approved" || it.Base == nil || *it.Base != "" {
			t.Errorf("the approved outer thing is %+v, want approved with an empty base", it)
		}
		if refs := hubRefs(t, f.repo); len(refs) != 0 {
			t.Errorf("the approval of an outer thing kept a ref: %v", refs)
		}
		// Master has nothing more to decide on it: its holder takes it out.
		var gone struct {
			Item    string `json:"item"`
			Removed bool   `json:"removed"`
		}
		f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "demo page", "kind": "outer", "need": false}).decode(t, &gone)
		if gone.Item != outer || !gone.Removed || e.item(t, "e2e", outer) != nil {
			t.Errorf("need false on the outer thing answered %+v; listed: %+v", gone, e.item(t, "e2e", outer))
		}
	})

	t.Run("a new file that is gone leaves review", func(t *testing.T) {
		if err := os.Remove(f.doc("paper/main.pdf")); err != nil {
			t.Fatal(err)
		}
		if !waitUntil(e2eWatchWait, func() bool { return e.item(t, "e2e", pdfItem) == nil }) {
			t.Fatalf("the deleted PDF is still listed after %s: %+v", e2eWatchWait, e.item(t, "e2e", pdfItem))
		}
		if flowInboxItem(t, e, "e2e", pdfItem) != nil {
			t.Errorf("the deleted PDF is still in the inbox")
		}
		// The binary files never waited, whatever the hub's looks saw meanwhile.
		for _, it := range e.items(t, "e2e") {
			if it.Item == "w1:bin/tool" || it.Item == "w1:openspec/data/blob.md" {
				t.Errorf("a binary file waits: %+v", it)
			}
		}
	})
}

// TestE2EQuestions: ask through MCP, the question in the inbox and on the worktree's page,
// master's answer over HTTP, the answer unread until its holder's read, which drops the question.
func TestE2EQuestions(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "e2e")
	f.hold(t)
	detail := func(labels ...string) []map[string]any {
		var out []map[string]any
		for _, l := range labels {
			out = append(out, map[string]any{"label": l, "detail": "what " + l + " means, e.g. one run"})
		}
		return out
	}

	bad := f.mcp.call(t, "ask", map[string]any{"agent": f.agent, "question": "Which?", "options": detail("a", "b", "c", "d", "e")})
	if !bad.IsErr || !strings.Contains(bad.Text, "two to four options") {
		t.Errorf("a choose-one question with five options was not refused in words: %+v", bad)
	}
	bad = f.mcp.call(t, "ask", map[string]any{"agent": f.agent, "question": "Which?", "choose": "several", "least": 3, "most": 2, "options": detail("a", "b", "c")})
	if !bad.IsErr || !strings.Contains(bad.Text, "least") {
		t.Errorf("a choose-several question with least above most was not refused in words: %+v", bad)
	}
	if len(e.inbox(t)) != 0 {
		t.Fatalf("a refused question is in the inbox: %+v", e.inbox(t))
	}

	var q struct {
		questionT
		Worktree string `json:"worktree"`
		Context  string `json:"context"`
	}
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Which dataset first?", "context": "The run takes a day.",
		"options": []map[string]any{{"label": "Replica", "detail": "small, done today"}, {"label": "ScanNet", "detail": "large, done tomorrow"}}}).decode(t, &q)
	if q.ID == 0 || len(q.Options) != 2 || q.Options[0].Key != "A" || q.Options[1].Key != "B" || q.Choose != "one" || q.By != "cc" || q.Worktree != "w1" ||
		q.Project != "e2e" || q.Context != "The run takes a day." || q.Answer != nil {
		t.Fatalf("ask answered %+v, want an id, keys A and B, choose one, by cc, of w1", q)
	}
	qid := strconv.FormatInt(q.ID, 10)

	inInbox := func() bool {
		for _, en := range e.inbox(t) {
			if en.Type == "question" && en.Question != nil && en.Question.ID == q.ID {
				return true
			}
		}
		return false
	}
	onPage := func() []questionT {
		t.Helper()
		var page struct {
			Questions []questionT `json:"questions"`
		}
		r := e.do(t, "GET", "/v1/projects/e2e/worktrees/w1", nil)
		if r.status != 200 {
			t.Fatalf("GET the worktree: HTTP %d %s", r.status, r.body)
		}
		r.decode(t, &page)
		return page.Questions
	}
	if !inInbox() {
		t.Fatalf("the question is not in the inbox")
	}
	if qs := onPage(); len(qs) != 1 || qs[0].ID != q.ID || qs[0].Answer != nil {
		t.Fatalf("the worktree's page lists the questions %+v, want the one asked", qs)
	}
	if r := e.do(t, "POST", "/v1/questions/"+qid+"/answer", map[string]any{"options": []string{"C"}}); r.status != 400 {
		t.Errorf("answer with an option the question lacks: HTTP %d, want 400", r.status)
	}
	if r := e.do(t, "POST", "/v1/questions/"+qid+"/answer", map[string]any{}); r.status != 400 {
		t.Errorf("an answer with neither options nor words: HTTP %d, want 400", r.status)
	}
	if r := e.do(t, "POST", "/v1/questions/"+qid+"/answer", map[string]any{"options": []string{"A", "B"}}); r.status != 400 {
		t.Errorf("two options for a choose-one question: HTTP %d, want 400", r.status)
	}
	if r := e.do(t, "POST", "/v1/questions/nope/answer", map[string]any{"options": []string{"A"}}); r.status != 404 {
		t.Errorf("an answer to a question that is none: HTTP %d, want 404", r.status)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || !inInbox() {
		t.Fatalf("refused answers changed something: %+v", w)
	}
	if rd := f.read(t); len(rd.Answers) != 0 {
		t.Fatalf("read before master answered brought %+v", rd.Answers)
	}
	if r := e.do(t, "POST", "/v1/questions/"+qid+"/answer", map[string]any{"options": []string{"B"}, "text": "ScanNet, please"}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	if inInbox() {
		t.Errorf("the answered question is still in the inbox")
	}

	// The answer goes at once, as a Send of its own: unread on the worktree until its holder's read.
	if w := f.worktree(t, "w1"); w.Unread != 1 || w.UnreadSince == "" {
		t.Errorf("the worktree after the answer: %+v, want 1 unread", w)
	}
	if qs := onPage(); len(qs) != 1 || qs[0].Answer == nil {
		t.Errorf("the worktree's page before the read lists %+v, want the question with its answer", qs)
	}
	// items marks nothing read.
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent})
	hasAnswer := func(r readT) bool {
		for _, a := range r.Answers {
			if a.ID == q.ID && a.Question == "Which dataset first?" && a.Answer != nil && len(a.Answer.Options) == 1 && a.Answer.Options[0] == "B" && a.Answer.Text == "ScanNet, please" {
				return true
			}
		}
		return false
	}
	if rd := f.read(t); !hasAnswer(rd) || len(rd.Answers) != 1 {
		t.Errorf("the holder's read lacks the answer: %+v", rd.Answers)
	}
	if rd := f.read(t); len(rd.Answers) != 0 {
		t.Errorf("the holder's second read still has answers: %+v", rd.Answers)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 {
		t.Errorf("the worktree after the read: %+v, want nothing unread", w)
	}
	if qs := onPage(); len(qs) != 0 {
		t.Errorf("the question was not dropped by its holder's read: %+v", qs)
	}
	if r := e.do(t, "POST", "/v1/questions/"+qid+"/answer", map[string]any{"options": []string{"A"}}); r.status != 404 {
		t.Errorf("answer to a dropped question: HTTP %d, want 404", r.status)
	}
}

// TestE2ERefusalsNameWhatIsThere: a call that names a project that is not there is refused with
// the projects named; one that names a worktree that is not there, with the project's worktrees
// named; a folder in no project, in words that say so.
func TestE2ERefusalsNameWhatIsThere(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{projects: []string{"alpha"}})
	f := newFixture(t, e, "e2e")
	e2eWorktree(t, f.repo, "w2")
	f.hold(t)
	refused := func(c *mcpClient, tool string, args map[string]any, words ...string) {
		t.Helper()
		out := c.call(t, tool, args)
		if !out.IsErr {
			t.Errorf("%s %v was taken: %s", tool, args, out.Text)
			return
		}
		for _, w := range words {
			if !strings.Contains(out.Text, w) {
				t.Errorf("%s %v answered %q, want it to say %q", tool, args, out.Text, w)
			}
		}
	}
	hash := map[string]any{"item": "openspec/project.md", "hash": f.hash(t, "openspec/project.md")}
	refused(f.checker, "items", map[string]any{"project": "nope"}, `no project "nope"`, "the projects are: alpha, e2e")
	refused(f.checker, "items", map[string]any{}, "name a project", "the projects are: alpha, e2e")
	refused(f.checker, "items", map[string]any{"project": "e2e", "worktree": "nope"}, `no worktree "nope" in e2e`, "its worktrees are: w1, w2")
	refused(f.checker, "check", map[string]any{"project": "nope", "worktree": "w1", "items": []any{hash}}, `no project "nope"`, "the projects are: alpha, e2e")
	refused(f.checker, "check", map[string]any{"project": "e2e", "worktree": "nope", "items": []any{hash}}, `no worktree "nope" in e2e`, "its worktrees are: w1, w2")
	refused(f.checker, "check", map[string]any{"project": "e2e", "worktree": "w2", "items": []any{hash}}, "nobody holds w2")
	refused(f.mcp, "take", map[string]any{"dir": t.TempDir()}, "lies in no worktree of a project", "the projects are: alpha, e2e")
	refused(f.mcp, "take", map[string]any{"dir": f.repo}, "main checkout of e2e", "its worktrees are: w1, w2")
	refused(f.mcp, "take", map[string]any{"dir": "relative/path"}, "full path")
	refused(f.mcp, "read", map[string]any{"agent": "nope/w1~1"}, `no project "nope"`, "the projects are: alpha, e2e")
	refused(f.mcp, "read", map[string]any{"agent": "e2e/nope~1"}, `no worktree "nope" in e2e`, "its worktrees are: w1, w2")
	refused(f.mcp, "read", map[string]any{"agent": "e2e/w2~1"}, "nobody holds e2e/w2", "take")
	refused(f.mcp, "read", map[string]any{"agent": "e2e/w1"}, "<project>/<worktree>~<n>")
	// An item of another worktree is not the holder's to put in review.
	refused(f.mcp, "review", map[string]any{"agent": f.agent, "item": "w2:openspec/project.md", "need": true}, "is an item of the worktree w2, not of w1")
	// A tool that is none is said by the MCP server itself.
	refused(f.mcp, "listen", map[string]any{"agent": f.agent}, "no tool listen", "take, read, items, review, check, ask and done")
	if w := f.worktree(t, "w2"); w == nil || w.Holder != nil {
		t.Errorf("a refused call made a holder of w2: %+v", w)
	}
	if w := f.worktree(t, "w1"); w == nil || w.Holder == nil || w.Holder.Gen != 1 {
		t.Errorf("a refused call changed the holder of w1: %+v", w)
	}
}

// TestE2EQQNotify: with the away switch on, a question leaves within the time Notify gathers one,
// in one message per project through QQ (token call, Authorization) that takes along the items an
// agent marked and names only what still waits; something marked later is a message of its own,
// after the time Notify gathers items.
func TestE2EQQNotify(t *testing.T) {
	t.Parallel()
	type got struct {
		path, auth string
		body       map[string]any
		at         time.Time
	}
	var mu sync.Mutex
	var tokens, messages, other []got
	srv := flowStandIn(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		var body map[string]any
		json.Unmarshal(b, &body)
		g := got{r.URL.Path, r.Header.Get("Authorization"), body, time.Now()}
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == "POST" && r.URL.Path == "/app/getAppAccessToken":
			tokens = append(tokens, g)
			io.WriteString(w, `{"access_token":"tok-e2e","expires_in":7200}`)
		case r.Method == "POST" && r.URL.Path == "/v2/users/USER42/messages":
			messages = append(messages, g)
			io.WriteString(w, `{"id":"m1"}`)
		default:
			other = append(other, g)
			w.WriteHeader(404)
		}
	}))
	count := func() int { mu.Lock(); defer mu.Unlock(); return len(messages) }

	const window = 2 * time.Second
	settings := t.TempDir()
	writeFile(t, filepath.Join(settings, "env"), []byte("QQBOT_APP_ID=app1234\nexport QQBOT_CLIENT_SECRET=\"secret5678\"\nCLAW_HOOK_TARGET=qqbot:c2c:USER42\n"))
	e := startEngine(t, engineOpts{settings: settings, platform: srv.URL, extra: []string{"--notify-after", window.String(), "--notify-soon", "300ms"}})
	if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the away switch on: HTTP %d %s", r.status, r.body)
	}
	f := newFixture(t, e, "qq_proj")
	f.hold(t)
	names := []string{"a.md", "b.md", "c.md", "d.md"}
	for _, n := range names {
		writeFile(t, f.doc(n), []byte("text of "+n+"\n"))
	}
	hashD := f.hash(t, "openspec/d.md")

	t0 := time.Now()
	for _, n := range names {
		f.mark(t, "openspec/"+n)
	}
	// d.md leaves the inbox before the message leaves: it is not named.
	if r := e.do(t, "POST", "/v1/projects/qq_proj/comments", map[string]any{"item": f.docItem("d.md"), "text": "", "hash": hashD}); r.status != 201 {
		t.Fatalf("quick reject: HTTP %d %s", r.status, r.body)
	}
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Ship it?", "options": []map[string]any{{"label": "yes", "detail": "ship it now"}, {"label": "no", "detail": "wait a day"}}})
	asked := time.Now()
	if el := asked.Sub(t0); el > window-200*time.Millisecond {
		t.Fatalf("the marks took %s, longer than the %s Notify gathers: this machine is too slow for the test", el, window)
	}

	if !waitUntil(5*time.Second, func() bool { return count() > 0 }) {
		mu.Lock()
		t.Fatalf("no message reached the QQ stand-in within 5s (token calls %d, other %v)", len(tokens), other)
	}
	time.Sleep(window + 500*time.Millisecond) // more than one window: the items it took along are not told again
	mu.Lock()
	if len(messages) != 1 {
		mu.Unlock()
		t.Fatalf("the QQ stand-in got %d messages, want exactly 1: %+v", len(messages), messages)
	}
	m := messages[0]
	if want := "qq_proj · cc asks: Ship it? A yes · B no\nqq_proj · to review: w1:openspec/a.md, w1:openspec/b.md, w1:openspec/c.md"; m.body["content"] != want {
		t.Errorf("message content %q, want %q", m.body["content"], want)
	}
	if m.auth != "QQBot tok-e2e" {
		t.Errorf("message Authorization %q, want the token taken", m.auth)
	}
	if d := m.at.Sub(asked); d > window {
		t.Errorf("the message left %s after the question: a question leaves within seconds, not after the %s of an item", d, window)
	}
	if len(tokens) != 1 || tokens[0].body["appId"] != "app1234" || tokens[0].body["clientSecret"] != "secret5678" {
		t.Errorf("token calls: %+v, want one with the env's app id and secret", tokens)
	}
	if len(other) != 0 {
		t.Errorf("unexpected calls to the QQ stand-in: %+v", other)
	}
	mu.Unlock()

	// Something an agent marks later is told in a message of its own, after Notify gathered.
	writeFile(t, f.doc("e.md"), []byte("text of e.md\n"))
	t1 := time.Now()
	f.mark(t, "openspec/e.md")
	if !waitUntil(window+5*time.Second, func() bool { return count() > 1 }) {
		t.Fatalf("no second message within %s of a new item entering the inbox", window+5*time.Second)
	}
	mu.Lock()
	defer mu.Unlock()
	if c, _ := messages[1].body["content"].(string); c != "qq_proj · to review: w1:openspec/e.md" {
		t.Errorf("second message content %q, want one about e.md alone", c)
	}
	if d := messages[1].at.Sub(t1); d < window-100*time.Millisecond {
		t.Errorf("the second message left %s after the new item: Notify did not gather for %s", d, window)
	}
	if len(tokens) != 1 {
		t.Errorf("the second message took a token again: %d token calls", len(tokens))
	}
	// No key in any log line.
	if log := e.log.String(); strings.Contains(log, "secret5678") || strings.Contains(log, "tok-e2e") {
		t.Errorf("the hub's log holds a key:\n%s", log)
	}
}
