package core

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"hub/internal/sys/systest"
)

// The wake: a holder that named a terminal is told there, once for each Send that gives it
// something, that master sent something and to call read.

// wkWakes gathers the wakes a hub makes.
type wkWakes struct {
	mu   sync.Mutex
	list []Wake
	do   func(ctx context.Context, w Wake) error
}

func (k *wkWakes) wake(ctx context.Context, w Wake) error {
	k.mu.Lock()
	k.list = append(k.list, w)
	do := k.do
	k.mu.Unlock()
	if do != nil {
		return do(ctx, w)
	}
	return nil
}

// all answers the wakes so far, by terminal.
func (k *wkWakes) all() []Wake {
	k.mu.Lock()
	defer k.mu.Unlock()
	out := append([]Wake(nil), k.list...)
	sort.Slice(out, func(i, j int) bool { return out[i].Terminal < out[j].Terminal })
	return out
}

// wait answers the wakes once there are n of them, and fails when more come or fewer.
func (k *wkWakes) wait(t *testing.T, what string, n int) []Wake {
	t.Helper()
	dlvEventually(t, what, 5*time.Second, func() bool { return len(k.all()) >= n })
	time.Sleep(50 * time.Millisecond)
	got := k.all()
	if len(got) != n {
		t.Fatalf("%s: %d wakes, want %d: %+v", what, len(got), n, got)
	}
	return got
}

func (k *wkWakes) reset() {
	k.mu.Lock()
	k.list = nil
	k.mu.Unlock()
}

// wkTake takes the fixture's worktree again as its holder's type, from a terminal.
func wkTake(f *fx, terminal string) {
	f.t.Helper()
	r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Terminal: terminal})
	if err != nil {
		f.t.Fatal(err)
	}
	f.agent = r.Agent
}

func TestWakeOncePerHolderPerSend(t *testing.T) {
	k := &wkWakes{}
	e := fxOpen(t, Config{Wake: k.wake})
	if e.WakeState() != "ready" {
		t.Fatalf("the wake of a hub with a command is %q", e.WakeState())
	}
	a := fxOn(t, e, "demo", "w1")
	b := fxOn(t, e, "demo", "w2")
	quiet := fxOn(t, e, "demo", "w3") // its holder named no terminal
	free := &fx{t: t, e: e, p: a.p, wt: "w4"}
	free.dir = fxWorktree(t, a.p, "w4") // nobody holds it
	wkTake(a, "term_a")
	wkTake(b, "term_b")
	for _, f := range []*fx{a, b, quiet, free} {
		f.write("openspec/one.md", "# one\n")
		f.write("openspec/two.md", "# two\n")
	}
	a.look()
	if got := k.all(); len(got) != 0 {
		t.Fatalf("wakes before any Send: %+v", got)
	}
	// An approval alone wakes no one: it waits for master's Send.
	a.approve("openspec/two.md")
	// One Send that gives w1 two comments and an approval, w2 one comment, w3 and w4 one each.
	a.send(SendIn{Rounds: []RoundIn{a.round("openspec/one.md", "first"), b.round("openspec/one.md", "second"),
		quiet.round("openspec/one.md", "third"), free.round("openspec/one.md", "fourth")}})
	got := k.wait(t, "one Send to four worktrees", 2)
	want := []Wake{
		{Terminal: "term_a", Project: "demo", Worktree: "w1", Agent: "demo/w1~2"},
		{Terminal: "term_b", Project: "demo", Worktree: "w2", Agent: "demo/w2~2"},
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("wake %d is %+v, want %+v", i, got[i], want[i])
		}
	}
	if s := got[0].Subject(); s != "hub: master sent something for demo/w1" {
		t.Errorf("the subject is %q", s)
	}
	if s := got[0].Body(); s != "Call the hub's tool read with agent demo/w1~2." {
		t.Errorf("the body is %q", s)
	}
	// A wake reads nothing for the holder: all of it is still unread.
	if n := a.state().Unread; n != 2 {
		t.Errorf("after the wake w1 has %d unread, want the comment and the approval", n)
	}
	// A Send that is refused wakes no one.
	k.reset()
	stale := b.round("openspec/two.md", "on bytes master was not shown")
	stale.Hash = strings.Repeat("0", 40)
	if _, err := e.Send("demo", SendIn{Rounds: []RoundIn{a.round("openspec/one.md", "with a refused round"), stale}}); err == nil {
		t.Fatalf("a Send with a round on other bytes was taken")
	}
	time.Sleep(50 * time.Millisecond)
	if got := k.all(); len(got) != 0 {
		t.Fatalf("a refused Send woke %+v", got)
	}
	// A Send of one worktree's approvals wakes that worktree's holder alone.
	k.reset()
	b.approve("openspec/two.md")
	a.approve("openspec/one.md")
	a.send(SendIn{Worktree: "w2"})
	if got := k.wait(t, "a Send of w2 alone", 1); got[0].Terminal != "term_b" {
		t.Errorf("the Send of w2 woke %+v", got)
	}
	// An answer on its own is a Send of that answer: its worktree's holder is woken.
	k.reset()
	q := hdAsk(a, "which?")
	if got := k.all(); len(got) != 0 {
		t.Fatalf("a question woke %+v", got)
	}
	if _, err := e.AnswerQuestion(q, nil, "this one"); err != nil {
		t.Fatal(err)
	}
	if got := k.wait(t, "an answer", 1); got[0].Terminal != "term_a" || got[0].Agent != a.agent {
		t.Errorf("the answer woke %+v", got)
	}
	// What an agent does wakes no one.
	k.reset()
	a.read()
	if _, err := e.Review(a.agent, "openspec/one.md", "", true, ""); err != nil {
		t.Fatal(err)
	}
	a.write("openspec/two.md", "# two, changed on disk\n")
	a.look()
	time.Sleep(50 * time.Millisecond)
	if got := k.all(); len(got) != 0 {
		t.Fatalf("an agent's calls and a file changed on disk woke %+v", got)
	}
}

