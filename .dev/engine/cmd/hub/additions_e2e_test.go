package main

// End-to-end tests of the additions, over HTTP and MCP against the real program: health and the
// page's own files; the next line of the tools and what tools/list says of them; the base and the
// pictures served; a round of comments and the item in items.changed; the look at files on disk;
// a take again, by the same session and by another; the holder across a restart of the hub; and
// what the hub's MCP server adds to a call.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"hub/internal/api"
	"hub/internal/core"
)

// ---- helpers ----

// addStartEngine starts serve as startEngine does, with more of the command line (--ui).
func addStartEngine(t *testing.T, extra ...string) *engineProc {
	t.Helper()
	return startEngine(t, engineOpts{extra: extra})
}

// addGet sends one GET or HEAD as it is, following no redirect.
func addGet(t *testing.T, method, address string) httpResp {
	t.Helper()
	req, err := http.NewRequest(method, address, nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, address, err)
	}
	defer resp.Body.Close()
	var b bytes.Buffer
	b.ReadFrom(resp.Body)
	return httpResp{resp.StatusCode, b.Bytes(), resp.Header}
}

type addEvent struct {
	name string
	data string
}

// addStream opens the hub's stream and answers its events after hello.
func addStream(t *testing.T, e *engineProc) <-chan addEvent {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", e.url+"/v1/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 {
		t.Fatalf("GET /v1/stream: HTTP %d", resp.StatusCode)
	}
	events := make(chan addEvent, 1024)
	hello := make(chan struct{})
	go func() {
		defer close(events)
		defer resp.Body.Close()
		br := bufio.NewReader(resp.Body)
		var ev addEvent
		first := true
		for {
			line, err := br.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "":
				if ev.name == "hello" && first {
					first = false
					close(hello)
				} else if ev.name != "" {
					select {
					case events <- ev:
					case <-ctx.Done():
						return
					}
				}
				ev = addEvent{}
			case strings.HasPrefix(line, ":"):
			case strings.HasPrefix(line, "event:"):
				ev.name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				ev.data += strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			}
		}
	}()
	select {
	case <-hello:
	case <-time.After(5 * time.Second):
		t.Fatalf("the stream sent no hello within 5s")
	}
	return events
}

type addChangedT struct {
	Project string `json:"project"`
	Item    string `json:"item"`
	Review  *itemT `json:"review"`
}

// addItemsChanged gathers the items.changed events that arrive within the time given.
func addItemsChanged(t *testing.T, events <-chan addEvent, within time.Duration) []addChangedT {
	t.Helper()
	var out []addChangedT
	end := time.After(within)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				return out
			}
			if ev.name != "items.changed" {
				continue
			}
			var c addChangedT
			if err := json.Unmarshal([]byte(ev.data), &c); err != nil {
				t.Fatalf("an items.changed event does not read (%v): %s", err, ev.data)
			}
			out = append(out, c)
		case <-end:
			return out
		}
	}
}

// addNextChanged waits for the next items.changed of an item.
func addNextChanged(t *testing.T, events <-chan addEvent, item string, within time.Duration) addChangedT {
	t.Helper()
	end := time.After(within)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				t.Fatalf("the stream ended before an items.changed of %s", item)
			}
			if ev.name != "items.changed" {
				continue
			}
			var c addChangedT
			if err := json.Unmarshal([]byte(ev.data), &c); err != nil {
				t.Fatalf("an items.changed event does not read (%v): %s", err, ev.data)
			}
			if c.Item == item {
				return c
			}
		case <-end:
			t.Fatalf("no items.changed of %s within %s", item, within)
		}
	}
}

// addNext reads the next line of a tool's answer.
func addNext(t *testing.T, out toolOut) string {
	t.Helper()
	var r struct {
		Next string `json:"next"`
	}
	out.decode(t, &r)
	return r.Next
}

// ---- 5: health says the workspace and whether Notify can send ----

type addHealthT struct {
	OK        bool   `json:"ok"`
	Version   string `json:"version"`
	Workspace string `json:"workspace"`
	Notify    string `json:"notify"`
}

func TestAddE2EHealth(t *testing.T) {
	t.Parallel()
	settings := t.TempDir()
	e := startEngine(t, engineOpts{settings: settings})
	health := func() (addHealthT, string) {
		t.Helper()
		r := e.do(t, "GET", "/v1/health", nil)
		if r.status != 200 {
			t.Fatalf("GET /v1/health: HTTP %d %s", r.status, r.body)
		}
		var h addHealthT
		r.decode(t, &h)
		return h, string(r.body)
	}
	h, _ := health()
	if !h.OK || h.Version == "" || h.Workspace != e.workspace {
		t.Errorf("health answered %+v, want ok, a version and the workspace %s", h, e.workspace)
	}
	if h.Notify != "not ready: QQBOT_APP_ID not set" {
		t.Errorf("with no env file health says notify %q, want the first setting named", h.Notify)
	}
	// The settings are read at each look, in their order; the answer names a setting, never a value.
	env := filepath.Join(settings, "env")
	values := []string{"app-value-1234", "secret-value-5678", "qqbot:c2c:TARGET-VALUE"}
	steps := []struct{ file, want string }{
		{"QQBOT_APP_ID=" + values[0] + "\n", "not ready: QQBOT_CLIENT_SECRET not set"},
		{"QQBOT_APP_ID=" + values[0] + "\nCLAW_HOOK_TARGET=" + values[2] + "\n", "not ready: QQBOT_CLIENT_SECRET not set"},
		{"QQBOT_APP_ID=" + values[0] + "\nexport QQBOT_CLIENT_SECRET=\"" + values[1] + "\"\nCLAW_HOOK_TARGET=\n", "not ready: CLAW_HOOK_TARGET not set"},
		{"QQBOT_APP_ID=" + values[0] + "\nexport QQBOT_CLIENT_SECRET=\"" + values[1] + "\"\nCLAW_HOOK_TARGET=" + values[2] + "\n", "ready"},
	}
	for _, step := range steps {
		writeFile(t, env, []byte(step.file))
		h, body := health()
		if h.Notify != step.want {
			t.Errorf("health says notify %q, want %q", h.Notify, step.want)
		}
		for _, v := range values {
			if strings.Contains(body, v) {
				t.Errorf("health answered a value of the settings: %s", body)
			}
		}
	}
}

// TestAddE2EHealthNotifyOff: a hub that runs with no Notify says so.
func TestAddE2EHealthNotifyOff(t *testing.T) {
	t.Parallel()
	ws := t.TempDir()
	e, err := core.Open(core.Config{Var: filepath.Join(t.TempDir(), "var"), Workspace: ws})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { e.Close() })
	srv := httptest.NewServer((&api.Server{E: e, Version: "test"}).Handler())
	t.Cleanup(srv.Close)
	r := addGet(t, "GET", srv.URL+"/v1/health")
	var h addHealthT
	r.decode(t, &h)
	if r.status != 200 || !h.OK || h.Notify != "off" || h.Workspace != ws || h.Version != "test" {
		t.Errorf("health of a hub with no Notify: HTTP %d %+v, want notify off and workspace %s", r.status, h, ws)
	}
}

// ---- 6: --ui without a page is said in the log ----

func TestAddE2EUIWithoutPage(t *testing.T) {
	t.Parallel()
	lines := func(e *engineProc) []string {
		var out []string
		for _, l := range strings.Split(e.log.String(), "\n") {
			if strings.Contains(l, "index.html") {
				out = append(out, l)
			}
		}
		return out
	}
	empty := t.TempDir()
	e := addStartEngine(t, "--ui", empty)
	e.do(t, "GET", "/v1/health", nil)
	if got := lines(e); len(got) != 1 || !strings.Contains(got[0], empty) || !strings.Contains(got[0], "--ui") {
		t.Errorf("serve with --ui on a folder with no index.html logged %q, want one line that says so", got)
	}
	if r := addGet(t, "GET", e.url+"/"); r.status != 404 && r.status != 200 {
		t.Errorf("GET / with no page built: HTTP %d", r.status)
	}

	built := t.TempDir()
	writeFile(t, filepath.Join(built, "index.html"), []byte("<!doctype html><title>hub</title>"))
	e2 := addStartEngine(t, "--ui", built)
	e2.do(t, "GET", "/v1/health", nil)
	if got := lines(e2); len(got) != 0 {
		t.Errorf("serve with --ui on a built page logged %q", got)
	}
	e3 := addStartEngine(t)
	e3.do(t, "GET", "/v1/health", nil)
	if got := lines(e3); len(got) != 0 {
		t.Errorf("serve without --ui logged %q", got)
	}
}

