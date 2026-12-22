//go:debug winsymlink=0

// Command hub is the hub: serve runs it, mcp is an agent's MCP server, version prints the version.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"hub/internal/api"
	"hub/internal/core"
	"hub/internal/mcp"
	"hub/internal/qq"
	"hub/internal/sys"
)

// version is set when a release is built.
var version = "0.1.0"

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

const usage = `hub serve [--addr 127.0.0.1:46600] [--var <dir>] [--workspace <dir>] [--settings <dir>] [--ui <dir>] [--notify-after 1m]
          [--notify-soon 5s] [--pickup-after 5m] [--missing-grace 10s] [--vault <dir>] [--papers <address>]
          [--orca <program>] [--latexmk <program>] [--synctex <program>] [--build-settle 2s] [--build-limit 5m]
hub mcp --client cc|cx|ag [--url <hub>] [--var <dir>]
hub coordinator --project <id> [--terminal <handle> | --none | --show] [--url <hub>] [--var <dir>]
hub version`

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	switch args[0] {
	case "serve":
		return serve(args[1:], stderr)
	case "mcp":
		fs := flag.NewFlagSet("mcp", flag.ContinueOnError)
		fs.SetOutput(stderr)
		url := fs.String("url", "", "the hub's address")
		varDir := fs.String("var", defaultVar(), "the hub's store folder, where engine.json says its address")
		client := fs.String("client", "", "the type of the agent this server serves: cc, cx or ag")
		if !parse(fs, args[1:], stderr) {
			return 2
		}
		if err := core.CheckClient(*client); err != nil {
			fmt.Fprintln(stderr, "hub mcp: --client is cc, cx or ag: the CLI that starts this server names its own")
			return 2
		}
		s := &mcp.Server{URL: func() string { return hubURL(*url, *varDir) }, Version: version, Client: *client,
			Terminal: os.Getenv("ORCA_TERMINAL_HANDLE")}
		if err := s.Serve(context.Background(), stdin, stdout); err != nil {
			fmt.Fprintln(stderr, "hub mcp:", err)
			return 1
		}
		return 0
	case "coordinator":
		return coordinator(args[1:], stdout, stderr)
	case "version":
		fmt.Fprintln(stdout, version)
		return 0
	default:
		fmt.Fprintf(stderr, "hub: no command %q\n%s\n", args[0], usage)
		return 2
	}
}

// parse reads a command line whole: a word left over is a mistake, never ignored.
func parse(fs *flag.FlagSet, args []string, stderr io.Writer) bool {
	if err := fs.Parse(args); err != nil {
		return false
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "hub %s: %q was not read\n%s\n", fs.Name(), fs.Arg(0), usage)
		return false
	}
	return true
}

