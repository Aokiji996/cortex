package engine_test

// The service against the hub itself, not the stand-in: the build of the hub that HUB_BIN names
// is started on a free port of this machine with a store, a workspace and an empty settings
// folder of the test's own, with no papers service named and a script standing in for Orca, so
// that nothing of this machine's hub, papers service or Orca is reached. With HUB_BIN unset or
// "none" these tests are left out: the live build .dev/bin/hub is never started.

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"cortexpapers/internal/engine"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
	"cortexpapers/internal/jobs"
)

// notOurs are ports this machine's own services hold: a test never speaks to them.
func notOurs(port int) bool {
	return port == 46400 || port == 46500 || port == 46600 || port == 46601 || port >= 8931 && port <= 8945
}

// realBuild answers the hub build HUB_BIN names. A test is skipped when HUB_BIN is unset or
// "none": the live build .dev/bin/hub is never the one under test.
func realBuild(t *testing.T) string {
	t.Helper()
	bin := os.Getenv("HUB_BIN")
	switch bin {
	case "":
		t.Skip("HUB_BIN is unset: the real hub is left out (HUB_BIN=<build> runs it)")
	case "none":
		t.Skip("HUB_BIN=none: the real hub is left out")
	}
	if _, err := os.Stat(bin); err != nil {
		t.Fatalf("HUB_BIN names no hub build: %v", err)
	}
	return bin
}

// realHub is one hub under test. Its address stays the same across a restart.
type realHub struct {
	t     *testing.T
	bin   string
	dir   string
	addr  string
	url   string
	http  *http.Client
	log   *bytes.Buffer
	orca  string // the script that stands in for Orca
	calls string // where it writes each call's arguments

	cmd  *exec.Cmd
	done chan struct{}
}

