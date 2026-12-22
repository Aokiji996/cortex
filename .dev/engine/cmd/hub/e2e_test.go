package main

// End-to-end tests of the real program. The test binary re-executes itself as the hub
// program (TestMain with HUB_E2E_MAIN=1), so every test drives a real "serve" process over HTTP
// (and "mcp" over stdio), as the contract (../../../contract/README.md) says master's page,
// VS Code and agents do. A project is a real folder of the hub's temporary workspace, found by
// the hub's scan; a worktree is a real linked git worktree outside that workspace.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"hub/internal/sys"
	"hub/internal/sys/systest"
)

const e2eMainEnv = "HUB_E2E_MAIN"

func TestMain(m *testing.M) {
	if os.Getenv(e2eMainEnv) == "1" {
		os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
	}
	systest.RealTemp()
	home, err := os.MkdirTemp("", "hub-e2e-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "no home folder for the programs the tests start:", err)
		os.Exit(1)
	}
	e2eHome = home
	code := m.Run()
	os.RemoveAll(home)
	os.Exit(code)
}

// livePorts are the ports this machine's own hubs listen on, the old one and the hub: no
// test serves on either or calls either.
var livePorts = map[string]bool{"46500": true, "46600": true}

// onLivePort says whether an address is on one of the live ports.
func onLivePort(addr string) bool {
	u, err := url.Parse(addr)
	return err == nil && livePorts[u.Port()]
}

// childEnv is the environment of a re-executed program: never the address of this machine's own
// hub, never the Orca terminal the tests happen to run in, a home folder that holds no Orca (so a
// serve that names no --orca finds no command line to wake with), always the switch that makes
// the test binary the program.
func childEnv() []string {
	var env []string
	for _, kv := range os.Environ() {
		if strings.HasPrefix(kv, "HUB_URL=") || strings.HasPrefix(kv, "ORCA_TERMINAL_HANDLE=") || strings.HasPrefix(kv, "HOME=") ||
			strings.HasPrefix(kv, e2eMainEnv+"=") {
			continue
		}
		env = append(env, kv)
	}
	return append(env, "HOME="+e2eHome, e2eMainEnv+"=1")
}

// e2eHome is the home folder of every re-executed program: an empty folder of the tests' own,
// made by TestMain.
var e2eHome string

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// waitUntil polls cond until it holds or the timeout ends.
func waitUntil(timeout time.Duration, cond func() bool) bool {
	deadline := time.Now().Add(timeout)
	for {
		if cond() {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(25 * time.Millisecond)
	}
}

// ---- the hub process ----

type engineProc struct {
	t         *testing.T
	root      string // holds the store (var), the workspace (ws) and the settings; worktrees lie in <root>/orca
	url       string
	varDir    string
	workspace string
	settings  string
	cmd       *exec.Cmd
	log       *lockedBuffer
	exited    chan struct{}
}

type engineOpts struct {
	// root is the folder that holds the store (var), the workspace (ws) and the settings; a fresh
	// temporary one when "". A test names it to make folders before the start, or to start a
	// second hub on the same store.
	root string
	// projects are made in the workspace before the start: the hub finds them at its start.
	projects []string
	settings string // the settings folder; a fresh empty one when ""
	platform string // --notify-platform
	vault    string // --vault; the default <workspace>/00-brain when ""
	papers   string // --papers; "" turns the forward off, so no test reaches a papers service of this machine
	// orca is --orca, the command line the hub wakes a holder with: a script that stands in for
	// Orca's. It is always passed, "" (no wake) when a test names none: no test runs the real one.
	orca string
	// latexmk is --latexmk, the program that builds LaTeX documents. It is always passed, "" (no
	// build) when a test names none: a test's .tex files are built only where it asks for it.
	latexmk string
	extra   []string // more switches of serve, such as --notify-soon
	// noSettings starts the hub without --settings: on a store of its own it reads none.
	noSettings bool
	// ownStore starts the hub on <workspace>/.dev/var, the workspace's own store.
	ownStore bool
}

func startEngine(t *testing.T, o engineOpts) *engineProc {
	t.Helper()
	root := o.root
	if root == "" {
		root = t.TempDir()
	}
	e := &engineProc{t: t, root: root, varDir: filepath.Join(root, "var"), workspace: filepath.Join(root, "ws"),
		settings: o.settings, log: &lockedBuffer{}, exited: make(chan struct{})}
	if e.settings == "" {
		e.settings = filepath.Join(root, "settings")
	}
	for _, d := range []string{e.workspace, e.settings} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range o.projects {
		if _, err := os.Stat(filepath.Join(e.workspace, "01-projects", id)); err != nil {
			e2eMakeProject(t, e.workspace, id)
		}
	}
	if o.ownStore {
		e.varDir = filepath.Join(e.workspace, ".dev", "var")
	}
	args := []string{"serve", "--missing-grace", "1ns", "--addr", "127.0.0.1:0", "--var", e.varDir, "--workspace", e.workspace, "--notify-after", "1s"}
	if !o.noSettings {
		args = append(args, "--settings", e.settings)
	}
	if o.platform != "" {
		args = append(args, "--notify-platform", o.platform)
	}
	if o.vault != "" {
		args = append(args, "--vault", o.vault)
	}
	args = append(append(args, "--papers", o.papers, "--orca", o.orca, "--latexmk", o.latexmk), o.extra...)
	e.cmd = exec.Command(os.Args[0], args...)
	e.cmd.Env = childEnv()
	e.cmd.Stdout, e.cmd.Stderr = e.log, e.log
	if err := e.cmd.Start(); err != nil {
		t.Fatalf("start the hub: %v", err)
	}
	go func() { e.cmd.Wait(); close(e.exited) }()
	t.Cleanup(e.stop)
	ok := waitUntil(10*time.Second, func() bool {
		select {
		case <-e.exited:
			return true
		default:
		}
		b, err := os.ReadFile(filepath.Join(e.varDir, "engine.json"))
		if err != nil {
			return false
		}
		var info struct {
			URL string `json:"url"`
		}
		if json.Unmarshal(b, &info) != nil || info.URL == "" {
			return false
		}
		e.url = strings.TrimRight(info.URL, "/")
		return true
	})
	select {
	case <-e.exited:
		t.Fatalf("the hub exited at start:\n%s", e.log)
	default:
	}
	if !ok {
		t.Fatalf("the hub wrote no engine.json with its url within 10s:\n%s", e.log)
	}
	if onLivePort(e.url) {
		// Port 0 landed on a live port that happened to be free: leave it and start again.
		e.stop()
		o.root = root
		return startEngine(t, o)
	}
	if r := e.do(t, "GET", "/v1/health", nil); r.status != 200 {
		t.Fatalf("health: HTTP %d %s", r.status, r.body)
	}
	return e
}

func (e *engineProc) stop() {
	select {
	case <-e.exited:
	default:
		if sys.Windows {
			// Windows sends a program no signal, and one that is killed leaves its address behind,
			// where the next start's would be looked for.
			e.cmd.Process.Kill()
			<-e.exited
			os.Remove(filepath.Join(e.varDir, "engine.json"))
		} else {
			e.cmd.Process.Signal(syscall.SIGTERM)
		}
		select {
		case <-e.exited:
		case <-time.After(5 * time.Second):
			e.cmd.Process.Kill()
			<-e.exited
		}
	}
	if e.t.Failed() {
		e.t.Logf("hub log:\n%s", e.log)
	}
}

type httpResp struct {
	status int
	body   []byte
	header http.Header
}

var httpClient = &http.Client{Timeout: 15 * time.Second}

func (e *engineProc) do(t *testing.T, method, path string, body any) httpResp {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.url+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return httpResp{resp.StatusCode, b, resp.Header}
}

func (r httpResp) decode(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(r.body, v); err != nil {
		t.Fatalf("the body does not read as JSON (%v): %s", err, r.body)
	}
}

func (r httpResp) errCode() string {
	var e struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	json.Unmarshal(r.body, &e)
	return e.Error.Code
}

// ---- the store's records as the HTTP and MCP answers carry them ----

type commentT struct {
	ID     int64           `json:"id"`
	Anchor json.RawMessage `json:"anchor"`
	Text   string          `json:"text"`
}

type itemT struct {
	Project  string     `json:"project"`
	Item     string     `json:"item"`
	Worktree string     `json:"worktree"`
	Kind     string     `json:"kind"`
	State    string     `json:"state"`
	By       string     `json:"by"`
	Base     *string    `json:"base"`
	Open     string     `json:"open"`
	Hash     string     `json:"hash"`
	Marked   bool       `json:"marked"`
	Gone     bool       `json:"gone"`
	Last     string     `json:"last"`
	Baseline bool       `json:"baseline"`
	Held     bool       `json:"held"`
	Comments []commentT `json:"comments"`
}

// e2eProjectT is a project as GET /v1/projects lists it.
type e2eProjectT struct {
	ID       string `json:"id"`
	Repo     string `json:"repo"`
	Docs     string `json:"docs"`
	There    bool   `json:"there"`
	Priority int64  `json:"priority"`
	Held     int    `json:"held"`
}

type answerT struct {
	Options []string `json:"options"`
	Text    string   `json:"text"`
}

type questionT struct {
	ID       int64  `json:"id"`
	Project  string `json:"project"`
	By       string `json:"by"`
	Question string `json:"question"`
	Choose   string `json:"choose"`
	Options  []struct {
		Key   string `json:"key"`
		Label string `json:"label"`
	} `json:"options"`
	Answer *answerT `json:"answer"`
}

type noticeT struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"`
	Agent string `json:"agent"`
	Text  string `json:"text"`
	Known string `json:"known"`
}

