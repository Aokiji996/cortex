package core

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Sent, not picked up: what master sent for a worktree and its holder has not read in time is
// told to master, with why.

// puOpen opens a hub that tells master after a short time, with master away.
func puOpen(t *testing.T, ch Channel, pickup time.Duration) *Engine {
	t.Helper()
	dir := t.TempDir()
	n := NewNotifier(20*time.Millisecond, ch, nil)
	n.Soon = 20 * time.Millisecond
	e := fxOpen(t, Config{Var: filepath.Join(dir, "var"), Workspace: filepath.Join(dir, "ws"), Notify: n, PickupAfter: pickup})
	if _, err := e.SetAway(true); err != nil {
		t.Fatal(err)
	}
	return e
}

// puStanding answers the not-picked-up notice of a worktree that stands, or nil.
func puStanding(t *testing.T, e *Engine, worktree string) *Notice {
	t.Helper()
	e.mu.Lock()
	defer e.mu.Unlock()
	ns, err := e.noticesLocked(`WHERE kind = 'not_picked_up' AND worktree = ? AND settled = '' AND text != ''`, worktree)
	if err != nil {
		t.Fatal(err)
	}
	if len(ns) == 0 {
		return nil
	}
	if len(ns) > 1 {
		t.Fatalf("%d not-picked-up notices stand for %s, want one", len(ns), worktree)
	}
	return &ns[0]
}

func puSaid(ch *dlvChannel, words ...string) bool {
	_, sent := ch.snapshot()
	for _, text := range sent {
		all := true
		for _, w := range words {
			all = all && strings.Contains(text, w)
		}
		if all {
			return true
		}
	}
	return false
}

func TestNotPickedUpSaysWhy(t *testing.T) {
	ch := &dlvChannel{}
	e := puOpen(t, ch, 80*time.Millisecond)
	held := fxOn(t, e, "demo", "held")
	free := &fx{t: t, e: e, p: held.p, wt: "free", checker: "cx"}
	free.dir = fxWorktree(t, free.p, "free")
	hdDoc(held, "openspec/a.md", "# a\n")
	hdDoc(free, "openspec/b.md", "# b\n")
	held.send(SendIn{Rounds: []RoundIn{held.round("openspec/a.md", "for the holder"), free.round("openspec/b.md", "for nobody yet")}})
	// Before the time has passed nothing stands.
	if n := puStanding(t, e, "held"); n != nil {
		t.Fatalf("a notice stands at once: %+v", n)
	}
	dlvEventually(t, "both notices stand", 5*time.Second, func() bool {
		return puStanding(t, e, "held") != nil && puStanding(t, e, "free") != nil
	})
	if n := puStanding(t, e, "held"); n.Text != "its holder has not read it" || n.Agent != "cc" || n.Project != "demo" {
		t.Errorf("the notice of a held worktree: %+v", n)
	}
	if n := puStanding(t, e, "free"); n.Text != "no agent holds the worktree" || n.Agent != "" {
		t.Errorf("the notice of a worktree nobody holds: %+v", n)
	}
	dlvEventually(t, "master is told of both, with why", 5*time.Second, func() bool {
		return puSaid(ch, "what you sent for held at", "is not read: its holder has not read it") &&
			puSaid(ch, "what you sent for free at", "is not read: no agent holds the worktree")
	})
	// The inbox never lists one; the worktree's page holds the one that stands.
	if ns := fxNotices(t, e); len(ns) != 0 {
		t.Errorf("the inbox lists %+v", ns)
	}
	if page, err := e.Worktree("demo", "free"); err != nil || len(page.Notices) != 1 || page.Notices[0].Kind != "not_picked_up" {
		t.Errorf("the page of the worktree: %+v, %v", page, err)
	}
	// A new holder taking the worktree does not settle it: the reason is the holder's now.
	free.agent = free.take("cx").Agent
	dlvEventually(t, "the reason follows the holder", 5*time.Second, func() bool {
		n := puStanding(t, e, "free")
		return n != nil && n.Text == "its holder has not read it" && n.Agent == "cx"
	})
	// The holder's read settles it.
	free.read()
	held.read()
	if puStanding(t, e, "free") != nil || puStanding(t, e, "held") != nil {
		t.Fatalf("a notice stands after its holder's read")
	}
	if n := rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND settled = ''`); n != 0 {
		t.Errorf("%d notices wait after the reads", n)
	}
}

func TestPickedUpInTimeIsNotTold(t *testing.T) {
	ch := &dlvChannel{}
	e := puOpen(t, ch, 150*time.Millisecond)
	f := fxOn(t, e, "demo", "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "read me")
	if n := rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND settled = ''`); n != 1 {
		t.Fatalf("%d notices wait after the Send, want 1", n)
	}
	// A second Send while the first waits adds none.
	hdSend(f, "openspec/a.md", "and this")
	if n := rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND settled = ''`); n != 1 {
		t.Fatalf("%d notices wait after a second Send, want 1", n)
	}
	f.read()
	time.Sleep(400 * time.Millisecond)
	if n := rvCount(t, e, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND text != ''`); n != 0 {
		t.Fatalf("a notice stood although the holder read in time")
	}
	if puSaid(ch, "is not read") {
		t.Fatalf("master was told of what was read in time")
	}
}

