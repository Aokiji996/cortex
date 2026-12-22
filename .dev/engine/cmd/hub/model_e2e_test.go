package main

// End-to-end tests of the project model, over HTTP against the real program and with no agent at
// all: projects are found in the workspace and never made; every changed file of a worktree waits
// for master by the hub's own watch; the worktrees of a project as git lists them; the tree and
// the docs of the main checkout (what is merged) and of a worktree; master's priority of the
// projects; and the base kept in git. Every top-level name starts with e2e or TestE2E.

import (
	"bytes"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// e2eNames answers the ids of GET /v1/projects, in the order listed.
func e2eNames(t *testing.T, e *engineProc) string {
	t.Helper()
	var names []string
	for _, p := range e.projects(t) {
		names = append(names, p.ID)
	}
	return strings.Join(names, " ")
}

// e2eItemNames answers the names of the items a request lists, sorted.
func e2eItemNames(t *testing.T, e *engineProc, path string) string {
	t.Helper()
	r := e.do(t, "GET", path, nil)
	if r.status != 200 {
		t.Fatalf("GET %s: HTTP %d %s", path, r.status, r.body)
	}
	var items []itemT
	r.decode(t, &items)
	names := []string{}
	for _, it := range items {
		names = append(names, it.Item)
	}
	sort.Strings(names)
	return strings.Join(names, " ")
}

// e2eKeys answers the fields a JSON object is missing of those named.
func e2eKeys(obj map[string]json.RawMessage, keys ...string) []string {
	var missing []string
	for _, k := range keys {
		if _, ok := obj[k]; !ok {
			missing = append(missing, k)
		}
	}
	return missing
}

// TestE2EProjectsAreFound: a project is a folder of the workspace's 01-projects that is a git
// repository of its own with openspec inside; the hub finds it at its start, at every look and at
// once when the projects are asked for or one is named, and never makes one.
func TestE2EProjectsAreFound(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	ws := filepath.Join(root, "ws")
	top := filepath.Join(ws, "01-projects")
	before := e2eMakeProject(t, ws, "before")
	// Folders that do not fit, made before the start too: a repository with no openspec, an
	// openspec folder in no repository, a name that is no project's, and a plain file.
	plain := filepath.Join(top, "plain")
	writeFile(t, filepath.Join(plain, "README.md"), []byte("# plain\n"))
	mustGit(t, plain, "init", "-q", "-b", "main")
	e2eCommit(t, plain, "start")
	writeFile(t, filepath.Join(top, "nogit", "openspec", "project.md"), []byte("# nogit\n"))
	if err := os.Rename(e2eMakeProject(t, ws, "badname"), filepath.Join(top, "Bad.Name")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(top, "a-file"), []byte("no folder\n"))
	e := startEngine(t, engineOpts{root: root})

	// The one that fits is listed, with every field of a project.
	r := e.do(t, "GET", "/v1/projects", nil)
	if r.status != 200 {
		t.Fatalf("GET /v1/projects: HTTP %d %s", r.status, r.body)
	}
	var raw []map[string]json.RawMessage
	r.decode(t, &raw)
	if len(raw) != 1 {
		t.Fatalf("GET /v1/projects lists %s, want the project before alone", r.body)
	}
	if missing := e2eKeys(raw[0], "id", "repo", "docs", "there", "priority", "held"); len(missing) != 0 {
		t.Errorf("a project is listed without %v: %s", missing, r.body)
	}
	if _, has := raw[0]["space"]; has {
		t.Errorf("a project is listed with a space: %s", r.body)
	}
	p := e.project(t, "before")
	if p == nil || p.Repo != before || p.Docs != filepath.Join(before, "openspec") || !p.There || p.Priority != 0 || p.Held != 0 {
		t.Fatalf("the project made before the start is listed as %+v", p)
	}

	// One made after the start is listed at once when the projects are asked for.
	after := e2eMakeProject(t, ws, "after")
	if got := e2eNames(t, e); got != "after before" {
		t.Fatalf("after a second project was made the projects are %q, want after and before, by name", got)
	}
	if p := e.project(t, "after"); p.Repo != after || p.Docs != filepath.Join(after, "openspec") || !p.There || p.Priority != 0 {
		t.Errorf("the project made after the start is listed as %+v", p)
	}
	// One named in a request is found at once too.
	e2eMakeProject(t, ws, "named")
	if r := e.do(t, "GET", "/v1/projects/named/items", nil); r.status != 200 || strings.TrimSpace(string(r.body)) != "[]" {
		t.Errorf("the items of a project made a moment ago: HTTP %d %s, want 200 and none", r.status, r.body)
	}
	// And the hub's own look finds one with no request at all, and tells the stream.
	events := addStream(t, e)
	e2eMakeProject(t, ws, "late")
	if ev, ok := vteWait(events, "projects.changed", e2eWatchWait, `"id":"late"`, `"there":true`); !ok {
		t.Errorf("a project made with no request after it was not told within %s", e2eWatchWait)
	} else if !strings.Contains(ev.data, `"priority":0`) || !strings.Contains(ev.data, `"repo":`) {
		t.Errorf("projects.changed for a project that was found carries %s", ev.data)
	}

	// A linked worktree of a project is no project, though it lies in 01-projects and holds
	// openspec: its .git is a file.
	linked := filepath.Join(top, "linked")
	mustGit(t, before, "worktree", "add", "-q", "-b", "wt-linked", linked)
	if st, err := os.Stat(filepath.Join(linked, ".git")); err != nil || st.IsDir() {
		t.Fatalf("the linked worktree's .git is no file: %v", err)
	}
	if _, err := os.Stat(filepath.Join(linked, "openspec", "project.md")); err != nil {
		t.Fatalf("the linked worktree holds no openspec: %v", err)
	}
	if got := e2eNames(t, e); got != "after before late named" {
		t.Fatalf("the projects are %q, want after, before, late and named: none of the folders that do not fit", got)
	}
	for _, id := range []string{"plain", "nogit", "Bad.Name", "badname", "a-file", "linked"} {
		if r := e.do(t, "GET", "/v1/projects/"+id+"/items", nil); r.status != 404 {
			t.Errorf("the items of %s, which is no project: HTTP %d %s, want 404", id, r.status, r.body)
		}
	}
	// The refusal names the projects that are there.
	if r := e.do(t, "GET", "/v1/projects/nope/items", nil); r.status != 404 || !strings.Contains(string(r.body), "after, before, late, named") {
		t.Errorf("the items of no project: HTTP %d %s, want 404 naming the projects", r.status, r.body)
	}

	// The hub makes no project: the request is gone, and so is every way to make a folder.
	for _, body := range []map[string]any{{"id": "made"}, {"id": "made", "repo": filepath.Join(root, "elsewhere")}} {
		r := e.do(t, "POST", "/v1/projects", body)
		if r.status != 404 || r.errCode() != "not_found" {
			t.Errorf("POST /v1/projects %v: HTTP %d %s, want 404", body, r.status, r.body)
		}
	}
	for _, dir := range []string{filepath.Join(top, "made"), filepath.Join(root, "elsewhere"), filepath.Join(ws, "00-brain")} {
		if _, err := os.Stat(dir); !os.IsNotExist(err) {
			t.Errorf("the hub made the folder %s: %v", dir, err)
		}
	}
	if p := e.project(t, "made"); p != nil {
		t.Errorf("POST /v1/projects made a project: %+v", p)
	}

	// A folder that comes to fit is found: the repository gets its openspec folder.
	writeFile(t, filepath.Join(plain, "openspec", "project.md"), []byte("# plain\n"))
	if p := e.project(t, "plain"); p == nil || !p.There || p.Repo != plain {
		t.Errorf("a repository that got its openspec folder is listed as %+v", p)
	}
	// One that no longer fits stays listed, as gone, and comes back with what master set.
	if r := e.do(t, "PATCH", "/v1/projects/plain", map[string]any{"priority": 7}); r.status != 200 {
		t.Fatalf("set the priority: HTTP %d %s", r.status, r.body)
	}
	if err := os.Rename(filepath.Join(plain, "openspec"), filepath.Join(plain, "specs")); err != nil {
		t.Fatal(err)
	}
	if p := e.project(t, "plain"); p == nil || p.There || p.Priority != 7 {
		t.Errorf("a project whose folder no longer fits is listed as %+v, want there: false", p)
	}
	if err := os.Rename(filepath.Join(plain, "specs"), filepath.Join(plain, "openspec")); err != nil {
		t.Fatal(err)
	}
	if p := e.project(t, "plain"); p == nil || !p.There || p.Priority != 7 {
		t.Errorf("a project whose folder came back is listed as %+v, want it there with its priority", p)
	}
	// A project's name is 1 to 64 of a-z 0-9 - _, starting with a letter or a digit.
	longest := strings.Repeat("x", 64)
	// (Each is made elsewhere and moved in whole, so that no look sees it under another name.)
	for _, id := range []string{longest, longest + "x", "_under", "-dash", "Upper", "9-lives_ok"} {
		if err := os.Rename(e2eMakeProject(t, filepath.Join(root, "staging", id), "made"), filepath.Join(top, id)); err != nil {
			t.Fatal(err)
		}
	}
	if got := e2eNames(t, e); got != "plain 9-lives_ok after before late named "+longest {
		t.Errorf("the projects are %q, want plain (priority 7), then by name 9-lives_ok and the name of 64 letters among them, and none whose name does not fit", got)
	}
	// Nothing in any project's folder was written by the hub but its store, which lies elsewhere.
	for _, repo := range []string{before, after} {
		if got := mustGit(t, repo, "status", "--porcelain"); got != "" {
			t.Errorf("the hub changed the checkout of %s:\n%s", repo, got)
		}
		if refs := hubRefs(t, repo); len(refs) != 0 {
			t.Errorf("the hub wrote refs in %s with nothing approved: %v", repo, refs)
		}
	}
}

// TestE2EChangedFileWaitsWithNoAgent: every changed file of a worktree waits for master whether
// or not an agent marked it: a document under openspec and a file of code appear in the items and
// in the inbox at one of the hub's looks, are served with their hash, and are approved and sent
// by HTTP alone.
func TestE2EChangedFileWaitsWithNoAgent(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{projects: []string{"demo"}})
	f := newFixture(t, e, "demo")
	notes, code := f.item("openspec/notes.md"), f.item("src/a.py")
	if notes != "w1:openspec/notes.md" || code != "w1:src/a.py" {
		t.Fatalf("the fixture names the items %q and %q", notes, code)
	}
	if items := e.items(t, "demo"); len(items) != 0 {
		t.Fatalf("a worktree with nothing changed has items: %+v", items)
	}
	notesBytes, codeBytes := []byte("# Notes\n\nA line.\n"), []byte("def a():\n    return 1\n")
	writeFile(t, f.path("openspec/notes.md"), notesBytes)
	writeFile(t, f.path("src/a.py"), codeBytes)
	// What is not watched never waits: a binary file outside openspec, a path with a part that
	// starts with a dot, and a link.
	writeFile(t, f.path("src/blob.bin"), []byte("\x00\x01\x02 no text"))
	writeFile(t, f.path("src/.cache/x.py"), []byte("x = 1\n"))
	writeFile(t, f.path(".hidden.md"), []byte("# Hidden\n"))
	writeFile(t, f.path("openspec/.obsidian/workspace.md"), []byte("# Hidden\n"))
	outside := filepath.Join(t.TempDir(), "outside.py")
	writeFile(t, outside, []byte("outside = 1\n"))
	if err := os.Symlink(outside, f.path("src/link.py")); err != nil {
		t.Fatal(err)
	}
	// A file of the main checkout never waits: what is merged is not reviewed.
	writeFile(t, filepath.Join(f.repo, "openspec", "merged.md"), []byte("# Merged\n"))
	writeFile(t, filepath.Join(f.repo, "src", "merged.py"), []byte("merged = 1\n"))
	if !waitUntil(e2eWatchWait, func() bool {
		return e.item(t, "demo", notes) != nil && e.item(t, "demo", code) != nil
	}) {
		t.Fatalf("the changed files do not wait within %s: %+v", e2eWatchWait, e.items(t, "demo"))
	}
	for _, c := range []struct {
		item, kind, rel string
	}{{notes, "markdown", "openspec/notes.md"}, {code, "code", "src/a.py"}} {
		it := e.item(t, "demo", c.item)
		if it.Kind != c.kind || it.Worktree != "w1" || it.By != "" || it.Marked || it.State != "needs_review" || it.Project != "demo" {
			t.Errorf("%s waits as %+v, want kind %s of worktree w1, by nobody, not marked", c.item, it, c.kind)
		}
		if it.Hash != f.hash(t, c.rel) || it.Gone || it.Held || it.Baseline || it.Last != "" || (it.Base != nil && *it.Base != "") || it.Comments == nil {
			t.Errorf("%s waits as %+v, want its file's hash %s, new, with no base and an empty list of comments", c.item, it, f.hash(t, c.rel))
		}
	}
	// Each item carries every fact of the contract.
	var raw []map[string]json.RawMessage
	e.do(t, "GET", "/v1/projects/demo/items", nil).decode(t, &raw)
	for _, it := range raw {
		if missing := e2eKeys(it, "item", "worktree", "kind", "state", "hash", "by", "marked", "gone", "last", "baseline", "held", "check", "unchecked", "comments"); len(missing) != 0 {
			t.Errorf("an item is listed without %v: %s", missing, it["item"])
		}
		if string(it["check"]) != "null" || string(it["unchecked"]) != "false" || string(it["by"]) != `""` || string(it["marked"]) != "false" {
			t.Errorf("an item no agent marked or checked says %s", e2eJSON(t, it))
		}
	}

	// The filters. A second worktree holds documents of its own, of three kinds.
	other := e2eWorktree(t, f.repo, "w2")
	writeFile(t, filepath.Join(other, "openspec", "other.md"), []byte("# Other\n"))
	writeFile(t, filepath.Join(other, "openspec", "data.txt"), []byte("rows\n"))
	writeFile(t, filepath.Join(other, "openspec", "fig.png"), append([]byte("\x89PNG\r\n\x1a\n"), 0, 0, 0, 13, 'I', 'H', 'D', 'R', 9, 9))
	for _, item := range []string{"w2:openspec/other.md", "w2:openspec/data.txt", "w2:openspec/fig.png"} {
		e.waitItem(t, "demo", item)
	}
	const w2docs = "w2:openspec/data.txt w2:openspec/fig.png w2:openspec/other.md"
	for path, want := range map[string]string{
		"/v1/projects/demo/items":                       "w1:openspec/notes.md w1:src/a.py " + w2docs,
		"/v1/projects/demo/items?kind=&worktree=":       "w1:openspec/notes.md w1:src/a.py " + w2docs,
		"/v1/projects/demo/items?kind=docs":             "w1:openspec/notes.md " + w2docs,
		"/v1/projects/demo/items?kind=markdown":         "w1:openspec/notes.md w2:openspec/other.md",
		"/v1/projects/demo/items?kind=text":             "w2:openspec/data.txt",
		"/v1/projects/demo/items?kind=image":            "w2:openspec/fig.png",
		"/v1/projects/demo/items?kind=code":             "w1:src/a.py",
		"/v1/projects/demo/items?kind=latex":            "",
		"/v1/projects/demo/items?kind=outer":            "",
		"/v1/projects/demo/items?worktree=w1":           "w1:openspec/notes.md w1:src/a.py",
		"/v1/projects/demo/items?worktree=w2":           w2docs,
		"/v1/projects/demo/items?kind=docs&worktree=w1": "w1:openspec/notes.md",
		"/v1/projects/demo/items?kind=text&worktree=w2": "w2:openspec/data.txt",
		"/v1/projects/demo/items?kind=code&worktree=w2": "",
	} {
		if got := e2eItemNames(t, e, path); got != want {
			t.Errorf("GET %s lists %q, want %q", path, got, want)
		}
	}
	if r := e.do(t, "GET", "/v1/projects/demo/items?kind=nope", nil); r.status != 400 {
		t.Errorf("items of a kind that is none: HTTP %d %s, want 400", r.status, r.body)
	}
	// A worktree that is not there is refused with the project's worktrees named.
	if r := e.do(t, "GET", "/v1/projects/demo/items?worktree=nope", nil); r.status != 404 || !strings.Contains(string(r.body), "w1, w2") {
		t.Errorf("items of a worktree that is not there: HTTP %d %s, want 404 naming w1 and w2", r.status, r.body)
	}
	// The main checkout is no worktree, and no item is named without one.
	for _, item := range []string{".:openspec/merged.md", "openspec/merged.md", "main:openspec/merged.md", ".:src/merged.py"} {
		if it := e.item(t, "demo", item); it != nil {
			t.Errorf("a file of the main checkout waits: %+v", it)
		}
	}

	// The inbox lists them, as items.
	inbox := map[string]bool{}
	for _, en := range e.inbox(t) {
		if en.Type != "item" || en.Item == nil || en.Item.Project != "demo" {
			t.Errorf("an inbox entry of no item of demo: %+v", en)
			continue
		}
		inbox[en.Item.Item] = true
	}
	if len(inbox) != 5 || !inbox[notes] || !inbox[code] || !inbox["w2:openspec/other.md"] || !inbox["w2:openspec/data.txt"] || !inbox["w2:openspec/fig.png"] {
		t.Errorf("the inbox lists %v, want the five changed files", inbox)
	}

	// The file as it is now, with its hash; HEAD answers the hash without the bytes.
	for _, c := range []struct {
		item, rel string
		content   []byte
	}{{notes, "openspec/notes.md", notesBytes}, {code, "src/a.py", codeBytes}} {
		file := "/v1/projects/demo/file?item=" + url.QueryEscape(c.item)
		r := e.do(t, "GET", file, nil)
		if r.status != 200 || !bytes.Equal(r.body, c.content) || r.header.Get("X-Hub-Hash") != f.hash(t, c.rel) {
			t.Errorf("the file of %s: HTTP %d %q, X-Hub-Hash %q, want its bytes and %s", c.item, r.status, r.body, r.header.Get("X-Hub-Hash"), f.hash(t, c.rel))
		}
		if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") || r.header.Get("X-Content-Type-Options") != "nosniff" ||
			r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("the file of %s is not served inert: %v", c.item, r.header)
		}
		head := addGet(t, "HEAD", e.url+file)
		if head.status != 200 || len(head.body) != 0 || head.header.Get("X-Hub-Hash") != f.hash(t, c.rel) {
			t.Errorf("HEAD of %s: HTTP %d, %d bytes, hash %q", c.item, head.status, len(head.body), head.header.Get("X-Hub-Hash"))
		}
		// A file that is new stands in nothing it could be compared with.
		if r := e.do(t, "GET", file+"&base=1", nil); r.status != 404 {
			t.Errorf("base=1 of %s, a new file: HTTP %d %s, want 404", c.item, r.status, r.body)
		}
	}
	if r := e.do(t, "GET", "/v1/projects/demo/file?item="+url.QueryEscape("w1:openspec/none.md"), nil); r.status != 404 {
		t.Errorf("the file of an item not in review: HTTP %d %s, want 404", r.status, r.body)
	}

	// Master approves the document by HTTP: a hash that is not the file's is refused; with the
	// file's hash it is approved at once and held until the Send.
	approve := func(item, hash string) httpResp {
		t.Helper()
		return e.do(t, "POST", "/v1/projects/demo/approve", map[string]any{"item": item, "hash": hash})
	}
	if r := approve(notes, strings.Repeat("0", 40)); r.status != 409 {
		t.Errorf("approve with a hash that is not the file's: HTTP %d %s, want 409", r.status, r.body)
	}
	if p := e.project(t, "demo"); p.Held != 0 {
		t.Errorf("a refused approval is held: %+v", p)
	}
	hash := f.hash(t, "openspec/notes.md")
	if r := approve(notes, hash); r.status != 200 {
		t.Fatalf("approve the document: HTTP %d %s", r.status, r.body)
	}
	if it := e.item(t, "demo", notes); it == nil || it.State != "approved" || !it.Held || it.Base == nil || *it.Base != hash {
		t.Errorf("the approved document: %+v, want approved, held, its base %s", it, hash)
	}
	if p := e.project(t, "demo"); p == nil || p.Held != 1 {
		t.Errorf("the project with one approval not yet sent: %+v, want held 1", p)
	}
	for _, en := range e.inbox(t) {
		if en.Item != nil && en.Item.Item == notes {
			t.Errorf("an approved item is still in the inbox")
		}
	}
	// The base is kept in the project's repository, alive by the hub's own ref, with no commit.
	if got := mustGit(t, f.repo, "rev-parse", "refs/hub/approved/"+hash); got != hash {
		t.Errorf("refs/hub/approved/%s points at %s", hash, got)
	}
	if got := mustGit(t, f.repo, "cat-file", "-p", hash); got != strings.TrimSpace(string(notesBytes)) {
		t.Errorf("the base kept in git is %q", got)
	}
	if got := mustGit(t, f.dir, "log", "--format=%s"); got != "start" {
		t.Errorf("the hub committed in the worktree: %q", got)
	}
	if r := e.do(t, "GET", "/v1/projects/demo/file?item="+url.QueryEscape(notes)+"&base=1", nil); r.status != 200 || !bytes.Equal(r.body, notesBytes) ||
		r.header.Get("X-Hub-Base") != "approved" || r.header.Get("X-Hub-Hash") != hash {
		t.Errorf("base=1 of the approved document: HTTP %d %q %v", r.status, r.body, r.header)
	}

	// Master's Send carries it.
	r := e.do(t, "POST", "/v1/projects/demo/send", map[string]any{})
	if r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	var sent struct {
		Items     []itemT `json:"items"`
		Comments  int     `json:"comments"`
		Approvals int     `json:"approvals"`
		Answers   int     `json:"answers"`
	}
	r.decode(t, &sent)
	if sent.Approvals != 1 || sent.Comments != 0 || sent.Answers != 0 || len(sent.Items) != 1 || sent.Items[0].Item != notes || sent.Items[0].Held {
		t.Errorf("the Send answered %s, want the one approval it carried", r.body)
	}
	if p := e.project(t, "demo"); p == nil || p.Held != 0 {
		t.Errorf("the project after the Send: %+v, want held 0", p)
	}
	if it := e.item(t, "demo", notes); it == nil || it.State != "approved" || it.Held {
		t.Errorf("the document after the Send: %+v, want approved and no longer held", it)
	}
	// Nothing to send is refused.
	if r := e.do(t, "POST", "/v1/projects/demo/send", map[string]any{}); r.status != 400 {
		t.Errorf("a Send with nothing to send: HTTP %d %s, want 400", r.status, r.body)
	}
	// The code still waits; the approved document, changed again, waits again and says what master
	// last decided.
	if it := e.item(t, "demo", code); it == nil || it.State != "needs_review" {
		t.Errorf("the code after the Send: %+v, want it waiting", it)
	}
	writeFile(t, f.path("openspec/notes.md"), append(append([]byte{}, notesBytes...), []byte("One more.\n")...))
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "demo", notes)
		return it != nil && it.State == "needs_review"
	}) {
		t.Fatalf("the approved document, changed, does not wait again: %+v", e.item(t, "demo", notes))
	}
	if it := e.item(t, "demo", notes); it.Last != "approved" || it.By != "" || it.Marked || it.Base == nil || *it.Base != hash || it.Hash == hash {
		t.Errorf("the document that waits again: %+v, want last approved, its base kept, another hash", it)
	}
	r = e.do(t, "GET", "/v1/projects/demo/diff?item="+url.QueryEscape(notes), nil)
	if r.status != 200 || !strings.Contains(string(r.body), "+One more.") || strings.Contains(string(r.body), "+A line.") {
		t.Errorf("the diff since the approval: HTTP %d %s", r.status, r.body)
	}
	// Written back as master approved it, it leaves the inbox again.
	writeFile(t, f.path("openspec/notes.md"), notesBytes)
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "demo", notes)
		return it != nil && it.State == "approved"
	}) {
		t.Errorf("the document, again as master approved it, still waits: %+v", e.item(t, "demo", notes))
	}
	// A new file that is deleted again leaves review: it stood in nothing master could decide on.
	if err := os.Remove(f.path("src/a.py")); err != nil {
		t.Fatal(err)
	}
	if !waitUntil(e2eWatchWait, func() bool { return e.item(t, "demo", code) == nil }) {
		t.Errorf("a new file that was deleted still waits: %+v", e.item(t, "demo", code))
	}
}

