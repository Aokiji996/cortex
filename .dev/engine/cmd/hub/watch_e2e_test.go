package main

// End-to-end tests of every changed file waiting, over HTTP against the built hub: a file of a
// worktree that no agent marked appears in review and in the inbox at one of the hub's looks
// (a look every three seconds), told on the stream; file?base=1 answers what it is compared with
// and says so; the diff starts from the baseline; a deletion is served as gone; the worktrees
// request answers whether a worktree is settled. Every top-level helper starts with wtE2E.

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// wtE2EProject makes a project whose main checkout holds a committed doc, a LaTeX source with its
// PDF and a file of code, lets the hub find it, and makes the worktree calib off that commit: what
// the worktree's files are compared with. It answers the main checkout and the worktree's folder.
func wtE2EProject(t *testing.T, e *engineProc, id string) (repo, wt string) {
	t.Helper()
	repo = e2eMakeProject(t, e.workspace, id)
	writeFile(t, filepath.Join(repo, "openspec", "specs", "a.md"), []byte("# A\n\nAs it started.\n"))
	writeFile(t, filepath.Join(repo, "openspec", "paper", "main.tex"), []byte("\\documentclass{article}\n"))
	writeFile(t, filepath.Join(repo, "openspec", "paper", "main.pdf"), rgContractPDF)
	writeFile(t, filepath.Join(repo, "src", "loss.py"), []byte("loss = 1\n"))
	e2eCommit(t, repo, "the baseline")
	if p := e.project(t, id); p == nil || !p.There {
		t.Fatalf("the hub found no project %s: %+v", id, e.projects(t))
	}
	return repo, e2eWorktree(t, repo, "calib")
}

// wtE2EWaitItem waits for the stream to tell an item of the project, at one of the hub's looks.
func wtE2EWaitItem(t *testing.T, events <-chan addEvent, project, item string) map[string]any {
	t.Helper()
	deadline := time.After(e2eWatchWait)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				t.Fatalf("the stream ended before %s was told", item)
			}
			if ev.name != "items.changed" {
				continue
			}
			var d struct {
				Project string         `json:"project"`
				Item    string         `json:"item"`
				Review  map[string]any `json:"review"`
			}
			json.Unmarshal([]byte(ev.data), &d)
			if d.Project == project && d.Item == item {
				return d.Review
			}
		case <-deadline:
			t.Fatalf("no items.changed for %s within %s", item, e2eWatchWait)
		}
	}
}

