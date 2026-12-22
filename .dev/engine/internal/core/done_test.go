package core

// Tests of things done (notices.go): a holder's done, refused while anything of its worktree
// waits for master, enters the inbox as a notice in place of one of that worktree master has not
// known, until master's "I know"; Notify does not send it; a forgotten project's notices and a
// gone worktree's go with it. Every top-level helper starts with dn. (That a done is per
// worktree, and that an approval waiting for master's Send holds none back, is tested with the
// holders.)

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// dnOpen makes project p with its worktree w1, on a hub with a Notifier whose channel records
// what it sends; master is away.
func dnOpen(t *testing.T) (f *fx, n *Notifier, ch *dlvChannel) {
	t.Helper()
	ch = &dlvChannel{}
	n = NewNotifier(20*time.Millisecond, ch, nil)
	return fxOn(t, dlvOpen(t, n), "p", "w1"), n, ch
}

// dnDone is the holder's done of the fixture's worktree.
func dnDone(f *fx, text string) *Notice {
	f.t.Helper()
	n, err := f.e.Done(f.agent, text)
	if err != nil {
		f.t.Fatalf("done in %s: %v", f.wt, err)
	}
	return n
}

// dnQuiet fails unless Notify holds nothing to tell and has sent nothing.
func dnQuiet(t *testing.T, n *Notifier, ch *dlvChannel, what string) {
	t.Helper()
	n.mu.Lock()
	pending := len(n.pending)
	n.mu.Unlock()
	if calls, _ := ch.snapshot(); len(calls) != 0 || pending != 0 {
		t.Fatalf("%s: %d things wait to be told, sends %v", what, pending, calls)
	}
}