// ---- 10: the page's own files ----

func TestAddE2EPageHeaders(t *testing.T) {
	t.Parallel()
	ui := t.TempDir()
	writeFile(t, filepath.Join(ui, "index.html"), []byte("<!doctype html><title>hub</title>"))
	writeFile(t, filepath.Join(ui, "assets", "app.js"), []byte("console.log('page')\n"))
	writeFile(t, filepath.Join(ui, "assets", "app.css"), []byte("body{}\n"))
	writeFile(t, filepath.Join(ui, "pdfjs", "pdf.min.js"), []byte("// pdf.js\n"))
	writeFile(t, filepath.Join(ui, "pdfjs", "build", "pdf.worker.mjs"), []byte("// the worker\n"))
	writeFile(t, filepath.Join(ui, "pdfjs", "viewer.css"), []byte("body{}\n"))
	writeFile(t, filepath.Join(ui, "pdfjs", "cmaps", "a.bcmap"), []byte("cmap"))
	e := addStartEngine(t, "--ui", ui)

	const plain = "frame-ancestors 'none'"
	const script = "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
	cases := []struct {
		path   string
		status int
		policy string
	}{
		{"/", 200, plain},
		{"/index.html", 301, plain}, // the file handler sends the page from /
		{"/assets/app.js", 200, plain},
		{"/assets/app.css", 200, plain},
		{"/assets", 404, plain}, // a folder with no index.html is not listed
		{"/nope.html", 404, plain},
		{"/pdfjs/pdf.min.js", 200, script},
		{"/pdfjs/build/pdf.worker.mjs", 200, script},
		{"/pdfjs/gone.mjs", 404, script},
		{"/pdfjs/viewer.css", 200, plain},
		{"/pdfjs/cmaps/a.bcmap", 200, plain},
		{"/pdfjs/", 404, plain},
		{"/assets/pdfjs/x.js", 404, plain},
	}
	for _, c := range cases {
		for _, method := range []string{"GET", "HEAD"} {
			r := addGet(t, method, e.url+c.path)
			if r.status != c.status {
				t.Errorf("%s %s: HTTP %d, want %d", method, c.path, r.status, c.status)
			}
			if got := r.header.Get("X-Frame-Options"); got != "DENY" {
				t.Errorf("%s %s: X-Frame-Options %q, want DENY", method, c.path, got)
			}
			if got := r.header.Values("Content-Security-Policy"); len(got) != 1 || got[0] != c.policy {
				t.Errorf("%s %s: Content-Security-Policy %q, want %q", method, c.path, got, c.policy)
			}
			if got := r.header.Values("Cache-Control"); len(got) != 1 || got[0] != "no-cache" {
				t.Errorf("%s %s: Cache-Control %q, want no-cache", method, c.path, got)
			}
		}
	}
	if r := addGet(t, "GET", e.url+"/"); !strings.Contains(string(r.body), "<title>hub</title>") {
		t.Errorf("GET / did not serve the page: %q", r.body)
	}
	// A page that has not changed is asked for again and answered as not modified, with the headers.
	req, _ := http.NewRequest("GET", e.url+"/assets/app.js", nil)
	req.Header.Set("If-Modified-Since", time.Now().Add(time.Hour).UTC().Format(http.TimeFormat))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 304 || resp.Header.Get("Cache-Control") != "no-cache" || resp.Header.Get("X-Frame-Options") != "DENY" {
		t.Errorf("a file asked for again: HTTP %d %v, want 304 with the page's headers", resp.StatusCode, resp.Header)
	}
}

// addStartMCPByVar starts the MCP server of an agent of the type given that finds the hub
// through engine.json in its store folder, as a CLI's server does, and so follows the hub to a
// new address after a restart. It is given no --url; env adds to its environment (HUB_URL=...).
func addStartMCPByVar(t *testing.T, varDir, client string, env ...string) *mcpClient {
	t.Helper()
	c := &mcpClient{t: t, stderr: &lockedBuffer{}, pending: map[int]chan rpcMsg{}, exited: make(chan struct{})}
	c.cmd = exec.Command(os.Args[0], "mcp", "--client", client, "--var", varDir)
	c.cmd.Env = append(childEnv(), env...)
	c.cmd.Stderr = c.stderr
	var err error
	if c.stdin, err = c.cmd.StdinPipe(); err != nil {
		t.Fatal(err)
	}
	stdout, err := c.cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := c.cmd.Start(); err != nil {
		t.Fatalf("start mcp: %v", err)
	}
	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 1<<20), 16<<20)
		for sc.Scan() {
			var m rpcMsg
			if json.Unmarshal(sc.Bytes(), &m) != nil || len(m.ID) == 0 || string(m.ID) == "null" {
				continue
			}
			var id int
			if json.Unmarshal(m.ID, &id) != nil {
				continue
			}
			c.mu.Lock()
			ch := c.pending[id]
			delete(c.pending, id)
			c.mu.Unlock()
			if ch != nil {
				ch <- m
			}
		}
		c.exitErr = c.cmd.Wait()
		close(c.exited)
	}()
	t.Cleanup(func() {
		c.close()
		if t.Failed() {
			t.Logf("mcp stderr:\n%s", c.stderr)
		}
	})
	if _, err := c.request("initialize", map[string]any{"protocolVersion": "2025-06-18", "capabilities": map[string]any{},
		"clientInfo": map[string]any{"name": "e2e", "version": "0"}}, 10*time.Second); err != nil {
		t.Fatalf("mcp initialize: %v", err)
	}
	c.notify("notifications/initialized")
	return c
}

// ---- 3: the next line of the tools ----

// TestAddE2ENext: take, read and check say what to call next: take names read; a read that brings
// nothing says so; one that brings something says what to do with it; one that finds the worktree
// settled says to tell the coordinator.
func TestAddE2ENext(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "next")
	tk := f.hold(t)
	if !strings.HasPrefix(tk.Next, "You hold next/w1. Call read with this agent id") || !strings.Contains(tk.Next, "items") {
		t.Errorf("take says next %q, want it to name the worktree, read and items", tk.Next)
	}
	const nothing = "Nothing waits for you."
	if got := addNext(t, f.mcp.ok(t, "read", map[string]any{"agent": f.agent})); got != nothing {
		t.Errorf("a read that brings nothing says next %q, want %q", got, nothing)
	}
	writeFile(t, f.doc("a.md"), []byte("alpha\n"))
	writeFile(t, f.path("src/a.py"), []byte("a = 1\n"))
	hash := f.hash(t, "src/a.py")
	checked := f.checker.ok(t, "check", map[string]any{"project": "next", "worktree": "w1", "items": []map[string]any{{"item": "src/a.py", "hash": hash}}})
	if got := addNext(t, checked); !strings.HasPrefix(got, "Checked.") || !strings.Contains(got, "a file that changes needs a new check") {
		t.Errorf("check says next %q, want it to say how long the check stands", got)
	}
	f.mark(t, "openspec/a.md")
	if r := RgRobustComment(t, e, "next", f.docItem("a.md"), "say more"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	got := addNext(t, f.mcp.ok(t, "read", map[string]any{"agent": f.agent}))
	for _, w := range []string{"put it in review again (review need: true)", "explain", "settle: true", "items lists every comment that still stands"} {
		if !strings.Contains(got, w) {
			t.Errorf("a read that brings a comment says next %q, want it to say %q", got, w)
		}
	}
	if strings.Contains(got, "settled") || strings.Contains(got, "listen") {
		t.Errorf("a read of a worktree that is not settled says next %q", got)
	}
	f.mark(t, "openspec/a.md")
	f.approve(t, f.docItem("a.md"))
	if got := addNext(t, f.mcp.ok(t, "read", map[string]any{"agent": f.agent})); got != nothing {
		t.Errorf("a read before master's Send says next %q, want %q", got, nothing)
	}
	if r := e.do(t, "POST", "/v1/projects/next/send", map[string]any{}); r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	got = addNext(t, f.mcp.ok(t, "read", map[string]any{"agent": f.agent}))
	if !strings.Contains(got, "The worktree is settled") || !strings.Contains(got, "Tell the coordinator") {
		t.Errorf("the read that finds the worktree settled says next %q, want it to say so and to tell the coordinator", got)
	}
	// Settled stays said while it holds, also when the read brings nothing more.
	if got := addNext(t, f.mcp.ok(t, "read", map[string]any{"agent": f.agent})); !strings.HasPrefix(got, nothing) || !strings.Contains(got, "The worktree is settled") {
		t.Errorf("a second read of the settled worktree says next %q", got)
	}
}