// e2eJSON writes a value as JSON for a failure's words.
func e2eJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// TestE2EWorktreesListed: GET worktrees lists a project's linked worktrees as git names them, by
// name, each with where it lies, its branch and head, its OpenSpec changes and its counts; the
// main checkout is none of them.
func TestE2EWorktreesListed(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	repo := e2eMakeProject(t, e.workspace, "demo")
	// A project with no worktree lists none: a list, not null.
	if r := e.do(t, "GET", "/v1/projects/demo/worktrees", nil); r.status != 200 || strings.TrimSpace(string(r.body)) != "[]" {
		t.Fatalf("the worktrees of a project that has none: HTTP %d %s, want []", r.status, r.body)
	}
	f := newFixture(t, e, "demo")
	type wtT struct {
		Name      string   `json:"name"`
		Path      string   `json:"path"`
		Branch    string   `json:"branch"`
		Head      string   `json:"head"`
		Openspec  []string `json:"openspec"`
		Waits     int      `json:"waits"`
		Commented int      `json:"commented"`
		Approved  int      `json:"approved"`
		Held      int      `json:"held"`
		Settled   bool     `json:"settled"`
	}
	list := func() []wtT {
		t.Helper()
		r := e.do(t, "GET", "/v1/projects/demo/worktrees", nil)
		if r.status != 200 {
			t.Fatalf("GET worktrees: HTTP %d %s", r.status, r.body)
		}
		var raw []map[string]json.RawMessage
		r.decode(t, &raw)
		for _, w := range raw {
			if missing := e2eKeys(w, "name", "path", "branch", "head", "openspec", "waits", "commented", "approved", "held", "settled"); len(missing) != 0 {
				t.Fatalf("a worktree is listed without %v: %s", missing, r.body)
			}
			if o := strings.TrimSpace(string(w["openspec"])); !strings.HasPrefix(o, "[") {
				t.Fatalf("a worktree's openspec is %s, want a list", o)
			}
			for _, old := range []string{"worktree", "waiting"} {
				if _, has := w[old]; has {
					t.Errorf("a worktree is listed with the old field %s: %s", old, r.body)
				}
			}
		}
		var out []wtT
		r.decode(t, &out)
		return out
	}
	// The worktree made a moment ago is listed at once: git is asked at each request.
	ws := list()
	head := mustGit(t, f.dir, "rev-parse", "HEAD")
	if len(ws) != 1 || ws[0].Name != "w1" || ws[0].Path != f.dir || ws[0].Branch != "wt-w1" || ws[0].Head != head || len(ws[0].Head) != 40 ||
		ws[0].Openspec == nil || len(ws[0].Openspec) != 0 || ws[0].Waits+ws[0].Commented+ws[0].Approved+ws[0].Held != 0 || ws[0].Settled {
		t.Fatalf("the worktree with nothing changed is listed as %+v, want w1 at %s on wt-w1 at %s, with nothing and not settled", ws, f.dir, head)
	}
	if !strings.HasPrefix(f.dir, filepath.Join(e.root, "orca")) || strings.HasPrefix(f.dir, e.workspace) || strings.HasPrefix(f.dir, repo) {
		t.Fatalf("the fixture's worktree lies at %s, want it outside the workspace %s", f.dir, e.workspace)
	}

	// Its files in review are counted, and its OpenSpec changes named: every <name> with a file in
	// review under openspec/changes/<name>/, the archive being no name.
	proposal, tasks := f.docItem("changes/add-head/proposal.md"), f.docItem("changes/add-head/tasks.md")
	for rel, content := range map[string]string{
		"openspec/changes/add-head/proposal.md":       "# Add a head\n",
		"openspec/changes/add-head/tasks.md":          "- [ ] 1.1 the head\n",
		"openspec/changes/calib/design.md":            "# Calibration\n",
		"openspec/changes/archive/old-one/summary.md": "# Old\n",
		"openspec/specs/depth/spec.md":                "# Depth\n",
		"src/head.py":                                 "head = 1\n",
	} {
		writeFile(t, f.path(rel), []byte(content))
	}
	f.waits(t, proposal, tasks, f.docItem("changes/calib/design.md"), f.docItem("changes/archive/old-one/summary.md"),
		f.docItem("specs/depth/spec.md"), f.item("src/head.py"))
	ws = list()
	if len(ws) != 1 || strings.Join(ws[0].Openspec, " ") != "add-head calib" || ws[0].Waits != 6 || ws[0].Approved != 0 || ws[0].Settled {
		t.Fatalf("the worktree with six files waiting is listed as %+v, want the changes add-head and calib and waits 6", ws)
	}
	// A new commit on its branch moves its head.
	e2eCommit(t, f.dir, "work")
	if ws = list(); ws[0].Head != mustGit(t, f.dir, "rev-parse", "HEAD") || ws[0].Head == head {
		t.Errorf("after a commit the worktree's head is %s, want %s", ws[0].Head, mustGit(t, f.dir, "rev-parse", "HEAD"))
	}
	// A commit on the worktree's branch is no baseline: its files still wait.
	if ws[0].Waits != 6 {
		t.Errorf("after a commit on its branch the worktree's waits are %d, want 6 still", ws[0].Waits)
	}

	// A second worktree, and the main checkout is none.
	other := e2eWorktree(t, f.repo, "a-second")
	ws = list()
	if len(ws) != 2 || ws[0].Name != "a-second" || ws[0].Path != other || ws[0].Branch != "wt-a-second" || ws[1].Name != "w1" {
		t.Fatalf("with a second worktree the list is %+v, want a-second and w1, by name", ws)
	}
	for _, w := range ws {
		if w.Path == f.repo || w.Name == "demo" || w.Branch == "main" {
			t.Errorf("the main checkout is listed as a worktree: %+v", w)
		}
	}

	// Master's decisions are counted: an approval held until the Send, a comment, and settled once
	// every item is approved and sent.
	f.approve(t, proposal)
	if r := e.do(t, "POST", "/v1/projects/demo/comments", map[string]any{"item": tasks, "hash": e.item(t, "demo", tasks).Hash, "text": "Split 1.1."}); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	// The comment is master's Send of it, and the approval not yet sent went with it.
	ws = list()
	if w := ws[1]; w.Waits != 4 || w.Commented != 1 || w.Approved != 1 || w.Held != 0 || w.Settled {
		t.Errorf("after an approval and a comment w1 is listed as %+v, want waits 4, commented 1, approved 1, held 0", w)
	}
	f.approve(t, f.docItem("changes/calib/design.md"))
	if w := list()[1]; w.Approved != 2 || w.Held != 1 || w.Waits != 3 || w.Settled {
		t.Errorf("with one approval not yet sent w1 is listed as %+v, want approved 2, held 1, waits 3", w)
	}
	if w := list()[0]; w.Waits+w.Commented+w.Approved+w.Held != 0 || w.Settled || len(w.Openspec) != 0 {
		t.Errorf("the second worktree, with nothing changed, is listed as %+v", w)
	}
	for _, item := range []string{tasks, f.docItem("changes/archive/old-one/summary.md"), f.docItem("specs/depth/spec.md"), f.item("src/head.py")} {
		f.approve(t, item)
	}
	if w := list()[1]; w.Settled || w.Approved != 6 || w.Held != 5 || w.Commented != 0 || w.Waits != 0 {
		t.Errorf("with every item approved and five not yet sent w1 is listed as %+v, want it not settled", w)
	}
	if r := e.do(t, "POST", "/v1/projects/demo/send", map[string]any{"worktree": "w1"}); r.status != 200 {
		t.Fatalf("send the worktree: HTTP %d %s", r.status, r.body)
	}
	if w := list()[1]; !w.Settled || w.Approved != 6 || w.Held != 0 || strings.Join(w.Openspec, " ") != "add-head calib" {
		t.Errorf("with every item approved and sent w1 is listed as %+v, want it settled", w)
	}
	if w := list()[0]; w.Settled {
		t.Errorf("a worktree with no items is settled: %+v", w)
	}

	// A worktree that is gone is listed no more, and takes its items with it.
	mustGit(t, f.repo, "worktree", "remove", "--force", f.dir)
	if ws = list(); len(ws) != 1 || ws[0].Name != "a-second" {
		t.Errorf("after w1 was removed the worktrees are %+v, want a-second alone", ws)
	}
	if !waitUntil(e2eWatchWait, func() bool { return len(e.items(t, "demo")) == 0 }) {
		t.Errorf("the items of a worktree that is gone remain: %+v", e.items(t, "demo"))
	}
	if refs := hubRefs(t, f.repo); len(refs) != 0 {
		t.Errorf("the bases of a worktree that is gone are still kept: %v", refs)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/worktrees", nil); r.status != 404 {
		t.Errorf("the worktrees of no project: HTTP %d %s, want 404", r.status, r.body)
	}
}

