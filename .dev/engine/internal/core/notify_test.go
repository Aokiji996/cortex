package core

// Tests of Notify (notify.go, message.go, away.go): the away switch, what leaves within seconds
// and what after a minute, what a message says, what is told once also across a restart, sends
// that may have arrived and sends that failed, reasons cleaned of keys, a forgotten project, what
// master sent and its holder has not read, and things done, which is never sent. Every top-level
// helper starts with nt. (That a Send not read stands as a notice per worktree, with why, is
// tested in pickup_test.go.)

import (
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"hub/internal/qq"
)

// ntOpen opens a hub with a Notifier on ch that gathers for after, and for soon what leaves
// within seconds. dir holds its store and its workspace (a new folder when empty): opening on the
// same dir again is a restart. The away switch is as the store has it: off in a new one.
func ntOpen(t *testing.T, dir string, ch Channel, soon, after time.Duration, cfg Config) (*Engine, *Notifier) {
	t.Helper()
	if dir == "" {
		dir = t.TempDir()
	}
	n := NewNotifier(after, ch, cfg.Log)
	n.Soon = soon
	cfg.Var, cfg.Workspace, cfg.Notify = filepath.Join(dir, "var"), filepath.Join(dir, "ws"), n
	return fxOpen(t, cfg), n
}

// ntOn answers the fixture's project, worktree and agent on the hub that was opened again on
// its store.
func ntOn(f *fx, e *Engine) *fx {
	g := *f
	g.e = e
	return &g
}

func ntAway(t *testing.T, e *Engine, on bool) Away {
	t.Helper()
	a, err := e.SetAway(on)
	if err != nil {
		t.Fatalf("SetAway(%v): %v", on, err)
	}
	return a
}

func ntAsk(t *testing.T, e *Engine, agent, question string, labels ...string) *Question {
	t.Helper()
	if len(labels) == 0 {
		labels = []string{"yes", "no"}
	}
	q, err := e.Ask(agent, AskInput{Question: question, Options: dlvOptions(labels...)})
	if err != nil {
		t.Fatalf("ask: %v", err)
	}
	return q
}

// ntQuiet fails the test when the channel is called within d.
func ntQuiet(t *testing.T, ch *dlvChannel, d time.Duration, what string) {
	t.Helper()
	before, _ := ch.snapshot()
	time.Sleep(d)
	if after, _ := ch.snapshot(); len(after) != len(before) {
		t.Fatalf("%s: sent %q", what, after[len(before):])
	}
}

// ntSent waits for the channel's n-th send to go through and answers it.
func ntSent(t *testing.T, ch *dlvChannel, n int, what string) string {
	t.Helper()
	dlvEventually(t, what, 3*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) >= n
	})
	_, sent := ch.snapshot()
	return sent[n-1]
}

func TestAwayOffSendsNothing(t *testing.T) {
	ch := &dlvChannel{}
	e, n := ntOpen(t, "", ch, time.Hour, time.Hour, Config{})
	f := fxOn(t, e, "demo", "w1")
	if a := e.Away(); a.Away || a.Since != "" {
		t.Fatalf("a new store's switch: %+v, want off and never turned", a)
	}
	q := ntAsk(t, e, f.agent, "Which loss?", "L1", "L2")
	dlvMarkOuter(t, f, "page-a")
	n.Soon, n.After = 10*time.Millisecond, 10*time.Millisecond
	ntAsk(t, e, f.agent, "And which optimiser?")
	ntQuiet(t, ch, 150*time.Millisecond, "the switch is off")
	if st := e.NotifyStatus(); st.Away || st.Last != nil || len(st.Failed)+len(st.Unsure) != 0 {
		t.Fatalf("Notify's state with the switch off: %+v", st)
	}
	// Turned on, everything that stands and was never told leaves at once, however long it would
	// gather otherwise.
	n.Soon, n.After = time.Hour, time.Hour
	events, stop := e.Subscribe()
	defer stop()
	a := ntAway(t, e, true)
	if !a.Away || a.Since == "" {
		t.Fatalf("the switch turned on: %+v", a)
	}
	got := ntSent(t, ch, 1, "everything that stood leaves when the switch is turned on")
	want := "demo · cc asks: Which loss? A L1 · B L2\ndemo · cc asks: And which optimiser? A yes · B no\ndemo · to review: w1:page-a"
	if got != want {
		t.Fatalf("the message:\n%s\nwant:\n%s", got, want)
	}
	_ = q
	saw := map[string]bool{}
	for deadline := time.After(time.Second); !saw["away.changed"] || !saw["notify.changed"]; {
		select {
		case ev := <-events:
			switch d := ev.Data.(type) {
			case Away:
				saw[ev.Name] = ev.Name == "away.changed" && d.Away
			case NotifyStatus:
				saw[ev.Name] = ev.Name == "notify.changed" && d.Away
			}
		case <-deadline:
			t.Fatalf("the stream told %v; want away.changed and notify.changed with the switch on", saw)
		}
	}
	// Turned off and on again: what was told is not told again.
	ntAway(t, e, false)
	ntAway(t, e, true)
	ntQuiet(t, ch, 150*time.Millisecond, "what was told, after the switch was turned off and on")
	// Turned off, a new thing is not sent, and turning it the way it stands changes nothing.
	since := ntAway(t, e, false).Since
	if again := ntAway(t, e, false); again.Since != since {
		t.Fatalf("turning the switch the way it stands moved its time: %s, then %s", since, again.Since)
	}
	n.Soon = 10 * time.Millisecond
	ntAsk(t, e, f.agent, "A third?")
	ntQuiet(t, ch, 150*time.Millisecond, "a new question with the switch off")
}

func TestAwayKeptAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	e, _ := ntOpen(t, dir, &dlvChannel{}, time.Hour, time.Hour, Config{})
	on := ntAway(t, e, true)
	e.Close()
	e2, _ := ntOpen(t, dir, &dlvChannel{}, time.Hour, time.Hour, Config{})
	if a := e2.Away(); a != on {
		t.Fatalf("the switch after a restart: %+v, want %+v", a, on)
	}
	if st := e2.NotifyStatus(); !st.Away || st.Since != on.Since {
		t.Fatalf("Notify's state after a restart: %+v", st)
	}
}

func TestQuestionLeavesSoon(t *testing.T) {
	ch := &dlvChannel{}
	e, _ := ntOpen(t, "", ch, 50*time.Millisecond, time.Hour, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	ntQuiet(t, ch, 150*time.Millisecond, "an item to review gathers for the long time")
	asked := time.Now()
	ntAsk(t, e, f.agent, "Which loss?", "L1", "L2", "Huber")
	got := ntSent(t, ch, 1, "a question leaves within seconds")
	if d := time.Since(asked); d > 400*time.Millisecond {
		t.Fatalf("the question left after %s, want within the short gathering", d)
	}
	// It takes along what else of its project waits to be told.
	if want := "demo · cc asks: Which loss? A L1 · B L2 · C Huber\ndemo · to review: w1:openspec/a.md"; got != want {
		t.Fatalf("the message:\n%s\nwant:\n%s", got, want)
	}
	ntQuiet(t, ch, 150*time.Millisecond, "the item it took along is told")
}

func TestMessageSaysWhatWaits(t *testing.T) {
	ch := &dlvChannel{}
	e, _ := ntOpen(t, "", ch, 30*time.Millisecond, 30*time.Millisecond, Config{})
	f := fxOn(t, e, "vggt_any", "w1")
	// A question whose words hold a line break, a control character, an invisible one and a key.
	ntAsk(t, e, f.agent, "Which loss\nfor the head?\x07​ token=sk-abcdefghijklmnopqrstuvwx", "L1 ‮loss", "L2")
	var names []string
	for i := 0; i < 40; i++ {
		rel := fmt.Sprintf("openspec/changes/depth/a-long-name-for-the-proposal-%02d.md", i)
		f.write(rel, "x\n")
		f.mark(rel)
		names = append(names, f.item(rel))
	}
	ntAway(t, e, true)
	first := ntSent(t, ch, 1, "the first message")
	if utf8.RuneCountInString(first) > MaxMessage {
		t.Fatalf("the first message holds %d characters, more than %d", utf8.RuneCountInString(first), MaxMessage)
	}
	lines := strings.Split(first, "\n")
	if len(lines) != 2 || lines[0] != "vggt_any · cc asks: Which loss for the head? token=[removed] A L1 loss · B L2" {
		t.Fatalf("the question's line:\n%s", first)
	}
	if !strings.HasPrefix(lines[1], "vggt_any · to review: "+names[0]+", "+names[1]) || !strings.HasSuffix(lines[1], " more follow") {
		t.Fatalf("the items' line:\n%s", lines[1])
	}
	// Only what a message names is told: the rest follows, each item named exactly once.
	dlvEventually(t, "every item named", 5*time.Second, func() bool {
		_, sent := ch.snapshot()
		return strings.Contains(strings.Join(sent, "\n"), names[len(names)-1])
	})
	time.Sleep(150 * time.Millisecond)
	_, sent := ch.snapshot()
	all := strings.Join(sent, "\n")
	for _, name := range names {
		if c := strings.Count(all, name); c != 1 {
			t.Errorf("%s is named %d times over %d messages, want once", name, c, len(sent))
		}
	}
	if strings.Count(all, "asks:") != 1 {
		t.Errorf("the question is named %d times", strings.Count(all, "asks:"))
	}
	for i, m := range sent {
		if utf8.RuneCountInString(m) > MaxMessage {
			t.Errorf("message %d holds %d characters", i+1, utf8.RuneCountInString(m))
		}
		if strings.Contains(m, "127.0.0.1") || strings.Contains(m, "http") {
			t.Errorf("message %d holds an address: %s", i+1, m)
		}
	}
	if last := sent[len(sent)-1]; strings.Contains(last, "more follow") {
		t.Errorf("the last message says more follow: %s", last)
	}
}

func TestMessageOneMoreFollows(t *testing.T) {
	things := []waits{{key: "q:1", text: strings.Repeat("a", 600)}, {key: "q:2", text: strings.Repeat("b", 200)}}
	text, named := compose("p", things)
	if len(named) != 1 || named[0] != "q:1" || !strings.HasSuffix(text, "a · 1 more follows") || utf8.RuneCountInString(text) > MaxMessage {
		t.Fatalf("one thing that does not fit: named %v, %d characters, ends %q", named, utf8.RuneCountInString(text), text[len(text)-20:])
	}
	// One thing too long for a message alone is cut, and named.
	text, named = compose("p", []waits{{key: "q:1", text: strings.Repeat("b", 2000)}})
	if len(named) != 1 || utf8.RuneCountInString(text) != MaxMessage || !strings.HasSuffix(text, "…") {
		t.Fatalf("one thing longer than a message: named %v, %d characters", named, utf8.RuneCountInString(text))
	}
}

func TestUnmarkedNotTold(t *testing.T) {
	ch := &dlvChannel{}
	e, _ := ntOpen(t, "", ch, 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "wp", "w1")
	ntAway(t, e, true)
	f.write("openspec/a.md", "a\n")
	f.look()
	if it := f.get(f.doc("a.md")); it == nil || it.State != "needs_review" || it.Marked {
		t.Fatalf("the changed file does not wait unmarked: %+v", it)
	}
	ntQuiet(t, ch, 150*time.Millisecond, "an item no agent marked")
	f.mark("openspec/a.md")
	if got := ntSent(t, ch, 1, "the mark is told"); got != "wp · to review: w1:openspec/a.md" {
		t.Fatalf("the message %q", got)
	}
}

func TestToldKeptAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	ch := &dlvChannel{}
	e, _ := ntOpen(t, dir, ch, 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	f.write("openspec/a.md", "a\n")
	f.write("openspec/b.md", "b\n")
	f.mark("openspec/a.md")
	q := ntAsk(t, e, f.agent, "Go?")
	ntAway(t, e, true)
	ntSent(t, ch, 1, "a.md and the question are told")
	if n := rvCount(t, e, `SELECT count(*) FROM told`); n != 2 {
		t.Fatalf("the store keeps %d told things, want 2", n)
	}
	// b.md arrives while master is not away, and the hub stops before it is told.
	ntAway(t, e, false)
	f.mark("openspec/b.md")
	e.Close()

	ch2 := &dlvChannel{}
	e2, _ := ntOpen(t, dir, ch2, 20*time.Millisecond, 20*time.Millisecond, Config{})
	f2 := ntOn(f, e2)
	ntAway(t, e2, true)
	if got := ntSent(t, ch2, 1, "what was never told leaves after the restart"); got != "demo · to review: w1:openspec/b.md" {
		t.Fatalf("after the restart: %q, want only b.md", got)
	}
	ntQuiet(t, ch2, 150*time.Millisecond, "what was told before the restart")
	// A thing that left is forgotten: coming back, it is new.
	if _, err := e2.AnswerQuestion(q.ID, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := e2.Approve("demo", f.doc("a.md"), f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	if n := rvCount(t, e2, `SELECT count(*) FROM told`); n != 1 {
		t.Fatalf("after a.md and the question left, the store keeps %d told things, want 1 (b.md)", n)
	}
	f2.write("openspec/a.md", "a, again\n")
	f2.mark("openspec/a.md")
	if got := ntSent(t, ch2, 2, "a.md came back"); got != "demo · to review: w1:openspec/a.md" {
		t.Fatalf("a.md back in review: %q", got)
	}
}

// ntPlatform is a stand-in for QQ: it gives a token and answers each message as answer says.
type ntPlatform struct {
	*httptest.Server
	mu       sync.Mutex
	messages []string
	tokens   int
	// answer says how message number n (from 1) is answered: a status and a body, or broken off.
	answer  func(n int) (status int, body string, breakOff bool)
	onToken func()
}

func ntStandIn(t *testing.T) *ntPlatform {
	t.Helper()
	s := &ntPlatform{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/app/getAppAccessToken" {
			s.mu.Lock()
			s.tokens++
			hook := s.onToken
			s.mu.Unlock()
			if hook != nil {
				hook()
			}
			io.WriteString(w, `{"access_token": "tok-0123456789abcdef", "expires_in": 7200}`)
			return
		}
		s.mu.Lock()
		s.messages = append(s.messages, string(raw))
		n, answer := len(s.messages), s.answer
		s.mu.Unlock()
		status, body, breakOff := 200, `{"id": "m1"}`, false
		if answer != nil {
			status, body, breakOff = answer(n)
		}
		if breakOff {
			// The request was read; the connection closes without an answer.
			if hj, ok := w.(http.Hijacker); ok {
				if conn, _, err := hj.Hijack(); err == nil {
					conn.Close()
				}
			}
			return
		}
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *ntPlatform) count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.messages)
}

const (
	ntApp    = "app-1029384756"
	ntSecret = "secret-Zx81kQ7mPw3"
	ntTarget = "OPENID-55AA66BB77"
)

// ntSettings writes a settings folder of the test's own with the three names set.
func ntSettings(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	text := "QQBOT_APP_ID=" + ntApp + "\nQQBOT_CLIENT_SECRET=" + ntSecret + "\nCLAW_HOOK_TARGET=qqbot:c2c:" + ntTarget + "\n"
	if err := os.WriteFile(filepath.Join(dir, "env"), []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestUnsureNeverResent(t *testing.T) {
	cases := []struct {
		name   string
		answer func(int) (int, string, bool)
		state  string
		held   bool
		words  string
	}{
		{"broken off", func(int) (int, string, bool) { return 0, "", true }, "unsure", false, "it may have the message"},
		{"held for review", func(int) (int, string, bool) {
			return 202, `{"code": 304023, "message": "push message is waiting for audit"}`, false
		}, "held", true, "holds the message for review"},
		{"an answer that does not say", func(int) (int, string, bool) { return 200, "", false }, "unsure", false, "does not say whether it took the message"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := ntStandIn(t)
			s.answer = c.answer
			log := &ntLog{}
			e, _ := ntOpen(t, "", qq.New(ntSettings(t), s.URL), 20*time.Millisecond, 20*time.Millisecond, Config{Log: log.logf})
			f := fxOn(t, e, "demo", "w1")
			q := ntAsk(t, e, f.agent, "Go?")
			dlvMarkOuter(t, f, "page-a")
			ntAway(t, e, true)
			dlvEventually(t, "the message reaches the stand-in", 3*time.Second, func() bool { return s.count() >= 1 })
			dlvEventually(t, "the send is listed", 3*time.Second, func() bool { return len(e.NotifyStatus().Unsure) == 1 })
			time.Sleep(200 * time.Millisecond) // many gatherings: it is never sent again
			if n := s.count(); n != 1 {
				t.Fatalf("a message that may have arrived was sent %d times", n)
			}
			st := e.NotifyStatus()
			if len(st.Failed) != 0 || len(st.Unsure) != 1 || st.Last == nil || st.Last.Result != c.state {
				t.Fatalf("Notify's state: %+v", st)
			}
			u := st.Unsure[0]
			if u.Project != "demo" || u.Held != c.held || strings.Join(u.Kinds, ",") != "question,review" || !strings.Contains(u.Reason, c.words) || u.At == "" {
				t.Fatalf("the listed message: %+v", u)
			}
			if n := rvCount(t, e, `SELECT count(*) FROM messages WHERE state = ?`, c.state); n != 1 {
				t.Fatalf("the store keeps %d %s messages, want 1", n, c.state)
			}
			// Its things count as told, also after a restart; once they left, it is listed no more.
			if n := rvCount(t, e, `SELECT count(*) FROM told`); n != 2 {
				t.Fatalf("%d things are told, want the question and the item", n)
			}
			if _, err := e.AnswerQuestion(q.ID, []string{"A"}, ""); err != nil {
				t.Fatal(err)
			}
			if st := e.NotifyStatus(); len(st.Unsure) != 1 || strings.Join(st.Unsure[0].Kinds, ",") != "review" {
				t.Fatalf("after the question left: %+v", st.Unsure)
			}
			if _, err := e.Approve("demo", f.item("page-a"), ""); err != nil {
				t.Fatal(err)
			}
			if st := e.NotifyStatus(); len(st.Unsure) != 0 {
				t.Fatalf("after everything it named left: %+v", st.Unsure)
			}
			if n := rvCount(t, e, `SELECT count(*) FROM messages`); n != 0 {
				t.Fatalf("the store still keeps %d messages", n)
			}
		})
	}
}

func TestFailedTriedAgain(t *testing.T) {
	s := ntStandIn(t)
	s.answer = func(n int) (int, string, bool) {
		if n <= 2 {
			return 500, `{"code": 40034, "message": "server busy, token tok-0123456789abcdef refused for ` + ntSecret + `"}`, false
		}
		return 200, `{"id": "m"}`, false
	}
	log := &ntLog{}
	e, _ := ntOpen(t, "", qq.New(ntSettings(t), s.URL), 30*time.Millisecond, 30*time.Millisecond, Config{Log: log.logf})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	events, stop := e.Subscribe()
	defer stop()
	ntAsk(t, e, f.agent, "Go?")
	dlvEventually(t, "the failed message is listed", 3*time.Second, func() bool { return len(e.NotifyStatus().Failed) == 1 })
	st := e.NotifyStatus()
	m := st.Failed[0]
	if m.Project != "demo" || strings.Join(m.Kinds, ",") != "question" || m.Tries < 1 || m.Again == "" || !strings.Contains(m.Reason, "HTTP 500") {
		t.Fatalf("the failed message: %+v", m)
	}
	if strings.Contains(m.Reason, ntSecret) || strings.Contains(m.Reason, "tok-0123456789abcdef") || strings.ContainsAny(m.Reason, "\n\r") || utf8.RuneCountInString(m.Reason) > MaxReason+1 {
		t.Fatalf("the reason is not cleaned: %q", m.Reason)
	}
	if st.Last == nil || st.Last.Result != "failed" || !st.Ready || st.Channel != "qq" {
		t.Fatalf("Notify's state after a failure: %+v", st)
	}
	// It is tried again by itself, later and later, until it leaves.
	dlvEventually(t, "the third try goes through", 5*time.Second, func() bool {
		st := e.NotifyStatus()
		return st.Last != nil && st.Last.Result == "sent"
	})
	if st := e.NotifyStatus(); len(st.Failed) != 0 || len(st.Unsure) != 0 {
		t.Fatalf("after it left: %+v", st)
	}
	if n := s.count(); n != 3 {
		t.Fatalf("the stand-in got %d messages, want two refused and one taken", n)
	}
	time.Sleep(150 * time.Millisecond)
	if n := s.count(); n != 3 {
		t.Fatalf("a message that left was sent again: %d", n)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM messages`); n != 0 {
		t.Fatalf("the store keeps %d messages after it left", n)
	}
	if l := log.all(); strings.Contains(l, ntSecret) || strings.Contains(l, "tok-0123456789abcdef") {
		t.Fatalf("the log holds a key:\n%s", l)
	}
	changed := 0
	for done := false; !done; {
		select {
		case ev := <-events:
			if _, ok := ev.Data.(NotifyStatus); ok && ev.Name == "notify.changed" {
				changed++
			}
		case <-time.After(200 * time.Millisecond):
			done = true
		}
	}
	if changed < 3 {
		t.Fatalf("notify.changed was told %d times; want one for each try", changed)
	}
}

func TestReasonCleanedEveryForm(t *testing.T) {
	spaced := strings.Join(strings.Split(ntSecret, ""), "​")
	fullwidth := strings.Map(func(r rune) rune {
		if r >= '!' && r <= '~' {
			return r + 0xFEE0
		}
		return r
	}, ntSecret)
	forms := map[string]string{
		"as it is":    ntSecret,
		"upper case":  strings.ToUpper(ntSecret),
		"URL-escaped": url.QueryEscape(ntSecret + "/+"),
		"base64":      base64.StdEncoding.EncodeToString([]byte(ntSecret)),
		"app:secret":  base64.StdEncoding.EncodeToString([]byte(ntApp + ":" + ntSecret)),
		"fullwidth":   fullwidth,
		"spaced out":  spaced,
		"with dashes": strings.Join(strings.Split(ntSecret, ""), "-"),
		"masked":      ntSecret[:4] + "••••••",
		"a part":      ntSecret[3:14],
		"the target":  ntTarget,
		"the app id":  ntApp,
		"the token":   "tok-0123456789abcdef",
	}
	for name, form := range forms {
		t.Run(name, func(t *testing.T) {
			s := ntStandIn(t)
			body := fmt.Sprintf(`{"code": 40001, "message": %q}`, "refused for "+form+" today")
			s.answer = func(int) (int, string, bool) { return 500, body, false }
			log := &ntLog{}
			e, _ := ntOpen(t, "", qq.New(ntSettings(t), s.URL), 20*time.Millisecond, time.Hour, Config{Log: log.logf})
			f := fxOn(t, e, "demo", "w1")
			ntAway(t, e, true)
			ntAsk(t, e, f.agent, "Go?")
			dlvEventually(t, "the failure is listed", 3*time.Second, func() bool { return len(e.NotifyStatus().Failed) == 1 })
			reason := e.NotifyStatus().Failed[0].Reason
			var kept string
			if err := e.db.QueryRow(`SELECT reason FROM messages`).Scan(&kept); err != nil {
				t.Fatal(err)
			}
			for where, words := range map[string]string{"the reason": reason, "the store": kept, "the log": log.all()} {
				if strings.Contains(words, form) {
					t.Errorf("%s holds the value %s: %q", where, name, words)
				}
				if !strings.Contains(words, "HTTP 500") {
					t.Errorf("%s does not say what went wrong: %q", where, words)
				}
			}
		})
	}
}

// A value of the settings never leaves in a message either: an agent could have typed one.
func TestMessageCleanedOfTheSettings(t *testing.T) {
	s := ntStandIn(t)
	e, _ := ntOpen(t, "", qq.New(ntSettings(t), s.URL), 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	ntAsk(t, e, f.agent, "Is "+ntSecret+" the right one for "+ntTarget+"?")
	dlvEventually(t, "the message reaches the stand-in", 3*time.Second, func() bool { return s.count() >= 1 })
	s.mu.Lock()
	defer s.mu.Unlock()
	if m := s.messages[0]; strings.Contains(m, ntSecret) || strings.Contains(m, ntTarget) || !strings.Contains(m, "cc asks: Is") {
		t.Fatalf("the message as it left: %s", m)
	}
}

func TestSwitchOffBeforeTheMessageLeaves(t *testing.T) {
	s := ntStandIn(t)
	var e *Engine
	var once sync.Once
	// Master turns the switch off while the send is on its way: after the token, before the message.
	s.onToken = func() { once.Do(func() { e.SetAway(false) }) }
	e, _ = ntOpen(t, "", qq.New(ntSettings(t), s.URL), 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	ntAsk(t, e, f.agent, "Go?")
	dlvEventually(t, "the token is taken", 3*time.Second, func() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.tokens >= 1 })
	time.Sleep(150 * time.Millisecond)
	if n := s.count(); n != 0 {
		t.Fatalf("a message left after the switch was turned off: %d", n)
	}
	if st := e.NotifyStatus(); st.Away || st.Last != nil || len(st.Failed)+len(st.Unsure) != 0 {
		t.Fatalf("Notify's state: %+v; want nothing tried", st)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM told`); n != 0 {
		t.Fatalf("%d things count as told though nothing left", n)
	}
	// Turned on again, it leaves.
	ntAway(t, e, true)
	dlvEventually(t, "the message leaves once the switch is on again", 3*time.Second, func() bool { return s.count() == 1 })
}

// ntWaiting counts the not-picked-up notices that are not settled, standing or not yet.
func ntWaiting(t *testing.T, e *Engine) int {
	t.Helper()
	return rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND settled = ''`)
}

// ntStood counts the not-picked-up notices that came to stand and are still kept.
func ntStood(t *testing.T, e *Engine) int {
	t.Helper()
	return rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND text != ''`)
}

// ntNotRead is Notify's whole message for what master sent for w1 of demo and its holder has not
// read.
var ntNotRead = regexp.MustCompile(`^demo · what you sent for w1 at \d\d:\d\d is not read: its holder has not read it$`)

// What master sent and the worktree's holder has not read is told by Notify, in one line that
// says the worktree, when and why, and not before the time the holder has to read it. The
// holder's read settles it, which the stream says, and Notify is quiet after. An answer sent on
// its own counts as a Send does. Once it stands it gathers as an item to review does, for the long
// time and not for a question's short one.
func TestNotPickedUpIsToldNotBeforeItsTime(t *testing.T) {
	const pickup, after = 200 * time.Millisecond, 150 * time.Millisecond
	ch := &dlvChannel{}
	e, _ := ntOpen(t, "", ch, 10*time.Millisecond, after, Config{PickupAfter: pickup})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	ntSent(t, ch, 1, "the item is told")
	sent := time.Now()
	hdSend(f, "openspec/a.md", "say more")
	if n := puStanding(t, e, "w1"); n != nil {
		t.Fatalf("what master sent counts as not picked up at once: %+v", n)
	}
	if n := ntWaiting(t, e); n != 1 {
		t.Fatalf("%d notices wait for the holder's read after the Send, want 1", n)
	}
	got := ntSent(t, ch, 2, "what master sent and its holder has not read is told")
	if d := time.Since(sent); d < pickup+after {
		t.Fatalf("told %s after the Send, before the time a holder has to read it and the time it gathers", d)
	}
	if !ntNotRead.MatchString(got) {
		t.Fatalf("the message %q", got)
	}
	n := puStanding(t, e, "w1")
	if n == nil || n.Agent != "cc" || n.Text != "its holder has not read it" || n.Project != "demo" || n.Kind != "not_picked_up" || n.Known != "" {
		t.Fatalf("the notice: %+v", n)
	}
	// It is Notify's and the page's: the inbox lists nothing of it.
	if in, _ := e.Inbox(); len(in) != 0 {
		t.Fatalf("the inbox lists %+v", in)
	}
	// Told once: it stands on, and no second message leaves.
	ntQuiet(t, ch, 2*after+100*time.Millisecond, "a Send not read that was told")
	// The holder's read settles it, and the stream says so.
	events := addEvents(t, e)
	if r := f.read(); len(r.Comments) != 1 {
		t.Fatalf("the read brings %+v", r)
	}
	if n := puStanding(t, e, "w1"); n != nil {
		t.Fatalf("after the holder's read: %+v", n)
	}
	told := false
	for _, ev := range addDrain(events) {
		if d, _ := ev.Data.(map[string]any); ev.Name == "notices.changed" && d["project"] == "demo" {
			told = true
		}
	}
	if !told {
		t.Fatal("no notices.changed when the holder read what master sent")
	}
	if n := ntWaiting(t, e); n != 0 {
		t.Fatalf("%d notices wait after the holder's read", n)
	}
	ntQuiet(t, ch, 2*after+100*time.Millisecond, "what the holder read")

	// An answer sent on its own counts.
	q := ntAsk(t, e, f.agent, "Go?")
	ntSent(t, ch, 3, "the question is told")
	answered := time.Now()
	if _, err := e.AnswerQuestion(q.ID, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	if n := ntWaiting(t, e); n != 1 {
		t.Fatalf("%d notices wait for the holder's read after an answer, want 1", n)
	}
	got = ntSent(t, ch, 4, "an answer its holder has not read is told")
	if d := time.Since(answered); d < pickup+after {
		t.Fatalf("told %s after the answer, before the time a holder has to read it and the time it gathers", d)
	}
	if !ntNotRead.MatchString(got) {
		t.Fatalf("the message %q", got)
	}
	if st := e.NotifyStatus(); st.Last == nil || st.Last.Result != "sent" || len(st.Failed)+len(st.Unsure) != 0 {
		t.Fatalf("Notify's state: %+v", st)
	}
	if r := f.read(); len(r.Answers) != 1 || r.Answers[0].ID != q.ID {
		t.Fatalf("the read brings %+v", r)
	}
	if n := puStanding(t, e, "w1"); n != nil {
		t.Fatalf("after the holder read the answer: %+v", n)
	}
	ntQuiet(t, ch, 2*after+100*time.Millisecond, "the answer the holder read")
	if _, sent := ch.snapshot(); len(sent) != 4 {
		t.Fatalf("%d messages left, want four: %q", len(sent), sent)
	}
}

// What is read in time, and what left before it was read, never comes to stand: the read settles
// the notice at once, and the tick settles one whose worktree has nothing of master's left to
// read (the item put in review again, the approval replaced by a change of its file). A worktree
// nobody holds gets a notice that is nobody's, and a worktree that goes takes its notice with it.
func TestNotPickedUpNeverStandsForWhatLeft(t *testing.T) {
	ch := &dlvChannel{}
	e, n := ntOpen(t, "", ch, 10*time.Millisecond, 10*time.Millisecond, Config{PickupAfter: 400 * time.Millisecond})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.look() // it waits, no agent having marked it: Notify has nothing to tell
	hdSend(f, a, "say more")
	if n := ntWaiting(t, e); n != 1 {
		t.Fatalf("%d notices wait for the holder's read after a Send, want 1", n)
	}
	f.read()
	if n := ntWaiting(t, e); n != 0 {
		t.Fatalf("%d notices wait after the holder read", n)
	}
	// Sent again, and the holder puts the item in review again before any read: its comments are
	// dropped, and nothing of master's is left to read.
	hdSend(f, a, "and more")
	if n := ntWaiting(t, e); n != 1 {
		t.Fatalf("%d notices wait after the second Send, want 1", n)
	}
	if _, err := e.Review(f.agent, a, "", true, ""); err != nil {
		t.Fatal(err)
	}
	if u := f.state().Unread; u != 0 {
		t.Fatalf("%d things are unread after the item was put in review again, want none", u)
	}
	dlvEventually(t, "the tick settles what is no longer there to read", 2*time.Second, func() bool { return ntWaiting(t, e) == 0 })
	// An approval that was sent and is replaced before its holder read it.
	f.approve(a)
	f.send(SendIn{})
	if w, u := ntWaiting(t, e), f.state().Unread; w != 1 || u != 1 {
		t.Fatalf("after the approval was sent %d notices wait and %d things are unread, want 1 and 1", w, u)
	}
	f.write(a, "a, changed\n")
	f.look()
	if it := f.get(f.item(a)); it == nil || it.State != "needs_review" {
		t.Fatalf("the approved file that changed: %+v", it)
	}
	if u := f.state().Unread; u != 0 {
		t.Fatalf("%d things are unread after the approval was replaced, want none", u)
	}
	dlvEventually(t, "the tick settles the notice of an approval that was replaced", 2*time.Second, func() bool { return ntWaiting(t, e) == 0 })
	// A worktree nobody holds: the notice is nobody's; the worktree goes, and its notice with it.
	free := &fx{t: t, e: e, p: f.p, wt: "free", checker: "cx"}
	free.dir = fxWorktree(t, f.p, "free")
	hdDoc(free, "openspec/x.md", "x\n")
	hdSend(free, "openspec/x.md", "why")
	var agent string
	if err := e.db.QueryRow(`SELECT agent FROM notices WHERE project = 'demo' AND worktree = 'free' AND kind = 'not_picked_up' AND settled = ''`).Scan(&agent); err != nil || agent != "" {
		t.Fatalf("the notice of a worktree nobody holds: agent %q, %v", agent, err)
	}
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", free.dir)
	fxGrace(e, 0)
	f.look()
	f.look()
	if k := rvCount(t, e, `SELECT count(*) FROM notices WHERE worktree = 'free'`); k != 0 {
		t.Fatalf("a worktree that went left %d notices", k)
	}
	// None of w1's came to stand, and master is told of none of them.
	time.Sleep(700 * time.Millisecond)
	if k := ntStood(t, e); k != 0 {
		t.Fatalf("%d notices came to stand", k)
	}
	if puSaid(ch, "what you sent for w1") {
		_, sent := ch.snapshot()
		t.Fatalf("master was told of what left before it was read: %q", sent)
	}
	n.mu.Lock()
	pending := len(n.pending)
	n.mu.Unlock()
	if pending != 0 {
		t.Fatalf("%d things wait to be told", pending)
	}
}

func TestNotPickedUpKeptAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	e, _ := ntOpen(t, dir, &dlvChannel{}, 20*time.Millisecond, 20*time.Millisecond, Config{PickupAfter: time.Hour})
	f := fxOn(t, e, "demo", "w1")
	f.write("openspec/a.md", "a\n")
	f.look()
	hdSend(f, "openspec/a.md", "say more")
	e.Close()
	ch := &dlvChannel{}
	e2, _ := ntOpen(t, dir, ch, 20*time.Millisecond, 20*time.Millisecond, Config{PickupAfter: 50 * time.Millisecond})
	if n := ntWaiting(t, e2); n != 1 {
		t.Fatalf("the store keeps %d notices that wait after the restart, want 1", n)
	}
	ntAway(t, e2, true)
	if got := ntSent(t, ch, 1, "a Send not read before the restart is told after it"); !ntNotRead.MatchString(got) {
		t.Fatalf("the message %q", got)
	}
	// A notice that stands is kept the same, and what was told of it is not told again.
	e2.Close()
	ch = &dlvChannel{}
	e3, _ := ntOpen(t, dir, ch, 20*time.Millisecond, 20*time.Millisecond, Config{PickupAfter: 50 * time.Millisecond})
	if !e3.Away().Away {
		t.Fatal("the switch is off after the restart")
	}
	if n := puStanding(t, e3, "w1"); n == nil || n.Text != "its holder has not read it" || n.Agent != "cc" {
		t.Fatalf("the notice that stood, after a restart: %+v", n)
	}
	ntQuiet(t, ch, 200*time.Millisecond, "a Send not read that was told before the restart")
	// The holder, kept across the restarts too, reads it: that settles it.
	if r := ntOn(f, e3).read(); len(r.Comments) != 1 {
		t.Fatalf("the read after the restarts brings %+v", r)
	}
	if n := puStanding(t, e3, "w1"); n != nil {
		t.Fatalf("after the holder's read: %+v", n)
	}
}

// Things done is never sent: a holder's done gives Notify nothing to tell and nothing to try, and
// neither does the notice when the hub is started again on it, which is when Notify gathers
// everything that stands.
func TestDoneNeverSent(t *testing.T) {
	dir := t.TempDir()
	ch := &dlvChannel{}
	e, n := ntOpen(t, dir, ch, 10*time.Millisecond, 10*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	nothing := func(when string) {
		t.Helper()
		n.mu.Lock()
		pending := len(n.pending)
		n.mu.Unlock()
		if pending != 0 {
			t.Fatalf("%s: %d things wait to be told", when, pending)
		}
		if st := e.NotifyStatus(); st.Last != nil || len(st.Failed)+len(st.Unsure) != 0 {
			t.Fatalf("%s: Notify tried a message: %+v", when, st)
		}
		if k := rvCount(t, e, `SELECT count(*) FROM told`) + rvCount(t, e, `SELECT count(*) FROM messages`); k != 0 {
			t.Fatalf("%s: the store keeps %d rows of what Notify told", when, k)
		}
	}
	if _, err := e.Done(f.agent, "The loss is in."); err != nil {
		t.Fatal(err)
	}
	if ns := fxNotices(t, e); len(ns) != 1 {
		t.Fatalf("the inbox lists %d things done, want 1", len(ns))
	}
	ntQuiet(t, ch, 200*time.Millisecond, "things done, said by a holder")
	nothing("after a holder's done")
	e.Close()
	ch = &dlvChannel{}
	e, n = ntOpen(t, dir, ch, 10*time.Millisecond, 10*time.Millisecond, Config{})
	if !e.Away().Away {
		t.Fatal("the switch is off after the restart")
	}
	if ns := fxNotices(t, e); len(ns) != 1 {
		t.Fatalf("the inbox lists %d things done, want 1", len(ns))
	}
	ntQuiet(t, ch, 200*time.Millisecond, "things done, after a restart")
	nothing("after a restart")
}

// A project deleted while another project's message is on its way gets none: what stands is read
// again just before each message.
func TestDeletedProjectIsNotTold(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	e, n := ntOpen(t, "", ch, 20*time.Millisecond, 20*time.Millisecond, Config{})
	alpha := fxOn(t, e, "alpha", "w1")
	beta := fxOn(t, e, "beta", "w1")
	// beta gathers a question and an item; alpha an item. Turned on, the switch lets both
	// projects' messages leave in one go, alpha's first.
	ntAsk(t, e, beta.agent, "Go?")
	dlvMarkOuter(t, beta, "page-b")
	dlvMarkOuter(t, alpha, "page-a")
	ntAway(t, e, true)
	if s := RgNotifyWaitStart(t, ch, "alpha's message"); !strings.HasPrefix(s, "alpha · ") {
		t.Fatalf("the first send is %q, want alpha's", s)
	}
	// While alpha's message is on its way, master deletes beta.
	RgNotifyForget(t, e, beta.p)
	ch.hold <- struct{}{}
	time.Sleep(200 * time.Millisecond)
	calls, _, _ := ch.snapshot()
	for _, c := range calls {
		if strings.Contains(c, "beta") {
			t.Fatalf("a message about the deleted project left: %q", c)
		}
	}
	n.mu.Lock()
	pending, told := len(n.pending), len(n.told)
	n.mu.Unlock()
	if pending != 0 || told != 1 {
		t.Fatalf("after the delete: %d things wait, %d are told; want none of beta's", pending, told)
	}
	if k := rvCount(t, e, `SELECT count(*) FROM told WHERE project = 'beta'`) + rvCount(t, e, `SELECT count(*) FROM messages WHERE project = 'beta'`); k != 0 {
		t.Fatalf("the store keeps %d rows of what Notify told of beta", k)
	}
}

// A deleted project's failed message is listed no more, and its told things go with it.
func TestDeletedProjectsMessagesGo(t *testing.T) {
	ch := &dlvChannel{fail: 1000}
	e, _ := ntOpen(t, "", ch, 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	ntAsk(t, e, f.agent, "Go?")
	dlvEventually(t, "the failed message is listed", 3*time.Second, func() bool { return len(e.NotifyStatus().Failed) == 1 })
	RgNotifyForget(t, e, f.p)
	if st := e.NotifyStatus(); len(st.Failed) != 0 {
		t.Fatalf("a deleted project's failed message is still listed: %+v", st.Failed)
	}
	if m, k := rvCount(t, e, `SELECT count(*) FROM messages`), rvCount(t, e, `SELECT count(*) FROM told`); m+k != 0 {
		t.Fatalf("the store keeps %d messages and %d told things of the deleted project", m, k)
	}
	before, _ := ch.snapshot()
	time.Sleep(200 * time.Millisecond)
	if after, _ := ch.snapshot(); len(after) != len(before) {
		t.Fatalf("a deleted project's message was tried again: %q", after[len(before):])
	}
}

// A hub that reads no settings folder says so, and sends nothing.
func TestNoSettingsFolderIsNotReady(t *testing.T) {
	s := ntStandIn(t)
	e, _ := ntOpen(t, "", qq.New("", s.URL), 20*time.Millisecond, 20*time.Millisecond, Config{})
	f := fxOn(t, e, "demo", "w1")
	ntAway(t, e, true)
	ntAsk(t, e, f.agent, "Go?")
	if got := e.NotifyState(); got != "not ready: no settings folder for a store of its own" {
		t.Fatalf("NotifyState: %q", got)
	}
	dlvEventually(t, "the try is listed as failed", 3*time.Second, func() bool { return len(e.NotifyStatus().Failed) == 1 })
	st := e.NotifyStatus()
	if st.Ready || st.Missing != "" || st.Why != "no settings folder for a store of its own" {
		t.Fatalf("Notify's state: %+v", st)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tokens != 0 || len(s.messages) != 0 {
		t.Fatalf("the stand-in was called: %d token calls, %d messages", s.tokens, len(s.messages))
	}
}

func TestOneLine(t *testing.T) {
	for in, want := range map[string]string{
		"a\n  b\tc":    "a b c",
		"  lead\x00x​": "lead x",
		"":             "",
	} {
		if got := oneLine(in, 100); got != want {
			t.Errorf("oneLine(%q) = %q, want %q", in, got, want)
		}
	}
	if got := oneLine("abc def", 5); got != "abc d" {
		t.Errorf("cut: %q", got)
	}
}
