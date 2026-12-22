package workspace

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"hub/internal/sys"
)

// The MCP servers Cortex can run itself: one of each on this machine, for every session, listening
// on this machine alone. mcp.local.json says which ones it runs ("run": true) and at which address.
// What they are made of lies in .dev/servers.

const serversDir = ".dev/servers"

// shared is one of these servers.
type shared struct {
	name, about string
	port        int
	node        string   // the script Node runs, in node_modules
	module      []string // or what the Python of its own environment runs
	args        func(port string) []string
	env         map[string]string
}

var catalogue = []shared{
	{name: "zotero", about: "your Zotero library", port: 8943, module: []string{"-m", "zotero_mcp"},
		args: func(port string) []string {
			return []string{"serve", "--transport", "streamable-http", "--host", "127.0.0.1", "--port", port}
		},
		env: map[string]string{"ZOTERO_MCP_TOOLSETS": "default,-chatgpt-connector", "PYTHONUTF8": "1"}},
	{name: "paper-search", about: "searching and downloading papers", port: 8944, module: []string{"paper_search.py"},
		args: func(port string) []string { return []string{"--port", port} },
		env:  map[string]string{"PYTHONUTF8": "1"}},
	{name: "playwright", about: "a browser, the installed Google Chrome", port: 8941, node: "@playwright/mcp/cli.js",
		args: func(port string) []string {
			return []string{"--headless", "--isolated", "--host", "127.0.0.1", "--port", port}
		}},
	{name: "context7", about: "the documentation of libraries", port: 8942, node: "@upstash/context7-mcp/dist/index.js",
		args: func(port string) []string { return []string{"--transport", "http", "--port", port} },
		env:  map[string]string{"MCP_AUTH_ENFORCEMENT": "observe", "OTEL_SDK_DISABLED": "true"}},
}

func known(name string) (shared, bool) {
	for _, s := range catalogue {
		if s.name == name {
			return s, true
		}
	}
	return shared{}, false
}

func offered() string {
	var out []string
	for _, s := range catalogue {
		out = append(out, s.name)
	}
	return strings.Join(out, ", ")
}

// portOf reads the port of an address on this machine.
func portOf(address string) (string, error) {
	u, err := url.Parse(address)
	if err != nil {
		return "", err
	}
	if n, err := strconv.Atoi(u.Port()); err != nil || n < 1 || n > 65535 || u.Hostname() != "127.0.0.1" || u.Path != "/mcp" {
		return "", fmt.Errorf("%q is no address Cortex can run a server at: it has the form http://127.0.0.1:<port>/mcp", address)
	}
	return u.Port(), nil
}

// environments lie here, one for each of these servers that is Python.
func (w *W) environmentOf(name string) string { return w.path(".uv", "envs", "mcp-"+name) }

func pythonIn(env string) string {
	if sys.Windows {
		return filepath.Join(env, "Scripts", "python.exe")
	}
	return filepath.Join(env, "bin", "python")
}

// service is how one of the servers is run at an address.
func (w *W) service(s shared, address string) (Service, error) {
	port, err := portOf(address)
	if err != nil {
		return Service{}, err
	}
	out := Service{Name: "cortex-mcp-" + s.name, About: "Cortex shared MCP server " + s.name + " (127.0.0.1:" + port + ")",
		Look: address, Always: true, Env: map[string]string{}}
	for k, v := range s.env {
		out.Env[k] = v
	}
	dir := w.path(filepath.FromSlash(serversDir))
	if s.node != "" {
		if out.Bin, err = exec.LookPath("node"); err != nil {
			return Service{}, errors.New("Node.js is not on the PATH")
		}
		out.Env["CORTEX_MCP_PORT"] = port
		// The guard keeps the server on this machine, and refuses a page of another site.
		out.Args = []string{"--require", filepath.Join(dir, "loopback.cjs"), filepath.Join(dir, "node_modules", filepath.FromSlash(s.node))}
	} else {
		out.Bin = pythonIn(w.environmentOf(s.name))
		out.Args = append(out.Args, s.module...)
		if last := &out.Args[len(out.Args)-1]; strings.HasSuffix(*last, ".py") {
			*last = filepath.Join(dir, *last)
		}
	}
	out.Args = append(out.Args, s.args(port)...)
	return out, nil
}