// TestE2EWorktreeNames: a worktree's name is the last part of its folder's path; one whose name
// does not fit, or whose name another that comes first by path already has, is left out and said
// once in the log.
func TestE2EWorktreeNames(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "demo")
	odd := filepath.Join(filepath.Dir(f.dir), "odd,name")
	second := filepath.Join(e.root, "zz", "w1") // after the fixture's w1 by path
	for dir, branch := range map[string]string{odd: "wt-odd", second: "wt-second"} {
		if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
			t.Fatal(err)
		}
		mustGit(t, f.repo, "worktree", "add", "-q", "-b", branch, dir)
		writeFile(t, filepath.Join(dir, "openspec", "left-out.md"), []byte("# Left out\n"))
	}
	if got := mustGit(t, f.repo, "worktree", "list", "--porcelain"); strings.Count(got, "worktree ") != 4 {
		t.Fatalf("git lists the worktrees\n%s\nwant the main checkout and three", got)
	}
	names := func() string {
		t.Helper()
		var ws []struct {
			Name string `json:"name"`
			Path string `json:"path"`
		}
		e.do(t, "GET", "/v1/projects/demo/worktrees", nil).decode(t, &ws)
		var out []string
		for _, w := range ws {
			out = append(out, w.Name+"="+w.Path)
		}
		return strings.Join(out, " ")
	}
	if got := names(); got != "w1="+f.dir {
		t.Fatalf("the worktrees are %q, want w1 at %s alone", got, f.dir)
	}
	// Nothing of a worktree that is left out is watched: over two looks only w1's file waits.
	writeFile(t, f.doc("kept.md"), []byte("# Kept\n"))
	f.waits(t, f.docItem("kept.md"))
	time.Sleep(3500 * time.Millisecond)
	if got := e2eItemNames(t, e, "/v1/projects/demo/items"); got != "w1:openspec/kept.md" {
		t.Errorf("the items are %q, want the file of the fixture's w1 alone", got)
	}
	if it := e.item(t, "demo", "w1:openspec/kept.md"); it == nil || it.Hash != f.hash(t, "openspec/kept.md") {
		t.Errorf("w1's item is not the file of the worktree that has the name: %+v", it)
	}
	if got := names(); got != "w1="+f.dir {
		t.Errorf("after two looks the worktrees are %q, want w1 at %s alone", got, f.dir)
	}
	// Said once in the log each, though many looks and requests have listed them.
	for _, dir := range []string{odd, second} {
		n := 0
		for _, line := range strings.Split(e.log.String(), "\n") {
			if strings.Contains(line, dir) {
				n++
			}
		}
		if n != 1 {
			t.Errorf("the log names the worktree %s that is left out %d times, want once:\n%s", dir, n, e.log)
		}
	}
}

