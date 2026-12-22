package main

// End-to-end closing tests of the stream and the inbox through HTTP: each change master kept is
// told by its event, a reader that connects afterwards reads the same through the GETs, the inbox
// lists its three kinds over three projects in master's order, a section's compiled PDF is the
// whole document's and named in its header, and files that say nothing of the content are left out.

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// stE2EWait waits for an event of the name whose data holds every one of parts.
func stE2EWait(t *testing.T, events <-chan sndE2EEvent, what, name string, parts ...string) sndE2EEvent {
	t.Helper()
	seen := sndE2EUntil(t, events, what, func(ev sndE2EEvent) bool {
		if ev.name != name {
			return false
		}
		for _, p := range parts {
			if !strings.Contains(ev.data, p) {
				return false
			}
		}
		return true
	})
	return seen[len(seen)-1]
}

// stE2EWorktree waits for a worktrees.changed of the fixture's project after which its worktree
// is as want says: the event carries the project alone, and the reader asks for the worktrees.
func stE2EWorktree(t *testing.T, f *fixture, events <-chan sndE2EEvent, what string, want func(*e2eWorktreeT) bool) {
	t.Helper()
	sndE2EUntil(t, events, "worktrees.changed for "+what, func(ev sndE2EEvent) bool {
		var d struct {
			Project string `json:"project"`
		}
		if ev.name != "worktrees.changed" || json.Unmarshal([]byte(ev.data), &d) != nil || d.Project != f.project {
			return false
		}
		w := f.worktree(t, f.wt)
		return w != nil && want(w)
	})
}