// defaultVar is the store folder beside the executable's folder: .dev/var for .dev/bin/hub.
func defaultVar() string {
	exe, err := os.Executable()
	if err != nil {
		return "var"
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	return filepath.Join(filepath.Dir(filepath.Dir(exe)), "var")
}

// hubURL finds the hub: --url, then HUB_URL, then the store's engine.json; "" for none.
func hubURL(flagURL, varDir string) string {
	if flagURL != "" {
		return strings.TrimRight(flagURL, "/")
	}
	if u := os.Getenv("HUB_URL"); u != "" {
		return strings.TrimRight(u, "/")
	}
	b, err := os.ReadFile(filepath.Join(varDir, "engine.json"))
	if err != nil {
		return ""
	}
	var info struct {
		URL string `json:"url"`
	}
	if json.Unmarshal(b, &info) != nil {
		return ""
	}
	return strings.TrimRight(info.URL, "/")
}

func serve(args []string, stderr io.Writer) int {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(stderr)
	addr := fs.String("addr", "127.0.0.1:46600", "where the hub listens: this machine only; port 0 picks a free one")
	varDir := fs.String("var", defaultVar(), "the store's folder")
	workspace := fs.String("workspace", "", "the workspace whose 01-projects and 03-present hold the projects (default: two folders above the store)")
	settings := fs.String("settings", "", "the settings folder holding env (default: <workspace>/.settings, read only by the hub whose store is <workspace>/.dev/var)")
	ui := fs.String("ui", "", "a folder of the built page, served at /")
	notifyAfter := fs.Duration("notify-after", time.Minute, "how long Notify gathers before it tells master")
	notifySoon := fs.Duration("notify-soon", 5*time.Second, "how long Notify gathers a question")
	pickup := fs.Duration("pickup-after", 5*time.Minute, "how long what master sent may stay unread by its holder before it stands as not picked up")
	platform := fs.String("notify-platform", "", "an address that stands in for QQ's own (tests only)")
	grace := fs.Duration("missing-grace", 10*time.Second, "how long a file must stay gone before its deletion waits for master")
	vault := fs.String("vault", "", "the vault's folder, read for the page (default: <workspace>/00-brain)")
	papers := fs.String("papers", "", `the papers service's address, to which /v1/papers is passed ("" for none)`)
	orca := fs.String("orca", sys.Orca(), `Orca's command line, by which a holder is woken ("" for none)`)
	latexmk := fs.String("latexmk", "latexmk", `the program that builds LaTeX documents, found on PATH ("" for none)`)
	synctex := fs.String("synctex", "synctex", `the program that reads a build's SyncTeX data, found on PATH ("" for none)`)
	buildSettle := fs.Duration("build-settle", 2*time.Second, "how long a document's sources must stand unchanged before it is built")
	buildLimit := fs.Duration("build-limit", 5*time.Minute, "how long one build of a document may take")
	if !parse(fs, args, stderr) {
		return 2
	}
	// The store's folder as a full path: the workspace is found from it, and a path given with a
	// final slash or from the folder the hub was started in names the same store.
	if abs, err := filepath.Abs(*varDir); err == nil {
		*varDir = abs
	}
	if *workspace == "" {
		*workspace = filepath.Dir(filepath.Dir(*varDir))
	}
	// Only the workspace's own hub reads the settings: one on another store reads no settings
	// folder unless one is named, and so cannot message master.
	if *settings == "" && ownStore(*varDir, *workspace) {
		*settings = filepath.Join(*workspace, ".settings")
	}
	if *vault == "" {
		*vault = filepath.Join(*workspace, "00-brain")
	}
	if abs, err := filepath.Abs(*vault); err == nil {
		*vault = abs
	}
	host, _, err := net.SplitHostPort(*addr)
	if err != nil || !(host == "127.0.0.1" || host == "localhost" || host == "::1") {
		fmt.Fprintln(stderr, "hub serve: --addr listens on this machine only (127.0.0.1:<port>)")
		return 2
	}
	// Every log line is cleaned of the settings' values and of every token the channel held.
	channel := qq.New(*settings, *platform)
	logf := func(format string, a ...any) {
		fmt.Fprintf(stderr, "%s %s\n", time.Now().UTC().Format(time.RFC3339), channel.TakeOut(fmt.Sprintf(format, a...)))
	}
	if err := os.MkdirAll(*varDir, 0o755); err != nil {
		logf("start: %v", err)
		return 1
	}
	unlock, err := lockVar(*varDir)
	if err != nil {
		logf("start: %v", err)
		return 1
	}
	defer unlock()
	notifier := core.NewNotifier(*notifyAfter, channel, logf)
	notifier.Soon = *notifySoon
	// The wake needs Orca's command line: where there is none, no holder is woken, and what master
	// sent waits for its holder's read all the same.
	var wake func(context.Context, core.Wake) error
	if *orca != "" {
		if st, err := os.Stat(*orca); err == nil && sys.Runnable(*orca, st) {
			wake = core.OrcaWake(*orca)
		} else {
			logf("start: --orca %s is no program: no holder is woken", *orca)
		}
	}
	// The builds need latexmk: where it is not found, no document is built.
	program := ""
	if *latexmk != "" {
		if found, err := exec.LookPath(*latexmk); err == nil {
			if program, err = filepath.Abs(found); err != nil {
				program = found
			}
		} else {
			logf("start: --latexmk %s is no program on PATH: no LaTeX document is built", *latexmk)
		}
	}
	// A comment on a paper's PDF is found in its sources by SyncTeX: where the program is not
	// found, by the words under it alone.
	synctexProgram := ""
	if *synctex != "" && program != "" {
		if found, err := exec.LookPath(*synctex); err == nil {
			if synctexProgram, err = filepath.Abs(found); err != nil {
				synctexProgram = found
			}
		} else {
			logf("start: --synctex %s is no program on PATH: a comment on a paper's PDF is found in its sources by its words alone", *synctex)
		}
	}
	e, err := core.Open(core.Config{Var: *varDir, Workspace: *workspace, Vault: *vault, Notify: notifier, Log: logf, MissingGrace: *grace,
		PickupAfter: *pickup, Wake: wake, Latexmk: program, Synctex: synctexProgram, BuildSettle: *buildSettle, BuildLimit: *buildLimit})
	if err != nil {
		logf("start: %v", err)
		return 1
	}
	defer e.Close()
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		logf("start: %v", err)
		return 1
	}
	url := "http://" + ln.Addr().String()
	base, endRequests := context.WithCancel(context.Background())
	defer endRequests()
	srv := &http.Server{Handler: (&api.Server{E: e, Version: version, UI: *ui, Papers: *papers, Log: logf}).Handler(),
		BaseContext: func(net.Listener) context.Context { return base }}
	info, _ := json.Marshal(map[string]any{"url": url, "pid": os.Getpid(), "version": version, "started_at": time.Now().UTC().Format(time.RFC3339)})
	enginePath := filepath.Join(*varDir, "engine.json")
	if err := os.WriteFile(enginePath, info, 0o644); err != nil {
		logf("start: %v", err)
		return 1
	}
	defer os.Remove(enginePath)
	logf("start version=%s url=%s var=%s workspace=%s vault=%s papers=%s", version, url, *varDir, *workspace, *vault, *papers)
	if *ui != "" {
		if st, err := os.Stat(filepath.Join(*ui, "index.html")); err != nil || !st.Mode().IsRegular() {
			logf("start: --ui %s holds no index.html: there is no page until it is built", *ui)
		}
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	stopped := make(chan struct{})
	go func() {
		<-sig
		// The stream's calls end first; calls under way finish before the store closes.
		e.Stop()
		endRequests()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
		close(stopped)
	}()
	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logf("serve: %v", err)
		return 1
	}
	<-stopped
	logf("stop")
	return 0
}

// ownStore says whether the store folder is the workspace's own, <workspace>/.dev/var, where
// links lead.
func ownStore(varDir, workspace string) bool {
	real := func(p string) string {
		if abs, err := filepath.Abs(p); err == nil {
			p = abs
		}
		if r, err := filepath.EvalSymlinks(p); err == nil {
			return r
		}
		return filepath.Clean(p)
	}
	return real(varDir) == real(filepath.Join(workspace, ".dev", "var"))
}

// lockVar holds the store's lock: one store has one hub.
func lockVar(dir string) (func(), error) {
	f, err := os.OpenFile(filepath.Join(dir, "lock"), os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return nil, err
	}
	unlock, err := sys.Lock(f)
	if err != nil {
		f.Close()
		return nil, fmt.Errorf("another hub runs on the store %s", dir)
	}
	return func() { unlock(); f.Close() }, nil
}
