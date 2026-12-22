package core

// Tests of what the contract says under "Send" and "What master sent reaches the holder" of
// approvals, and of the items tool: an approval is told to the worktree's holder from master's
// Send on and until that holder's read (reviews.news), also over a restart; what follows it
// replaces it; the same approval is not told twice; comments sent with an approval stay on the
// approved item; and any agent reads where every item stands, which marks nothing read. Every
// top-level name starts with apv or TestApproval.

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// apvDoc is the doc apvSetup puts in review, by its path from the worktree's top.
const apvDoc = "openspec/a.md"

// apvSetup answers the fixture (project demo, worktree w1) with the doc a.md put in review by the
// worktree's agent.
func apvSetup(t *testing.T) *fx {
	t.Helper()
	f := newFx(t)
	f.write(apvDoc, "one\n")
	f.mark(apvDoc)
	return f
}

// apvApprove is master's approval of a file of the worktree and master's Send, which carries it.
func apvApprove(t *testing.T, f *fx, rel string) {
	t.Helper()
	if _, err := f.e.Approve(f.p.ID, f.item(rel), f.hash(rel)); err != nil {
		t.Fatalf("Approve %s: %v", rel, err)
	}
	apvSend(t, f)
}

// apvSend is master's Send of the project's approvals that wait for it, when any wait.
func apvSend(t *testing.T, f *fx) {
	t.Helper()
	f.sendHeld()
}

// apvNews says whether the store keeps an item's approval as sent and not read yet (reviews.news).
func apvNews(t *testing.T, f *fx, item string) bool {
	t.Helper()
	return rvCount(t, f.e, `SELECT count(*) FROM reviews WHERE project = ? AND item = ? AND news = 1`, f.p.ID, item) == 1
}

// apvItem answers an item of the fixture's project; it fails when the item is not in review.
func apvItem(t *testing.T, f *fx, item string) *Item {
	t.Helper()
	it := f.get(item)
	if it == nil {
		t.Fatalf("%s is not in review in %s", item, f.p.ID)
	}
	return it
}

// apvApproved answers the approval of an item among what a read brought; nil when it brought none.
func apvApproved(r *ReadResult, item string) *ReadApproval {
	for i := range r.Approved {
		if r.Approved[i].Item == item {
			return &r.Approved[i]
		}
	}
	return nil
}

// An approval is told to the holder of the item's worktree, from master's Send on and not before,
// and not again once that holder read it; the holder of another worktree is told nothing.
func TestApprovalReachesTheHolder(t *testing.T) {
	f := apvSetup(t)
	g := f.other("w2")
	for _, h := range []*fx{f, g} {
		dlvUnread(t, h, "before master decided anything", 0)
		dlvReadsNothing(t, h, "before master decided anything")
	}
	if _, err := f.e.Approve(f.p.ID, f.item(apvDoc), f.hash(apvDoc)); err != nil {
		t.Fatal(err)
	}
	// Approved, and nothing reaches the holder before master's Send.
	if st := f.state(); st.Approved != 1 || st.Held != 1 || st.Unread != 0 {
		t.Fatalf("the worktree after the approval, before the Send: %+v", st)
	}
	dlvReadsNothing(t, f, "before master's Send")
	apvSend(t, f)
	if st := f.state(); st.Approved != 1 || st.Held != 0 {
		t.Fatalf("the worktree after the Send: %+v", st)
	}
	dlvUnread(t, f, "after the Send", 1)
	dlvUnread(t, g, "after the approval of another worktree's item", 0)
	dlvReadsNothing(t, g, "after the approval of another worktree's item")
	dlvUnread(t, f, "after the other worktree's read", 1)

	rd := f.read()
	if len(rd.Approved) != 1 || len(rd.Comments) != 0 || len(rd.Answers) != 0 {
		t.Fatalf("the holder's read: %+v, want the one approval and nothing else", rd)
	}
	ap := rd.Approved[0]
	if ap.Item != f.item(apvDoc) || ap.Kind != "markdown" || ap.Note != "" || ap.At != apvItem(t, f, f.item(apvDoc)).At {
		t.Fatalf("the approval reads %+v", ap)
	}
	if _, err := time.Parse(storeTime, ap.At); err != nil {
		t.Errorf("the approval's time %q is no time of the store's: %v", ap.At, err)
	}
	// Read once: it is not told again, and the item stays approved.
	dlvUnread(t, f, "after the read", 0)
	dlvReadsNothing(t, f, "a second time")
	if it := apvItem(t, f, f.item(apvDoc)); it.State != "approved" || apvNews(t, f, it.Item) {
		t.Errorf("the item after the read: %+v, want approved with nothing left to tell", it)
	}
}

