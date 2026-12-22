package core

// The closing tests of the stream and the inbox: every change master kept is told to the stream
// with the data the page reads, a reader that connects afterwards reads the same through the
// lists, and the inbox lists its three kinds over all projects in master's order. Every top-level
// helper starts with st.

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// stWant is one event a change must send: its name, and what its data must hold.
type stWant struct {
	name string
	ok   func(data any) bool
}

// stProject says that an event's data names the project.
func stProject(project string) func(any) bool {
	return func(data any) bool {
		d, _ := data.(map[string]any)
		return d["project"] == project
	}
}

// stItem says that an event's data carries the item of the project as ok wants it (nil: it left).
func stItem(project, item string, ok func(*Item) bool) func(any) bool {
	return func(data any) bool {
		d, _ := data.(map[string]any)
		it, _ := d["review"].(*Item)
		return d["project"] == project && d["item"] == item && ok(it)
	}
}

// stDrain reads what the stream holds now.
func stDrain(events <-chan Event) []Event {
	var out []Event
	for {
		select {
		case ev := <-events:
			out = append(out, ev)
		case <-time.After(40 * time.Millisecond):
			return out
		}
	}
}

func TestEveryChangeIsTold(t *testing.T) {
	ch := &dlvChannel{}
	e, _ := ntOpen(t, "", ch, time.Hour, time.Hour, Config{PickupAfter: 300 * time.Millisecond})
	f := fxOn(t, e, "vggt", "w1")
	const proposal, notes = "openspec/changes/depth/proposal.md", "openspec/notes.md"
	f.write(proposal, "one\n")
	f.write(notes, "notes\n")
	events, stop := e.Subscribe()
	defer stop()
	stDrain(events)

	var q *Question
	var doneID int64
	steps := []struct {
		what  string
		do    func() error
		wants []stWant
		// after says, through the lists, that a reader connecting now reads the same.
		after func() error
	}{
		{"master sets a project's priority",
			func() error { _, err := e.SetProjectPriority("vggt", 3); return err },
			[]stWant{{"projects.changed", func(d any) bool {
				m, _ := d.(map[string]any)
				pr, _ := m["project"].(*Project)
				return pr != nil && pr.ID == "vggt" && pr.Priority == 3
			}}, {"inbox.changed", stProject("vggt")}},
			func() error {
				ps, err := e.Projects()
				if err != nil || len(ps) != 1 || ps[0].Priority != 3 {
					return fmt.Errorf("projects: %+v, %v", ps, err)
				}
				return nil
			}},
		{"the watch lists a changed file no agent marked",
			func() error { f.look(); return nil },
			[]stWant{{"items.changed", stItem("vggt", f.item(notes), func(it *Item) bool {
				return it != nil && it.State == "needs_review" && !it.Marked && it.Hash != ""
			})}, {"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool { return it != nil && it.Worktree == "w1" })},
				{"inbox.changed", stProject("vggt")}, {"worktrees.changed", stProject("vggt")}},
			func() error {
				if it := f.get(f.item(notes)); it == nil || it.Marked || it.State != "needs_review" {
					return fmt.Errorf("notes.md as items lists it: %+v", it)
				}
				if st := f.state(); st.Waits != 2 {
					return fmt.Errorf("the worktree as the list has it: %+v, want 2 that wait", st)
				}
				return nil
			}},
		{"an agent checks a file",
			func() error { f.check(proposal); return nil },
			[]stWant{{"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool {
				return it != nil && it.Check != nil && it.Check.By == "cx" && it.Check.At != ""
			})}},
			func() error {
				if it := f.get(f.item(proposal)); it == nil || it.Check == nil || it.Check.By != "cx" {
					return fmt.Errorf("the check as items lists it: %+v", it)
				}
				return nil
			}},
		{"an agent puts an item in review",
			func() error { _, err := e.Review(f.agent, f.item(proposal), "markdown", true, ""); return err },
			[]stWant{{"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool { return it != nil && it.Marked && it.By == "cc" })},
				{"inbox.changed", stProject("vggt")}},
			nil},
		{"master approves an item",
			func() error {
				_, err := e.Approve("vggt", f.item(proposal), f.hash(proposal))
				return err
			},
			[]stWant{{"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool { return it != nil && it.State == "approved" && it.Held })},
				{"inbox.changed", stProject("vggt")},
				{"projects.changed", func(d any) bool {
					m, _ := d.(map[string]any)
					pr, _ := m["project"].(*Project)
					return pr != nil && pr.Held == 1
				}}, {"worktrees.changed", stProject("vggt")}},
			func() error {
				ps, _ := e.Projects()
				if len(ps) != 1 || ps[0].Held != 1 {
					return fmt.Errorf("the project's held count: %+v", ps)
				}
				if st := f.state(); st.Waits != 1 || st.Approved != 1 || st.Held != 1 {
					return fmt.Errorf("the worktree as the list has it: %+v, want 1 that waits and 1 approved and held", st)
				}
				return nil
			}},
		{"master sends: the approval and a comment",
			func() error {
				_, err := e.Send("vggt", SendIn{Rounds: []RoundIn{f.round(notes, "say more")}})
				return err
			},
			[]stWant{{"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool { return it != nil && it.State == "approved" && !it.Held })},
				{"items.changed", stItem("vggt", f.item(notes), func(it *Item) bool { return it != nil && it.State == "commented" && len(it.Comments) == 1 })},
				{"inbox.changed", stProject("vggt")},
				{"projects.changed", func(d any) bool {
					m, _ := d.(map[string]any)
					pr, _ := m["project"].(*Project)
					return pr != nil && pr.Held == 0
				}}, {"worktrees.changed", stProject("vggt")}},
			func() error {
				if st := f.state(); st.Held != 0 || st.Commented != 1 || st.Unread != 2 || st.UnreadSince == "" {
					return fmt.Errorf("the worktree as the list has it: %+v, want an approval and a comment unread", st)
				}
				return nil
			}},
		{"what master sent is not read by its holder",
			func() error {
				dlvEventually(t, "the not-picked-up notice stands", 5*time.Second, func() bool { return puStanding(t, e, "w1") != nil })
				return nil
			},
			[]stWant{{"notices.changed", stProject("vggt")}},
			func() error {
				page, err := e.Worktree("vggt", "w1")
				if err != nil || len(page.Notices) != 1 || page.Notices[0].Kind != "not_picked_up" || page.Notices[0].Text != "its holder has not read it" || page.Notices[0].Agent != "cc" {
					return fmt.Errorf("the notice as the worktree's page has it: %+v, %v", page, err)
				}
				return nil
			}},
		{"the holder reads what master sent",
			func() error {
				r := f.read()
				if len(r.Comments) != 1 || len(r.Approved) != 1 {
					return fmt.Errorf("the read brings %+v", r)
				}
				return nil
			},
			[]stWant{{"notices.changed", stProject("vggt")}, {"worktrees.changed", stProject("vggt")},
				{"items.changed", stItem("vggt", f.item(notes), func(it *Item) bool { return it != nil && len(it.Comments) == 1 && it.Comments[0].Read })}},
			func() error {
				if n := puStanding(t, e, "w1"); n != nil {
					return fmt.Errorf("the notice stands after the read: %+v", n)
				}
				if st := f.state(); st.Unread != 0 || st.UnreadSince != "" {
					return fmt.Errorf("the worktree as the list has it: %+v, want nothing unread", st)
				}
				if it := f.get(f.item(notes)); it == nil || len(it.Comments) != 1 || !it.Comments[0].Read {
					return fmt.Errorf("the read comment as items lists it: %+v", it)
				}
				return nil
			}},
		{"an agent asks",
			func() (err error) {
				q, err = e.Ask(f.agent, AskInput{Question: "Which loss?", Options: dlvOptions("L1", "L2")})
				return err
			},
			[]stWant{{"questions.changed", func(d any) bool {
				m, _ := d.(map[string]any)
				qq, _ := m["question"].(*Question)
				return qq != nil && qq.Question == "Which loss?" && qq.Answer == nil
			}}, {"inbox.changed", stProject("vggt")}},
			nil},
		{"master answers",
			func() error { _, err := e.AnswerQuestion(q.ID, []string{"A"}, ""); return err },
			[]stWant{{"questions.changed", func(d any) bool {
				m, _ := d.(map[string]any)
				qq, _ := m["question"].(*Question)
				return qq != nil && qq.Answer != nil
			}}, {"inbox.changed", stProject("vggt")}, {"worktrees.changed", stProject("vggt")}},
			func() error {
				if st := f.state(); st.Unread != 1 {
					return fmt.Errorf("the worktree as the list has it: %+v, want the answer unread", st)
				}
				return nil
			}},
		{"the holder reads the answer",
			func() error {
				r := f.read()
				if len(r.Answers) != 1 || r.Answers[0].ID != q.ID {
					return fmt.Errorf("the read brings %+v", r)
				}
				return nil
			},
			[]stWant{{"questions.changed", stProject("vggt")}, {"worktrees.changed", stProject("vggt")}},
			func() error {
				page, err := e.Worktree("vggt", "w1")
				if err != nil || len(page.Questions) != 0 || page.Worktree.Unread != 0 {
					return fmt.Errorf("the worktree's page after the answer was read: %+v, %v", page, err)
				}
				return nil
			}},
		{"the holder says things done",
			func() error {
				// Nothing of the worktree may wait for master: the commented file is put in review
				// again and approved first.
				if _, err := e.Review(f.agent, notes, "", true, ""); err != nil {
					return err
				}
				if _, err := e.Approve("vggt", f.item(notes), f.hash(notes)); err != nil {
					return err
				}
				n, err := e.Done(f.agent, "The proposal is in.")
				if err == nil {
					doneID = n.ID
				}
				return err
			},
			[]stWant{{"notices.changed", stProject("vggt")}, {"inbox.changed", stProject("vggt")}},
			func() error {
				if ns := fxNotices(t, e); len(ns) != 1 || ns[0].ID != doneID || ns[0].Text != "The proposal is in." || ns[0].Worktree != "w1" || ns[0].Agent != "cc" {
					return fmt.Errorf("things done as the inbox lists it: %+v", ns)
				}
				return nil
			}},
		{"master presses I know",
			func() error { _, err := e.Known(doneID); return err },
			[]stWant{{"notices.changed", stProject("vggt")}, {"inbox.changed", stProject("vggt")}},
			func() error {
				if ns := fxNotices(t, e); len(ns) != 0 {
					return fmt.Errorf("a known notice is still listed: %+v", ns)
				}
				return nil
			}},
		{"another agent takes the worktree",
			func() error {
				r := f.take("cx")
				if r.Replaced == nil || r.Replaced.Client != "cc" {
					return fmt.Errorf("the take answers %+v", r)
				}
				f.agent = r.Agent
				return nil
			},
			// The holder changed, and the check its type made stands no more.
			[]stWant{{"worktrees.changed", stProject("vggt")},
				{"items.changed", stItem("vggt", f.item(proposal), func(it *Item) bool { return it != nil && it.Check == nil })}},
			func() error {
				if h := f.state().Holder; h == nil || h.Client != "cx" || h.Gen != 2 {
					return fmt.Errorf("the holder as the list has it: %+v", h)
				}
				if it := f.get(f.item(proposal)); it == nil || it.Check != nil {
					return fmt.Errorf("the item as items lists it: %+v", it)
				}
				return nil
			}},
		{"a worktree comes",
			func() error { fxWorktree(t, f.p, "w2"); f.look(); return nil },
			[]stWant{{"worktrees.changed", stProject("vggt")}},
			func() error {
				ws, err := e.Worktrees("vggt")
				if err != nil || len(ws) != 2 {
					return fmt.Errorf("the worktrees: %+v, %v", ws, err)
				}
				return nil
			}},
		{"master turns the away switch",
			func() error { _, err := e.SetAway(true); return err },
			[]stWant{{"away.changed", func(d any) bool { a, ok := d.(Away); return ok && a.Away && a.Since != "" }},
				{"notify.changed", func(d any) bool { s, ok := d.(NotifyStatus); return ok && s.Away && s.Channel == "fake" }}},
			func() error {
				if a, s := e.Away(), e.NotifyStatus(); !a.Away || !s.Away || s.Since != a.Since {
					return fmt.Errorf("the switch as read: %+v, %+v", a, s)
				}
				return nil
			}},
		{"master deletes the project",
			func() error { RgNotifyForget(t, e, f.p); return nil },
			[]stWant{{"projects.changed", func(d any) bool { m, _ := d.(map[string]any); return m["deleted"] == "vggt" }},
				{"inbox.changed", stProject("vggt")}, {"notices.changed", stProject("vggt")}},
			func() error {
				if in, err := e.Inbox(); err != nil || len(in) != 0 {
					return fmt.Errorf("the inbox after the delete: %+v, %v", in, err)
				}
				return nil
			}},
	}
	for _, s := range steps {
		if err := s.do(); err != nil {
			t.Fatalf("%s: %v", s.what, err)
		}
		got := stDrain(events)
		for _, w := range s.wants {
			found := false
			var names []string
			for _, ev := range got {
				names = append(names, ev.Name)
				if ev.Name == w.name && w.ok(ev.Data) {
					found = true
				}
			}
			if !found {
				t.Fatalf("%s: no %s with its data among %s", s.what, w.name, strings.Join(names, ", "))
			}
		}
		if s.after != nil {
			if err := s.after(); err != nil {
				t.Fatalf("%s: a reader that connects afterwards: %v", s.what, err)
			}
		}
	}
	// Nothing of all this was sent by Notify but what stood when the switch was turned on.
	if calls, _ := ch.snapshot(); len(calls) > 1 {
		t.Fatalf("Notify sent %q", calls)
	}
}

func TestInboxThreeKindsInOrder(t *testing.T) {
	e, _ := ntOpen(t, "", &dlvChannel{}, time.Hour, time.Hour, Config{PickupAfter: 60 * time.Millisecond})
	// Two projects: low with priority 0, high with priority 3. Each has an item and a question;
	// things done is said where nothing waits for master, so each priority has a project more,
	// whose holder says it.
	mk := func(id string, priority int64) *fx {
		f := fxOn(t, e, id, "w1")
		if priority != 0 {
			if _, err := e.SetProjectPriority(id, priority); err != nil {
				t.Fatal(err)
			}
		}
		return f
	}
	low, high := mk("low", 0), mk("high", 3)
	doneLow, doneHigh := mk("done-low", 0), mk("done-high", 3)
	step := func() { time.Sleep(3 * time.Millisecond) } // each thing has a time of its own
	for _, f := range []*fx{low, high} {
		f.write("openspec/a.md", "a\n")
		f.mark("openspec/a.md")
		step()
		ntAsk(t, e, f.agent, "Go in "+f.p.ID+"?")
		step()
	}
	for _, f := range []*fx{doneLow, doneHigh} {
		dnDone(f, "Done in "+f.p.ID+".")
		step()
	}
	in, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, en := range in {
		switch {
		case en.Type == "item" && en.Item != nil:
			got = append(got, en.Item.Project+" item")
		case en.Type == "question" && en.Question != nil:
			got = append(got, en.Question.Project+" question")
		case en.Type == "notice" && en.Notice != nil && en.Notice.Kind == "done":
			got = append(got, en.Notice.Project+" notice")
		default:
			t.Fatalf("an entry of no kind: %+v", en)
		}
	}
	// The higher project's things first, each project's oldest first; of two projects of one
	// priority, by when each thing came.
	want := []string{"high item", "high question", "done-high notice",
		"low item", "low question", "done-low notice"}
	if strings.Join(got, " | ") != strings.Join(want, " | ") {
		t.Fatalf("the inbox:\n%s\nwant:\n%s", strings.Join(got, " | "), strings.Join(want, " | "))
	}
	// What master sent that no one read is never in the inbox: the comment takes low's item out
	// of it, and the notice that comes to stand for the Send adds nothing.
	hdSend(low, "openspec/a.md", "say more")
	dlvEventually(t, "the Send not read stands as a notice", 5*time.Second, func() bool { return puStanding(t, e, "w1") != nil })
	if n := puStanding(t, e, "w1"); n.Project != "low" || n.Kind != "not_picked_up" {
		t.Fatalf("the notice that stands: %+v", n)
	}
	after, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	if len(after) != len(in)-1 {
		t.Fatalf("the inbox lists %d entries after a Send not read, were %d with the item it commented", len(after), len(in))
	}
	for _, en := range after {
		if en.Type == "notice" && (en.Notice == nil || en.Notice.Kind != "done") {
			t.Fatalf("the inbox lists a Send not read: %+v", en.Notice)
		}
	}
}
