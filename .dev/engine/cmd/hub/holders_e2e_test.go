package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The agents' side through a real MCP server over stdio: the seven tools, a worktree's holder and
// its replacement.

// e2eWorktreeT is a worktree as GET …/worktrees lists it.
type e2eWorktreeT struct {
	Name   string `json:"name"`
	Path   string `json:"path"`
	Branch string `json:"branch"`
	Head   string `json:"head"`
	Holder *struct {
		Client   string `json:"client"`
		Terminal string `json:"terminal"`
		Gen      int    `json:"gen"`
		Since    string `json:"since"`
	} `json:"holder"`
	Openspec    []string `json:"openspec"`
	Waits       int      `json:"waits"`
	Commented   int      `json:"commented"`
	Approved    int      `json:"approved"`
	Held        int      `json:"held"`
	Unread      int      `json:"unread"`
	UnreadSince string   `json:"unread_since"`
	Settled     bool     `json:"settled"`
}

// worktree answers one worktree of the fixture's project as the list has it.
func (f *fixture) worktree(t *testing.T, name string) *e2eWorktreeT {
	t.Helper()
	r := f.e.do(t, "GET", "/v1/projects/"+f.project+"/worktrees", nil)
	if r.status != 200 {
		t.Fatalf("GET worktrees: HTTP %d %s", r.status, r.body)
	}
	var list []e2eWorktreeT
	r.decode(t, &list)
	for i := range list {
		if list[i].Name == name {
			return &list[i]
		}
	}
	return nil
}

// relay posts a tool call as the hub's own MCP server would, with the header or without.
func (e *engineProc) relay(t *testing.T, tool string, header bool, body any) httpResp {
	t.Helper()
	b, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", e.url+"/v1/mcp/"+tool, bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if header {
		req.Header.Set("X-Hub-Client", "mcp")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /v1/mcp/%s: %v", tool, err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return httpResp{status: resp.StatusCode, body: out, header: resp.Header}
}