// ---- 14: tools.json says it ----

type addToolT struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	InputSchema struct {
		Type       string `json:"type"`
		Properties map[string]struct {
			Type        string          `json:"type"`
			Description string          `json:"description"`
			Enum        []string        `json:"enum"`
			MaxItems    int             `json:"maxItems"`
			MinItems    int             `json:"minItems"`
			Items       json.RawMessage `json:"items"`
		} `json:"properties"`
		Required []string `json:"required"`
	} `json:"inputSchema"`
}

// addTools answers the tools as tools/list of a real MCP server names them.
func addTools(t *testing.T, c *mcpClient) []addToolT {
	t.Helper()
	res, err := c.request("tools/list", nil, 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	var list struct {
		Tools []addToolT `json:"tools"`
	}
	if err := json.Unmarshal(res, &list); err != nil {
		t.Fatalf("tools/list does not read: %v", err)
	}
	return list.Tools
}

// TestAddE2EToolsList: tools/list names the seven tools in order, each with what it takes, what it
// requires and what its description says; no tool takes the agent's type, and none of the tools
// that are gone is named.
func TestAddE2EToolsList(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	tools := addTools(t, startMCPAs(t, e.url, "ag"))
	want := []struct {
		name     string
		takes    string // its parameters, sorted
		required string
		says     []string
	}{
		{"take", "agent dir terminal", "dir", []string{"call it first", "<project>/<worktree>~<gen>", "replaced: {client, since}", "unread", "next",
			"replaces its holder", "unread again for you", "changes nothing and answers the same id", "main checkout", "no project"}},
		{"read", "agent", "agent", []string{"marked read by this call", "base", "where", "approved", "answers", "settled", "explain", "settle: true",
			"does not bring again"}},
		{"items", "agent kind project state worktree", "", []string{"needs_review", "commented", "evidence", "hash", "held", "marked", "gone", "baseline",
			"check", "unchecked", "worktrees", "unread_since", "It marks nothing read", "whether or not an agent marked it"}},
		{"review", "agent item kind need open settle", "agent item", []string{"need: true", "need: false", "drops the item's comments", "src/loss.py",
			"add-head:src/loss.py", "outer", "Gated items", "another type than yours", "Evidence is never put in review", "paper.yaml", "settle: true"}},
		{"check", "items project worktree", "project worktree items", nil},
		{"ask", "agent choose context least most options question", "agent question options", []string{"two to four options", "two to eight",
			"least and most", "example", "read brings the answer"}},
		{"done", "agent text", "agent text", nil},
	}
	if len(tools) != len(want) {
		t.Fatalf("tools/list names %d tools, want %d", len(tools), len(want))
	}
	for i, w := range want {
		tool := tools[i]
		if tool.Name != w.name {
			t.Fatalf("tool %d is %q, want %q: the tools are take, read, items, review, check, ask and done, in this order", i+1, tool.Name, w.name)
		}
		var takes []string
		for name, p := range tool.InputSchema.Properties {
			takes = append(takes, name)
			if p.Type == "" {
				t.Errorf("%s: the parameter %s says no type", tool.Name, name)
			}
		}
		for i := range takes { // sorted, by insertion
			for j := i; j > 0 && takes[j] < takes[j-1]; j-- {
				takes[j], takes[j-1] = takes[j-1], takes[j]
			}
		}
		if got := strings.Join(takes, " "); got != w.takes {
			t.Errorf("%s takes %q, want %q", tool.Name, got, w.takes)
		}
		if got := strings.Join(tool.InputSchema.Required, " "); got != w.required {
			t.Errorf("%s requires %q, want %q", tool.Name, got, w.required)
		}
		if tool.InputSchema.Type != "object" {
			t.Errorf("%s: its input is a %q, want an object", tool.Name, tool.InputSchema.Type)
		}
		for _, word := range w.says {
			if !strings.Contains(tool.Description, word) {
				t.Errorf("%s's description does not say %q: %s", tool.Name, word, tool.Description)
			}
		}
		// The type is the word of the MCP server, never the agent's; and what is gone is not named.
		for _, gone := range []string{"client", "create", "name", "leader", "server", "wait_seconds"} {
			if _, has := tool.InputSchema.Properties[gone]; has {
				t.Errorf("%s takes a parameter %s", tool.Name, gone)
			}
		}
		for _, gone := range []string{"listen", "join", "leader", "worker", "hub wait"} {
			if strings.Contains(tool.Description, gone) {
				t.Errorf("%s's description still says %q: %s", tool.Name, gone, tool.Description)
			}
		}
	}
	// The kinds and states items and review take are the contract's.
	items, review := tools[2].InputSchema.Properties, tools[3].InputSchema.Properties
	if got := strings.Join(items["kind"].Enum, " "); got != "markdown latex pdf image text code outer docs" {
		t.Errorf("items takes the kinds %q", got)
	}
	if got := strings.Join(items["state"].Enum, " "); got != "needs_review commented approved evidence standing" {
		t.Errorf("items takes the states %q", got)
	}
	if got := strings.Join(review["kind"].Enum, " "); got != "markdown latex pdf image text code outer" {
		t.Errorf("review takes the kinds %q", got)
	}
	if review["need"].Type != "boolean" || review["settle"].Type != "boolean" {
		t.Errorf("review's need and settle are %q and %q, want booleans", review["need"].Type, review["settle"].Type)
	}
	if d := tools[0].InputSchema.Properties["terminal"].Description; !strings.Contains(d, "taken from your environment") {
		t.Errorf("take's terminal does not say where it comes from when it is left out: %s", d)
	}
}

// ---- 7: file?base=1 ----

func TestAddE2EFileBase(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "base")
	f.hold(t)
	const rel = "openspec/notes/plan.md"
	item := f.item(rel)
	approved := []byte("# Plan\r\n\r\nas master approved it  \n\n\n")
	writeFile(t, f.path(rel), approved)
	f.mark(t, rel)
	file := "/v1/projects/base/file?item=" + url.QueryEscape(item)

	// A file master never approved, new in its worktree: there is nothing it is compared with.
	r := e.do(t, "GET", file+"&base=1", nil)
	if r.status != 404 || r.errCode() != "not_found" || r.header.Get("X-Hub-Base") != "" {
		t.Fatalf("the base of a new item never approved: HTTP %d %s, want 404", r.status, r.body)
	}
	hash := RgRobustApprove(t, e, "base", item)
	writeFile(t, f.path(rel), []byte("# Plan\n\nchanged since\n"))

	for _, v := range []string{"1", "true"} {
		r = e.do(t, "GET", file+"&base="+v, nil)
		if r.status != 200 || !bytes.Equal(r.body, approved) {
			t.Fatalf("base=%s: HTTP %d %q, want the bytes master approved", v, r.status, r.body)
		}
		if got := r.header.Get("X-Hub-Hash"); got != hash {
			t.Errorf("base=%s: X-Hub-Hash %q, want the base %q", v, got, hash)
		}
		if got := r.header.Get("X-Hub-Base"); got != "approved" {
			t.Errorf("base=%s: X-Hub-Base %q, want approved", v, got)
		}
		if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") || r.header.Get("X-Content-Type-Options") != "nosniff" ||
			r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("base=%s is not served inert: %v", v, r.header)
		}
		if r.header.Get("X-Hub-Compiled-Stale") != "" || r.header.Get("X-Hub-Compiled") != "" {
			t.Errorf("base=%s carries a header of a compiled PDF: %v", v, r.header)
		}
	}
	if it := e.item(t, "base", item); it == nil || it.Base == nil || *it.Base != hash || it.Hash == hash {
		t.Errorf("the item after the edit: %+v, want base %s and another hash now", it, hash)
	}
	now := e.do(t, "GET", file, nil)
	if now.status != 200 || string(now.body) != "# Plan\n\nchanged since\n" || now.header.Get("X-Hub-Hash") == hash || now.header.Get("X-Hub-Base") != "" {
		t.Errorf("the file as it is now: HTTP %d %q %v", now.status, now.body, now.header)
	}
	head := addGet(t, "HEAD", e.url+file+"&base=1")
	if head.status != 200 || head.header.Get("X-Hub-Hash") != hash || head.header.Get("X-Hub-Base") != "approved" || len(head.body) != 0 {
		t.Errorf("HEAD of the base: HTTP %d hash %q, %d bytes", head.status, head.header.Get("X-Hub-Hash"), len(head.body))
	}

	// compiled and base go together only for a latex item.
	r = e.do(t, "GET", file+"&base=1&compiled=1", nil)
	if r.status != 400 {
		t.Errorf("base together with compiled on a markdown item: HTTP %d %s, want 400", r.status, r.body)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "the demo", "kind": "outer", "need": true, "open": "http://127.0.0.1:1/demo"})
	r = e.do(t, "GET", "/v1/projects/base/file?item="+url.QueryEscape("w1:the demo")+"&base=1", nil)
	if r.status != 400 {
		t.Errorf("the base of an outer thing: HTTP %d %s, want 400", r.status, r.body)
	}
	r = e.do(t, "GET", "/v1/projects/base/file?item="+url.QueryEscape("w1:openspec/nope.md")+"&base=1", nil)
	if r.status != 404 {
		t.Errorf("the base of an item not in review: HTTP %d %s, want 404", r.status, r.body)
	}
	// The base is what git keeps under the hub's ref, in the project's repository.
	if got := mustGit(t, f.repo, "rev-parse", "refs/hub/approved/"+hash); got != hash {
		t.Errorf("refs/hub/approved/%s points at %s", hash, got)
	}
	if got := mustGit(t, f.repo, "cat-file", "-t", hash); got != "blob" {
		t.Errorf("the base %s is kept as a %s, want a blob", hash, got)
	}
}

