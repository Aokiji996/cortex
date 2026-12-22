package main

// Master's Send over HTTP, and what it gives a worktree's holder to read over MCP; and the stream
// as these tests read it: sndE2EStream and sndE2EUntil, which other files use too. Every
// top-level name starts with sndE2E.

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

type sndE2EEvent struct{ name, data string }

// sndE2EStream reads the hub's stream into a channel, from its hello on.
func sndE2EStream(t *testing.T, e *engineProc) <-chan sndE2EEvent {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", e.url+"/v1/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	events := make(chan sndE2EEvent, 1024)
	go func() {
		defer close(events)
		defer resp.Body.Close()
		br := bufio.NewReader(resp.Body)
		var ev sndE2EEvent
		for {
			line, err := br.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "":
				if ev.name != "" {
					events <- ev
				}
				ev = sndE2EEvent{}
			case strings.HasPrefix(line, "event:"):
				ev.name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				ev.data += strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			}
		}
	}()
	select {
	case ev := <-events:
		if ev.name != "hello" {
			t.Fatalf("the stream's first event is %+v", ev)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no hello on the stream")
	}
	return events
}

// sndE2EUntil gathers events until one named name of the project holds the condition, or 5 s.
func sndE2EUntil(t *testing.T, events <-chan sndE2EEvent, what string, done func(sndE2EEvent) bool) []sndE2EEvent {
	t.Helper()
	var seen []sndE2EEvent
	deadline := time.After(5 * time.Second)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				t.Fatalf("the stream ended before %s", what)
			}
			seen = append(seen, ev)
			if done(ev) {
				return seen
			}
		case <-deadline:
			t.Fatalf("not within 5 s: %s; events seen: %+v", what, seen)
		}
	}
}

type sndE2EItem struct {
	Item     string `json:"item"`
	State    string `json:"state"`
	Hash     string `json:"hash"`
	Held     bool   `json:"held"`
	Note     string `json:"note"`
	NoteDone bool   `json:"note_done"`
	Comments []struct {
		Kind string `json:"kind"`
		Text string `json:"text"`
	} `json:"comments"`
}

// sndE2ESent is what a Send answers.
type sndE2ESent struct {
	Items     []sndE2EItem `json:"items"`
	Questions []questionT  `json:"questions"`
	Comments  int          `json:"comments"`
	Approvals int          `json:"approvals"`
	Answers   int          `json:"answers"`
}

// sndE2ENames answers the names of items in the order given.
func sndE2ENames(items []sndE2EItem) string {
	var names []string
	for _, it := range items {
		names = append(names, it.Item)
	}
	return strings.Join(names, " ")
}

type sndE2EProject struct {
	ID   string `json:"id"`
	Held int    `json:"held"`
}

func (f *fixture) sndE2EHash(t *testing.T, item string) string {
	t.Helper()
	it := f.e.item(t, f.project, item)
	if it == nil || it.Hash == "" {
		t.Fatalf("%s is not listed with its hash: %+v", item, it)
	}
	return it.Hash
}

func sndE2EHeld(t *testing.T, e *engineProc, project string) int {
	t.Helper()
	var ps []sndE2EProject
	e.do(t, "GET", "/v1/projects", nil).decode(t, &ps)
	for _, p := range ps {
		if p.ID == project {
			return p.Held
		}
	}
	t.Fatalf("no project %s listed", project)
	return 0
}

