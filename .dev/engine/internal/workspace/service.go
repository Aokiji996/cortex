package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"

	"hub/internal/sys"
)

// Service is one of the two programs that run in the background.
type Service struct {
	Name  string // the hub's or the papers service's name: cortex-hub, cortex-hub-papers
	About string
	Bin   string
	Args  []string
	Look  string // an address that answers while it runs
	After string // the one that starts before it

	Env    map[string]string // variables of its own
	Always bool              // started again also after it ended without an error
}

// Port is where the hub listens, on this machine only.
// CORTEX_PORT names another, for a second workspace or a test.
func Port() int {
	if n, err := strconv.Atoi(os.Getenv("CORTEX_PORT")); err == nil && n > 0 && n < 65535 {
		return n
	}
	return 46600
}

// papersPort is where the papers service listens; CORTEX_PAPERS_PORT names another.
func papersPort() int {
	if n, err := strconv.Atoi(os.Getenv("CORTEX_PAPERS_PORT")); err == nil && n > 0 && n < 65536 {
		return n
	}
	return Port() + 1
}

// Services are the hub and the papers service as this workspace runs them.
func (w *W) Services() []Service {
	hub, papers := fmt.Sprintf("127.0.0.1:%d", Port()), fmt.Sprintf("127.0.0.1:%d", papersPort())
	return []Service{
		{Name: "cortex-hub", About: "Cortex hub (" + hub + ")", Bin: w.path(".dev", "bin", sys.Exe("hub")),
			Args: []string{"serve", "--addr", hub, "--var", w.path(".dev", "var"), "--ui", w.path(".dev", "ui", "dist"), "--papers", "http://" + papers},
			Look: "http://" + hub + "/v1/health"},
		{Name: "cortex-hub-papers", About: "Cortex papers service cortex-papers (" + papers + ")", Bin: w.path(".dev", "bin", sys.Exe("cortex-papers")),
			Args: []string{"serve", "--addr", papers, "--var", w.path(".dev", "var", "papers"),
				"--papers-dir", w.path("01-projects", "library", "openspec", "papers"), "--upkeep-dir", w.path("00-brain", "02-papers"), "--engine", "http://" + hub},
			Look: "http://" + papers + "/v1/papers", After: "cortex-hub"},
	}
}

// Built says what of the programs and the page is missing.
func (w *W) Built() error {
	need := []string{w.path(".dev", "ui", "dist", "index.html")}
	for _, s := range w.Services() {
		need = append(need, s.Bin)
	}
	for _, p := range need {
		if st, err := os.Stat(p); err != nil || !st.Mode().IsRegular() {
			return fmt.Errorf("%s is not there: run the installer, or build it with .dev/service/build.sh", p)
		}
	}
	return nil
}

var looker = &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{Proxy: nil}}

func look(url string) ([]byte, error) {
	resp, err := looker.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err == nil && resp.StatusCode != http.StatusOK {
		err = fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return b, err
}

// Answering waits, at most for the time given, until both programs answer, and says what they say.
func (w *W) Answering(wait time.Duration) error {
	end := time.Now().Add(wait)
	for _, s := range w.Services() {
		for {
			b, err := look(s.Look)
			if err == nil {
				if s.After == "" {
					var health struct {
						Version, Orca, Latexmk string
					}
					json.Unmarshal(b, &health)
					w.say("ok", "%s answers: version %s, Orca %s, latexmk %s", s.Name, health.Version, health.Orca, health.Latexmk)
				} else if err := w.passedOn(b); err != nil {
					return err
				}
				break
			}
			if time.Now().After(end) {
				return fmt.Errorf("%s does not answer at %s: %v", s.Name, s.Look, err)
			}
			time.Sleep(200 * time.Millisecond)
		}
	}
	return nil
}

// passedOn says whether the hub passes the page's questions about papers on to the service that
// answered own, and not to another one.
func (w *W) passedOn(own []byte) error {
	type state struct {
		Folder, Problem, State string
		Items, Reads           int
	}
	var mine, through state
	json.Unmarshal(own, &mine)
	at := fmt.Sprintf("http://127.0.0.1:%d/v1/papers", Port())
	b, err := look(at)
	if err != nil {
		return fmt.Errorf("the hub does not pass /v1/papers on (%v): cortex service install writes how it is started", err)
	}
	json.Unmarshal(b, &through)
	if through.Folder != mine.Folder {
		return fmt.Errorf("the hub passes /v1/papers on to another papers service than the one on port %d", papersPort())
	}
	if _, err := look(at + "/job-kinds"); err != nil {
		return fmt.Errorf("the papers service serves no jobs (%v): cortex service install writes how it is started", err)
	}
	w.say("ok", "cortex-hub-papers answers: index %s, %d papers, %d reads; the hub passes /v1/papers on to it", mine.State, mine.Items, mine.Reads)
	if mine.Problem != "" {
		w.say("note", "the papers' index says: %s", mine.Problem)
	}
	return nil
}

// Page is the address of the hub's page.
func Page() string { return fmt.Sprintf("http://127.0.0.1:%d/", Port()) }

// How often a program that ends is started again before Run gives up.
const (
	restartAfter = 3 * time.Second
	restartsMost = 5
	restartsIn   = time.Minute
)

// Run runs both programs until it is stopped, and starts again one that ends by itself. It is what
// Windows runs in the background, and what a machine without a service manager runs by hand. With
// logs, what they print goes to .dev/var/log, else to this program's own output.
func (w *W) Run(ctx context.Context, logs bool) error {
	if err := w.Built(); err != nil {
		return err
	}
	if err := os.MkdirAll(w.path(".dev", "var", "log"), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(w.path(".dev", "var", "run.lock"), os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	free, err := sys.Lock(f)
	if err != nil {
		return errors.New("cortex run is running already in this workspace")
	}
	defer free()
	pid := w.path(".dev", "var", "run.pid")
	if err := os.WriteFile(pid, []byte(strconv.Itoa(os.Getpid())), 0o644); err != nil {
		return err
	}
	defer os.Remove(pid)
	ctx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, end := context.WithCancelCause(ctx)
	defer end(nil)
	var wg sync.WaitGroup
	for _, s := range w.Services() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := w.keep(ctx, s, logs); err != nil {
				end(err)
			}
		}()
	}
	servers, err := w.shared()
	if err != nil {
		fmt.Fprintf(w.Err, "left     the MCP servers: %v\n", err)
	}
	for _, s := range append(servers, w.always()...) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := w.keep(ctx, s, logs); err != nil { // the hub goes on without it
				fmt.Fprintf(w.Err, "left     %v\n", err)
			}
		}()
	}
	wg.Wait()
	if err := context.Cause(ctx); err != nil && !errors.Is(err, context.Canceled) {
		return err
	}
	return nil
}