// ---- 8: X-Hub-Compiled-Stale ----

func TestAddE2ECompiledStale(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "stale")
	tex, pdf := f.doc("paper/main.tex"), f.doc("paper/main.pdf")
	writeFile(t, tex, []byte("\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n"))
	writeFile(t, pdf, rgContractPDF)
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	set := func(texAt, pdfAt time.Time) {
		t.Helper()
		if err := os.Chtimes(tex, texAt, texAt); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(pdf, pdfAt, pdfAt); err != nil {
			t.Fatal(err)
		}
	}
	set(at, at.Add(-time.Minute)) // the source was written after the PDF was built
	// No agent holds the worktree: the changed source waits by the hub's own watch.
	item := f.docItem("paper/main.tex")
	if it := e.waitItem(t, "stale", item); it.Kind != "latex" || it.By != "" {
		t.Fatalf("the changed source waits as %+v, want a latex item no agent marked", it)
	}
	source := "/v1/projects/stale/file?item=" + url.QueryEscape(item)
	compiled := source + "&compiled=1"

	r := e.do(t, "GET", compiled, nil)
	if r.status != 200 || !bytes.Equal(r.body, rgContractPDF) || r.header.Get("X-Hub-Compiled-Stale") != "1" {
		t.Errorf("a PDF older than its source: HTTP %d, X-Hub-Compiled-Stale %q, want 1", r.status, r.header.Get("X-Hub-Compiled-Stale"))
	}
	if r.header.Get("Content-Type") != "application/pdf" || r.header.Get("X-Hub-Compiled") != "openspec/paper/main.pdf" || r.header.Get("X-Hub-Hash") != f.hash(t, "openspec/paper/main.pdf") {
		t.Errorf("the compiled PDF is served as %v, want a PDF named by its path, with its own hash", r.header)
	}
	if head := addGet(t, "HEAD", e.url+compiled); head.header.Get("X-Hub-Compiled-Stale") != "1" || len(head.body) != 0 {
		t.Errorf("HEAD of a stale PDF carries X-Hub-Compiled-Stale %q and %d bytes", head.header.Get("X-Hub-Compiled-Stale"), len(head.body))
	}
	if r := e.do(t, "GET", source, nil); r.status != 200 || len(r.header.Values("X-Hub-Compiled-Stale")) != 0 || len(r.header.Values("X-Hub-Compiled")) != 0 {
		t.Errorf("the source carries the compiled PDF's headers: %v", r.header)
	}
	set(at, at.Add(time.Minute)) // built again
	r = e.do(t, "GET", compiled, nil)
	if r.status != 200 || len(r.header.Values("X-Hub-Compiled-Stale")) != 0 {
		t.Errorf("a PDF newer than its source: HTTP %d, X-Hub-Compiled-Stale %q, want none", r.status, r.header.Values("X-Hub-Compiled-Stale"))
	}
	set(at, at) // written in the same second: not older
	if r := e.do(t, "GET", compiled, nil); r.status != 200 || len(r.header.Values("X-Hub-Compiled-Stale")) != 0 {
		t.Errorf("a PDF as old as its source: HTTP %d, X-Hub-Compiled-Stale %q, want none", r.status, r.header.Values("X-Hub-Compiled-Stale"))
	}
}

// ---- 9: asset ----

func TestAddE2EAsset(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "pics")
	f.hold(t)
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
	svg := []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>")
	writeFile(t, f.doc("notes/plan.md"), []byte("![a](figs/a.png) ![b](/top.svg) ![c](figs/my%20pic.jpg)\n"))
	writeFile(t, f.doc("notes/figs/a.png"), png)
	writeFile(t, f.doc("notes/figs/my pic.jpg"), []byte("jpg bytes"))
	writeFile(t, f.doc("top.svg"), svg)
	writeFile(t, f.doc("notes/secret.txt"), []byte("no picture\n"))
	writeFile(t, f.doc("notes/.hidden/a.png"), png)
	writeFile(t, f.path("top.png"), png) // at the worktree's top: inside the worktree
	writeFile(t, filepath.Join(filepath.Dir(f.dir), "sibling.png"), []byte("beside the worktree's folder"))
	outside := filepath.Join(t.TempDir(), "out.png")
	writeFile(t, outside, []byte("outside the worktree"))
	if err := os.Symlink(outside, f.doc("notes/leak.png")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, f.doc("notes/unmarked.md"), []byte("not marked by an agent\n")) // written last: see the wait below
	f.mark(t, "openspec/notes/plan.md")
	f.mark(t, "openspec/notes/secret.txt")
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "the demo", "kind": "outer", "need": true, "open": "http://127.0.0.1:1/demo"})
	// One look of the hub's watch on, every changed file of the worktree is listed: what the items
	// are does not change any more while the pictures are served.
	f.waits(t, f.docItem("notes/unmarked.md"))
	before := e.do(t, "GET", "/v1/projects/pics/items", nil)

	doc := f.docItem("notes/plan.md")
	asset := func(item, link string) httpResp {
		t.Helper()
		return e.do(t, "GET", "/v1/projects/pics/asset?item="+url.QueryEscape(item)+"&path="+url.QueryEscape(link), nil)
	}
	served := []struct {
		link, ctype string
		content     []byte
	}{
		{"figs/a.png", "image/png", png},
		{"./figs/a.png?v=2#frag", "image/png", png},
		{"/top.svg", "image/svg+xml", svg},
		{"../top.svg", "image/svg+xml", svg},
		{"figs/my%20pic.jpg", "image/jpeg", []byte("jpg bytes")},
		{"figs/my pic.jpg", "image/jpeg", []byte("jpg bytes")},
		{"../../top.png", "image/png", png},
	}
	for _, c := range served {
		r := asset(doc, c.link)
		if r.status != 200 || !bytes.Equal(r.body, c.content) {
			t.Errorf("asset %q: HTTP %d %q, want the picture's bytes", c.link, r.status, r.body)
			continue
		}
		if got := r.header.Get("Content-Type"); got != c.ctype {
			t.Errorf("asset %q: Content-Type %q, want %q", c.link, got, c.ctype)
		}
		if r.header.Get("X-Content-Type-Options") != "nosniff" || r.header.Get("Content-Security-Policy") != "sandbox" ||
			r.header.Get("Cache-Control") != "no-store" {
			t.Errorf("asset %q is not served sandboxed and unkept: %v", c.link, r.header)
		}
	}
	refused := []struct{ item, link string }{
		{doc, "figs/none.png"}, {doc, "secret.txt"}, {doc, "plan.md"},
		{doc, "../../../sibling.png"}, {doc, "/../sibling.png"}, {doc, "/../../sibling.png"}, {doc, "leak.png"},
		{doc, outside}, {doc, "../../.git/config"}, {doc, ".hidden/a.png"}, {doc, "http://example.com/a.png"},
		{doc, "//example.com/a.png"}, {doc, "data:image/png;base64,AAAA"}, {doc, ""},
		{f.docItem("notes/secret.txt"), "figs/a.png"}, {"", "figs/a.png"}, {"w1:the demo", "figs/a.png"},
		{f.docItem("notes/none.md"), "figs/a.png"},
	}
	for _, c := range refused {
		if r := asset(c.item, c.link); r.status != 404 {
			t.Errorf("asset of %q, path %q: HTTP %d %s, want 404", c.item, c.link, r.status, r.body)
		}
	}
	// A markdown doc that the worktree's tree lists has its pictures too, named by its path there.
	r := e.do(t, "GET", "/v1/projects/pics/asset?worktree=w1&item="+url.QueryEscape("notes/unmarked.md")+"&path="+url.QueryEscape("figs/a.png"), nil)
	if r.status != 200 || !bytes.Equal(r.body, png) {
		t.Errorf("the picture of a markdown doc named by its path in the tree: HTTP %d %q, want the picture", r.status, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/pics/asset?worktree=w1&item="+url.QueryEscape("notes/secret.txt")+"&path="+url.QueryEscape("figs/a.png"), nil); r.status != 404 {
		t.Errorf("the picture of a text file named by its path in the tree: HTTP %d, want 404", r.status)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/asset?item="+url.QueryEscape(doc)+"&path=figs/a.png", nil); r.status != 404 {
		t.Errorf("asset of a project that is not there: HTTP %d, want 404", r.status)
	}
	if r := e.do(t, "POST", "/v1/projects/pics/asset?item="+url.QueryEscape(doc)+"&path=figs/a.png", map[string]any{}); r.status == 200 {
		t.Errorf("POST asset: HTTP %d, want a refusal", r.status)
	}
	// It changes nothing in the store.
	if after := e.do(t, "GET", "/v1/projects/pics/items", nil); !bytes.Equal(before.body, after.body) {
		t.Errorf("serving pictures changed the items:\n%s\n%s", before.body, after.body)
	}
}