// Nothing but read marks an approval read: the worktree's entry, items and a take that changes
// nothing say it again every time.
func TestApprovalIsUnreadUntilRead(t *testing.T) {
	f := apvSetup(t)
	apvApprove(t, f, apvDoc)
	for i := 1; i <= 2; i++ {
		dlvUnread(t, f, "before a read", 1)
		if n := dlvTakeAgain(t, f); n != 1 {
			t.Fatalf("take %d answers %d things to read, want the approval", i, n)
		}
		st, err := f.e.Stand(StandIn{Agent: f.agent, State: "approved"})
		if err != nil || len(st.Items) != 1 || st.Items[0].Item != f.item(apvDoc) {
			t.Fatalf("items %d: %+v, %v", i, st, err)
		}
		if !apvNews(t, f, f.item(apvDoc)) {
			t.Fatalf("look %d ended the approval: it is no longer kept to tell", i)
		}
	}
	if rd := f.read(); apvApproved(rd, f.item(apvDoc)) == nil {
		t.Fatalf("the read lacks the approval: %+v", rd)
	}
	if n := dlvTakeAgain(t, f); n != 0 {
		t.Fatalf("a take after the read answers %d things to read", n)
	}
}

// Each worktree's holder is told the approvals of its own worktree's items, whatever its type,
// and its read ends those only. A project that was forgotten has no holders.
func TestApprovalStaysWithItsWorktree(t *testing.T) {
	f := newFx(t)
	g := f.other("w2")
	g.agent = g.take("cx").Agent // w2 goes to Codex
	f.write(apvDoc, "one\n")
	g.write("openspec/b.md", "b\n")
	f.mark(apvDoc)
	if _, err := g.e.Review(g.agent, "openspec/b.md", "", true, ""); err != nil {
		t.Fatal(err)
	}
	for _, h := range []*fx{f, g} {
		rel := map[string]string{"w1": apvDoc, "w2": "openspec/b.md"}[h.wt]
		if _, err := h.e.Approve(h.p.ID, h.item(rel), h.hash(rel)); err != nil {
			t.Fatal(err)
		}
	}
	f.send(SendIn{})
	dlvUnread(t, f, "after the Send", 1)
	dlvUnread(t, g, "after the Send", 1)
	rd := f.read()
	if len(rd.Approved) != 1 || rd.Approved[0].Item != "w1:"+apvDoc {
		t.Errorf("the read of w1's holder: %+v", rd.Approved)
	}
	dlvUnread(t, f, "after its holder's read", 0)
	dlvUnread(t, g, "after the read of w1's holder", 1)
	if rd := g.read(); len(rd.Approved) != 1 || rd.Approved[0].Item != "w2:openspec/b.md" {
		t.Errorf("the read of w2's holder: %+v", rd.Approved)
	}
	dlvUnread(t, g, "after its holder's read", 0)
	// The project's folder goes and master forgets the project: its holders go with it.
	if err := os.Rename(f.p.Repo, f.p.Repo+".aside"); err != nil {
		t.Fatal(err)
	}
	f.look()
	if err := f.e.DeleteProject("demo"); err != nil {
		t.Fatal(err)
	}
	for _, h := range []*fx{f, g} {
		_, err := h.e.Read(context.Background(), h.agent)
		dlvWantStatus(t, "a read by "+h.agent+" after the project was forgotten", err, http.StatusNotFound)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM holders`); n != 0 {
		t.Errorf("%d holders stay after the project was forgotten", n)
	}
}

// An approval master sent and nobody read is still told after the hub starts again, and one
// that was read is not told after another restart.
func TestApprovalOutlivesARestart(t *testing.T) {
	root := t.TempDir()
	cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
	e := fxOpen(t, cfg)
	f := fxOn(t, e, "demo", "w1")
	f.write(apvDoc, "one\n")
	f.mark(apvDoc)
	apvApprove(t, f, apvDoc)
	if !apvNews(t, f, f.item(apvDoc)) {
		t.Fatalf("the approval master sent is not kept as unread: %+v", apvItem(t, f, f.item(apvDoc)))
	}
	e.Close()
	f.e = fxOpen(t, cfg)
	if it := apvItem(t, f, f.item(apvDoc)); it.State != "approved" || it.Held || !apvNews(t, f, it.Item) {
		t.Fatalf("the approval after the restart: %+v, want approved, sent and still unread", it)
	}
	dlvUnread(t, f, "after the restart", 1)
	if n := dlvTakeAgain(t, f); n != 1 {
		t.Fatalf("a take after the restart answers %d things to read, want the approval", n)
	}
	if rd := f.read(); apvApproved(rd, f.item(apvDoc)) == nil || len(rd.Approved) != 1 {
		t.Fatalf("read after the restart: %+v", rd)
	}
	f.e.Close()
	f.e = fxOpen(t, cfg)
	if apvNews(t, f, f.item(apvDoc)) {
		t.Errorf("an approval the holder read is kept to tell again after a restart")
	}
	dlvUnread(t, f, "after a restart that follows the read", 0)
	dlvReadsNothing(t, f, "after a restart that follows the read")
}

// What comes after an approval replaces its news: the item put in review again, taken out of
// review, or its file gone. Comments on it do not: they are no note, and the approval is still
// told with them.
func TestApprovalIsReplacedByWhatFollows(t *testing.T) {
	t.Run("in review again", func(t *testing.T) {
		f := apvSetup(t)
		apvApprove(t, f, apvDoc)
		f.write(apvDoc, "two\n")
		f.mark(apvDoc)
		if it := apvItem(t, f, f.item(apvDoc)); it.State != "needs_review" || apvNews(t, f, it.Item) {
			t.Errorf("an item that waits for master again is still kept as an approval to tell: %+v", it)
		}
		dlvUnread(t, f, "after the item was put in review again", 0)
		dlvReadsNothing(t, f, "after the item was put in review again")
	})
	t.Run("out of review", func(t *testing.T) {
		// A file that stands in what it is compared with: master has nothing to decide on it, so
		// its agent may take it out.
		f := newFx(t)
		f.write(apvDoc, "one\n")
		f.merge()
		f.look()
		f.mark(apvDoc)
		apvApprove(t, f, apvDoc)
		if !apvNews(t, f, f.item(apvDoc)) {
			t.Fatalf("the approval master sent is not kept as unread")
		}
		dlvUnread(t, f, "after the Send", 1)
		if _, err := f.e.Review(f.agent, f.item(apvDoc), "", false, ""); err != nil {
			t.Fatal(err)
		}
		if n := rvCount(t, f.e, `SELECT count(*) FROM reviews WHERE project = ?`, f.p.ID); n != 0 {
			t.Errorf("an item taken out of review is still kept (%d rows): its approval would still be told", n)
		}
		dlvUnread(t, f, "after the item was taken out of review", 0)
		dlvReadsNothing(t, f, "after the item was taken out of review")
	})
	t.Run("file gone", func(t *testing.T) {
		f := apvSetup(t)
		apvApprove(t, f, apvDoc)
		dlvUnread(t, f, "after the Send", 1)
		if err := os.Remove(filepath.Join(f.dir, filepath.FromSlash(apvDoc))); err != nil {
			t.Fatal(err)
		}
		f.look()
		f.look()
		if it := apvItem(t, f, f.item(apvDoc)); it.State != "needs_review" || !it.Gone || apvNews(t, f, it.Item) {
			t.Errorf("an approved item whose file is gone: %+v, want it waiting as a deletion with no approval to tell", it)
		}
		dlvUnread(t, f, "after the file went", 0)
		dlvReadsNothing(t, f, "after the file went")
	})
	t.Run("commented", func(t *testing.T) {
		f := apvSetup(t)
		apvApprove(t, f, apvDoc)
		if _, err := f.e.Comment(f.p.ID, f.item(apvDoc), nil, "one more thing", f.hash(apvDoc)); err != nil {
			t.Fatal(err)
		}
		it := apvItem(t, f, f.item(apvDoc))
		if it.State != "approved" || len(it.Comments) != 1 || !apvNews(t, f, it.Item) {
			t.Fatalf("after master commented on the approved item: %+v, want approved, its approval still to tell, with the comment", it)
		}
		dlvUnread(t, f, "after master commented on the approved item", 2)
		rd := f.read()
		if len(rd.Approved) != 1 || rd.Approved[0].Item != it.Item || len(rd.Comments) != 1 || rd.Comments[0].Item != it.Item ||
			rd.Comments[0].State != "approved" || len(rd.Comments[0].Comments) != 1 || rd.Comments[0].Comments[0].Text != "one more thing" {
			t.Errorf("read: %+v, want the approval and the approved item with its comment", rd)
		}
		dlvUnread(t, f, "after the read", 0)
	})
}

// An approval of an item that came back to review after an earlier approval, which its holder
// read, is another approval.
func TestApprovalOfAChangedItemIsAnother(t *testing.T) {
	f := apvSetup(t)
	apvApprove(t, f, apvDoc)
	first := apvApproved(f.read(), f.item(apvDoc))
	if first == nil {
		t.Fatalf("the read of the first approval brought none")
	}
	f.write(apvDoc, "two\n")
	f.mark(apvDoc)
	if apvNews(t, f, f.item(apvDoc)) {
		t.Fatalf("the first approval is still kept to tell after the doc was put in review again")
	}
	apvApprove(t, f, apvDoc)
	if it := apvItem(t, f, f.item(apvDoc)); it.State != "approved" || it.Base != f.hash(apvDoc) || !apvNews(t, f, it.Item) {
		t.Fatalf("the second approval, of the changed doc: %+v, want approved on the changed doc and kept to tell", it)
	}
	dlvUnread(t, f, "after the second approval", 1)
	rd := f.read()
	if ap := apvApproved(rd, f.item(apvDoc)); ap == nil || len(rd.Approved) != 1 || ap.At != apvItem(t, f, f.item(apvDoc)).At {
		t.Errorf("the read of the second approval: %+v", rd.Approved)
	}
	dlvUnread(t, f, "after the read of the second approval", 0)
}

// Approving again what is approved already, unchanged, is the same approval: not told again.
func TestApprovalRepeatedIsNotToldAgain(t *testing.T) {
	f := apvSetup(t)
	outer := f.item("demo")
	if _, err := f.e.Review(f.agent, outer, "outer", true, "http://127.0.0.1:1/"); err != nil {
		t.Fatal(err)
	}
	apvApprove(t, f, apvDoc)
	if _, err := f.e.Approve(f.p.ID, outer, ""); err != nil {
		t.Fatalf("approve of the outer thing: %v", err)
	}
	apvSend(t, f)
	if n := rvCount(t, f.e, `SELECT count(*) FROM reviews WHERE project = ? AND news = 1`, f.p.ID); n != 2 {
		t.Fatalf("a doc and an outer thing approved and sent: %d approvals kept to tell, want 2", n)
	}
	dlvUnread(t, f, "after the Send of two approvals", 2)
	// The holder's read ends them.
	if rd := f.read(); len(rd.Approved) != 2 || apvApproved(rd, f.item(apvDoc)) == nil || apvApproved(rd, outer) == nil || apvApproved(rd, outer).Kind != "outer" {
		t.Fatalf("the read of the two approvals: %+v", rd.Approved)
	}
	approved := func() []Item {
		t.Helper()
		r, err := f.e.Stand(StandIn{Agent: f.agent, State: "approved"})
		if err != nil {
			t.Fatal(err)
		}
		return r.Items
	}
	before := approved()
	if len(before) != 2 {
		t.Fatalf("items approved: %+v", before)
	}
	if _, err := f.e.Approve(f.p.ID, f.item(apvDoc), f.hash(apvDoc)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.e.Approve(f.p.ID, outer, ""); err != nil {
		t.Fatal(err)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM reviews WHERE project = ? AND (held = 1 OR news = 1)`, f.p.ID); n != 0 {
		t.Errorf("a second approval of what is approved already is kept to tell again (%d items held or unread)", n)
	}
	_, err := f.e.Send(f.p.ID, SendIn{})
	dlvWantStatus(t, "a Send after approvals that were the same ones", err, 400)
	dlvUnread(t, f, "after the repeated approvals", 0)
	dlvReadsNothing(t, f, "after the repeated approvals")
	after := approved()
	if len(after) != len(before) {
		t.Fatalf("items approved after the repeated approvals: %+v", after)
	}
	for i := range after {
		if after[i].At != before[i].At {
			t.Errorf("%s: the repeated approval changed its time", after[i].Item)
		}
	}
}

