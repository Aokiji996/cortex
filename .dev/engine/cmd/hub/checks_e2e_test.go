package main

// End-to-end tests of checks and things done through the real program: the tools check and done
// over MCP, the gate's refusal words reaching the agent, an item's check and unchecked over HTTP,
// the done notice in the inbox, master's "I know", and their stream events. Every top-level name
// starts with cke or TestChecksE2E.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

type ckeItem struct {
	Item  string `json:"item"`
	Kind  string `json:"kind"`
	State string `json:"state"`
	By    string `json:"by"`
	Check *struct {
		By string `json:"by"`
		At string `json:"at"`
	} `json:"check"`
	Unchecked *bool `json:"unchecked"`
}

// ckeItemOf answers an item of GET items with its check and whether it was approved unchecked.
func ckeItemOf(t *testing.T, e *engineProc, project, item string) *ckeItem {
	t.Helper()
	r := e.do(t, "GET", "/v1/projects/"+project+"/items", nil)
	var items []ckeItem
	r.decode(t, &items)
	for i := range items {
		if items[i].Item == item {
			return &items[i]
		}
	}
	return nil
}

// ckeWait waits for an event of the name whose data holds every one of parts.
func ckeWait(events <-chan addEvent, name string, within time.Duration, parts ...string) (addEvent, bool) {
	end := time.After(within)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				return addEvent{}, false
			}
			if ev.name != name {
				continue
			}
			all := true
			for _, p := range parts {
				all = all && strings.Contains(ev.data, p)
			}
			if all {
				return ev, true
			}
		case <-end:
			return addEvent{}, false
		}
	}
}

// TestChecksE2EToolsListed: tools/list names check and done with their parameters: a check names
// the project and the worktree, not an agent (any agent checks), and 1 to 200 items, each with
// its hash; done takes the holder's id and its words.
func TestChecksE2EToolsListed(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	var check, done *addToolT
	tools := addTools(t, startMCP(t, e.url))
	for i := range tools {
		switch tools[i].Name {
		case "check":
			check = &tools[i]
		case "done":
			done = &tools[i]
		}
	}
	if check == nil || done == nil {
		t.Fatalf("tools/list lacks check or done: %+v", tools)
	}
	for _, p := range []string{"project", "worktree", "items"} {
		if _, ok := check.InputSchema.Properties[p]; !ok {
			t.Errorf("check has no parameter %s", p)
		}
	}
	if _, ok := check.InputSchema.Properties["agent"]; ok {
		t.Errorf("check takes an agent: it is open to any agent, and names the worktree it checked")
	}
	items := check.InputSchema.Properties["items"]
	var each struct {
		Properties map[string]struct {
			Type string   `json:"type"`
			Enum []string `json:"enum"`
		} `json:"properties"`
		Required []string `json:"required"`
	}
	if err := json.Unmarshal(items.Items, &each); err != nil {
		t.Fatalf("check's items do not read: %v", err)
	}
	if items.Type != "array" || items.MinItems != 1 || items.MaxItems != 200 || strings.Join(each.Required, " ") != "item" ||
		each.Properties["item"].Type != "string" || each.Properties["hash"].Type != "string" || !strings.Contains(strings.Join(each.Properties["kind"].Enum, " "), "outer") {
		t.Errorf("check's items are %+v of %+v, want 1 to 200 of {item, hash, kind}, item required", items, each)
	}
	for _, w := range []string{"another type than the holder's", "refused from the holder's own type", "for a worktree nobody holds", "git hash-object",
		"together or not at all", "a new check of the item takes its place", "no longer the hash you give", "Evidence"} {
		if !strings.Contains(check.Description, w) {
			t.Errorf("check's description does not say %q: %s", w, check.Description)
		}
	}
	for _, p := range []string{"agent", "text"} {
		if got := done.InputSchema.Properties[p].Type; got != "string" {
			t.Errorf("done's parameter %s is a %q, want a string", p, got)
		}
	}
	for _, w := range []string{"one or two lines", "no item in review and no question not answered", "naming what waits", "in place of the worktree's notice before",
		"I know", "not sent to master's phone"} {
		if !strings.Contains(done.Description, w) {
			t.Errorf("done's description does not say %q: %s", w, done.Description)
		}
	}
	if d := done.InputSchema.Properties["text"].Description; !strings.Contains(d, "1000 characters") {
		t.Errorf("done's text does not say how long it may be: %s", d)
	}
}

