// Command cortex-papers is the papers service beside the hub of Cortex: serve runs it on
// 127.0.0.1:46601, version prints its version. It holds Zotero's index joined with the reads of
// the library project, and the Console's jobs and candidates in papers.db; the hub passes the
// page's /v1/papers requests on to it.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"cortexpapers/internal/api"
	"cortexpapers/internal/engine"
	"cortexpapers/internal/events"
	"cortexpapers/internal/index"
	"cortexpapers/internal/jobs"
	"cortexpapers/internal/runlog"
	"cortexpapers/internal/zotero"
)

// version is set when a release is built.
var version = "0.2.0"

const usage = `cortex-papers serve [--addr 127.0.0.1:46601] [--var <dir>] [--zotero-api <url>] [--every 60s] [--exclude <paths>] [--papers-dir <dir>] [--upkeep-dir <dir>] [--engine <url>]
cortex-papers version`

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	os.Exit(run(ctx, os.Args[1:], os.Stdout, os.Stderr))
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	switch args[0] {
	case "serve":
		return serve(ctx, args[1:], stderr)
	case "version":
		if len(args) > 1 {
			fmt.Fprintln(stderr, "cortex-papers version takes nothing more")
			return 2
		}
		fmt.Fprintln(stdout, version)
		return 0
	default:
		fmt.Fprintf(stderr, "cortex-papers: no command %q\n%s\n", args[0], usage)
		return 2
	}
}

// dev is the .dev folder the binary lies in (.dev/bin/cortex-papers); the defaults hang on it.
func dev() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	return filepath.Dir(filepath.Dir(exe))
}

func serve(ctx context.Context, args []string, stderr io.Writer) int {
	d := dev()
	workspace := filepath.Dir(d)
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(stderr)
	addr := fs.String("addr", "127.0.0.1:46601", "where the service listens: this machine only; port 0 picks a free one")
	varDir := fs.String("var", filepath.Join(d, "var", "papers"), "the service's own folder: papers.json, the last whole read of Zotero, and papers.db, the jobs and candidates")
	zoteroAPI := fs.String("zotero-api", zotero.DefaultAPI, "Zotero's local API; empty reads no Zotero")
	every := fs.Duration("every", index.DefaultEvery, "how often the reads folder and the upkeep folder are read and Zotero's version looked at")
	exclude := fs.String("exclude", zotero.DefaultExclude, "Zotero collection paths left out with their subtrees, separated by commas")
	papersDir := fs.String("papers-dir", filepath.Join(workspace, "01-projects", "library", "openspec", "papers"), "the reads folder: the library project's openspec/papers, one read per paper; empty reads none")
	upkeepDir := fs.String("upkeep-dir", filepath.Join(workspace, "00-brain", "02-papers"), "the upkeep folder: anchors/ and library/venue-watch.json, as the upkeep's scripts keep them; empty reads none")
	engineURL := fs.String("engine", engine.DefaultURL, "the hub, for the projects and the lines to the coordinator; empty serves no jobs")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "cortex-papers serve: %q is no flag\n", fs.Arg(0))
		return 2
	}
	host, _, err := net.SplitHostPort(*addr)
	if err != nil || !(host == "127.0.0.1" || host == "localhost" || host == "::1") {
		fmt.Fprintln(stderr, "cortex-papers serve: --addr listens on this machine only (127.0.0.1:<port>)")
		return 2
	}
	if *every <= 0 {
		fmt.Fprintln(stderr, "cortex-papers serve: --every is a length of time above zero")
		return 2
	}
	if *engineURL != "" && !engine.Local(*engineURL) {
		fmt.Fprintln(stderr, "cortex-papers serve: --engine is the hub on this machine (http://127.0.0.1:<port>)")
		return 2
	}
	excluded := []string{}
	for _, p := range strings.Split(*exclude, ",") {
		if p = strings.TrimSpace(p); p != "" {
			excluded = append(excluded, p)
		}
	}
	for _, dir := range []*string{varDir, papersDir, upkeepDir} {
		if *dir != "" {
			if abs, err := filepath.Abs(*dir); err == nil {
				*dir = abs
			}
		}
	}
	if err := os.MkdirAll(*varDir, 0o700); err != nil {
		fmt.Fprintln(stderr, "cortex-papers serve:", err)
		return 1
	}

	log := runlog.New(stderr)
	hub := &events.Hub{}
	// The index's first look may end before the jobs are open: until then nothing is told.
	var service atomic.Pointer[jobs.Service]
	idx, err := index.Open(index.Config{API: *zoteroAPI, Exclude: excluded, Every: *every, VarDir: *varDir,
		Folder: *papersDir, Upkeep: *upkeepDir, Log: log, Emit: hub.Emit,
		LibraryChanged: func() {
			if s := service.Load(); s != nil {
				s.LibraryChanged()
			}
		}})
	if err != nil {
		fmt.Fprintln(stderr, "cortex-papers serve:", err)
		return 2
	}
	defer idx.Close()
	var svc *jobs.Service
	if *engineURL != "" {
		svc, err = jobs.Open(jobs.Config{VarDir: *varDir, Engine: engine.Client{Base: *engineURL}, Library: idx, Emit: hub.Emit, Log: log})
		if err != nil {
			fmt.Fprintln(stderr, "cortex-papers serve:", err)
			return 1
		}
		defer svc.Close()
		service.Store(svc)
	}

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		fmt.Fprintln(stderr, "cortex-papers serve:", err)
		return 1
	}
	// Ending the service ends every request with it, the open streams too.
	base, cancel := context.WithCancel(context.Background())
	var running sync.WaitGroup
	defer func() { cancel(); running.Wait() }()
	if svc != nil {
		running.Go(func() { svc.Run(base) })
	}
	srv := &http.Server{
		Handler:           (&api.Server{Index: idx, Jobs: svc, Events: hub, Version: version}).Handler(),
		BaseContext:       func(net.Listener) context.Context { return base },
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Line("serve", "addr", "http://"+ln.Addr().String(), "version", version, "papers", *papersDir, "upkeep", *upkeepDir, "zotero", *zoteroAPI, "engine", *engineURL)
	served := make(chan error, 1)
	go func() { served <- srv.Serve(ln) }()
	select {
	case <-ctx.Done():
	case err := <-served:
		if !errors.Is(err, http.ErrServerClosed) {
			fmt.Fprintln(stderr, "cortex-papers serve:", err)
			return 1
		}
	}
	cancel()
	shut, done := context.WithTimeout(context.Background(), 5*time.Second)
	defer done()
	srv.Shutdown(shut)
	log.Line("stopped")
	return 0
}