// TestE2ESend: master's Send over HTTP and what it gives the worktree's holder over MCP: approvals
// of many items in one request are held until the Send; one Send carries rounds of comments, an
// answer and every approval held, and says so in its answer and on the stream; the worktree lists
// all of it as unread until its holder's read, which brings it once; the note of an approval is
// told and settled with review {settle: true}; a Send of one worktree carries that worktree's
// alone. (That the holder's terminal is woken once per Send belongs to the wake's own tests.)
func TestE2ESend(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "snd")
	f.hold(t)
	item := map[string]string{}
	for _, d := range []string{"a.md", "b.md", "c.md", "d.md"} {
		writeFile(t, f.doc(d), []byte("# "+d+"\n"))
		f.mark(t, "openspec/"+d)
		item[d] = f.docItem(d)
	}
	var q struct {
		ID int64 `json:"id"`
	}
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Which?", "options": []map[string]any{
		{"label": "one", "detail": "the first"}, {"label": "two", "detail": "the second"}}}).decode(t, &q)
	events := sndE2EStream(t, e)
	held := func(n int) func(sndE2EEvent) bool {
		return func(ev sndE2EEvent) bool {
			var d struct {
				Project *sndE2EProject `json:"project"`
			}
			json.Unmarshal([]byte(ev.data), &d)
			return ev.name == "projects.changed" && d.Project != nil && d.Project.ID == "snd" && d.Project.Held == n
		}
	}

	// Approvals of many items: one request, in the order sent; held until the Send.
	r := e.do(t, "POST", "/v1/projects/snd/approve", map[string]any{"items": []map[string]any{
		{"item": item["d.md"], "hash": f.sndE2EHash(t, item["d.md"]), "note": "merge the Discussion"},
		{"item": item["c.md"], "hash": f.sndE2EHash(t, item["c.md"])}}})
	if r.status != 200 {
		t.Fatalf("approve items: HTTP %d %s", r.status, r.body)
	}
	var approved struct {
		Items []sndE2EItem `json:"items"`
	}
	r.decode(t, &approved)
	if len(approved.Items) != 2 || approved.Items[0].Item != item["d.md"] || approved.Items[1].Item != item["c.md"] ||
		!approved.Items[0].Held || approved.Items[0].Note != "merge the Discussion" || approved.Items[0].State != "approved" ||
		!approved.Items[1].Held || approved.Items[1].Note != "" || approved.Items[1].State != "approved" {
		t.Fatalf("approve items answered %+v", approved.Items)
	}
	if n := sndE2EHeld(t, e, "snd"); n != 2 {
		t.Errorf("GET /v1/projects answers held %d, want 2", n)
	}
	// Nothing master gives reaches an agent until master's Send.
	if w := f.worktree(t, "w1"); w.Held != 2 || w.Approved != 2 || w.Waits != 2 || w.Unread != 0 || w.UnreadSince != "" || w.Settled {
		t.Fatalf("the worktree with two approvals held: %+v", w)
	}
	if rd := f.read(t); len(rd.Approved)+len(rd.Comments)+len(rd.Answers) != 0 {
		t.Fatalf("the holder is told approvals that wait for master's Send: %+v", rd)
	}
	sndE2EUntil(t, events, "projects.changed with held 2", held(2))

	// Refusals of the approve request's shapes.
	for name, body := range map[string]any{
		"items beside item":  map[string]any{"item": item["a.md"], "items": []map[string]any{{"item": item["a.md"]}}},
		"a note of nothing":  map[string]any{"item": item["a.md"], "hash": f.sndE2EHash(t, item["a.md"]), "note": " "},
		"items that is none": map[string]any{"items": "a.md"},
		"an empty list":      map[string]any{"items": []any{}},
		"an item named twice": map[string]any{"items": []map[string]any{
			{"item": item["a.md"], "hash": f.sndE2EHash(t, item["a.md"])}, {"item": item["a.md"], "hash": f.sndE2EHash(t, item["a.md"])}}},
		"a note of 2,001 characters": map[string]any{"item": item["a.md"], "hash": f.sndE2EHash(t, item["a.md"]), "note": strings.Repeat("n", 2001)},
	} {
		if r := e.do(t, "POST", "/v1/projects/snd/approve", body); r.status != 400 {
			t.Errorf("%s: HTTP %d %s, want 400", name, r.status, r.body)
		}
	}
	many := make([]map[string]any, 201)
	for i := range many {
		many[i] = map[string]any{"item": fmt.Sprintf("w1:openspec/n%d.md", i), "hash": "x"}
	}
	if r := e.do(t, "POST", "/v1/projects/snd/approve", map[string]any{"items": many}); r.status != 400 || !strings.Contains(string(r.body), "at most 200") {
		t.Errorf("a list of 201 items: HTTP %d %s, want 400: at most 200", r.status, r.body)
	}
	// A list is all or nothing, and its refusal names the item: b.md is not approved beside a.md
	// shown as it no longer is.
	r = e.do(t, "POST", "/v1/projects/snd/approve", map[string]any{"items": []map[string]any{
		{"item": item["b.md"], "hash": f.sndE2EHash(t, item["b.md"])}, {"item": item["a.md"], "hash": strings.Repeat("0", 40)}}})
	if r.status != 409 || r.errCode() != "changed" || !strings.Contains(string(r.body), item["a.md"]+": changed since it was shown") {
		t.Errorf("a list with one item changed since it was shown: HTTP %d %s, want 409 naming it", r.status, r.body)
	}
	for _, d := range []string{"a.md", "b.md"} {
		if it := e.item(t, "snd", item[d]); it == nil || it.State != "needs_review" || it.Held {
			t.Errorf("refused approvals changed %s: %+v", d, it)
		}
	}

	// One Send: comments, an answer and the approvals.
	anchor := map[string]any{"lines": []int{1, 1}, "quote": "a.md"}
	r = e.do(t, "POST", "/v1/projects/snd/send", map[string]any{
		"rounds": []map[string]any{
			{"item": item["b.md"], "hash": f.sndE2EHash(t, item["b.md"]), "comments": []map[string]any{{"text": "why"}}},
			{"item": item["a.md"], "hash": f.sndE2EHash(t, item["a.md"]), "comments": []map[string]any{{"kind": "explain", "anchor": anchor}, {"kind": "approve", "anchor": anchor}}},
		},
		"answers": []map[string]any{{"question": q.ID, "options": []string{"B"}}},
	})
	if r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	var sent sndE2ESent
	r.decode(t, &sent)
	if got, want := sndE2ENames(sent.Items), strings.Join([]string{item["b.md"], item["a.md"], item["c.md"], item["d.md"]}, " "); got != want ||
		sent.Comments != 3 || sent.Approvals != 2 || sent.Answers != 1 || len(sent.Questions) != 1 || sent.Questions[0].ID != q.ID ||
		sent.Questions[0].Answer == nil || strings.Join(sent.Questions[0].Answer.Options, ",") != "B" {
		t.Fatalf("send answered items %q, %d comments, %d approvals, %d answers, questions %+v", got, sent.Comments, sent.Approvals, sent.Answers, sent.Questions)
	}
	if k := sent.Items[1].Comments; len(k) != 2 || k[0].Kind != "explain" || k[0].Text != "Explain this passage" || k[1].Kind != "approve" || k[1].Text != "Approve" {
		t.Errorf("a.md's comments as sent: %+v", k)
	}
	if sent.Items[0].State != "commented" || sent.Items[1].State != "commented" || sent.Items[2].State != "approved" || sent.Items[2].Held || sent.Items[3].Held {
		t.Errorf("the items as sent: %+v", sent.Items)
	}
	// The stream: items.changed for each item, one inbox.changed, projects.changed with held 0,
	// and worktrees.changed, since what the holder has not read changed.
	seen := sndE2EUntil(t, events, "projects.changed with held 0", held(0))
	time.Sleep(200 * time.Millisecond)
