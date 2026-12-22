package main

// Regression tests of the second round of fixes that need the real program: the Origin rule
// (plain http on a loopback host only) and the header that the agents' own calls require. Every
// top-level name starts with Rg2 (or TestRg2) so that it cannot clash.

import (
	"bufio"
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Rg2Get sends a GET with the given headers and answers its status and the start of its body.
func Rg2Get(t *testing.T, e *engineProc, path string, headers map[string]string) (int, string) {
	t.Helper()
	return Rg2Send(t, e, http.MethodGet, path, headers, "")
}

// Rg2Send sends a request with the given headers and a JSON body ("" for none), and answers its
// status and the first line of its body.
func Rg2Send(t *testing.T, e *engineProc, method, path string, headers map[string]string, body string) (int, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var req *http.Request
	var err error
	if body != "" {
		req, err = http.NewRequestWithContext(ctx, method, e.url+path, strings.NewReader(body))
	} else {
		req, err = http.NewRequestWithContext(ctx, method, e.url+path, nil)
	}
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	// A stream never ends: read its first line only.
	line, _ := bufio.NewReader(resp.Body).ReadString('\n')
	return resp.StatusCode, line
}

// TestRg2ToolCallsNeedTheClientHeader (was TestRg2PresenceAndWaitNeedTheClientHeader): a tool call
// (POST /v1/mcp/{tool}) without X-Hub-Client, as a web page sends it, is refused 403 at once, also
// from the hub's own origin, and changes nothing; with the header it is answered, and the hub's
// own mcp command sends it. The requests the agents' side had before (presence, the wait, the
// agents of a project, making a project, the goals) are gone, with the header or without.
func TestRg2ToolCallsNeedTheClientHeader(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rg2h")
	u, _ := url.Parse(e.url)
	_, port, _ := net.SplitHostPort(u.Host)
	own := "http://127.0.0.1:" + port
	writeFile(t, f.doc("a.md"), []byte("# A\n"))
	f.waits(t, f.docItem("a.md"))
	before := e.do(t, "GET", "/v1/projects/rg2h/worktrees/w1", nil)

	// Without the header every tool is refused, whatever it is asked: also a tool that is none.
	take := `{"client":"cc","args":{"dir":"` + filepath.ToSlash(f.dir) + `"}}`
	for tool, body := range map[string]string{
		"take":   take,
		"read":   `{"client":"cc","args":{"agent":"rg2h/w1~1"}}`,
		"items":  `{"client":"cc","args":{"project":"rg2h"}}`,
		"review": `{"client":"cc","args":{"agent":"rg2h/w1~1","item":"openspec/a.md","need":true}}`,
		"check":  `{"client":"cx","args":{"project":"rg2h","worktree":"w1","items":[{"item":"openspec/a.md","hash":"` + f.hash(t, "openspec/a.md") + `"}]}}`,
		"ask":    `{"client":"cc","args":{"agent":"rg2h/w1~1","question":"q?","options":[{"label":"a","detail":"x"},{"label":"b","detail":"y"}]}}`,
		"done":   `{"client":"cc","args":{"agent":"rg2h/w1~1","text":"done"}}`,
		"listen": `{"client":"cc","args":{}}`,
	} {
		for _, origin := range []string{"", own} {
			h := map[string]string{}
			if origin != "" {
				h["Origin"] = origin
			}
			start := time.Now()
			if s, line := Rg2Send(t, e, "POST", "/v1/mcp/"+tool, h, body); s != http.StatusForbidden {
				t.Errorf("POST /v1/mcp/%s without X-Hub-Client (Origin %q): HTTP %d %s, want 403", tool, origin, s, line)
			}
			if took := time.Since(start); took > 2*time.Second {
				t.Errorf("POST /v1/mcp/%s without the header was held %v before its refusal", tool, took)
			}
		}
	}
	// An empty header is none.
	if s, _ := Rg2Send(t, e, "POST", "/v1/mcp/take", map[string]string{"X-Hub-Client": ""}, take); s != http.StatusForbidden {
		t.Errorf("POST /v1/mcp/take with an empty X-Hub-Client: HTTP %d, want 403", s)
	}
	// Nothing changed: nobody holds the worktree, nothing was checked, marked, asked or said.
	if w := f.worktree(t, "w1"); w == nil || w.Holder != nil {
		t.Errorf("the worktree after refused takes: %+v, want no holder", w)
	}
	if after := e.do(t, "GET", "/v1/projects/rg2h/worktrees/w1", nil); string(after.body) != string(before.body) {
		t.Errorf("refused tool calls changed the worktree:\n%s\n%s", before.body, after.body)
	}
	if in := e.inbox(t); len(in) != 1 || in[0].Item == nil {
		t.Errorf("refused tool calls changed the inbox: %+v", in)
	}

	// With the header they are answered: by the tool's answer, or by its own refusal.
	hdr := map[string]string{"X-Hub-Client": "rg2"}
	if s, line := Rg2Send(t, e, "POST", "/v1/mcp/items", hdr, `{"client":"cc","args":{"project":"rg2h"}}`); s != 200 || !strings.Contains(line, `"w1:openspec/a.md"`) {
		t.Errorf("POST /v1/mcp/items with the header: HTTP %d %q, want 200 with the item", s, line)
	}
	if s, line := Rg2Send(t, e, "POST", "/v1/mcp/take", hdr, take); s != 200 || !strings.Contains(line, `"agent":"rg2h/w1~1"`) {
		t.Errorf("POST /v1/mcp/take with the header: HTTP %d %q, want 200 with the agent's id", s, line)
	}
	if s, line := Rg2Send(t, e, "POST", "/v1/mcp/listen", hdr, `{"client":"cc","args":{}}`); s != 404 {
		t.Errorf("POST /v1/mcp/listen with the header: HTTP %d %q, want 404: no such tool", s, line)
	}
	// From the hub's own origin with the header too (the header is what a page cannot send
	// without asking first, which the hub never allows).
	if s, _ := Rg2Send(t, e, "OPTIONS", "/v1/mcp/take", map[string]string{"Origin": own, "Access-Control-Request-Method": "POST",
		"Access-Control-Request-Headers": "x-hub-client"}, ""); s >= 200 && s < 300 {
		t.Errorf("a page's question whether it may send X-Hub-Client was answered HTTP %d: the hub never allows it", s)
	}

	// The hub's own mcp command sends it: a real take through it replaces the holder made above.
	c := startMCP(t, e.url)
	if tk := c.take(t, f.dir); tk.Agent != "rg2h/w1~2" || tk.Replaced == nil || tk.Replaced.Client != "cc" {
		t.Errorf("take through the real mcp command: %+v, want the second holder", tk)
	}

	// What the agents' side had before is gone, with the header or without.
	for _, c := range []struct{ method, path, body string }{
		{"GET", "/v1/presence?server=rg2-page&agents=rg2h/w1~1", ""},
		{"GET", "/v1/agents/wait?agent=rg2h/w1~1&wait=0", ""},
		{"GET", "/v1/projects/rg2h/agents", ""},
		{"POST", "/v1/projects", `{"id":"rg2made"}`},
		{"GET", "/v1/projects/rg2h/goals", ""},
		{"POST", "/v1/projects/rg2h/goals", `{"goal":"depth","title":"Depth"}`},
		{"PATCH", "/v1/projects/rg2h/goals/depth", `{"priority":5}`},
		{"DELETE", "/v1/projects/rg2h/goals/depth", ""},
		{"POST", "/v1/mcp/join", `{"client":"cc","args":{"project":"rg2h"}}`},
		{"POST", "/v1/mcp/goal", `{"client":"cc","args":{"agent":"rg2h/w1~2","goal":"depth"}}`},
		{"GET", "/v1/mcp/take", ""},
	} {
		for _, h := range []map[string]string{{}, hdr} {
			start := time.Now()
			s, line := Rg2Send(t, e, c.method, c.path, h, c.body)
			want := s == 404 || s == 405
			if strings.HasPrefix(c.path, "/v1/mcp/") && len(h) == 0 {
				want = s == 403
			}
			if !want {
				t.Errorf("%s %s (headers %v): HTTP %d %q, want it gone (404 or 405; 403 for a tool call without the header)", c.method, c.path, h, s, line)
			}
			if took := time.Since(start); took > 2*time.Second {
				t.Errorf("%s %s was held %v", c.method, c.path, took)
			}
		}
	}
	if p := e.project(t, "rg2made"); p != nil {
		t.Errorf("POST /v1/projects made a project: %+v", p)
	}
	if _, err := os.Stat(e.workspace + "/01-projects/rg2made"); !os.IsNotExist(err) {
		t.Errorf("POST /v1/projects made a folder: %v", err)
	}

	// The hub's own wait command went with the wait.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "wait", "--agent", "rg2h/w1~2", "--url", e.url, "--var", t.TempDir())
	cmd.Env = childEnv()
	out := &lockedBuffer{}
	cmd.Stdout, cmd.Stderr = out, out
	err := cmd.Run()
	var ee *exec.ExitError
	if ctx.Err() != nil || !errors.As(err, &ee) || ee.ExitCode() != 2 || !strings.Contains(out.String(), `no command "wait"`) {
		t.Errorf("hub wait: %v, printed %q, want exit 2: it is no command", err, out)
	}
}

func TestRg2OriginMustBeHTTPOnALoopbackHost(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rg2o")
	u, _ := url.Parse(e.url)
	_, port, _ := net.SplitHostPort(u.Host)
	take := `{"client":"cc","args":{"dir":"` + filepath.ToSlash(f.dir) + `"}}`

	for _, o := range []string{
		"vscode-webview://1abcdef", "vscode-file://vscode-app", "https://127.0.0.1:" + port, "https://localhost:" + port,
		"ws://127.0.0.1:" + port, "http://evil.example:" + port, "null",
	} {
		if s, _ := Rg2Get(t, e, "/v1/projects", map[string]string{"Origin": o}); s != http.StatusForbidden {
			t.Errorf("GET /v1/projects from Origin %q: HTTP %d, want 403", o, s)
		}
		// The header of the hub's own commands does not open the door for a page of another origin.
		if s, _ := Rg2Get(t, e, "/v1/projects/rg2o/items", map[string]string{"Origin": o, "X-Hub-Client": "x"}); s != http.StatusForbidden {
			t.Errorf("GET items from Origin %q with the header: HTTP %d, want 403", o, s)
		}
		// Nor the agents' own calls.
		for tool, body := range map[string]string{"take": take, "items": `{"client":"cc","args":{"project":"rg2o"}}`} {
			if s, line := Rg2Send(t, e, "POST", "/v1/mcp/"+tool, map[string]string{"Origin": o, "X-Hub-Client": "x"}, body); s != http.StatusForbidden {
				t.Errorf("POST /v1/mcp/%s from Origin %q with the header: HTTP %d %q, want 403", tool, o, s, line)
			}
		}
	}
	if w := f.worktree(t, "w1"); w == nil || w.Holder != nil {
		t.Errorf("a take from a page of another origin was taken: %+v", w)
	}
	for _, o := range []string{"http://127.0.0.1:" + port, "http://localhost:" + port, "http://[::1]:" + port} {
		if s, _ := Rg2Get(t, e, "/v1/projects", map[string]string{"Origin": o}); s != 200 {
			t.Errorf("GET /v1/projects from Origin %q: HTTP %d, want 200", o, s)
		}
	}
	// From the hub's own origin, with the header, a tool call is answered.
	if s, line := Rg2Send(t, e, "POST", "/v1/mcp/take", map[string]string{"Origin": "http://127.0.0.1:" + port, "X-Hub-Client": "x"}, take); s != 200 {
		t.Errorf("POST /v1/mcp/take from the hub's own origin with the header: HTTP %d %q, want 200", s, line)
	}
}