type inboxT struct {
	Type     string     `json:"type"`
	Item     *itemT     `json:"item"`
	Question *questionT `json:"question"`
	Notice   *noticeT   `json:"notice"`
}

// takeT is what the tool take answers.
type takeT struct {
	Agent    string `json:"agent"`
	Project  string `json:"project"`
	Worktree string `json:"worktree"`
	Path     string `json:"path"`
	Repo     string `json:"repo"`
	Replaced *struct {
		Client string `json:"client"`
		Since  string `json:"since"`
	} `json:"replaced"`
	Unread int    `json:"unread"`
	Next   string `json:"next"`
}

// readT is what the tool read answers.
type readT struct {
	Agent    string `json:"agent"`
	Project  string `json:"project"`
	Worktree string `json:"worktree"`
	Comments []struct {
		Item     string     `json:"item"`
		Kind     string     `json:"kind"`
		State    string     `json:"state"`
		Base     string     `json:"base"`
		Comments []commentT `json:"comments"`
	} `json:"comments"`
	Approved []struct {
		Item string `json:"item"`
		Kind string `json:"kind"`
		Note string `json:"note"`
		At   string `json:"at"`
	} `json:"approved"`
	Answers []questionT `json:"answers"`
	Settled bool        `json:"settled"`
	Next    string      `json:"next"`
}

// projects answers GET /v1/projects, which looks at the workspace at once.
func (e *engineProc) projects(t *testing.T) []e2eProjectT {
	t.Helper()
	r := e.do(t, "GET", "/v1/projects", nil)
	if r.status != 200 {
		t.Fatalf("GET /v1/projects: HTTP %d %s", r.status, r.body)
	}
	var out []e2eProjectT
	r.decode(t, &out)
	return out
}

// project answers one project of GET /v1/projects; nil when it is not listed.
func (e *engineProc) project(t *testing.T, id string) *e2eProjectT {
	t.Helper()
	for _, p := range e.projects(t) {
		if p.ID == id {
			p := p
			return &p
		}
	}
	return nil
}

func (e *engineProc) inbox(t *testing.T) []inboxT {
	t.Helper()
	r := e.do(t, "GET", "/v1/inbox", nil)
	if r.status != 200 {
		t.Fatalf("GET /v1/inbox: HTTP %d %s", r.status, r.body)
	}
	var out []inboxT
	r.decode(t, &out)
	return out
}

// notices answers the notices of GET /v1/inbox.
func (e *engineProc) notices(t *testing.T) []noticeT {
	t.Helper()
	var out []noticeT
	for _, en := range e.inbox(t) {
		if en.Type == "notice" && en.Notice != nil {
			out = append(out, *en.Notice)
		}
	}
	return out
}