// TestChecksE2EGateAndUnchecked: the gate's refusal words reach the holder over MCP; a check from
// the holder's own type and one of a worktree nobody holds are refused; a clean check of another
// type lets the mark through and is told on the stream; a file that changed needs a new check;
// master's approval with no check standing is recorded unchecked and shown over HTTP, for gated
// items alone.
func TestChecksE2EGateAndUnchecked(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	events := addStream(t, e)
	f := newFixture(t, e, "vggt_any")
	const item = "w1:src/loss.py"
	writeFile(t, f.path("src/loss.py"), []byte("loss = 1\n"))
	hash := f.hash(t, "src/loss.py")
	list := func(h string) map[string]any {
		return map[string]any{"project": "vggt_any", "worktree": "w1", "items": []map[string]any{{"item": "src/loss.py", "hash": h}}}
	}

	// Nobody holds the worktree yet: there is nothing of a holder's to check.
	checker := startMCPAs(t, e.url, "cx")
	out := checker.call(t, "check", list(hash))
	if !out.IsErr || !strings.Contains(out.Text, "nobody holds w1: a check is of what a worktree's holder made") {
		t.Fatalf("a check of a worktree nobody holds: %+v", out)
	}
	f.hold(t)

	// The gate's refusal words reach the agent.
	const gate = "w1:src/loss.py: no clean check of another type stands on it as it is now: an agent of another type than cc checks it (check), then put it in review"
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, gate) {
		t.Fatalf("a mark with no check: %+v", out)
	}
	if r := e.relay(t, "review", true, map[string]any{"client": "cc", "args": map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true}}); r.status != 409 || r.errCode() != "unchecked" {
		t.Errorf("the gate's refusal over HTTP: HTTP %d %s, want 409 unchecked", r.status, r.body)
	}
	if it := ckeItemOf(t, e, "vggt_any", item); it != nil && it.By != "" {
		t.Fatalf("the refused mark put the item in review: %+v", it)
	}
	// A check counts only from another type than the holder's.
	out = f.mcp.call(t, "check", list(hash))
	if !out.IsErr || !strings.Contains(out.Text, "cc holds w1: a check counts only from another type") {
		t.Fatalf("a check from the holder's own type: %+v", out)
	}
	out = startMCPAs(t, e.url, "cc").call(t, "check", list(hash))
	if !out.IsErr || !strings.Contains(out.Text, "cc holds w1: a check counts only from another type") {
		t.Fatalf("a check from another session of the holder's type: %+v", out)
	}
	// A check of a file that is no longer the hash given is refused: the checker reads it again.
	out = f.checker.call(t, "check", list(strings.Repeat("0", 40)))
	if !out.IsErr || !strings.Contains(out.Text, "w1:src/loss.py: changed since you read it") {
		t.Fatalf("a check with a hash that is not the file's: %+v", out)
	}
	// A check of several items is taken together or not at all, the refusal naming the item.
	both := map[string]any{"project": "vggt_any", "worktree": "w1", "items": []map[string]any{
		{"item": "src/loss.py", "hash": hash}, {"item": "w1:openspec/project.md", "hash": strings.Repeat("1", 40)}}}
	out = f.checker.call(t, "check", both)
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/project.md: changed since you read it") {
		t.Fatalf("a check of two items, one with a hash that is not its file's: %+v", out)
	}
	if out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true}); !out.IsErr {
		t.Fatalf("refused checks let the mark through: %s", out.Text)
	}

	var res struct {
		Project  string `json:"project"`
		Worktree string `json:"worktree"`
		Items    []struct {
			Item  string `json:"item"`
			Kind  string `json:"kind"`
			Hash  string `json:"hash"`
			Check struct {
				By string `json:"by"`
				At string `json:"at"`
			} `json:"check"`
		} `json:"items"`
	}
	f.checker.ok(t, "check", list(hash)).decode(t, &res)
	if res.Project != "vggt_any" || res.Worktree != "w1" || len(res.Items) != 1 || res.Items[0].Item != item || res.Items[0].Kind != "code" ||
		res.Items[0].Hash != hash || res.Items[0].Check.By != "cx" || res.Items[0].Check.At == "" {
		t.Fatalf("check answered %+v", res)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true})
	if _, ok := ckeWait(events, "items.changed", 5*time.Second, `"item":"w1:src/loss.py"`, `"check":{"by":"cx"`, `"marked":true`); !ok {
		t.Fatal("no items.changed with the check and the mark")
	}
	it := ckeItemOf(t, e, "vggt_any", item)
	if it == nil || it.By != "cc" || it.Check == nil || it.Check.By != "cx" || it.Check.At != res.Items[0].Check.At || it.Unchecked == nil || *it.Unchecked {
		t.Fatalf("GET items: %+v", it)
	}
	// The inbox says it of the item that waits, too.
	var inbox []struct {
		Item *ckeItem `json:"item"`
	}
	e.do(t, "GET", "/v1/inbox", nil).decode(t, &inbox)
	if len(inbox) != 1 || inbox[0].Item == nil || inbox[0].Item.Item != item || inbox[0].Item.Check == nil || inbox[0].Item.Check.By != "cx" {
		t.Fatalf("the inbox says the check of the marked item as %+v", inbox)
	}

	// The file changes: the check no longer stands, each list says so, and the mark needs a new one.
	writeFile(t, f.path("src/loss.py"), []byte("loss = 2\n"))
	hash2 := f.hash(t, "src/loss.py")
	if it := ckeItemOf(t, e, "vggt_any", item); it == nil || it.Check != nil {
		t.Fatalf("the check of a file that changed still stands: %+v", it)
	}
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, gate) {
		t.Fatalf("a mark of a file that changed since its check: %+v", out)
	}
	// A new check is told on the stream by itself, before any mark.
	f.checker.ok(t, "check", list(hash2))
	if _, ok := ckeWait(events, "items.changed", 5*time.Second, `"item":"w1:src/loss.py"`, `"hash":"`+hash2+`"`, `"check":{"by":"cx"`); !ok {
		t.Fatal("no items.changed for the new check")
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "src/loss.py", "need": true})

	// A settled record of an experiment is gated like code; any other document is not.
	writeFile(t, f.doc("experiments/run-1.md"), []byte("# Run 1\n"))
	writeFile(t, f.doc("specs/plain.md"), []byte("# Plain\n"))
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/experiments/run-1.md", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, "w1:openspec/experiments/run-1.md: no clean check of another type stands on it") {
		t.Fatalf("a mark of a settled record with no check: %+v", out)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/specs/plain.md", "need": true})
	f.mark(t, "openspec/experiments/run-1.md") // with the checker's check

	// Master approves one item with a check standing and others without: master is never gated.
	r := e.do(t, "POST", "/v1/projects/vggt_any/approve", map[string]any{"items": []map[string]any{
		{"item": item, "hash": hash2}, {"item": f.docItem("specs/plain.md"), "hash": f.hash(t, "openspec/specs/plain.md")},
	}})
	if r.status != 200 {
		t.Fatalf("approve: HTTP %d %s", r.status, r.body)
	}
	if it := ckeItemOf(t, e, "vggt_any", item); it == nil || it.State != "approved" || it.Unchecked == nil || *it.Unchecked {
		t.Fatalf("approved with a check: %+v", it)
	}
	if it := ckeItemOf(t, e, "vggt_any", f.docItem("specs/plain.md")); it == nil || it.State != "approved" || it.Unchecked == nil || *it.Unchecked {
		t.Fatalf("a document that is not gated, approved with no check: %+v, want it not unchecked", it)
	}
	// b.py waits unmarked once the watch sees it; master approves it with no check.
	writeFile(t, f.path("src/b.py"), []byte("b = 1\n"))
	f.waits(t, f.item("src/b.py"))
	if it := ckeItemOf(t, e, "vggt_any", f.item("src/b.py")); it == nil || it.Check != nil || it.By != "" || it.Unchecked == nil || *it.Unchecked {
		t.Fatalf("a changed file of code no agent marked: %+v", it)
	}
	r = e.do(t, "POST", "/v1/projects/vggt_any/approve", map[string]any{"item": f.item("src/b.py"), "hash": f.hash(t, "src/b.py")})
	if r.status != 200 || !strings.Contains(string(r.body), `"unchecked":true`) {
		t.Fatalf("approve b.py: HTTP %d %s, want it answered unchecked", r.status, r.body)
	}
	if it := ckeItemOf(t, e, "vggt_any", f.item("src/b.py")); it == nil || it.State != "approved" || it.Unchecked == nil || !*it.Unchecked {
		t.Fatalf("approved with no check: %+v", it)
	}
	if _, ok := ckeWait(events, "items.changed", 5*time.Second, `"item":"w1:src/b.py"`, `"state":"approved"`, `"unchecked":true`); !ok {
		t.Fatal("no items.changed that says the approval was unchecked")
	}
	// The tool items says both, too.
	var st struct {
		Items []ckeItem `json:"items"`
	}
	f.checker.ok(t, "items", map[string]any{"project": "vggt_any", "kind": "code"}).decode(t, &st)
	said := map[string]string{}
	for _, it := range st.Items {
		said[it.Item] = strconv.FormatBool(it.Check != nil) + " " + strconv.FormatBool(it.Unchecked != nil && *it.Unchecked)
	}
	if len(said) != 2 || said[item] != "true false" || said[f.item("src/b.py")] != "false true" {
		t.Errorf("items says check and unchecked of the code as %v", said)
	}

	// A check falls with its maker's type: once an agent of the type that checked holds the
	// worktree, its checks no longer stand, and the stream says so of each item.
	if tk := f.checker.take(t, f.dir); tk.Replaced == nil || tk.Replaced.Client != "cc" {
		t.Fatalf("the checker's take of the worktree answered %+v", tk)
	}
	if _, ok := ckeWait(events, "items.changed", 5*time.Second, `"item":"w1:src/loss.py"`, `"state":"approved"`, `"check":null`); !ok {
		t.Fatal("no items.changed that says the check fell when its maker's type took the worktree")
	}
	if it := ckeItemOf(t, e, "vggt_any", item); it == nil || it.Check != nil {
		t.Fatalf("the check by cx still stands on an item of a worktree cx holds: %+v", it)
	}
}