func (w *W) keep(ctx context.Context, s Service, logs bool) error {
	var ends []time.Time
	for {
		cmd := exec.Command(s.Bin, s.Args...)
		cmd.Dir = w.Root
		if len(s.Env) > 0 {
			cmd.Env = append(os.Environ(), s.variables()...)
		}
		cmd.Stdout, cmd.Stderr = w.Out, w.Err
		if logs {
			f, err := os.OpenFile(w.path(".dev", "var", "log", s.Name+".log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
			if err != nil {
				return err
			}
			cmd.Stdout, cmd.Stderr = f, f
			defer f.Close()
		}
		sys.Quiet(cmd)
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("%s could not be started: %w", s.Name, err)
		}
		sys.Tether(cmd)
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		var ended error
		select {
		case <-ctx.Done():
			sys.Stop(cmd)
			select {
			case <-done:
			case <-time.After(15 * time.Second):
				cmd.Process.Kill()
				<-done
			}
			return nil
		case ended = <-done:
		}
		now := time.Now()
		ends = append(ends, now)
		for len(ends) > 0 && now.Sub(ends[0]) > restartsIn {
			ends = ends[1:]
		}
		if len(ends) >= restartsMost {
			return fmt.Errorf("%s ended %d times within a minute, the last time with: %v", s.Name, len(ends), ended)
		}
		fmt.Fprintf(w.Err, "%s ended (%v): it is started again\n", s.Name, ended)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(restartAfter):
		}
	}
}

// errNoManager is said where nothing on this machine keeps programs running for a user: a
// container, or a WSL without systemd.
var errNoManager = errors.New("this machine has no systemd user session: keep `cortex run` running instead")

// Manage does one thing with the background services: install, start, stop, restart, remove or show.
func (w *W) Manage(what string) error {
	switch what {
	case "install", "start", "restart":
		if err := w.Built(); err != nil {
			return err
		}
	}
	switch what {
	case "install":
		none := w.install(w.Services(), true) // answers errNoManager where cortex run is to be kept running
		if none != nil && !errors.Is(none, errNoManager) {
			return none
		}
		if none == nil {
			if err := w.Answering(30 * time.Second); err != nil {
				return err
			}
			w.settleDirect(true)
		}
		if err := w.keepServers(); err != nil {
			fmt.Fprintf(w.Err, "note     the MCP servers: %v (cortex servers install <name> tries again)\n", err)
		}
		return none
	case "restart": // after a new build, which the MCP servers have no part in
		if err := w.control(what, w.Services()); err != nil {
			return err
		}
	case "start", "stop", "remove":
		servers, err := w.shared()
		if err != nil {
			fmt.Fprintf(w.Err, "left     the MCP servers: %v\n", err)
		}
		list := append(w.Services(), servers...)
		if s := w.directService(); what != "start" && placed(s) {
			list = append(list, s)
		}
		if err := w.control(what, list); err != nil {
			return err
		}
	case "show":
		return w.show()
	case "check":
		return w.Answering(0)
	default:
		return fmt.Errorf("no such thing to do with the services: %q (install, start, stop, restart, remove, check, show)", what)
	}
	if what == "stop" || what == "remove" {
		w.say(map[string]string{"stop": "stopped", "remove": "removed"}[what], "cortex-hub, cortex-hub-papers, the MCP servers Cortex runs and the page for your devices; the store in .dev/var stays")
		return nil
	}
	if err := w.Answering(30 * time.Second); err != nil {
		return err
	}
	w.settleDirect(what == "restart")
	if what == "restart" && !sys.Windows {
		return nil
	}
	// The MCP servers were started too: on Windows one program runs them all.
	servers, _ := w.shared()
	for _, v := range servers {
		if err := w.said(v, time.Minute); err != nil {
			fmt.Fprintf(w.Err, "left     %s: %v\n", v.Name, err)
		}
	}
	return nil
}

func run(program string, args ...string) error {
	cmd := exec.Command(program, args...)
	sys.Quiet(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%s %v: %w\n%s", filepath.Base(program), args, err, out)
	}
	return nil
}