func (e *engineProc) items(t *testing.T, project string) []itemT {
	t.Helper()
	r := e.do(t, "GET", "/v1/projects/"+project+"/items", nil)
	if r.status != 200 {
		t.Fatalf("GET items of %s: HTTP %d %s", project, r.status, r.body)
	}
	var out []itemT
	r.decode(t, &out)
	return out
}

func (e *engineProc) item(t *testing.T, project, item string) *itemT {
	t.Helper()
	for _, it := range e.items(t, project) {
		if it.Item == item {
			it := it
			return &it
		}
	}
	return nil
}

// e2eWatchWait is how long a test waits for the hub's watch, which looks every three seconds.
const e2eWatchWait = 15 * time.Second

// waitItem waits until the project's items list the item with the hash of its file, and answers it.
func (e *engineProc) waitItem(t *testing.T, project, item string) *itemT {
	t.Helper()
	var it *itemT
	if !waitUntil(e2eWatchWait, func() bool {
		it = e.item(t, project, item)
		return it != nil && it.Hash != ""
	}) {
		t.Fatalf("%s is not listed in %s within %s: %+v", item, project, e2eWatchWait, e.items(t, project))
	}
	return it
}

// ---- an MCP server process, spoken to over stdio ----

type rpcMsg struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

type mcpClient struct {
	t       *testing.T
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stderr  *lockedBuffer
	wmu     sync.Mutex
	mu      sync.Mutex
	nextID  int
	pending map[int]chan rpcMsg
	exited  chan struct{}
	exitErr error
	closed  sync.Once
}

// startMCP starts the MCP server of an agent of type cc.
func startMCP(t *testing.T, url string) *mcpClient {
	t.Helper()
	return startMCPAs(t, url, "cc")
}

// startMCPAs starts the MCP server of an agent of the type given, as that agent's CLI would, with
// more of the environment where a test names it (ORCA_TERMINAL_HANDLE=...).
func startMCPAs(t *testing.T, url, client string, env ...string) *mcpClient {
	t.Helper()
	c := &mcpClient{t: t, stderr: &lockedBuffer{}, pending: map[int]chan rpcMsg{}, exited: make(chan struct{})}
	c.cmd = exec.Command(os.Args[0], "mcp", "--client", client, "--url", url, "--var", t.TempDir())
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
				continue // a notification, or no JSON-RPC at all
			}
			id, err := strconv.Atoi(string(m.ID))
			if err != nil {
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
		if err := c.close(); err != nil && !t.Failed() {
			t.Logf("mcp close: %v", err)
		}
		if t.Failed() {
			t.Logf("mcp stderr:\n%s", c.stderr)
		}
	})
	res, err := c.request("initialize", map[string]any{"protocolVersion": "2025-06-18", "capabilities": map[string]any{},
		"clientInfo": map[string]any{"name": "e2e", "version": "0"}}, 10*time.Second)
	if err != nil {
		t.Fatalf("mcp initialize: %v", err)
	}
	var init struct {
		ServerInfo struct {
			Name string `json:"name"`
		} `json:"serverInfo"`
	}
	json.Unmarshal(res, &init)
	if init.ServerInfo.Name == "" {
		t.Fatalf("mcp initialize answered no serverInfo: %s", res)
	}
	c.notify("notifications/initialized")
	return c
}

func (c *mcpClient) write(msg map[string]any) error {
	b, _ := json.Marshal(msg)
	c.wmu.Lock()
	defer c.wmu.Unlock()
	_, err := c.stdin.Write(append(b, '\n'))
	return err
}

func (c *mcpClient) notify(method string) {
	c.write(map[string]any{"jsonrpc": "2.0", "method": method})
}

// request sends one request and waits for its answer.
func (c *mcpClient) request(method string, params any, timeout time.Duration) (json.RawMessage, error) {
	c.mu.Lock()
	c.nextID++
	id := c.nextID
	ch := make(chan rpcMsg, 1)
	c.pending[id] = ch
	c.mu.Unlock()
	msg := map[string]any{"jsonrpc": "2.0", "id": id, "method": method}
	if params != nil {
		msg["params"] = params
	}
	if err := c.write(msg); err != nil {
		return nil, fmt.Errorf("write %s: %w", method, err)
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	var m rpcMsg
	select {
	case m = <-ch:
	case <-c.exited:
		select {
		case m = <-ch:
		default:
			return nil, fmt.Errorf("the mcp process exited before it answered %s", method)
		}
	case <-t.C:
		return nil, fmt.Errorf("no answer to %s within %s", method, timeout)
	}
	if m.Error != nil {
		return nil, fmt.Errorf("%s: JSON-RPC error %d: %s", method, m.Error.Code, m.Error.Message)
	}
	return m.Result, nil
}

type toolOut struct {
	IsErr bool
	Text  string
	Data  json.RawMessage
}

func (o toolOut) decode(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(o.Data, v); err != nil {
		t.Fatalf("structuredContent does not read (%v): %s (text %q)", err, o.Data, o.Text)
	}
}

func (c *mcpClient) tool(name string, args map[string]any, timeout time.Duration) (toolOut, error) {
	res, err := c.request("tools/call", map[string]any{"name": name, "arguments": args}, timeout)
	if err != nil {
		return toolOut{}, err
	}
	var r struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Structured json.RawMessage `json:"structuredContent"`
		IsError    bool            `json:"isError"`
	}
	if err := json.Unmarshal(res, &r); err != nil {
		return toolOut{}, fmt.Errorf("tools/call %s answered no tool result: %s", name, res)
	}
	out := toolOut{IsErr: r.IsError, Data: r.Structured}
	for _, ct := range r.Content {
		out.Text += ct.Text
	}
	return out, nil
}

// call is a tool call that must be answered (by a result or a refusal).
func (c *mcpClient) call(t *testing.T, name string, args map[string]any) toolOut {
	t.Helper()
	out, err := c.tool(name, args, 15*time.Second)
	if err != nil {
		t.Fatalf("tool %s: %v", name, err)
	}
	return out
}

// ok is a tool call that must succeed.
func (c *mcpClient) ok(t *testing.T, name string, args map[string]any) toolOut {
	t.Helper()
	out := c.call(t, name, args)
	if out.IsErr {
		t.Fatalf("tool %s %v was refused: %s", name, args, out.Text)
	}
	return out
}

