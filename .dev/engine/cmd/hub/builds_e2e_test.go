package main

// End-to-end tests of the builds and of a project of 03-present, through the hub's own command:
// a program that stands in for latexmk is given with --latexmk, a document of a worktree is
// built by the hub's own look, the stream tells it, and the builds request, items and health
// answer it.

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/sys/systest"
)

// bldFake is the stand-in for latexmk: it writes the log and, unless the main file holds
// BROKEN, the PDF into the folder -outdir names.
const bldFake = `#!/bin/sh
out=""; main=""
while [ $# -gt 0 ]; do
	case "$1" in
		-outdir=*) out="${1#-outdir=}" ;;
		-r|-e) shift ;;
		-*) ;;
		*) main="$1" ;;
	esac
	shift
done
stem="${main%.tex}"
if grep -q BROKEN "$main"; then
	printf '%s\n' "./$main:2: Undefined control sequence." 'l.2 \broken' > "$out/$stem.log"
	exit 12
fi
: > "$out/$stem.log"
{ printf '%%PDF-1.4\n'; cat "$main"; } > "$out/$stem.pdf"
`

type bldBuild struct {
	Worktree string   `json:"worktree"`
	Document string   `json:"document"`
	PDF      string   `json:"pdf"`
	State    string   `json:"state"`
	Since    string   `json:"since"`
	Errors   []string `json:"errors"`
}