// TestE2ETreeAndDocOfAWorktree: tree and doc read the main checkout's openspec folder (what is
// merged), and with worktree that worktree's as it is now.
func TestE2ETreeAndDocOfAWorktree(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "demo")
	merged := filepath.Join(f.repo, "openspec")
	// A second worktree, which holds no openspec folder.
	bare := e2eWorktree(t, f.repo, "bare")
	if err := os.RemoveAll(filepath.Join(bare, "openspec")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, f.doc("notes.md"), []byte("# Notes of the worktree\n"))
	writeFile(t, f.doc("project.md"), []byte("# demo\n\nAs the worktree changed it.\n"))
	writeFile(t, f.doc("changes/add-head/proposal.md"), []byte("# Add a head\n"))
	writeFile(t, f.doc("changes/add-head/findings/run-1.md"), []byte("loss 0.3\n"))
	writeFile(t, f.doc("ideas/wide-head/idea.md"), []byte("# A wider head\n"))
	writeFile(t, f.doc("ideas/wide-head/sketch.md"), []byte("a sketch\n"))
	writeFile(t, f.doc("experiments/2026-12-20.md"), []byte("a settled record\n"))
	writeFile(t, f.doc(".hidden/x.md"), []byte("hidden\n"))
	writeFile(t, f.path("src/a.py"), []byte("a = 1\n"))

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
	tree := func(query string) (treeT, string) {
		t.Helper()
		r := e.do(t, "GET", "/v1/projects/demo/tree"+query, nil)
		if r.status != 200 {
			t.Fatalf("GET tree%s: HTTP %d %s", query, r.status, r.body)
		}
		var tr treeT
		r.decode(t, &tr)
		var lines []string
		for _, x := range tr.Files {
			line := x.Path + ":" + x.Type
			if x.Evidence {
				line += ":evidence"
			}
			lines = append(lines, line)
			if x.ModifiedAt == "" || !strings.HasSuffix(x.ModifiedAt, "Z") || x.Size <= 0 {
				t.Errorf("tree%s lists %s without its size or time: %+v", query, x.Path, x)
			}
		}
		return tr, strings.Join(lines, " ")
	}

	// Without worktree: what is merged. Nothing of the worktree is in it.
	for _, query := range []string{"", "?worktree="} {
		tr, files := tree(query)
		if tr.Project != "demo" || tr.Worktree != "" || tr.Docs != merged || !tr.Exists || tr.Truncated || files != "project.md:markdown" {
			t.Errorf("tree%s answered %+v, want the main checkout's openspec folder with project.md alone", query, tr)
		}
	}
	// With it: the worktree's openspec folder as it is now, paths from that folder, evidence said.
	tr, files := tree("?worktree=w1")
	want := "changes/add-head/findings/run-1.md:markdown:evidence changes/add-head/proposal.md:markdown experiments/2026-12-20.md:markdown " +
		"ideas/wide-head/idea.md:markdown ideas/wide-head/sketch.md:markdown:evidence notes.md:markdown project.md:markdown"
	if tr.Project != "demo" || tr.Worktree != "w1" || tr.Docs != f.docs || !tr.Exists || tr.Truncated || files != want {
		t.Errorf("tree?worktree=w1 answered %+v\nfiles %s\nwant  %s", tr, files, want)
	}
	if r := e.do(t, "GET", "/v1/projects/demo/tree?worktree=nope", nil); r.status != 404 || !strings.Contains(string(r.body), "w1") {
		t.Errorf("the tree of a worktree that is not there: HTTP %d %s, want 404 naming w1", r.status, r.body)
	}
	if r := e.do(t, "GET", "/v1/projects/nope/tree?worktree=w1", nil); r.status != 404 {
		t.Errorf("the tree of no project: HTTP %d %s, want 404", r.status, r.body)
	}
	// A worktree whose openspec folder is not there says so.
	if tr, files := tree("?worktree=bare"); tr.Exists || files != "" || tr.Worktree != "bare" || tr.Files == nil {
		t.Errorf("the tree of a worktree with no openspec folder: %+v", tr)
	}

	// doc serves one file of that folder, in review or not, with its hash, inert and never kept.
	doc := func(query string) httpResp {
		t.Helper()
		return e.do(t, "GET", "/v1/projects/demo/doc?"+query, nil)
	}
	r := doc("path=notes.md&worktree=w1")
	h := r.header
	if r.status != 200 || string(r.body) != "# Notes of the worktree\n" || h.Get("X-Hub-Hash") != f.hash(t, "openspec/notes.md") ||
		h.Get("Content-Type") != "text/plain; charset=utf-8" || h.Get("X-Content-Type-Options") != "nosniff" ||
		h.Get("Content-Security-Policy") != "sandbox" || h.Get("Cache-Control") != "no-store" {
		t.Errorf("doc of the worktree's notes: HTTP %d %q %v", r.status, r.body, h)
	}
	if head := addGet(t, "HEAD", e.url+"/v1/projects/demo/doc?path=notes.md&worktree=w1"); head.status != 200 || len(head.body) != 0 ||
		head.header.Get("X-Hub-Hash") != h.Get("X-Hub-Hash") {
		t.Errorf("HEAD doc: HTTP %d, %d bytes, hash %q", head.status, len(head.body), head.header.Get("X-Hub-Hash"))
	}
	// The same path answers the worktree's file with worktree and the merged one without.
	if r := doc("path=project.md&worktree=w1"); r.status != 200 || string(r.body) != "# demo\n\nAs the worktree changed it.\n" {
		t.Errorf("doc of project.md in the worktree: HTTP %d %q", r.status, r.body)
	}
	if r := doc("path=project.md"); r.status != 200 || string(r.body) != "# demo\n" || r.header.Get("X-Hub-Hash") != e2eHash(t, f.repo, "openspec/project.md") {
		t.Errorf("doc of project.md as it is merged: HTTP %d %q", r.status, r.body)
	}
	if r := doc("path=notes.md"); r.status != 404 {
		t.Errorf("doc of a file that is in the worktree only, asked of what is merged: HTTP %d %s, want 404", r.status, r.body)
	}
	// Evidence is read on the page through doc.
	if r := doc("worktree=w1&path=" + url.QueryEscape("changes/add-head/findings/run-1.md")); r.status != 200 || string(r.body) != "loss 0.3\n" {
		t.Errorf("doc of evidence: HTTP %d %q", r.status, r.body)
	}
	// The path is from the openspec folder: nothing outside it is served, in a worktree either.
	// (0 stands for any refusal, where the contract names no status.)
	for query, status := range map[string]int{
		"worktree=w1&path=" + url.QueryEscape("../src/a.py"):          400,
		"worktree=w1&path=" + url.QueryEscape("openspec/notes.md"):    404,
		"worktree=w1&path=" + url.QueryEscape(".hidden/x.md"):         404,
		"worktree=w1&path=none.md":                                    404,
		"worktree=nope&path=notes.md":                                 404,
		"worktree=w1&path=" + url.QueryEscape(f.path("src/a.py")):     0,
		"worktree=w1&path=":                                           0,
		"worktree=" + url.QueryEscape("../w1") + "&path=notes.md":     0,
		"worktree=" + url.QueryEscape(f.dir) + "&path=notes.md":       0,
		"worktree=w1&path=" + url.QueryEscape("changes/add-head"):     0,
		"worktree=w1&path=" + url.QueryEscape("notes.md/../notes.md"): 0,
	} {
		r := doc(query)
		if (status != 0 && r.status != status) || r.status < 400 || r.status >= 500 || bytes.Contains(r.body, []byte("a = 1")) {
			t.Errorf("doc?%s: HTTP %d %s, want %d (0: any refusal)", query, r.status, r.body, status)
		}
	}

	// Reading is no review: evidence never waits, and what waits does so by the watch alone.
	f.waits(t, f.docItem("notes.md"), f.docItem("project.md"), f.docItem("changes/add-head/proposal.md"), f.docItem("ideas/wide-head/idea.md"),
		f.docItem("experiments/2026-12-20.md"), f.item("src/a.py"))
	got := e2eItemNames(t, e, "/v1/projects/demo/items?worktree=w1")
	if got != "w1:openspec/changes/add-head/proposal.md w1:openspec/experiments/2026-12-20.md w1:openspec/ideas/wide-head/idea.md "+
		"w1:openspec/notes.md w1:openspec/project.md w1:src/a.py" {
		t.Errorf("the items are %q: evidence and hidden files never wait, every other changed file does", got)
	}
	// The openspec folder that was removed in the other worktree held a file of the baseline: its
	// deletion is a decision of master's.
	if it := e.waitItem(t, "demo", "bare:openspec/project.md"); !it.Gone || it.Hash != "gone" || it.State != "needs_review" || it.Worktree != "bare" || !it.Baseline {
		t.Errorf("the deleted file of the baseline waits as %+v, want a deletion", it)
	}
	// project.md stands in what the worktree is compared with: it says so, and the others are new.
	if it := e.item(t, "demo", f.docItem("project.md")); it == nil || !it.Baseline {
		t.Errorf("a changed file of the baseline: %+v, want baseline true", it)
	}
	if it := e.item(t, "demo", f.docItem("notes.md")); it == nil || it.Baseline {
		t.Errorf("a new file: %+v, want baseline false", it)
	}
}