func TestDoneRefusedWhileItemsWait(t *testing.T) {
	f, _, _ := dnOpen(t)
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	_, err := f.e.Done(f.agent, "The loss is in.")
	ckWant(t, "done while an item waits", err, http.StatusConflict, "conflict", "things are not done while p/w1 waits for master: 1 item in review")
	// An item no agent marked waits for master the same.
	f.write("openspec/b.md", "b\n")
	f.look()
	_, err = f.e.Done(f.agent, "The loss is in.")
	ckWant(t, "done while two items wait", err, http.StatusConflict, "conflict", "things are not done while p/w1 waits for master: 2 items in review")
	if ns := fxNotices(t, f.e); len(ns) != 0 {
		t.Fatalf("a refused done entered the inbox: %+v", ns)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM notices`); n != 0 {
		t.Fatalf("a refused done wrote %d notices", n)
	}
	// An item master commented on waits for the agent, not for master: it holds no done back.
	hdSend(f, "openspec/b.md", "say more")
	_, err = f.e.Done(f.agent, "The loss is in.")
	ckWant(t, "done while one item waits and one is commented", err, http.StatusConflict, "conflict", "p/w1 waits for master: 1 item in review")
	f.approve("openspec/a.md")
	n, err := f.e.Done(f.agent, "The loss is in.")
	if err != nil {
		t.Fatalf("done once nothing waits for master: %v", err)
	}
	if n.Kind != "done" || n.Agent != "cc" || n.Text != "The loss is in." || n.Project != "p" || n.Worktree != "w1" || n.ID == 0 || n.Known != "" || n.Settled != "" {
		t.Fatalf("the notice: %+v", n)
	}
	if _, err := time.Parse(storeTime, n.At); err != nil {
		t.Errorf("the notice's time %q is no time of the store's", n.At)
	}
	// The inbox's entry, as the page reads it.
	in, err := f.e.Inbox()
	if err != nil || len(in) != 1 || in[0].Type != "notice" || in[0].At != n.At || in[0].Notice == nil || *in[0].Notice != *n {
		t.Fatalf("the inbox: %+v, %v; want the notice alone", in, err)
	}
	b, _ := json.Marshal(in[0])
	var entry struct {
		Type, At string
		Notice   map[string]any
	}
	if err := json.Unmarshal(b, &entry); err != nil || entry.Type != "notice" || entry.At != n.At {
		t.Fatalf("the entry as JSON: %s, %v", b, err)
	}
	for k, want := range map[string]any{"id": float64(n.ID), "project": "p", "worktree": "w1", "kind": "done", "agent": "cc", "text": "The loss is in.", "at": n.At} {
		if entry.Notice[k] != want {
			t.Errorf("the notice's %q is %v, want %v: %s", k, entry.Notice[k], want, b)
		}
	}
}

func TestDoneRefusedWhileQuestionWaits(t *testing.T) {
	f, _, _ := dnOpen(t)
	q1 := ntAsk(t, f.e, f.agent, "Which loss?", "L1", "L2")
	_, err := f.e.Done(f.agent, "Done.")
	ckWant(t, "done while a question waits", err, http.StatusConflict, "conflict", "things are not done while p/w1 waits for master: 1 question not answered")
	q2 := ntAsk(t, f.e, f.agent, "Which optimiser?")
	f.write("openspec/a.md", "a\n")
	f.mark("openspec/a.md")
	_, err = f.e.Done(f.agent, "Done.")
	ckWant(t, "done while an item and two questions wait", err, http.StatusConflict, "conflict",
		"things are not done while p/w1 waits for master: 1 item in review, 2 questions not answered")
	f.approve("openspec/a.md")
	if _, err := f.e.AnswerQuestion(q1.ID, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	_, err = f.e.Done(f.agent, "Done.")
	ckWant(t, "done while one of two questions waits", err, http.StatusConflict, "conflict", "1 question not answered")
	if ns := fxNotices(t, f.e); len(ns) != 0 {
		t.Fatalf("a refused done entered the inbox: %+v", ns)
	}
	if _, err := f.e.AnswerQuestion(q2.ID, nil, "Adam"); err != nil {
		t.Fatal(err)
	}
	// Answered is enough: the answers need not be read.
	if u := f.state().Unread; u != 2 {
		t.Fatalf("%d answers are unread, want 2", u)
	}
	if _, err := f.e.Done(f.agent, "Done."); err != nil {
		t.Fatalf("done once the questions are answered: %v", err)
	}
}

// The words of a done: one or two lines, 1 to 1,000 characters, no control character but the
// line break. A done that is refused for its words enters nothing.
func TestDnDoneText(t *testing.T) {
	f, _, _ := dnOpen(t)
	for _, text := range []string{"", "   ", "\n", "one\ntwo\nthree", "a\x07b", "a\tb", strings.Repeat("x", MaxDoneText+1), "bad \xff bytes"} {
		_, err := f.e.Done(f.agent, text)
		ckWant(t, "done with words "+text, err, http.StatusBadRequest, "invalid", "one or two lines", "1 to 1000 characters")
		if _, err := doneText(text); err == nil {
			t.Errorf("doneText takes %q", text)
		}
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM notices`); n != 0 {
		t.Fatalf("done refused for its words wrote %d notices", n)
	}
	for text, want := range map[string]string{
		"The loss is in.\nThe eval runs.":           "The loss is in.\nThe eval runs.",
		"  The loss is in.\r\nThe eval runs.\r\n  ": "The loss is in.\nThe eval runs.",
		strings.Repeat("字", MaxDoneText):            strings.Repeat("字", MaxDoneText),
	} {
		if n := dnDone(f, text); n.Text != want {
			t.Errorf("done with %q keeps %q, want %q", text, n.Text, want)
		}
	}
}