// TestChecksE2EDoneAndKnown: done is refused while an item or a question of the worktree waits,
// in words that name what waits; taken, it is a notice in the inbox and on the stream, one per
// worktree; master's "I know" answers it, a known notice answers as it is, 404 for none.
func TestChecksE2EDoneAndKnown(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	events := addStream(t, e)
	f := newFixture(t, e, "atlas")
	f.hold(t)
	writeFile(t, f.doc("a.md"), []byte("a\n"))
	f.mark(t, "openspec/a.md")
	var q questionT
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Go on?",
		"options": []map[string]any{{"label": "yes", "detail": "go on now"}, {"label": "no", "detail": "wait a day"}}}).decode(t, &q)
	out := f.mcp.call(t, "done", map[string]any{"agent": f.agent, "text": "The loss is in."})
	if !out.IsErr || !strings.Contains(out.Text, "things are not done while atlas/w1 waits for master: 1 item in review, 1 question not answered") {
		t.Fatalf("done while an item and a question wait: %+v", out)
	}
	if r := e.relay(t, "done", true, map[string]any{"client": "cc", "args": map[string]any{"agent": f.agent, "text": "x"}}); r.status != 409 || r.errCode() != "conflict" {
		t.Errorf("done while something waits, over HTTP: HTTP %d %s, want 409", r.status, r.body)
	}
	if r := e.do(t, "POST", "/v1/questions/"+strconv.FormatInt(q.ID, 10)+"/answer", map[string]any{"options": []string{"A"}}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	out = f.mcp.call(t, "done", map[string]any{"agent": f.agent, "text": "The loss is in."})
	if !out.IsErr || !strings.Contains(out.Text, "things are not done while atlas/w1 waits for master: 1 item in review") || strings.Contains(out.Text, "question") {
		t.Fatalf("done while an item waits: %+v", out)
	}
	// done is the holder's alone.
	if out := f.checker.call(t, "done", map[string]any{"agent": f.agent, "text": "x"}); !out.IsErr || !strings.Contains(out.Text, "only the holder calls read, review, ask and done") {
		t.Fatalf("done from an agent of another type: %+v", out)
	}
	for _, text := range []string{"", "  ", "one\ntwo\nthree", strings.Repeat("x", 1001)} {
		if out := f.mcp.call(t, "done", map[string]any{"agent": f.agent, "text": text}); !out.IsErr || !strings.Contains(out.Text, "one or two lines") {
			t.Errorf("done with %d characters of text: %+v, want a refusal that says what the text is", len(text), out)
		}
	}
	if ns := e.notices(t); len(ns) != 0 {
		t.Fatalf("a refused done left a notice: %+v", ns)
	}
	f.approve(t, f.docItem("a.md"))
	type noticeFull struct {
		ID       int64  `json:"id"`
		Project  string `json:"project"`
		Worktree string `json:"worktree"`
		Kind     string `json:"kind"`
		Agent    string `json:"agent"`
		Text     string `json:"text"`
		At       string `json:"at"`
		Known    string `json:"known"`
	}
	var n noticeFull
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": " The loss is in.\r\nTests pass. "}).decode(t, &n)
	if n.ID == 0 || n.Kind != "done" || n.Text != "The loss is in.\nTests pass." || n.Project != "atlas" || n.Worktree != "w1" || n.Agent != "cc" || n.At == "" || n.Known != "" {
		t.Fatalf("done answered %+v", n)
	}
	if _, ok := ckeWait(events, "notices.changed", 5*time.Second, `"project":"atlas"`); !ok {
		t.Fatal("no notices.changed")
	}
	inbox := func() []noticeFull {
		t.Helper()
		var list []struct {
			Type   string      `json:"type"`
			At     string      `json:"at"`
			Notice *noticeFull `json:"notice"`
		}
		e.do(t, "GET", "/v1/inbox", nil).decode(t, &list)
		var out []noticeFull
		for _, en := range list {
			if en.Type != "notice" || en.Notice == nil || en.At != en.Notice.At {
				t.Fatalf("the inbox holds %+v, want notices alone, each with its time", en)
			}
			out = append(out, *en.Notice)
		}
		return out
	}
	if got := inbox(); len(got) != 1 || got[0] != n {
		t.Fatalf("the inbox: %+v, want the notice %+v", got, n)
	}
	// Said again, it takes the place of the one before: one stands per worktree.
	var n2 noticeFull
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "And the docs."}).decode(t, &n2)
	if got := inbox(); n2.ID == n.ID || len(got) != 1 || got[0].ID != n2.ID || got[0].Text != "And the docs." {
		t.Fatalf("the inbox after a second done: %+v, want the second notice alone", got)
	}
	if r := e.do(t, "POST", "/v1/notices/"+strconv.FormatInt(n.ID, 10)+"/known", nil); r.status != 404 {
		t.Errorf("I know on the notice that was replaced: HTTP %d %s, want 404", r.status, r.body)
	}
	// The worktree's page lists it while it stands.
	var page struct {
		Notices []noticeFull `json:"notices"`
	}
	e.do(t, "GET", "/v1/projects/atlas/worktrees/w1", nil).decode(t, &page)
	if len(page.Notices) != 1 || page.Notices[0].ID != n2.ID {
		t.Errorf("the worktree's page lists the notices %+v", page.Notices)
	}

	// What the second notice sent is read, so that what follows is of "I know" alone.
	if _, ok := ckeWait(events, "notices.changed", 5*time.Second, `"project":"atlas"`); !ok {
		t.Fatal("no notices.changed for the second done")
	}
	if _, ok := ckeWait(events, "inbox.changed", 5*time.Second, `"project":"atlas"`); !ok {
		t.Fatal("no inbox.changed for the second done")
	}
	known := "/v1/notices/" + strconv.FormatInt(n2.ID, 10) + "/known"
	r := e.do(t, "POST", known, nil)
	var k noticeFull
	r.decode(t, &k)
	if r.status != 200 || k.ID != n2.ID || k.Known == "" || k.Text != "And the docs." || k.Kind != "done" {
		t.Fatalf("I know: HTTP %d %s", r.status, r.body)
	}
	if _, ok := ckeWait(events, "notices.changed", 5*time.Second, `"project":"atlas"`); !ok {
		t.Fatal("no notices.changed for I know")
	}
	if _, ok := ckeWait(events, "inbox.changed", 5*time.Second, `"project":"atlas"`); !ok {
		t.Fatal("no inbox.changed for I know")
	}
	if got := inbox(); len(got) != 0 {
		t.Fatalf("a known notice stays in the inbox: %+v", got)
	}
	e.do(t, "GET", "/v1/projects/atlas/worktrees/w1", nil).decode(t, &page)
	if len(page.Notices) != 0 {
		t.Errorf("the worktree's page still lists the known notice: %+v", page.Notices)
	}
	// A known notice answers as it is.
	r = e.do(t, "POST", known, nil)
	var again noticeFull
	r.decode(t, &again)
	if r.status != 200 || again != k {
		t.Fatalf("I know again: HTTP %d %s, want the notice as it was known: %+v", r.status, r.body, k)
	}
	for _, bad := range []string{"999999", "x", "-1", "0", "1.0"} {
		if r := e.do(t, "POST", "/v1/notices/"+bad+"/known", nil); r.status != 404 {
			t.Fatalf("I know on %s: HTTP %d %s", bad, r.status, r.body)
		}
	}
	// A deleted project's notice leaves with it.
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "Again."})
	if got := inbox(); len(got) != 1 {
		t.Fatalf("the inbox after a done that follows a known one: %+v", got)
	}
	if err := os.Rename(filepath.Join(f.repo, "openspec"), filepath.Join(f.repo, "openspec.off")); err != nil {
		t.Fatal(err)
	}
	if p := e.project(t, "atlas"); p == nil || p.There {
		t.Fatalf("the project whose folder no longer fits: %+v", p)
	}
	if got := inbox(); len(got) != 0 {
		t.Fatalf("the inbox lists the notice of a project that is gone: %+v", got)
	}
	if r := e.do(t, "DELETE", "/v1/projects/atlas", nil); r.status != 200 {
		t.Fatalf("delete: HTTP %d %s", r.status, r.body)
	}
	if err := os.Rename(filepath.Join(f.repo, "openspec.off"), filepath.Join(f.repo, "openspec")); err != nil {
		t.Fatal(err)
	}
	if p := e.project(t, "atlas"); p == nil || !p.There {
		t.Fatalf("the project found again: %+v", p)
	}
	if got := inbox(); len(got) != 0 {
		t.Fatalf("a deleted project's notice stays: %+v", got)
	}
}
