package main

// End-to-end tests of Notify through HTTP: master's away switch (GET and PUT /v1/away), Notify's
// state (GET /v1/notify) and their stream events, against a stand-in for QQ (--notify-platform);
// and that a hub on a store that is not the workspace's own reads no settings folder unless
// one is named; what Notify sends (a question, a mark, what was not picked up) and what it never
// sends (a changed file no agent marked, things done), with "I know" on a notice.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// ntE2EPlatform is a stand-in for QQ that answers each message as answer says (a status and a
// body), and keeps what it was sent.
type ntE2EPlatform struct {
	*httptest.Server
	mu       sync.Mutex
	tokens   int
	messages []string
	answer   func(n int) (int, string)
}

func ntE2EStandIn(t *testing.T) *ntE2EPlatform {
	t.Helper()
	s := &ntE2EPlatform{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.URL.Path == "/app/getAppAccessToken" {
			s.tokens++
			io.WriteString(w, `{"access_token":"tok-e2e-0123456789","expires_in":7200}`)
			return
		}
		var body struct {
			Content string `json:"content"`
		}
		json.Unmarshal(raw, &body)
		s.messages = append(s.messages, body.Content)
		status, text := 200, `{"id":"m1"}`
		if s.answer != nil {
			status, text = s.answer(len(s.messages))
		}
		w.WriteHeader(status)
		io.WriteString(w, text)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *ntE2EPlatform) sent() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.messages...)
}

const ntE2ESecret = "secret-e2e-Kq7Zx81mPw"

// ntE2ESettings writes a settings folder of the test's own with the three names set.
func ntE2ESettings(t *testing.T, dir string) string {
	t.Helper()
	writeFile(t, filepath.Join(dir, "env"), []byte("QQBOT_APP_ID=app-e2e-102938\nQQBOT_CLIENT_SECRET="+ntE2ESecret+"\nCLAW_HOOK_TARGET=qqbot:c2c:USER-E2E-42\n"))
	return dir
}

type awayT struct {
	Away  bool   `json:"away"`
	Since string `json:"since"`
}

type untoldT struct {
	Project string   `json:"project"`
	Kinds   []string `json:"kinds"`
	Since   string   `json:"since"`
	At      string   `json:"at"`
	Tries   int      `json:"tries"`
	Reason  string   `json:"reason"`
	Again   string   `json:"again"`
	Held    bool     `json:"held"`
}

type notifyT struct {
	Away    bool   `json:"away"`
	Since   string `json:"since"`
	Channel string `json:"channel"`
	Ready   bool   `json:"ready"`
	Missing string `json:"missing"`
	Why     string `json:"why"`
	Last    *struct {
		At     string `json:"at"`
		Result string `json:"result"`
	} `json:"last"`
	Failed []untoldT `json:"failed"`
	Unsure []untoldT `json:"unsure"`
}

func ntE2ENotify(t *testing.T, e *engineProc) notifyT {
	t.Helper()
	r := e.do(t, "GET", "/v1/notify", nil)
	if r.status != 200 {
		t.Fatalf("GET /v1/notify: HTTP %d %s", r.status, r.body)
	}
	var n notifyT
	r.decode(t, &n)
	return n
}

// ntE2EAsk asks a question of two options as the fixture's holder.
func ntE2EAsk(t *testing.T, f *fixture, question, a, b string) {
	t.Helper()
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": question, "options": []map[string]any{
		{"label": a, "detail": "the first: " + a}, {"label": b, "detail": "the second: " + b}}})
}

