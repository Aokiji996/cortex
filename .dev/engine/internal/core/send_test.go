package core

// Tests of master's Send: approvals held until a Send carries them, all or nothing, the
// worktree's Send, answers alone and in a Send, comment kinds, the note an approval may carry and
// its settle, approvals of many items, the count of held approvals, and the PDF kept at the
// approval before; and of what each Send gives the holder of a worktree: what the worktree lists
// as unread, what the holder's read brings, and that a second read brings nothing. (The wake of a
// holder's terminal is tested with the wake.) Every top-level name starts with snd or a Test name
// of the plan's table.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"hub/internal/gitx"
)

// sndSetup answers the fixture (project demo, worktree w1) with the docs named, each a path from
// the worktree's openspec folder, put in review by the worktree's agent, each holding its own name.
func sndSetup(t *testing.T, docs ...string) *fx {
	t.Helper()
	f := newFx(t)
	for _, d := range docs {
		f.write("openspec/"+d, d+"\n")
		f.mark("openspec/" + d)
	}
	return f
}

// sndOther makes another worktree of the fixture's project and answers the fixture as seen from
// it: the same hub, project and agents, with the other worktree's files. The hub finds the
// worktree at its next look, which is made here.
func sndOther(t *testing.T, f *fx, name string) *fx {
	t.Helper()
	o := f.other(name)
	f.look()
	return o
}

// sndApprove is master's approval of a doc (a path from the openspec folder) as it is now.
func sndApprove(t *testing.T, f *fx, doc string, note ...string) {
	t.Helper()
	f.approve("openspec/"+doc, note...)
}

func sndSend(t *testing.T, f *fx, in SendIn) *SendResult {
	t.Helper()
	return f.send(in)
}

// sndRound is a round of one comment on a doc (a path from the openspec folder) as it is now.
func sndRound(t *testing.T, f *fx, doc, text string) RoundIn {
	t.Helper()
	return f.round("openspec/"+doc, text)
}

// sndHash is the hash of a doc (a path from the openspec folder) as it is now.
func sndHash(t *testing.T, f *fx, doc string) string {
	t.Helper()
	return f.hash("openspec/" + doc)
}

// ---- what a Send gives the holder of a worktree ----

// sndUnread fails unless the worktree lists want things of master's its holder has not read, and
// since when exactly when there are any.
func sndUnread(t *testing.T, f *fx, what string, want int) {
	t.Helper()
	if st := f.state(); st.Unread != want || (st.UnreadSince != "") != (want > 0) {
		t.Errorf("%s: %s lists %d unread since %q, want %d", what, f.wt, st.Unread, st.UnreadSince, want)
	}
}

// sndReads is the holder's read of the worktree; it fails unless the read brings that many
// comments (over all its items), approvals and answers.
func sndReads(t *testing.T, f *fx, what string, comments, approvals, answers int) *ReadResult {
	t.Helper()
	r := f.read()
	n := 0
	for _, rc := range r.Comments {
		if len(rc.Comments) == 0 {
			t.Errorf("%s: the read of %s brings %s with no comment", what, f.wt, rc.Item)
		}
		n += len(rc.Comments)
	}
	if n != comments || len(r.Approved) != approvals || len(r.Answers) != answers {
		t.Fatalf("%s: the read of %s brings %d comments, %d approvals, %d answers; want %d, %d, %d (%+v)",
			what, f.wt, n, len(r.Approved), len(r.Answers), comments, approvals, answers, r)
	}
	if r.Agent != f.agent || r.Project != f.p.ID || r.Worktree != f.wt {
		t.Errorf("%s: the read is of %s, %s/%s; want %s, %s/%s", what, r.Agent, r.Project, r.Worktree, f.agent, f.p.ID, f.wt)
	}
	return r
}

// sndTold is what master sent as the holder of a worktree gets it: the worktree lists that much
// as unread, the holder's read brings it, and from then on nothing is unread and a second read
// brings nothing. It answers the read.
func sndTold(t *testing.T, f *fx, what string, comments, approvals, answers int) *ReadResult {
	t.Helper()
	sndUnread(t, f, what, comments+approvals+answers)
	r := sndReads(t, f, what, comments, approvals, answers)
	sndUnread(t, f, what+", once read", 0)
	sndReads(t, f, what+", read again", 0, 0, 0)
	return r
}

// sndNothing: the holder of a worktree has nothing of master's to read, and its read brings
// nothing.
func sndNothing(t *testing.T, f *fx, what string) {
	t.Helper()
	sndUnread(t, f, what, 0)
	sndReads(t, f, what, 0, 0, 0)
}