// ---- 11, 12: a round of comments; items.changed carries the item ----

func TestAddE2ECommentsRound(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "round")
	f.hold(t)
	item := f.docItem("a.md")
	writeFile(t, f.doc("a.md"), []byte("alpha\nbeta\ngamma\n"))
	hash := f.hash(t, "openspec/a.md")
	events := addStream(t, e)
	f.mark(t, "openspec/a.md")
	// (A look of the hub that fell between the file's writing and the mark told the file first,
	// as one no agent marked: the mark's own event is the one that says marked.)
	marked := addNextChanged(t, events, item, 5*time.Second)
	if marked.Review != nil && !marked.Review.Marked {
		marked = addNextChanged(t, events, item, 5*time.Second)
	}
	if marked.Project != "round" || marked.Review == nil || marked.Review.Hash != hash || marked.Review.State != "needs_review" ||
		marked.Review.Comments == nil || len(marked.Review.Comments) != 0 || !marked.Review.Marked || marked.Review.By != "cc" {
		t.Fatalf("items.changed after review carries %+v, want the item with its hash %s and an empty list of comments", marked.Review, hash)
	}

	post := func(body map[string]any) httpResp {
		t.Helper()
		return e.do(t, "POST", "/v1/projects/round/comments", body)
	}
	anchor := map[string]any{"lines": []int{2, 2}, "quote": "beta"}
	r := post(map[string]any{"item": item, "hash": hash, "comments": []map[string]any{
		{"anchor": anchor, "text": "why beta"}, {"text": "on the whole doc"}, {"anchor": nil, "text": "  "}}})
	if r.status != 201 {
		t.Fatalf("a round of three: HTTP %d %s, want 201", r.status, r.body)
	}
	var got itemT
	r.decode(t, &got)
	if got.State != "commented" || len(got.Comments) != 3 || got.Comments[0].Text != "why beta" || got.Comments[1].Text != "on the whole doc" ||
		got.Comments[2].Text != "rejected" {
		t.Fatalf("the round answered %+v", got)
	}
	var a struct {
		Lines []int  `json:"lines"`
		Quote string `json:"quote"`
	}
	if json.Unmarshal(got.Comments[0].Anchor, &a) != nil || a.Quote != "beta" || len(a.Lines) != 2 || len(got.Comments[1].Anchor) != 0 {
		t.Errorf("the round's anchors were kept as %s and %s", got.Comments[0].Anchor, got.Comments[1].Anchor)
	}
	// One items.changed for the round, and it carries the item as GET items answers it.
	changed := addItemsChanged(t, events, 1500*time.Millisecond)
	if len(changed) != 1 {
		t.Fatalf("a round of three sent %d items.changed, want 1: %+v", len(changed), changed)
	}
	listed := e.item(t, "round", item)
	rv := changed[0].Review
	if rv == nil || listed == nil || rv.Hash != hash || rv.Hash != listed.Hash || rv.State != "commented" || len(rv.Comments) != 3 ||
		rv.Comments[0].ID != listed.Comments[0].ID || rv.Comments[2].Text != "rejected" || rv.By != listed.By || rv.Kind != "markdown" {
		t.Errorf("items.changed after the round carries %+v, the list answers %+v", rv, listed)
	}
	// The worktree's holder is told the whole round at once.
	if w := f.worktree(t, "w1"); w.Unread != 3 || w.Commented != 1 {
		t.Errorf("the worktree after the round: %+v, want 3 unread", w)
	}
	if rd := f.read(t); len(rd.Comments) != 1 || rd.Comments[0].Item != item || len(rd.Comments[0].Comments) != 3 || rd.Comments[0].Comments[2].Text != "rejected" {
		t.Errorf("the holder's read after the round brought %+v", rd.Comments)
	}
	// The read is told too: the item's comments say that they were read.
	if read := addNextChanged(t, events, item, 5*time.Second); read.Review == nil || len(read.Review.Comments) != 3 {
		t.Errorf("items.changed after the read carries %+v", read.Review)
	}

	// What is refused writes nothing.
	many := make([]map[string]any, 201)
	for i := range many {
		many[i] = map[string]any{"text": "c"}
	}
	refused := []struct {
		what   string
		body   map[string]any
		status int
	}{
		{"an empty list", map[string]any{"item": item, "hash": hash, "comments": []any{}}, 400},
		{"201 comments", map[string]any{"item": item, "hash": hash, "comments": many}, 400},
		{"comments that is no list", map[string]any{"item": item, "hash": hash, "comments": map[string]any{"text": "x"}}, 400},
		{"a comment that is no object", map[string]any{"item": item, "hash": hash, "comments": []any{"x"}}, 400},
		{"a comment that is null", map[string]any{"item": item, "hash": hash, "comments": []any{map[string]any{"text": "x"}, nil}}, 400},
		{"text beside comments", map[string]any{"item": item, "hash": hash, "text": "one", "comments": []any{map[string]any{"text": "x"}}}, 400},
		{"an empty text beside comments", map[string]any{"item": item, "hash": hash, "text": "", "comments": []any{map[string]any{"text": "x"}}}, 400},
		{"anchor beside comments", map[string]any{"item": item, "hash": hash, "anchor": anchor, "comments": []any{map[string]any{"text": "x"}}}, 400},
		{"kind beside comments", map[string]any{"item": item, "hash": hash, "kind": "explain", "comments": []any{map[string]any{"text": "x"}}}, 400},
		{"an anchor that is no object", map[string]any{"item": item, "hash": hash, "comments": []any{map[string]any{"text": "x"}, map[string]any{"anchor": []int{1}, "text": "y"}}}, 400},
		{"a kind that is none", map[string]any{"item": item, "hash": hash, "comments": []any{map[string]any{"text": "x"}, map[string]any{"kind": "reject", "text": "y"}}}, 400},
		{"an explain with no anchor", map[string]any{"item": item, "hash": hash, "comments": []any{map[string]any{"text": "x"}, map[string]any{"kind": "explain", "text": "y"}}}, 400},
		{"a hash that is not the file's", map[string]any{"item": item, "hash": strings.Repeat("0", 40), "comments": []any{map[string]any{"text": "x"}}}, 409},
		{"no hash", map[string]any{"item": item, "comments": []any{map[string]any{"text": "x"}}}, 400},
		{"an item not in review", map[string]any{"item": f.docItem("nope.md"), "hash": hash, "comments": []any{map[string]any{"text": "x"}}}, 404},
	}
	for _, c := range refused {
		if r := post(c.body); r.status != c.status {
			t.Errorf("%s: HTTP %d %s, want %d", c.what, r.status, r.body, c.status)
		}
	}
	if it := e.item(t, "round", item); it == nil || len(it.Comments) != 3 {
		t.Errorf("refused rounds wrote comments: %+v", it)
	}
	if extra := addItemsChanged(t, events, 500*time.Millisecond); len(extra) != 0 {
		t.Errorf("refused rounds sent items.changed: %+v", extra)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 {
		t.Errorf("refused rounds gave the holder something to read: %+v", w)
	}
	// A round of 200 is taken, and the one-comment body works as it did.
	if r := post(map[string]any{"item": item, "hash": hash, "comments": many[:200]}); r.status != 201 {
		t.Errorf("a round of 200: HTTP %d %s, want 201", r.status, r.body)
	}
	if r := post(map[string]any{"item": item, "hash": hash, "anchor": anchor, "text": "one more"}); r.status != 201 {
		t.Errorf("one comment with an anchor: HTTP %d %s, want 201", r.status, r.body)
	}
	if r := post(map[string]any{"item": item, "hash": hash, "anchor": nil, "text": nil, "comments": []any{map[string]any{"text": "with nulls beside"}}}); r.status != 201 {
		t.Errorf("a round with text and anchor null beside it: HTTP %d %s, want 201", r.status, r.body)
	}
	// A comment that asks for a passage to be explained, with no words of master's.
	r = post(map[string]any{"item": item, "hash": hash, "comments": []any{map[string]any{"kind": "explain", "anchor": anchor}, map[string]any{"kind": "approve", "anchor": anchor}}})
	if r.status != 201 {
		t.Errorf("a round of an explain and an approve: HTTP %d %s, want 201", r.status, r.body)
	}
	if it := e.item(t, "round", item); it == nil || len(it.Comments) != 3+200+1+1+2 {
		t.Fatalf("after all of it the item holds %d comments, want %d", len(it.Comments), 3+200+1+1+2)
	}
	if w := f.worktree(t, "w1"); w.Unread != 200+1+1+2 {
		t.Errorf("the worktree after all of it: %d unread, want %d (the first three were read)", w.Unread, 200+1+1+2)
	}
	var st flowStandT
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent, "state": "commented"}).decode(t, &st)
	if len(st.Items) != 1 || len(st.Items[0].Comments) != 207 {
		t.Fatalf("items of the commented item: %d items", len(st.Items))
	}
	last := st.Items[0].Comments[205:]
	if last[0].Kind != "explain" || last[0].Text != "Explain this passage" || last[1].Kind != "approve" || last[1].Text != "Approve" || !st.Items[0].Comments[0].Read || last[0].Read {
		t.Errorf("the explain and the approve are kept as %+v", last)
	}
}

