package main

// Regression tests of the "robust" findings of the first review. Each test drives the real
// program, as the e2e tests do, through the scenario the finding described and asserts the fixed
// behaviour: findings 12, 14, 20, 23 and 35.

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"hub/internal/sys"
)

// RgRobustStartEngine starts serve on a root folder of the caller's own (so a second hub can
// open the same store), with the given grace for a gone file.
func RgRobustStartEngine(t *testing.T, root, grace string) *engineProc {
	t.Helper()
	return startEngine(t, engineOpts{root: root, extra: []string{"--missing-grace", grace}})
}

// RgRobustApprove approves an item with the hash its file has now.
func RgRobustApprove(t *testing.T, e *engineProc, project, item string) string {
	t.Helper()
	it := e.item(t, project, item)
	if it == nil || it.Hash == "" {
		t.Fatalf("%s is not in review with a hash: %+v", item, it)
	}
	if r := e.do(t, "POST", "/v1/projects/"+project+"/approve", map[string]any{"item": item, "hash": it.Hash}); r.status != 200 {
		t.Fatalf("approve %s: HTTP %d %s", item, r.status, r.body)
	}
	return it.Hash
}

func RgRobustComment(t *testing.T, e *engineProc, project, item, text string) httpResp {
	t.Helper()
	it := e.item(t, project, item)
	if it == nil {
		t.Fatalf("%s is not in review", item)
	}
	return e.do(t, "POST", "/v1/projects/"+project+"/comments", map[string]any{"item": item, "text": text, "hash": it.Hash})
}

func RgRobustHasRef(refs []string, blob string) bool {
	for _, r := range refs {
		if strings.HasSuffix(r, "/"+blob) {
			return true
		}
	}
	return false
}

// ---- finding 12: serve waits for calls under way before the store closes ----

// TestRgRobust12ShutdownFinishesCallsUnderWay: an approve whose body is still arriving when
// SIGTERM comes is finished, answered and stored before the hub exits.
func TestRgRobust12ShutdownFinishesCallsUnderWay(t *testing.T) {
	t.Parallel()
	if sys.Windows {
		t.Skip("Windows sends a program no signal: the hub there is stopped at once")
	}
	root := t.TempDir()
	e := RgRobustStartEngine(t, root, "10s")
	f := newFixture(t, e, "rg12")
	writeFile(t, f.doc("a.md"), []byte("# A\n"))
	item := f.docItem("a.md")
	f.waits(t, item)
	hash := e.item(t, "rg12", item).Hash
	// An agent's session and a reader of the stream stay connected: neither holds the hub up.
	f.hold(t)
	sndE2EStream(t, e)

	u, _ := url.Parse(e.url)
	conn, err := net.Dial("tcp", u.Host)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	body := fmt.Sprintf(`{"item":%q,"hash":%q}`, item, hash)
	half := len(body) / 2
	fmt.Fprintf(conn, "POST /v1/projects/rg12/approve HTTP/1.1\r\nHost: %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\n\r\n%s",
		u.Host, len(body), body[:half])
	time.Sleep(300 * time.Millisecond) // the handler runs and waits for the rest of the body

	e.cmd.Process.Signal(syscall.SIGTERM)
	select {
	case <-e.exited:
		t.Fatalf("the hub exited at SIGTERM while a call was under way:\n%s", e.log)
	case <-time.After(800 * time.Millisecond):
	}
	if _, err := conn.Write([]byte(body[half:])); err != nil {
		t.Fatalf("the hub closed the connection of the call under way: %v", err)
	}
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("the call under way got no answer: %v\n%s", err, e.log)
	}
	var it itemT
	json.NewDecoder(resp.Body).Decode(&it)
	resp.Body.Close()
	if resp.StatusCode != 200 || it.State != "approved" || !it.Held {
		t.Fatalf("the call under way answered HTTP %d %+v, want 200 approved and held", resp.StatusCode, it)
	}
	select {
	case <-e.exited:
	case <-time.After(6 * time.Second):
		t.Fatalf("the hub did not exit after its last call ended")
	}
	if code := e.cmd.ProcessState.ExitCode(); code != 0 {
		t.Errorf("the hub exited with %d, want 0:\n%s", code, e.log)
	}
	if !strings.Contains(e.log.String(), " stop") {
		t.Errorf("the hub did not log its stop:\n%s", e.log)
	}
	if _, err := os.Stat(filepath.Join(e.varDir, "engine.json")); !os.IsNotExist(err) {
		t.Errorf("engine.json is still there after the stop: %v", err)
	}

	// What was answered is what the store kept: the approval, still held for master's Send, and
	// the worktree's holder.
	e2 := RgRobustStartEngine(t, root, "10s")
	got := e2.item(t, "rg12", item)
	if got == nil || got.State != "approved" || got.Base == nil || *got.Base != hash || !got.Held {
		t.Fatalf("after a restart the item is %+v, want approved and held with base %s", got, hash)
	}
	if !RgRobustHasRef(hubRefs(t, f.repo), hash) {
		t.Errorf("the approved base has no ref: %v", hubRefs(t, f.repo))
	}
	if p := e2.project(t, "rg12"); p == nil || p.Held != 1 {
		t.Errorf("after a restart the project is %+v, want one approval held", p)
	}
	f.e = e2
	if w := f.worktree(t, "w1"); w == nil || w.Holder == nil || w.Holder.Client != "cc" || w.Holder.Gen != 1 {
		t.Errorf("after a restart the worktree's holder is %+v", w)
	}
}