// Done is the holder's alone: an id that names no holder is refused, and a holder that was
// replaced says nothing more; the notice names the type of the holder that said it.
func TestDoneIsTheHoldersAlone(t *testing.T) {
	f, _, _ := dnOpen(t)
	fxWorktree(t, f.p, "free")
	f.look()
	_, err := f.e.Done("p/free~1", "Done.")
	ckWant(t, "done for a worktree nobody holds", err, http.StatusNotFound, "not_found", "nobody holds p/free", "take")
	_, err = f.e.Done("p/w1~7", "Done.")
	ckWant(t, "done with an id of no holder", err, http.StatusNotFound, "not_found", "p/w1~1")
	_, err = f.e.Done("p/nope~1", "Done.")
	ckWant(t, "done for no worktree", err, http.StatusNotFound, "not_found", "w1")
	_, err = f.e.Done("p", "Done.")
	ckWant(t, "done with no id", err, http.StatusBadRequest, "invalid", "<project>/<worktree>~<n>")
	if n := rvCount(t, f.e, `SELECT count(*) FROM notices`); n != 0 {
		t.Fatalf("the refused dones wrote %d notices", n)
	}
	first := dnDone(f, "Said by cc.")
	old := f.agent
	f.agent = f.take("cx").Agent
	_, err = f.e.Done(old, "Said by the one that was replaced.")
	ckWant(t, "done by a holder that was replaced", err, http.StatusConflict, "replaced", "cx holds it")
	if ns := fxNotices(t, f.e); len(ns) != 1 || ns[0].ID != first.ID || ns[0].Agent != "cc" {
		t.Fatalf("after the refused done the inbox lists %+v", ns)
	}
	// The new holder's done takes the place of the one before, and says its own type.
	second := dnDone(f, "Said by cx.")
	if ns := fxNotices(t, f.e); len(ns) != 1 || ns[0].ID != second.ID || ns[0].Agent != "cx" || ns[0].Text != "Said by cx." {
		t.Fatalf("after the new holder's done the inbox lists %+v", ns)
	}
}

