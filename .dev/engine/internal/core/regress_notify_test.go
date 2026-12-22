package core

// Regression tests of the notify theme: a failed notification is tried again by itself, fires never
// overlap, a removal during a send is not overwritten as told, and a forgotten project's told keys
// do not silence one whose folder came back. Every top-level name starts with RgNotify (or
// TestRgNotify) so that it cannot clash with other test files of the package.

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"
)

// RgNotifyChannel is a fake channel whose sends can be held until released, and which counts
// how many sends run at once.
type RgNotifyChannel struct {
	mu      sync.Mutex
	fail    int           // how many of the next sends fail
	hold    chan struct{} // when set, a send waits on it (one receive per send)
	started chan string   // when set, each send says its text here as it starts
	calls   []string
	sent    []string
	running int
	most    int
}

func (c *RgNotifyChannel) Name() string { return "rg-fake" }

func (c *RgNotifyChannel) Send(ctx context.Context, text string) error {
	c.mu.Lock()
	c.running++
	if c.running > c.most {
		c.most = c.running
	}
	c.calls = append(c.calls, text)
	hold, started := c.hold, c.started
	c.mu.Unlock()
	if started != nil {
		started <- text
	}
	if hold != nil {
		select {
		case <-hold:
		case <-ctx.Done():
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.running--
	if c.fail > 0 {
		c.fail--
		return context.DeadlineExceeded
	}
	c.sent = append(c.sent, text)
	return nil
}

func (c *RgNotifyChannel) snapshot() (calls, sent []string, most int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.calls...), append([]string(nil), c.sent...), c.most
}

func RgNotifyWaitStart(t *testing.T, c *RgNotifyChannel, what string) string {
	t.Helper()
	select {
	case s := <-c.started:
		return s
	case <-time.After(3 * time.Second):
		t.Fatalf("no send started: %s", what)
		return ""
	}
}

// RgNotifyForget is master's delete of a project: its folder goes (it is moved aside, to away),
// and the hub forgets it.
func RgNotifyForget(t *testing.T, e *Engine, p *Project) (away string) {
	t.Helper()
	away = p.Repo + ".away"
	if err := os.Rename(p.Repo, away); err != nil {
		t.Fatal(err)
	}
	if err := e.DeleteProject(p.ID); err != nil {
		t.Fatalf("delete %s: %v", p.ID, err)
	}
	return away
}

// RgNotifyBack brings a forgotten project's folder back: the scan finds it again, as new, and its
// agents join again.
func RgNotifyBack(t *testing.T, f *fx, away string) {
	t.Helper()
	if err := os.Rename(away, f.p.Repo); err != nil {
		t.Fatal(err)
	}
	f.p = fxFind(t, f.e, f.p.ID)
	f.agents()
}

// Finding 5 and 10 (first half): a send that fails is tried again by itself, with nothing new
// arriving, until it goes through; then nothing more is sent.
func TestRgNotifyFailedSendRetriedWithoutNewArrival(t *testing.T) {
	ch := &RgNotifyChannel{fail: 2}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a", "page-b", "page-c")
	// Two failures: After, then 2*After, then 4*After: about 1.4 s in all.
	dlvEventually(t, "the retried send went through with no new arrival", 5*time.Second, func() bool {
		_, sent, _ := ch.snapshot()
		return len(sent) >= 1
	})
	time.Sleep(4 * dlvAfter)
	calls, sent, _ := ch.snapshot()
	if len(calls) != 3 || len(sent) != 1 || sent[0] != "demo · to review: w1:page-a, w1:page-b, w1:page-c" {
		t.Fatalf("calls %q, sent %q; want two failures then exactly one send of 3 items", calls, sent)
	}
}

// Finding 10: a waiting question whose first send fails is told later by itself.
func TestRgNotifyFailedQuestionRetried(t *testing.T) {
	ch := &RgNotifyChannel{fail: 1}
	f := dlvSetup(t, dlvNotifier(ch))
	if _, err := f.e.Ask(f.agent, AskInput{Question: "Port?", Options: dlvOptions("8080", "9090")}); err != nil {
		t.Fatal(err)
	}
	dlvEventually(t, "the question was told after a failed send", 4*time.Second, func() bool {
		_, sent, _ := ch.snapshot()
		return len(sent) >= 1
	})
	time.Sleep(3 * dlvAfter)
	calls, sent, _ := ch.snapshot()
	if len(calls) != 2 || len(sent) != 1 || sent[0] != "demo · cc asks: Port? A 8080 · B 9090" {
		t.Fatalf("calls %q, sent %q; want one failure then one send of the question", calls, sent)
	}
}

// A retry names only what is still in the inbox: an item that left during the back-off is not
// counted, and when nothing is left nothing is sent.
func TestRgNotifyRetryDropsWhatLeft(t *testing.T) {
	ch := &RgNotifyChannel{fail: 1}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a", "page-b")
	dlvEventually(t, "the first, failing send", 3*time.Second, func() bool {
		calls, _, _ := ch.snapshot()
		return len(calls) >= 1
	})
	if _, err := f.e.Approve("demo", f.item("page-a"), ""); err != nil {
		t.Fatal(err)
	}
	dlvEventually(t, "the retry", 4*time.Second, func() bool {
		_, sent, _ := ch.snapshot()
		return len(sent) >= 1
	})
	time.Sleep(3 * dlvAfter)
	calls, sent, _ := ch.snapshot()
	if len(calls) != 2 || sent[0] != "demo · to review: w1:page-b" {
		t.Fatalf("calls %q, sent %q; want the retry to name only page-b", calls, sent)
	}
}

// Finding 10 (second half): an arrival during a slow send starts no second, overlapping fire, and
// the keys of the first send are never sent twice; the new arrival leaves after the first send.
func TestRgNotifyNoOverlappingFires(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a", "page-b", "page-c")
	if s := RgNotifyWaitStart(t, ch, "first gathering"); s != "demo · to review: w1:page-a, w1:page-b, w1:page-c" {
		t.Fatalf("first send %q", s)
	}
	// While the first send hangs, a new item arrives and its gathering period passes twice over.
	dlvMarkOuter(t, f, "page-d")
	time.Sleep(3 * dlvAfter)
	if calls, _, most := ch.snapshot(); len(calls) != 1 || most != 1 {
		t.Fatalf("a second fire started while the first was sending: calls %q, at most %d at once", calls, most)
	}
	ch.hold <- struct{}{} // the first send goes through
	if s := RgNotifyWaitStart(t, ch, "the arrival during the send"); s != "demo · to review: w1:page-d" {
		t.Fatalf("second send %q; want only the item that arrived during the first send", s)
	}
	ch.hold <- struct{}{}
	time.Sleep(3 * dlvAfter)
	calls, sent, most := ch.snapshot()
	if len(calls) != 2 || len(sent) != 2 || most != 1 {
		t.Fatalf("calls %q, sent %q, at most %d at once; want two sends, never overlapping", calls, sent, most)
	}
}

// Overlap across projects: while one project's send hangs, the others wait their turn in the same
// fire, and an arrival in a third project starts no fire of its own.
func TestRgNotifyNoOverlapAcrossProjects(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	f := dlvSetup(t, dlvNotifier(ch))
	other := fxOn(t, f.e, "other", "w1")
	third := fxOn(t, f.e, "third", "w1")
	dlvMarkOuter(t, f, "page-a")
	dlvMarkOuter(t, other, "page-x")
	if s := RgNotifyWaitStart(t, ch, "first project"); s != "demo · to review: w1:page-a" {
		t.Fatalf("first send %q", s)
	}
	dlvMarkOuter(t, third, "page-t")
	time.Sleep(3 * dlvAfter)
	if calls, _, _ := ch.snapshot(); len(calls) != 1 {
		t.Fatalf("a send started while another was under way: %q", calls)
	}
	for i := 0; i < 3; i++ {
		ch.hold <- struct{}{}
		if i < 2 {
			RgNotifyWaitStart(t, ch, "next send")
		}
	}
	time.Sleep(3 * dlvAfter)
	calls, sent, most := ch.snapshot()
	want := map[string]bool{"demo · to review: w1:page-a": true, "other · to review: w1:page-x": true, "third · to review: w1:page-t": true}
	if len(calls) != 3 || len(sent) != 3 || most != 1 {
		t.Fatalf("calls %q, sent %q, at most %d at once; want three single sends", calls, sent, most)
	}
	for _, s := range sent {
		if !want[s] {
			t.Fatalf("unexpected send %q in %q", s, sent)
		}
		delete(want, s)
	}
}

// Finding 9: master approves a.md while its notification is being sent; the send then succeeds.
// When a.md is put in review again, it is new and master is told again (2 sends, not 1).
func TestRgNotifyRemovalDuringSendIsNotMarkedTold(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	f := dlvSetup(t, dlvNotifier(ch))
	f.write("openspec/a.md", "one\n")
	f.mark("openspec/a.md")
	RgNotifyWaitStart(t, ch, "the notification of a.md")
	if _, err := f.e.Approve("demo", f.doc("a.md"), f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	ch.hold <- struct{}{} // the send succeeds after a.md left the inbox
	time.Sleep(2 * dlvAfter)
	f.write("openspec/a.md", "two\n")
	f.mark("openspec/a.md")
	if s := RgNotifyWaitStart(t, ch, "a.md came back to the inbox"); s != "demo · to review: w1:openspec/a.md" {
		t.Fatalf("second send %q", s)
	}
	ch.hold <- struct{}{}
	time.Sleep(2 * dlvAfter)
	if _, sent, _ := ch.snapshot(); len(sent) != 2 {
		t.Fatalf("sent %q; want 2 sends: a.md's return is new", sent)
	}
}

// Finding 9, the other order: a.md leaves and comes back while the first send hangs. The send
// covered the old arrival only, so the new one is told by a message of its own.
func TestRgNotifyLeaveAndReturnDuringSendIsToldAgain(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	f := dlvSetup(t, dlvNotifier(ch))
	f.write("openspec/a.md", "one\n")
	f.mark("openspec/a.md")
	RgNotifyWaitStart(t, ch, "the notification of a.md")
	if _, err := f.e.Comment("demo", f.doc("a.md"), nil, "redo", f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	f.write("openspec/a.md", "two\n")
	f.mark("openspec/a.md")
	ch.hold <- struct{}{}
	if s := RgNotifyWaitStart(t, ch, "the second arrival of a.md"); s != "demo · to review: w1:openspec/a.md" {
		t.Fatalf("second send %q", s)
	}
	ch.hold <- struct{}{}
	time.Sleep(3 * dlvAfter)
	if calls, sent, _ := ch.snapshot(); len(calls) != 2 || len(sent) != 2 {
		t.Fatalf("calls %q, sent %q; want the return during the send told by a second message", calls, sent)
	}
}

// Finding 21: p's a.md was told; master deletes p and its folder comes back; an agent marks a.md.
// The item is new in the inbox, so a message goes out.
func TestRgNotifyRemadeProjectIsToldAgain(t *testing.T) {
	ch := &RgNotifyChannel{}
	f := fxOn(t, dlvOpen(t, dlvNotifier(ch)), "p", "w1")
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	dlvEventually(t, "the first message", 3*time.Second, func() bool {
		_, sent, _ := ch.snapshot()
		return len(sent) >= 1
	})
	away := RgNotifyForget(t, f.e, f.p)
	RgNotifyBack(t, f, away)
	f.mark("openspec/a.md")
	dlvEventually(t, "the re-made project's item was told", 3*time.Second, func() bool {
		_, sent, _ := ch.snapshot()
		return len(sent) >= 2
	})
	time.Sleep(2 * dlvAfter)
	calls, sent, _ := ch.snapshot()
	if len(calls) != 2 || sent[1] != "p · to review: w1:openspec/a.md" {
		t.Fatalf("calls %q, sent %q", calls, sent)
	}
}

// Finding 21, during a send: p is deleted while its message hangs. The send then succeeds, but the
// deleted project's keys are not kept as told, so the a.md of the p that came back is told.
func TestRgNotifyDeleteDuringSendThenRemake(t *testing.T) {
	ch := &RgNotifyChannel{hold: make(chan struct{}), started: make(chan string, 8)}
	f := fxOn(t, dlvOpen(t, dlvNotifier(ch)), "p", "w1")
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	RgNotifyWaitStart(t, ch, "first message")
	away := RgNotifyForget(t, f.e, f.p)
	ch.hold <- struct{}{}
	time.Sleep(2 * dlvAfter)
	RgNotifyBack(t, f, away)
	f.mark("openspec/a.md")
	if s := RgNotifyWaitStart(t, ch, "the re-made project's item"); s != "p · to review: w1:openspec/a.md" {
		t.Fatalf("second send %q", s)
	}
	ch.hold <- struct{}{}
}

// A project deleted before its gathering ends sends nothing.
func TestRgNotifyDeletedBeforeFireSendsNothing(t *testing.T) {
	ch := &RgNotifyChannel{}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a")
	RgNotifyForget(t, f.e, f.p)
	time.Sleep(3 * dlvAfter)
	if calls, _, _ := ch.snapshot(); len(calls) != 0 {
		t.Fatalf("sent %q for a deleted project", calls)
	}
}