drain:
	for {
		select {
		case ev := <-events:
			seen = append(seen, ev)
		default:
			break drain
		}
	}
	changed, inbox, worktrees, questions := map[string]int{}, 0, 0, 0
	for _, ev := range seen {
		var d struct {
			Project string `json:"project"`
			Item    string `json:"item"`
		}
		json.Unmarshal([]byte(ev.data), &d)
		switch ev.name {
		case "items.changed":
			changed[d.Item]++
		case "inbox.changed":
			inbox++
		case "worktrees.changed":
			if d.Project == "snd" {
				worktrees++
			}
		case "questions.changed":
			questions++
		}
	}
	for _, d := range []string{"a.md", "b.md", "c.md", "d.md"} {
		if changed[item[d]] < 1 {
			t.Errorf("the stream told no items.changed of %s after the Send: %v", d, changed)
		}
	}
	if inbox != 1 {
		t.Errorf("the stream told %d inbox.changed after the Send, want 1", inbox)
	}
	if worktrees < 1 || questions != 1 {
		t.Errorf("the stream told %d worktrees.changed and %d questions.changed after the Send, want at least 1 and 1", worktrees, questions)
	}
	if n := sndE2EHeld(t, e, "snd"); n != 0 {
		t.Errorf("held after the Send: %d", n)
	}

	// Everything the Send carried is unread on the worktree at once: three comments, two approvals
	// and the answer. The tool items shows it and marks nothing read.
	w := f.worktree(t, "w1")
	if w.Unread != 6 || w.UnreadSince == "" || w.Held != 0 || w.Commented != 2 || w.Approved != 2 || w.Waits != 0 || w.Settled {
		t.Fatalf("the worktree after the Send: %+v, want 6 things unread", w)
	}
	var st struct {
		Items     []sndE2EItem   `json:"items"`
		Worktrees []e2eWorktreeT `json:"worktrees"`
	}
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent}).decode(t, &st)
	if len(st.Items) != 4 || len(st.Worktrees) != 1 || st.Worktrees[0].Unread != 6 {
		t.Errorf("the tool items after the Send: %+v", st)
	}
	if w := f.worktree(t, "w1"); w.Unread != 6 {
		t.Errorf("the tool items marked something read: unread %d", w.Unread)
	}

	// The holder reads all of it in one read: the comments per item, the approvals with the note,
	// the answer. A second read brings nothing.
	rd := f.read(t)
	notes, comments := map[string]string{}, map[string]int{}
	for _, ap := range rd.Approved {
		notes[ap.Item] = ap.Kind + "/" + ap.Note
	}
	for _, c := range rd.Comments {
		comments[c.Item] = len(c.Comments)
	}
	if len(rd.Approved) != 2 || notes[item["d.md"]] != "markdown/merge the Discussion" || notes[item["c.md"]] != "markdown/" ||
		len(rd.Comments) != 2 || comments[item["a.md"]] != 2 || comments[item["b.md"]] != 1 ||
		len(rd.Answers) != 1 || rd.Answers[0].ID != q.ID || rd.Answers[0].Answer == nil || strings.Join(rd.Answers[0].Answer.Options, ",") != "B" || rd.Settled {
		t.Errorf("the holder's read: %+v", rd)
	}
	if again := f.read(t); len(again.Approved)+len(again.Comments)+len(again.Answers) != 0 {
		t.Errorf("a second read brings %+v", again)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.UnreadSince != "" {
		t.Errorf("the worktree after the read: unread %d since %q", w.Unread, w.UnreadSince)
	}
	// The answer was read: its question is dropped.
	if r := e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"answers": []map[string]any{{"question": q.ID, "text": "again"}}}); r.status != 404 {
		t.Errorf("an answer to a question that was dropped: HTTP %d %s, want 404", r.status, r.body)
	}

	// The note: the holder makes the change and settles it, with no new review.
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/d.md", "need": true, "settle": true}); !out.IsErr {
		t.Errorf("settle with need was taken: %s", out.Text)
	}
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/d.md", "settle": true}); !out.IsErr || !strings.Contains(out.Text, "nothing to settle") {
		t.Errorf("settle of an unchanged file: %+v", out)
	}
	writeFile(t, f.doc("d.md"), []byte("# d.md\n\nmerged\n"))
	// While the note stands, a change of the file does not bring the item back to review: over a
	// look of the hub's it stays approved.
	time.Sleep(3500 * time.Millisecond)
	if it := e.item(t, "snd", item["d.md"]); it == nil || it.State != "approved" {
		t.Errorf("d.md, changed while its note stands: %+v, want it approved still", it)
	}
	var settled struct {
		Item    string `json:"item"`
		State   string `json:"state"`
		Settled bool   `json:"settled"`
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/d.md", "settle": true}).decode(t, &settled)
	if settled.Item != item["d.md"] || settled.State != "approved" || !settled.Settled {
		t.Errorf("settle answered %+v", settled)
	}
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent, "state": "approved"}).decode(t, &st)
	if len(st.Items) != 2 {
		t.Errorf("items of state approved: %+v", st.Items)
	}
	for _, it := range st.Items {
		if it.Hash == "" {
			t.Errorf("items answers no hash for %s", it.Item)
		}
		if it.Item == item["d.md"] && (!it.NoteDone || it.Note != "merge the Discussion" || it.Hash != f.hash(t, "openspec/d.md")) {
			t.Errorf("d.md after settle: %+v", it)
		}
	}
	// The file as it then is became the item's base.
	if it := e.item(t, "snd", item["d.md"]); it == nil || it.Base == nil || *it.Base != f.hash(t, "openspec/d.md") || it.State != "approved" {
		t.Errorf("d.md's base after settle: %+v", it)
	}
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/d.md", "settle": true}); !out.IsErr || !strings.Contains(out.Text, "settled already") {
		t.Errorf("a second settle: %+v", out)
	}
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/c.md", "settle": true}); !out.IsErr || !strings.Contains(out.Text, "holds no note") {
		t.Errorf("settle of an approval with no note: %+v", out)
	}

	// Refusals of a Send: nothing to send, an answer that fits no question, a worktree that is not there.
	if r := e.do(t, "POST", "/v1/projects/snd/send", map[string]any{}); r.status != 400 || !strings.Contains(string(r.body), "nothing waits to be sent in snd") {
		t.Errorf("a Send of nothing: HTTP %d %s", r.status, r.body)
	}
	var q2 struct {
		ID int64 `json:"id"`
	}
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "And then?", "options": []map[string]any{
		{"label": "on", "detail": "go on"}, {"label": "off", "detail": "stop"}}}).decode(t, &q2)
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", q2.ID), map[string]any{"options": []string{"A"}}); r.status != 200 {
		t.Fatalf("answer on its own: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"answers": []map[string]any{{"question": q2.ID, "text": "again"}}}); r.status != 409 ||
		!strings.Contains(string(r.body), "answered already") {
		t.Errorf("an answered question in a Send: HTTP %d %s, want 409", r.status, r.body)
	}
	if r := e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"worktree": "nope"}); r.status != 404 || !strings.Contains(string(r.body), "w1") {
		t.Errorf("a worktree that is not there: HTTP %d %s, want 404 naming the worktrees", r.status, r.body)
	}
	// An answer on its own goes at once, as a Send of that answer alone: it is unread until read.
	if w := f.worktree(t, "w1"); w.Unread != 1 {
		t.Errorf("the worktree after an answer on its own: unread %d, want 1", w.Unread)
	}
	if rd := f.read(t); len(rd.Answers) != 1 || rd.Answers[0].ID != q2.ID {
		t.Errorf("the read after an answer on its own: %+v", rd)
	}

	// An approval with a note that still waits for master's Send is not settled.
	writeFile(t, f.doc("e.md"), []byte("# e.md\n"))
	f.mark(t, "openspec/e.md")
	if r := e.do(t, "POST", "/v1/projects/snd/approve", map[string]any{"item": f.docItem("e.md"), "hash": f.hash(t, "openspec/e.md"), "note": "one word more"}); r.status != 200 {
		t.Fatalf("approve e.md with a note: HTTP %d %s", r.status, r.body)
	}
	writeFile(t, f.doc("e.md"), []byte("# e.md\n\nmore\n"))
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/e.md", "settle": true}); !out.IsErr || !strings.Contains(out.Text, "waits for master's Send") {
		t.Errorf("settle of an approval not yet sent: %+v", out)
	}

	// A Send of one worktree (as VS Code sends) carries that worktree's comments and approvals
	// alone. A second worktree, which nobody holds, has an approval held too.
	w2 := e2eWorktree(t, f.repo, "w2")
	writeFile(t, w2+"/openspec/x.md", []byte("# x\n"))
	writeFile(t, w2+"/openspec/y.md", []byte("# y\n"))
	e.waitItem(t, "snd", "w2:openspec/x.md")
	e.waitItem(t, "snd", "w2:openspec/y.md")
	if r := e.do(t, "POST", "/v1/projects/snd/approve", map[string]any{"item": "w2:openspec/x.md", "hash": e2eHash(t, w2, "openspec/x.md")}); r.status != 200 {
		t.Fatalf("approve x.md of w2: HTTP %d %s", r.status, r.body)
	}
	if n := sndE2EHeld(t, e, "snd"); n != 2 {
		t.Fatalf("held over the two worktrees: %d, want 2", n)
	}
	// A round on another worktree's item is refused, naming the item, and nothing is written.
	bHash := f.sndE2EHash(t, item["b.md"])
	r = e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"worktree": "w2", "rounds": []map[string]any{
		{"item": "w2:openspec/y.md", "hash": e2eHash(t, w2, "openspec/y.md"), "comments": []map[string]any{{"text": "of w2"}}},
		{"item": item["b.md"], "hash": bHash, "comments": []map[string]any{{"text": "of w1"}}}}})
	if r.status != 400 || !strings.Contains(string(r.body), item["b.md"]+": is no item of worktree w2") {
		t.Errorf("a round on another worktree's item in a Send of w2: HTTP %d %s, want 400 naming the item", r.status, r.body)
	}
	if n := sndE2EHeld(t, e, "snd"); n != 2 {
		t.Errorf("a refused Send released approvals: held %d", n)
	}
	if it := e.item(t, "snd", "w2:openspec/y.md"); it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
		t.Errorf("a refused Send wrote a comment: %+v", it)
	}
	r = e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"worktree": "w2", "rounds": []map[string]any{
		{"item": "w2:openspec/y.md", "hash": e2eHash(t, w2, "openspec/y.md"), "comments": []map[string]any{{"text": "of w2"}}}}})
	if r.status != 200 {
		t.Fatalf("send w2: HTTP %d %s", r.status, r.body)
	}
	sent = sndE2ESent{}
	r.decode(t, &sent)
	if sndE2ENames(sent.Items) != "w2:openspec/y.md w2:openspec/x.md" || sent.Approvals != 1 || sent.Comments != 1 || sent.Answers != 0 {
		t.Errorf("the Send of w2 answered %+v", sent)
	}
	// w1's approval is still held, and its holder was given nothing.
	if it := e.item(t, "snd", f.docItem("e.md")); it == nil || !it.Held {
		t.Errorf("the Send of w2 carried w1's approval: %+v", it)
	}
	if w := f.worktree(t, "w1"); w.Held != 1 || w.Unread != 0 {
		t.Errorf("w1 after the Send of w2: %+v", w)
	}
	// Nobody holds w2: what was sent is kept for the one that takes it.
	if w := f.worktree(t, "w2"); w == nil || w.Holder != nil || w.Held != 0 || w.Unread != 2 || w.UnreadSince == "" {
		t.Errorf("w2 after its Send: %+v, want 2 things unread and no holder", w)
	}
	if r := e.do(t, "POST", "/v1/projects/snd/send", map[string]any{"worktree": "w2"}); r.status != 400 || !strings.Contains(string(r.body), "nothing of worktree w2 waits to be sent in snd") {
		t.Errorf("a second Send of w2: HTTP %d %s", r.status, r.body)
	}
	// A Send of the project carries the rest.
	r = e.do(t, "POST", "/v1/projects/snd/send", map[string]any{})
	sent = sndE2ESent{}
	r.decode(t, &sent)
	if r.status != 200 || sndE2ENames(sent.Items) != f.docItem("e.md") || sent.Approvals != 1 || sent.Items[0].Note != "one word more" {
		t.Errorf("the Send of the rest: HTTP %d %s", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Approved) != 1 || rd.Approved[0].Item != f.docItem("e.md") || rd.Approved[0].Note != "one word more" {
		t.Errorf("the read after the Send of the rest: %+v", rd)
	}
	// The agent that takes w2 is told how much waits, and reads it.
	other := startMCPAs(t, e.url, "cx")
	tk := other.take(t, w2)
	if tk.Agent != "snd/w2~1" || tk.Unread != 2 || tk.Replaced != nil {
		t.Errorf("the take of w2: %+v, want 2 things unread", tk)
	}
	if rd := other.read(t, tk.Agent); len(rd.Approved) != 1 || rd.Approved[0].Item != "w2:openspec/x.md" || len(rd.Comments) != 1 || rd.Comments[0].Item != "w2:openspec/y.md" {
		t.Errorf("the read of w2's new holder: %+v", rd)
	}
}