// sndSaid writes the comments a read brings, a line per item, the items by name and each item's
// comments in master's order: "<item> <kind> <state>: [<kind>] <text> [<kind>] <text>".
func sndSaid(r *ReadResult) string {
	var lines []string
	for _, rc := range r.Comments {
		line := rc.Item + " " + rc.Kind + " " + rc.State + ":"
		for _, c := range rc.Comments {
			line += " [" + c.Kind + "] " + c.Text
		}
		lines = append(lines, line)
	}
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

// sndApprovals writes the approvals a read brings, a line per item, by name: "<item> <kind>" and
// master's note in quotes.
func sndApprovals(r *ReadResult) string {
	var lines []string
	for _, ap := range r.Approved {
		lines = append(lines, fmt.Sprintf("%s %s %q", ap.Item, ap.Kind, ap.Note))
	}
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

// sndWant fails unless got, what a read brought as sndSaid or sndApprovals writes it, is the
// lines wanted.
func sndWant(t *testing.T, what, got string, want ...string) {
	t.Helper()
	if got != strings.Join(want, "\n") {
		t.Errorf("%s:\n%s\nwant\n%s", what, got, strings.Join(want, "\n"))
	}
}

func TestApprovalHeldUntilSend(t *testing.T) {
	f := sndSetup(t, "a.md")
	a := f.doc("a.md")
	sndApprove(t, f, "a.md")
	if it := apvItem(t, f, a); it.State != "approved" || !it.Held {
		t.Fatalf("after the approval: %+v, want approved and held", it)
	}
	if f.inInbox(a) {
		t.Errorf("an approved item is still in the inbox")
	}
	// Nothing of it is kept as sent while it waits for master's Send, and nothing of it reaches
	// the holder: the worktree lists it as held, not as unread, and a read brings nothing.
	if apvNews(t, f, a) {
		t.Fatalf("an approval that waits for master's Send is kept as sent")
	}
	if st := f.state(); st.Held != 1 || st.Approved != 1 {
		t.Errorf("the worktree with an approval that waits for master's Send: %+v, want 1 approved, 1 held", st)
	}
	sndUnread(t, f, "an approval that waits for master's Send", 0)
	none := sndReads(t, f, "an approval that waits for master's Send", 0, 0, 0)
	if b, _ := json.Marshal(none); !strings.Contains(string(b), `"comments":[],"approved":[],"answers":[]`) {
		t.Errorf("a read that brings nothing writes as %s, want empty lists", b)
	}
	if it := apvItem(t, f, a); !it.Held {
		t.Errorf("a read released the approval that waits for master's Send: %+v", it)
	}
	res := sndSend(t, f, SendIn{})
	if res.Approvals != 1 || res.Comments != 0 || res.Answers != 0 || len(res.Items) != 1 || res.Items[0].Item != a || res.Items[0].Held {
		t.Errorf("the Send answered %+v", res)
	}
	if !apvNews(t, f, a) {
		t.Fatalf("the approval the Send carried is not kept as sent and unread")
	}
	if st := f.state(); st.Held != 0 {
		t.Errorf("the worktree after the Send lists %d held, want none", st.Held)
	}
	// The Send carried it to the holder: unread until its read, which brings it once.
	r := sndTold(t, f, "the approval the Send carried", 0, 1, 0)
	if ap := r.Approved[0]; ap.Item != a || ap.Kind != "markdown" || ap.Note != "" || ap.At == "" {
		t.Errorf("the read brings the approval as %+v", ap)
	}
	if it := apvItem(t, f, a); it.State != "approved" || apvNews(t, f, a) {
		t.Errorf("the approval once read: %+v, want approved and no longer kept as unread", it)
	}
}

// One Send carries rounds of comments, an answer and the approvals not yet sent, answers all of
// them, and gives the holder all of them at once. (That the holder is woken once: the wake's.)
func TestSendWakesOnce(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md", "c.md")
	q, err := f.e.Ask(f.agent, AskInput{Question: "Which?", Options: dlvOptions("one", "two")})
	if err != nil {
		t.Fatal(err)
	}
	sndApprove(t, f, "c.md")
	res := sndSend(t, f, SendIn{
		Rounds:  []RoundIn{sndRound(t, f, "a.md", "shorter"), sndRound(t, f, "b.md", "why")},
		Answers: []AnswerIn{{Question: q.ID, Options: []string{"B"}}},
	})
	if res.Comments != 2 || res.Approvals != 1 || res.Answers != 1 {
		t.Errorf("the Send counts %d comments, %d approvals, %d answers; want 2, 1, 1", res.Comments, res.Approvals, res.Answers)
	}
	var names []string
	for _, it := range res.Items {
		names = append(names, it.Item)
	}
	want := strings.Join([]string{f.doc("a.md"), f.doc("b.md"), f.doc("c.md")}, " ")
	if strings.Join(names, " ") != want || len(res.Questions) != 1 || res.Questions[0].ID != q.ID || res.Questions[0].Answer == nil {
		t.Errorf("the Send answered items %v and questions %+v", names, res.Questions)
	}
	// The holder gets all of it together: two comments, an approval and an answer, read once.
	r := sndTold(t, f, "the Send of two rounds, an approval and an answer", 2, 1, 1)
	sndWant(t, "the comments the read brings", sndSaid(r),
		f.doc("a.md")+" markdown commented: [comment] shorter",
		f.doc("b.md")+" markdown commented: [comment] why")
	sndWant(t, "the approvals the read brings", sndApprovals(r), f.doc("c.md")+` markdown ""`)
	if a := r.Answers[0]; a.ID != q.ID || a.Question != "Which?" || a.Answer == nil || strings.Join(a.Answer.Options, "") != "B" ||
		strings.Join(a.Answer.Labels, "") != "two" || a.AnsweredAt == "" {
		t.Errorf("the answer the read brings: %+v", a)
	}
	// The answer once read, its question is dropped.
	if n := rvCount(t, f.e, `SELECT count(*) FROM questions`); n != 0 {
		t.Errorf("%d questions stay after the answer was read, want none", n)
	}
}

// Everything master sends about a worktree goes to the agent that holds it: comments on its
// items, approvals of its items and answers to the questions asked from it, and nothing of
// another worktree's; one holder's read marks nothing of another's read.
func TestSendGivesEachHolderItsOwn(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md")
	g := sndOther(t, f, "w2")
	for _, d := range []string{"c.md", "d.md"} {
		g.write("openspec/"+d, d+"\n")
		g.mark("openspec/" + d)
	}
	idle := sndOther(t, f, "w3")
	qf, qg := hdAsk(f, "asked from w1?"), hdAsk(g, "asked from w2?")
	f.approve("openspec/b.md")
	g.approve("openspec/d.md", "a small thing")
	res := sndSend(t, f, SendIn{
		Rounds:  []RoundIn{f.round("openspec/a.md", "for w1"), g.round("openspec/c.md", "for w2")},
		Answers: []AnswerIn{{Question: qf, Text: "one"}, {Question: qg, Text: "two"}},
	})
	if res.Comments != 2 || res.Approvals != 2 || res.Answers != 2 {
		t.Fatalf("the Send over two worktrees counts %d comments, %d approvals, %d answers; want 2, 2, 2", res.Comments, res.Approvals, res.Answers)
	}
	sndUnread(t, g, "w2 before any read", 3)
	sndNothing(t, idle, "a worktree master sent nothing for")
	r := sndTold(t, f, "w1's part of the Send", 1, 1, 1)
	sndWant(t, "w1's comments", sndSaid(r), f.doc("a.md")+" markdown commented: [comment] for w1")
	sndWant(t, "w1's approvals", sndApprovals(r), f.doc("b.md")+` markdown ""`)
	if a := r.Answers[0]; a.ID != qf || a.Worktree != "w1" || a.By != "cc" || a.Answer == nil || a.Answer.Text != "one" {
		t.Errorf("w1's answer: %+v", a)
	}
	// The read of w1's holder read nothing of w2's.
	r = sndTold(t, g, "w2's part of the Send", 1, 1, 1)
	sndWant(t, "w2's comments", sndSaid(r), g.doc("c.md")+" markdown commented: [comment] for w2")
	sndWant(t, "w2's approvals", sndApprovals(r), g.doc("d.md")+` markdown "a small thing"`)
	if a := r.Answers[0]; a.ID != qg || a.Worktree != "w2" || a.Answer == nil || a.Answer.Text != "two" {
		t.Errorf("w2's answer: %+v", a)
	}
	// An answer on its own goes to the worktree it was asked from, and to no other.
	q := hdAsk(g, "and this?")
	if _, err := f.e.AnswerQuestion(q, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	sndNothing(t, f, "w1 after an answer to w2's question")
	sndNothing(t, idle, "w3 after an answer to w2's question")
	if r = sndTold(t, g, "the answer to w2's question", 0, 0, 1); r.Answers[0].ID != q {
		t.Errorf("w2's answer: %+v", r.Answers[0])
	}
	// A holder reads its own worktree alone: another worktree's id is another agent.
	hdSend(g, "openspec/c.md", "again for w2")
	sndNothing(t, f, "w1 after a comment for w2")
	sndTold(t, g, "the comment for w2", 1, 0, 0)
}

func TestSendAllOrNothing(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md", "c.md")
	e := f.e
	q, err := e.Ask(f.agent, AskInput{Question: "Which?", Options: dlvOptions("one", "two")})
	if err != nil {
		t.Fatal(err)
	}
	sndApprove(t, f, "c.md")
	stale := sndRound(t, f, "b.md", "why")
	f.write("openspec/b.md", "b changed\n")
	_, err = e.Send(f.p.ID, SendIn{
		Rounds:  []RoundIn{sndRound(t, f, "a.md", "shorter"), stale},
		Answers: []AnswerIn{{Question: q.ID, Options: []string{"A"}}},
	})
	addWantWords(t, "a Send whose second round's file changed", err, http.StatusConflict, f.doc("b.md"), "changed since it was shown")
	if n := rvCount(t, e, `SELECT count(*) FROM comments`); n != 0 {
		t.Errorf("the refused Send wrote %d comments", n)
	}
	if it := apvItem(t, f, f.doc("c.md")); !it.Held {
		t.Errorf("the refused Send released the held approval: %+v", it)
	}
	if it := apvItem(t, f, f.doc("a.md")); it.State != "needs_review" {
		t.Errorf("the refused Send changed a.md: %+v", it)
	}
	e.mu.Lock()
	qq, _ := e.questionLocked(q.ID)
	e.mu.Unlock()
	if qq.Answer != nil {
		t.Errorf("the refused Send recorded the answer: %+v", qq.Answer)
	}
}

func TestSendNothingRefused(t *testing.T) {
	f := sndSetup(t, "a.md")
	_, err := f.e.Send(f.p.ID, SendIn{})
	addWantWords(t, "a Send of nothing", err, http.StatusBadRequest, "nothing waits to be sent in demo")
	_, err = f.e.Send("nope", SendIn{})
	dlvWantStatus(t, "a Send to a project that is not there", err, http.StatusNotFound)
}

// A Send with a worktree carries that worktree's comments and approvals alone, of any kind, and
// gives them to that worktree's holder alone.
func TestSendWorktreeReleasesItsOwn(t *testing.T) {
	f := sndSetup(t, "a.md")
	e := f.e
	calib := sndOther(t, f, "calib")
	calib.write("src/x.py", "x = 1\n")
	calib.write("openspec/b.md", "b\n")
	calib.mark("src/x.py")
	calib.mark("openspec/b.md")
	calib.approve("src/x.py")
	calib.approve("openspec/b.md")
	sndApprove(t, f, "a.md")
	// A round for an item of another worktree is refused, and nothing of the Send is written.
	_, err := e.Send(f.p.ID, SendIn{Worktree: "calib", Rounds: []RoundIn{sndRound(t, f, "a.md", "shorter")}})
	addWantWords(t, "a round for an item of another worktree", err, http.StatusBadRequest, f.doc("a.md"), "is no item of worktree calib")
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE held = 1`); n != 3 {
		t.Fatalf("the refused Send left %d approvals held, want all 3", n)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM comments`); n != 0 {
		t.Fatalf("the refused Send wrote %d comments", n)
	}
	res := sndSend(t, f, SendIn{Worktree: "calib"})
	carried := map[string]bool{}
	for _, it := range res.Items {
		carried[it.Item] = true
	}
	if res.Approvals != 2 || len(res.Items) != 2 || !carried[calib.item("src/x.py")] || !carried[calib.item("openspec/b.md")] {
		t.Fatalf("the worktree's Send answered %+v, want the two approvals of calib", res)
	}
	for item, held := range map[string]bool{calib.item("src/x.py"): false, calib.item("openspec/b.md"): false, f.doc("a.md"): true} {
		if it := apvItem(t, f, item); it.Held != held {
			t.Errorf("%s held %v after the worktree's Send, want %v", item, it.Held, held)
		}
		// What the Send carried is kept as sent, and nothing else.
		if apvNews(t, f, item) == held {
			t.Errorf("%s: kept as sent %v after the worktree's Send, want %v", item, !held, !held)
		}
	}
	// The worktree's holder is given its two approvals; the holder of w1, whose approval still
	// waits for master's Send, is given nothing.
	sndNothing(t, f, "w1 after calib's Send")
	r := sndTold(t, calib, "calib's Send", 0, 2, 0)
	sndWant(t, "the approvals calib's holder reads", sndApprovals(r),
		calib.item("openspec/b.md")+` markdown ""`, calib.item("src/x.py")+` code ""`)
	_, err = e.Send(f.p.ID, SendIn{Worktree: "calib"})
	addWantWords(t, "the worktree's Send again", err, http.StatusBadRequest, "nothing", "calib", "waits to be sent")
	_, err = e.Send(f.p.ID, SendIn{Worktree: "nope"})
	addWantWords(t, "a worktree that is not there", err, http.StatusNotFound, `no worktree "nope" in demo`)
	// The main checkout is no worktree.
	_, err = e.Send(f.p.ID, SendIn{Worktree: "."})
	dlvWantStatus(t, "a Send of the main checkout", err, http.StatusBadRequest)
	if it := apvItem(t, f, f.doc("a.md")); !it.Held {
		t.Errorf("the approval of another worktree's doc went with a worktree's Send")
	}
	// A round on the worktree's own item goes with its Send, and so does its approval.
	if res := sndSend(t, f, SendIn{Worktree: "w1", Rounds: []RoundIn{sndRound(t, f, "a.md", "one more thing")}}); res.Approvals != 1 || res.Comments != 1 || len(res.Items) != 1 || res.Items[0].Item != f.doc("a.md") {
		t.Errorf("the Send of w1 answered %+v", res)
	}
	sndNothing(t, calib, "calib after w1's Send")
	r = sndTold(t, f, "w1's Send", 1, 1, 0)
	sndWant(t, "the comment w1's holder reads", sndSaid(r), f.doc("a.md")+" markdown approved: [comment] one more thing")
	sndWant(t, "the approval w1's holder reads", sndApprovals(r), f.doc("a.md")+` markdown ""`)
}

func TestCommentsRouteIsSend(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md")
	e := f.e
	sndApprove(t, f, "b.md")
	if _, err := e.Comment(f.p.ID, f.doc("a.md"), nil, "shorter", sndHash(t, f, "a.md")); err != nil {
		t.Fatal(err)
	}
	if it := apvItem(t, f, f.doc("b.md")); it.Held || !apvNews(t, f, it.Item) {
		t.Errorf("comments sent did not carry the held approval: %+v", it)
	}
	if it := apvItem(t, f, f.doc("a.md")); it.State != "commented" || len(it.Comments) != 1 {
		t.Errorf("a.md after the comment: %+v", it)
	}
	// The holder is given the comment and the approval that went with it.
	r := sndTold(t, f, "the comment and the approval it carried", 1, 1, 0)
	sndWant(t, "the comment the read brings", sndSaid(r), f.doc("a.md")+" markdown commented: [comment] shorter")
	sndWant(t, "the approval the read brings", sndApprovals(r), f.doc("b.md")+` markdown ""`)
	if _, err := e.Rounds(f.p.ID, []RoundIn{sndRound(t, f, "a.md", "again")}); err != nil {
		t.Fatalf("a round with nothing held: %v", err)
	}
	// The item holds both comments, the first one read; the read brings what is unread alone.
	if it := apvItem(t, f, f.doc("a.md")); len(it.Comments) != 2 || !it.Comments[0].Read || it.Comments[1].Read {
		t.Errorf("a.md after a second round: %+v, want the first comment read and the second not", it.Comments)
	}
	r = sndTold(t, f, "the round after the read", 1, 0, 0)
	sndWant(t, "the comment the second read brings", sndSaid(r), f.doc("a.md")+" markdown commented: [comment] again")
	if it := apvItem(t, f, f.doc("a.md")); len(it.Comments) != 2 || !it.Comments[0].Read || !it.Comments[1].Read {
		t.Errorf("a.md after the second read: %+v, want both comments kept, and read", it.Comments)
	}
}

func TestHeldApprovalReplaced(t *testing.T) {
	t.Run("marked again", func(t *testing.T) {
		f := sndSetup(t, "a.md")
		sndApprove(t, f, "a.md")
		f.mark("openspec/a.md")
		if it := apvItem(t, f, f.doc("a.md")); it.Held || it.State != "needs_review" {
			t.Errorf("after the mark: %+v", it)
		}
		_, err := f.e.Send(f.p.ID, SendIn{})
		dlvWantStatus(t, "a Send whose one approval was replaced", err, http.StatusBadRequest)
		if apvNews(t, f, f.doc("a.md")) {
			t.Errorf("the replaced approval is kept as sent")
		}
		sndNothing(t, f, "an approval replaced by a mark before the Send")
	})
	t.Run("file changed", func(t *testing.T) {
		f := sndSetup(t, "a.md")
		sndApprove(t, f, "a.md")
		f.write("openspec/a.md", "changed after the approval\n")
		res := sndSend(t, f, SendIn{})
		if res.Approvals != 0 {
			t.Errorf("the Send told an approval of a file changed since: %+v", res)
		}
		if it := apvItem(t, f, f.doc("a.md")); it.Held || it.State != "needs_review" {
			t.Errorf("a.md after the Send: %+v, want in review again", it)
		}
		if !f.inInbox(f.doc("a.md")) {
			t.Errorf("a.md is not in the inbox again")
		}
		if apvNews(t, f, f.doc("a.md")) {
			t.Errorf("the replaced approval is kept as sent")
		}
		sndNothing(t, f, "an approval replaced by a change of the file before the Send")
	})
	t.Run("out of review", func(t *testing.T) {
		// A file that stands in what it is compared with: master has nothing to decide on it, so
		// its agent may take it out.
		f := newFx(t)
		f.write("openspec/a.md", "a.md\n")
		f.merge()
		f.look()
		f.mark("openspec/a.md")
		sndApprove(t, f, "a.md")
		if ps, _ := f.e.Projects(); ps[0].Held != 1 {
			t.Fatalf("held after the approval: %d", ps[0].Held)
		}
		if _, err := f.e.Review(f.agent, f.doc("a.md"), "", false, ""); err != nil {
			t.Fatal(err)
		}
		if ps, _ := f.e.Projects(); ps[0].Held != 0 {
			t.Errorf("held after the item left review: %d", ps[0].Held)
		}
		_, err := f.e.Send(f.p.ID, SendIn{})
		dlvWantStatus(t, "a Send whose one approval left review", err, http.StatusBadRequest)
		sndNothing(t, f, "an approval whose item left review before the Send")
	})
}

func TestAnswerAloneGoesAtOnce(t *testing.T) {
	f := sndSetup(t, "a.md")
	sndApprove(t, f, "a.md")
	q, err := f.e.Ask(f.agent, AskInput{Question: "Go?", Options: dlvOptions("yes", "no")})
	if err != nil {
		t.Fatal(err)
	}
	got, err := f.e.AnswerQuestion(q.ID, []string{"A"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Answer == nil || strings.Join(got.Answer.Options, "") != "A" || got.AnsweredAt == "" {
		t.Errorf("the question after master's answer: %+v", got)
	}
	if it := apvItem(t, f, f.doc("a.md")); !it.Held || apvNews(t, f, it.Item) {
		t.Errorf("the answer carried the held approval")
	}
	// The holder is given the answer alone, at once. (That it is woken once: the wake's.)
	r := sndTold(t, f, "the answer alone", 0, 0, 1)
	if a := r.Answers[0]; a.ID != q.ID || a.Question != "Go?" || a.By != "cc" || a.Worktree != "w1" || a.Answer == nil ||
		strings.Join(a.Answer.Options, "") != "A" || strings.Join(a.Answer.Labels, "") != "yes" {
		t.Errorf("the answer the read brings: %+v", a)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM questions`); n != 0 {
		t.Errorf("%d questions stay after the answer was read, want none", n)
	}
	if it := apvItem(t, f, f.doc("a.md")); !it.Held || apvNews(t, f, it.Item) {
		t.Errorf("the read of the answer released the held approval: %+v", it)
	}
}

func TestAnswerInSend(t *testing.T) {
	f := sndSetup(t, "a.md")
	e := f.e
	q, err := e.Ask(f.agent, AskInput{Question: "Which?", Options: dlvOptions("one", "two", "three"), Choose: "several", Least: 1, Most: 2})
	if err != nil {
		t.Fatal(err)
	}
	res := sndSend(t, f, SendIn{Answers: []AnswerIn{{Question: q.ID, Options: []string{"A", "C"}, Text: "both"}}})
	if res.Answers != 1 || res.Questions[0].Answer == nil || strings.Join(res.Questions[0].Answer.Options, "") != "AC" {
		t.Errorf("the Send answered %+v", res)
	}
	sndUnread(t, f, "the answer the Send carried", 1)
	// An answered question in a Send refuses the whole of it.
	_, err = e.Send(f.p.ID, SendIn{Rounds: []RoundIn{sndRound(t, f, "a.md", "x")}, Answers: []AnswerIn{{Question: q.ID, Text: "again"}}})
	addWantWords(t, "an answered question", err, http.StatusConflict, fmt.Sprintf("question %d: answered already", q.ID))
	if n := rvCount(t, e, `SELECT count(*) FROM comments`); n != 0 {
		t.Errorf("the refused Send wrote %d comments", n)
	}
	// The holder is given the answer the Send carried, and nothing of the Send that was refused.
	r := sndTold(t, f, "the answer the Send carried", 0, 0, 1)
	if a := r.Answers[0]; a.ID != q.ID || a.Answer == nil || strings.Join(a.Answer.Options, "") != "AC" ||
		strings.Join(a.Answer.Labels, " ") != "one three" || a.Answer.Text != "both" {
		t.Errorf("the answer the read brings: %+v", a)
	}
	// A question of another project, one that is not there, options that do not fit.
	o := fxOn(t, e, "o", "w1")
	oq, err := e.Ask(o.agent, AskInput{Question: "Other?", Options: dlvOptions("yes", "no")})
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.Send(f.p.ID, SendIn{Answers: []AnswerIn{{Question: oq.ID, Options: []string{"A"}}}})
	addWantWords(t, "a question of another project", err, http.StatusNotFound, fmt.Sprintf("question %d is of o, not demo", oq.ID))
	_, err = e.Send(f.p.ID, SendIn{Answers: []AnswerIn{{Question: 999, Options: []string{"A"}}}})
	addWantWords(t, "a question that is not there", err, http.StatusNotFound, "no question 999")
	q2, err := e.Ask(f.agent, AskInput{Question: "Pick", Options: dlvOptions("one", "two", "three"), Choose: "several", Least: 1, Most: 2})
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.Send(f.p.ID, SendIn{Answers: []AnswerIn{{Question: q2.ID, Options: []string{"A", "B", "C"}}}})
	addWantWords(t, "three options of at most two", err, http.StatusBadRequest, fmt.Sprintf("question %d", q2.ID), "1 to 2 options")
	// None of the refused Sends gave a holder anything.
	sndNothing(t, f, "after the refused Sends")
	sndNothing(t, o, "the other project's holder after the refused Sends")
}

func TestCommentKinds(t *testing.T) {
	f := sndSetup(t, "a.md")
	e, a := f.e, f.doc("a.md")
	anchor := json.RawMessage(`{"lines":[1,1],"quote":"a.md"}`)
	round := RoundIn{Item: a, Hash: sndHash(t, f, "a.md"), Comments: []CommentIn{
		{Kind: "explain", Anchor: anchor}, {Kind: "approve", Anchor: anchor}, {Kind: "comment"}, {Text: "plain"}}}
	if _, err := e.Send(f.p.ID, SendIn{Rounds: []RoundIn{round}}); err != nil {
		t.Fatal(err)
	}
	// The comments as the item keeps them, and as the holder reads them.
	it := apvItem(t, f, a)
	if it.State != "commented" || len(it.Comments) != 4 {
		t.Fatalf("the item after the round: %+v", it)
	}
	r := sndTold(t, f, "the round of four comments", 4, 0, 0)
	if len(r.Comments) != 1 || r.Comments[0].Item != a || r.Comments[0].Kind != "markdown" || r.Comments[0].State != "commented" {
		t.Fatalf("the holder's read: %+v", r.Comments)
	}
	want := [][2]string{{"explain", "Explain this passage"}, {"approve", "Approve"}, {"comment", "rejected"}, {"comment", "plain"}}
	for who, comments := range map[string][]Comment{"the item": it.Comments, "the holder's read": r.Comments[0].Comments} {
		for i, c := range comments {
			if c.Kind != want[i][0] || c.Text != want[i][1] {
				t.Errorf("%s: comment %d is %s %q, want %s %q", who, i+1, c.Kind, c.Text, want[i][0], want[i][1])
			}
			// A comment on a passage carries its anchor as it was given; one on the whole item none.
			if anchored := i < 2; anchored != (string(c.Anchor) == string(anchor)) || (!anchored && c.Anchor != nil) {
				t.Errorf("%s: comment %d carries the anchor %s", who, i+1, c.Anchor)
			}
		}
	}
	hash := sndHash(t, f, "a.md")
	_, err := e.Comments(f.p.ID, a, hash, []CommentIn{{Text: "ok"}, {Kind: "explain"}})
	addWantWords(t, "an explain without its anchor", err, http.StatusBadRequest, "comment 2: an explain is on a passage: give its anchor")
	_, err = e.Comments(f.p.ID, a, hash, []CommentIn{{Kind: "approve", Text: "this one"}})
	addWantWords(t, "an approve without its anchor", err, http.StatusBadRequest, "an approve is on a passage: give its anchor")
	_, err = e.Comments(f.p.ID, a, hash, []CommentIn{{Kind: "note", Anchor: anchor}, {Text: "x"}})
	addWantWords(t, "a kind that is none", err, http.StatusBadRequest, "comment 1: kind is comment, explain or approve")
}

func TestApprovalNote(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md", "c.md", "d.md")
	e := f.e
	a, b, c, d := f.doc("a.md"), f.doc("b.md"), f.doc("c.md"), f.doc("d.md")
	sndApprove(t, f, "a.md", "merge the Discussion")
	// The file changes before the Send: with a note standing, it is not put in review again.
	f.write("openspec/a.md", "a.md\nmerged\n")
	if res := sndSend(t, f, SendIn{}); res.Approvals != 1 {
		t.Fatalf("the Send of a noted approval: %+v", res)
	}
	// The approval is kept as sent with its note, and the holder is told the note with the approval.
	if it := apvItem(t, f, a); it.State != "approved" || it.Note != "merge the Discussion" || it.NoteDone || !apvNews(t, f, a) {
		t.Fatalf("the noted approval after its Send: %+v", it)
	}
	r := sndTold(t, f, "the noted approval", 0, 1, 0)
	sndWant(t, "the approval the read brings", sndApprovals(r), a+` markdown "merge the Discussion"`)
	f.look()
	if it := apvItem(t, f, a); it.State != "approved" {
		t.Errorf("a.md changed as its note asked is back in review: %+v", it)
	}
	res, err := e.Settle(f.agent, a, "")
	if err != nil || !res.Settled || res.State != "approved" {
		t.Fatalf("settle: %+v, %v", res, err)
	}
	now := sndHash(t, f, "a.md")
	if it := apvItem(t, f, a); it.Base != now || !it.NoteDone || it.State != "approved" {
		t.Errorf("after settle: %+v, want base %s and the note done", it, now)
	}
	if !strings.Contains(strings.Join(f.refs(), " "), now) {
		t.Errorf("the settled base is not kept in git: %v", f.refs())
	}
	// A settle is told to no one: nothing of it waits for master's Send, and the holder is not told
	// the approval again.
	if it := apvItem(t, f, a); it.Held {
		t.Errorf("a settle put the approval up for master's Send again: %+v", it)
	}
	sndNothing(t, f, "after the settle")
	// Refusals: no note, unchanged, held, twice.
	sndApprove(t, f, "b.md")
	sndApprove(t, f, "c.md", "fix the typo")
	sndSend(t, f, SendIn{})
	// An approval with no note is told with none; the settled one is not among them.
	r = sndTold(t, f, "an approval with a note and one without", 0, 2, 0)
	sndWant(t, "the approvals the read brings", sndApprovals(r), b+` markdown ""`, c+` markdown "fix the typo"`)
	_, err = e.Settle(f.agent, b, "")
	addWantWords(t, "settle without a note", err, http.StatusConflict, "master's approval of "+b+" holds no note")
	_, err = e.Settle(f.agent, c, "")
	addWantWords(t, "settle of an unchanged file", err, http.StatusBadRequest, c+" is as master approved it: nothing to settle")
	sndApprove(t, f, "d.md", "one more line")
	f.write("openspec/d.md", "d.md\nmore\n")
	_, err = e.Settle(f.agent, d, "")
	addWantWords(t, "settle before the Send", err, http.StatusConflict, "master's approval of "+d+" waits for master's Send")
	_, err = e.Settle(f.agent, a, "")
	addWantWords(t, "settle twice", err, http.StatusConflict, a+": the note was settled already")
	// A note is 1 to 2000 characters.
	for _, note := range []string{"  ", strings.Repeat("x", MaxNote+1)} {
		n := note
		_, err := e.ApproveOne(f.p.ID, ApproveIn{Item: d, Hash: sndHash(t, f, "d.md"), Note: &n})
		addWantWords(t, "a note of "+fmt.Sprint(len(note)), err, http.StatusBadRequest, "a note is 1 to 2000 characters")
	}
}

func TestCommentsOnApprovedAreNoNote(t *testing.T) {
	f := sndSetup(t, "a.md")
	a := f.doc("a.md")
	approved := sndHash(t, f, "a.md")
	sndApprove(t, f, "a.md")
	res := sndSend(t, f, SendIn{Rounds: []RoundIn{sndRound(t, f, "a.md", "one more thing")}})
	if res.Approvals != 1 || res.Comments != 1 {
		t.Fatalf("the Send: %+v", res)
	}
	// The approval is kept as sent beside the comment.
	if it := apvItem(t, f, a); it.State != "approved" || len(it.Comments) != 1 || it.Note != "" || !apvNews(t, f, a) {
		t.Fatalf("a.md after the Send: %+v, want approved holding the comment and no note", it)
	}
	// The holder reads both: the approval, with no note, and the approved item with its comment
	// and the base master approved.
	r := sndTold(t, f, "the approval and the comment sent with it", 1, 1, 0)
	sndWant(t, "the comment the read brings", sndSaid(r), a+" markdown approved: [comment] one more thing")
	sndWant(t, "the approval the read brings", sndApprovals(r), a+` markdown ""`)
	if r.Comments[0].Base != approved {
		t.Errorf("the commented item reads base %q, want what master approved, %s", r.Comments[0].Base, approved)
	}
	f.write("openspec/a.md", "a.md\nworked in\n")
	_, err := f.e.Settle(f.agent, a, "")
	addWantWords(t, "settle of comments", err, http.StatusConflict, "holds no note", "need: true")
	// Comments a Send carries for an item approved and sent long before stay on it too.
	f.mark("openspec/a.md")
	sndApprove(t, f, "a.md")
	sndSend(t, f, SendIn{})
	sndTold(t, f, "the second approval", 0, 1, 0)
	sndSend(t, f, SendIn{Rounds: []RoundIn{sndRound(t, f, "a.md", "later")}})
	if it := apvItem(t, f, a); it.State != "approved" || len(it.Comments) != 1 {
		t.Errorf("a.md after later comments: %+v", it)
	}
	// The holder reads the comment on the approved item, and no approval again.
	r = sndTold(t, f, "a comment on an item approved and read before", 1, 0, 0)
	sndWant(t, "the later comment the read brings", sndSaid(r), a+" markdown approved: [comment] later")
}

func TestApprovalClearsEarlierComments(t *testing.T) {
	f := sndSetup(t, "a.md")
	a := f.doc("a.md")
	sndSend(t, f, SendIn{Rounds: []RoundIn{sndRound(t, f, "a.md", "shorter")}})
	if it := apvItem(t, f, a); it.State != "commented" || len(it.Comments) != 1 {
		t.Fatalf("a.md after the comment: %+v", it)
	}
	sndUnread(t, f, "the comment, not read", 1)
	sndApprove(t, f, "a.md")
	// The approval clears the comment at once, read or not: nothing is unread until the Send.
	sndUnread(t, f, "the approval before its Send", 0)
	sndSend(t, f, SendIn{})
	if it := apvItem(t, f, a); it.State != "approved" || len(it.Comments) != 0 {
		t.Errorf("a.md after the approval and its Send: %+v, want no comments", it)
	}
	// The approval is kept as sent, and no comment with it: the holder is given the approval alone.
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments`); n != 0 || !apvNews(t, f, a) {
		t.Errorf("after the approval and its Send the store keeps %d comments, the approval as sent %v", n, apvNews(t, f, a))
	}
	r := sndTold(t, f, "the approval that cleared the comment", 0, 1, 0)
	sndWant(t, "the approval the read brings", sndApprovals(r), a+` markdown ""`)
}

// Comments are the holder's to read while their item holds them: an item put in review again, or
// taken out of review, drops its comments at once, read or not, and nothing of them is left to
// read.
func TestCommentsDroppedAreNotLeftToRead(t *testing.T) {
	f := newFx(t)
	// b.md stands in what it is compared with, so its agent may take it out of review.
	f.write("openspec/b.md", "b.md\n")
	f.merge()
	f.look()
	f.write("openspec/a.md", "a.md\n")
	f.mark("openspec/a.md")
	f.mark("openspec/b.md")
	sndSend(t, f, SendIn{Rounds: []RoundIn{sndRound(t, f, "a.md", "shorter"), sndRound(t, f, "b.md", "why this")}})
	sndUnread(t, f, "two comments sent", 2)
	f.mark("openspec/a.md")
	if it := apvItem(t, f, f.doc("a.md")); it.State != "needs_review" || len(it.Comments) != 0 {
		t.Fatalf("a.md put in review again: %+v, want no comments", it)
	}
	sndUnread(t, f, "one item put in review again", 1)
	if _, err := f.e.Review(f.agent, f.doc("b.md"), "", false, ""); err != nil {
		t.Fatalf("b.md taken out of review: %v", err)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments`); n != 0 {
		t.Errorf("%d comments stay after their items were put in review again and taken out", n)
	}
	sndNothing(t, f, "comments dropped before they were read")
}

func TestOnlyANoteSettles(t *testing.T) {
	f := sndSetup(t, "a.md")
	sndApprove(t, f, "a.md", "merge the Discussion")
	sndSend(t, f, SendIn{})
	f.write("openspec/a.md", "a.md\nmerged\n")
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.doc("a.md"), Settle: true}); err != nil {
		t.Fatalf("settle: %v", err)
	}
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.doc("a.md"), Settle: true})
	dlvWantStatus(t, "a second settle", err, http.StatusConflict)
}

func TestSettleWithNeedRefused(t *testing.T) {
	f := sndSetup(t, "a.md")
	sndApprove(t, f, "a.md", "merge")
	sndSend(t, f, SendIn{})
	for _, need := range []bool{true, false} {
		n := need
		_, err := f.e.Mark(f.agent, ReviewIn{Item: f.doc("a.md"), Kind: "markdown", Need: &n, Settle: true})
		addWantWords(t, fmt.Sprintf("settle with need %v", need), err, http.StatusBadRequest, "settle goes without need")
	}
	if it := apvItem(t, f, f.doc("a.md")); it.State != "approved" || it.NoteDone {
		t.Errorf("a refused settle changed the item: %+v", it)
	}
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.doc("a.md")})
	addWantWords(t, "neither need nor settle", err, http.StatusBadRequest, "need is required")
}

func TestApproveBatch(t *testing.T) {
	f := sndSetup(t, "goals/a.md", "goals/b.md", "goals/c.md")
	e := f.e
	list := []ApproveIn{}
	for _, d := range []string{"goals/c.md", "goals/a.md", "goals/b.md"} {
		list = append(list, ApproveIn{Item: f.doc(d), Hash: sndHash(t, f, d)})
	}
	// One stale: refused naming it, nothing approved, no ref kept.
	refs := f.refs()
	stale := append([]ApproveIn{}, list...)
	f.write("openspec/goals/a.md", "a changed\n")
	_, err := e.ApproveMany(f.p.ID, stale)
	addWantWords(t, "a batch with one stale item", err, http.StatusConflict, f.doc("goals/a.md")+": changed since it was shown: look at it again")
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE state = 'approved'`); n != 0 {
		t.Errorf("the refused batch approved %d items", n)
	}
	if after := f.refs(); len(after) != len(refs) {
		t.Errorf("the refused batch kept refs: %v, before %v", after, refs)
	}
	list[1].Hash = sndHash(t, f, "goals/a.md")
	items, err := e.ApproveMany(f.p.ID, list)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 3 || items[0].Item != f.doc("goals/c.md") || items[1].Item != f.doc("goals/a.md") || items[2].Item != f.doc("goals/b.md") {
		t.Fatalf("the batch answered %+v, want the order sent", items)
	}
	for _, it := range items {
		if it.State != "approved" || !it.Held {
			t.Errorf("%s: %+v", it.Item, it)
		}
	}
	if res := sndSend(t, f, SendIn{}); res.Approvals != 3 {
		t.Errorf("the Send of the batch: %+v", res)
	}
	// All three are kept as sent, and the holder is given all three.
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE news = 1 AND held = 0`); n != 3 {
		t.Errorf("%d approvals are kept as sent after the Send of the batch, want 3", n)
	}
	r := sndTold(t, f, "the batch", 0, 3, 0)
	sndWant(t, "the approvals the read brings", sndApprovals(r),
		f.doc("goals/a.md")+` markdown ""`, f.doc("goals/b.md")+` markdown ""`, f.doc("goals/c.md")+` markdown ""`)
	// Too many, named twice, none.
	many := make([]ApproveIn, MaxRound+1)
	for i := range many {
		many[i] = ApproveIn{Item: f.doc(fmt.Sprintf("x%d.md", i)), Hash: "0"}
	}
	_, err = e.ApproveMany(f.p.ID, many)
	addWantWords(t, "201 items", err, http.StatusBadRequest, "items holds at most 200")
	_, err = e.ApproveMany(f.p.ID, []ApproveIn{list[0], list[0]})
	addWantWords(t, "an item named twice", err, http.StatusBadRequest, "goals/c.md", "named twice")
	_, err = e.ApproveMany(f.p.ID, nil)
	dlvWantStatus(t, "no item", err, http.StatusBadRequest)
}

func TestHeldCountedPerProject(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md")
	e := f.e
	events := addEvents(t, e)
	heldOf := func(evs []Event) []int {
		var out []int
		for _, ev := range evs {
			if ev.Name != "projects.changed" {
				continue
			}
			m, _ := ev.Data.(map[string]any)
			if pr, ok := m["project"].(*Project); ok && pr.ID == f.p.ID {
				out = append(out, pr.Held)
			}
		}
		return out
	}
	sndApprove(t, f, "a.md")
	sndApprove(t, f, "b.md")
	if got := heldOf(addDrain(events)); fmt.Sprint(got) != "[1 2]" {
		t.Errorf("projects.changed after two approvals carries held %v, want [1 2]", got)
	}
	ps, err := e.Projects()
	if err != nil || len(ps) != 1 || ps[0].Held != 2 {
		t.Fatalf("Projects: %+v, %v", ps, err)
	}
	sndSend(t, f, SendIn{})
	if got := heldOf(addDrain(events)); fmt.Sprint(got) != "[0]" {
		t.Errorf("projects.changed after the Send carries held %v, want [0]", got)
	}
	if ps, _ := e.Projects(); ps[0].Held != 0 {
		t.Errorf("held after the Send: %d", ps[0].Held)
	}
}

// The section of a paper the compiled tests of Send use, and the PDF beside it.
const (
	sndTex = "openspec/paper/sections/02-method.tex"
	sndPdf = "openspec/paper/sections/02-method.pdf"
)

// sndPaper writes the section's source and the PDF beside it; the PDF's time is the source's plus
// after.
func sndPaper(t *testing.T, f *fx, tex string, pdf []byte, after time.Duration) {
	t.Helper()
	texPath, pdfPath := filepath.Join(f.dir, filepath.FromSlash(sndTex)), filepath.Join(f.dir, filepath.FromSlash(sndPdf))
	rvWrite(t, texPath, tex)
	rvWriteBytes(t, pdfPath, pdf)
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(texPath, at, at); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(pdfPath, at.Add(after), at.Add(after)); err != nil {
		t.Fatal(err)
	}
}

// sndApproveShown is master's approval of the section with the PDF master was shown beside it.
func sndApproveShown(t *testing.T, f *fx, compiled string) {
	t.Helper()
	if _, err := f.e.ApproveShown(f.p.ID, f.item(sndTex), f.hash(sndTex), compiled); err != nil {
		t.Fatalf("ApproveShown(%q): %v", compiled, err)
	}
}

func TestCompiledKeptFromApprovalBefore(t *testing.T) {
	p1 := cmpPDF("first")
	f := newFx(t)
	e, tex := f.e, f.item(sndTex)
	sndPaper(t, f, "\\section{Method}\nWe freeze the encoder.\n", p1, time.Minute)
	f.mark(sndTex)
	sndApproveShown(t, f, gitx.BlobHash(p1))
	sndSend(t, f, SendIn{})
	// The source changes; the PDF beside it is now older: an approval from the inbox keeps none.
	sndPaper(t, f, "\\section{Method}\nWe freeze the encoder twice.\n", p1, -time.Minute)
	f.mark(sndTex)
	if _, err := e.Approve(f.p.ID, tex, f.hash(sndTex)); err != nil {
		t.Fatal(err)
	}
	if s, err := e.Serve(f.p.ID, tex, true, true); err != nil || s.Hash != gitx.BlobHash(p1) {
		t.Fatalf("after an approval that kept no PDF: %+v, %v, want the PDF of the approval before", s, err)
	}
	sndPaper(t, f, "\\section{Method}\nThrice.\n", cmpPDF("other"), time.Minute)
	f.mark(sndTex)
	sndApproveShown(t, f, "none")
	if s, err := e.Serve(f.p.ID, tex, true, true); err != nil || s.Hash != gitx.BlobHash(p1) {
		t.Fatalf("after an approval with compiled none: %+v, %v, want the PDF of the approval before", s, err)
	}
	// A latex item never approved has none.
	f.write("openspec/paper/other.tex", "\\section{X}\n")
	rvWriteBytes(t, filepath.Join(f.docs, "paper", "other.pdf"), p1)
	f.mark("openspec/paper/other.tex")
	_, err := e.Serve(f.p.ID, f.doc("paper/other.tex"), true, true)
	dlvWantStatus(t, "a latex item never approved", err, http.StatusNotFound)
}

func TestItemsAnswerHash(t *testing.T) {
	f := sndSetup(t, "a.md", "b.md")
	if _, err := f.e.Review(f.agent, f.item("demo"), "outer", true, "http://127.0.0.1:1/"); err != nil {
		t.Fatal(err)
	}
	// The items tool of an agent, by the holder's id and by the project, and the page's list
	// answer the same items with the same hashes.
	list, err := f.e.Items(f.p.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	own, err := f.e.Stand(StandIn{Agent: f.agent})
	if err != nil {
		t.Fatal(err)
	}
	all, err := f.e.Stand(StandIn{Project: f.p.ID})
	if err != nil {
		t.Fatal(err)
	}
	for route, items := range map[string][]Item{"the items tool by the holder's id": own.Items, "the items tool by the project": all.Items, "the page's list": list} {
		if len(items) != 3 {
			t.Fatalf("%s answers %d items, want the two docs and the outer thing: %+v", route, len(items), items)
		}
		for _, it := range items {
			want := ""
			if it.Kind != "outer" {
				want = f.hash(strings.TrimPrefix(it.Item, f.wt+":"))
			}
			if it.Hash != want {
				t.Errorf("%s: %s: hash %q, want %q", route, it.Item, it.Hash, want)
			}
		}
	}
}