func TestNotPickedUpIsSettledWhenNothingIsLeftToRead(t *testing.T) {
	ch := &dlvChannel{}
	e := puOpen(t, ch, 60*time.Millisecond)
	f := fxOn(t, e, "demo", "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "not read")
	dlvEventually(t, "the notice stands", 5*time.Second, func() bool { return puStanding(t, e, "w1") != nil })
	// The holder puts the item in review again without a read: its comments are dropped, and
	// nothing of master's is left to read.
	if _, err := e.Review(f.agent, "openspec/a.md", "", true, ""); err != nil {
		t.Fatal(err)
	}
	dlvEventually(t, "the notice is settled", 5*time.Second, func() bool { return puStanding(t, e, "w1") == nil })
}

// "I know" is for things done: what was not picked up is settled by its holder's read alone.
func TestIKnowIsNotForWhatWasNotPickedUp(t *testing.T) {
	e := puOpen(t, &dlvChannel{}, 60*time.Millisecond)
	f := fxOn(t, e, "demo", "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "not read")
	dlvEventually(t, "the notice stands", 5*time.Second, func() bool { return puStanding(t, e, "w1") != nil })
	n := puStanding(t, e, "w1")
	_, err := e.Known(n.ID)
	addWantWords(t, "I know on a not-picked-up notice", err, 400, "no notice of things done")
	if got := puStanding(t, e, "w1"); got == nil || got.Known != "" {
		t.Fatalf("the notice after the refused I know: %+v", got)
	}
}

// What master sent and has no notice (the hub stopped between the Send and its note) is noted
// when the hub starts again, and stands in its time.
func TestUnreadWithNoNoticeIsNotedAtTheStart(t *testing.T) {
	dir := t.TempDir()
	cfg := Config{Var: filepath.Join(dir, "var"), Workspace: filepath.Join(dir, "ws"), PickupAfter: 80 * time.Millisecond}
	e := fxOpen(t, cfg)
	f := fxOn(t, e, "demo", "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdSend(f, "openspec/a.md", "sent just before the stop")
	if _, err := e.db.Exec(`DELETE FROM notices`); err != nil {
		t.Fatal(err)
	}
	e.Close()
	e2 := fxOpen(t, cfg)
	if n := rvCount(t, e2, `SELECT count(*) FROM notices WHERE kind = 'not_picked_up' AND worktree = 'w1' AND settled = ''`); n != 1 {
		t.Fatalf("%d notices wait after the start, want 1", n)
	}
	dlvEventually(t, "the notice stands", 5*time.Second, func() bool { return puStanding(t, e2, "w1") != nil })
}