// ---- 13: a file that changed on disk ----

func TestAddE2EFileChangedOnDisk(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "disk")
	f.hold(t)
	item := f.docItem("a.md")
	writeFile(t, f.doc("a.md"), []byte("alpha\n"))
	writeFile(t, f.doc("still.md"), []byte("stays as it is\n"))
	f.mark(t, "openspec/a.md")
	f.mark(t, "openspec/still.md")
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "the demo", "kind": "outer", "need": true, "open": "http://127.0.0.1:1/demo"})
	events := addStream(t, e)

	// No file moved: a look of the hub sends nothing.
	if quiet := addItemsChanged(t, events, 3500*time.Millisecond); len(quiet) != 0 {
		t.Fatalf("with no file changed the hub sent items.changed: %+v", quiet)
	}
	// An editor saves the doc: the hub sees it at its next look and sends the item as it is now.
	// (Written beside it and moved over it, so that no look sees the file half written.)
	writeFile(t, f.doc("a.md.tmp"), []byte("alpha\nand a line more\n"))
	if err := os.Rename(f.doc("a.md.tmp"), f.doc("a.md")); err != nil {
		t.Fatal(err)
	}
	hash := f.hash(t, "openspec/a.md")
	first := addNextChanged(t, events, item, e2eWatchWait)
	if rv := first.Review; first.Project != "disk" || rv == nil || rv.Hash != hash || rv.State != "needs_review" || rv.Comments == nil || rv.Marked || rv.By != "cc" {
		t.Errorf("the event of the changed file carries %+v, want the item with its hash now %s, no longer marked as it is", rv, hash)
	}
	// One event for the one save: the look after it sends nothing more.
	if more := addItemsChanged(t, events, 3500*time.Millisecond); len(more) != 0 {
		t.Errorf("after the one items.changed of the saved file the hub sent %+v", more)
	}
	// Nothing arrived for the worktree's holder: a change on disk is the page's to know.
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Waits != 3 {
		t.Errorf("the worktree after a change on disk: %+v, want nothing unread and three items waiting", w)
	}
	if rd := f.read(t); len(rd.Comments)+len(rd.Approved)+len(rd.Answers) != 0 {
		t.Errorf("the holder's read after a change on disk brought %+v", rd)
	}
}

// ---- 4: a take again, by the same session and by another ----