// Master approves and comments in one round: the Send carries both; the item is approved and holds
// the comments, and its worktree's holder reads both.
func TestApprovalHoldsCommentsSentWithIt(t *testing.T) {
	f := apvSetup(t)
	if _, err := f.e.Approve(f.p.ID, f.item(apvDoc), f.hash(apvDoc)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.e.Comment(f.p.ID, f.item(apvDoc), nil, "shorter", f.hash(apvDoc)); err != nil {
		t.Fatal(err)
	}
	it := apvItem(t, f, f.item(apvDoc))
	if it.State != "approved" || it.Held || len(it.Comments) != 1 || !apvNews(t, f, it.Item) {
		t.Fatalf("the item after the Send: %+v, want approved and sent, holding the comment", it)
	}
	dlvUnread(t, f, "after the Send", 2)
	rd := f.read()
	if len(rd.Approved) != 1 || rd.Approved[0].Item != it.Item || rd.Approved[0].Note != "" {
		t.Fatalf("the holder's read: approvals %+v, want the one of the doc, with no note", rd.Approved)
	}
	if len(rd.Comments) != 1 || rd.Comments[0].Item != it.Item || rd.Comments[0].State != "approved" || rd.Comments[0].Base != f.hash(apvDoc) ||
		len(rd.Comments[0].Comments) != 1 || rd.Comments[0].Comments[0].Text != "shorter" {
		t.Fatalf("the holder's read: comments %+v, want the approved doc with its comment and its base", rd.Comments)
	}
	if it := apvItem(t, f, it.Item); it.State != "approved" || len(it.Comments) != 1 || !it.Comments[0].Read {
		t.Fatalf("the item after the read: %+v, want approved, still holding the comment, as read", it)
	}
	// Worked in and put in review again, the comments are gone and the doc waits for master.
	f.write(apvDoc, "short\n")
	f.mark(apvDoc)
	it = apvItem(t, f, f.item(apvDoc))
	if it.State != "needs_review" || len(it.Comments) != 0 || apvNews(t, f, it.Item) {
		t.Errorf("after the doc was put in review again: %+v, want it waiting with nothing left to tell", it)
	}
	dlvUnread(t, f, "after the doc was put in review again", 0)
	dlvReadsNothing(t, f, "after the doc was put in review again")
}

// items answers where every item in review stands, for any agent, and marks nothing read.
func TestApprovalItemsTool(t *testing.T) {
	f := apvSetup(t)
	g := f.other("w2")
	f.write("openspec/b.md", "b\n")
	f.write("openspec/c.md", "c\n")
	f.mark("openspec/b.md")
	f.mark("openspec/c.md")
	outer := f.item("demo")
	if _, err := f.e.Review(f.agent, outer, "outer", true, "http://127.0.0.1:1/"); err != nil {
		t.Fatal(err)
	}
	hdDoc(g, "openspec/d.md", "d\n") // changed in w2, put in review by no agent
	apvApprove(t, f, apvDoc)
	if _, err := f.e.Comment(f.p.ID, f.doc("b.md"), nil, "shorter", f.hash("openspec/b.md")); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{f.item(apvDoc): "approved", f.doc("b.md"): "commented", f.doc("c.md"): "needs_review", outer: "needs_review", g.doc("d.md"): "needs_review"}
	stand := func(in StandIn) *StandResult {
		t.Helper()
		r, err := f.e.Stand(in)
		if err != nil {
			t.Fatalf("items %+v: %v", in, err)
		}
		if r.Project != "demo" || len(r.Worktrees) != 2 {
			t.Fatalf("items %+v answers the project %q with %d worktrees, want demo with its 2", in, r.Project, len(r.Worktrees))
		}
		return r
	}
	names := func(r *StandResult) []string {
		out := []string{}
		for _, it := range r.Items {
			out = append(out, it.Item)
		}
		return out
	}
	// The whole project, for whoever asks: by the project's name, or by an agent's id with it.
	for _, in := range []StandIn{{Project: "demo"}, {Agent: f.agent, Project: "demo"}, {Agent: g.agent, Project: "demo"}} {
		r := stand(in)
		if len(r.Items) != len(want) {
			t.Fatalf("items %+v: %v, want %d items", in, names(r), len(want))
		}
		for _, it := range r.Items {
			if want[it.Item] != it.State {
				t.Errorf("items %+v: %s stands as %q, want %q", in, it.Item, it.State, want[it.Item])
			}
			switch it.Item {
			case f.item(apvDoc):
				if it.By != "cc" || !it.Marked || it.Worktree != "w1" || it.Kind != "markdown" || it.Hash != f.hash(apvDoc) || it.Base != it.Hash {
					t.Errorf("the approved doc stands as %+v", it)
				}
			case f.doc("b.md"):
				if len(it.Comments) != 1 || it.Comments[0].Text != "shorter" || it.Comments[0].Read || it.Last != "commented" {
					t.Errorf("the commented doc stands as %+v", it)
				}
			case outer:
				if it.Kind != "outer" || it.Hash != "" || it.Open == "" {
					t.Errorf("the outer thing stands as %+v", it)
				}
			case g.doc("d.md"):
				if it.By != "" || it.Marked || it.Worktree != "w2" {
					t.Errorf("the doc no agent put in review stands as %+v", it)
				}
			}
		}
	}
	// An agent's id alone is its own worktree.
	if r := stand(StandIn{Agent: g.agent}); len(r.Items) != 1 || r.Items[0].Item != g.doc("d.md") {
		t.Errorf("items by the id of w2's holder: %v", names(r))
	}
	if r := stand(StandIn{Agent: f.agent}); len(r.Items) != 4 {
		t.Errorf("items by the id of w1's holder: %v, want its 4", names(r))
	}
	// One state, one kind, or both.
	if r := stand(StandIn{Project: "demo", State: "approved"}); len(r.Items) != 1 || r.Items[0].Item != f.item(apvDoc) {
		t.Errorf("state approved: %v", names(r))
	}
	if r := stand(StandIn{Project: "demo", State: "commented"}); len(r.Items) != 1 || r.Items[0].Item != f.doc("b.md") {
		t.Errorf("state commented: %v", names(r))
	}
	if r := stand(StandIn{Project: "demo", State: "evidence"}); len(r.Items) != 0 || r.Items == nil {
		t.Errorf("state evidence: %v, want an empty list", r.Items)
	}
	if r := stand(StandIn{Project: "demo", Kind: "outer"}); len(r.Items) != 1 || r.Items[0].Item != outer {
		t.Errorf("kind outer: %v", names(r))
	}
	if r := stand(StandIn{Project: "demo", Kind: "code"}); len(r.Items) != 0 {
		t.Errorf("kind code: %v, want none", names(r))
	}
	if r := stand(StandIn{Project: "demo", Kind: "docs"}); len(r.Items) != 4 {
		t.Errorf("kind docs: %v, want every document", names(r))
	}
	if r := stand(StandIn{Agent: f.agent, Kind: "markdown", State: "needs_review"}); len(r.Items) != 1 || r.Items[0].Item != f.doc("c.md") {
		t.Errorf("kind markdown, state needs_review, of w1: %v", names(r))
	}
	if r := stand(StandIn{Project: "demo", Worktree: "w2", Kind: "markdown", State: "needs_review"}); len(r.Items) != 1 || r.Items[0].Item != g.doc("d.md") {
		t.Errorf("kind markdown, state needs_review, of w2: %v", names(r))
	}
	// It marks nothing: the approval and the comment are still unread, and it says so itself.
	dlvUnread(t, f, "after items", 2)
	if !apvNews(t, f, f.item(apvDoc)) {
		t.Errorf("items ended the approval: it is no longer kept to tell")
	}
	for _, w := range stand(StandIn{Project: "demo"}).Worktrees {
		if wantN := map[string]int{"w1": 2, "w2": 0}[w.Name]; w.Unread != wantN || w.Holder == nil {
			t.Errorf("items lists the worktree %s with %d unread and the holder %+v, want %d unread and its holder", w.Name, w.Unread, w.Holder, wantN)
		}
	}
	if rd := f.read(); len(rd.Approved) != 1 || len(rd.Comments) != 1 {
		t.Errorf("the read after items: %+v, want the approval and the comment", rd)
	}
	for name, in := range map[string]StandIn{
		"a state that is none":               {Project: "demo", State: "done"},
		"a kind that is none":                {Project: "demo", Kind: "word"},
		"an id that is none":                 {Agent: "demo/nobody"},
		"an id that is none, with a project": {Agent: "demo/nobody", Project: "demo"},
		"neither a project nor an id":        {Kind: "markdown"},
	} {
		_, err := f.e.Stand(in)
		dlvWantStatus(t, name, err, http.StatusBadRequest)
	}
	_, err := f.e.Stand(StandIn{Agent: "demo/nobody~1"})
	addWantWords(t, "the id of a worktree that is not there", err, http.StatusNotFound, "w1", "w2")
	// Another project's items are no part of it.
	o := fxOn(t, f.e, "other", "w1")
	o.write("openspec/secret.md", "s\n")
	o.mark("openspec/secret.md")
	if r := stand(StandIn{Project: "demo"}); len(r.Items) != len(want) {
		t.Errorf("items of demo after the project other got an item: %v", names(r))
	}
	r, err := f.e.Stand(StandIn{Agent: o.agent, Kind: "markdown", State: "needs_review"})
	if err != nil || r.Project != "other" || len(r.Items) != 1 || r.Items[0].Item != "w1:openspec/secret.md" || len(r.Worktrees) != 1 {
		t.Errorf("items of other: %+v, %v", r, err)
	}
	// A holder that was replaced is refused here as everywhere, and the new one is not.
	old := f.agent
	f.agent = f.take("ag").Agent
	_, err = f.e.Stand(StandIn{Agent: old})
	rvRefusal(t, "items with the id of a holder that was replaced", err, http.StatusConflict, "replaced")
	if r := stand(StandIn{Agent: f.agent}); len(r.Items) != 4 {
		t.Errorf("items by the id of the new holder of w1: %v, want its 4", names(r))
	}
}