func TestDoneReplacesUnknown(t *testing.T) {
	f, _, _ := dnOpen(t)
	g := f.other("w2")
	other := dnDone(g, "In w2.")
	first := dnDone(f, "First.")
	second := dnDone(f, "Second.")
	own := func() []Notice {
		t.Helper()
		var out []Notice
		for _, n := range fxNotices(t, f.e) {
			if n.Worktree == "w1" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := own(); len(ns) != 1 || ns[0].ID != second.ID || ns[0].ID == first.ID || ns[0].Text != "Second." {
		t.Fatalf("the inbox's notices of w1: %+v", ns)
	}
	if _, err := f.e.Known(second.ID); err != nil {
		t.Fatal(err)
	}
	third := dnDone(f, "Third.")
	if ns := own(); len(ns) != 1 || ns[0].ID != third.ID {
		t.Fatalf("after I know and a new done: %+v", ns)
	}
	if rows := rvCount(t, f.e, `SELECT count(*) FROM notices WHERE project = 'p' AND worktree = 'w1'`); rows != 1 {
		t.Fatalf("one standing per worktree: %d rows of w1", rows)
	}
	// The other worktree's notice is its own: nothing of w1 took its place.
	if ns := fxNotices(t, f.e); len(ns) != 2 || ns[0].ID != other.ID || ns[0].Worktree != "w2" || ns[0].Text != "In w2." {
		t.Fatalf("the inbox's notices: %+v, want w2's and w1's newest", ns)
	}
	// I know on a notice that a newer one replaced finds none.
	_, err := f.e.Known(second.ID)
	ckWant(t, "I know on a notice that was replaced", err, http.StatusNotFound, "not_found")
}

func TestKnownClearsIt(t *testing.T) {
	f, _, _ := dnOpen(t)
	e := f.e
	events, stop := e.Subscribe()
	defer stop()
	n := dnDone(f, "Done.")
	if ns := fxNotices(t, e); len(ns) != 1 || ns[0].ID != n.ID || ns[0].Kind != "done" || ns[0].Text != "Done." {
		t.Fatalf("the inbox's notices: %+v", ns)
	}
	k, err := e.Known(n.ID)
	if err != nil {
		t.Fatal(err)
	}
	if k.Known == "" || k.ID != n.ID {
		t.Fatalf("the known notice: %+v", k)
	}
	if ns := fxNotices(t, e); len(ns) != 0 {
		t.Fatalf("a known notice stays in the inbox: %+v", ns)
	}
	// The worktree's page holds no notice master knows.
	if page, err := e.Worktree("p", "w1"); err != nil || len(page.Notices) != 0 {
		t.Fatalf("the worktree's page after I know: %+v, %v", page, err)
	}
	again, err := e.Known(n.ID)
	if err != nil || again.Known != k.Known {
		t.Fatalf("I know again: %+v, %v", again, err)
	}
	_, err = e.Known(n.ID + 100)
	ckWant(t, "I know on no notice", err, http.StatusNotFound, "not_found")
	// A notice's id as a request names it: a whole number from 1, written one way.
	if id, err := ParseNoticeID(fmt.Sprint(n.ID)); err != nil || id != n.ID {
		t.Fatalf("the notice's id as a request names it: %d, %v", id, err)
	}
	for _, bad := range []string{"", "0", "-1", "abc", "1x", "01", "+1", " 1", "1.0"} {
		_, err := ParseNoticeID(bad)
		ckWant(t, "I know on a notice named "+bad, err, http.StatusNotFound, "not_found")
	}
	// The done and the first I know each tell notices.changed and inbox.changed; the second I
	// know, which changes nothing, tells nothing.
	seen := map[string]int{}
	deadline := time.After(time.Second)
	for seen["notices.changed"] < 2 || seen["inbox.changed"] < 2 {
		select {
		case ev := <-events:
			if d, _ := ev.Data.(map[string]any); d["project"] == "p" {
				seen[ev.Name]++
			}
		case <-deadline:
			t.Fatalf("the stream told %v; want notices.changed and inbox.changed for the done and for I know", seen)
		}
	}
	for _, ev := range addDrain(events) {
		if ev.Name == "notices.changed" {
			t.Fatalf("notices.changed was told a third time: the done, I know, and %+v", ev)
		}
	}
}

func TestDoneNotTold(t *testing.T) {
	f, n, ch := dnOpen(t)
	dnDone(f, "Done.")
	time.Sleep(100 * time.Millisecond)
	dnQuiet(t, n, ch, "Notify was told of things done")
	if st := f.e.NotifyStatus(); !st.Away || st.Last != nil {
		t.Fatalf("Notify's state after a done: %+v, want master away and nothing tried", st)
	}
}

// The hub enters no notice "things done" by itself: a worktree with everything approved, sent and
// read is settled, and says nothing done until its holder does.
func TestDoneIsNeverEnteredByTheHub(t *testing.T) {
	f, n, ch := dnOpen(t)
	f.write("openspec/a.md", "a\n")
	f.look()
	f.approve("openspec/a.md")
	f.send(SendIn{})
	f.read()
	f.look()
	if !f.state().Settled {
		t.Fatalf("the worktree is not settled: %+v", f.state())
	}
	if ns := fxNotices(t, f.e); len(ns) != 0 {
		t.Fatalf("the inbox lists things done nobody said: %+v", ns)
	}
	if rows := rvCount(t, f.e, `SELECT count(*) FROM notices WHERE kind = 'done'`); rows != 0 {
		t.Fatalf("the store keeps %d notices of things done nobody said", rows)
	}
	dnQuiet(t, n, ch, "a worktree that is settled")
}

// A deleted project's notices go with it: they leave the inbox at once, and Notify never sends
// them later.
func TestDoneGoesWithItsProject(t *testing.T) {
	f, n, ch := dnOpen(t)
	e := f.e
	dnDone(f, "Done.")
	if ns := fxNotices(t, e); len(ns) != 1 {
		t.Fatalf("the inbox lists %d things done, want 1", len(ns))
	}
	events, stop := e.Subscribe()
	defer stop()
	RgNotifyForget(t, e, f.p)
	if ns := fxNotices(t, e); len(ns) != 0 {
		t.Fatalf("a deleted project's notice stays in the inbox: %+v", ns)
	}
	var rows int
	e.db.QueryRow(`SELECT count(*) FROM notices`).Scan(&rows)
	if rows != 0 {
		t.Fatalf("a deleted project left %d notices", rows)
	}
	told := false
	deadline := time.After(time.Second)
	for !told {
		select {
		case ev := <-events:
			if d, _ := ev.Data.(map[string]any); ev.Name == "notices.changed" && d["project"] == "p" {
				told = true
			}
		case <-deadline:
			t.Fatal("no notices.changed for the deleted project")
		}
	}
	time.Sleep(100 * time.Millisecond)
	dnQuiet(t, n, ch, "Notify would send a deleted project's notice")
}

// A worktree that is gone takes its notice with it.
func TestDoneGoesWithItsWorktree(t *testing.T) {
	f, n, ch := dnOpen(t)
	g := f.other("w2")
	dnDone(f, "Done in w1.")
	kept := dnDone(g, "Done in w2.")
	events := addEvents(t, f.e)
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", f.dir)
	fxGrace(f.e, 0)
	f.look()
	f.look()
	if ns := fxNotices(t, f.e); len(ns) != 1 || ns[0].ID != kept.ID {
		t.Fatalf("after w1 went the inbox lists %+v, want w2's notice alone", ns)
	}
	if rows := rvCount(t, f.e, `SELECT count(*) FROM notices WHERE worktree = 'w1'`); rows != 0 {
		t.Fatalf("a gone worktree left %d notices", rows)
	}
	evs := addDrain(events)
	for _, name := range []string{"notices.changed", "inbox.changed", "worktrees.changed"} {
		told := false
		for _, ev := range evs {
			if d, _ := ev.Data.(map[string]any); ev.Name == name && d["project"] == "p" {
				told = true
			}
		}
		if !told {
			t.Errorf("no %s for the project when its worktree went with a notice", name)
		}
	}
	dnQuiet(t, n, ch, "a gone worktree's notice")
}

func TestDoneKeptAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	e, _ := ntOpen(t, dir, &dlvChannel{}, time.Hour, time.Hour, Config{})
	f := fxOn(t, e, "p", "w1")
	n := dnDone(f, "Done.")
	e.Close()
	e, _ = ntOpen(t, dir, &dlvChannel{}, time.Hour, time.Hour, Config{})
	if ns := fxNotices(t, e); len(ns) != 1 || ns[0] != *n {
		t.Fatalf("after a restart: %+v, want %+v", ns, n)
	}
	// Master's I know is kept the same.
	if _, err := e.Known(n.ID); err != nil {
		t.Fatal(err)
	}
	e.Close()
	e, _ = ntOpen(t, dir, &dlvChannel{}, time.Hour, time.Hour, Config{})
	if ns := fxNotices(t, e); len(ns) != 0 {
		t.Fatalf("a known notice is listed again after a restart: %+v", ns)
	}
}

// TestInboxNoticeInOrder: a project of a higher priority comes first, a notice among its items
// and questions by age.
func TestInboxNoticeInOrder(t *testing.T) {
	f, _, _ := dnOpen(t)
	e := f.e
	q := fxOn(t, e, "q", "w1")
	q.write("openspec/a.md", "a\n")
	q.mark("openspec/a.md")
	time.Sleep(3 * time.Millisecond)
	dnDone(f, "Done.")
	in, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	// Of two projects of one priority, the older thing first.
	if len(in) != 2 || in[0].Type != "item" || in[1].Type != "notice" {
		t.Fatalf("the inbox's order before any priority: %+v", in)
	}
	if _, err := e.SetProjectPriority("p", 3); err != nil {
		t.Fatal(err)
	}
	if in, err = e.Inbox(); err != nil {
		t.Fatal(err)
	}
	if len(in) != 2 || in[0].Type != "notice" || in[0].Notice.Project != "p" || in[1].Type != "item" {
		t.Fatalf("the inbox's order: %+v", in)
	}
	// Within its worktree's project, a notice stands by its age among the items and questions:
	// what came after the done comes after it.
	time.Sleep(3 * time.Millisecond)
	f.write("openspec/late.md", "late\n")
	f.mark("openspec/late.md")
	time.Sleep(3 * time.Millisecond)
	ntAsk(t, e, f.agent, "And now?")
	if in, err = e.Inbox(); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, en := range in {
		project := ""
		switch {
		case en.Item != nil:
			project = en.Item.Project
		case en.Question != nil:
			project = en.Question.Project
		case en.Notice != nil:
			project = en.Notice.Project
		}
		got = append(got, project+" "+en.Type)
	}
	if want := "p notice | p item | p question | q item"; strings.Join(got, " | ") != want {
		t.Fatalf("the inbox:\n%s\nwant:\n%s", strings.Join(got, " | "), want)
	}
}