// TestAddE2ETakeAgain: the hub's MCP server remembers the id its session took for a folder, so a
// second take of that folder changes nothing; a take by another session replaces the holder, also
// one of the same type, and the session that lost the worktree is told at its next call. The
// terminal is the environment's unless the agent names one, the type is never the agent's word,
// and the new holder is told what is still open.
func TestAddE2ETakeAgain(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "again")
	first := startMCPAs(t, e.url, "cc", "ORCA_TERMINAL_HANDLE=term_one")
	tk := first.take(t, f.dir)
	w := f.worktree(t, "w1")
	if tk.Agent != "again/w1~1" || w.Holder == nil || w.Holder.Terminal != "term_one" || w.Holder.Gen != 1 || w.Holder.Client != "cc" {
		t.Fatalf("the first take answered %+v; the holder is %+v, want cc in term_one", tk, w.Holder)
	}
	since := w.Holder.Since

	// Master's comment, read by the holder: nothing is unread.
	writeFile(t, f.doc("a.md"), []byte("alpha\n"))
	first.ok(t, "review", map[string]any{"agent": tk.Agent, "item": "openspec/a.md", "need": true})
	if r := RgRobustComment(t, e, "again", f.docItem("a.md"), "say more"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if rd := first.read(t, tk.Agent); len(rd.Comments) != 1 {
		t.Fatalf("the holder's read: %+v", rd)
	}

	// The same session takes the folder again: the same id, and nothing changes.
	for i := 0; i < 2; i++ {
		again := first.take(t, f.dir)
		if again.Agent != tk.Agent || again.Replaced != nil || again.Unread != 0 {
			t.Fatalf("the same session taking the folder again answered %+v, want %s and nothing replaced", again, tk.Agent)
		}
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Gen != 1 || w.Holder.Since != since || w.Holder.Terminal != "term_one" || w.Unread != 0 {
		t.Fatalf("a take again changed the holder: %+v", w.Holder)
	}
	// Another folder of the same worktree, with the id it holds: the same again.
	var sub takeT
	first.ok(t, "take", map[string]any{"dir": f.docs, "agent": tk.Agent}).decode(t, &sub)
	if sub.Agent != tk.Agent || sub.Replaced != nil {
		t.Fatalf("a take of a folder inside the worktree with the id it holds answered %+v", sub)
	}

	// The type is the MCP server's word: an agent that names another is of its server's type still.
	other := startMCPAs(t, e.url, "cx", "ORCA_TERMINAL_HANDLE=term_env")
	var tk2 takeT
	other.ok(t, "take", map[string]any{"dir": f.dir, "client": "cc", "terminal": "term_said"}).decode(t, &tk2)
	if tk2.Agent != "again/w1~2" || tk2.Replaced == nil || tk2.Replaced.Client != "cc" || tk2.Replaced.Since != since {
		t.Fatalf("the take of another session answered %+v, want again/w1~2 in place of cc since %s", tk2, since)
	}
	w = f.worktree(t, "w1")
	if w.Holder == nil || w.Holder.Client != "cx" || w.Holder.Gen != 2 || w.Holder.Terminal != "term_said" {
		t.Fatalf("the holder after the take of a cx session that said client cc and its own terminal: %+v", w.Holder)
	}
	// The new holder is told what is still open: the comment the holder before had read.
	if tk2.Unread != 1 || w.Unread != 1 {
		t.Errorf("the take that replaces answered %d unread, the worktree lists %d, want 1: the comment still on its item", tk2.Unread, w.Unread)
	}
	if rd := other.read(t, tk2.Agent); len(rd.Comments) != 1 || len(rd.Comments[0].Comments) != 1 || rd.Comments[0].Comments[0].Text != "say more" {
		t.Errorf("the new holder's read: %+v, want the comment that is still open", rd.Comments)
	}
	// The session that lost the worktree is told at its next call, whatever it calls.
	out := first.call(t, "read", map[string]any{"agent": tk.Agent})
	if !out.IsErr || !strings.Contains(out.Text, tk.Agent+" no longer holds again/w1") || !strings.Contains(out.Text, "cx holds it since "+w.Holder.Since) {
		t.Errorf("the read of the session that lost the worktree: isError=%v %q", out.IsErr, out.Text)
	}
	if out := first.call(t, "items", map[string]any{"agent": tk.Agent}); !out.IsErr || !strings.Contains(out.Text, "no longer holds") {
		t.Errorf("items by the id of the session that lost the worktree: isError=%v %q", out.IsErr, out.Text)
	}
	// items by the project is open to it as to any agent.
	if out := first.call(t, "items", map[string]any{"project": "again"}); out.IsErr {
		t.Errorf("items by the project from the session that lost the worktree: %s", out.Text)
	}

	// A third session of the type that holds it: a new id all the same, and the holder before is
	// told so; its own take again then answers the id it holds.
	third := startMCPAs(t, e.url, "cx")
	tk3 := third.take(t, f.dir)
	if tk3.Agent != "again/w1~3" || tk3.Replaced == nil || tk3.Replaced.Client != "cx" {
		t.Fatalf("the take of another session of the same type answered %+v, want again/w1~3 in place of cx", tk3)
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Gen != 3 || w.Holder.Terminal != "" {
		t.Fatalf("the holder after a take that named no terminal: %+v", w.Holder)
	}
	if out := other.call(t, "read", map[string]any{"agent": tk2.Agent}); !out.IsErr || !strings.Contains(out.Text, "no longer holds again/w1") {
		t.Errorf("the read of the cx session that lost the worktree to another: isError=%v %q", out.IsErr, out.Text)
	}
	if again := third.take(t, f.dir); again.Agent != tk3.Agent || again.Replaced != nil {
		t.Errorf("the third session taking again answered %+v", again)
	}
	// An id that no holder ever had is not taken for the holder's.
	if out := third.call(t, "read", map[string]any{"agent": "again/w1~9"}); !out.IsErr || !strings.Contains(out.Text, "the holder of again/w1 is again/w1~3") {
		t.Errorf("a read with an id of a holder to come: isError=%v %q", out.IsErr, out.Text)
	}
	// The first session takes the worktree back: the id it once took holds nothing, so this is a
	// take like any other, and the holder is told again what is still open.
	back := first.take(t, f.dir)
	if back.Agent != "again/w1~4" || back.Replaced == nil || back.Replaced.Client != "cx" || back.Unread != 1 {
		t.Fatalf("the take of the session that had lost the worktree answered %+v, want again/w1~4 in place of cx, with the comment unread again", back)
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Client != "cc" || w.Holder.Gen != 4 || w.Holder.Terminal != "term_one" {
		t.Fatalf("the holder after the worktree was taken back: %+v", w.Holder)
	}
	if rd := first.read(t, back.Agent); len(rd.Comments) != 1 {
		t.Errorf("the read of the session that took the worktree back: %+v", rd.Comments)
	}
}

// TestAddE2ETakeAgainFromAnotherFolder: taking again the worktree the session holds changes
// nothing and answers the same id, also when the agent names the worktree's folder written
// otherwise, or another folder inside the worktree: the hub finds the worktree a folder lies in,
// and the session holds that worktree.
func TestAddE2ETakeAgainFromAnotherFolder(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "folder")
	c := startMCPAs(t, e.url, "cc")
	tk := c.take(t, f.dir)
	since := f.worktree(t, "w1").Holder.Since
	for _, dir := range []string{f.dir + "/", f.docs, f.dir} {
		again := c.take(t, dir)
		if again.Agent != tk.Agent || again.Replaced != nil {
			t.Errorf("the session that holds %s took the worktree again from %s and was answered %s, replaced %+v; want the same id and nothing replaced",
				tk.Agent, dir, again.Agent, again.Replaced)
		}
	}
	if w := f.worktree(t, "w1"); w.Holder == nil || w.Holder.Gen != 1 || w.Holder.Since != since {
		t.Errorf("the holder after its own takes again: %+v, want the first holder since %s", w.Holder, since)
	}
	if out := c.call(t, "read", map[string]any{"agent": tk.Agent}); out.IsErr {
		t.Errorf("the id the session took first is refused after its own takes again: %s", out.Text)
	}
}

// TestAddMCPFindsTheHub: the hub's MCP server takes the hub's address from --url, else from
// HUB_URL, else from engine.json in the store folder; with none of them the hub is not running.
func TestAddMCPFindsTheHub(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	reached := map[string]int{}
	standIn := func(name string) string {
		return flowStandIn(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			reached[name]++
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			io.WriteString(w, `{"hub":"`+name+`"}`)
		})).URL
	}
	byURL, byEnv, byFile := standIn("url"), standIn("env"), standIn("file")
	varDir := t.TempDir()
	writeFile(t, filepath.Join(varDir, "engine.json"), []byte(`{"url":"`+byFile+`/","pid":1,"version":"test","started_at":"2026-01-01T00:00:00Z"}`))
	hubOf := func(c *mcpClient) string {
		t.Helper()
		out := c.call(t, "items", map[string]any{"project": "p"})
		var v struct {
			Hub string `json:"hub"`
		}
		if out.IsErr || json.Unmarshal(out.Data, &v) != nil {
			return "none: " + out.Text
		}
		return v.Hub
	}
	withURL := &mcpClient{}
	func() { // --url, HUB_URL and engine.json all name a hub: --url is the one
		c := startMCPAs(t, byURL, "cc", "HUB_URL="+byEnv)
		withURL = c
	}()
	if got := hubOf(withURL); got != "url" {
		t.Errorf("with --url, HUB_URL and engine.json the call reached %q, want the hub --url names", got)
	}
	if got := hubOf(addStartMCPByVar(t, varDir, "cc", "HUB_URL="+byEnv+"/")); got != "env" {
		t.Errorf("with HUB_URL and engine.json the call reached %q, want the hub HUB_URL names", got)
	}
	if got := hubOf(addStartMCPByVar(t, varDir, "cc")); got != "file" {
		t.Errorf("with engine.json alone the call reached %q, want the hub engine.json names", got)
	}
	// engine.json is read at each call: the server follows the hub to a new address, and says
	// that the hub is not running once the file is gone.
	follows := addStartMCPByVar(t, varDir, "cc")
	writeFile(t, filepath.Join(varDir, "engine.json"), []byte(`{"url":"`+byEnv+`"}`))
	if got := hubOf(follows); got != "env" {
		t.Errorf("after engine.json named another address the call reached %q", got)
	}
	if err := os.Remove(filepath.Join(varDir, "engine.json")); err != nil {
		t.Fatal(err)
	}
	if got := hubOf(follows); !strings.HasPrefix(got, "none: the hub is not running") {
		t.Errorf("with no engine.json the call answered %q, want that the hub is not running", got)
	}
	if got := hubOf(addStartMCPByVar(t, t.TempDir(), "cc")); !strings.HasPrefix(got, "none: the hub is not running") {
		t.Errorf("with a store folder that holds no engine.json the call answered %q", got)
	}
	mu.Lock()
	defer mu.Unlock()
	if reached["url"] != 1 || reached["env"] != 2 || reached["file"] != 1 {
		t.Errorf("the stand-in hubs were reached %v, want url once, env twice, file once", reached)
	}
}