// TestE2EProjectPriority: master's priority of a project is a whole number, higher standing
// higher: the projects are listed and the inbox ordered by it, and the stream says it.
func TestE2EProjectPriority(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{projects: []string{"atlas", "vggt_any", "zeta"}})
	events := addStream(t, e)
	atlas, vggt := newFixture(t, e, "atlas"), newFixture(t, e, "vggt_any")
	if got := e2eNames(t, e); got != "atlas vggt_any zeta" {
		t.Fatalf("the projects before any priority are %q, want them by name", got)
	}
	// One item waits in each, atlas's the older.
	writeFile(t, atlas.doc("a.md"), []byte("# A\n"))
	atlas.waits(t, atlas.docItem("a.md"))
	writeFile(t, vggt.doc("b.md"), []byte("# B\n"))
	vggt.waits(t, vggt.docItem("b.md"))
	inbox := func() string {
		t.Helper()
		var out []string
		for _, en := range e.inbox(t) {
			if en.Item == nil {
				t.Fatalf("an inbox entry of no item: %+v", en)
			}
			out = append(out, en.Item.Project+":"+en.Item.Item)
		}
		return strings.Join(out, ",")
	}
	if got := inbox(); got != "atlas:w1:openspec/a.md,vggt_any:w1:openspec/b.md" {
		t.Fatalf("the inbox before any priority: %s, want the oldest first", got)
	}

	r := e.do(t, "PATCH", "/v1/projects/vggt_any", map[string]any{"priority": 1})
	if r.status != 200 || !strings.Contains(string(r.body), `"priority":1`) || !strings.Contains(string(r.body), `"id":"vggt_any"`) {
		t.Fatalf("PATCH a project's priority: HTTP %d %s", r.status, r.body)
	}
	if _, ok := vteWait(events, "projects.changed", 3*time.Second, `"id":"vggt_any"`, `"priority":1`); !ok {
		t.Fatalf("no projects.changed with the priority")
	}
	if got := inbox(); got != "vggt_any:w1:openspec/b.md,atlas:w1:openspec/a.md" {
		t.Fatalf("the inbox after the priority: %s, want the project of higher priority first", got)
	}
	if got := e2eNames(t, e); got != "vggt_any atlas zeta" {
		t.Fatalf("the projects after the priority are %q, want the higher first, then by name", got)
	}
	if p := e.project(t, "vggt_any"); p.Priority != 1 {
		t.Fatalf("projects: %+v", p)
	}
	// A whole number, also below zero; anything else is refused and changes nothing.
	if r := e.do(t, "PATCH", "/v1/projects/zeta", map[string]any{"priority": -2}); r.status != 200 {
		t.Errorf("PATCH a priority below zero: HTTP %d %s", r.status, r.body)
	}
	if r := e.do(t, "PATCH", "/v1/projects/atlas", map[string]any{"priority": 1}); r.status != 200 {
		t.Errorf("PATCH atlas: HTTP %d %s", r.status, r.body)
	}
	if got := e2eNames(t, e); got != "atlas vggt_any zeta" {
		t.Errorf("the projects are %q, want atlas and vggt_any (1, by name) before zeta (-2)", got)
	}
	if got := inbox(); got != "atlas:w1:openspec/a.md,vggt_any:w1:openspec/b.md" {
		t.Errorf("the inbox with equal priorities: %s, want the oldest first again", got)
	}
	for _, body := range []any{map[string]any{"priority": "high"}, map[string]any{"priority": 1.5}, map[string]any{}, map[string]any{"priority": nil},
		map[string]any{"priority": 2, "space": "write"}, map[string]any{"priority": true}, []int{3}} {
		if r := e.do(t, "PATCH", "/v1/projects/vggt_any", body); r.status != 400 || r.errCode() != "invalid" {
			t.Errorf("PATCH %v: HTTP %d %s", body, r.status, r.body)
		}
	}
	if p := e.project(t, "vggt_any"); p.Priority != 1 {
		t.Errorf("a refused PATCH changed the priority: %+v", p)
	}
	if r := e.do(t, "PATCH", "/v1/projects/none", map[string]any{"priority": 1}); r.status != 404 {
		t.Errorf("PATCH a project that is not there: HTTP %d", r.status)
	}
	// The goals went with their routes.
	for _, path := range []string{"/v1/projects/vggt_any/goals", "/v1/projects/vggt_any/goals/depth"} {
		if r := e.do(t, "GET", path, nil); r.status != 404 {
			t.Errorf("GET %s: HTTP %d, want 404: the hub has no goals", path, r.status)
		}
	}
	if r := e.do(t, "PATCH", "/v1/projects/vggt_any/goals/depth", map[string]any{"priority": 2}); r.status != 404 {
		t.Errorf("PATCH a goal's priority: HTTP %d, want 404: the hub has no goals", r.status)
	}
}