// TestStreamE2EEveryChangeIsTold: each change master kept is told by its event, and a reader that
// connects afterwards reads the same through the GETs.
func TestStreamE2EEveryChangeIsTold(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "vggt_any")
	events := sndE2EStream(t, e)
	project := "/v1/projects/vggt_any"
	const rel = "openspec/changes/depth/proposal.md"
	item := f.item(rel)

	// A project's priority.
	if r := e.do(t, "PATCH", project, map[string]any{"priority": 3}); r.status != 200 {
		t.Fatalf("set the priority: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "projects.changed for the priority", "projects.changed", `"id":"vggt_any"`, `"priority":3`)
	// A worktree's holder.
	f.hold(t)
	stE2EWorktree(t, f, events, "the holder", func(w *e2eWorktreeT) bool { return w.Holder != nil && w.Holder.Client == "cc" && w.Holder.Gen == 1 })
	// A mark: the item whole, with its facts.
	writeFile(t, f.path(rel), []byte("one\n"))
	f.mark(t, rel)
	ev := stE2EWait(t, events, "items.changed for the mark", "items.changed", `"item":"`+item+`"`, `"state":"needs_review"`, `"marked":true`)
	for _, fact := range []string{`"project":"vggt_any"`, `"worktree":"w1"`, `"kind":"markdown"`, `"by":"cc"`, `"gone":false`, `"last":""`, `"baseline":false`,
		`"held":false`, `"check":null`, `"unchecked":false`, `"hash":"` + f.hash(t, rel) + `"`, `"comments":[]`} {
		if !strings.Contains(ev.data, fact) {
			t.Errorf("items.changed for a mark lacks %s: %s", fact, ev.data)
		}
	}
	stE2EWait(t, events, "inbox.changed for the mark", "inbox.changed", `"vggt_any"`)
	stE2EWorktree(t, f, events, "the item that waits", func(w *e2eWorktreeT) bool {
		return w.Waits == 1 && strings.Join(w.Openspec, ",") == "depth"
	})
	// A check.
	f.check(t, rel)
	stE2EWait(t, events, "items.changed for the check", "items.changed", `"item":"`+item+`"`, `"check":{"by":"cx","at":"`)
	// An approval is held; a Send releases it.
	if r := e.do(t, "POST", project+"/approve", map[string]any{"item": item, "hash": f.hash(t, rel)}); r.status != 200 {
		t.Fatalf("approve: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "items.changed for the approval", "items.changed", `"state":"approved"`, `"held":true`, `"unchecked":false`)
	stE2EWait(t, events, "projects.changed for the held approval", "projects.changed", `"held":1`)
	stE2EWorktree(t, f, events, "the approval held", func(w *e2eWorktreeT) bool { return w.Held == 1 && w.Approved == 1 && w.Waits == 0 && w.Unread == 0 })
	if r := e.do(t, "POST", project+"/send", map[string]any{}); r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "items.changed for the Send", "items.changed", `"state":"approved"`, `"held":false`)
	stE2EWait(t, events, "inbox.changed for the Send", "inbox.changed", `"vggt_any"`)
	stE2EWait(t, events, "projects.changed for the Send", "projects.changed", `"held":0`)
	stE2EWorktree(t, f, events, "the Send", func(w *e2eWorktreeT) bool { return w.Held == 0 && w.Unread == 1 && w.UnreadSince != "" && w.Settled })
	// A question and its answer.
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Which loss?", "options": []map[string]any{{"label": "L1", "detail": "plain"}, {"label": "L2", "detail": "smooth"}}})
	qev := stE2EWait(t, events, "questions.changed for the question", "questions.changed", `"question":"Which loss?"`, `"by":"cc"`, `"worktree":"w1"`, `"answer":null`)
	stE2EWait(t, events, "inbox.changed for the question", "inbox.changed", `"vggt_any"`)
	var qd struct {
		Question struct {
			ID int64 `json:"id"`
		} `json:"question"`
	}
	json.Unmarshal([]byte(qev.data), &qd)
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", qd.Question.ID), map[string]any{"options": []string{"A"}}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "questions.changed for the answer", "questions.changed", `"answer":{"options":["A"]`)
	stE2EWait(t, events, "inbox.changed for the answer", "inbox.changed", `"vggt_any"`)
	stE2EWorktree(t, f, events, "the answer", func(w *e2eWorktreeT) bool { return w.Unread == 2 })
	// The holder's read: the answer's question is dropped, and nothing is unread.
	if rd := f.read(t); len(rd.Approved) != 1 || len(rd.Answers) != 1 || !rd.Settled {
		t.Fatalf("the holder's read: %+v", rd)
	}
	stE2EWait(t, events, "questions.changed for the read", "questions.changed", `"vggt_any"`)
	stE2EWorktree(t, f, events, "the read", func(w *e2eWorktreeT) bool { return w.Unread == 0 && w.UnreadSince == "" })
	// Things done and I know.
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "The proposal is in."})
	stE2EWait(t, events, "notices.changed for things done", "notices.changed", `"vggt_any"`)
	stE2EWait(t, events, "inbox.changed for things done", "inbox.changed", `"vggt_any"`)
	ns := e.notices(t)
	if len(ns) != 1 {
		t.Fatalf("things done as the inbox lists it: %+v", ns)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/notices/%d/known", ns[0].ID), map[string]any{}); r.status != 200 {
		t.Fatalf("I know: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "notices.changed for I know", "notices.changed", `"vggt_any"`)
	stE2EWait(t, events, "inbox.changed for I know", "inbox.changed", `"vggt_any"`)
	// The switch.
	if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the switch: HTTP %d %s", r.status, r.body)
	}
	stE2EWait(t, events, "away.changed", "away.changed", `"away":true`)
	stE2EWait(t, events, "notify.changed", "notify.changed", `"away":true`, `"channel":"qq"`, `"failed":[`, `"unsure":[`)
	// Another agent takes the worktree.
	other := startMCPAs(t, e.url, "ag")
	other.take(t, f.dir)
	stE2EWorktree(t, f, events, "the new holder", func(w *e2eWorktreeT) bool { return w.Holder != nil && w.Holder.Client == "ag" && w.Holder.Gen == 2 })

	// A reader that connects now reads the same through the GETs.
	var projects []struct {
		ID       string `json:"id"`
		Priority int64  `json:"priority"`
		Held     int    `json:"held"`
	}
	e.do(t, "GET", "/v1/projects", nil).decode(t, &projects)
	if len(projects) != 1 || projects[0].Priority != 3 || projects[0].Held != 0 {
		t.Errorf("GET /v1/projects: %+v", projects)
	}
	if it := e.item(t, "vggt_any", item); it == nil || it.State != "approved" || it.Held {
		t.Errorf("GET items: %+v", it)
	}
	var a awayT
	e.do(t, "GET", "/v1/away", nil).decode(t, &a)
	if n := ntE2ENotify(t, e); !a.Away || !n.Away || n.Since != a.Since {
		t.Errorf("GET /v1/away %+v and /v1/notify %+v", a, n)
	}
	if in := e.inbox(t); len(in) != 0 {
		t.Errorf("GET /v1/inbox: %+v", in)
	}
	if w := f.worktree(t, "w1"); w == nil || w.Holder == nil || w.Holder.Client != "ag" || !w.Settled || w.Approved != 1 || w.Unread != 0 {
		t.Errorf("GET worktrees: %+v", w)
	}
	// The goals went with their events and their routes.
	if r := e.do(t, "GET", project+"/goals", nil); r.status != 404 {
		t.Errorf("GET goals: HTTP %d, want 404", r.status)
	}
}

// TestStreamE2EInboxThreeKindsInOrder: GET /v1/inbox lists its three kinds (item, question, done
// notice) over three projects in master's order: project priority first, then oldest first, each
// entry with its time.
func TestStreamE2EInboxThreeKindsInOrder(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	low := newFixture(t, e, "low")
	high := newFixture(t, e, "high")
	doneHigh := newFixture(t, e, "done-high")
	for _, id := range []string{"high", "done-high"} {
		if r := e.do(t, "PATCH", "/v1/projects/"+id, map[string]any{"priority": 3}); r.status != 200 {
			t.Fatalf("set the priority of %s: HTTP %d %s", id, r.status, r.body)
		}
	}
	for _, f := range []*fixture{low, high} {
		f.hold(t)
		writeFile(t, f.doc("a.md"), []byte("a\n"))
		f.mark(t, "openspec/a.md")
		time.Sleep(5 * time.Millisecond)
		f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Go in " + f.project + "?", "options": []map[string]any{{"label": "y", "detail": "yes"}, {"label": "n", "detail": "no"}}})
		time.Sleep(5 * time.Millisecond)
	}
	doneHigh.hold(t)
	doneHigh.mcp.ok(t, "done", map[string]any{"agent": doneHigh.agent, "text": "Done."})
	r := e.do(t, "GET", "/v1/inbox", nil)
	var in []struct {
		Type     string                                     `json:"type"`
		At       string                                     `json:"at"`
		Item     *struct{ Project, Item, State, At string } `json:"item"`
		Question *struct{ Project, Question, At string }    `json:"question"`
		Notice   *struct{ Project, Kind, Agent, At string } `json:"notice"`
	}
	r.decode(t, &in)
	var got []string
	for _, en := range in {
		at := ""
		switch {
		case en.Type == "item" && en.Item != nil && en.Question == nil && en.Notice == nil:
			got = append(got, en.Item.Project+" item")
			at = en.Item.At
			if en.Item.State != "needs_review" || en.Item.Item != "w1:openspec/a.md" {
				t.Errorf("an item entry: %+v", en.Item)
			}
		case en.Type == "question" && en.Question != nil && en.Item == nil && en.Notice == nil:
			got = append(got, en.Question.Project+" question")
			at = en.Question.At
		case en.Type == "notice" && en.Notice != nil && en.Item == nil && en.Question == nil:
			got = append(got, en.Notice.Project+" "+en.Notice.Kind)
			at = en.Notice.At
			if en.Notice.Agent != "cc" {
				t.Errorf("a notice entry: %+v", en.Notice)
			}
		default:
			t.Fatalf("an entry of no kind: %s", r.body)
		}
		if en.At == "" || en.At != at {
			t.Errorf("an entry whose time is %q, its thing's %q: %s", en.At, at, r.body)
		}
	}
	want := "high item | high question | done-high done | low item | low question"
	if strings.Join(got, " | ") != want {
		t.Fatalf("GET /v1/inbox:\n%s\nwant:\n%s", strings.Join(got, " | "), want)
	}
	// Master's priority moves a project: low, set above the others, comes first.
	if r := e.do(t, "PATCH", "/v1/projects/low", map[string]any{"priority": 7}); r.status != 200 {
		t.Fatalf("set the priority of low: HTTP %d %s", r.status, r.body)
	}
	first := e.inbox(t)
	if len(first) != 5 || first[0].Item == nil || first[0].Item.Project != "low" || first[1].Question == nil || first[1].Question.Project != "low" {
		t.Errorf("the inbox after low was set above: %+v", first)
	}
	// What no longer waits leaves: an approved item, an answered question, a notice master knows.
	if r := e.do(t, "POST", "/v1/projects/low/approve", map[string]any{"item": "w1:openspec/a.md", "hash": low.hash(t, "openspec/a.md")}); r.status != 200 {
		t.Fatalf("approve: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", first[1].Question.ID), map[string]any{"text": "go"}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/notices/%d/known", e.notices(t)[0].ID), map[string]any{}); r.status != 200 {
		t.Fatalf("I know: HTTP %d %s", r.status, r.body)
	}
	got = nil
	for _, en := range e.inbox(t) {
		switch {
		case en.Item != nil:
			got = append(got, en.Item.Project+" item")
		case en.Question != nil:
			got = append(got, en.Question.Project+" question")
		case en.Notice != nil:
			got = append(got, "notice")
		}
	}
	if strings.Join(got, " | ") != "high item | high question" {
		t.Errorf("the inbox after low's and done-high's were decided: %v", got)
	}
}

// A section's compiled PDF is the whole document's, named in X-Hub-Compiled.
func TestCompiledE2EIsTheDocuments(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "paper")
	whole := append(append([]byte{}, rgContractPDF...), []byte("% the whole paper\n")...)
	writeFile(t, f.doc("paper/main.pdf"), whole)
	writeFile(t, f.doc("paper/main.tex"), []byte("\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\end{document}\n"))
	writeFile(t, f.doc("paper/sections/02-method.tex"), []byte("\\section{Method}\nWe freeze the encoder.\n"))
	at := time.Now().Add(-time.Hour)
	os.Chtimes(f.doc("paper/sections/02-method.tex"), at, at)
	os.Chtimes(f.doc("paper/main.pdf"), at.Add(time.Minute), at.Add(time.Minute))
	section := f.docItem("paper/sections/02-method.tex")
	f.waits(t, section, f.docItem("paper/main.tex"))
	file := "/v1/projects/paper/file?item=" + url.QueryEscape(section)
	r := e.do(t, "GET", file+"&compiled=1", nil)
	if r.status != 200 || string(r.body) != string(whole) || r.header.Get("Content-Type") != "application/pdf" ||
		r.header.Get("X-Hub-Compiled") != "openspec/paper/main.pdf" || r.header.Get("X-Hub-Compiled-Stale") != "" ||
		r.header.Get("X-Hub-Hash") != f.hash(t, "openspec/paper/main.pdf") {
		t.Fatalf("the section's compiled PDF: HTTP %d, %d bytes, %v", r.status, len(r.body), r.header)
	}
	if h := e.do(t, "HEAD", file+"&compiled=1", nil); h.status != 200 || len(h.body) != 0 || h.header.Get("X-Hub-Compiled") != "openspec/paper/main.pdf" ||
		h.header.Get("X-Hub-Hash") != r.header.Get("X-Hub-Hash") {
		t.Errorf("HEAD of the compiled PDF: HTTP %d %v", h.status, h.header)
	}
	// The source itself carries no such header.
	if s := e.do(t, "GET", file, nil); s.status != 200 || s.header.Get("X-Hub-Compiled") != "" || s.header.Get("X-Hub-Compiled-Stale") != "" {
		t.Errorf("the source: HTTP %d, X-Hub-Compiled %q", s.status, s.header.Get("X-Hub-Compiled"))
	}
	// The document itself is reviewed beside that same PDF.
	if d := e.do(t, "GET", "/v1/projects/paper/file?item="+url.QueryEscape(f.docItem("paper/main.tex"))+"&compiled=1", nil); d.status != 200 ||
		d.header.Get("X-Hub-Compiled") != "openspec/paper/main.pdf" || d.header.Get("X-Hub-Hash") != r.header.Get("X-Hub-Hash") {
		t.Errorf("the document's compiled PDF: HTTP %d %v", d.status, d.header)
	}
	// A PDF older than the item's source says so, on GET and HEAD, and not on the source; built
	// again, it no longer does.
	now := time.Now()
	os.Chtimes(f.doc("paper/sections/02-method.tex"), now, now)
	for _, method := range []string{"GET", "HEAD"} {
		if s := e.do(t, method, file+"&compiled=1", nil); s.status != 200 || s.header.Get("X-Hub-Compiled-Stale") != "1" {
			t.Errorf("%s of a PDF older than its source: HTTP %d, X-Hub-Compiled-Stale %q, want 1", method, s.status, s.header.Get("X-Hub-Compiled-Stale"))
		}
	}
	if s := e.do(t, "GET", file, nil); s.header.Get("X-Hub-Compiled-Stale") != "" {
		t.Errorf("the source carries X-Hub-Compiled-Stale")
	}
	os.Chtimes(f.doc("paper/main.pdf"), now.Add(time.Second), now.Add(time.Second))
	if s := e.do(t, "GET", file+"&compiled=1", nil); s.status != 200 || s.header.Get("X-Hub-Compiled-Stale") != "" {
		t.Errorf("the PDF built again: HTTP %d, X-Hub-Compiled-Stale %q", s.status, s.header.Get("X-Hub-Compiled-Stale"))
	}
	// Approved with that PDF as shown, it is the one kept: compiled and base answer it after a rebuild.
	it := e.item(t, "paper", section)
	if a := e.do(t, "POST", "/v1/projects/paper/approve", map[string]any{"item": it.Item, "hash": it.Hash, "compiled": r.header.Get("X-Hub-Hash")}); a.status != 200 {
		t.Fatalf("approve: HTTP %d %s", a.status, a.body)
	}
	writeFile(t, f.doc("paper/main.pdf"), append(append([]byte{}, whole...), []byte("% rebuilt\n")...))
	kept := e.do(t, "GET", file+"&compiled=1&base=1", nil)
	if kept.status != 200 || string(kept.body) != string(whole) || kept.header.Get("X-Hub-Base") != "approved" || kept.header.Get("X-Hub-Hash") != r.header.Get("X-Hub-Hash") {
		t.Fatalf("the kept PDF: HTTP %d, %d bytes, %v", kept.status, len(kept.body), kept.header)
	}
	// The document beside it was not approved: nothing was kept for it.
	if d := e.do(t, "GET", "/v1/projects/paper/file?item="+url.QueryEscape(f.docItem("paper/main.tex"))+"&compiled=1&base=1", nil); d.status != 404 {
		t.Errorf("the kept PDF of the document never approved: HTTP %d %s, want 404", d.status, d.body)
	}
	// A name with a space and a letter beyond ASCII is sent URL-escaped, slashes kept.
	writeFile(t, f.doc("talk é/main.pdf"), rgContractPDF)
	writeFile(t, f.doc("talk é/main.tex"), []byte("\\documentclass{beamer}\n"))
	talk := f.docItem("talk é/main.tex")
	f.waits(t, talk)
	if r := e.do(t, "GET", "/v1/projects/paper/file?item="+url.QueryEscape(talk)+"&compiled=1", nil); r.status != 200 || r.header.Get("X-Hub-Compiled") != "openspec/talk%20%C3%A9/main.pdf" {
		t.Errorf("a path with a space: HTTP %d, X-Hub-Compiled %q", r.status, r.header.Get("X-Hub-Compiled"))
	}
}

