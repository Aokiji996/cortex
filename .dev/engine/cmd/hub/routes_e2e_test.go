package main

// A net under the other tests: every request of the contract's HTTP table (../../../contract/README.md,
// "HTTP (the page and VS Code)") is sent at least once to one hub, and its status and the fields
// the table names are asserted. Where another test asserts a request in depth, one call stands
// here. Every top-level name starts with rt or TestRoutesE2E.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// rtObject reads a JSON object and fails when it lacks one of the fields named.
func rtObject(t *testing.T, what string, raw []byte, keys ...string) map[string]json.RawMessage {
	t.Helper()
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		t.Fatalf("%s is no JSON object (%v): %s", what, err, raw)
	}
	if missing := e2eKeys(obj, keys...); len(missing) > 0 {
		t.Errorf("%s lacks %v: %s", what, missing, raw)
	}
	return obj
}

// rtExactly fails when a JSON object's fields are not exactly those named.
func rtExactly(t *testing.T, what string, raw []byte, keys ...string) map[string]json.RawMessage {
	t.Helper()
	obj := rtObject(t, what, raw, keys...)
	var got []string
	for k := range obj {
		got = append(got, k)
	}
	sort.Strings(got)
	want := append([]string{}, keys...)
	sort.Strings(want)
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("%s has the fields %v, want exactly %v: %s", what, got, want, raw)
	}
	return obj
}

// rtList reads a JSON list (not null).
func rtList(t *testing.T, what string, raw []byte) []json.RawMessage {
	t.Helper()
	var list []json.RawMessage
	if err := json.Unmarshal(raw, &list); err != nil || list == nil {
		t.Fatalf("%s is no JSON list (%v): %s", what, err, raw)
	}
	return list
}

// rtStr reads a field that is a string.
func rtStr(t *testing.T, obj map[string]json.RawMessage, key string) string {
	t.Helper()
	var s string
	if err := json.Unmarshal(obj[key], &s); err != nil {
		t.Errorf("%s is no string: %s", key, obj[key])
	}
	return s
}

// rtRefused fails unless an answer is the refusal named: its status and its error's code, with a
// message.
func rtRefused(t *testing.T, what string, r httpResp, status int, code string) {
	t.Helper()
	var e struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	json.Unmarshal(r.body, &e)
	if r.status != status || e.Error.Code != code || e.Error.Message == "" {
		t.Errorf("%s: HTTP %d %s, want %d %s with its words", what, r.status, r.body, status, code)
	}
}

// rtItemFields are the fields of an item that every answer carries.
var rtItemFields = []string{"project", "item", "worktree", "kind", "state", "by", "base", "at", "hash", "comments", "held",
	"marked", "gone", "last", "baseline", "check", "unchecked"}

// rtWorktreeFields are the fields of a worktree as GET …/worktrees lists it.
var rtWorktreeFields = []string{"name", "path", "branch", "head", "holder", "openspec", "waits", "commented", "approved", "held",
	"unread", "unread_since", "settled"}