func TestNotifyE2EAwayAndState(t *testing.T) {
	s := ntE2EStandIn(t)
	e := startEngine(t, engineOpts{settings: ntE2ESettings(t, t.TempDir()), platform: s.URL, extra: []string{"--notify-soon", "150ms"}})
	f := newFixture(t, e, "vggt_any")
	f.hold(t)
	events := sndE2EStream(t, e)

	// A new store's switch is off, and Notify says so with its channel ready.
	var a awayT
	r := e.do(t, "GET", "/v1/away", nil)
	r.decode(t, &a)
	if r.status != 200 || a.Away || a.Since != "" {
		t.Fatalf("GET /v1/away on a new store: HTTP %d %s", r.status, r.body)
	}
	n := ntE2ENotify(t, e)
	if n.Away || n.Channel != "qq" || !n.Ready || n.Missing != "" || n.Last != nil || n.Failed == nil || n.Unsure == nil || len(n.Failed)+len(n.Unsure) != 0 {
		t.Fatalf("Notify's state on a new store: %+v", n)
	}
	// Off, a question is not sent.
	ntE2EAsk(t, f, "Which loss?", "L1", "L2")
	time.Sleep(500 * time.Millisecond)
	if got := s.sent(); len(got) != 0 {
		t.Fatalf("sent with the switch off: %q", got)
	}
	// Anything but true or false is refused.
	for _, body := range []any{map[string]any{"away": "yes"}, map[string]any{"away": 1}, map[string]any{}, map[string]any{"on": true}, []int{1}} {
		if r := e.do(t, "PUT", "/v1/away", body); r.status != 400 {
			t.Errorf("PUT /v1/away %v: HTTP %d %s, want 400", body, r.status, r.body)
		}
	}
	if e.do(t, "GET", "/v1/away", nil).decode(t, &a); a.Away {
		t.Fatalf("a refused PUT turned the switch on")
	}
	// Turned on: what stood leaves at once, and the stream says both.
	r = e.do(t, "PUT", "/v1/away", map[string]any{"away": true})
	r.decode(t, &a)
	if r.status != 200 || !a.Away || a.Since == "" {
		t.Fatalf("PUT /v1/away true: HTTP %d %s", r.status, r.body)
	}
	sndE2EUntil(t, events, "away.changed with the switch on", func(ev sndE2EEvent) bool {
		var d awayT
		return ev.name == "away.changed" && json.Unmarshal([]byte(ev.data), &d) == nil && d.Away && d.Since == a.Since
	})
	var got awayT
	if e.do(t, "GET", "/v1/away", nil).decode(t, &got); !got.Away || got.Since != a.Since {
		t.Fatalf("GET /v1/away after the switch was turned on: %+v, want %+v", got, a)
	}
	if !waitUntil(3*time.Second, func() bool { return len(s.sent()) == 1 }) {
		t.Fatalf("what stood did not leave when the switch was turned on: %q", s.sent())
	}
	// The one that asks is named by its type.
	if got, want := s.sent()[0], "vggt_any · cc asks: Which loss? A L1 · B L2"; got != want {
		t.Fatalf("the message %q, want %q", got, want)
	}
	sndE2EUntil(t, events, "notify.changed with the message sent", func(ev sndE2EEvent) bool {
		var d notifyT
		return ev.name == "notify.changed" && json.Unmarshal([]byte(ev.data), &d) == nil && d.Away && d.Last != nil && d.Last.Result == "sent"
	})
	if n := ntE2ENotify(t, e); !n.Away || n.Since != a.Since || n.Last == nil || n.Last.Result != "sent" || n.Last.At == "" || len(n.Failed)+len(n.Unsure) != 0 {
		t.Fatalf("Notify's state after a message: %+v", n)
	}
	// Only a mark is told by Notify: a changed file no agent marked waits for master and is not
	// sent, though the switch is on and Notify gathers for one second only.
	writeFile(t, f.doc("notes.md"), []byte("# Notes\n"))
	if it := e.waitItem(t, "vggt_any", f.docItem("notes.md")); it.State != "needs_review" || it.Marked || it.By != "" {
		t.Fatalf("the changed file no agent marked: %+v", it)
	}
	time.Sleep(2500 * time.Millisecond) // more than two of Notify's windows
	if got := s.sent(); len(got) != 1 {
		t.Fatalf("a changed file no agent marked was sent: %q", got)
	}
	// Its holder's mark is told, after Notify's window.
	f.mark(t, "openspec/notes.md")
	if !waitUntil(5*time.Second, func() bool { return len(s.sent()) == 2 }) {
		t.Fatalf("the mark was not told: %q", s.sent())
	}
	if got, want := s.sent()[1], "vggt_any · to review: w1:openspec/notes.md"; got != want {
		t.Fatalf("the message %q, want %q", got, want)
	}
	// A message QQ refuses is listed as failed with a reason cleaned of the secret, and tried again.
	s.mu.Lock()
	s.answer = func(n int) (int, string) {
		if n == 3 {
			return 500, fmt.Sprintf(`{"code":40034,"message":"busy for %s"}`, ntE2ESecret)
		}
		return 200, `{"id":"m"}`
	}
	s.mu.Unlock()
	ntE2EAsk(t, f, "And the head?", "MLP", "DPT")
	var failed notifyT
	if !waitUntil(4*time.Second, func() bool { failed = ntE2ENotify(t, e); return len(failed.Failed) == 1 }) {
		t.Fatalf("the refused message is not listed: %+v (sent %q)", failed, s.sent())
	}
	fm := failed.Failed[0]
	if fm.Project != "vggt_any" || strings.Join(fm.Kinds, ",") != "question" || fm.Tries != 1 || !strings.Contains(fm.Reason, "HTTP 500") || strings.Contains(fm.Reason, ntE2ESecret) || fm.Again == "" {
		t.Fatalf("the failed message: %+v", fm)
	}
	if !waitUntil(6*time.Second, func() bool {
		n := ntE2ENotify(t, e)
		return len(n.Failed) == 0 && n.Last != nil && n.Last.Result == "sent"
	}) {
		t.Fatalf("the failed message was not tried again: %+v", ntE2ENotify(t, e))
	}
	if got := s.sent(); len(got) != 4 || got[3] != "vggt_any · cc asks: And the head? A MLP · B DPT" {
		t.Fatalf("the stand-in got %q", got)
	}
	// No key in any log line.
	if log := e.log.String(); strings.Contains(log, ntE2ESecret) || strings.Contains(log, "tok-e2e-0123456789") {
		t.Fatalf("the hub's log holds a key:\n%s", log)
	}
	// Health keeps its line.
	var h struct {
		Notify string `json:"notify"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &h)
	if h.Notify != "ready" {
		t.Fatalf("health says notify %q", h.Notify)
	}
	// Turned off: nothing more leaves, and the stream says it.
	r = e.do(t, "PUT", "/v1/away", map[string]any{"away": false})
	r.decode(t, &a)
	if r.status != 200 || a.Away {
		t.Fatalf("PUT /v1/away false: HTTP %d %s", r.status, r.body)
	}
	sndE2EUntil(t, events, "away.changed with the switch off", func(ev sndE2EEvent) bool {
		var d awayT
		return ev.name == "away.changed" && json.Unmarshal([]byte(ev.data), &d) == nil && !d.Away
	})
	if n := ntE2ENotify(t, e); n.Away {
		t.Fatalf("Notify's state after the switch was turned off: %+v", n)
	}
	ntE2EAsk(t, f, "A third?", "y", "n")
	time.Sleep(600 * time.Millisecond)
	if got := s.sent(); len(got) != 4 {
		t.Fatalf("sent after the switch was turned off: %q", got)
	}
}

// Things done is listed and never sent, with the switch on; "I know" answers the notice and the
// stream says it.
func TestNotifyE2EDoneAndIKnow(t *testing.T) {
	s := ntE2EStandIn(t)
	e := startEngine(t, engineOpts{settings: ntE2ESettings(t, t.TempDir()), platform: s.URL,
		extra: []string{"--notify-soon", "100ms", "--notify-after", "200ms"}})
	f := newFixture(t, e, "vggt_any")
	f.hold(t)
	if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the switch on: HTTP %d %s", r.status, r.body)
	}
	events := sndE2EStream(t, e)
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "The loss is in."})
	sndE2EUntil(t, events, "notices.changed for things done", func(ev sndE2EEvent) bool {
		return ev.name == "notices.changed" && strings.Contains(ev.data, `"vggt_any"`)
	})
	ns := e.notices(t)
	if len(ns) != 1 || ns[0].Kind != "done" || ns[0].Text != "The loss is in." || ns[0].Agent != "cc" || ns[0].Known != "" {
		t.Fatalf("things done in the inbox: %+v", ns)
	}
	// Said again before master knew the first, it stands in its place: one notice per worktree.
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "The loss is in, and its test."})
	if again := e.notices(t); len(again) != 1 || again[0].Text != "The loss is in, and its test." {
		t.Fatalf("things done, said again: %+v, want the one notice with the new words", again)
	}
	ns = e.notices(t)
	time.Sleep(700 * time.Millisecond)
	if got := s.sent(); len(got) != 0 {
		t.Fatalf("things done was sent: %q", got)
	}
	if n := ntE2ENotify(t, e); !n.Away || n.Last != nil || len(n.Failed)+len(n.Unsure) != 0 {
		t.Fatalf("Notify's state with things done alone: %+v", n)
	}
	r := e.do(t, "POST", fmt.Sprintf("/v1/notices/%d/known", ns[0].ID), map[string]any{})
	var known noticeT
	r.decode(t, &known)
	if r.status != 200 || known.Known == "" || known.ID != ns[0].ID || known.Kind != "done" || known.Text != ns[0].Text {
		t.Fatalf("I know: HTTP %d %s", r.status, r.body)
	}
	sndE2EUntil(t, events, "notices.changed for I know", func(ev sndE2EEvent) bool {
		return ev.name == "notices.changed" && strings.Contains(ev.data, `"vggt_any"`)
	})
	sndE2EUntil(t, events, "inbox.changed for I know", func(ev sndE2EEvent) bool {
		return ev.name == "inbox.changed" && strings.Contains(ev.data, `"vggt_any"`)
	})
	// A known notice answers as it is.
	again := e.do(t, "POST", fmt.Sprintf("/v1/notices/%d/known", ns[0].ID), map[string]any{})
	var same noticeT
	again.decode(t, &same)
	if again.status != 200 || same.Known != known.Known || same.ID != known.ID {
		t.Fatalf("I know on a known notice: HTTP %d %s, want it as it is (%s)", again.status, again.body, known.Known)
	}
	for _, id := range []string{"999999", "nope", "0"} {
		if r := e.do(t, "POST", "/v1/notices/"+id+"/known", map[string]any{}); r.status != 404 {
			t.Fatalf("I know on no notice (%s): HTTP %d %s", id, r.status, r.body)
		}
	}
	if ns := e.notices(t); len(ns) != 0 {
		t.Fatalf("a known notice is still listed: %+v", ns)
	}
	// Once master knows, the next things done is a notice of its own.
	f.mcp.ok(t, "done", map[string]any{"agent": f.agent, "text": "The head too."})
	if ns := e.notices(t); len(ns) != 1 || ns[0].ID == known.ID || ns[0].Text != "The head too." {
		t.Fatalf("things done after I know: %+v", ns)
	}
}

// ntE2ENotice is a notice as the page of a worktree lists it.
type ntE2ENotice struct {
	ID       int64  `json:"id"`
	Project  string `json:"project"`
	Worktree string `json:"worktree"`
	Kind     string `json:"kind"`
	Agent    string `json:"agent"`
	Text     string `json:"text"`
	At       string `json:"at"`
}

// ntE2ENotices answers the notices that stand on the fixture's worktree.
func ntE2ENotices(t *testing.T, f *fixture) []ntE2ENotice {
	t.Helper()
	var page struct {
		Notices []ntE2ENotice `json:"notices"`
	}
	r := f.e.do(t, "GET", "/v1/projects/"+f.project+"/worktrees/"+f.wt, nil)
	if r.status != 200 {
		t.Fatalf("GET the worktree: HTTP %d %s", r.status, r.body)
	}
	r.decode(t, &page)
	return page.Notices
}

// What master sent and the worktree's holder has not read within --pickup-after stands as a
// notice not_picked_up with why, which Notify tells after its window and the inbox never lists;
// the holder's read settles it. A new holder taking the worktree does not.
func TestNotifyE2ENotPickedUp(t *testing.T) {
	s := ntE2EStandIn(t)
	e := startEngine(t, engineOpts{settings: ntE2ESettings(t, t.TempDir()), platform: s.URL,
		extra: []string{"--notify-soon", "100ms", "--notify-after", "300ms", "--pickup-after", "1s"}})
	f := newFixture(t, e, "vggt_any")
	writeFile(t, f.doc("a.md"), []byte("# A\n"))
	item := f.docItem("a.md")
	f.waits(t, item)
	if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the switch on: HTTP %d %s", r.status, r.body)
	}
	events := sndE2EStream(t, e)
	message := func(why string) func(string) bool {
		return func(m string) bool {
			at, rest, ok := strings.Cut(strings.TrimPrefix(m, "vggt_any · what you sent for w1 at "), " ")
			return ok && strings.HasPrefix(m, "vggt_any · what you sent for w1 at ") && len(at) == 5 && at[2] == ':' && rest == "is not read: "+why
		}
	}

	// Nobody holds the worktree: what master sends is kept for the one that takes it, and said so.
	if r := RgRobustComment(t, e, "vggt_any", item, "say more"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if ns := ntE2ENotices(t, f); len(ns) != 0 {
		t.Fatalf("a notice stands at once: %+v", ns)
	}
	sndE2EUntil(t, events, "notices.changed for what was not picked up", func(ev sndE2EEvent) bool {
		return ev.name == "notices.changed" && strings.Contains(ev.data, `"vggt_any"`)
	})
	ns := ntE2ENotices(t, f)
	if len(ns) != 1 || ns[0].Kind != "not_picked_up" || ns[0].Project != "vggt_any" || ns[0].Worktree != "w1" || ns[0].Agent != "" ||
		ns[0].Text != "no agent holds the worktree" || ns[0].At == "" {
		t.Fatalf("the notice of what nobody picked up: %+v", ns)
	}
	if !waitUntil(4*time.Second, func() bool { return len(s.sent()) == 1 }) {
		t.Fatalf("what was not picked up was not told: %q", s.sent())
	}
	if got := s.sent()[0]; !message("no agent holds the worktree")(got) {
		t.Fatalf("the message %q", got)
	}
	// The inbox lists none: it is Notify's and the page's.
	for _, en := range e.inbox(t) {
		if en.Type == "notice" {
			t.Errorf("the inbox lists what was not picked up: %+v", en.Notice)
		}
	}
	var n notifyT
	if !waitUntil(2*time.Second, func() bool { n = ntE2ENotify(t, e); return n.Last != nil && n.Last.Result == "sent" }) {
		t.Fatalf("Notify's state after the message: %+v", n)
	}

	// An agent takes the worktree: that settles nothing, and the notice says why it stands now.
	tk := f.hold(t)
	if tk.Unread != 1 {
		t.Fatalf("the take: %+v, want one thing unread", tk)
	}
	if !waitUntil(3*time.Second, func() bool {
		ns = ntE2ENotices(t, f)
		return len(ns) == 1 && ns[0].Text == "its holder has not read it" && ns[0].Agent == "cc"
	}) {
		t.Fatalf("the notice after an agent took the worktree: %+v", ns)
	}
	// Told once: the same notice is not told again.
	time.Sleep(1200 * time.Millisecond)
	if got := s.sent(); len(got) != 1 {
		t.Fatalf("what was not picked up was told again: %q", got)
	}
	// The holder's read settles it.
	if rd := f.read(t); len(rd.Comments) != 1 {
		t.Fatalf("the holder's read: %+v", rd)
	}
	if ns := ntE2ENotices(t, f); len(ns) != 0 {
		t.Fatalf("the notice after the holder's read: %+v", ns)
	}

	// What the holder has to read and does not: it stands again, with its holder named.
	f.mark(t, "openspec/a.md")
	if r := RgRobustComment(t, e, "vggt_any", item, "and more"); r.status != 201 {
		t.Fatalf("comment: HTTP %d %s", r.status, r.body)
	}
	if !waitUntil(4*time.Second, func() bool {
		for _, m := range s.sent() {
			if message("its holder has not read it")(m) {
				return true
			}
		}
		return false
	}) {
		t.Fatalf("what the holder did not read was not told: %q", s.sent())
	}
	for _, m := range s.sent() {
		if strings.Contains(m, "and more") || strings.Contains(m, "say more") {
			t.Errorf("a message carries master's words: %q", m)
		}
	}
	if ns := ntE2ENotices(t, f); len(ns) != 1 || ns[0].Text != "its holder has not read it" || ns[0].Agent != "cc" {
		t.Fatalf("the notice of what the holder did not read: %+v", ns)
	}
	// Everything it had to read having left settles it too: the item is put in review again.
	f.mark(t, "openspec/a.md")
	if !waitUntil(3*time.Second, func() bool { return len(ntE2ENotices(t, f)) == 0 }) {
		t.Fatalf("the notice after the item was put in review again: %+v", ntE2ENotices(t, f))
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 {
		t.Errorf("the worktree after the item was put in review again: %+v", w)
	}
}

// A hub whose store is not the workspace's own reads no settings folder unless one is named:
// it cannot message master, though the workspace's own settings are complete.
func TestOtherStoreReadsNoSettings(t *testing.T) {
	s := ntE2EStandIn(t)
	e := startEngine(t, engineOpts{platform: s.URL, noSettings: true, extra: []string{"--notify-soon", "100ms"}})
	// The workspace's own settings folder, complete: a test file.
	ntE2ESettings(t, filepath.Join(e.workspace, ".settings"))
	f := newFixture(t, e, "vggt_any")
	f.hold(t)
	var h struct {
		Notify string `json:"notify"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &h)
	if h.Notify != "not ready: no settings folder for a store of its own" {
		t.Fatalf("health says notify %q", h.Notify)
	}
	if r := e.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the switch on: HTTP %d %s", r.status, r.body)
	}
	ntE2EAsk(t, f, "Go?", "y", "n")
	var n notifyT
	if !waitUntil(3*time.Second, func() bool { n = ntE2ENotify(t, e); return len(n.Failed) == 1 }) {
		t.Fatalf("the message that could not leave is not listed: %+v", n)
	}
	if n.Ready || n.Missing != "" || n.Why != "no settings folder for a store of its own" || !strings.Contains(n.Failed[0].Reason, "reads no settings folder") ||
		n.Failed[0].Project != "vggt_any" || strings.Join(n.Failed[0].Kinds, ",") != "question" {
		t.Fatalf("Notify's state: %+v", n)
	}
	s.mu.Lock()
	tokens, messages := s.tokens, len(s.messages)
	s.mu.Unlock()
	if tokens != 0 || messages != 0 {
		t.Fatalf("the stand-in was called: %d token calls, %d messages", tokens, messages)
	}

	// The workspace's own hub (its store is <workspace>/.dev/var) reads <workspace>/.settings
	// with no --settings named.
	s2 := ntE2EStandIn(t)
	own := startEngine(t, engineOpts{platform: s2.URL, noSettings: true, ownStore: true, extra: []string{"--notify-soon", "100ms"}})
	// The settings are read at each look: written after the start, they count.
	ntE2ESettings(t, filepath.Join(own.workspace, ".settings"))
	own.do(t, "GET", "/v1/health", nil).decode(t, &h)
	if h.Notify != "ready" {
		t.Fatalf("the workspace's own hub says notify %q", h.Notify)
	}
	if n := ntE2ENotify(t, own); !n.Ready || n.Missing != "" || n.Channel != "qq" {
		t.Fatalf("the workspace's own hub's Notify: %+v", n)
	}
	f2 := newFixture(t, own, "vggt_any")
	f2.hold(t)
	if r := own.do(t, "PUT", "/v1/away", map[string]any{"away": true}); r.status != 200 {
		t.Fatalf("turn the switch on: HTTP %d %s", r.status, r.body)
	}
	ntE2EAsk(t, f2, "Go?", "y", "n")
	if !waitUntil(3*time.Second, func() bool { return len(s2.sent()) == 1 }) {
		t.Fatalf("the workspace's own hub sent nothing: %+v", ntE2ENotify(t, own))
	}
	if got, want := s2.sent()[0], "vggt_any · cc asks: Go? A y · B n"; got != want {
		t.Fatalf("the message %q, want %q", got, want)
	}
}

func TestOwnStore(t *testing.T) {
	ws := t.TempDir()
	if !ownStore(filepath.Join(ws, ".dev", "var"), ws) {
		t.Error("<workspace>/.dev/var is not taken as the workspace's own store")
	}
	if ownStore(filepath.Join(ws, "var"), ws) || ownStore(t.TempDir(), ws) {
		t.Error("a store elsewhere is taken as the workspace's own")
	}
	// Through a link it is the same store.
	mustMkdir(t, filepath.Join(ws, ".dev", "var"))
	link := filepath.Join(t.TempDir(), "link")
	mustSymlink(t, filepath.Join(ws, ".dev", "var"), link)
	if !ownStore(link, ws) {
		t.Error("the workspace's own store, named through a link, is not taken as its own")
	}
}

func mustMkdir(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func mustSymlink(t *testing.T, target, link string) {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
}