// shared are the servers mcp.local.json has Cortex run, in the catalogue's order.
func (w *W) shared() ([]Service, error) {
	own, err := w.servers()
	if err != nil {
		return nil, err
	}
	var out []Service
	for _, s := range catalogue {
		if own[s.name].Run {
			v, err := w.service(s, own[s.name].URL)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", s.name, err)
			}
			out = append(out, v)
		}
	}
	for name, v := range own {
		if _, ok := known(name); v.Run && !ok {
			return nil, fmt.Errorf(`%s says "run" of %s, which Cortex has no way to run: it knows %s`, localServers, name, offered())
		}
	}
	return out, nil
}

// mark writes into mcp.local.json that Cortex runs a server at an address, or with "" takes the
// server out. Everything else in the file stays as it is.
func (w *W) mark(name, address string) error {
	if _, err := w.servers(); err != nil { // takes an earlier .mcp.json over
		return err
	}
	file := map[string]json.RawMessage{}
	b, err := os.ReadFile(w.path(localServers))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if err == nil {
		if err := json.Unmarshal(b, &file); err != nil {
			return fmt.Errorf("%s does not read: %w", localServers, err)
		}
	}
	list := map[string]json.RawMessage{}
	if file["servers"] != nil {
		if err := json.Unmarshal(file["servers"], &list); err != nil {
			return fmt.Errorf("%s does not read: %w", localServers, err)
		}
	}
	delete(list, name)
	if address != "" {
		list[name], _ = json.Marshal(server{URL: address, Run: true})
	}
	file["servers"], _ = json.Marshal(list)
	at := w.path(localServers)
	if err := os.WriteFile(at+".new", pretty(file), 0o600); err != nil {
		return err
	}
	return os.Rename(at+".new", at)
}

// made is the mark in a folder of packages: the hash of all it was made from.
const made = ".cortex-made"