func TestWakeNeverHoldsASendAndItsFailureIsLogged(t *testing.T) {
	release := make(chan struct{})
	k := &wkWakes{do: func(ctx context.Context, w Wake) error {
		select {
		case <-release:
		case <-ctx.Done():
		}
		return errors.New("orca said no")
	}}
	log := &ntLog{}
	e := fxOpen(t, Config{Wake: k.wake, Log: log.logf})
	f := fxOn(t, e, "demo", "w1")
	wkTake(f, "term_1")
	hdDoc(f, "openspec/a.md", "# a\n")
	done := make(chan struct{})
	go func() {
		defer close(done)
		hdSend(f, "openspec/a.md", "while the wake hangs")
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("a Send waited for its wake")
	}
	// The hub goes on while the wake hangs: what was sent is there to read.
	if got := f.read(); len(got.Comments) != 1 {
		t.Fatalf("the holder reads %+v while the wake hangs", got)
	}
	close(release)
	dlvEventually(t, "the failed wake is said in the log", 5*time.Second, func() bool {
		return log.count("wake term_1", "demo/w1", "orca said no") == 1
	})
	if it := f.get("w1:openspec/a.md"); it == nil || it.State != "commented" {
		t.Fatalf("a wake that failed changed what was sent: %+v", it)
	}
}

func TestWakeOnceMoreWhenNotPickedUp(t *testing.T) {
	k := &wkWakes{}
	pickup := slow(200 * time.Millisecond) // a wake is counted before the next one is due
	e := fxOpen(t, Config{Wake: k.wake, PickupAfter: pickup})
	f := fxOn(t, e, "demo", "w1")
	wkTake(f, "term_1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "not read")
	// Once at the Send, once more when it stands as not picked up, and never again after.
	k.wait(t, "the Send", 1)
	dlvEventually(t, "the notice stands", 5*time.Second, func() bool { return puStanding(t, e, "w1") != nil })
	got := k.wait(t, "the wake when it stands unread", 2)
	if got[0] != got[1] {
		t.Errorf("the second wake is another: %+v", got)
	}
	time.Sleep(2 * pickup)
	if got := k.all(); len(got) != 2 {
		t.Fatalf("%d wakes for one Send not read, want 2", len(got))
	}
	// A later Send while the notice stands: once at the Send, once more in its own time, and
	// still one notice stands for the worktree.
	hdSend(f, "openspec/a.md", "nor this")
	k.wait(t, "the later Send", 3)
	k.wait(t, "the later Send's second wake", 4)
	time.Sleep(2 * pickup)
	if got := k.all(); len(got) != 4 {
		t.Fatalf("%d wakes for two Sends not read, want 4", len(got))
	}
	if puStanding(t, e, "w1") == nil {
		t.Fatalf("no notice stands after the later Send")
	}
	if n := rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND settled = ''`); n != 1 {
		t.Fatalf("%d notices wait or stand for the worktree, want the one that stands", n)
	}
}

func TestNoWakeWithoutACommand(t *testing.T) {
	e := fxOpen(t, Config{})
	if e.WakeState() != "off" {
		t.Fatalf("the wake of a hub with no command is %q", e.WakeState())
	}
	f := fxOn(t, e, "demo", "w1")
	wkTake(f, "term_1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "kept")
	if got := f.read(); len(got.Comments) != 1 {
		t.Fatalf("with no wake the holder reads %+v", got)
	}
}

func TestOrcaWakeRunsTheCommandLine(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "args")
	// A stand-in for Orca's command line: it writes its arguments, one a line.
	script := systest.Script(t, filepath.Join(dir, "orca"), "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > "+systest.InScript(out)+"\n")
	w := Wake{Terminal: "term_abc", Project: "depth", Worktree: "add-head", Agent: "depth/add-head~2"}
	if err := OrcaWake(script)(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	// The terminal is named as the sender too: Orca takes no message that has none.
	want := []string{"orchestration", "send", "--to", "term_abc", "--from", "term_abc", "--type", "status",
		"--subject", "hub: master sent something for depth/add-head",
		"--body", "Call the hub's tool read with agent depth/add-head~2."}
	if got := strings.Split(strings.TrimRight(string(b), "\n"), "\n"); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("the command line was given\n%q\nwant\n%q", got, want)
	}
	// A command that fails says so, with what it printed; one that hangs ends with its time.
	fail := systest.Script(t, filepath.Join(dir, "fail"), "#!/bin/sh\necho no such terminal >&2\nexit 3\n")
	if err := OrcaWake(fail)(context.Background(), w); err == nil || !strings.Contains(err.Error(), "no such terminal") {
		t.Fatalf("a command that fails answers %v", err)
	}
	hang := systest.Script(t, filepath.Join(dir, "hang"), "#!/bin/sh\nexec sleep 30\n")
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	if err := OrcaWake(hang)(ctx, w); err == nil || !strings.Contains(err.Error(), "in time") {
		t.Fatalf("a command that hangs answers %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("a command that hangs held the wake for %v", time.Since(start))
	}
	if err := OrcaWake(filepath.Join(dir, "none"))(context.Background(), w); err == nil {
		t.Fatalf("a command that is not there answers no error")
	}
}
