package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/sys/systest"
)

// The coordinator of a project, end to end: the session names its terminal with `hub coordinator`,
// and one line told for the project is sent to that terminal by Orca's command line. A script
// stands in for Orca: no test runs the real one.

type coordinatorT struct {
	Project  string `json:"project"`
	Terminal string `json:"terminal"`
	Since    string `json:"since"`
}

// hubCommand runs the hub's own command against a hub, with more of the environment.
func hubCommand(t *testing.T, env []string, args ...string) (int, string, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], args...)
	cmd.Env = append(childEnv(), env...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err := cmd.Run()
	code := 0
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		code = ee.ExitCode()
	} else if err != nil {
		t.Fatalf("hub %v: %v", args, err)
	}
	return code, stdout.String(), stderr.String()
}

func TestE2ECoordinatorLine(t *testing.T) {
	t.Parallel()
	script, calls := wakeScript(t)
	e := startEngine(t, engineOpts{orca: script, projects: []string{"library"}})

	// No coordinator is named: a line is refused, and nothing is sent.
	var c coordinatorT
	e.do(t, "GET", "/v1/projects/library/coordinator", nil).decode(t, &c)
	if c.Project != "library" || c.Terminal != "" {
		t.Fatalf("the coordinator of a new project: %+v", c)
	}
	if r := e.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": "job 1 asked"}); r.status != 409 || r.errCode() != "conflict" {
		t.Fatalf("a line with no coordinator named: HTTP %d %s", r.status, r.body)
	}

	// The coordinator's session names its terminal: the one of its environment.
	code, out, errOut := hubCommand(t, []string{"ORCA_TERMINAL_HANDLE=term_coord_e2e"}, "coordinator", "--project", "library", "--url", e.url)
	if code != 0 {
		t.Fatalf("hub coordinator: exit %d, %s", code, errOut)
	}
	if json.Unmarshal([]byte(out), &c) != nil || c.Terminal != "term_coord_e2e" || c.Since == "" {
		t.Fatalf("hub coordinator printed %q", out)
	}
	// It finds the hub by the store's engine.json too, and --show changes nothing.
	if code, out, errOut := hubCommand(t, nil, "coordinator", "--project", "library", "--show", "--var", e.varDir); code != 0 || !strings.Contains(out, `"term_coord_e2e"`) {
		t.Fatalf("hub coordinator --show: exit %d, %q, %s", code, out, errOut)
	}

	r := e.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": "job 1 asked · Search for papers: splats"})
	if r.status != 200 {
		t.Fatalf("a line for the coordinator: HTTP %d %s", r.status, r.body)
	}
	var sent struct {
		Sent     bool   `json:"sent"`
		Terminal string `json:"terminal"`
	}
	r.decode(t, &sent)
	if !sent.Sent || sent.Terminal != "term_coord_e2e" {
		t.Fatalf("the answer to a line: %s", r.body)
	}
	// The answer comes after Orca took the line: it is there now.
	want := []string{"orchestration", "send", "--to", "term_coord_e2e", "--from", "term_coord_e2e", "--type", "status",
		"--subject", "hub: a line for the coordinator of library", "--body", "job 1 asked · Search for papers: splats"}
	if got := wakeCalls(t, calls); len(got) != 1 || strings.Join(got[0], "|") != strings.Join(want, "|") {
		t.Fatalf("Orca's command line was called\n%q\nwant once\n%q", got, want)
	}

	// The refusals: a line of two lines, no line, a project that is not there, a body that names no terminal.
	for _, line := range []string{"", "two\nlines"} {
		if r := e.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": line}); r.status != 400 {
			t.Errorf("line %q: HTTP %d %s, want 400", line, r.status, r.body)
		}
	}
	if r := e.do(t, "POST", "/v1/projects/nope/coordinator/line", map[string]any{"line": "x"}); r.status != 404 {
		t.Errorf("a line for no project: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "PUT", "/v1/projects/library/coordinator", map[string]any{}); r.status != 400 {
		t.Errorf("a PUT that names no terminal: HTTP %d %s", r.status, r.body)
	}
	if code, _, errOut := hubCommand(t, nil, "coordinator", "--project", "library", "--url", e.url); code != 2 || !strings.Contains(errOut, "ORCA_TERMINAL_HANDLE is empty") {
		t.Errorf("hub coordinator in no Orca terminal: exit %d, %q", code, errOut)
	}
	if code, _, errOut := hubCommand(t, nil, "coordinator", "--url", e.url, "--terminal", "t"); code != 2 || !strings.Contains(errOut, "--project") {
		t.Errorf("hub coordinator with no project: exit %d, %q", code, errOut)
	}
	if code, _, errOut := hubCommand(t, nil, "coordinator", "--project", "nope", "--terminal", "t", "--url", e.url); code != 1 || !strings.Contains(errOut, `no project "nope"`) {
		t.Errorf("hub coordinator for no project: exit %d, %q", code, errOut)
	}
	if got := wakeCalls(t, calls); len(got) != 1 {
		t.Fatalf("a refused line reached Orca: %q", got)
	}

	// --none names none: the next line is refused again.
	if code, out, _ := hubCommand(t, nil, "coordinator", "--project", "library", "--none", "--url", e.url); code != 0 || !strings.Contains(out, `"terminal":""`) {
		t.Fatalf("hub coordinator --none: exit %d, %q", code, out)
	}
	if r := e.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": "job 2 asked"}); r.status != 409 {
		t.Fatalf("a line after --none: HTTP %d %s", r.status, r.body)
	}
}

// A command line that fails, and a hub with none: the line is refused in words, and the name stays.
func TestE2ECoordinatorLineNotTaken(t *testing.T) {
	t.Parallel()
	failing := systest.Script(t, filepath.Join(t.TempDir(), "orca"), "#!/bin/sh\necho 'no terminal of that handle' >&2\nexit 3\n")
	e := startEngine(t, engineOpts{orca: failing, projects: []string{"library"}})
	if r := e.do(t, "PUT", "/v1/projects/library/coordinator", map[string]any{"terminal": "term_closed"}); r.status != 200 {
		t.Fatalf("naming the terminal: HTTP %d %s", r.status, r.body)
	}
	r := e.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": "job 1 asked"})
	if r.status != 502 || !strings.Contains(string(r.body), "no terminal of that handle") || !strings.Contains(string(r.body), "term_closed") {
		t.Fatalf("a line Orca refused: HTTP %d %s", r.status, r.body)
	}
	var c coordinatorT
	e.do(t, "GET", "/v1/projects/library/coordinator", nil).decode(t, &c)
	if c.Terminal != "term_closed" {
		t.Fatalf("the name after a line that failed: %+v", c)
	}

	off := startEngine(t, engineOpts{projects: []string{"library"}})
	if r := off.do(t, "PUT", "/v1/projects/library/coordinator", map[string]any{"terminal": "term_1"}); r.status != 200 {
		t.Fatalf("naming the terminal on a hub that wakes no one: HTTP %d %s", r.status, r.body)
	}
	if r := off.do(t, "POST", "/v1/projects/library/coordinator/line", map[string]any{"line": "job 1 asked"}); r.status != 502 || !strings.Contains(string(r.body), "--orca") {
		t.Fatalf("a line on a hub that wakes no one: HTTP %d %s", r.status, r.body)
	}
}