// TestE2EReapproveReplacesTheBasesRef: "the ref of the base it replaces is deleted", but not while
// another item of the project's one repository still has that content as its base.
func TestE2EReapproveReplacesTheBasesRef(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "e2e")
	same := []byte("shared line\n")
	writeFile(t, f.doc("notes.md"), same)
	writeFile(t, f.path("notes.txt"), same)
	doc, code := f.docItem("notes.md"), f.item("notes.txt")
	f.waits(t, doc, code)
	h1 := f.hash(t, "openspec/notes.md")
	if it := e.item(t, "e2e", code); it.Kind != "code" || it.Hash != h1 {
		t.Fatalf("the text file outside openspec waits as %+v, want code with the same hash %s", it, h1)
	}
	for _, it := range []string{doc, code} {
		if r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": it, "hash": h1}); r.status != 200 {
			t.Fatalf("approve %s: HTTP %d %s", it, r.status, r.body)
		}
	}
	if refs := hubRefs(t, f.repo); len(refs) != 1 || refs[0] != "refs/hub/approved/"+h1 {
		t.Fatalf("refs after two approvals of the same content: %v, want refs/hub/approved/%s alone", refs, h1)
	}
	// The doc is approved again with other content: its new base gets a ref, and the old one is
	// kept, since the code item still has it.
	writeFile(t, f.doc("notes.md"), []byte("shared line\nmore\n"))
	h2 := f.hash(t, "openspec/notes.md")
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "e2e", doc)
		return it != nil && it.State == "needs_review" && it.Hash == h2
	}) {
		t.Fatalf("the changed doc does not wait again: %+v", e.item(t, "e2e", doc))
	}
	if r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": doc, "hash": h2}); r.status != 200 {
		t.Fatalf("approve the doc again: HTTP %d %s", r.status, r.body)
	}
	refs := hubRefs(t, f.repo)
	sort.Strings(refs)
	wantRefs := []string{"refs/hub/approved/" + h1, "refs/hub/approved/" + h2}
	sort.Strings(wantRefs)
	if strings.Join(refs, " ") != strings.Join(wantRefs, " ") {
		t.Errorf("refs after re-approving the doc: %v, want %v (the base the code item still has is kept)", refs, wantRefs)
	}
	if r := e.do(t, "GET", "/v1/projects/e2e/file?item="+url.QueryEscape(code)+"&base=1", nil); r.status != 200 || !bytes.Equal(r.body, same) {
		t.Errorf("the code item's base after the doc was approved again: HTTP %d %q", r.status, r.body)
	}
	// The code is approved again with other content too: now no item has the first base, and its
	// ref is deleted.
	writeFile(t, f.path("notes.txt"), []byte("another line\n"))
	h3 := f.hash(t, "notes.txt")
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "e2e", code)
		return it != nil && it.State == "needs_review" && it.Hash == h3
	}) {
		t.Fatalf("the changed code does not wait again: %+v", e.item(t, "e2e", code))
	}
	if r := e.do(t, "POST", "/v1/projects/e2e/approve", map[string]any{"item": code, "hash": h3}); r.status != 200 {
		t.Fatalf("approve the code again: HTTP %d %s", r.status, r.body)
	}
	refs = hubRefs(t, f.repo)
	sort.Strings(refs)
	wantRefs = []string{"refs/hub/approved/" + h2, "refs/hub/approved/" + h3}
	sort.Strings(wantRefs)
	if strings.Join(refs, " ") != strings.Join(wantRefs, " ") {
		t.Errorf("refs after re-approving the code: %v, want %v (the replaced base's ref deleted)", refs, wantRefs)
	}
}