func startReal(t *testing.T, projects ...string) *realHub {
	t.Helper()
	bin := realBuild(t)
	e := &realHub{t: t, bin: bin, dir: t.TempDir(), addr: "127.0.0.1:0", log: &bytes.Buffer{},
		http: &http.Client{Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	for _, d := range []string{"var", "ws", "none", "home"} {
		if err := os.MkdirAll(filepath.Join(e.dir, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	e.orca, e.calls = filepath.Join(e.dir, "orca"), filepath.Join(e.dir, "calls")
	e.orcaTakes(true)
	for _, id := range projects {
		e.project(id)
	}
	t.Cleanup(func() {
		e.stop()
		if t.Failed() {
			t.Logf("the hub's log:\n%s", e.log.String())
		}
	})
	e.start()
	return e
}

// orcaTakes writes the stand-in for Orca: it records each call's arguments and takes it, or
// fails as Orca does for a terminal it does not know.
func (e *realHub) orcaTakes(takes bool) {
	e.t.Helper()
	body := "#!/bin/sh\n{ for a in \"$@\"; do printf '%s\\n' \"$a\"; done; echo ----; } >> " + e.calls + "\n"
	if !takes {
		body = "#!/bin/sh\necho 'no such terminal' >&2\nexit 1\n"
	}
	tmp := e.orca + ".new"
	if err := os.WriteFile(tmp, []byte(body), 0o755); err != nil {
		e.t.Fatal(err)
	}
	if err := os.Rename(tmp, e.orca); err != nil {
		e.t.Fatal(err)
	}
}

// bodies answers the --body of each call Orca's stand-in got, with the terminal it went to:
// "<terminal> <line>".
func (e *realHub) bodies() []string {
	e.t.Helper()
	b, err := os.ReadFile(e.calls)
	if err != nil {
		return nil
	}
	var out []string
	for _, call := range strings.Split(string(b), "----\n") {
		args := strings.Split(strings.TrimRight(call, "\n"), "\n")
		var to, body string
		for i := 0; i+1 < len(args); i++ {
			switch args[i] {
			case "--to":
				to = args[i+1]
			case "--body":
				body = args[i+1]
			}
		}
		if body != "" {
			out = append(out, to+" "+body)
		}
	}
	return out
}

// project makes a project's folder in the workspace: a git repository with openspec/, as the hub
// finds its projects.
func (e *realHub) project(id string) {
	e.t.Helper()
	repo := filepath.Join(e.dir, "ws", "01-projects", id)
	if err := os.MkdirAll(filepath.Join(repo, "openspec"), 0o755); err != nil {
		e.t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "openspec", "project.md"), []byte("# "+id+"\n"), 0o644); err != nil {
		e.t.Fatal(err)
	}
	for _, args := range [][]string{{"init", "-q", "-b", "main"}, {"add", "-A"},
		{"-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--no-verify", "-m", "start"}} {
		cmd := exec.Command("git", append([]string{"-C", repo}, args...)...)
		cmd.Env = append(withoutEnv(os.Environ(), "HOME"), "HOME="+filepath.Join(e.dir, "home"), "GIT_CONFIG_NOSYSTEM=1")
		if out, err := cmd.CombinedOutput(); err != nil {
			e.t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
}

// start runs the hub on e.addr; the first start picks a free port and keeps it.
func (e *realHub) start() {
	t := e.t
	t.Helper()
	note := filepath.Join(e.dir, "var", "engine.json")
	os.Remove(note) // a stopped hub's: never read as this one's
	cmd := exec.Command(e.bin, "serve", "--addr", e.addr, "--var", filepath.Join(e.dir, "var"),
		"--workspace", filepath.Join(e.dir, "ws"), "--settings", filepath.Join(e.dir, "none"), "--papers", "",
		"--orca", e.orca, "--latexmk", "", "--notify-after", "1h", "--notify-platform", "http://127.0.0.1:9", "--missing-grace", "1ns")
	cmd.Env = append(withoutEnv(withoutEnv(withoutEnv(os.Environ(), "HUB_URL"), "ORCA_TERMINAL_HANDLE"), "HOME"), "HOME="+filepath.Join(e.dir, "home"))
	cmd.Stdout, cmd.Stderr = e.log, e.log
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	e.cmd, e.done = cmd, done
	for start := time.Now(); time.Since(start) < 15*time.Second; time.Sleep(25 * time.Millisecond) {
		select {
		case <-done:
			t.Fatalf("the hub stopped at its start:\n%s", e.log.String())
		default:
		}
		var info struct{ URL string }
		if b, err := os.ReadFile(note); err != nil || json.Unmarshal(b, &info) != nil || info.URL == "" {
			continue
		}
		u, err := url.Parse(info.URL)
		if err != nil {
			t.Fatalf("engine.json names %q", info.URL)
		}
		if port, _ := strconv.Atoi(u.Port()); notOurs(port) || u.Hostname() != "127.0.0.1" {
			t.Fatalf("refusing to test against %s", info.URL)
		}
		e.url, e.addr = strings.TrimRight(info.URL, "/"), u.Host
		if !engine.Local(e.url) {
			t.Fatalf("the hub under test is not on this machine: %s", e.url)
		}
		for time.Since(start) < 15*time.Second {
			if resp, err := e.http.Get(e.url + "/v1/health"); err == nil {
				resp.Body.Close()
				if resp.StatusCode == 200 {
					return
				}
			}
			time.Sleep(25 * time.Millisecond)
		}
	}
	t.Fatalf("the hub did not come up within 15 s:\n%s", e.log.String())
}

// stop ends the hub by its pid, as its unit would.
func (e *realHub) stop() {
	if e.cmd == nil {
		return
	}
	e.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-e.done:
	case <-time.After(5 * time.Second):
		e.cmd.Process.Kill()
		<-e.done
	}
	e.cmd = nil
}

func withoutEnv(env []string, name string) []string {
	out := env[:0:0]
	for _, kv := range env {
		if !strings.HasPrefix(kv, name+"=") {
			out = append(out, kv)
		}
	}
	return out
}

// do is a request of the page's, or of a session's command, to the hub; it answers the status
// and the body.
func (e *realHub) do(method, path string, body any) (int, []byte) {
	e.t.Helper()
	var in io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		in = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.url+path, in)
	if err != nil {
		e.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := e.http.Do(req)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, b
}

// coordinator names the terminal of a project's coordinator, as its session's `hub coordinator`
// does; "" names none.
func (e *realHub) coordinator(project, terminal string) {
	e.t.Helper()
	if status, b := e.do(http.MethodPut, "/v1/projects/"+project+"/coordinator", map[string]any{"terminal": terminal}); status != 200 {
		e.t.Fatalf("naming the coordinator of %s: HTTP %d %s (a hub build without coordinators?)", project, status, b)
	}
}

// emptyLibrary is the papers index with no read of Zotero yet.
type emptyLibrary struct{}

func (emptyLibrary) Library() (*index.Read, index.State) {
	return &index.Read{Items: map[string]index.Paper{}, Collections: map[string]index.Collection{}}, index.State{State: "none"}
}
func (emptyLibrary) Anchors() []index.Anchor { return nil }

// papersOn opens the jobs of a papers service whose hub is e. Its teller sends only when the
// test flushes it.
func papersOn(t *testing.T, e *realHub) *jobs.Service {
	t.Helper()
	s, err := jobs.Open(jobs.Config{VarDir: t.TempDir(), Engine: engine.Client{Base: e.url}, Library: emptyLibrary{},
		Every: time.Hour, TellEvery: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func ok[T any](t *testing.T) func(T, error) T {
	t.Helper()
	return func(v T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

func flush(t *testing.T, s *jobs.Service, want int) {
	t.Helper()
	if n, err := s.Flush(t.Context()); n != want || err != nil {
		t.Fatalf("the hub took %d lines (%v), want %d", n, err, want)
	}
}

func refusedAs(t *testing.T, err error, code, words string) {
	t.Helper()
	var fe *fail.Error
	if !errors.As(err, &fe) || fe.Code != code || !strings.Contains(fe.Message, words) {
		t.Fatalf("wanted %s containing %q, got %v", code, words, err)
	}
}

func ask(t *testing.T, s *jobs.Service, project, kind, input string) jobs.Job {
	t.Helper()
	return ok[jobs.Job](t)(s.Ask(t.Context(), project, jobs.Input{Kind: kind, Input: json.RawMessage(input)}))
}

// A job is told to the project's coordinator through the hub itself: one line per change, in
// the order told, sent by the hub's own Orca command to the terminal the coordinator named. While
// no coordinator is named the hub takes no line and the service keeps it; the coordinator that
// names its terminal later gets every line that waited.
func TestRealHubCarriesAJobsLinesToTheCoordinator(t *testing.T) {
	e := startReal(t, "library")
	s := papersOn(t, e)
	ctx := t.Context()

	_, err := s.Ask(ctx, "nowhere", jobs.Input{Kind: "gmail_check", Input: json.RawMessage(`{}`)})
	refusedAs(t, err, "not_found", "no project nowhere")

	first := ask(t, s, "library", "gmail_check", `{}`)
	search := ask(t, s, "library", "search", `{"guidance":"depth   from\nmotion"}`)
	if n, err := s.Flush(ctx); n != 0 || err == nil || !strings.Contains(err.Error(), "no coordinator") {
		t.Fatalf("the hub took %d lines with no coordinator named: %v", n, err)
	}
	if j := ok[jobs.Job](t)(s.Job(first.ID)); j.State != "asked" || j.Told != "" {
		t.Fatalf("a job no coordinator was told of: %+v", j)
	}
	if got := e.bodies(); len(got) != 0 {
		t.Fatalf("Orca was called with no coordinator named: %v", got)
	}

	e.coordinator("library", "term_reads")
	flush(t, s, 2)
	want := []string{
		"term_reads Console job 1 · Check Gmail subscriptions · asked",
		"term_reads Console job 2 · Search for papers: depth from motion · asked",
	}
	if got := e.bodies(); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("what Orca sent:\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if j := ok[jobs.Job](t)(s.Job(first.ID)); j.Told == "" {
		t.Fatal("a job the hub took does not say when it was told")
	}
	flush(t, s, 0)

	// The coordinator starts an agent, which takes the job and shows a preview; master's decision
	// and a stop are each one more line.
	agent := "library/j-2"
	w := ok[jobs.Work](t)(s.Work(ctx, search.ID, jobs.WorkInput{Agent: agent, State: "running"}))
	if w.Job.State != "running" || w.Job.Holder == nil || *w.Job.Holder != agent {
		t.Fatalf("the agent's take: %+v", w)
	}
	rows := []jobs.Row{{ID: "q1", Text: "Search arXiv for depth from motion"}}
	w = ok[jobs.Work](t)(s.Work(ctx, search.ID, jobs.WorkInput{Agent: agent, State: "waiting", Preview: &rows}))
	ok[jobs.Job](t)(s.Decide(ctx, search.ID, jobs.PreviewInput{Decision: "approved", Rows: []string{"q1"}, Stamp: w.Job.Stamp}))
	ok[jobs.Job](t)(s.Stop(first.ID))
	flush(t, s, 2)
	want = append(want,
		"term_reads Console job 2 · Search for papers: depth from motion · preview approved, 1 row",
		"term_reads Console job 1 · Check Gmail subscriptions · stopped")
	if got := e.bodies(); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("what Orca sent:\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}

	// Orca fails (the terminal is gone): the hub says so, the line is kept and goes once Orca
	// takes it again.
	e.orcaTakes(false)
	third := ask(t, s, "library", "sync", `{"collections":true}`)
	if n, err := s.Flush(ctx); n != 0 || err == nil {
		t.Fatalf("the hub took %d lines Orca refused: %v", n, err)
	}
	if j := ok[jobs.Job](t)(s.Job(third.ID)); j.Told != "" {
		t.Fatalf("a job whose line Orca refused says it is told: %+v", j)
	}
	e.orcaTakes(true)
	flush(t, s, 1)
	if got := e.bodies(); len(got) != 5 || got[4] != "term_reads Console job 3 · Sync the library: collection pages · asked" {
		t.Fatalf("the line after Orca came back: %v", got)
	}

	// The coordinator's look takes what waits, so that nothing goes through Orca twice.
	e.coordinator("library", "")
	ask(t, s, "library", "gmail_check", `{}`)
	look := ok[jobs.Look](t)(s.Look(ctx, "library", jobs.LookIn{Agent: "library/coordinator"}))
	if len(look.Lines) != 1 || look.Lines[0] != "Console job 4 · Check Gmail subscriptions · asked" || len(look.Jobs) != 3 {
		t.Fatalf("the coordinator's look: %+v", look)
	}
	e.coordinator("library", "term_reads")
	flush(t, s, 0)
	if got := e.bodies(); len(got) != 5 {
		t.Fatalf("a line the coordinator took went through Orca too: %v", got)
	}
}

// While the hub is away nothing is lost: a new job is refused (the hub says which projects are
// there), a decision and a stop are kept and go when the hub is back, to the coordinator it still
// knows. A project whose folder is gone has no jobs to ask, and what waited for it is let go once
// the hub has forgotten it.
func TestRealHubAwayAndProjectGone(t *testing.T) {
	e := startReal(t, "library", "side")
	e.coordinator("library", "term_reads")
	e.coordinator("side", "term_side")
	s := papersOn(t, e)
	ctx := t.Context()
	job := ask(t, s, "library", "gmail_check", `{}`)
	flush(t, s, 1)

	e.stop()
	_, err := s.Ask(ctx, "library", jobs.Input{Kind: "gmail_check", Input: json.RawMessage(`{}`)})
	refusedAs(t, err, "unavailable", "the hub")
	ok[jobs.Job](t)(s.Stop(job.ID))
	if n, err := s.Flush(ctx); n != 0 || err == nil {
		t.Fatalf("a hub that is away took %d lines: %v", n, err)
	}
	e.start()
	flush(t, s, 1)
	if got := e.bodies(); len(got) != 2 || got[1] != "term_reads Console job 1 · Check Gmail subscriptions · stopped" {
		t.Fatalf("after the hub came back, to the coordinator it kept: %v", got)
	}

	// The side project's folder goes: its routes answer not found; a line that waited for it stays
	// until the hub forgets the project, and is then let go.
	gone := ask(t, s, "side", "gmail_check", `{}`)
	if err := os.RemoveAll(filepath.Join(e.dir, "ws", "01-projects", "side")); err != nil {
		t.Fatal(err)
	}
	_, err = s.Jobs(ctx, "side", "")
	refusedAs(t, err, "not_found", "no project side")
	s.Flush(ctx)
	if status, b := e.do(http.MethodDelete, "/v1/projects/side", nil); status != 200 && status != 204 {
		t.Fatalf("forgetting the project: HTTP %d %s", status, b)
	}
	flush(t, s, 0)
	if j := ok[jobs.Job](t)(s.Job(gone.ID)); j.State != "asked" {
		t.Fatalf("the job of a project gone: %+v", j)
	}
	if n, err := s.Flush(ctx); n != 0 || err != nil {
		t.Fatalf("a line for a project the hub forgot was kept: %d, %v", n, err)
	}
	for _, body := range e.bodies() {
		if strings.HasPrefix(body, "term_side ") && strings.Contains(body, "job 2") {
			// The hub may still have taken the line while the folder was only just gone.
			t.Logf("the line went before the project was forgotten: %s", body)
		}
	}
}