// TestAddE2ERestartKeepsTheHolder: after the hub restarts on the same store, the holder's id still
// works, the session's take again still answers it, what was unread is still unread and is read
// once; while the hub is down a call says to start it.
func TestAddE2ERestartKeepsTheHolder(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	e := startEngine(t, engineOpts{root: root})
	f := newFixture(t, e, "kept")
	// The servers find the hub by its store folder, so they follow it to its new address.
	holder, other := addStartMCPByVar(t, e.varDir, "cc"), addStartMCPByVar(t, e.varDir, "cx")
	tk := holder.take(t, f.dir)
	writeFile(t, f.doc("a.md"), []byte("alpha\n"))
	writeFile(t, f.doc("b.md"), []byte("beta\n"))
	for _, rel := range []string{"openspec/a.md", "openspec/b.md"} {
		holder.ok(t, "review", map[string]any{"agent": tk.Agent, "item": rel, "need": true})
	}
	var q questionT
	holder.ok(t, "ask", map[string]any{"agent": tk.Agent, "question": "Go on?",
		"options": []map[string]any{{"label": "yes", "detail": "go on now"}, {"label": "no", "detail": "wait a day"}}}).decode(t, &q)
	// Master sends a comment, an approval and an answer; the holder reads none of them.
	f.approve(t, f.docItem("b.md"))
	if r := RgRobustComment(t, e, "kept", f.docItem("a.md"), "say more"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "POST", "/v1/questions/"+strconv.FormatInt(q.ID, 10)+"/answer", map[string]any{"options": []string{"A"}}); r.status != 200 {
		t.Fatalf("answer: HTTP %d %s", r.status, r.body)
	}
	before := f.worktree(t, "w1")
	if before.Unread != 3 || before.Holder == nil {
		t.Fatalf("the worktree before the restart: %+v, want 3 unread", before)
	}
	if out := other.call(t, "read", map[string]any{"agent": tk.Agent}); !out.IsErr {
		t.Fatalf("before the restart a session of another type read for the holder: %s", out.Text)
	}

	e.stop()
	// While the hub is down, a tool call says so and how to start it.
	out := holder.call(t, "read", map[string]any{"agent": tk.Agent})
	if !out.IsErr || !strings.Contains(out.Text, "the hub is not running") || !strings.Contains(out.Text, "cortex service start") {
		t.Errorf("a call while the hub is down: isError=%v %q, want it to say that the hub is not running and name the command", out.IsErr, out.Text)
	}
	e2 := startEngine(t, engineOpts{root: root})
	f.e = e2
	after := f.worktree(t, "w1")
	if after == nil || after.Holder == nil || *after.Holder != *before.Holder {
		t.Fatalf("the holder after the restart: %+v, want %+v", after, before.Holder)
	}
	if after.Unread != 3 || after.UnreadSince != before.UnreadSince || after.Commented != 1 || after.Approved != 1 {
		t.Fatalf("the worktree after the restart: %+v, want what was unread still unread", after)
	}
	// The session's take again answers the id it holds, and how much waits.
	if again := holder.take(t, f.dir); again.Agent != tk.Agent || again.Replaced != nil || again.Unread != 3 {
		t.Fatalf("the holder's take again after the restart answered %+v, want %s with 3 unread", again, tk.Agent)
	}
	if out := other.call(t, "read", map[string]any{"agent": tk.Agent}); !out.IsErr || !strings.Contains(out.Text, "held by an agent of type cc") {
		t.Errorf("after the restart a session of another type's read for the holder: isError=%v %q", out.IsErr, out.Text)
	}
	if w := f.worktree(t, "w1"); w.Unread != 3 {
		t.Fatalf("a refused read or a take again read something: %d unread", w.Unread)
	}
	rd := holder.read(t, tk.Agent)
	if len(rd.Comments) != 1 || rd.Comments[0].Item != f.docItem("a.md") || len(rd.Approved) != 1 || rd.Approved[0].Item != f.docItem("b.md") ||
		len(rd.Answers) != 1 || rd.Answers[0].ID != q.ID {
		t.Fatalf("the holder's read after the restart: %+v, want the comment, the approval and the answer", rd)
	}

	// What was read stays read across another restart.
	e2.stop()
	e3 := startEngine(t, engineOpts{root: root})
	f.e = e3
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Holder == nil || w.Holder.Gen != 1 {
		t.Fatalf("the worktree after the second restart: %+v, want nothing unread and the same holder", w)
	}
	if rd := holder.read(t, tk.Agent); len(rd.Comments)+len(rd.Approved)+len(rd.Answers) != 0 {
		t.Errorf("after the second restart the read brought again %+v", rd)
	}
}

// TestAddMCPRelayAddsWhatTheAgentDoesNotSay: the hub's MCP server (the real command, against a
// stand-in hub that keeps what it is sent) adds its type to every call and sends the header only
// it sends; to take it adds the terminal of its environment and the id this session took for the
// folder, each only where the agent said none; it takes the id from an answered take alone.
func TestAddMCPRelayAddsWhatTheAgentDoesNotSay(t *testing.T) {
	t.Parallel()
	type call struct {
		tool, header, ctype string
		body                struct {
			Client string                     `json:"client"`
			Args   map[string]json.RawMessage `json:"args"`
		}
	}
	var mu sync.Mutex
	var calls []call
	hub := flowStandIn(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c := call{tool: strings.TrimPrefix(r.URL.Path, "/v1/mcp/"), header: r.Header.Get("X-Hub-Client"), ctype: r.Header.Get("Content-Type")}
		raw, _ := io.ReadAll(r.Body)
		json.Unmarshal(raw, &c.body)
		mu.Lock()
		calls = append(calls, c)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		var dir string
		json.Unmarshal(c.body.Args["dir"], &dir)
		switch {
		case r.Method != "POST" || !strings.HasPrefix(r.URL.Path, "/v1/mcp/"):
			w.WriteHeader(404)
		case c.tool == "take" && dir == "/refused":
			w.WriteHeader(409)
			io.WriteString(w, `{"error":{"code":"conflict","message":"the stand-in refuses this folder"}}`)
		case c.tool == "take":
			// As the hub answers a take: the id, and the worktree's folder, by which the relay
			// remembers what this session holds.
			io.WriteString(w, `{"agent":"p/w`+strings.ReplaceAll(dir, "/", "-")+`~4","path":"`+dir+`","unread":0}`)
		default:
			io.WriteString(w, `{"ok":true}`)
		}
	}))
	c := startMCPAs(t, hub.URL, "ag", "ORCA_TERMINAL_HANDLE=term_env")
	last := func() call {
		t.Helper()
		mu.Lock()
		defer mu.Unlock()
		if len(calls) == 0 {
			t.Fatal("the stand-in hub was not called")
		}
		return calls[len(calls)-1]
	}
	arg := func(c call, name string) string {
		raw, ok := c.body.Args[name]
		if !ok {
			return "<none>"
		}
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return string(raw)
		}
		return s
	}
	take := func(args map[string]any, wantTerminal, wantAgent string) {
		t.Helper()
		c.call(t, "take", args)
		got := last()
		if got.tool != "take" || got.body.Client != "ag" || arg(got, "terminal") != wantTerminal || arg(got, "agent") != wantAgent || arg(got, "dir") != args["dir"] {
			t.Errorf("take %v was relayed as client %q, args %s; want terminal %s and agent %s", args, got.body.Client, got.body.Args, wantTerminal, wantAgent)
		}
	}
	take(map[string]any{"dir": "/a"}, "term_env", "<none>")
	take(map[string]any{"dir": "/a"}, "term_env", "p/w-a~4") // the id the first take answered
	take(map[string]any{"dir": "/b"}, "term_env", "<none>")  // another folder: no id of this session's
	take(map[string]any{"dir": "/a", "terminal": "term_said", "agent": "q/x~9"}, "term_said", "q/x~9")
	take(map[string]any{"dir": "/a", "terminal": "", "agent": ""}, "term_env", "p/w-a~4")
	// A take the hub refused gives the session no id.
	if out := c.call(t, "take", map[string]any{"dir": "/refused"}); !out.IsErr || out.Text != "the stand-in refuses this folder" {
		t.Errorf("a refused take reached the agent as isError=%v %q, want the hub's own words", out.IsErr, out.Text)
	}
	take(map[string]any{"dir": "/refused"}, "term_env", "<none>")

	// Every other call goes as the agent gave it, with the server's type beside it: a type the agent
	// names stays among its arguments, and no terminal is added.
	out := c.ok(t, "read", map[string]any{"agent": "p/w-a~4", "client": "cc"})
	got := last()
	if got.tool != "read" || got.body.Client != "ag" || arg(got, "client") != "cc" || arg(got, "agent") != "p/w-a~4" || len(got.body.Args) != 2 {
		t.Errorf("read was relayed as client %q, args %s", got.body.Client, got.body.Args)
	}
	if out.Text != `{"ok":true}` || string(out.Data) != `{"ok":true}` {
		t.Errorf("the hub's answer reached the agent as %q and %s", out.Text, out.Data)
	}
	if _, err := c.request("tools/call", map[string]any{"name": "items"}, 10*time.Second); err != nil {
		t.Fatalf("a call with no arguments: %v", err)
	}
	if got := last(); got.tool != "items" || got.body.Client != "ag" || got.body.Args == nil || len(got.body.Args) != 0 {
		t.Errorf("a call with no arguments was relayed as client %q, args %v, want an empty object", got.body.Client, got.body.Args)
	}
	mu.Lock()
	defer mu.Unlock()
	for _, c := range calls {
		if c.header == "" || !strings.HasPrefix(c.ctype, "application/json") {
			t.Errorf("%s was sent with X-Hub-Client %q as %q", c.tool, c.header, c.ctype)
		}
	}
	// A tool that is none is refused by the server itself: the hub is not asked.
	n := len(calls)
	mu.Unlock()
	if out := c.call(t, "join", map[string]any{"project": "p"}); !out.IsErr || !strings.Contains(out.Text, "no tool join") {
		t.Errorf("a tool that is none: isError=%v %q", out.IsErr, out.Text)
	}
	mu.Lock()
	if len(calls) != n {
		t.Errorf("a tool that is none was relayed to the hub: %+v", calls[n:])
	}
}