// close ends the server the way a CLI does: its stdin is closed. It answers how it exited.
func (c *mcpClient) close() error {
	c.closed.Do(func() { c.stdin.Close() })
	select {
	case <-c.exited:
		return c.exitErr
	case <-time.After(5 * time.Second):
		c.cmd.Process.Kill()
		<-c.exited
		return errors.New("the mcp process did not exit within 5s of its stdin closing")
	}
}

func (c *mcpClient) read(t *testing.T, agent string) readT {
	t.Helper()
	var r readT
	c.ok(t, "read", map[string]any{"agent": agent}).decode(t, &r)
	return r
}

// take takes the worktree a folder lies in.
func (c *mcpClient) take(t *testing.T, dir string) takeT {
	t.Helper()
	var r takeT
	c.ok(t, "take", map[string]any{"dir": dir}).decode(t, &r)
	return r
}

// ---- git and files ----

func gitOut(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(), "LC_ALL=C", "GIT_TERMINAL_PROMPT=0",
		"GIT_AUTHOR_NAME=test", "GIT_AUTHOR_EMAIL=test@example.invalid",
		"GIT_COMMITTER_NAME=test", "GIT_COMMITTER_EMAIL=test@example.invalid")
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	if err != nil {
		return "", fmt.Errorf("git %v: %v: %s", args, err, errb.String())
	}
	return strings.TrimSpace(out.String()), nil
}

func mustGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := gitOut(dir, args...)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func hubRefs(t *testing.T, dir string) []string {
	t.Helper()
	out := mustGit(t, dir, "for-each-ref", "--format=%(refname)", "refs/hub/")
	return strings.Fields(out)
}

func writeFile(t *testing.T, path string, content []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, content, 0o644); err != nil {
		t.Fatal(err)
	}
}

// ---- a project and a worktree of it ----

// e2eMakeProject builds a project's folder in a workspace, as the workspace's own command does:
// <workspace>/01-projects/<id>, a git repository with openspec/ inside and a first commit. It
// answers the folder. The hub finds it by its scan: at its start, at every tick, and at once
// when GET /v1/projects is asked or the project is named in a request.
func e2eMakeProject(t *testing.T, workspace, id string) string {
	t.Helper()
	repo := filepath.Join(workspace, "01-projects", id)
	writeFile(t, filepath.Join(repo, "openspec", "project.md"), []byte("# "+id+"\n"))
	mustGit(t, repo, "init", "-q", "-b", "main")
	e2eCommit(t, repo, "start")
	return repo
}

// e2eCommit commits everything of a checkout (a temporary folder of the test's own), with no
// hook and no signing; it answers the commit.
func e2eCommit(t *testing.T, dir, message string) string {
	t.Helper()
	mustGit(t, dir, "add", "-A")
	mustGit(t, dir, "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-q", "--no-verify", "-m", message)
	return mustGit(t, dir, "rev-parse", "HEAD")
}

// e2eWorktreeDir is where a worktree of a project lies in these tests: outside the project's
// folder and outside the workspace, as Orca places it (<root>/orca/workspaces/<project>/<name>,
// the workspace being <root>/ws).
func e2eWorktreeDir(repo, name string) string {
	workspace := filepath.Dir(filepath.Dir(repo))
	return filepath.Join(filepath.Dir(workspace), "orca", "workspaces", filepath.Base(repo), name)
}

// e2eWorktree makes a real linked git worktree of a project's repository, on a branch of its own
// (wt-<name>) off the main checkout's HEAD, and answers its folder with links resolved.
func e2eWorktree(t *testing.T, repo, name string) string {
	t.Helper()
	dir := e2eWorktreeDir(repo, name)
	if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
		t.Fatal(err)
	}
	mustGit(t, repo, "worktree", "add", "-q", "-b", "wt-"+name, dir)
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return real
}

// e2eHash answers the git blob name of a file of a checkout, as the hub hashes it.
func e2eHash(t *testing.T, dir, rel string) string {
	t.Helper()
	return mustGit(t, dir, "hash-object", "--no-filters", "--", rel)
}

// fixture is one project of a hub with one worktree of it, w1. No agent holds it until hold is
// called: every changed file of the worktree waits for master by the hub's own watch.
type fixture struct {
	e       *engineProc
	project string
	repo    string // the project's folder: its main checkout, what is merged
	wt      string // the worktree's name
	dir     string // the worktree's folder
	docs    string // the worktree's openspec folder
	// The agent side, once hold was called: the session of the worktree's holder (type cc) with
	// the id take answered, and the session of an agent of another type (cx), which checks.
	mcp     *mcpClient
	agent   string
	checker *mcpClient
}

// hold takes the worktree as an agent of type cc through an MCP server of its own, and starts the
// session of a checker of type cx. It answers what take answered.
func (f *fixture) hold(t *testing.T) takeT {
	t.Helper()
	f.mcp = startMCP(t, f.e.url)
	f.checker = startMCPAs(t, f.e.url, "cx")
	r := f.mcp.take(t, f.dir)
	f.agent = r.Agent
	return r
}

// check records the checker's clean check of files of the worktree as they are now, rel from the
// worktree's top.
func (f *fixture) check(t *testing.T, rels ...string) {
	t.Helper()
	list := []map[string]any{}
	for _, rel := range rels {
		list = append(list, map[string]any{"item": rel, "hash": f.hash(t, rel)})
	}
	f.checker.ok(t, "check", map[string]any{"project": f.project, "worktree": f.wt, "items": list})
}

