package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/sys/systest"
)

// The wake, end to end: the hub runs Orca's command line for the holder's terminal when master
// sends something. A script stands in for Orca: no test runs the real one.

// wakeScript writes a stand-in for Orca's command line that adds each call's arguments, one a
// line and a line of dashes after them, to the file it answers second.
func wakeScript(t *testing.T) (script, calls string) {
	t.Helper()
	dir := t.TempDir()
	calls = filepath.Join(dir, "calls")
	body := "#!/bin/sh\n{ for a in \"$@\"; do printf '%s\\n' \"$a\"; done; echo ----; } >> " + systest.InScript(calls) + "\n"
	return systest.Script(t, filepath.Join(dir, "orca"), body), calls
}

// wakeCalls reads the calls the stand-in got so far, each as its arguments.
func wakeCalls(t *testing.T, calls string) [][]string {
	t.Helper()
	b, err := os.ReadFile(calls)
	if err != nil {
		return nil
	}
	var out [][]string
	for _, call := range strings.Split(string(b), "----\n") {
		if call = strings.TrimRight(call, "\n"); call != "" {
			out = append(out, strings.Split(call, "\n"))
		}
	}
	return out
}

func TestE2EWake(t *testing.T) {
	t.Parallel()
	script, calls := wakeScript(t)
	e := startEngine(t, engineOpts{orca: script, extra: []string{"--pickup-after", "1s"}})
	var health struct {
		Orca string `json:"orca"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &health)
	if health.Orca != "ready" {
		t.Fatalf("health says orca %q with a command line, want ready", health.Orca)
	}
	f := newFixture(t, e, "demo")
	// The holder runs in an Orca terminal: its MCP server names it with the take.
	f.mcp = startMCPAs(t, e.url, "cc", "ORCA_TERMINAL_HANDLE=term_e2e_wake")
	f.checker = startMCPAs(t, e.url, "cx")
	f.agent = f.mcp.take(t, f.dir).Agent
	writeFile(t, f.doc("a.md"), []byte("# a\n"))
	writeFile(t, f.doc("b.md"), []byte("# b\n"))
	f.mark(t, "openspec/a.md")
	f.mark(t, "openspec/b.md")
	if got := wakeCalls(t, calls); len(got) != 0 {
		t.Fatalf("the holder was woken before master sent anything: %q", got)
	}
	// One Send with two comments and an approval: one wake.
	f.approve(t, f.docItem("b.md"))
	a := e.item(t, "demo", f.docItem("a.md"))
	r := e.do(t, "POST", "/v1/projects/demo/send", map[string]any{"rounds": []map[string]any{
		{"item": a.Item, "hash": a.Hash, "comments": []map[string]any{{"text": "one"}, {"text": "two"}}}}})
	if r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	if !waitUntil(10*time.Second, func() bool { return len(wakeCalls(t, calls)) >= 1 }) {
		t.Fatalf("the holder's terminal was not told within 10s")
	}
	time.Sleep(300 * time.Millisecond)
	got := wakeCalls(t, calls)
	want := []string{"orchestration", "send", "--to", "term_e2e_wake", "--from", "term_e2e_wake", "--type", "status",
		"--subject", "hub: master sent something for demo/w1",
		"--body", "Call the hub's tool read with agent " + f.agent + "."}
	if len(got) != 1 || strings.Join(got[0], "|") != strings.Join(want, "|") {
		t.Fatalf("Orca's command line was called\n%q\nwant once\n%q", got, want)
	}
	// Not read within --pickup-after: the holder is woken once more, in the same words.
	if !waitUntil(10*time.Second, func() bool { return len(wakeCalls(t, calls)) >= 2 }) {
		t.Fatalf("the holder was not woken once more when what was sent stood unread")
	}
	if got := wakeCalls(t, calls); len(got) != 2 || strings.Join(got[1], "|") != strings.Join(want, "|") {
		t.Fatalf("the second wake: %q", got)
	}
	// What the wake names is there to read, and once it is read no wake follows.
	if rd := f.read(t); len(rd.Comments) != 1 || len(rd.Comments[0].Comments) != 2 || len(rd.Approved) != 1 {
		t.Fatalf("read after the wake: %+v", rd)
	}
	time.Sleep(1500 * time.Millisecond)
	if got := wakeCalls(t, calls); len(got) != 2 {
		t.Fatalf("%d wakes for one Send, want 2: %q", len(got), got)
	}
}

// With no command line the hub wakes no one and says so; what master sent waits all the same.
func TestE2ENoWake(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	var health struct {
		Orca string `json:"orca"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &health)
	if health.Orca != "off" {
		t.Fatalf("health says orca %q with no command line, want off", health.Orca)
	}
	// A command line that is not there is none, and the hub says it once at its start.
	gone := startEngine(t, engineOpts{orca: filepath.Join(t.TempDir(), "no-orca")})
	gone.do(t, "GET", "/v1/health", nil).decode(t, &health)
	if health.Orca != "off" {
		t.Fatalf("health says orca %q with a command line that is not there, want off", health.Orca)
	}
	if !strings.Contains(gone.log.String(), "no holder is woken") {
		t.Errorf("the hub's log does not say that it wakes no one:\n%s", gone.log)
	}
	f := newFixture(t, e, "demo")
	f.mcp = startMCPAs(t, e.url, "cc", "ORCA_TERMINAL_HANDLE=term_e2e_none")
	f.agent = f.mcp.take(t, f.dir).Agent
	writeFile(t, f.doc("a.md"), []byte("# a\n"))
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/a.md", "need": true})
	a := e.item(t, "demo", f.docItem("a.md"))
	if r := e.do(t, "POST", "/v1/projects/demo/comments", map[string]any{"item": a.Item, "hash": a.Hash, "text": "kept"}); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Comments) != 1 {
		t.Fatalf("read with no wake: %+v", rd)
	}
}