func TestE2EHolderFlow(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "demo")

	// A tool call is the hub's own command's alone, and its type is the command's word.
	take := map[string]any{"client": "cc", "args": map[string]any{"dir": f.dir}}
	if r := e.relay(t, "take", false, take); r.status != 403 {
		t.Fatalf("a tool call without X-Hub-Client: HTTP %d %s, want 403", r.status, r.body)
	}
	if r := e.relay(t, "take", true, map[string]any{"client": "gpt", "args": map[string]any{"dir": f.dir}}); r.status != 400 {
		t.Fatalf("a tool call of no type: HTTP %d %s, want 400", r.status, r.body)
	}
	if r := e.relay(t, "listen", true, map[string]any{"client": "cc", "args": map[string]any{}}); r.status != 404 {
		t.Fatalf("a tool that is none: HTTP %d %s, want 404", r.status, r.body)
	}
	if w := f.worktree(t, "w1"); w == nil || w.Holder != nil {
		t.Fatalf("the worktree before any take: %+v", w)
	}

	// The tools, as tools/list names them.
	res, err := startMCP(t, e.url).request("tools/list", nil, 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	var tools struct {
		Tools []struct {
			Name string `json:"name"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(res, &tools); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tl := range tools.Tools {
		names = append(names, tl.Name)
	}
	if got := strings.Join(names, " "); got != "take read items review check ask done" {
		t.Fatalf("tools/list names %q", got)
	}

	// take: from the worktree's folder, also from a folder inside it; again changes nothing.
	tk := f.hold(t)
	real, _ := filepath.EvalSymlinks(f.dir)
	if tk.Agent != "demo/w1~1" || tk.Project != "demo" || tk.Worktree != "w1" || tk.Path != real || tk.Repo != f.repo || tk.Replaced != nil || tk.Unread != 0 {
		t.Fatalf("take answers %+v", tk)
	}
	if again := f.mcp.take(t, f.dir); again.Agent != tk.Agent || again.Replaced != nil {
		t.Fatalf("the same session taking again: %+v", again)
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Client != "cc" || w.Holder.Gen != 1 || w.Holder.Terminal != "" || w.Holder.Since == "" {
		t.Fatalf("the holder as the worktrees list it: %+v", w.Holder)
	}
	if out := f.mcp.call(t, "take", map[string]any{"dir": f.repo}); !out.IsErr || !strings.Contains(out.Text, "main checkout") {
		t.Fatalf("a take in the main checkout: %+v", out)
	}

	// review and check: a document needs no check, code needs one of another type.
	writeFile(t, f.doc("a.md"), []byte("# a\n"))
	writeFile(t, f.path("src/x.py"), []byte("x = 1\n"))
	f.mark(t, "openspec/a.md")
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "src/x.py", "need": true}); !out.IsErr || !strings.Contains(out.Text, "check") {
		t.Fatalf("a mark of code with no check: %+v", out)
	}
	own := map[string]any{"project": "demo", "worktree": "w1", "items": []map[string]any{{"item": "src/x.py", "hash": f.hash(t, "src/x.py")}}}
	if out := f.mcp.call(t, "check", own); !out.IsErr || !strings.Contains(out.Text, "another type") {
		t.Fatalf("a check from the holder's own type: %+v", out)
	}
	f.mark(t, "src/x.py") // the checker's check, then the holder's mark by the whole name's short form
	var code struct {
		By     string `json:"by"`
		Marked bool   `json:"marked"`
		Check  *struct {
			By string `json:"by"`
		} `json:"check"`
	}
	r := e.do(t, "GET", "/v1/projects/demo/items?kind=code&worktree=w1", nil)
	var codes []json.RawMessage
	r.decode(t, &codes)
	if len(codes) != 1 || json.Unmarshal(codes[0], &code) != nil || code.By != "cc" || !code.Marked || code.Check == nil || code.Check.By != "cx" {
		t.Fatalf("the code item: %s", r.body)
	}

	// Master's comment reaches the holder: unread on the worktree, then the holder's read.
	it := e.item(t, "demo", f.docItem("a.md"))
	if r := e.do(t, "POST", "/v1/projects/demo/comments", map[string]any{"item": it.Item, "hash": it.Hash, "text": "say more"}); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	var page struct {
		Project   string            `json:"project"`
		Worktree  e2eWorktreeT      `json:"worktree"`
		Items     []itemT           `json:"items"`
		Questions []questionT       `json:"questions"`
		Notices   []json.RawMessage `json:"notices"`
	}
	r = e.do(t, "GET", "/v1/projects/demo/worktrees/w1", nil)
	if r.status != 200 {
		t.Fatalf("GET the worktree: HTTP %d %s", r.status, r.body)
	}
	r.decode(t, &page)
	if page.Project != "demo" || page.Worktree.Name != "w1" || page.Worktree.Unread != 1 || page.Worktree.UnreadSince == "" || page.Worktree.Commented != 1 ||
		page.Worktree.Waits != 1 || len(page.Items) != 2 || page.Questions == nil || page.Notices == nil {
		t.Fatalf("the worktree's page: %s", r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/demo/worktrees/nope", nil); r.status != 404 || !strings.Contains(string(r.body), "w1") {
		t.Fatalf("the page of no worktree: HTTP %d %s", r.status, r.body)
	}
	rd := f.read(t)
	if len(rd.Comments) != 1 || rd.Comments[0].Item != "w1:openspec/a.md" || rd.Comments[0].Kind != "markdown" || len(rd.Comments[0].Comments) != 1 ||
		rd.Comments[0].Comments[0].Text != "say more" || len(rd.Approved) != 0 || len(rd.Answers) != 0 || rd.Settled {
		t.Fatalf("read brings %+v", rd)
	}
	if again := f.read(t); len(again.Comments) != 0 {
		t.Fatalf("a second read brings %+v", again)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.UnreadSince != "" {
		t.Fatalf("after the read: unread %d since %q", w.Unread, w.UnreadSince)
	}

	// ask, master's answer, and the answer read once.
	var q questionT
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Which loss?", "options": []map[string]any{
		{"label": "L1", "detail": "robust to outliers, e.g. depth"}, {"label": "L2", "detail": "smooth, e.g. normals"}}}).decode(t, &q)
	if q.ID == 0 || q.By != "cc" {
		t.Fatalf("ask answers %+v", q)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", q.ID), map[string]any{"options": []string{"A"}}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", q.ID), map[string]any{"options": []string{"B"}}); r.status != 409 || r.errCode() != "conflict" {
		t.Fatalf("a second answer: HTTP %d %s, want 409 conflict", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Answers) != 1 || rd.Answers[0].ID != q.ID || rd.Answers[0].Answer == nil || len(rd.Answers[0].Answer.Options) != 1 {
		t.Fatalf("read brings the answer as %+v", rd.Answers)
	}

	// items, by the agent's id and by the project: it marks nothing read.
	var st struct {
		Project   string         `json:"project"`
		Items     []itemT        `json:"items"`
		Worktrees []e2eWorktreeT `json:"worktrees"`
	}
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent}).decode(t, &st)
	if st.Project != "demo" || len(st.Items) != 2 || len(st.Worktrees) != 1 {
		t.Fatalf("items by the agent: %+v", st)
	}
	f.checker.ok(t, "items", map[string]any{"project": "demo", "kind": "docs", "state": "commented"}).decode(t, &st)
	if len(st.Items) != 1 || st.Items[0].Item != "w1:openspec/a.md" || len(st.Items[0].Comments) != 1 {
		t.Fatalf("items of the commented documents: %+v", st)
	}

	// done: refused while anything of the worktree waits, taken when all is approved.
	if out := f.mcp.call(t, "done", map[string]any{"agent": f.agent, "text": "all done"}); !out.IsErr || !strings.Contains(out.Text, "waits for master") {
		t.Fatalf("done while an item waits: %+v", out)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "w1:openspec/a.md", "need": true})
	f.approve(t, f.docItem("a.md"))
	f.approve(t, f.item("src/x.py"))
	if r := e.do(t, "POST", "/v1/projects/demo/send", map[string]any{}); r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Approved) != 2 || !rd.Settled {
		t.Fatalf("read after the Send that settled the worktree: %+v", rd)
	}
	if w := f.worktree(t, "w1"); !w.Settled || w.Approved != 2 || w.Held != 0 {
		t.Fatalf("the settled worktree: %+v", w)
	}
	var notice struct {
		ID       int64  `json:"id"`
		Project  string `json:"project"`
		Worktree string `json:"worktree"`
		Kind     string `json:"kind"`
		Agent    string `json:"agent"`
		Text     string `json:"text"`
	}
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "all done"}).decode(t, &notice)
	if notice.Project != "demo" || notice.Worktree != "w1" || notice.Kind != "done" || notice.Agent != "cc" || notice.Text != "all done" {
		t.Fatalf("done answers %+v", notice)
	}
	if ns := e.notices(t); len(ns) != 1 || ns[0].ID != notice.ID {
		t.Fatalf("the inbox's notices: %+v", ns)
	}

	// Another agent takes the worktree, from an Orca terminal: the first is replaced and told so.
	ag := startMCPAs(t, e.url, "ag", "ORCA_TERMINAL_HANDLE=term_e2e")
	sub := filepath.Join(f.dir, "src")
	tk2 := ag.take(t, sub)
	if tk2.Agent != "demo/w1~2" || tk2.Replaced == nil || tk2.Replaced.Client != "cc" || tk2.Replaced.Since == "" {
		t.Fatalf("the take that replaces: %+v", tk2)
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Client != "ag" || w.Holder.Gen != 2 || w.Holder.Terminal != "term_e2e" {
		t.Fatalf("the new holder: %+v", w.Holder)
	}
	for _, tool := range []string{"read", "review", "ask", "done"} {
		args := map[string]any{"agent": f.agent, "item": "openspec/a.md", "need": true, "question": "q?", "text": "t",
			"options": []map[string]any{{"label": "a", "detail": "x"}, {"label": "b", "detail": "y"}}}
		if out := f.mcp.call(t, tool, args); !out.IsErr || !strings.Contains(out.Text, "no longer holds demo/w1") || !strings.Contains(out.Text, "ag holds it since") {
			t.Fatalf("%s with the replaced id: %+v", tool, out)
		}
	}
	if r := e.relay(t, "read", true, map[string]any{"client": "cc", "args": map[string]any{"agent": f.agent}}); r.status != 409 || r.errCode() != "replaced" {
		t.Fatalf("the replaced id over HTTP: HTTP %d %s, want 409 replaced", r.status, r.body)
	}
	// The holder's id from a session of another type is refused too.
	if out := f.mcp.call(t, "read", map[string]any{"agent": tk2.Agent}); !out.IsErr {
		t.Fatalf("the holder's id from another type's session was taken: %+v", out)
	}
	if rd := ag.read(t, tk2.Agent); rd.Agent != tk2.Agent {
		t.Fatalf("the new holder's read: %+v", rd)
	}
	// The files stay the agents': the hub wrote nothing into the worktree.
	if _, err := os.Stat(f.path("src/x.py")); err != nil {
		t.Fatal(err)
	}
}