func TestWatchE2EChangedFileWaits(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	repo, wt := wtE2EProject(t, e, "wat")
	events := addStream(t, e)
	const doc, tex = "calib:openspec/specs/a.md", "calib:openspec/paper/main.tex"
	writeFile(t, filepath.Join(wt, "openspec", "specs", "a.md"), []byte("# A\n\nEdited by hand.\n"))
	review := wtE2EWaitItem(t, events, "wat", doc)
	if review == nil || review["state"] != "needs_review" || review["by"] != "" || review["marked"] != false || review["baseline"] != true ||
		review["worktree"] != "calib" || review["kind"] != "markdown" {
		t.Fatalf("the edited doc is told as %v", review)
	}
	inInbox := false
	for _, en := range e.inbox(t) {
		inInbox = inInbox || (en.Item != nil && en.Item.Project == "wat" && en.Item.Item == doc)
	}
	if !inInbox {
		t.Error("the edited doc is not in the inbox")
	}
	// What it is compared with, and the diff from it.
	r := e.do(t, "GET", "/v1/projects/wat/file?item="+url.QueryEscape(doc)+"&base=1", nil)
	if r.status != 200 || string(r.body) != "# A\n\nAs it started.\n" || r.header.Get("X-Hub-Base") != "baseline" ||
		r.header.Get("X-Hub-Hash") != mustGit(t, repo, "rev-parse", "HEAD:openspec/specs/a.md") {
		t.Errorf("base=1 of a doc never approved: HTTP %d %q %v", r.status, r.body, r.header)
	}
	r = e.do(t, "GET", "/v1/projects/wat/diff?item="+url.QueryEscape(doc), nil)
	if r.status != 200 || !strings.Contains(string(r.body), "-As it started.") || !strings.Contains(string(r.body), "+Edited by hand.") {
		t.Errorf("the diff from the baseline: HTTP %d %s", r.status, r.body)
	}
	// The latex item's PDF in the baseline, for a source never approved.
	writeFile(t, filepath.Join(wt, "openspec", "paper", "main.tex"), []byte("\\documentclass{article}\n% edited\n"))
	wtE2EWaitItem(t, events, "wat", tex)
	r = e.do(t, "GET", "/v1/projects/wat/file?item="+url.QueryEscape(tex)+"&compiled=1&base=1", nil)
	if r.status != 200 || string(r.body) != string(rgContractPDF) || r.header.Get("X-Hub-Base") != "baseline" || r.header.Get("Content-Type") != "application/pdf" {
		t.Errorf("compiled=1&base=1 of a latex item never approved: HTTP %d %v", r.status, r.header)
	}
	// Approved, base=1 says so.
	hash := e2eHash(t, wt, "openspec/specs/a.md")
	if r := e.do(t, "POST", "/v1/projects/wat/approve", map[string]any{"item": doc, "hash": hash}); r.status != 200 {
		t.Fatalf("approve: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/wat/file?item="+url.QueryEscape(doc)+"&base=1", nil); r.status != 200 || r.header.Get("X-Hub-Base") != "approved" {
		t.Errorf("base=1 of an approved doc: HTTP %d %v", r.status, r.header)
	}
	// A deleted doc of the baseline waits as a deletion, and its file is gone.
	os.Remove(filepath.Join(wt, "openspec", "paper", "main.tex"))
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "wat", tex)
		return it != nil && it.Hash == "gone"
	}) {
		t.Errorf("the deleted source: %+v", e.item(t, "wat", tex))
	}
	if it := e.item(t, "wat", tex); it == nil || !it.Gone || it.State != "needs_review" {
		t.Errorf("the deleted source waits as %+v, want a deletion", it)
	}
	r = e.do(t, "GET", "/v1/projects/wat/file?item="+url.QueryEscape(tex), nil)
	if r.status != 404 || r.header.Get("X-Hub-Hash") != "gone" || r.errCode() != "gone" {
		t.Errorf("the file of a deletion: HTTP %d %v %s", r.status, r.header, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/wat/file?item="+url.QueryEscape(tex)+"&base=1", nil); r.status != 200 || r.header.Get("X-Hub-Base") != "baseline" {
		t.Errorf("base=1 of a deletion: HTTP %d %v", r.status, r.header)
	}
	// The tree marks evidence; it names no evidence folders any more.
	writeFile(t, filepath.Join(wt, "openspec", "changes", "depth", "findings", "x.md"), []byte("x\n"))
	writeFile(t, filepath.Join(wt, "openspec", "experiments", "run.md"), []byte("a settled record\n"))
	r = e.do(t, "GET", "/v1/projects/wat/tree?worktree=calib", nil)
	var tr struct {
		Files []struct {
			Path     string `json:"path"`
			Type     string `json:"type"`
			Evidence bool   `json:"evidence"`
		} `json:"files"`
	}
	r.decode(t, &tr)
	ev, record := false, false
	for _, f := range tr.Files {
		switch f.Path {
		case "changes/depth/findings/x.md":
			ev = f.Evidence && f.Type == "markdown"
		case "experiments/run.md":
			record = !f.Evidence && f.Type == "markdown"
		}
	}
	if !ev || !record || strings.Contains(string(r.body), "evidence_folders") {
		t.Errorf("the tree of the worktree: %s", r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/wat/doc?worktree=calib&path="+url.QueryEscape("changes/depth/findings/x.md"), nil); r.status != 200 {
		t.Errorf("doc of evidence: HTTP %d", r.status)
	}
	// Evidence takes no decision: it never waits, while a record under openspec/experiments does.
	e.waitItem(t, "wat", "calib:openspec/experiments/run.md")
	if it := e.item(t, "wat", "calib:openspec/changes/depth/findings/x.md"); it != nil {
		t.Errorf("evidence waits for master: %+v", it)
	}
}

// TestWorktreesRoute: an edit of a worktree's branch waits, and the worktree is settled once every
// item of it is approved and sent; the tool items and the holder's read say so too.
func TestWorktreesRoute(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	_, wt := wtE2EProject(t, e, "wat")
	events := addStream(t, e)
	holder := startMCP(t, e.url)
	tk := holder.take(t, wt)
	if tk.Agent != "wat/calib~1" || tk.Worktree != "calib" || tk.Path != wt {
		t.Fatalf("the take of calib: %+v", tk)
	}
	// An edit of the worktree's branch waits too, and the worktree is settled once it is approved
	// and sent.
	writeFile(t, filepath.Join(wt, "src", "loss.py"), []byte("loss = 2\n"))
	review := wtE2EWaitItem(t, events, "wat", "calib:src/loss.py")
	if review == nil || review["kind"] != "code" || review["state"] != "needs_review" || review["baseline"] != true {
		t.Errorf("the edited code is told as %v", review)
	}
	type wtT struct {
		Name    string `json:"name"`
		Waits   int    `json:"waits"`
		Held    int    `json:"held"`
		Unread  int    `json:"unread"`
		Settled bool   `json:"settled"`
	}
	var ws []wtT
	e.do(t, "GET", "/v1/projects/wat/worktrees", nil).decode(t, &ws)
	if len(ws) != 1 || ws[0].Name != "calib" || ws[0].Waits != 1 || ws[0].Settled {
		t.Errorf("the worktrees with an edit waiting: %+v", ws)
	}
	// A worktree with nothing in review is not settled: it has no items.
	var st struct {
		Project   string  `json:"project"`
		Items     []itemT `json:"items"`
		Worktrees []wtT   `json:"worktrees"`
	}
	holder.ok(t, "items", map[string]any{"agent": tk.Agent, "state": "approved"}).decode(t, &st)
	if st.Project != "wat" || len(st.Items) != 0 || len(st.Worktrees) != 1 || st.Worktrees[0].Name != "calib" || st.Worktrees[0].Settled || st.Worktrees[0].Waits != 1 {
		t.Errorf("the tool items before any approval: %+v", st)
	}
	code := e2eHash(t, wt, "src/loss.py")
	if r := e.do(t, "POST", "/v1/projects/wat/approve", map[string]any{"item": "calib:src/loss.py", "hash": code}); r.status != 200 {
		t.Fatalf("approve the code: HTTP %d %s", r.status, r.body)
	}
	e.do(t, "GET", "/v1/projects/wat/worktrees", nil).decode(t, &ws)
	if len(ws) != 1 || ws[0].Settled || ws[0].Held != 1 || ws[0].Waits != 0 {
		t.Errorf("the worktrees with the approval not yet sent: %+v", ws)
	}
	// Approved and not yet sent, it is not settled, and its holder's read says so.
	if rd := holder.read(t, tk.Agent); rd.Settled || len(rd.Approved) != 0 {
		t.Errorf("the holder's read before the Send: %+v", rd)
	}
	if r := e.do(t, "POST", "/v1/projects/wat/send", map[string]any{"worktree": "calib"}); r.status != 200 {
		t.Fatalf("send the worktree: HTTP %d %s", r.status, r.body)
	}
	e.do(t, "GET", "/v1/projects/wat/worktrees", nil).decode(t, &ws)
	if len(ws) != 1 || !ws[0].Settled || ws[0].Held != 0 || ws[0].Unread != 1 {
		t.Errorf("the worktrees after the Send: %+v", ws)
	}
	// The tool items answers the worktrees as the request does, to any agent, and marks nothing read.
	other := startMCPAs(t, e.url, "cx")
	// (The paper's PDF stands open for comments beside it: state standing, asked for by none here.)
	other.ok(t, "items", map[string]any{"project": "wat", "state": "approved"}).decode(t, &st)
	if len(st.Worktrees) != 1 || st.Worktrees[0].Name != "calib" || !st.Worktrees[0].Settled || st.Worktrees[0].Unread != 1 ||
		len(st.Items) != 1 || st.Items[0].Item != "calib:src/loss.py" || st.Items[0].State != "approved" {
		t.Errorf("the tool items answers %+v", st)
	}
	// The holder's read after the Send that settled the worktree says it is settled, in its
	// answer and in its words.
	rd := holder.read(t, tk.Agent)
	if !rd.Settled || rd.Worktree != "calib" || rd.Project != "wat" || len(rd.Approved) != 1 || rd.Approved[0].Item != "calib:src/loss.py" ||
		rd.Approved[0].Kind != "code" || !strings.Contains(rd.Next, "settled") {
		t.Errorf("the holder's read after the Send that settled calib: %+v", rd)
	}
	// Master approved the code with no clean check on it: it says so.
	var items []struct {
		Item      string `json:"item"`
		Unchecked bool   `json:"unchecked"`
	}
	e.do(t, "GET", "/v1/projects/wat/items?kind=code&worktree=calib", nil).decode(t, &items)
	if len(items) != 1 || !items[0].Unchecked {
		t.Errorf("the code approved with no check: %+v, want unchecked", items)
	}
	// A comment on the approved item unsettles the worktree: it holds a comment.
	if r := e.do(t, "POST", "/v1/projects/wat/comments", map[string]any{"item": "calib:src/loss.py", "hash": code, "text": "name it"}); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	e.do(t, "GET", "/v1/projects/wat/worktrees", nil).decode(t, &ws)
	if len(ws) != 1 || ws[0].Settled {
		t.Errorf("the worktrees with a comment on the approved item: %+v, want it not settled", ws)
	}
	if rd := holder.read(t, tk.Agent); rd.Settled || len(rd.Comments) != 1 || rd.Comments[0].State != "approved" {
		t.Errorf("the holder's read of the comment: %+v", rd)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/worktrees", nil); r.status != 404 {
		t.Errorf("the worktrees of no project: HTTP %d", r.status)
	}
}