// TestE2ESendWhatFollowsAnApproval: an approval is final when given and told at the next Send;
// what follows it before the Send (the item put in review again, its file changed) replaces it,
// and it is never told; it clears the comments the item held from earlier Sends; approving again
// what is approved already and has not changed is the same approval, and is not told again.
func TestE2ESendWhatFollowsAnApproval(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "follow")
	f.hold(t)
	for _, d := range []string{"x.md", "y.md", "z.md"} {
		writeFile(t, f.doc(d), []byte("# "+d+"\n"))
		f.mark(t, "openspec/"+d)
	}
	x, y, z := f.docItem("x.md"), f.docItem("y.md"), f.docItem("z.md")
	inInbox := func(item string) bool {
		for _, en := range e.inbox(t) {
			if en.Item != nil && en.Item.Item == item {
				return true
			}
		}
		return false
	}

	// Approved, the item leaves the inbox at once, before any Send.
	f.approve(t, x)
	if inInbox(x) || !inInbox(y) {
		t.Fatalf("the inbox after x.md was approved: %+v", e.inbox(t))
	}
	// Put in review again before the Send, the approval is replaced: nothing waits to be sent.
	f.mark(t, "openspec/x.md")
	if it := e.item(t, "follow", x); it == nil || it.State != "needs_review" || it.Held || !inInbox(x) {
		t.Fatalf("x.md put in review again after its approval: %+v", it)
	}
	if n := sndE2EHeld(t, e, "follow"); n != 0 {
		t.Errorf("held after the approval was replaced: %d", n)
	}
	if r := e.do(t, "POST", "/v1/projects/follow/send", map[string]any{}); r.status != 400 {
		t.Errorf("a Send after the only approval was replaced: HTTP %d %s, want 400: nothing to send", r.status, r.body)
	}

	// Its file changed before the Send: the Send does not tell the approval, and the item waits again.
	f.approve(t, y)
	writeFile(t, f.doc("y.md"), []byte("# y.md\n\nchanged after the approval\n"))
	r := e.do(t, "POST", "/v1/projects/follow/send", map[string]any{})
	var sent sndE2ESent
	r.decode(t, &sent)
	if r.status != 200 || sent.Approvals != 0 || sndE2ENames(sent.Items) != y || sent.Items[0].State != "needs_review" || sent.Items[0].Held {
		t.Fatalf("the Send after y.md changed: HTTP %d %s, want no approval told and y.md waiting again", r.status, r.body)
	}
	if it := e.item(t, "follow", y); it == nil || it.State != "needs_review" || it.Last != "approved" || it.Held || !inInbox(y) {
		t.Errorf("y.md, changed after its approval and sent: %+v", it)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Held != 0 || w.Approved != 0 || w.Waits != 3 {
		t.Errorf("the worktree after approvals that were replaced: %+v, want nothing to read", w)
	}
	if rd := f.read(t); len(rd.Approved)+len(rd.Comments) != 0 {
		t.Errorf("a replaced approval was told: %+v", rd)
	}

	// An approval clears the comments the item held from earlier Sends: what master approved
	// answers them, read or not.
	if r := RgRobustComment(t, e, "follow", z, "why so"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if w := f.worktree(t, "w1"); w.Unread != 1 || w.Commented != 1 {
		t.Fatalf("the worktree with the comment: %+v", w)
	}
	f.approve(t, z)
	if it := e.item(t, "follow", z); it == nil || it.State != "approved" || len(it.Comments) != 0 || !it.Held {
		t.Errorf("z.md approved over its comment: %+v, want no comment", it)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Commented != 0 {
		t.Errorf("the worktree after the approval cleared the comment: %+v", w)
	}
	// Approved again before the Send, unchanged, it is the same approval: one is sent.
	f.approve(t, z)
	if n := sndE2EHeld(t, e, "follow"); n != 1 {
		t.Errorf("held after the same approval twice: %d, want 1", n)
	}
	r = e.do(t, "POST", "/v1/projects/follow/send", map[string]any{})
	sent = sndE2ESent{}
	r.decode(t, &sent)
	if r.status != 200 || sent.Approvals != 1 || sndE2ENames(sent.Items) != z {
		t.Fatalf("the Send of z.md's approval: HTTP %d %s", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Approved) != 1 || rd.Approved[0].Item != z || len(rd.Comments) != 0 {
		t.Errorf("the read after the Send: %+v", rd)
	}
	// Approved again after it was sent and read, unchanged: the same approval, not told again.
	f.approve(t, z)
	if it := e.item(t, "follow", z); it == nil || it.State != "approved" || it.Held {
		t.Errorf("z.md approved again, unchanged: %+v, want it not held", it)
	}
	if r := e.do(t, "POST", "/v1/projects/follow/send", map[string]any{}); r.status != 400 {
		t.Errorf("a Send after the same approval again: HTTP %d %s, want 400: nothing to send", r.status, r.body)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 {
		t.Errorf("the same approval was told again: %+v", w)
	}
}

// TestE2ESentIsKeptOverARestart: what master sent is kept in the store until the holder's read: a
// restart of the hub loses none of it, nor the holder; and a new holder is told again everything
// that is still open.
func TestE2ESentIsKeptOverARestart(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	e := startEngine(t, engineOpts{root: root})
	f := newFixture(t, e, "kept")
	f.hold(t)
	writeFile(t, f.doc("a.md"), []byte("# a\n"))
	writeFile(t, f.doc("b.md"), []byte("# b\n"))
	f.mark(t, "openspec/a.md")
	f.mark(t, "openspec/b.md")
	a, b := f.docItem("a.md"), f.docItem("b.md")
	var q questionT
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Go on?", "options": []map[string]any{
		{"label": "yes", "detail": "now"}, {"label": "no", "detail": "later"}}}).decode(t, &q)
	if r := e.do(t, "POST", "/v1/projects/kept/approve", map[string]any{"item": b, "hash": f.hash(t, "openspec/b.md"), "note": "one word more"}); r.status != 200 {
		t.Fatalf("approve: HTTP %d %s", r.status, r.body)
	}
	r := e.do(t, "POST", "/v1/projects/kept/send", map[string]any{
		"rounds":  []map[string]any{{"item": a, "hash": f.hash(t, "openspec/a.md"), "comments": []map[string]any{{"text": "say more"}}}},
		"answers": []map[string]any{{"question": q.ID, "options": []string{"A"}}}})
	if r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	before := f.worktree(t, "w1")
	if before.Unread != 3 || before.UnreadSince == "" {
		t.Fatalf("the worktree after the Send: %+v", before)
	}

	// The hub stops and starts again on the same store.
	e.stop()
	e2 := startEngine(t, engineOpts{root: root})
	f.e = e2
	w := f.worktree(t, "w1")
	if w == nil || w.Unread != 3 || w.UnreadSince != before.UnreadSince || w.Holder == nil || w.Holder.Client != "cc" || w.Holder.Gen != 1 ||
		w.Holder.Since != before.Holder.Since || w.Commented != 1 || w.Approved != 1 {
		t.Fatalf("the worktree after the restart: %+v, want what it was: %+v", w, before)
	}
	// The agent's id is still the holder's: its next session reads all of it, once.
	session := startMCP(t, e2.url)
	rd := session.read(t, f.agent)
	if len(rd.Comments) != 1 || rd.Comments[0].Item != a || len(rd.Approved) != 1 || rd.Approved[0].Item != b || rd.Approved[0].Note != "one word more" ||
		len(rd.Answers) != 1 || rd.Answers[0].ID != q.ID {
		t.Fatalf("the read after the restart: %+v", rd)
	}
	if again := session.read(t, f.agent); len(again.Comments)+len(again.Approved)+len(again.Answers) != 0 {
		t.Errorf("a second read: %+v", again)
	}

	// Another agent takes the worktree: the comment still on its item and the approval whose note
	// still waits count as unread again; the answer was read, and its question dropped.
	other := startMCPAs(t, e2.url, "cx")
	tk := other.take(t, f.dir)
	if tk.Agent != "kept/w1~2" || tk.Replaced == nil || tk.Replaced.Client != "cc" || tk.Unread != 2 {
		t.Fatalf("the take that replaces: %+v, want 2 things unread", tk)
	}
	rd = other.read(t, tk.Agent)
	if len(rd.Comments) != 1 || rd.Comments[0].Item != a || rd.Comments[0].Comments[0].Text != "say more" || len(rd.Approved) != 1 || rd.Approved[0].Item != b ||
		rd.Approved[0].Note != "one word more" || len(rd.Answers) != 0 {
		t.Errorf("the new holder's read: %+v", rd)
	}
	// The one that was replaced is refused, in words that name the new holder's type.
	if out := session.call(t, "read", map[string]any{"agent": f.agent}); !out.IsErr || !strings.Contains(out.Text, "cx holds it since") {
		t.Errorf("the replaced holder's read: %+v", out)
	}
}