func TestRoutesE2EEveryRoute(t *testing.T) {
	t.Parallel()
	vault := vteVault(t)
	e := startEngine(t, engineOpts{vault: vault, projects: []string{"leaving"}})
	f := newFixture(t, e, "routes")
	base := "/v1/projects/routes"
	q := url.QueryEscape

	// What is merged: the main checkout's openspec folder, with a doc that links to a picture.
	merged := filepath.Join(f.repo, "openspec")
	writeFile(t, filepath.Join(merged, "specs", "s.md"), []byte("# S\n\n![m](figures/m.png)\n"))
	writeFile(t, filepath.Join(merged, "specs", "figures", "m.png"), picE2EPNG)
	// The worktree: a changed file of the baseline, a new doc with a picture, evidence, a LaTeX
	// source with its PDF, and code.
	const proposalRel, texRel, pngRel, codeRel = "openspec/changes/add-head/proposal.md", "openspec/paper/main.tex", "openspec/changes/add-head/figures/p.png", "src/loss.py"
	proposalText := []byte("# Proposal\n\n![p](figures/p.png)\n")
	writeFile(t, f.doc("project.md"), []byte("# routes\n\nchanged\n"))
	writeFile(t, f.path(proposalRel), proposalText)
	writeFile(t, f.path(pngRel), picE2EPNG)
	writeFile(t, f.doc("changes/add-head/findings/run.md"), []byte("# Run\n"))
	writeFile(t, f.doc("paper/main.pdf"), rgContractPDF)
	writeFile(t, f.path(texRel), []byte("\\documentclass{article}\n"))
	writeFile(t, f.path(codeRel), []byte("loss = 1\n"))
	project, proposal, tex, png, code := f.docItem("project.md"), f.item(proposalRel), f.item(texRel), f.item(pngRel), f.item(codeRel)
	f.hold(t)
	f.mark(t, proposalRel)
	f.mark(t, codeRel)
	f.waits(t, project, tex, png)
	var question questionT

	t.Run("GET /v1/health", func(t *testing.T) {
		r := e.do(t, "GET", "/v1/health", nil)
		h := rtObject(t, "health", r.body, "ok", "version", "workspace", "notify", "vault", "orca", "latexmk")
		if r.status != 200 || string(h["ok"]) != "true" || rtStr(t, h, "version") != version || rtStr(t, h, "workspace") != e.workspace ||
			rtStr(t, h, "vault") != vault || rtStr(t, h, "notify") == "" || rtStr(t, h, "orca") != "off" {
			t.Errorf("health: HTTP %d %s", r.status, r.body)
		}
	})

	t.Run("GET /v1/stream", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		req, _ := http.NewRequestWithContext(ctx, "GET", e.url+"/v1/stream", nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		br := bufio.NewReader(resp.Body)
		first, _ := br.ReadString('\n')
		second, _ := br.ReadString('\n')
		data := rtExactly(t, "hello's data", []byte(strings.TrimPrefix(strings.TrimSpace(second), "data:")), "version")
		if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") || strings.TrimSpace(first) != "event: hello" ||
			rtStr(t, data, "version") != version {
			t.Errorf("the stream's first event: HTTP %d %q %q", resp.StatusCode, first, second)
		}
	})

	t.Run("GET, PATCH and DELETE /v1/projects", func(t *testing.T) {
		r := e.do(t, "GET", "/v1/projects", nil)
		list := rtList(t, "the projects", r.body)
		if r.status != 200 || len(list) != 2 {
			t.Fatalf("GET /v1/projects: HTTP %d %s", r.status, r.body)
		}
		for _, raw := range list {
			rtObject(t, "a project", raw, "id", "repo", "docs", "there", "priority", "held")
		}
		// By name while no priority is set.
		if got := e2eNames(t, e); got != "leaving routes" {
			t.Errorf("the projects are listed as %q, want them by name", got)
		}
		r = e.do(t, "PATCH", base, map[string]any{"priority": 2})
		p := rtObject(t, "the project PATCH answers", r.body, "id", "repo", "docs", "there", "priority", "held")
		if r.status != 200 || rtStr(t, p, "id") != "routes" || string(p["priority"]) != "2" || string(p["there"]) != "true" || string(p["held"]) != "0" ||
			rtStr(t, p, "repo") != f.repo || rtStr(t, p, "docs") != merged {
			t.Errorf("PATCH the priority: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "a priority that is no whole number", e.do(t, "PATCH", base, map[string]any{"priority": 1.5}), 400, "invalid")
		rtRefused(t, "the priority of no project", e.do(t, "PATCH", "/v1/projects/nope", map[string]any{"priority": 1}), 404, "not_found")
		// Higher priority first.
		if got := e2eNames(t, e); got != "routes leaving" {
			t.Errorf("the projects are listed as %q, want the higher priority first", got)
		}
		// Delete is refused while the folder is there.
		rtRefused(t, "DELETE a project that is there", e.do(t, "DELETE", base, nil), 409, "conflict")
		rtRefused(t, "DELETE no project", e.do(t, "DELETE", "/v1/projects/nope", nil), 404, "not_found")
		// A project whose folder is gone is listed so, and forgotten by DELETE.
		if err := os.RemoveAll(filepath.Join(e.workspace, "01-projects", "leaving")); err != nil {
			t.Fatal(err)
		}
		if p := e.project(t, "leaving"); p == nil || p.There {
			t.Fatalf("a project whose folder is gone: %+v, want there: false", p)
		}
		r = e.do(t, "DELETE", "/v1/projects/leaving", nil)
		if r.status != 200 {
			t.Fatalf("DELETE a project that is gone: HTTP %d %s", r.status, r.body)
		}
		if p := e.project(t, "leaving"); p != nil {
			t.Errorf("the deleted project is still listed: %+v", p)
		}
		rtRefused(t, "DELETE a project forgotten already", e.do(t, "DELETE", "/v1/projects/leaving", nil), 404, "not_found")
	})

	t.Run("GET worktrees and one worktree", func(t *testing.T) {
		r := e.do(t, "GET", base+"/worktrees", nil)
		list := rtList(t, "the worktrees", r.body)
		if r.status != 200 || len(list) != 1 {
			t.Fatalf("GET worktrees: HTTP %d %s", r.status, r.body)
		}
		w := rtObject(t, "a worktree", list[0], rtWorktreeFields...)
		rtExactly(t, "a worktree's holder", w["holder"], "client", "terminal", "gen", "since")
		var wt e2eWorktreeT
		json.Unmarshal(list[0], &wt)
		if wt.Name != "w1" || wt.Path != f.dir || wt.Branch != "wt-w1" || wt.Head != mustGit(t, f.dir, "rev-parse", "HEAD") || wt.Holder == nil || wt.Holder.Client != "cc" ||
			wt.Holder.Gen != 1 || strings.Join(wt.Openspec, ",") != "add-head" || wt.Waits != 5 || wt.Commented != 0 || wt.Approved != 0 || wt.Held != 0 ||
			wt.Unread != 0 || wt.UnreadSince != "" || wt.Settled {
			t.Errorf("the worktree: %s", list[0])
		}
		r = e.do(t, "GET", base+"/worktrees/w1", nil)
		page := rtExactly(t, "one worktree", r.body, "project", "worktree", "items", "questions", "notices")
		rtObject(t, "the worktree of its page", page["worktree"], rtWorktreeFields...)
		items := rtList(t, "the worktree's items", page["items"])
		// Five wait; the paper's PDF stands open for comments, waiting for no one.
		if r.status != 200 || rtStr(t, page, "project") != "routes" || len(items) != 6 || len(rtList(t, "its questions", page["questions"])) != 0 ||
			len(rtList(t, "its notices", page["notices"])) != 0 {
			t.Errorf("GET one worktree: HTTP %d %s", r.status, r.body)
		}
		for _, raw := range items {
			rtObject(t, "an item of the worktree's page", raw, rtItemFields...)
		}
		rtRefused(t, "a worktree that is not there", e.do(t, "GET", base+"/worktrees/nope", nil), 404, "not_found")
		rtRefused(t, "the worktrees of no project", e.do(t, "GET", "/v1/projects/nope/worktrees", nil), 404, "not_found")
	})

	t.Run("GET items", func(t *testing.T) {
		r := e.do(t, "GET", base+"/items", nil)
		list := rtList(t, "the items", r.body)
		if r.status != 200 || len(list) != 6 {
			t.Fatalf("GET items: HTTP %d %s", r.status, r.body)
		}
		for _, raw := range list {
			it := rtObject(t, "an item", raw, rtItemFields...)
			want := "needs_review"
			if rtStr(t, it, "item") == "w1:openspec/paper/main.pdf" {
				want = "standing" // the paper's PDF, open for comments
			}
			if rtStr(t, it, "worktree") != "w1" || rtStr(t, it, "state") != want || rtStr(t, it, "hash") == "" {
				t.Errorf("an item: %s", raw)
			}
		}
		for path, want := range map[string]string{
			"?kind=docs":             strings.Join([]string{png, proposal, f.docItem("paper/main.pdf"), tex, project}, " "),
			"?kind=code":             code,
			"?kind=image":            png,
			"?kind=code&worktree=w1": code,
			"?worktree=w1&kind=docs": strings.Join([]string{png, proposal, f.docItem("paper/main.pdf"), tex, project}, " "),
			"?kind=outer":            "",
		} {
			if got := e2eItemNames(t, e, base+"/items"+path); got != want {
				t.Errorf("GET items%s lists %q, want %q", path, got, want)
			}
		}
		// The code item says who put it in review and who checked it; a changed file no agent marked
		// says neither.
		var facts []struct {
			Item     string `json:"item"`
			By       string `json:"by"`
			Marked   bool   `json:"marked"`
			Baseline bool   `json:"baseline"`
			Check    *struct {
				By string `json:"by"`
				At string `json:"at"`
			} `json:"check"`
		}
		e.do(t, "GET", base+"/items", nil).decode(t, &facts)
		for _, it := range facts {
			switch it.Item {
			case code:
				if it.By != "cc" || !it.Marked || it.Check == nil || it.Check.By != "cx" || it.Check.At == "" || it.Baseline {
					t.Errorf("the code item: %+v", it)
				}
			case project:
				if it.By != "" || it.Marked || it.Check != nil || !it.Baseline {
					t.Errorf("the changed file of the baseline: %+v", it)
				}
			}
		}
		rtRefused(t, "the items of a kind that is none", e.do(t, "GET", base+"/items?kind=nope", nil), 400, "invalid")
		rtRefused(t, "the items of a worktree that is not there", e.do(t, "GET", base+"/items?worktree=nope", nil), 404, "not_found")
		rtRefused(t, "the items of no project", e.do(t, "GET", "/v1/projects/nope/items", nil), 404, "not_found")
	})

	t.Run("GET and HEAD file", func(t *testing.T) {
		file := func(item, more string) string { return base + "/file?item=" + q(item) + more }
		r := e.do(t, "GET", file(proposal, ""), nil)
		if r.status != 200 || !bytes.Equal(r.body, proposalText) || r.header.Get("X-Hub-Hash") != f.hash(t, proposalRel) ||
			r.header.Get("Content-Type") != "text/plain; charset=utf-8" || r.header.Get("X-Content-Type-Options") != "nosniff" || r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("GET file: HTTP %d %q %v", r.status, r.body, r.header)
		}
		if h := e.do(t, "HEAD", file(proposal, ""), nil); h.status != 200 || len(h.body) != 0 || h.header.Get("X-Hub-Hash") != f.hash(t, proposalRel) {
			t.Errorf("HEAD file: HTTP %d, %d bytes, %v", h.status, len(h.body), h.header)
		}
		// A picture is sent as its own type.
		if r := e.do(t, "GET", file(png, ""), nil); r.status != 200 || r.header.Get("Content-Type") != "image/png" || r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("GET the file of a picture: HTTP %d %v", r.status, r.header)
		}
		// base=1: for a file master never approved, the file in what it is compared with.
		started := mustGit(t, f.repo, "rev-parse", "HEAD:openspec/project.md")
		for _, method := range []string{"GET", "HEAD"} {
			r := e.do(t, method, file(project, "&base=1"), nil)
			if r.status != 200 || r.header.Get("X-Hub-Base") != "baseline" || r.header.Get("X-Hub-Hash") != started || (method == "GET") != (string(r.body) == "# routes\n") {
				t.Errorf("%s file with base=1: HTTP %d %q %v", method, r.status, r.body, r.header)
			}
		}
		rtRefused(t, "base=1 of a file that is new", e.do(t, "GET", file(proposal, "&base=1"), nil), 404, "not_found")
		// compiled=1: a latex item's compiled PDF, named by its path from the worktree's top.
		for _, method := range []string{"GET", "HEAD"} {
			r := e.do(t, method, file(tex, "&compiled=1"), nil)
			if r.status != 200 || r.header.Get("Content-Type") != "application/pdf" || r.header.Get("X-Hub-Compiled") != "openspec/paper/main.pdf" ||
				r.header.Get("X-Hub-Hash") != f.hash(t, "openspec/paper/main.pdf") || (method == "GET") != bytes.Equal(r.body, rgContractPDF) {
				t.Errorf("%s file with compiled=1: HTTP %d, %d bytes, %v", method, r.status, len(r.body), r.header)
			}
		}
		rtRefused(t, "compiled=1 of an item that is no latex", e.do(t, "GET", file(proposal, "&compiled=1"), nil), 400, "invalid")
		rtRefused(t, "compiled=1&base=1 of a source never approved, with no PDF where it started", e.do(t, "GET", file(tex, "&compiled=1&base=1"), nil), 404, "not_found")
		rtRefused(t, "the file of an item that is not in review", e.do(t, "GET", file(f.docItem("nope.md"), ""), nil), 404, "not_found")
	})

	t.Run("GET tree, doc, asset and diff", func(t *testing.T) {
		type treeT struct {
			Project   string `json:"project"`
			Worktree  string `json:"worktree"`
			Docs      string `json:"docs"`
			Exists    bool   `json:"exists"`
			Truncated bool   `json:"truncated"`
			Files     []struct {
				Path       string `json:"path"`
				Size       int64  `json:"size"`
				ModifiedAt string `json:"modified_at"`
				Type       string `json:"type"`
				Evidence   bool   `json:"evidence"`
			} `json:"files"`
		}
		list := func(tr treeT) string {
			var out []string
			for _, x := range tr.Files {
				s := x.Path + ":" + x.Type
				if x.Evidence {
					s += ":evidence"
				}
				if x.Size <= 0 || x.ModifiedAt == "" {
					t.Errorf("a file of the tree without its size or its time: %+v", x)
				}
				out = append(out, s)
			}
			return strings.Join(out, " ")
		}
		// Without worktree: what is merged.
		r := e.do(t, "GET", base+"/tree", nil)
		rtObject(t, "the tree", r.body, "project", "worktree", "docs", "exists", "truncated", "files")
		var tr treeT
		r.decode(t, &tr)
		if got := list(tr); r.status != 200 || got != "project.md:markdown specs/figures/m.png:image specs/s.md:markdown" || tr.Project != "routes" || tr.Worktree != "" ||
			tr.Docs != merged || !tr.Exists || tr.Truncated {
			t.Errorf("GET tree: HTTP %d %s", r.status, r.body)
		}
		// With it: the worktree's openspec folder as it is now, evidence said.
		r = e.do(t, "GET", base+"/tree?worktree=w1", nil)
		tr = treeT{}
		r.decode(t, &tr)
		if got := list(tr); r.status != 200 || got != "changes/add-head/figures/p.png:image changes/add-head/findings/run.md:markdown:evidence "+
			"changes/add-head/proposal.md:markdown paper/main.pdf:pdf paper/main.tex:latex project.md:markdown" || tr.Worktree != "w1" || tr.Docs != f.docs || !tr.Exists {
			t.Errorf("GET tree of the worktree: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "the tree of a worktree that is not there", e.do(t, "GET", base+"/tree?worktree=nope", nil), 404, "not_found")

		// doc: one file of that folder, in review or not, sandboxed and never kept.
		doc := func(path, worktree string) string {
			u := base + "/doc?path=" + q(path)
			if worktree != "" {
				u += "&worktree=" + worktree
			}
			return u
		}
		for _, method := range []string{"GET", "HEAD"} {
			r := e.do(t, method, doc("changes/add-head/proposal.md", "w1"), nil)
			h := r.header
			if r.status != 200 || h.Get("Content-Type") != "text/plain; charset=utf-8" || h.Get("X-Hub-Hash") != f.hash(t, proposalRel) || h.Get("X-Content-Type-Options") != "nosniff" ||
				h.Get("Content-Security-Policy") != "sandbox" || h.Get("Cache-Control") != "no-store" || (method == "GET") != bytes.Equal(r.body, proposalText) {
				t.Errorf("%s doc of the worktree: HTTP %d %q %v", method, r.status, r.body, h)
			}
		}
		// A path only in the worktree is not found without worktree, and the other way round.
		rtRefused(t, "doc of a path only in the worktree, without worktree", e.do(t, "GET", doc("changes/add-head/proposal.md", ""), nil), 404, "not_found")
		rtRefused(t, "doc of a path only in what is merged, with worktree", e.do(t, "GET", doc("specs/s.md", "w1"), nil), 404, "not_found")
		if r := e.do(t, "GET", doc("specs/s.md", ""), nil); r.status != 200 || !strings.HasPrefix(string(r.body), "# S\n") {
			t.Errorf("doc of what is merged: HTTP %d %q", r.status, r.body)
		}
		// Evidence is read through doc; a picture is sent as its own type.
		if r := e.do(t, "GET", doc("changes/add-head/findings/run.md", "w1"), nil); r.status != 200 || string(r.body) != "# Run\n" {
			t.Errorf("doc of evidence: HTTP %d %q", r.status, r.body)
		}
		if r := e.do(t, "GET", doc("changes/add-head/figures/p.png", "w1"), nil); r.status != 200 || r.header.Get("Content-Type") != "image/png" {
			t.Errorf("doc of a picture: HTTP %d %v", r.status, r.header)
		}

		// asset: a picture a markdown doc links to, in both forms of naming the doc.
		picture := func(what string, r httpResp) {
			t.Helper()
			h := r.header
			if r.status != 200 || !bytes.Equal(r.body, picE2EPNG) || h.Get("Content-Type") != "image/png" || h.Get("X-Content-Type-Options") != "nosniff" ||
				h.Get("Content-Security-Policy") != "sandbox" || h.Get("Cache-Control") != "no-store" {
				t.Errorf("%s: HTTP %d %s %v", what, r.status, r.body, h)
			}
		}
		picture("asset of an item in review", e.do(t, "GET", base+"/asset?item="+q(proposal)+"&path="+q("figures/p.png"), nil))
		picture("asset of a doc of the worktree's tree", e.do(t, "GET", base+"/asset?item="+q("changes/add-head/proposal.md")+"&worktree=w1&path="+q("figures/p.png"), nil))
		picture("asset of a doc of what is merged", e.do(t, "GET", base+"/asset?item="+q("specs/s.md")+"&path="+q("figures/m.png"), nil))
		rtRefused(t, "asset of what is no picture", e.do(t, "GET", base+"/asset?item="+q(proposal)+"&path="+q("../../project.md"), nil), 404, "not_found")
		rtRefused(t, "asset of a picture that is not there", e.do(t, "GET", base+"/asset?item="+q(proposal)+"&path="+q("figures/none.png"), nil), 404, "not_found")
		rtRefused(t, "asset of a doc of the worktree, without worktree", e.do(t, "GET", base+"/asset?item="+q("changes/add-head/proposal.md")+"&path="+q("figures/p.png"), nil), 404, "not_found")
		rtRefused(t, "asset of an item that is no markdown", e.do(t, "GET", base+"/asset?item="+q(tex)+"&path="+q("../changes/add-head/figures/p.png"), nil), 404, "not_found")

		// media: a file of the project's media folder, by its path there (media_e2e_test.go in depth).
		writeFile(t, filepath.Join(f.repo, "media", "routes", "clip.mp4"), []byte("clip"))
		if r := e.do(t, "GET", base+"/media/routes/clip.mp4?worktree=w1", nil); r.status != 200 || string(r.body) != "clip" || r.header.Get("Content-Type") != "video/mp4" ||
			r.header.Get("Accept-Ranges") != "bytes" || r.header.Get("X-Content-Type-Options") != "nosniff" || r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("media: HTTP %d %q %v", r.status, r.body, r.header)
		}
		rtRefused(t, "media of a file that is not there", e.do(t, "GET", base+"/media/routes/none.mp4", nil), 404, "not_found")

		// diff: from the file in what it is compared with, for a file master never approved.
		r = e.do(t, "GET", base+"/diff?item="+q(project), nil)
		if r.status != 200 || !strings.HasPrefix(r.header.Get("Content-Type"), "text/plain") || !strings.Contains(string(r.body), "\n+changed") || strings.Contains(string(r.body), "\n-# routes") {
			t.Errorf("GET diff: HTTP %d %v %s", r.status, r.header, r.body)
		}
		rtRefused(t, "the diff of an item that is not in review", e.do(t, "GET", base+"/diff?item="+q(f.docItem("nope.md")), nil), 404, "not_found")
	})

	t.Run("GET /v1/inbox: items and a question", func(t *testing.T) {
		f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Which head?", "context": "two fit", "options": []map[string]any{
			{"label": "MLP", "detail": "two layers"}, {"label": "DPT", "detail": "the dense one"}}}).decode(t, &question)
		r := e.do(t, "GET", "/v1/inbox", nil)
		list := rtList(t, "the inbox", r.body)
		if r.status != 200 || len(list) != 6 {
			t.Fatalf("GET /v1/inbox: HTTP %d %s", r.status, r.body)
		}
		items, questions := 0, 0
		for _, raw := range list {
			var head struct {
				Type string `json:"type"`
				At   string `json:"at"`
			}
			json.Unmarshal(raw, &head)
			switch head.Type {
			case "item":
				items++
				en := rtExactly(t, "an item entry", raw, "type", "at", "item")
				it := rtObject(t, "the item of an entry", en["item"], rtItemFields...)
				if rtStr(t, it, "state") != "needs_review" || rtStr(t, it, "at") != head.At {
					t.Errorf("an item entry: %s", raw)
				}
			case "question":
				questions++
				en := rtExactly(t, "a question entry", raw, "type", "at", "question")
				qu := rtObject(t, "the question of an entry", en["question"], "id", "project", "by", "worktree", "question", "options", "choose", "least", "most", "answer", "at")
				if rtStr(t, qu, "question") != "Which head?" || rtStr(t, qu, "by") != "cc" || rtStr(t, qu, "worktree") != "w1" || string(qu["answer"]) != "null" || rtStr(t, qu, "at") != head.At {
					t.Errorf("a question entry: %s", raw)
				}
			default:
				t.Errorf("an entry of another type: %s", raw)
			}
		}
		if items != 5 || questions != 1 {
			t.Errorf("the inbox lists %d items and %d questions, want 5 and 1", items, questions)
		}
	})

	t.Run("POST comments, approve and send", func(t *testing.T) {
		// A comment is master's Send of it: 201 with the item.
		anchor := map[string]any{"lines": []int{1, 1}, "quote": "loss = 1"}
		r := e.do(t, "POST", base+"/comments", map[string]any{"item": code, "hash": f.hash(t, codeRel), "text": "name it", "anchor": anchor})
		it := rtObject(t, "the item a comment answers", r.body, rtItemFields...)
		comments := rtList(t, "its comments", it["comments"])
		if r.status != 201 || rtStr(t, it, "state") != "commented" || rtStr(t, it, "last") != "commented" || len(comments) != 1 {
			t.Fatalf("POST comments: HTTP %d %s", r.status, r.body)
		}
		c := rtObject(t, "a comment", comments[0], "id", "kind", "anchor", "text", "at", "read")
		if rtStr(t, c, "kind") != "comment" || rtStr(t, c, "text") != "name it" || string(c["read"]) != "false" {
			t.Errorf("the comment: %s", comments[0])
		}
		rtRefused(t, "a comment on a file changed since it was shown", e.do(t, "POST", base+"/comments", map[string]any{"item": code, "hash": strings.Repeat("0", 40), "text": "x"}), 409, "changed")
		rtRefused(t, "a comment on an item that is not in review", e.do(t, "POST", base+"/comments", map[string]any{"item": f.docItem("nope.md"), "hash": "x", "text": "x"}), 404, "not_found")

		// Approve one, with a note.
		r = e.do(t, "POST", base+"/approve", map[string]any{"item": proposal, "hash": f.hash(t, proposalRel), "note": "tighten the title"})
		it = rtObject(t, "the item an approval answers", r.body, append([]string{"note"}, rtItemFields...)...)
		if r.status != 200 || rtStr(t, it, "state") != "approved" || string(it["held"]) != "true" || rtStr(t, it, "note") != "tighten the title" ||
			rtStr(t, it, "base") != f.hash(t, proposalRel) {
			t.Fatalf("POST approve: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "an approval of a file changed since it was shown", e.do(t, "POST", base+"/approve", map[string]any{"item": project, "hash": strings.Repeat("0", 40)}), 409, "changed")
		rtRefused(t, "an approval of an item that is not in review", e.do(t, "POST", base+"/approve", map[string]any{"item": f.docItem("nope.md"), "hash": "x"}), 404, "not_found")
		// Approve a list, the latex item with the PDF master was shown.
		r = e.do(t, "POST", base+"/approve", map[string]any{"items": []map[string]any{
			{"item": tex, "hash": f.hash(t, texRel), "compiled": f.hash(t, "openspec/paper/main.pdf")},
			{"item": project, "hash": f.hash(t, "openspec/project.md")},
			{"item": png, "hash": f.hash(t, pngRel)}}})
		answer := rtExactly(t, "what an approval of a list answers", r.body, "items")
		approved := rtList(t, "its items", answer["items"])
		if r.status != 200 || len(approved) != 3 {
			t.Fatalf("POST approve with a list: HTTP %d %s", r.status, r.body)
		}
		for i, want := range []string{tex, project, png} {
			it := rtObject(t, "an item of the list", approved[i], rtItemFields...)
			if rtStr(t, it, "item") != want || rtStr(t, it, "state") != "approved" || string(it["held"]) != "true" {
				t.Errorf("item %d of the approved list: %s", i, approved[i])
			}
		}
		if p := e.project(t, "routes"); p == nil || p.Held != 4 {
			t.Errorf("the project with four approvals held: %+v", p)
		}
		if r := e.do(t, "GET", base+"/file?item="+q(tex)+"&compiled=1&base=1", nil); r.status != 200 || r.header.Get("X-Hub-Base") != "approved" || !bytes.Equal(r.body, rgContractPDF) {
			t.Errorf("compiled=1&base=1 of the approved source: HTTP %d %v", r.status, r.header)
		}
		if r := e.do(t, "GET", base+"/file?item="+q(proposal)+"&base=1", nil); r.status != 200 || r.header.Get("X-Hub-Base") != "approved" || !bytes.Equal(r.body, proposalText) {
			t.Errorf("base=1 of the approved doc: HTTP %d %v", r.status, r.header)
		}

		// Send: {} with approvals held is accepted; nothing to send is refused.
		r = e.do(t, "POST", base+"/send", map[string]any{})
		sent := rtExactly(t, "what a Send answers", r.body, "items", "questions", "comments", "approvals", "answers")
		if r.status != 200 || len(rtList(t, "its items", sent["items"])) != 4 || len(rtList(t, "its questions", sent["questions"])) != 0 ||
			string(sent["comments"]) != "0" || string(sent["approvals"]) != "4" || string(sent["answers"]) != "0" {
			t.Fatalf("POST send {}: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "a Send of nothing", e.do(t, "POST", base+"/send", map[string]any{}), 400, "invalid")
		rtRefused(t, "a Send of a worktree that is not there", e.do(t, "POST", base+"/send", map[string]any{"worktree": "nope"}), 404, "not_found")
		rtRefused(t, "a Send with a round on an item with no row", e.do(t, "POST", base+"/send", map[string]any{"rounds": []map[string]any{
			{"item": f.docItem("nope.md"), "hash": "x", "comments": []map[string]any{{"text": "x"}}}}}), 404, "not_found")
		if p := e.project(t, "routes"); p == nil || p.Held != 0 {
			t.Errorf("the project after the Send: %+v", p)
		}
		if w := f.worktree(t, "w1"); w.Unread != 5 || w.UnreadSince == "" || w.Approved != 4 || w.Commented != 1 || w.Waits != 0 || w.Held != 0 {
			t.Errorf("the worktree after the Send: %+v, want the comment and four approvals unread", w)
		}
	})

	t.Run("POST /v1/questions/{id}/answer", func(t *testing.T) {
		path := fmt.Sprintf("/v1/questions/%d/answer", question.ID)
		rtRefused(t, "an answer of neither options nor words", e.do(t, "POST", path, map[string]any{}), 400, "invalid")
		rtRefused(t, "an answer with an option the question has not", e.do(t, "POST", path, map[string]any{"options": []string{"Z"}}), 400, "invalid")
		r := e.do(t, "POST", path, map[string]any{"options": []string{"B"}, "text": "only indoors"})
		qu := rtObject(t, "the question an answer answers", r.body, "id", "project", "by", "worktree", "question", "options", "choose", "answer", "at", "answered_at")
		ans := rtExactly(t, "its answer", qu["answer"], "options", "labels", "text")
		if r.status != 200 || string(ans["options"]) != `["B"]` || string(ans["labels"]) != `["DPT"]` || rtStr(t, ans, "text") != "only indoors" {
			t.Fatalf("POST answer: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "a second answer", e.do(t, "POST", path, map[string]any{"options": []string{"A"}}), 409, "conflict")
		rtRefused(t, "an answer to no question", e.do(t, "POST", "/v1/questions/999999/answer", map[string]any{"text": "x"}), 404, "not_found")
		rtRefused(t, "an answer to a question of no number", e.do(t, "POST", "/v1/questions/nope/answer", map[string]any{"text": "x"}), 404, "not_found")
		// Answered, it left the inbox; it stays with its worktree until the holder has read it.
		for _, en := range e.inbox(t) {
			if en.Type == "question" {
				t.Errorf("an answered question is in the inbox: %+v", en.Question)
			}
		}
		var page struct {
			Questions []questionT `json:"questions"`
		}
		e.do(t, "GET", base+"/worktrees/w1", nil).decode(t, &page)
		if len(page.Questions) != 1 || page.Questions[0].ID != question.ID || page.Questions[0].Answer == nil {
			t.Errorf("the worktree's questions after the answer: %+v", page.Questions)
		}
	})

	t.Run("POST /v1/mcp/{tool}", func(t *testing.T) {
		rtRefused(t, "a tool call without X-Hub-Client", e.relay(t, "items", false, map[string]any{"client": "cx", "args": map[string]any{"project": "routes"}}), 403, "invalid")
		r := e.relay(t, "items", true, map[string]any{"client": "cx", "args": map[string]any{"project": "routes", "kind": "code"}})
		st := rtExactly(t, "what items answers", r.body, "project", "items", "worktrees", "builds")
		if r.status != 200 || len(rtList(t, "its items", st["items"])) != 1 || len(rtList(t, "its worktrees", st["worktrees"])) != 1 || len(rtList(t, "its builds", st["builds"])) != 0 {
			t.Errorf("POST /v1/mcp/items: HTTP %d %s", r.status, r.body)
		}
		rtObject(t, "an item of the tool items", rtList(t, "its items", st["items"])[0], rtItemFields...)
		rtObject(t, "a worktree of the tool items", rtList(t, "its worktrees", st["worktrees"])[0], rtWorktreeFields...)
		// It answers what the tool answers: the holder's read, with everything master sent.
		r = e.relay(t, "read", true, map[string]any{"client": "cc", "args": map[string]any{"agent": f.agent}})
		rd := rtExactly(t, "what read answers", r.body, "agent", "project", "worktree", "comments", "approved", "answers", "settled", "next")
		if r.status != 200 || len(rtList(t, "its comments", rd["comments"])) != 1 || len(rtList(t, "its approvals", rd["approved"])) != 4 ||
			len(rtList(t, "its answers", rd["answers"])) != 1 || string(rd["settled"]) != "false" || rtStr(t, rd, "agent") != f.agent {
			t.Errorf("POST /v1/mcp/read: HTTP %d %s", r.status, r.body)
		}
		rc := rtExactly(t, "an item with comments of read", rtList(t, "its comments", rd["comments"])[0], "item", "kind", "state", "base", "comments")
		if rtStr(t, rc, "item") != code || rtStr(t, rc, "kind") != "code" {
			t.Errorf("read's comments: %s", rd["comments"])
		}
		for _, raw := range rtList(t, "its approvals", rd["approved"]) {
			ap := rtObject(t, "an approval of read", raw, "item", "kind", "at")
			if (rtStr(t, ap, "item") == proposal) != (string(ap["note"]) == `"tighten the title"`) {
				t.Errorf("an approval of read: %s", raw)
			}
		}
		rtRefused(t, "a tool call of another type than the holder's", e.relay(t, "read", true, map[string]any{"client": "cx", "args": map[string]any{"agent": f.agent}}), 409, "conflict")
		rtRefused(t, "a tool call of no type", e.relay(t, "items", true, map[string]any{"args": map[string]any{"project": "routes"}}), 400, "invalid")
		rtRefused(t, "a tool that is none", e.relay(t, "listen", true, map[string]any{"client": "cc", "args": map[string]any{}}), 404, "not_found")
		// A call that names a project that is not there is refused with the projects named; one that
		// names a worktree that is not there, with the project's worktrees named.
		r = e.relay(t, "items", true, map[string]any{"client": "cc", "args": map[string]any{"project": "nope"}})
		rtRefused(t, "a tool call that names no project that is there", r, 404, "not_found")
		if !strings.Contains(string(r.body), "routes") {
			t.Errorf("the refusal of a project that is not there names no project: %s", r.body)
		}
		r = e.relay(t, "items", true, map[string]any{"client": "cc", "args": map[string]any{"project": "routes", "worktree": "nope"}})
		rtRefused(t, "a tool call that names no worktree that is there", r, 404, "not_found")
		if !strings.Contains(string(r.body), "w1") {
			t.Errorf("the refusal of a worktree that is not there names no worktree: %s", r.body)
		}
		if w := f.worktree(t, "w1"); w.Unread != 0 || w.UnreadSince != "" {
			t.Errorf("the worktree after the read: %+v", w)
		}
	})

	t.Run("GET /v1/inbox: a notice; POST /v1/notices/{id}/known", func(t *testing.T) {
		// Nothing of the worktree waits for master now: its holder says things done.
		f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "The head is in."})
		r := e.do(t, "GET", "/v1/inbox", nil)
		list := rtList(t, "the inbox", r.body)
		if r.status != 200 || len(list) != 1 {
			t.Fatalf("GET /v1/inbox with things done alone: HTTP %d %s", r.status, r.body)
		}
		en := rtExactly(t, "a notice entry", list[0], "type", "at", "notice")
		n := rtExactly(t, "the notice of an entry", en["notice"], "id", "project", "worktree", "kind", "agent", "text", "at")
		if rtStr(t, en, "type") != "notice" || rtStr(t, n, "project") != "routes" || rtStr(t, n, "worktree") != "w1" || rtStr(t, n, "kind") != "done" ||
			rtStr(t, n, "agent") != "cc" || rtStr(t, n, "text") != "The head is in." || rtStr(t, n, "at") == "" || rtStr(t, n, "at") != rtStr(t, en, "at") {
			t.Errorf("the notice entry: %s", list[0])
		}
		id := string(n["id"])
		r = e.do(t, "POST", "/v1/notices/"+id+"/known", map[string]any{})
		known := rtObject(t, "the notice I know answers", r.body, "id", "project", "worktree", "kind", "agent", "text", "at", "known")
		if r.status != 200 || string(known["id"]) != id || rtStr(t, known, "known") == "" {
			t.Fatalf("POST known: HTTP %d %s", r.status, r.body)
		}
		if _, err := time.Parse(time.RFC3339, rtStr(t, known, "known")); err != nil {
			t.Errorf("known is no time: %s", known["known"])
		}
		again := e.do(t, "POST", "/v1/notices/"+id+"/known", map[string]any{})
		if again.status != 200 || rtStr(t, rtObject(t, "a known notice", again.body, "known"), "known") != rtStr(t, known, "known") {
			t.Errorf("POST known on a known notice: HTTP %d %s, want it as it is", again.status, again.body)
		}
		rtRefused(t, "I know on no notice", e.do(t, "POST", "/v1/notices/999999/known", map[string]any{}), 404, "not_found")
		if in := e.inbox(t); len(in) != 0 {
			t.Errorf("the inbox after I know: %+v", in)
		}
	})

	t.Run("GET and PUT /v1/away, GET /v1/notify", func(t *testing.T) {
		r := e.do(t, "GET", "/v1/away", nil)
		a := rtExactly(t, "the switch", r.body, "away", "since")
		if r.status != 200 || string(a["away"]) != "false" || rtStr(t, a, "since") != "" {
			t.Errorf("GET /v1/away: HTTP %d %s", r.status, r.body)
		}
		r = e.do(t, "PUT", "/v1/away", map[string]any{"away": true})
		a = rtExactly(t, "the switch PUT answers", r.body, "away", "since")
		if r.status != 200 || string(a["away"]) != "true" || rtStr(t, a, "since") == "" {
			t.Errorf("PUT /v1/away: HTTP %d %s", r.status, r.body)
		}
		rtRefused(t, "a switch that is neither true nor false", e.do(t, "PUT", "/v1/away", map[string]any{"away": "yes"}), 400, "invalid")
		r = e.do(t, "GET", "/v1/notify", nil)
		n := rtExactly(t, "Notify's state", r.body, "away", "since", "channel", "ready", "missing", "why", "state", "last", "failed", "unsure")
		if r.status != 200 || string(n["away"]) != "true" || rtStr(t, n, "since") != rtStr(t, a, "since") || rtStr(t, n, "channel") != "qq" ||
			len(rtList(t, "failed", n["failed"])) != 0 || len(rtList(t, "unsure", n["unsure"])) != 0 {
			t.Errorf("GET /v1/notify: HTTP %d %s", r.status, r.body)
		}
		// No settings were written for this hub: the channel is not ready, and the setting that is
		// missing is named, never a value.
		if string(n["ready"]) != "false" || rtStr(t, n, "missing") == "" {
			t.Errorf("Notify of a hub with empty settings: %s, want it not ready with the missing setting named", r.body)
		}
		if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": false}); r.status != 200 || string(rtExactly(t, "the switch", r.body, "away", "since")["away"]) != "false" {
			t.Errorf("PUT /v1/away false: HTTP %d %s", r.status, r.body)
		}
	})

	t.Run("the vault and the papers service", func(t *testing.T) {
		r := e.do(t, "GET", "/v1/vault/tree?root=05-math", nil)
		tr := rtExactly(t, "the vault's tree", r.body, "root", "vault", "exists", "truncated", "dirs", "files")
		files := rtList(t, "its files", tr["files"])
		if r.status != 200 || rtStr(t, tr, "root") != "05-math" || string(tr["exists"]) != "true" || len(files) != 2 || len(rtList(t, "its folders", tr["dirs"])) != 0 {
			t.Fatalf("GET /v1/vault/tree: HTTP %d %s", r.status, r.body)
		}
		rtObject(t, "a file of the vault's tree", files[0], "path", "size", "modified_at")
		rtRefused(t, "the vault's tree of a folder outside it", e.do(t, "GET", "/v1/vault/tree?root=..", nil), 400, "invalid")
		r = e.do(t, "GET", "/v1/vault/doc?path="+q("05-math/topics.md"), nil)
		if r.status != 200 || string(r.body) != "# Topics\n" || r.header.Get("Content-Type") != "text/plain; charset=utf-8" || r.header.Get("X-Hub-Hash") == "" ||
			r.header.Get("Content-Security-Policy") != "sandbox" || r.header.Get("Cache-Control") != "no-store" || r.header.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("GET /v1/vault/doc: HTTP %d %q %v", r.status, r.body, r.header)
		}
		rtRefused(t, "a doc the vault does not hold", e.do(t, "GET", "/v1/vault/doc?path="+q("05-math/none.md"), nil), 404, "not_found")
		tick := map[string]any{"path": "04-learn/transformers/index.md", "line": 2, "was": "- [ ] [[01-attention]]", "checked": true}
		r = e.do(t, "POST", "/v1/vault/tick", tick)
		line := rtExactly(t, "what a tick answers", r.body, "path", "line", "text")
		if r.status != 200 || rtStr(t, line, "path") != "04-learn/transformers/index.md" || string(line["line"]) != "2" || rtStr(t, line, "text") != "- [x] [[01-attention]]" {
			t.Errorf("POST /v1/vault/tick: HTTP %d %s", r.status, r.body)
		}
		// The line is no longer the one master was shown.
		rtRefused(t, "a tick of a line that changed", e.do(t, "POST", "/v1/vault/tick", tick), 409, "stale")
		// No papers service is named: its requests are not found.
		for _, c := range []struct{ method, path string }{{"GET", "/v1/papers"}, {"GET", "/v1/papers/list?q=depth"}, {"POST", "/v1/papers/add"}, {"DELETE", "/v1/papers/1"}} {
			var body any
			if c.method == "POST" {
				body = map[string]any{"id": "x"}
			}
			rtRefused(t, c.method+" "+c.path+" with no papers service", e.do(t, c.method, c.path, body), 404, "not_found")
		}
	})

	t.Run("an outer thing over the same requests", func(t *testing.T) {
		// An outer thing is reviewed outside the hub: it has no file, no hash and no diff, and a
		// comment on it is on the whole thing.
		f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "render", "kind": "outer", "need": true, "open": "http://localhost:3000/render"})
		outer := f.item("render")
		if got := e2eItemNames(t, e, base+"/items?kind=outer"); got != outer {
			t.Fatalf("GET items?kind=outer lists %q, want %q", got, outer)
		}
		if got := e2eItemNames(t, e, base+"/items?kind=docs"); strings.Contains(got, outer) {
			t.Errorf("GET items?kind=docs lists the outer thing: %q", got)
		}
		it := e.item(t, "routes", outer)
		if it == nil || it.Kind != "outer" || it.State != "needs_review" || it.By != "cc" || it.Open != "http://localhost:3000/render" || it.Hash != "" || (it.Base != nil && *it.Base != "") {
			t.Errorf("the outer thing: %+v", it)
		}
		rtRefused(t, "the file of an outer thing", e.do(t, "GET", base+"/file?item="+q(outer), nil), 400, "invalid")
		rtRefused(t, "the diff of an outer thing", e.do(t, "GET", base+"/diff?item="+q(outer), nil), 400, "invalid")
		rtRefused(t, "a comment with an anchor on an outer thing", e.do(t, "POST", base+"/comments", map[string]any{"item": outer, "text": "here",
			"anchor": map[string]any{"lines": []int{1, 1}, "quote": "x"}}), 400, "invalid")
		// Its approval takes no hash, and no base is kept.
		r := e.do(t, "POST", base+"/approve", map[string]any{"item": outer})
		ap := rtObject(t, "the outer thing an approval answers", r.body, "item", "kind", "state", "held", "base", "open")
		if r.status != 200 || rtStr(t, ap, "state") != "approved" || string(ap["held"]) != "true" || rtStr(t, ap, "base") != "" {
			t.Fatalf("approve an outer thing: HTTP %d %s", r.status, r.body)
		}
		if r := e.do(t, "POST", base+"/send", map[string]any{"worktree": "w1"}); r.status != 200 || string(rtObject(t, "the Send", r.body, "approvals")["approvals"]) != "1" {
			t.Errorf("the Send of the outer thing's approval: HTTP %d %s", r.status, r.body)
		}
		// A comment on the whole thing stays on it, approved as it is.
		r = e.do(t, "POST", base+"/comments", map[string]any{"item": outer, "text": "the legend is cut"})
		if c := rtObject(t, "the outer thing a comment answers", r.body, "state", "comments"); r.status != 201 || rtStr(t, c, "state") != "approved" || len(rtList(t, "its comments", c["comments"])) != 1 {
			t.Errorf("a comment on an approved outer thing: HTTP %d %s", r.status, r.body)
		}
		// Its holder takes it out: master has nothing to decide on it.
		f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "render", "kind": "outer", "need": false})
		if it := e.item(t, "routes", outer); it != nil {
			t.Errorf("the outer thing after it was taken out: %+v", it)
		}
	})

	t.Run("what is no request", func(t *testing.T) {
		for _, c := range []struct{ method, path string }{{"GET", "/v1/nope"}, {"GET", "/v1"}, {"GET", "/v1/projects/routes"}, {"GET", "/v1/projects/routes/nope"}, {"GET", "/v1/questions"}} {
			if r := e.do(t, c.method, c.path, nil); r.status != 404 && r.status != 405 {
				t.Errorf("%s %s: HTTP %d %s, want 404 or 405", c.method, c.path, r.status, r.body)
			}
		}
		// A method a request does not take is refused and changes nothing.
		for _, c := range []struct{ method, path string }{{"POST", "/v1/projects/routes/items"}, {"PUT", "/v1/projects/routes"}, {"DELETE", "/v1/away"},
			{"POST", "/v1/inbox"}, {"GET", "/v1/projects/routes/send"}, {"GET", "/v1/projects/routes/approve"}, {"GET", "/v1/vault/tick"}} {
			if r := e.do(t, c.method, c.path, nil); r.status != 404 && r.status != 405 {
				t.Errorf("%s %s: HTTP %d %s, want 404 or 405", c.method, c.path, r.status, r.body)
			}
		}
		if p := e.project(t, "routes"); p == nil || !p.There || p.Priority != 2 {
			t.Errorf("the project after the requests that are none: %+v", p)
		}
	})
}