// Files that say nothing of the content are left out of the tree, never wait, and an agent's call
// to put one in review or to check it is refused in words that say why.
func TestLeftOutE2E(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "depth-paper")
	writeFile(t, f.path(".gitignore"), []byte("*.tmp\n"))
	for _, rel := range []string{"paper/main.tex", "paper/main.aux", "paper/main.log", "changes/indoor-depth/paper/paper.yaml",
		"changes/indoor-depth/proposal.md", "x.tmp", "changes/indoor-depth/findings/run.log"} {
		writeFile(t, f.doc(rel), []byte("content of "+rel+"\n"))
	}
	if !waitUntil(e2eWatchWait, func() bool {
		return e.item(t, "depth-paper", f.docItem("paper/main.tex")) != nil && e.item(t, "depth-paper", f.docItem("changes/indoor-depth/proposal.md")) != nil
	}) {
		t.Fatalf("the changed files do not wait: %+v", e.items(t, "depth-paper"))
	}
	var names []string
	for _, it := range e.items(t, "depth-paper") {
		names = append(names, it.Item)
	}
	if got := strings.Join(names, " "); got != "w1:openspec/changes/indoor-depth/proposal.md w1:openspec/paper/main.tex" {
		t.Fatalf("the items: %s", got)
	}
	var tree struct {
		Files []struct {
			Path     string `json:"path"`
			Evidence bool   `json:"evidence"`
		} `json:"files"`
	}
	e.do(t, "GET", "/v1/projects/depth-paper/tree?worktree=w1", nil).decode(t, &tree)
	var paths []string
	for _, f := range tree.Files {
		paths = append(paths, f.Path)
		if want := f.Path == "changes/indoor-depth/findings/run.log"; f.Evidence != want {
			t.Errorf("the tree says evidence %v of %s", f.Evidence, f.Path)
		}
	}
	if got := strings.Join(paths, " "); got != "changes/indoor-depth/findings/run.log changes/indoor-depth/proposal.md paper/main.tex project.md" {
		t.Fatalf("the tree lists: %s", got)
	}
	// One look more, and still none of them waits.
	time.Sleep(3500 * time.Millisecond)
	if items := e.items(t, "depth-paper"); len(items) != 2 {
		t.Fatalf("after another look the items are %+v", items)
	}
	// An agent's mark on one is refused in words that say why, and so is a check of it.
	f.hold(t)
	out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/paper/main.aux", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/paper/main.aux: a build file of main.tex: master does not review it") {
		t.Fatalf("a mark on a build file: %+v", out)
	}
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/changes/indoor-depth/paper/paper.yaml", "kind": "text", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/changes/indoor-depth/paper/paper.yaml: ") || !strings.Contains(out.Text, "master does not review it") {
		t.Fatalf("a mark on paper.yaml: %+v", out)
	}
	for _, rel := range []string{"openspec/paper/main.log", "openspec/changes/indoor-depth/paper/paper.yaml"} {
		out := f.checker.call(t, "check", map[string]any{"project": "depth-paper", "worktree": "w1", "items": []map[string]any{{"item": rel, "hash": f.hash(t, rel)}}})
		if !out.IsErr || !strings.Contains(out.Text, "w1:"+rel) || !strings.Contains(out.Text, "master does not review it") {
			t.Errorf("a check of %s: %+v", rel, out)
		}
	}
	// Evidence is refused too: master reads it and decides nothing on it.
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/changes/indoor-depth/findings/run.log", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "is evidence") {
		t.Errorf("a mark on evidence: %+v", out)
	}
	if items := e.items(t, "depth-paper"); len(items) != 2 {
		t.Fatalf("after the refused calls the items are %+v", items)
	}
}