// mark puts a file of the worktree in review as its holder, rel from the worktree's top, after
// the clean check a gated file (code, or a file under openspec/experiments/) needs.
func (f *fixture) mark(t *testing.T, rel string) {
	t.Helper()
	if !strings.HasPrefix(rel, "openspec/") || strings.HasPrefix(rel, "openspec/experiments/") {
		f.check(t, rel)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": rel, "need": true})
}

// read is the holder's read of what master sent.
func (f *fixture) read(t *testing.T) readT {
	t.Helper()
	return f.mcp.read(t, f.agent)
}

// newFixture makes a project in the hub's workspace (unless its folder is there already, made
// before the hub's start), lets the hub find it, and makes its worktree w1.
func newFixture(t *testing.T, e *engineProc, project string) *fixture {
	t.Helper()
	f := &fixture{e: e, project: project, wt: "w1", repo: filepath.Join(e.workspace, "01-projects", project)}
	if _, err := os.Stat(f.repo); err != nil {
		e2eMakeProject(t, e.workspace, project)
	}
	p := e.project(t, project)
	if p == nil || !p.There {
		t.Fatalf("the hub found no project %s in its workspace: %+v", project, e.projects(t))
	}
	if p.Repo != f.repo {
		t.Errorf("the project's repository: got %q, want %q", p.Repo, f.repo)
	}
	if want := filepath.Join(f.repo, "openspec"); p.Docs != want {
		t.Errorf("the project's merged docs: got %q, want %q", p.Docs, want)
	}
	f.dir = e2eWorktree(t, f.repo, f.wt)
	f.docs = filepath.Join(f.dir, "openspec")
	return f
}

// path is a file of the worktree, rel from its top.
func (f *fixture) path(rel string) string { return filepath.Join(f.dir, filepath.FromSlash(rel)) }

// doc is a document of the worktree, rel from its openspec folder.
func (f *fixture) doc(rel string) string { return filepath.Join(f.docs, filepath.FromSlash(rel)) }

// item names a file of the worktree as an item, rel from the worktree's top.
func (f *fixture) item(rel string) string { return f.wt + ":" + rel }

// docItem names a document of the worktree as an item, rel from its openspec folder.
func (f *fixture) docItem(rel string) string { return f.wt + ":openspec/" + rel }

// hash answers the hash of a file of the worktree as it is now.
func (f *fixture) hash(t *testing.T, rel string) string {
	t.Helper()
	return e2eHash(t, f.dir, rel)
}

// waits waits until the hub's watch lists every item named (a look every three seconds).
func (f *fixture) waits(t *testing.T, items ...string) {
	t.Helper()
	for _, item := range items {
		f.e.waitItem(t, f.project, item)
	}
}

// approve approves an item by HTTP with the hash its file has now, and answers that hash.
func (f *fixture) approve(t *testing.T, item string) string {
	t.Helper()
	it := f.e.item(t, f.project, item)
	if it == nil || it.Hash == "" {
		t.Fatalf("%s is not in review with a hash: %+v", item, it)
	}
	if r := f.e.do(t, "POST", "/v1/projects/"+f.project+"/approve", map[string]any{"item": item, "hash": it.Hash}); r.status != 200 {
		t.Fatalf("approve %s: HTTP %d %s", item, r.status, r.body)
	}
	return it.Hash
}

// ---- the tests ----

// TestE2ESecondServe: one store has one hub.
func TestE2ESecondServe(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out := &lockedBuffer{}
	cmd := exec.CommandContext(ctx, os.Args[0], "serve", "--addr", "127.0.0.1:0", "--var", e.varDir,
		"--workspace", e.workspace, "--settings", e.settings, "--notify-after", "1s", "--papers", "", "--orca", "")
	cmd.Env = childEnv()
	cmd.Stdout, cmd.Stderr = out, out
	err := cmd.Run()
	if ctx.Err() != nil {
		t.Fatalf("a second serve on the same --var was still running after 5s: %s", out)
	}
	var ee *exec.ExitError
	if !errors.As(err, &ee) || ee.ExitCode() == 0 {
		t.Errorf("a second serve on the same --var exited with %v, want a non-zero code: %s", err, out)
	}
	b, _ := os.ReadFile(filepath.Join(e.varDir, "engine.json"))
	if !strings.Contains(string(b), e.url) {
		t.Errorf("the second serve changed engine.json: %s", b)
	}
	if r := e.do(t, "GET", "/v1/health", nil); r.status != 200 {
		t.Errorf("the first hub no longer answers: HTTP %d", r.status)
	}
}

// TestE2EEngineJSON: the hub writes engine.json at its start (url, pid, version, started_at) and
// removes it at a clean stop; its store is hub.db, held by the lock until the stop.
func TestE2EEngineJSON(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	e := startEngine(t, engineOpts{root: root})
	b, err := os.ReadFile(filepath.Join(e.varDir, "engine.json"))
	if err != nil {
		t.Fatal(err)
	}
	var info struct {
		URL       string `json:"url"`
		PID       int    `json:"pid"`
		Version   string `json:"version"`
		StartedAt string `json:"started_at"`
	}
	if err := json.Unmarshal(b, &info); err != nil {
		t.Fatalf("engine.json does not read (%v): %s", err, b)
	}
	if strings.TrimRight(info.URL, "/") != e.url || info.PID != e.cmd.Process.Pid || info.Version != version {
		t.Errorf("engine.json says %+v, want url %s, pid %d, version %s", info, e.url, e.cmd.Process.Pid, version)
	}
	if at, err := time.Parse(time.RFC3339, info.StartedAt); err != nil || time.Since(at) > time.Minute || time.Since(at) < -time.Minute {
		t.Errorf("engine.json's started_at is %q (%v), want the time of the start", info.StartedAt, err)
	}
	if !strings.HasPrefix(info.URL, "http://127.0.0.1:") {
		t.Errorf("the hub listens at %s, want a loopback address", info.URL)
	}
	if st, err := os.Stat(filepath.Join(e.varDir, "hub.db")); err != nil || !st.Mode().IsRegular() {
		t.Errorf("the store is no file hub.db in %s: %v", e.varDir, err)
	}
	var h struct {
		Version string `json:"version"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &h)
	if h.Version != info.Version {
		t.Errorf("health says version %q, engine.json %q", h.Version, info.Version)
	}

	e.stop()
	if code := e.cmd.ProcessState.ExitCode(); code != 0 && !sys.Windows {
		t.Errorf("serve exited %d at SIGTERM, want 0:\n%s", code, e.log)
	}
	if _, err := os.Stat(filepath.Join(e.varDir, "engine.json")); !os.IsNotExist(err) && !sys.Windows {
		t.Errorf("engine.json is still there after a clean stop: %v", err)
	}
	// The lock went with the process: the same store is served again.
	again := startEngine(t, engineOpts{root: root})
	if r := again.do(t, "GET", "/v1/health", nil); r.status != 200 {
		t.Errorf("a second start on the store of a stopped hub: HTTP %d", r.status)
	}
}

// TestE2ECommandLine: version prints the version; no command, a command that is none, a word
// left over and an address that is not this machine's are usage errors (exit 2).
func TestE2ECommandLine(t *testing.T) {
	t.Parallel()
	tmp := t.TempDir()
	run := func(args ...string) (int, string, string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, os.Args[0], args...)
		cmd.Env = childEnv()
		var stdout, stderr bytes.Buffer
		cmd.Stdout, cmd.Stderr = &stdout, &stderr
		err := cmd.Run()
		if ctx.Err() != nil {
			t.Fatalf("hub %v was still running after 10s: %s", args, stderr.String())
		}
		code := 0
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			code = ee.ExitCode()
		} else if err != nil {
			t.Fatalf("hub %v: %v", args, err)
		}
		return code, stdout.String(), stderr.String()
	}
	if code, out, _ := run("version"); code != 0 || out != version+"\n" {
		t.Errorf("hub version: exit %d, printed %q, want %q", code, out, version+"\n")
	}
	if code, out, errOut := run(); code != 2 || out != "" || !strings.Contains(errOut, "hub serve") || !strings.Contains(errOut, "hub version") {
		t.Errorf("hub with no command: exit %d, stdout %q, stderr %q, want 2 and the usage", code, out, errOut)
	}
	if code, _, errOut := run("nope"); code != 2 || !strings.Contains(errOut, `no command "nope"`) || !strings.Contains(errOut, "hub serve") {
		t.Errorf("hub nope: exit %d, stderr %q, want 2, the word and the usage", code, errOut)
	}
	// The MCP server is started with the type of the agent it serves: none, or one that is none of
	// the three, is a usage error, and so are the commands that are gone.
	for _, args := range [][]string{{"mcp"}, {"mcp", "--client", "gpt"}, {"mcp", "--client", ""}, {"mcp", "--url", "http://127.0.0.1:9"}} {
		if code, out, errOut := run(args...); code != 2 || out != "" || !strings.Contains(errOut, "--client is cc, cx or ag") {
			t.Errorf("hub %v: exit %d, stdout %q, stderr %q, want 2 and what --client is", args, code, out, errOut)
		}
	}
	if code, out, errOut := run("mcp", "--client", "cc", "extra"); code != 2 || out != "" || !strings.Contains(errOut, `"extra" was not read`) {
		t.Errorf("mcp with a word left over: exit %d, stdout %q, stderr %q, want 2 and the word", code, out, errOut)
	}
	if code, _, errOut := run("wait", "--agent", "p/w~1"); code != 2 || !strings.Contains(errOut, `no command "wait"`) || !strings.Contains(errOut, "hub mcp --client cc|cx|ag") {
		t.Errorf("hub wait: exit %d, stderr %q, want 2: there is no such command, and the usage names mcp with its --client", code, errOut)
	}
	// Every serve here names a store, a workspace and a settings folder of the test's own and a
	// free port, so that one that started after all would touch nothing of this machine.
	serve := func(more ...string) []string {
		return append([]string{"serve", "--addr", "127.0.0.1:0", "--var", filepath.Join(tmp, "var"), "--workspace", filepath.Join(tmp, "ws"),
			"--settings", filepath.Join(tmp, "settings"), "--papers", "", "--orca", ""}, more...)
	}
	if code, _, errOut := run(serve("extra")...); code != 2 || !strings.Contains(errOut, `"extra" was not read`) {
		t.Errorf("serve with a word left over: exit %d, stderr %q, want 2 and the word", code, errOut)
	}
	if code, _, errOut := run(serve("--nope")...); code != 2 || !strings.Contains(errOut, "nope") {
		t.Errorf("serve with a switch that is none: exit %d, stderr %q, want 2", code, errOut)
	}
	for _, addr := range []string{"0.0.0.0:0", "192.0.2.1:0", "example.com:0", "nonsense"} {
		if code, _, errOut := run(serve("--addr", addr)...); code != 2 || !strings.Contains(errOut, "this machine only") {
			t.Errorf("serve --addr %s: exit %d, stderr %q, want 2: it listens on this machine only", addr, code, errOut)
		}
	}
	if _, err := os.Stat(filepath.Join(tmp, "var")); !os.IsNotExist(err) {
		t.Errorf("a serve refused for its command line made a store: %v", err)
	}
}

// TestE2EMCPStarts: the hub's MCP server starts over stdio, answers initialize with its name and
// ends when its stdin closes. (The tools it offers: TestE2EHolderFlow and TestAddE2EToolsList.)
func TestE2EMCPStarts(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	c := startMCP(t, e.url)
	if err := c.close(); err != nil {
		t.Errorf("the MCP server did not end cleanly when its stdin closed: %v", err)
	}
}

// TestE2EDeleteProject: delete is refused while the project's folder is there; it forgets a
// project that is gone, with its rows (its holders and its questions too) and its refs, and never
// touches its files.
func TestE2EDeleteProject(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "e2e")
	doc := []byte("# Doc\n")
	code := []byte("package main\n")
	writeFile(t, f.doc("doc.md"), doc)
	writeFile(t, f.path("main.go"), code)
	writeFile(t, f.doc("waits.md"), []byte("# Waits\n"))
	f.waits(t, f.docItem("doc.md"), f.item("main.go"), f.docItem("waits.md"))
	for _, item := range []string{f.docItem("doc.md"), f.item("main.go")} {
		f.approve(t, item)
	}
	if refs := hubRefs(t, f.repo); len(refs) != 2 {
		t.Fatalf("refs in %s after two approvals: %v", f.repo, refs)
	}
	inInbox := func() bool {
		for _, en := range e.inbox(t) {
			if (en.Item != nil && en.Item.Project == "e2e") || (en.Question != nil && en.Question.Project == "e2e") {
				return true
			}
		}
		return false
	}
	if !inInbox() {
		t.Fatalf("the waiting doc is not in the inbox: %+v", e.inbox(t))
	}
	// The agents' side of the project: the worktree's holder and a question of its.
	f.hold(t)
	var q questionT
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Go on?",
		"options": []map[string]any{{"label": "yes", "detail": "ship it now"}, {"label": "no", "detail": "wait a day"}}}).decode(t, &q)
	asked := func() bool {
		for _, en := range e.inbox(t) {
			if en.Question != nil && en.Question.ID == q.ID {
				return true
			}
		}
		return false
	}
	if q.ID == 0 || !asked() {
		t.Fatalf("the question %+v is not in the inbox: %+v", q, e.inbox(t))
	}

	// While the folder is there, the project is not forgotten.
	r := e.do(t, "DELETE", "/v1/projects/e2e", nil)
	if r.status != 409 || r.errCode() != "conflict" {
		t.Fatalf("DELETE a project whose folder is there: HTTP %d %s, want 409", r.status, r.body)
	}
	if p := e.project(t, "e2e"); p == nil || !p.There || p.Held != 2 {
		t.Fatalf("after the refused DELETE the project is %+v, want it there with its two approvals held", p)
	}
	if it := e.item(t, "e2e", f.docItem("doc.md")); it == nil || it.State != "approved" {
		t.Errorf("the refused DELETE touched an item: %+v", it)
	}
	if refs := hubRefs(t, f.repo); len(refs) != 2 {
		t.Errorf("the refused DELETE touched the refs: %v", refs)
	}
	if w := f.worktree(t, "w1"); w == nil || w.Holder == nil || w.Holder.Client != "cc" || !asked() {
		t.Errorf("the refused DELETE touched the holder or its question: %+v", w)
	}
	if rd := f.read(t); rd.Agent != f.agent {
		t.Errorf("after the refused DELETE the holder's read answered %+v", rd)
	}

	// The folder no longer fits (it holds no openspec): the project is gone, and listed so.
	if err := os.Rename(filepath.Join(f.repo, "openspec"), filepath.Join(f.repo, "openspec.off")); err != nil {
		t.Fatal(err)
	}
	if p := e.project(t, "e2e"); p == nil || p.There {
		t.Fatalf("a project whose folder no longer fits is listed as %+v, want there: false", p)
	}
	if inInbox() {
		t.Errorf("the inbox still holds what waits in a project that is gone: %+v", e.inbox(t))
	}
	// No tool takes a project that is gone.
	for tool, args := range map[string]map[string]any{"read": {"agent": f.agent}, "items": {"project": "e2e"}, "take": {"dir": f.dir}} {
		if out := f.mcp.call(t, tool, args); !out.IsErr {
			t.Errorf("%s in a project that is gone was taken: %s", tool, out.Text)
		}
	}
	r = e.do(t, "DELETE", "/v1/projects/e2e", nil)
	if r.status != 200 {
		t.Fatalf("DELETE a project that is gone: HTTP %d %s", r.status, r.body)
	}
	if p := e.project(t, "e2e"); p != nil {
		t.Errorf("the deleted project is still listed: %+v", p)
	}
	if r := e.do(t, "GET", "/v1/projects/e2e/items", nil); r.status != 404 {
		t.Errorf("GET items of the deleted project: HTTP %d, want 404", r.status)
	}
	if inInbox() {
		t.Errorf("the inbox still holds something of the deleted project: %+v", e.inbox(t))
	}
	// Its holders and its questions went with it: the agent that held its worktree reads no more,
	// and its question is no longer there to answer.
	if out := f.mcp.call(t, "read", map[string]any{"agent": f.agent}); !out.IsErr {
		t.Errorf("the deleted project's holder can still read: %s", out.Text)
	}
	if r := e.do(t, "POST", fmt.Sprintf("/v1/questions/%d/answer", q.ID), map[string]any{"options": []string{"A"}}); r.status != 404 {
		t.Errorf("an answer to the deleted project's question: HTTP %d %s, want 404", r.status, r.body)
	}
	// Its refs are removed, since the repository can still be reached; nothing else of it is touched.
	if refs := hubRefs(t, f.repo); len(refs) != 0 {
		t.Errorf("refs/hub/ remain in %s: %v", f.repo, refs)
	}
	if _, err := os.Stat(filepath.Join(f.repo, ".git")); err != nil {
		t.Errorf("the git repository of %s is gone: %v", f.repo, err)
	}
	if b, err := os.ReadFile(f.doc("doc.md")); err != nil || !bytes.Equal(b, doc) {
		t.Errorf("delete touched the doc: %q %v", b, err)
	}
	if b, err := os.ReadFile(f.path("main.go")); err != nil || !bytes.Equal(b, code) {
		t.Errorf("delete touched the code: %q %v", b, err)
	}
	if b, err := os.ReadFile(filepath.Join(f.repo, "openspec.off", "project.md")); err != nil || string(b) != "# e2e\n" {
		t.Errorf("delete touched the main checkout: %q %v", b, err)
	}
	if got := mustGit(t, f.repo, "worktree", "list", "--porcelain"); !strings.Contains(got, "branch refs/heads/wt-w1") {
		t.Errorf("delete touched the repository's worktrees:\n%s", got)
	}
	if r := e.do(t, "DELETE", "/v1/projects/e2e", nil); r.status != 404 {
		t.Errorf("DELETE a project the hub no longer knows: HTTP %d %s, want 404", r.status, r.body)
	}

	t.Run("found again, it starts empty", func(t *testing.T) {
		if err := os.Rename(filepath.Join(f.repo, "openspec.off"), filepath.Join(f.repo, "openspec")); err != nil {
			t.Fatal(err)
		}
		p := e.project(t, "e2e")
		if p == nil || !p.There || p.Held != 0 || p.Priority != 0 {
			t.Fatalf("the project found again is %+v, want it there, with nothing held", p)
		}
		// Master's approvals were forgotten with it: the worktree's files wait as new ones.
		it := e.waitItem(t, "e2e", f.docItem("doc.md"))
		if it.State != "needs_review" || (it.Base != nil && *it.Base != "") {
			t.Errorf("the doc of the project found again: %+v, want it waiting with no base", it)
		}
		if b, _ := os.ReadFile(f.doc("doc.md")); !bytes.Equal(b, doc) {
			t.Errorf("finding the project again touched the doc")
		}
		// Nobody holds its worktree now, and the id of the holder before names no one.
		if w := f.worktree(t, "w1"); w == nil || w.Holder != nil || w.Unread != 0 {
			t.Errorf("the worktree of the project found again: %+v, want no holder", w)
		}
		if out := f.mcp.call(t, "read", map[string]any{"agent": f.agent}); !out.IsErr || !strings.Contains(out.Text, "nobody holds e2e/w1") {
			t.Errorf("the read of the holder before the delete: isError=%v %q, want a refusal: nobody holds the worktree", out.IsErr, out.Text)
		}
		var page struct {
			Questions []questionT `json:"questions"`
		}
		e.do(t, "GET", "/v1/projects/e2e/worktrees/w1", nil).decode(t, &page)
		if len(page.Questions) != 0 || asked() {
			t.Errorf("the project found again still holds the question: %+v", page.Questions)
		}
		// Taken again, the worktree's holders are counted from 1.
		if tk := f.mcp.take(t, f.dir); tk.Agent != "e2e/w1~1" || tk.Replaced != nil || tk.Unread != 0 {
			t.Errorf("a take in the project found again answered %+v, want e2e/w1~1 with nothing before it", tk)
		}
	})

	t.Run("a folder that is no longer there", func(t *testing.T) {
		repo := e2eMakeProject(t, e.workspace, "away")
		if p := e.project(t, "away"); p == nil || !p.There {
			t.Fatalf("the hub found no project away: %+v", e.projects(t))
		}
		if r := e.do(t, "PATCH", "/v1/projects/away", map[string]any{"priority": 4}); r.status != 200 {
			t.Fatalf("set the priority: HTTP %d %s", r.status, r.body)
		}
		if err := os.RemoveAll(repo); err != nil {
			t.Fatal(err)
		}
		// Its row stays until master deletes it.
		if p := e.project(t, "away"); p == nil || p.There || p.Priority != 4 || p.Repo != repo {
			t.Fatalf("a project whose folder is gone is listed as %+v, want there: false and its row kept", p)
		}
		if r := e.do(t, "DELETE", "/v1/projects/away", nil); r.status != 200 {
			t.Fatalf("DELETE a project whose folder is gone: HTTP %d %s", r.status, r.body)
		}
		if p := e.project(t, "away"); p != nil {
			t.Errorf("the deleted project is still listed: %+v", p)
		}
		if _, err := os.Stat(repo); !os.IsNotExist(err) {
			t.Errorf("delete made the folder again: %v", err)
		}
	})
}

// TestE2EStream: the stream sends hello first, then the changes: a project that was found, a file
// that changed, a worktree that got its holder, and an agent's mark.
func TestE2EStream(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})

	type sseEvent struct{ name, data string }
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", e.url+"/v1/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("GET /v1/stream: HTTP %d %s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	events := make(chan sseEvent, 256)
	go func() {
		defer close(events)
		defer resp.Body.Close()
		br := bufio.NewReader(resp.Body)
		var ev sseEvent
		for {
			line, err := br.ReadString('\n')
			if err != nil {
				return
			}
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "":
				if ev.name != "" || ev.data != "" {
					select {
					case events <- ev:
					case <-ctx.Done():
						return
					}
				}
				ev = sseEvent{}
			case strings.HasPrefix(line, ":"):
			case strings.HasPrefix(line, "event:"):
				ev.name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				ev.data += strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			}
		}
	}()
	// A change of a file is told at the hub's next look, every three seconds.
	next := func() (sseEvent, bool) {
		select {
		case ev, ok := <-events:
			return ev, ok
		case <-time.After(15 * time.Second):
			return sseEvent{}, false
		}
	}
	first, ok := next()
	if !ok || first.name != "hello" {
		t.Fatalf("the stream's first event is %+v (ok %v), want hello", first, ok)
	}

	// A project that is found is told, and so is a file of its worktree that changed.
	f := newFixture(t, e, "e2e")
	writeFile(t, f.doc("s.md"), []byte("stream\n"))
	var seen []string
	found := false
	for {
		ev, ok := next()
		if !ok {
			t.Fatalf("no items.changed for the changed file within 15s; events seen: %v", seen)
		}
		seen = append(seen, ev.name)
		if ev.name == "projects.changed" && strings.Contains(ev.data, `"id":"e2e"`) {
			found = true
		}
		if ev.name == "items.changed" {
			var d struct {
				Project string `json:"project"`
				Item    string `json:"item"`
			}
			json.Unmarshal([]byte(ev.data), &d)
			if d.Project == "e2e" && d.Item == f.docItem("s.md") {
				break
			}
		}
	}
	if !found {
		t.Errorf("no projects.changed for the project that was found; events seen: %v", seen)
	}

	// A take is told as a change of the project's worktrees; the holder's mark as the item's own
	// event, which carries the item as it is now: marked, by the holder's type, with its hash.
	f.hold(t)
	seen = nil
	for {
		ev, ok := next()
		if !ok {
			t.Fatalf("no worktrees.changed for the take within 15s; events seen: %v", seen)
		}
		seen = append(seen, ev.name)
		if ev.name == "worktrees.changed" && ev.data == `{"project":"e2e"}` {
			break
		}
	}
	f.mark(t, "openspec/s.md")
	seen = nil
	for {
		ev, ok := next()
		if !ok {
			t.Fatalf("no items.changed for the mark within 15s; events seen: %v", seen)
		}
		seen = append(seen, ev.name)
		if ev.name != "items.changed" {
			continue
		}
		var d struct {
			Project string `json:"project"`
			Item    string `json:"item"`
			Review  *itemT `json:"review"`
		}
		if err := json.Unmarshal([]byte(ev.data), &d); err != nil {
			t.Fatalf("an items.changed event does not read (%v): %s", err, ev.data)
		}
		if d.Project == "e2e" && d.Item == f.docItem("s.md") && d.Review != nil && d.Review.Marked {
			if d.Review.By != "cc" || d.Review.State != "needs_review" || d.Review.Hash != f.hash(t, "openspec/s.md") || d.Review.Worktree != "w1" {
				t.Errorf("the items.changed of the mark carries %+v, want the item by cc with its hash", d.Review)
			}
			break
		}
	}
	// The mark is followed by the inbox's event.
	for {
		ev, ok := next()
		if !ok {
			t.Fatalf("no inbox.changed after the mark within 15s; events seen: %v", seen)
		}
		seen = append(seen, ev.name)
		if ev.name == "inbox.changed" && ev.data == `{"project":"e2e"}` {
			break
		}
	}
}