func TestBuildsE2E(t *testing.T) {
	t.Parallel()
	prog := systest.Script(t, filepath.Join(t.TempDir(), "latexmk"), bldFake)
	root := t.TempDir()
	// A piece of writing: a project of 03-present.
	repo := filepath.Join(root, "ws", "03-present", "iccv-paper")
	writeFile(t, filepath.Join(repo, "openspec", "project.md"), []byte("# iccv-paper\n"))
	mustGit(t, repo, "init", "-q", "-b", "main")
	e2eCommit(t, repo, "start")
	e := startEngine(t, engineOpts{root: root, latexmk: prog, extra: []string{"--build-settle", "10ms"}})
	if p := e.project(t, "iccv-paper"); p == nil || !p.There || p.Repo != repo {
		t.Fatalf("the hub found no project in 03-present: %+v", e.projects(t))
	}
	var health struct {
		Latexmk string `json:"latexmk"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &health)
	if health.Latexmk != "ready" {
		t.Fatalf("health says latexmk %q, want ready", health.Latexmk)
	}
	dir := e2eWorktree(t, repo, "write-paper")
	events := sndE2EStream(t, e)
	const doc, section = "openspec/paper/main.tex", "openspec/paper/sections/01-intro.tex"
	writeFile(t, filepath.Join(dir, filepath.FromSlash(section)), []byte("\\section{Intro}\n"))
	writeFile(t, filepath.Join(dir, filepath.FromSlash(doc)), []byte("\\documentclass{article}\n\\begin{document}\\input{sections/01-intro}\\end{document}\n"))
	builds := func(query string) []bldBuild {
		t.Helper()
		var list []bldBuild
		r := e.do(t, "GET", "/v1/projects/iccv-paper/builds"+query, nil)
		if r.status != 200 {
			t.Fatalf("builds%s: HTTP %d %s", query, r.status, r.body)
		}
		r.decode(t, &list)
		return list
	}
	until := func(state string) bldBuild {
		t.Helper()
		var got []bldBuild
		if !waitUntil(20*time.Second, func() bool {
			got = builds("?worktree=write-paper")
			return len(got) == 1 && got[0].State == state
		}) {
			t.Fatalf("the build did not come to %s: %+v\n%s", state, got, e.log)
		}
		return got[0]
	}
	b := until("built")
	if b.Worktree != "write-paper" || b.Document != doc || b.PDF != "openspec/paper/main.pdf" || b.Since == "" {
		t.Fatalf("the build is %+v", b)
	}
	stE2EWait(t, events, "the build's event", "builds.changed", `"project":"iccv-paper"`, `"worktree":"write-paper"`, `"document":"`+doc+`"`)
	pdf, err := os.ReadFile(filepath.Join(dir, "openspec", "paper", "main.pdf"))
	if err != nil || !bytes.HasPrefix(pdf, []byte("%PDF")) {
		t.Fatalf("the PDF beside the main file: %v", err)
	}
	// The section waits for master as a latex item, and its build is its document's; the PDF
	// beside the main file waits for nobody.
	if !waitUntil(10*time.Second, func() bool { return e.item(t, "iccv-paper", "write-paper:"+section) != nil }) {
		t.Fatalf("the section does not wait for master: %+v", e.items(t, "iccv-paper"))
	}
	if it := e.item(t, "iccv-paper", "write-paper:openspec/paper/main.pdf"); it != nil && it.State != "standing" {
		t.Fatalf("the built PDF waits for master: %+v", it)
	}
	if got := builds("?item=" + "write-paper:" + section); len(got) != 1 || got[0].Document != doc {
		t.Fatalf("the build of the section's document: %+v", got)
	}
	// The compiled PDF of the section is the one the hub built.
	r := e.do(t, "GET", "/v1/projects/iccv-paper/file?compiled=1&item=write-paper:"+section, nil)
	if r.status != 200 || !bytes.Equal(r.body, pdf) || r.header.Get("X-Hub-Compiled-Stale") != "" {
		t.Fatalf("the compiled PDF: HTTP %d, stale %q", r.status, r.header.Get("X-Hub-Compiled-Stale"))
	}
	// A broken edit: the build fails with its error lines, and the PDF stays.
	writeFile(t, filepath.Join(dir, filepath.FromSlash(doc)), []byte("\\documentclass{article}\n\\broken % BROKEN\n"))
	b = until("failed")
	if strings.Join(b.Errors, "|") != `./main.tex:2: Undefined control sequence.|l.2 \broken` {
		t.Fatalf("the error lines: %q", b.Errors)
	}
	if now, _ := os.ReadFile(filepath.Join(dir, "openspec", "paper", "main.pdf")); !bytes.Equal(now, pdf) {
		t.Fatal("a failed build changed the PDF")
	}
	// An agent reads the builds in the answer of items.
	mcp := startMCP(t, e.url)
	var stand struct {
		Builds []bldBuild `json:"builds"`
	}
	mcp.ok(t, "items", map[string]any{"project": "iccv-paper", "worktree": "write-paper"}).decode(t, &stand)
	if len(stand.Builds) != 1 || stand.Builds[0].State != "failed" || len(stand.Builds[0].Errors) != 2 {
		t.Fatalf("items answers the builds %+v", stand.Builds)
	}
	// The main checkout's document is built too, under the worktree "".
	writeFile(t, filepath.Join(repo, filepath.FromSlash(doc)), []byte("\\documentclass{article}\n\\begin{document}x\\end{document}\n"))
	if !waitUntil(20*time.Second, func() bool {
		for _, x := range builds("") {
			if x.Worktree == "" && x.Document == doc && x.State == "built" {
				return true
			}
		}
		return false
	}) {
		t.Fatalf("the main checkout's document was not built: %+v", builds(""))
	}
	if _, err := os.Stat(filepath.Join(repo, "openspec", "paper", "main.pdf")); err != nil {
		t.Fatalf("the main checkout's PDF: %v", err)
	}
	// The build's files lie in the store, not in the paper's folder.
	if entries, _ := os.ReadDir(filepath.Join(dir, "openspec", "paper")); len(entries) != 3 {
		t.Fatalf("the paper's folder holds more than main.tex, main.pdf and sections: %v", entries)
	}
	if _, err := os.Stat(filepath.Join(e.varDir, "build", "iccv-paper", "write-paper")); err != nil {
		t.Fatalf("the build folder in the store: %v", err)
	}
	if r := e.do(t, "GET", "/v1/projects/iccv-paper/builds?worktree=nowhere", nil); r.status != 404 {
		t.Fatalf("the builds of a worktree that is not there: HTTP %d %s", r.status, r.body)
	}
}

func TestBuildsE2EOff(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "nobuild")
	writeFile(t, f.path("openspec/paper/main.tex"), []byte("\\documentclass{article}\n\\begin{document}x\\end{document}\n"))
	var health struct {
		Latexmk string `json:"latexmk"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &health)
	r := e.do(t, "GET", "/v1/projects/nobuild/builds", nil)
	if health.Latexmk != "off" || r.status != 200 || strings.TrimSpace(string(r.body)) != "[]" {
		t.Fatalf("a hub started with --latexmk \"\": health %q, builds HTTP %d %s", health.Latexmk, r.status, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/builds", nil); r.status != 404 {
		t.Fatalf("the builds of no project: HTTP %d", r.status)
	}
}