// ---- finding 14: only this machine's own pages and tools reach the hub ----

func TestRgRobust14HostAndOriginGuard(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rg14")
	u, _ := url.Parse(e.url)
	_, port, _ := net.SplitHostPort(u.Host)

	send := func(method, path, host, origin string, body string) int {
		t.Helper()
		var req *http.Request
		var err error
		if body != "" {
			req, err = http.NewRequest(method, e.url+path, strings.NewReader(body))
		} else {
			req, err = http.NewRequest(method, e.url+path, nil)
		}
		if err != nil {
			t.Fatal(err)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if host != "" {
			req.Host = host
		}
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		resp, err := httpClient.Do(req)
		if err != nil {
			t.Fatalf("%s %s: %v", method, path, err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	evil := "evil.example:" + port

	// A rebound name in Host is refused, for reads and for writes.
	if s := send("GET", "/v1/projects", evil, "", ""); s != http.StatusMisdirectedRequest {
		t.Errorf("GET /v1/projects with Host %s: HTTP %d, want 421", evil, s)
	}
	if s := send("GET", "/v1/projects", evil, "http://"+evil, ""); s != http.StatusMisdirectedRequest {
		t.Errorf("GET /v1/projects as page %s: HTTP %d, want 421", evil, s)
	}
	// The guard stands before every route, also one the hub no longer has.
	planted := filepath.Join(e.workspace, "01-projects", "planted")
	b, _ := json.Marshal(map[string]any{"id": "planted"})
	if s := send("POST", "/v1/projects", evil, "http://"+evil, string(b)); s != http.StatusMisdirectedRequest {
		t.Errorf("POST /v1/projects with Host %s: HTTP %d, want 421", evil, s)
	}
	if _, err := os.Stat(planted); !os.IsNotExist(err) {
		t.Errorf("a refused request still made folders at %s", planted)
	}
	// A write that the hub does have is refused the same way.
	if s := send("PATCH", "/v1/projects/rg14", evil, "", `{"priority":9}`); s != http.StatusMisdirectedRequest {
		t.Errorf("PATCH with Host %s: HTTP %d, want 421", evil, s)
	}
	if s := send("PUT", "/v1/away", evil, "http://"+evil, `{"away":true}`); s != http.StatusMisdirectedRequest {
		t.Errorf("PUT /v1/away with Host %s: HTTP %d, want 421", evil, s)
	}
	if s := send("DELETE", "/v1/projects/rg14", evil, "", ""); s != http.StatusMisdirectedRequest {
		t.Errorf("DELETE with Host %s: HTTP %d, want 421", evil, s)
	}
	for _, h := range []string{"127.0.0.1.evil.example:" + port, "localhost.evil.example:" + port, "0.0.0.0:" + port} {
		if s := send("GET", "/v1/projects", h, "", ""); s != http.StatusMisdirectedRequest {
			t.Errorf("GET with Host %s: HTTP %d, want 421", h, s)
		}
	}

	// A foreign page is refused even with a loopback Host.
	for _, o := range []string{"http://evil.example", "https://127.0.0.1:" + port, "null", "file://"} {
		if s := send("DELETE", "/v1/projects/rg14", "", o, ""); s != http.StatusForbidden {
			t.Errorf("DELETE from Origin %q: HTTP %d, want 403", o, s)
		}
	}
	if s := send("GET", "/v1/projects/rg14/items", "", "http://evil.example", ""); s != http.StatusForbidden {
		t.Errorf("GET items from a foreign Origin: HTTP %d, want 403", s)
	}
	for _, o := range []string{"http://evil.example", "null"} {
		if s := send("PATCH", "/v1/projects/rg14", "", o, `{"priority":9}`); s != http.StatusForbidden {
			t.Errorf("PATCH from Origin %q: HTTP %d, want 403", o, s)
		}
	}
	found := false
	for _, p := range e.projects(t) {
		if p.ID == "rg14" {
			found = true
			if !p.There || p.Priority != 0 {
				t.Errorf("a refused request changed the project: %+v", p)
			}
		}
		if p.ID == "planted" {
			t.Errorf("a refused request made a project")
		}
	}
	if !found {
		t.Fatalf("a refused DELETE deleted the project")
	}
	var away struct {
		Away bool `json:"away"`
	}
	e.do(t, "GET", "/v1/away", nil).decode(t, &away)
	if away.Away {
		t.Errorf("a refused PUT turned the away switch on")
	}

	// The hub's own page, VS Code and local tools are answered.
	for _, c := range []struct{ host, origin string }{
		{"", ""}, {"localhost:" + port, ""}, {"[::1]:" + port, ""},
		{"", "http://127.0.0.1:" + port}, {"", "http://localhost:" + port},
	} {
		if s := send("GET", "/v1/projects/rg14/items", c.host, c.origin, ""); s != 200 {
			t.Errorf("GET items with Host %q Origin %q: HTTP %d, want 200", c.host, c.origin, s)
		}
	}
	_ = f
}

// ---- finding 20: an outer thing named like a doc ----

func TestRgRobust20OuterNamedLikeADoc(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rg20")
	f.hold(t)
	writeFile(t, f.doc("demo"), []byte("# demo\n"))
	f.mark(t, "openspec/demo")
	doc := f.docItem("demo")
	base := RgRobustApprove(t, e, "rg20", doc)
	if !RgRobustHasRef(hubRefs(t, f.repo), base) {
		t.Fatalf("no ref of the approved base: %v", hubRefs(t, f.repo))
	}

	out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/demo", "kind": "outer", "need": true, "open": "http://localhost:3000"})
	if !out.IsErr || !strings.Contains(out.Text, doc+" is in review already as text") {
		t.Errorf("marking an outer thing named like an approved doc: %+v, want a refusal that names what is in review", out)
	}
	items := e.items(t, "rg20")
	if len(items) != 1 || items[0].Item != doc || items[0].Kind != "text" || items[0].State != "approved" || items[0].Base == nil || *items[0].Base != base {
		t.Fatalf("the doc's row changed: %+v, want one text row, approved, base %s", items, base)
	}
	if !RgRobustHasRef(hubRefs(t, f.repo), base) {
		t.Errorf("the doc's base ref is gone: %v", hubRefs(t, f.repo))
	}
	// Taking it out as an outer thing is refused too: it is in review as a document.
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/demo", "kind": "outer", "need": false}); !out.IsErr {
		t.Errorf("taking the doc out as an outer thing was accepted: %s", out.Text)
	}
	if it := e.item(t, "rg20", doc); it == nil || it.Kind != "text" || it.State != "approved" {
		t.Errorf("the doc's row after the refused take-out: %+v", it)
	}

	// The other way round: an outer thing first, then a doc of its name.
	site := f.docItem("site")
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/site", "kind": "outer", "need": true, "open": "http://localhost:3000"})
	writeFile(t, f.doc("site"), []byte("# site\n"))
	out = f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/site", "need": true})
	if !out.IsErr || !strings.Contains(out.Text, site+" is in review already as outer") {
		t.Errorf("marking a doc named like an outer thing: %+v, want a refusal that names what is in review", out)
	}
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/site", "kind": "text", "need": true}); !out.IsErr {
		t.Errorf("marking a doc named like an outer thing, with its kind, was accepted: %s", out.Text)
	}
	outer := func(when string) {
		t.Helper()
		if it := e.item(t, "rg20", site); it == nil || it.Kind != "outer" || it.Open != "http://localhost:3000" || it.State != "needs_review" || it.By != "cc" {
			t.Errorf("%s: the outer thing's row changed: %+v", when, it)
		}
	}
	outer("after the refused marks")
	// The hub's own watch sees a changed file of that name: over two looks the outer thing's row
	// stays, and so does the doc's.
	time.Sleep(6500 * time.Millisecond)
	outer("after two looks at the file of its name")
	if it := e.item(t, "rg20", doc); it == nil || it.Kind != "text" || it.State != "approved" {
		t.Errorf("the doc's row after two looks: %+v", it)
	}
}

// ---- finding 23: a file gone for a moment keeps its review ----

func TestRgRobust23BriefGapKeepsTheItem(t *testing.T) {
	t.Parallel()
	e := RgRobustStartEngine(t, t.TempDir(), "5s")
	f := newFixture(t, e, "rg23")
	f.hold(t)
	doc := f.doc("a.md")
	item := f.docItem("a.md")
	content := []byte("# A\n\nline\n")
	writeFile(t, doc, content)
	f.mark(t, "openspec/a.md")
	base := RgRobustApprove(t, e, "rg23", item)
	if r := RgRobustComment(t, e, "rg23", item, "fix the line"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}

	check := func(when string) {
		t.Helper()
		it := e.item(t, "rg23", item)
		if it == nil {
			t.Fatalf("%s: the item left review", when)
		}
		// Master's comment on the approved doc is no note: it stays approved and holds the comment.
		if it.State != "approved" || it.Gone || len(it.Comments) != 1 || it.Base == nil || *it.Base != base {
			t.Fatalf("%s: item %+v, want approved with master's comment and base %s", when, it, base)
		}
		if !RgRobustHasRef(hubRefs(t, f.repo), base) {
			t.Fatalf("%s: the base ref is gone: %v", when, hubRefs(t, f.repo))
		}
		if w := f.worktree(t, "w1"); w == nil || w.Unread != 2 || w.Approved != 1 || w.Waits != 0 {
			t.Fatalf("%s: the worktree %+v, want the approval and the comment unread", when, w)
		}
	}

	// As a stash and pop, or a rebase pause: gone long enough for the 3 s tick and the page's
	// looks to see it gone, back well before the grace.
	if err := os.Remove(doc); err != nil {
		t.Fatal(err)
	}
	check("just gone")
	time.Sleep(3300 * time.Millisecond)
	check("gone for 3.3 s, past a tick")
	writeFile(t, doc, content)
	check("back")
	time.Sleep(3300 * time.Millisecond)
	check("back, past a tick")
	rd := f.read(t)
	if len(rd.Comments) != 1 || rd.Comments[0].Item != item || rd.Comments[0].State != "approved" || rd.Comments[0].Base != base ||
		len(rd.Comments[0].Comments) != 1 || rd.Comments[0].Comments[0].Text != "fix the line" || len(rd.Approved) != 1 || rd.Approved[0].Item != item {
		t.Errorf("the holder no longer gets master's comment and approval: %+v", rd)
	}

	// Gone for good: an approved file that stays gone past the grace waits as a deletion, which
	// master decides; it keeps what it held, its comment and its base.
	if err := os.Remove(doc); err != nil {
		t.Fatal(err)
	}
	if !waitUntil(e2eWatchWait, func() bool {
		it := e.item(t, "rg23", item)
		return it != nil && it.Gone
	}) {
		t.Fatalf("a file gone past the grace does not wait as a deletion: %+v", e.item(t, "rg23", item))
	}
	it := e.item(t, "rg23", item)
	if it.State != "needs_review" || it.Hash != "gone" || it.Last != "approved" || it.Base == nil || *it.Base != base || len(it.Comments) != 1 {
		t.Errorf("the deletion waits as %+v, want needs_review, hash gone, last approved, its comment and base %s", it, base)
	}
	if !RgRobustHasRef(hubRefs(t, f.repo), base) {
		t.Errorf("the base ref of a deletion that waits is gone: %v", hubRefs(t, f.repo))
	}
	file := "/v1/projects/rg23/file?item=" + url.QueryEscape(item)
	if r := e.do(t, "GET", file, nil); r.status != 404 || r.header.Get("X-Hub-Hash") != "gone" || r.errCode() != "gone" {
		t.Errorf("the file of the deletion: HTTP %d %v %s", r.status, r.header, r.body)
	}
	if r := e.do(t, "GET", file+"&base=1", nil); r.status != 200 || string(r.body) != string(content) || r.header.Get("X-Hub-Base") != "approved" || r.header.Get("X-Hub-Hash") != base {
		t.Errorf("base=1 of the deletion: HTTP %d %q %v, want what it held", r.status, r.body, r.header)
	}
	// Master approves the deletion as it was shown; it stays an item.
	if r := e.do(t, "POST", "/v1/projects/rg23/approve", map[string]any{"item": item, "hash": "gone"}); r.status != 200 {
		t.Fatalf("approve the deletion: HTTP %d %s", r.status, r.body)
	}
	if it := e.item(t, "rg23", item); it == nil || it.State != "approved" || !it.Gone || len(it.Comments) != 0 {
		t.Errorf("the approved deletion: %+v, want it approved, gone, its comments cleared", it)
	}
}

// ---- finding 35: writes of several statements are all or nothing ----

// RgRobustDB opens the hub's store beside it, to plant a failure in it.
func RgRobustDB(t *testing.T, e *engineProc) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(e.varDir, "hub.db")+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func RgRobustExec(t *testing.T, db *sql.DB, q string) {
	t.Helper()
	if _, err := db.Exec(q); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
}

func TestRgRobust35WritesAreAtomic(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rg35")
	f.hold(t)
	db := RgRobustDB(t, e)

	t.Run("comment: a failed state update stores no comment", func(t *testing.T) {
		writeFile(t, f.doc("c.md"), []byte("# C\n"))
		f.mark(t, "openspec/c.md")
		item := f.docItem("c.md")
		RgRobustExec(t, db, `CREATE TRIGGER rg_fail BEFORE UPDATE OF state ON reviews WHEN NEW.state = 'commented' AND NEW.item = 'w1:openspec/c.md'
			BEGIN SELECT RAISE(ABORT, 'rg injected failure'); END`)
		r := RgRobustComment(t, e, "rg35", item, "half a comment")
		RgRobustExec(t, db, `DROP TRIGGER rg_fail`)
		if r.status < 500 {
			t.Fatalf("the comment with a failing state update answered HTTP %d %s, want a failure", r.status, r.body)
		}
		it := e.item(t, "rg35", item)
		if it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
			t.Fatalf("after the failed comment the item is %+v, want needs_review with no comment", it)
		}
		if w := f.worktree(t, "w1"); w == nil || w.Unread != 0 || w.Commented != 0 {
			t.Errorf("the half-stored comment counts for the worktree: %+v", w)
		}
		if rd := f.read(t); len(rd.Comments) != 0 {
			t.Errorf("the half-stored comment reached the holder: %+v", rd.Comments)
		}
	})

	t.Run("a Send over two items: a failure on the second writes neither", func(t *testing.T) {
		writeFile(t, f.doc("s1.md"), []byte("# S1\n"))
		writeFile(t, f.doc("s2.md"), []byte("# S2\n"))
		f.mark(t, "openspec/s1.md")
		f.mark(t, "openspec/s2.md")
		s1, s2 := f.docItem("s1.md"), f.docItem("s2.md")
		RgRobustExec(t, db, `CREATE TRIGGER rg_fail BEFORE UPDATE OF state ON reviews WHEN NEW.state = 'commented' AND NEW.item = 'w1:openspec/s2.md'
			BEGIN SELECT RAISE(ABORT, 'rg injected failure'); END`)
		r := e.do(t, "POST", "/v1/projects/rg35/send", map[string]any{"rounds": []map[string]any{
			{"item": s1, "hash": f.hash(t, "openspec/s1.md"), "comments": []map[string]any{{"text": "one"}}},
			{"item": s2, "hash": f.hash(t, "openspec/s2.md"), "comments": []map[string]any{{"text": "two"}}}}})
		RgRobustExec(t, db, `DROP TRIGGER rg_fail`)
		if r.status < 500 {
			t.Fatalf("the Send with a failing write answered HTTP %d %s, want a failure", r.status, r.body)
		}
		for _, item := range []string{s1, s2} {
			if it := e.item(t, "rg35", item); it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
				t.Errorf("after the failed Send %s is %+v, want needs_review with no comment", item, it)
			}
		}
		if rd := f.read(t); len(rd.Comments) != 0 {
			t.Errorf("a Send that failed reached the holder: %+v", rd.Comments)
		}
	})

	t.Run("review again: a failed comments delete keeps the row as it was", func(t *testing.T) {
		writeFile(t, f.doc("r.md"), []byte("# R\n"))
		f.mark(t, "openspec/r.md")
		item := f.docItem("r.md")
		if r := RgRobustComment(t, e, "rg35", item, "old comment"); r.status != 201 {
			t.Fatalf("comment: HTTP %d %s", r.status, r.body)
		}
		RgRobustExec(t, db, `CREATE TRIGGER rg_fail BEFORE DELETE ON comments WHEN OLD.item = 'w1:openspec/r.md'
			BEGIN SELECT RAISE(ABORT, 'rg injected failure'); END`)
		out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/r.md", "need": true})
		RgRobustExec(t, db, `DROP TRIGGER rg_fail`)
		if !out.IsErr {
			t.Fatalf("review with a failing comments delete succeeded: %s", out.Text)
		}
		it := e.item(t, "rg35", item)
		if it == nil || it.State != "commented" || len(it.Comments) != 1 {
			t.Fatalf("after the failed review the item is %+v, want commented with its one comment", it)
		}
		for _, en := range e.inbox(t) {
			if en.Item != nil && en.Item.Project == "rg35" && en.Item.Item == item {
				t.Errorf("the item is back in the inbox with master's old comments")
			}
		}
	})

	t.Run("read: a failed write marks nothing read", func(t *testing.T) {
		// r.md holds master's comment, unread. The read that cannot mark it read brings an error
		// and ends nothing; the next brings the comment.
		RgRobustExec(t, db, `CREATE TRIGGER rg_fail BEFORE UPDATE OF read ON comments BEGIN SELECT RAISE(ABORT, 'rg injected failure'); END`)
		out := f.mcp.call(t, "read", map[string]any{"agent": f.agent})
		RgRobustExec(t, db, `DROP TRIGGER rg_fail`)
		if !out.IsErr {
			t.Fatalf("read with a failing write succeeded: %s", out.Text)
		}
		if w := f.worktree(t, "w1"); w == nil || w.Unread != 1 {
			t.Fatalf("after the failed read the worktree is %+v, want its one comment unread", w)
		}
		if rd := f.read(t); len(rd.Comments) != 1 || rd.Comments[0].Item != f.docItem("r.md") {
			t.Errorf("the read after the failed one brought %+v", rd)
		}
	})

	t.Run("take out: a failed comments delete keeps the row and its base", func(t *testing.T) {
		// An agent takes out only what master has nothing to decide on: here a file of the baseline
		// that master approved changed, commented on, and that is then written back as it started.
		start, err := os.ReadFile(f.doc("project.md"))
		if err != nil {
			t.Fatal(err)
		}
		writeFile(t, f.doc("project.md"), []byte("# rg35\n\nchanged\n"))
		f.mark(t, "openspec/project.md")
		item := f.docItem("project.md")
		base := RgRobustApprove(t, e, "rg35", item)
		if r := RgRobustComment(t, e, "rg35", item, "a comment"); r.status != 201 {
			t.Fatalf("comment: HTTP %d %s", r.status, r.body)
		}
		// As master approved it, it is not where it started: the approval stays.
		if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/project.md", "need": false}); !out.IsErr || !strings.Contains(out.Text, "as master approved it") {
			t.Fatalf("taking out an approved change: %+v, want a refusal", out)
		}
		writeFile(t, f.doc("project.md"), start)
		RgRobustExec(t, db, `CREATE TRIGGER rg_fail BEFORE DELETE ON comments WHEN OLD.item = 'w1:openspec/project.md'
			BEGIN SELECT RAISE(ABORT, 'rg injected failure'); END`)
		out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": "openspec/project.md", "need": false})
		RgRobustExec(t, db, `DROP TRIGGER rg_fail`)
		if !out.IsErr {
			t.Fatalf("taking out with a failing comments delete succeeded: %s", out.Text)
		}
		it := e.item(t, "rg35", item)
		if it == nil || len(it.Comments) != 1 || it.Base == nil || *it.Base != base {
			t.Fatalf("after the failed take-out the item is %+v, want its row, its comment and base %s", it, base)
		}
		if !RgRobustHasRef(hubRefs(t, f.repo), base) {
			t.Fatalf("the base ref went although the row stayed: %v", hubRefs(t, f.repo))
		}
		var orphans int
		if err := db.QueryRow(`SELECT count(*) FROM comments c WHERE NOT EXISTS (SELECT 1 FROM reviews r WHERE r.project = c.project AND r.item = c.item)`).Scan(&orphans); err != nil {
			t.Fatal(err)
		}
		if orphans != 0 {
			t.Errorf("%d comments have no review row", orphans)
		}

		// Once nothing fails, the take-out removes all of it.
		f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": "openspec/project.md", "need": false})
		if e.item(t, "rg35", item) != nil {
			t.Errorf("the item is still in review after need false")
		}
		if RgRobustHasRef(hubRefs(t, f.repo), base) {
			t.Errorf("the base ref remains after the item left review")
		}
		if err := db.QueryRow(`SELECT count(*) FROM comments WHERE item = 'w1:openspec/project.md'`).Scan(&orphans); err != nil || orphans != 0 {
			t.Errorf("%d comments of the item taken out remain (%v)", orphans, err)
		}
	})
}