// sum hashes files and whole folders, by their names and what they hold.
func sum(words []string, paths ...string) (string, error) {
	h := sha256.New()
	for _, s := range words {
		fmt.Fprintf(h, "%q\n", s)
	}
	for _, p := range paths {
		err := filepath.WalkDir(p, func(at string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() && (d.Name() == "__pycache__" || d.Name() == ".pytest_cache") {
				return filepath.SkipDir
			}
			if !d.Type().IsRegular() {
				return nil
			}
			b, err := os.ReadFile(at)
			rel, _ := filepath.Rel(filepath.Dir(p), at)
			fmt.Fprintf(h, "%q %x\n", filepath.ToSlash(rel), sha256.Sum256(b))
			return err
		})
		if err != nil {
			return "", err
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func standing(dir, want string) bool {
	b, err := os.ReadFile(filepath.Join(dir, made))
	return err == nil && strings.TrimSpace(string(b)) == want
}

// paperSearch is the source of paper-search: the one in this workspace where there is one, else its
// publisher's, at the commit this was tried with.
const paperSearch = "git+https://github.com/openags/paper-search-mcp.git@808e462a824ce6b26fdccbed352b4bf47d7b84cb"

// prepare gets a server's packages where they are not there as its lists say, and says whether it
// had to. What stands is left alone, so it needs no network a second time.
func (w *W) prepare(s shared) (bool, error) {
	dir := w.path(filepath.FromSlash(serversDir))
	if s.node != "" {
		into := filepath.Join(dir, "node_modules")
		want, err := sum(nil, filepath.Join(dir, "package-lock.json"))
		if err != nil || standing(into, want) {
			return false, err
		}
		npm, err := exec.LookPath("npm")
		if err != nil {
			return false, errors.New("npm is not on the PATH: it comes with Node.js")
		}
		cmd := exec.Command(npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund")
		cmd.Dir = dir
		sys.Quiet(cmd)
		if out, err := cmd.CombinedOutput(); err != nil {
			return false, fmt.Errorf("npm ci in %s: %w\n%s", serversDir, err, out)
		}
		return true, os.WriteFile(filepath.Join(into, made), []byte(want+"\n"), 0o644)
	}
	env, list := w.environmentOf(s.name), filepath.Join(dir, s.name+".txt")
	words, paths := []string{w.Root}, []string{list} // an environment names its own place
	source := ""
	if s.name == "paper-search" {
		source = paperSearch
		if own := filepath.Join(dir, "paper-search-mcp"); isDir(own) {
			at := filepath.ToSlash(own)
			if !strings.HasPrefix(at, "/") {
				at = "/" + at
			}
			source = (&url.URL{Scheme: "file", Path: at}).String()
			paths = append(paths, own)
		}
		words = append(words, source)
	}
	want, err := sum(words, paths...)
	if err != nil || standing(env, want) && exec.Command(pythonIn(env), "-c", "").Run() == nil {
		return false, err
	}
	if exec.Command(pythonIn(env), "-c", "").Run() != nil {
		if err := w.uv("venv", "--quiet", "--clear", "--python", python312(), env); err != nil {
			return false, err
		}
	}
	args := []string{"pip", "sync", "--quiet", "--python", env, list}
	if source != "" {
		// In one step with the list: uv builds before it changes the environment, so a source that
		// does not build leaves what was there.
		more, err := os.CreateTemp("", "cortex-*.txt")
		if err != nil {
			return false, err
		}
		defer os.Remove(more.Name())
		fmt.Fprintf(more, "paper-search-mcp @ %s\n", source)
		if err := more.Close(); err != nil {
			return false, err
		}
		args = append(args, "--reinstall-package", "paper-search-mcp", more.Name())
	}
	if err := w.uv(args...); err != nil {
		return false, err
	}
	return true, os.WriteFile(filepath.Join(env, made), []byte(want+"\n"), 0o644)
}

// python312 names the Python of the environments. On Windows for ARM it is the one for x64, which runs
// there too: some packages have no build for ARM on Windows.
func python312() string {
	if sys.Windows && runtime.GOARCH == "arm64" {
		return "cpython-3.12-windows-x86_64-none"
	}
	return "3.12"
}

// uv runs uv, with its cache and its Pythons in the workspace.
func (w *W) uv(args ...string) error {
	uv := w.path(".uv", "bin", sys.Exe("uv"))
	if _, err := os.Stat(uv); err != nil {
		if uv, err = exec.LookPath("uv"); err != nil {
			return errors.New("uv is not there, and the Python environments are made with it: https://docs.astral.sh/uv/")
		}
	}
	cmd := exec.Command(uv, args...)
	cmd.Env = append(os.Environ(), "UV_NO_CONFIG=1", "UV_PYTHON_PREFERENCE=only-managed",
		"UV_CACHE_DIR="+w.path(".uv", "cache"), "UV_PYTHON_INSTALL_DIR="+w.path(".uv", "python"))
	sys.Quiet(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("uv %s: %w\n%s", strings.Join(args, " "), err, out)
	}
	return nil
}

// keepServers gets the servers mcp.local.json has Cortex run onto this machine and starts them; one
// that runs as it should is not disturbed.
func (w *W) keepServers() error {
	list, err := w.shared()
	if err != nil {
		return err
	}
	return w.bring(list, false)
}

// bring gets servers what they need, starts them and waits until each answers. Those that need
// nothing new are started again only with always. One that cannot run here is said and left, the
// others go on.
func (w *W) bring(list []Service, always bool) error {
	var bad []string
	left := func(v Service, err error) {
		name := strings.TrimPrefix(v.Name, "cortex-mcp-")
		fmt.Fprintf(w.Err, "left     %s: %v\n", name, err)
		bad = append(bad, name)
	}
	// Windows runs all of them in one program, so all are ready before any is started.
	var again, same []Service
	for _, v := range list {
		s, _ := known(strings.TrimPrefix(v.Name, "cortex-mcp-"))
		fresh, err := w.prepare(s)
		switch {
		case err != nil:
			left(v, err)
		case fresh || always:
			again = append(again, v)
		default:
			same = append(same, v)
		}
	}
	var started []Service
	for _, some := range []struct {
		list   []Service
		always bool
	}{{again, true}, {same, false}} {
		if len(some.list) == 0 {
			continue
		}
		err := w.install(some.list, some.always)
		if errors.Is(err, errNoManager) {
			for _, v := range some.list {
				w.say("ready", "%s: `cortex run` starts it with the hub, since this machine has no systemd user session", v.Name)
			}
			continue
		}
		if err != nil {
			for _, v := range some.list {
				left(v, err)
			}
			continue
		}
		started = append(started, some.list...)
	}
	for _, v := range started {
		if err := w.said(v, time.Minute); err != nil {
			left(v, err)
		}
	}
	if len(bad) > 0 {
		return fmt.Errorf("not running: %s", strings.Join(bad, ", "))
	}
	return nil
}

// said waits, at most for the time given, for a server's answer and says it.
func (w *W) said(v Service, wait time.Duration) error {
	end := time.Now().Add(wait)
	for {
		tools, err := talk(v.Look)
		if err == nil {
			if err := refuses(v.Look); err != nil {
				return err
			}
			w.say("ok", "%s answers at %s: %d tools", v.Name, v.Look, tools)
			return nil
		}
		if time.Now().After(end) {
			return fmt.Errorf("it does not answer at %s: %w", v.Look, err)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

// Shared does one thing with the MCP servers Cortex runs: install, remove, restart, check or, with
// nothing named, list them.
func (w *W) Shared(what string, chosen []string) error {
	own, err := w.servers()
	if err != nil {
		return err
	}
	for _, name := range chosen {
		s, ok := known(name)
		if !ok {
			return fmt.Errorf("Cortex has no server %q: it knows %s", name, offered())
		}
		if what == "install" {
			continue
		}
		if !own[s.name].Run {
			return fmt.Errorf("Cortex does not run %s", name)
		}
	}
	switch what {
	case "", "list":
		for _, s := range catalogue {
			v := own[s.name]
			state := "not used"
			switch {
			case v.Run:
				state = "Cortex runs it at " + v.URL
			case v.URL != "":
				state = "another program's, at " + v.URL
			case v.Command != "":
				state = "started by each session: " + v.Command
			}
			fmt.Fprintf(w.Out, "%-13s %-40s %s\n", s.name, s.about, state)
		}
		return nil
	case "install":
		if len(chosen) == 0 {
			return fmt.Errorf("name the servers: %s", offered())
		}
		var list []Service
		for _, name := range chosen {
			s, _ := known(name)
			address := own[name].URL
			if _, err := portOf(address); err != nil {
				address = fmt.Sprintf("http://127.0.0.1:%d/mcp", s.port)
			}
			v, err := w.service(s, address)
			if err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			if err := w.mark(name, address); err != nil {
				return err
			}
			list = append(list, v)
		}
		err := w.bring(list, true)
		if e := w.configs(); err == nil {
			err = e
		}
		return err
	}
	list, err := w.shared()
	if err != nil {
		return err
	}
	if len(chosen) > 0 {
		all := list
		list = nil
		for _, v := range all {
			for _, name := range chosen {
				if v.Name == "cortex-mcp-"+name {
					list = append(list, v)
				}
			}
		}
	}
	switch what {
	case "remove":
		if len(chosen) == 0 {
			return errors.New("name the servers to remove")
		}
		for _, v := range list {
			if err := w.mark(strings.TrimPrefix(v.Name, "cortex-mcp-"), ""); err != nil {
				return err
			}
			if err := w.drop([]Service{v}); err != nil {
				return err
			}
			w.say("removed", "%s; its packages stay", v.Name)
		}
		return w.configs()
	case "restart", "check":
		if what == "restart" {
			if err := w.control("restart", list); err != nil {
				return err
			}
		}
		var bad []string
		for _, v := range list {
			wait := time.Duration(0)
			if what == "restart" {
				wait = time.Minute
			}
			if err := w.said(v, wait); err != nil {
				fmt.Fprintf(w.Err, "missing  %s: %v\n", v.Name, err)
				bad = append(bad, v.Name)
			}
		}
		if len(bad) > 0 {
			return fmt.Errorf("not as they should be: %s", strings.Join(bad, ", "))
		}
		return nil
	}
	return fmt.Errorf("no such thing to do with the servers: %q (install, remove, restart, check, list)", what)
}

var talker = &http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{Proxy: nil, DisableKeepAlives: true}}

const hello = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cortex-check","version":"1"}}}`

// post sends an MCP server one message and answers the reply's result: the server answers in JSON,
// or in a stream of events of which one holds the reply.
func post(address, message string, headers map[string]string) (json.RawMessage, http.Header, error) {
	req, err := http.NewRequest("POST", address, strings.NewReader(message))
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	for k, v := range headers {
		if k == "Host" {
			req.Host = v
		} else if v != "" {
			req.Header.Set(k, v)
		}
	}
	resp, err := talker.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusAccepted {
		return nil, resp.Header, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, resp.Header, status(resp.StatusCode)
	}
	body := io.LimitReader(resp.Body, 8<<20)
	read := func(b []byte) (json.RawMessage, bool, error) {
		var m struct {
			ID     *int
			Result json.RawMessage
			Error  json.RawMessage
		}
		if json.Unmarshal(b, &m) != nil || m.ID == nil {
			return nil, false, nil
		}
		if m.Error != nil {
			return nil, true, fmt.Errorf("the server says %s", m.Error)
		}
		return m.Result, true, nil
	}
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		b, err := io.ReadAll(body)
		if err != nil {
			return nil, nil, err
		}
		got, ok, err := read(b)
		if err == nil && !ok {
			err = errors.New("the answer is no MCP message")
		}
		return got, resp.Header, err
	}
	lines := bufio.NewReader(body)
	var data []byte
	for {
		line, err := lines.ReadBytes('\n')
		line = bytes.TrimRight(line, "\r\n")
		if rest, ok := bytes.CutPrefix(line, []byte("data:")); ok {
			data = append(append(data, bytes.TrimPrefix(rest, []byte(" "))...), '\n')
		} else if len(line) == 0 && len(data) > 0 {
			if got, ok, err := read(data); ok {
				return got, resp.Header, err
			}
			data = nil
		}
		if err != nil {
			return nil, nil, errors.New("the stream ended before the reply")
		}
	}
}

type status int

func (s status) Error() string { return fmt.Sprintf("HTTP %d", int(s)) }

// talk opens a session with an MCP server and counts the tools it offers.
func talk(address string) (int, error) {
	first, head, err := post(address, hello, nil)
	if err != nil {
		return 0, err
	}
	var begun struct{ ProtocolVersion string }
	if json.Unmarshal(first, &begun); begun.ProtocolVersion == "" {
		return 0, errors.New("it is no MCP server")
	}
	session := map[string]string{"Mcp-Session-Id": head.Get("Mcp-Session-Id"), "MCP-Protocol-Version": begun.ProtocolVersion}
	defer func() { // a server may refuse that a client ends its session: that is no fault
		if req, err := http.NewRequest("DELETE", address, nil); err == nil && session["Mcp-Session-Id"] != "" {
			for k, v := range session {
				req.Header.Set(k, v)
			}
			if resp, err := talker.Do(req); err == nil {
				resp.Body.Close()
			}
		}
	}()
	if _, _, err := post(address, `{"jsonrpc":"2.0","method":"notifications/initialized"}`, session); err != nil {
		return 0, err
	}
	count, cursor := 0, ""
	for id := 2; id < 50; id++ {
		params := map[string]string{}
		if cursor != "" {
			params["cursor"] = cursor
		}
		message, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "method": "tools/list", "params": params})
		got, _, err := post(address, string(message), session)
		if err != nil {
			return 0, err
		}
		var page struct {
			Tools      []json.RawMessage
			NextCursor string
		}
		if err := json.Unmarshal(got, &page); err != nil {
			return 0, err
		}
		count += len(page.Tools)
		if cursor = page.NextCursor; cursor == "" {
			break
		}
	}
	return count, nil
}

// refuses says whether a server turns away what a page of another site would send: these servers have
// no password, so that check is what keeps such a page from them.
func refuses(address string) error {
	u, err := url.Parse(address)
	if err != nil {
		return err
	}
	for _, c := range []struct {
		header, value string
		want          status
	}{{"Host", "foreign.invalid:" + u.Port(), http.StatusMisdirectedRequest}, {"Origin", "http://foreign.invalid", http.StatusForbidden}} {
		_, _, err := post(address, hello, map[string]string{c.header: c.value})
		var got status
		if !errors.As(err, &got) || got != c.want {
			return fmt.Errorf("it does not refuse a foreign %s (%v)", c.header, err)
		}
	}
	return nil
}

// variables writes a service's own variables in one order.
func (s Service) variables() []string {
	var out []string
	for k, v := range s.Env {
		out = append(out, k+"="+v)
	}
	sort.Strings(out)
	return out
}