// TestRoutesE2EVaultTop: GET /v1/vault/tree with an empty root lists the vault's top, every folder
// and file named from the vault's top: what the page asks for at first (its Folder box empty: the
// vault's top). The hub refuses it now (400): see bugs2-e2.md.
func TestRoutesE2EVaultTop(t *testing.T) {
	t.Parallel()
	vault := vteVault(t)
	e := startEngine(t, engineOpts{vault: vault})
	r := e.do(t, "GET", "/v1/vault/tree?root=", nil)
	if r.status != 200 {
		t.Fatalf("GET /v1/vault/tree?root= : HTTP %d %s, want 200 with the vault's top", r.status, r.body)
	}
	var tree struct {
		Root   string `json:"root"`
		Exists bool   `json:"exists"`
		Dirs   []struct {
			Path   string `json:"path"`
			Parent string `json:"parent"`
		} `json:"dirs"`
		Files []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	r.decode(t, &tree)
	var dirs, files []string
	for _, d := range tree.Dirs {
		dirs = append(dirs, d.Path)
	}
	for _, f := range tree.Files {
		files = append(files, f.Path)
	}
	sort.Strings(dirs)
	sort.Strings(files)
	if tree.Root != "" || !tree.Exists || strings.Join(dirs, " ") != "04-learn 04-learn/transformers 05-math" ||
		strings.Join(files, " ") != "04-learn/transformers/fig.png 04-learn/transformers/index.md 05-math/3D Gaussian Splatting.md 05-math/topics.md" {
		t.Errorf("the vault's top: %s", r.body)
	}
}
