package main

// Regression tests of the integration checks' findings. Every top-level name starts with Rgi
// (or TestRgi) so that it cannot clash.

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	"hub/internal/mcp"
)

// TestRgiNotRunningNamesTheUnit: with no hub, a tool call tells the session to start the unit, so
// that a session that follows it does not start a second hub on the unit's store. Every tool
// says so; tools/list is answered all the same, and a tool that is none is still said to be none.
func TestRgiNotRunningNamesTheUnit(t *testing.T) {
	t.Parallel()
	stdinR, stdinW := io.Pipe()
	stdoutR, stdoutW := io.Pipe()
	srv := &mcp.Server{URL: func() string { return "" }, Version: "test", Client: "cc"}
	served := make(chan error, 1)
	go func() { served <- srv.Serve(context.Background(), stdinR, stdoutW); stdoutW.Close() }()
	t.Cleanup(func() {
		stdinW.Close()
		select {
		case <-served:
		case <-time.After(5 * time.Second):
			t.Errorf("the MCP server did not end within 5s of its stdin closing")
		}
	})
	lines := make(chan string, 16)
	go func() {
		sc := bufio.NewScanner(stdoutR)
		sc.Buffer(make([]byte, 1<<20), 16<<20)
		for sc.Scan() {
			lines <- sc.Text()
		}
	}()
	id := 0
	ask := func(method string, params any) string {
		t.Helper()
		id++
		b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params})
		if _, err := stdinW.Write(append(b, '\n')); err != nil {
			t.Fatal(err)
		}
		select {
		case got := <-lines:
			return got
		case <-time.After(5 * time.Second):
			t.Fatalf("no answer to %s within 5s", method)
			return ""
		}
	}
	call := func(tool string, args map[string]any) (bool, string) {
		t.Helper()
		got := ask("tools/call", map[string]any{"name": tool, "arguments": args})
		var m struct {
			Result struct {
				Content []struct{ Text string } `json:"content"`
				IsError bool                    `json:"isError"`
			} `json:"result"`
		}
		if err := json.Unmarshal([]byte(got), &m); err != nil || len(m.Result.Content) == 0 {
			t.Fatalf("%s answered no tool result: %s", tool, got)
		}
		return m.Result.IsError, m.Result.Content[0].Text
	}
	for tool, args := range map[string]map[string]any{
		"take": {"dir": "/work/p"}, "read": {"agent": "p/w~1"}, "items": {"project": "p"}, "review": {"agent": "p/w~1", "item": "a.md", "need": true},
		"check": {"project": "p", "worktree": "w", "items": []any{}}, "ask": {"agent": "p/w~1", "question": "q?"}, "done": {"agent": "p/w~1", "text": "t"},
	} {
		isErr, text := call(tool, args)
		if !isErr || !strings.HasPrefix(text, "the hub is not running: cortex service start") || !strings.Contains(text, "where no service is installed") ||
			!strings.Contains(text, "then call again") {
			t.Errorf("%s with no hub answered %q (error %v), want an error naming the command first", tool, text, isErr)
		}
	}
	if isErr, text := call("join", map[string]any{"project": "p"}); !isErr || !strings.Contains(text, "no tool join") {
		t.Errorf("a tool that is none, with no hub: %q (error %v)", text, isErr)
	}
	// What the server answers by itself needs no hub.
	if got := ask("tools/list", nil); !strings.Contains(got, `"name":"take"`) || !strings.Contains(got, `"name":"done"`) {
		t.Errorf("tools/list with no hub answered %s", got)
	}
	if got := ask("ping", nil); !strings.Contains(got, `"result":{}`) {
		t.Errorf("ping with no hub answered %s", got)
	}
}
