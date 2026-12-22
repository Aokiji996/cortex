package core

// Unit tests of what master sent reaching a worktree's holder (comments, answers, and what a
// take is told), of questions, of what an agent's mark does to master's comments, and of Notify's
// gathering, on the fixture's project and worktree. They assert what the contract
// (../../../contract/README.md) says. Every top-level name here starts with dlv or TestDelivery
// so that it cannot clash with other test files of the package. (Take, a holder that is replaced
// and a read that is all or nothing are in holders_test.go; approvals in approvals_test.go.)

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// ---- helpers ----

// dlvOpen opens a hub on a temporary store and workspace; with a Notifier, master is away.
func dlvOpen(t *testing.T, n *Notifier) *Engine {
	t.Helper()
	e := fxOpen(t, Config{Notify: n})
	dlvAway(t, e, n)
	return e
}

// dlvAway turns master's away switch on for a hub that has a Notifier: Notify sends only while
// master is away.
func dlvAway(t *testing.T, e *Engine, n *Notifier) {
	t.Helper()
	if n == nil {
		return
	}
	if _, err := e.SetAway(true); err != nil {
		t.Fatalf("SetAway: %v", err)
	}
}

// dlvSetup makes project demo with its worktree w1 and the agent that works there.
func dlvSetup(t *testing.T, n *Notifier) *fx {
	t.Helper()
	return fxOn(t, dlvOpen(t, n), "demo", "w1")
}

// dlvMarkOuter puts outer things of the fixture's worktree in review, as its agent.
func dlvMarkOuter(t *testing.T, f *fx, names ...string) {
	t.Helper()
	for _, n := range names {
		if _, err := f.e.Review(f.agent, f.item(n), "outer", true, "http://127.0.0.1:1/"+n); err != nil {
			t.Fatalf("mark %s: %v", n, err)
		}
	}
}

// dlvReadsNothing wants a read by the fixture's holder to bring nothing: no comment, no approval
// and no answer.
func dlvReadsNothing(t *testing.T, f *fx, when string) {
	t.Helper()
	r := f.read()
	if len(r.Comments)+len(r.Approved)+len(r.Answers) != 0 {
		t.Fatalf("%s the holder of %s reads %d items with comments, %d approvals, %d answers, want nothing: %+v",
			when, f.wt, len(r.Comments), len(r.Approved), len(r.Answers), r)
	}
}

// dlvUnread wants the worktree to list n things its holder has not read, with since when exactly
// while something is unread.
func dlvUnread(t *testing.T, f *fx, when string, n int) {
	t.Helper()
	st := f.state()
	if st.Unread != n || (st.UnreadSince != "") != (n > 0) {
		t.Fatalf("%s the worktree %s lists %d unread since %q, want %d", when, f.wt, st.Unread, st.UnreadSince, n)
	}
	if n > 0 {
		if _, err := time.Parse(storeTime, st.UnreadSince); err != nil {
			t.Fatalf("%s unread_since %q of %s is no time of the store's: %v", when, st.UnreadSince, f.wt, err)
		}
	}
}

// dlvTakeAgain is a take by the fixture's holder with its own id, which changes nothing: it
// answers how many things wait to be read.
func dlvTakeAgain(t *testing.T, f *fx) int {
	t.Helper()
	r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent})
	if err != nil {
		t.Fatalf("take again as %s: %v", f.agent, err)
	}
	if r.Agent != f.agent || r.Replaced != nil {
		t.Fatalf("a take with the holder's own id answers %+v, want the same id and nobody replaced", r)
	}
	return r.Unread
}

// dlvQuestionThere says whether the store still keeps a question.
func dlvQuestionThere(t *testing.T, e *Engine, id int64) bool {
	t.Helper()
	e.mu.Lock()
	defer e.mu.Unlock()
	_, err := e.questionLocked(id)
	if err != nil && dlvStatus(err) != http.StatusNotFound {
		t.Fatalf("question %d: %v", id, err)
	}
	return err == nil
}

// ---- an agent's type ----

// The type of an agent is cc, cx or ag, as the hub's own MCP server gives it with every call:
// anything else is refused, whatever the call, and makes no holder.
func TestDeliveryTypeIsOneOfThree(t *testing.T) {
	e := dlvOpen(t, nil)
	p := fxProject(t, e, "demo")
	dir := fxWorktree(t, p, "w1")
	for _, c := range []string{"", "claude", "codex", "CC", "x"} {
		_, err := e.Take(c, TakeIn{Dir: dir})
		addWantWords(t, "take as type "+c, err, http.StatusBadRequest, "cc", "cx", "ag")
		_, err = e.Check(c, "demo", "w1", []CheckIn{{Item: "src/x.py", Hash: strings.Repeat("0", 40)}})
		dlvWantStatus(t, "check as type "+c, err, http.StatusBadRequest)
		dlvWantStatus(t, "a holder's call as type "+c, e.Holds(c, "demo/w1~1"), http.StatusBadRequest)
		dlvWantStatus(t, "the type's own check as "+c, CheckClient(c), http.StatusBadRequest)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM holders`); n != 0 {
		t.Fatalf("%d holders after takes of no type, want none", n)
	}
	for i, c := range []string{"cc", "cx", "ag"} {
		r, err := e.Take(c, TakeIn{Dir: dir})
		if err != nil {
			t.Fatalf("take as %s: %v", c, err)
		}
		if want := AgentID("demo", "w1", int64(i+1)); r.Agent != want || r.Project != "demo" || r.Worktree != "w1" {
			t.Fatalf("take as %s answered %+v, want the agent %s of demo's w1", c, r, want)
		}
		if err := e.Holds(c, r.Agent); err != nil {
			t.Fatalf("the holder of type %s is refused its own call: %v", c, err)
		}
		list, err := e.Worktrees("demo")
		if err != nil || len(list) != 1 || list[0].Holder == nil || list[0].Holder.Client != c {
			t.Fatalf("the worktree's holder after a take as %s: %+v, %v", c, list, err)
		}
	}
}

// A call that names a project that is not there is refused with the projects named; one that
// names a worktree that is not there, with the project's worktrees named; one for a worktree
// nobody holds is not found either.
func TestDeliveryCallsNameWhatIsNotThere(t *testing.T) {
	f := dlvSetup(t, nil)
	fxOn(t, f.e, "other", "w1")
	fxWorktree(t, f.p, "free") // a worktree nobody holds
	f.look()
	ctx := context.Background()
	ask := AskInput{Question: "q?", Options: dlvOptions("a", "b")}
	calls := func(id string) map[string]error {
		out := map[string]error{}
		_, out["read"] = f.e.Read(ctx, id)
		_, out["review"] = f.e.Review(id, "openspec/a.md", "", true, "")
		_, out["settle"] = f.e.Settle(id, "openspec/a.md", "")
		_, out["ask"] = f.e.Ask(id, ask)
		_, out["done"] = f.e.Done(id, "done")
		_, out["items"] = f.e.Stand(StandIn{Agent: id})
		out["a holder's call"] = f.e.Holds("cc", id)
		return out
	}
	for what, err := range calls("nope/w1~1") {
		addWantWords(t, what+" for a project that is not there", err, http.StatusNotFound, "nope", "demo", "other")
	}
	for what, err := range calls("demo/nope~1") {
		addWantWords(t, what+" for a worktree that is not there", err, http.StatusNotFound, "nope", "w1", "free")
	}
	for what, err := range calls("demo/free~1") {
		addWantWords(t, what+" for a worktree nobody holds", err, http.StatusNotFound, "demo/free")
	}
	for what, err := range calls("demo/w1~7") {
		addWantWords(t, what+" with the id of a holder that never was", err, http.StatusNotFound, f.agent)
	}
	for _, id := range []string{"", "demo", "demo/w1", "demo/w1~0", "demo/w1~x", "w1~1"} {
		for what, err := range calls(id) {
			dlvWantStatus(t, what+" with the id "+id+", which is none", err, http.StatusBadRequest)
		}
	}
	_, err := f.e.Stand(StandIn{Project: "nope"})
	addWantWords(t, "items of a project that is not there", err, http.StatusNotFound, "demo", "other")
	_, err = f.e.Check("cx", "nope", "w1", []CheckIn{{Item: "src/x.py", Hash: strings.Repeat("0", 40)}})
	addWantWords(t, "a check in a project that is not there", err, http.StatusNotFound, "demo", "other")
	_, err = f.e.Take("cc", TakeIn{Dir: t.TempDir()})
	addWantWords(t, "a take in no project", err, http.StatusNotFound, "demo", "other")
	// None of it made a holder, a row or a question.
	if n := rvCount(t, f.e, `SELECT count(*) FROM holders`); n != 2 {
		t.Errorf("%d holders after the refused calls, want the two the fixtures made", n)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM reviews`) + rvCount(t, f.e, `SELECT count(*) FROM questions`) + rvCount(t, f.e, `SELECT count(*) FROM notices`); n != 0 {
		t.Errorf("the refused calls wrote %d rows", n)
	}
}

// ---- what master sent reaches the holder ----

func TestDeliveryCommentReachesTheHolder(t *testing.T) {
	f := dlvSetup(t, nil)
	g := f.other("w2") // the holder of another worktree, who must get nothing
	f.write("openspec/notes.md", "# Notes\nline two\n")
	f.mark("openspec/notes.md")

	// Nothing yet.
	for _, h := range []*fx{f, g} {
		dlvUnread(t, h, "before any comment", 0)
		dlvReadsNothing(t, h, "before any comment")
	}

	anchor := json.RawMessage(`{"lines":[2,2],"quote":"line two"}`)
	if _, err := f.e.Comment("demo", f.doc("notes.md"), anchor, "Say more here.", f.hash("openspec/notes.md")); err != nil {
		t.Fatal(err)
	}
	dlvUnread(t, f, "after the comment", 1)
	if n := dlvTakeAgain(t, f); n != 1 {
		t.Fatalf("a take by the holder answers %d things to read, want 1", n)
	}
	dlvUnread(t, g, "after a comment on another worktree's item", 0)
	dlvReadsNothing(t, g, "after a comment on another worktree's item")
	dlvUnread(t, f, "after the other worktree's read", 1)

	// The holder reads it, with item, kind, state, anchor and text.
	rr := f.read()
	if rr.Agent != f.agent || rr.Project != "demo" || rr.Worktree != "w1" || rr.Next == "" {
		t.Fatalf("read answers for %q, %q, %q, next %q", rr.Agent, rr.Project, rr.Worktree, rr.Next)
	}
	if len(rr.Comments) != 1 || len(rr.Approved) != 0 || len(rr.Answers) != 0 {
		t.Fatalf("read brings %+v, want one item with comments and nothing else", rr)
	}
	it := rr.Comments[0]
	if it.Item != f.doc("notes.md") || it.Kind != "markdown" || it.State != "commented" || len(it.Comments) != 1 {
		t.Fatalf("read brings the item %+v", it)
	}
	c := it.Comments[0]
	if c.Text != "Say more here." || c.Kind != "comment" || c.ID == 0 {
		t.Fatalf("the comment reads %+v", c)
	}
	if _, err := time.Parse(storeTime, c.At); err != nil {
		t.Errorf("the comment's time %q is no time of the store's: %v", c.At, err)
	}
	var got, want any
	json.Unmarshal(c.Anchor, &got)
	json.Unmarshal(anchor, &want)
	gb, _ := json.Marshal(got)
	wb, _ := json.Marshal(want)
	if string(gb) != string(wb) {
		t.Fatalf("anchor %s, want %s", c.Anchor, anchor)
	}
	// Who put the item in review is the holder's type, as items says it.
	if row := f.get(f.doc("notes.md")); row == nil || row.By != "cc" || len(row.Comments) != 1 || !row.Comments[0].Read {
		t.Fatalf("items after the read: %+v, want the item by cc with its comment read", row)
	}
	dlvUnread(t, f, "after the read", 0)
	dlvReadsNothing(t, f, "a second time")
	// A read that brings nothing still answers three lists, as an agent reads it.
	b, _ := json.Marshal(f.read())
	for _, part := range []string{`"comments":[]`, `"approved":[]`, `"answers":[]`, `"settled":false`} {
		if !strings.Contains(string(b), part) {
			t.Errorf("a read of nothing writes %s, want %s in it", b, part)
		}
	}
}

// Only read marks what master sent as read: looking at the worktree, items and a take that changes
// nothing mark nothing. A comment that comes after a read is new again, and the read brings it
// alone. A quick reject reads "rejected".
func TestDeliveryOnlyReadMarksRead(t *testing.T) {
	f := dlvSetup(t, nil)
	dlvMarkOuter(t, f, "the demo page")
	item := f.item("the demo page")
	for _, text := range []string{"first", "second"} {
		if _, err := f.e.Comment("demo", item, nil, text, ""); err != nil {
			t.Fatal(err)
		}
	}
	// Looking counts, twice, and takes nothing.
	for i := 1; i <= 2; i++ {
		dlvUnread(t, f, "before a read", 2)
		if n := dlvTakeAgain(t, f); n != 2 {
			t.Fatalf("take %d answers %d things to read, want 2", i, n)
		}
		st, err := f.e.Stand(StandIn{Agent: f.agent})
		if err != nil || len(st.Items) != 1 || len(st.Items[0].Comments) != 2 || st.Items[0].Comments[0].Read || st.Items[0].Comments[1].Read {
			t.Fatalf("items %d before a read: %+v, %v; want the item with two comments not read", i, st, err)
		}
	}
	// Read takes them.
	rr := f.read()
	if len(rr.Comments) != 1 || len(rr.Comments[0].Comments) != 2 || rr.Comments[0].Comments[0].Text != "first" || rr.Comments[0].Comments[1].Text != "second" {
		t.Fatalf("the read brings %+v, want both comments in the order master wrote them", rr.Comments)
	}
	dlvUnread(t, f, "after the read", 0)
	if n := dlvTakeAgain(t, f); n != 0 {
		t.Fatalf("a take after the read answers %d things to read", n)
	}
	dlvReadsNothing(t, f, "after the read")

	// A new comment is new again: the quick reject, which holds no words.
	if _, err := f.e.Comment("demo", item, nil, "", ""); err != nil {
		t.Fatal(err)
	}
	dlvUnread(t, f, "after a third comment", 1)
	// items shows every comment that stands, read or not.
	row := f.get(item)
	if row == nil || row.State != "commented" || len(row.Comments) != 3 || !row.Comments[0].Read || !row.Comments[1].Read || row.Comments[2].Read {
		t.Fatalf("items after a third comment: %+v, want three comments, the first two read", row)
	}
	// The read brings the one not read, and the quick reject reads as "rejected".
	rr = f.read()
	if len(rr.Comments) != 1 || rr.Comments[0].Item != item || rr.Comments[0].Kind != "outer" || rr.Comments[0].State != "commented" ||
		len(rr.Comments[0].Comments) != 1 || rr.Comments[0].Comments[0].Text != "rejected" || rr.Comments[0].Comments[0].Kind != "comment" {
		t.Fatalf("read after a quick reject: %+v", rr.Comments)
	}
	dlvUnread(t, f, "after the second read", 0)
}

// A session that takes the place of one which never read what master sent is told how much
// waits, and its read brings it: nothing is lost with the agent that went.
func TestDeliveryTakeoverBeforeAReadIsTold(t *testing.T) {
	f := dlvSetup(t, nil)
	dlvMarkOuter(t, f, "page")
	hdDoc(f, "openspec/a.md", "# a\n")
	f.approve("openspec/a.md")
	f.send(SendIn{Rounds: []RoundIn{{Item: f.item("page"), Comments: []CommentIn{{Text: "too dark"}}}}})
	dlvUnread(t, f, "after the Send", 2)
	since := f.state().UnreadSince

	// The holder goes before it read; another session of the same type takes the worktree.
	old := f.agent
	r := f.take("cc")
	if r.Agent != "demo/w1~2" || r.Replaced == nil || r.Replaced.Client != "cc" || r.Unread != 2 {
		t.Fatalf("the take that takes over answers %+v, want demo/w1~2 in place of cc with 2 things to read", r)
	}
	// The one that went reads nothing and marks nothing.
	_, err := f.e.Read(context.Background(), old)
	rvRefusal(t, "a read by the holder that was replaced", err, http.StatusConflict, "replaced")
	dlvUnread(t, f, "after the replaced holder's read", 2)
	if got := f.state().UnreadSince; got != since {
		t.Errorf("unread since %q after the takeover, want it unchanged (%q)", got, since)
	}
	f.agent = r.Agent
	rr := f.read()
	if len(rr.Comments) != 1 || rr.Comments[0].Item != f.item("page") || len(rr.Comments[0].Comments) != 1 || rr.Comments[0].Comments[0].Text != "too dark" {
		t.Errorf("the new holder's comments: %+v", rr.Comments)
	}
	if len(rr.Approved) != 1 || rr.Approved[0].Item != f.doc("a.md") || rr.Approved[0].Note != "" {
		t.Errorf("the new holder's approvals: %+v", rr.Approved)
	}
	dlvUnread(t, f, "after the new holder's read", 0)
}

// What master sent is kept in the store until it is read: a restart loses no comment and no
// answer, and tells nothing again that was read.
func TestDeliveryUnreadOutlivesARestart(t *testing.T) {
	root := t.TempDir()
	cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
	e := fxOpen(t, cfg)
	f := fxOn(t, e, "demo", "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	q := hdAsk(f, "which?")
	f.send(SendIn{Rounds: []RoundIn{f.round("openspec/a.md", "say more")}, Answers: []AnswerIn{{Question: q, Text: "this"}}})
	dlvUnread(t, f, "after the Send", 2)
	since := f.state().UnreadSince
	e.Close()
	f.e = fxOpen(t, cfg)
	dlvUnread(t, f, "after the restart", 2)
	if got := f.state().UnreadSince; got != since {
		t.Errorf("unread since %q after the restart, want %q", got, since)
	}
	rr := f.read()
	if len(rr.Comments) != 1 || rr.Comments[0].Comments[0].Text != "say more" || len(rr.Answers) != 1 || rr.Answers[0].ID != q || rr.Answers[0].Answer == nil || rr.Answers[0].Answer.Text != "this" {
		t.Fatalf("the read after the restart brings %+v", rr)
	}
	f.e.Close()
	f.e = fxOpen(t, cfg)
	dlvUnread(t, f, "after a restart that follows the read", 0)
	dlvReadsNothing(t, f, "after a restart that follows the read")
	if row := f.get(f.doc("a.md")); row == nil || len(row.Comments) != 1 || !row.Comments[0].Read {
		t.Errorf("the comment after the restart: %+v, want it kept on the item as read", row)
	}
}

// ---- an agent's mark and master's comments ----

func TestDeliveryReMarkDropsComments(t *testing.T) {
	f := dlvSetup(t, nil)
	// gone.md stands in what it is compared with: once it is that again, master has nothing to
	// decide on it and the agent may take it out.
	f.write("openspec/gone.md", "# Gone\n")
	f.merge()
	f.write("openspec/plan.md", "# Plan\n")
	f.write("openspec/gone.md", "# Gone, changed\n")
	for _, name := range []string{"plan.md", "gone.md"} {
		f.mark("openspec/" + name)
		if _, err := f.e.Comment("demo", f.doc(name), nil, "Rework "+name, f.hash("openspec/"+name)); err != nil {
			t.Fatal(err)
		}
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments WHERE project = 'demo'`); n != 2 {
		t.Fatalf("the store keeps %d comments, want one on each item", n)
	}
	dlvUnread(t, f, "after master's two comments", 2)
	// Putting plan.md in review again drops its comments at once; saying gone.md needs no
	// review removes its row and comments.
	if _, err := f.e.Review(f.agent, f.doc("plan.md"), "markdown", true, ""); err != nil {
		t.Fatal(err)
	}
	f.write("openspec/gone.md", "# Gone\n")
	if _, err := f.e.Review(f.agent, f.doc("gone.md"), "markdown", false, ""); err != nil {
		t.Fatal(err)
	}
	// The holder never read them, and is told of them no more.
	dlvUnread(t, f, "after the comments were dropped", 0)
	if n := dlvTakeAgain(t, f); n != 0 {
		t.Fatalf("a take answers %d things to read after the comments were dropped", n)
	}
	dlvReadsNothing(t, f, "after the comments were dropped")
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments WHERE project = 'demo'`); n != 0 {
		t.Fatalf("the store still keeps %d dropped comments", n)
	}
	items, err := f.e.Items("demo", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Item != f.doc("plan.md") || items[0].State != "needs_review" || len(items[0].Comments) != 0 {
		t.Fatalf("items after re-mark and unmark: %+v", items)
	}
}

func TestDeliveryReadCarriesBase(t *testing.T) {
	f := dlvSetup(t, nil)
	f.write("openspec/a.md", "one\n")
	f.mark("openspec/a.md")
	h1 := f.hash("openspec/a.md")
	f.approve("openspec/a.md")
	f.sendHeld()
	if rr := f.read(); len(rr.Approved) != 1 || len(rr.Comments) != 0 {
		t.Fatalf("the read of the approval: %+v", rr)
	}
	f.write("openspec/a.md", "one\ntwo\n")
	f.mark("openspec/a.md")
	if _, err := f.e.Comment("demo", f.doc("a.md"), nil, "Why two?", f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	rr := f.read()
	if len(rr.Comments) != 1 || rr.Comments[0].Item != f.doc("a.md") || rr.Comments[0].Base != h1 || len(rr.Approved) != 0 {
		t.Fatalf("read brings %+v, want a.md's comment with base %s and no approval", rr, h1)
	}
	// As an agent reads it: the base goes with the item's comments.
	b, _ := json.Marshal(rr.Comments[0])
	if !strings.Contains(string(b), `"base":"`+h1+`"`) {
		t.Errorf("the item with comments writes as %s, want base %s", b, h1)
	}
	// Read marked them read.
	dlvUnread(t, f, "after the read", 0)
	dlvReadsNothing(t, f, "after the read")
}

// ---- answers ----

func TestDeliveryAnswerReachesTheHolder(t *testing.T) {
	f := dlvSetup(t, nil)
	g := f.other("w2") // the holder of another worktree, who must get nothing
	q, err := f.e.Ask(f.agent, AskInput{Question: "Which loss?", Context: "the head", Options: dlvOptions("L1", "L2")})
	if err != nil {
		t.Fatal(err)
	}
	if q.Worktree != "w1" || q.By != "cc" {
		t.Fatalf("the question is asked from %q by %q, want from w1 by the holder's type", q.Worktree, q.By)
	}
	// Not answered: nothing is delivered.
	for _, h := range []*fx{f, g} {
		dlvUnread(t, h, "while the question is not answered", 0)
		dlvReadsNothing(t, h, "while the question is not answered")
	}
	if !dlvQuestionThere(t, f.e, q.ID) {
		t.Fatalf("a read dropped a question that is not answered")
	}
	if _, err := f.e.AnswerQuestion(q.ID, []string{"B"}, "and log it"); err != nil {
		t.Fatal(err)
	}
	dlvUnread(t, f, "after master's answer", 1)
	if n := dlvTakeAgain(t, f); n != 1 {
		t.Fatalf("a take by the holder answers %d things to read, want the answer", n)
	}
	// Another worktree's holder reads nothing of it, and its read drops nothing.
	dlvUnread(t, g, "after an answer to another worktree's question", 0)
	dlvReadsNothing(t, g, "after an answer to another worktree's question")
	if !dlvQuestionThere(t, f.e, q.ID) {
		t.Fatalf("the question was dropped before the holder of its worktree read the answer")
	}
	if in, _ := f.e.Inbox(); len(in) != 0 {
		t.Fatalf("an answered question is still in the inbox: %+v", in)
	}
	dlvUnread(t, f, "after the other worktree's read", 1)

	// The holder reads: the question with master's answer, then it is dropped.
	rr := f.read()
	if len(rr.Answers) != 1 || len(rr.Comments) != 0 || len(rr.Approved) != 0 {
		t.Fatalf("read brings %+v, want the one answer and nothing else", rr)
	}
	got := rr.Answers[0]
	if got.ID != q.ID || got.Question != "Which loss?" || got.Context != "the head" || got.Worktree != "w1" || len(got.Options) != 2 || got.Answer == nil || got.AnsweredAt == "" {
		t.Fatalf("the holder reads %+v", got)
	}
	a := got.Answer
	if len(a.Options) != 1 || a.Options[0] != "B" || len(a.Labels) != 1 || a.Labels[0] != "L2" || a.Text != "and log it" {
		t.Fatalf("answer %+v", a)
	}
	if dlvQuestionThere(t, f.e, q.ID) {
		t.Fatalf("the question is kept after the holder read its answer")
	}
	dlvUnread(t, f, "after the read", 0)
	dlvReadsNothing(t, f, "a second time")
	_, err = f.e.AnswerQuestion(q.ID, []string{"A"}, "")
	dlvWantStatus(t, "an answer to a question that was dropped", err, http.StatusNotFound)
}

// An answer goes to whoever holds the worktree when it is read: the worktree the question was
// asked from, not the agent that asked.
func TestDeliveryAnswerGoesToTheHolderNow(t *testing.T) {
	f := dlvSetup(t, nil)
	q := hdAsk(f, "go on?")
	asker := f.agent
	r := f.take("ag")
	if r.Unread != 0 {
		t.Fatalf("the new holder is told of %d things while the question is not answered", r.Unread)
	}
	f.agent = r.Agent
	if _, err := f.e.AnswerQuestion(q, nil, "yes, carefully"); err != nil {
		t.Fatal(err)
	}
	_, err := f.e.Read(context.Background(), asker)
	rvRefusal(t, "a read by the agent that asked and was replaced", err, http.StatusConflict, "replaced")
	dlvUnread(t, f, "after the answer", 1)
	rr := f.read()
	if len(rr.Answers) != 1 || rr.Answers[0].ID != q || rr.Answers[0].By != "cc" || rr.Answers[0].Answer == nil || rr.Answers[0].Answer.Text != "yes, carefully" {
		t.Fatalf("the holder now reads %+v, want the answer to the question cc asked", rr.Answers)
	}
	if dlvQuestionThere(t, f.e, q) {
		t.Fatalf("the question is kept after the worktree's holder read its answer")
	}
}

// ---- questions ----

func TestDeliveryAskValidation(t *testing.T) {
	f := dlvSetup(t, nil)
	e := f.e
	refused := []struct {
		what string
		in   AskInput
	}{
		{"no question", AskInput{Question: "  ", Options: dlvOptions("a", "b")}},
		{"one with 1 option", AskInput{Question: "q", Options: dlvOptions("a")}},
		{"one with 0 options", AskInput{Question: "q"}},
		{"one with 5 options", AskInput{Question: "q", Options: dlvOptions("a", "b", "c", "d", "e")}},
		{"several with 1 option", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a")}},
		{"several with 9 options", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c", "d", "e", "f", "g", "h", "i")}},
		{"several least > most", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c"), Least: 3, Most: 2}},
		{"several most > options", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c"), Least: 1, Most: 4}},
		{"several least > options", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c"), Least: 4}},
		{"several negative least", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c"), Least: -1}},
		{"unknown choose", AskInput{Question: "q", Choose: "many", Options: dlvOptions("a", "b")}},
		{"empty label", AskInput{Question: "q", Options: []Option{{Label: "a"}, {Label: "  ", Detail: "x"}}}},
	}
	for _, c := range refused {
		_, err := e.Ask(f.agent, c.in)
		dlvWantStatus(t, c.what, err, http.StatusBadRequest)
	}
	if inbox, _ := e.Inbox(); len(inbox) != 0 {
		t.Fatalf("refused questions entered the inbox: %d entries", len(inbox))
	}

	accepted := []struct {
		what string
		in   AskInput
		keys string
	}{
		{"one with 2", AskInput{Question: "q", Options: dlvOptions("a", "b")}, "AB"},
		{"one with 4, own keys ignored", AskInput{Question: "q", Options: []Option{{Key: "Z", Label: "a", Detail: "x"}, {Key: "Y", Label: "b", Detail: "x"}, {Label: "c", Detail: "x"}, {Label: "d", Detail: "x"}}}, "ABCD"},
		{"several with 2", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b")}, "AB"},
		{"several with 8, 2..5", AskInput{Question: "q", Choose: "several", Options: dlvOptions("a", "b", "c", "d", "e", "f", "g", "h"), Least: 2, Most: 5}, "ABCDEFGH"},
	}
	for _, c := range accepted {
		q, err := e.Ask(f.agent, c.in)
		if err != nil {
			t.Fatalf("%s: refused: %v", c.what, err)
		}
		var keys string
		for _, o := range q.Options {
			keys += o.Key
		}
		if keys != c.keys {
			t.Fatalf("%s: keys %q, want %q", c.what, keys, c.keys)
		}
		if q.By != "cc" || q.Project != "demo" || q.Answer != nil {
			t.Fatalf("%s: question %+v", c.what, q)
		}
		want := c.in.Choose
		if want == "" {
			want = "one"
		}
		if q.Choose != want {
			t.Fatalf("%s: choose %q, want %q", c.what, q.Choose, want)
		}
	}
	inbox, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	if len(inbox) != len(accepted) {
		t.Fatalf("inbox holds %d entries, want %d questions", len(inbox), len(accepted))
	}
}

func TestDeliveryAnswerValidation(t *testing.T) {
	f := dlvSetup(t, nil)
	e := f.e
	one, err := e.Ask(f.agent, AskInput{Question: "Pick one", Options: dlvOptions("a", "b", "c")})
	if err != nil {
		t.Fatal(err)
	}
	sev, err := e.Ask(f.agent, AskInput{Question: "Pick 2 to 3", Choose: "several", Options: dlvOptions("a", "b", "c", "d"), Least: 2, Most: 3})
	if err != nil {
		t.Fatal(err)
	}
	open, err := e.Ask(f.agent, AskInput{Question: "Pick any", Choose: "several", Options: dlvOptions("a", "b", "c")})
	if err != nil {
		t.Fatal(err)
	}

	refused := []struct {
		what string
		id   int64
		opts []string
		text string
	}{
		{"neither options nor text", one.ID, nil, ""},
		{"blank text only", one.ID, []string{}, "   "},
		{"unknown key", one.ID, []string{"D"}, ""},
		{"unknown key with a good one", sev.ID, []string{"A", "Z"}, ""},
		{"duplicate key", sev.ID, []string{"A", "A"}, ""},
		{"duplicate key in one", one.ID, []string{"B", "B"}, ""},
		{"one with two options", one.ID, []string{"A", "B"}, ""},
		{"several below least", sev.ID, []string{"A"}, ""},
		{"several above most", sev.ID, []string{"A", "B", "C", "D"}, ""},
	}
	for _, c := range refused {
		_, err := e.AnswerQuestion(c.id, c.opts, c.text)
		dlvWantStatus(t, c.what, err, http.StatusBadRequest)
	}
	_, err = e.AnswerQuestion(99999, []string{"A"}, "")
	dlvWantStatus(t, "unknown question", err, http.StatusNotFound)

	// None of the refusals answered anything.
	inbox, _ := e.Inbox()
	if len(inbox) != 3 {
		t.Fatalf("inbox holds %d entries after refused answers, want 3", len(inbox))
	}

	q, err := e.AnswerQuestion(sev.ID, []string{"C", "A"}, "")
	if err != nil {
		t.Fatalf("several with 2 of 2..3: %v", err)
	}
	if q.Answer == nil || strings.Join(q.Answer.Options, "") != "AC" || strings.Join(q.Answer.Labels, ",") != "a,c" {
		t.Fatalf("answer %+v", q.Answer)
	}
	if _, err := e.AnswerQuestion(open.ID, []string{"A", "B", "C"}, ""); err != nil {
		t.Fatalf("several without most, all three chosen: %v", err)
	}
	if _, err := e.AnswerQuestion(one.ID, nil, "none of these"); err != nil {
		t.Fatalf("own words only: %v", err)
	}
	_, err = e.AnswerQuestion(one.ID, []string{"A"}, "")
	dlvWantStatus(t, "answer to an answered question", err, http.StatusConflict)

	inbox, _ = e.Inbox()
	if len(inbox) != 0 {
		t.Fatalf("answered questions still in the inbox: %d", len(inbox))
	}
}

// ---- notify ----

func TestDeliveryNotifyOneMessagePerProject(t *testing.T) {
	ch := &dlvChannel{}
	f := dlvSetup(t, dlvNotifier(ch))
	e := f.e
	o := fxOn(t, e, "other", "w1")

	dlvMarkOuter(t, f, "page-a", "page-b", "page-c")
	dlvMarkOuter(t, o, "page-x")
	if _, err := e.Ask(o.agent, AskInput{Question: "Port?", Options: dlvOptions("8080", "9090")}); err != nil {
		t.Fatal(err)
	}
	if calls, _ := ch.snapshot(); len(calls) != 0 {
		t.Fatalf("sent before the gathering ended: %q", calls)
	}
	dlvEventually(t, "two messages", 2*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) >= 2
	})
	time.Sleep(2 * dlvAfter)
	calls, sent := ch.snapshot()
	sort.Strings(sent)
	want := []string{"demo · to review: w1:page-a, w1:page-b, w1:page-c", "other · cc asks: Port? A 8080 · B 9090\nother · to review: w1:page-x"}
	if len(calls) != 2 || strings.Join(sent, "|") != strings.Join(want, "|") {
		t.Fatalf("sent %q (calls %q), want exactly %q", sent, calls, want)
	}

	// Re-marking an item that is still in the inbox is nothing new: no message.
	dlvMarkOuter(t, f, "page-a")
	time.Sleep(2 * dlvAfter)
	if calls, _ := ch.snapshot(); len(calls) != 2 {
		t.Fatalf("an item still in the inbox was told again: %q", calls)
	}

	// An item that left the inbox and comes back is new.
	if _, err := e.Comment("demo", f.item("page-b"), nil, "too dark", ""); err != nil {
		t.Fatal(err)
	}
	dlvMarkOuter(t, f, "page-b")
	dlvEventually(t, "a third message", 2*time.Second, func() bool {
		calls, _ := ch.snapshot()
		return len(calls) >= 3
	})
	time.Sleep(2 * dlvAfter)
	calls, sent = ch.snapshot()
	if len(calls) != 3 || sent[2] != "demo · to review: w1:page-b" {
		t.Fatalf("after page-b came back: %q", calls)
	}
}

func TestDeliveryNotifyLeftBeforeFiringNotCounted(t *testing.T) {
	ch := &dlvChannel{}
	f := dlvSetup(t, dlvNotifier(ch))
	e := f.e
	f.write("openspec/a.md", "a\n")
	f.write("openspec/b.md", "b\n")
	for _, name := range []string{"a.md", "b.md"} {
		if _, err := e.Review(f.agent, f.doc(name), "markdown", true, ""); err != nil {
			t.Fatal(err)
		}
	}
	dlvMarkOuter(t, f, "page-c", "page-d")
	q, err := e.Ask(f.agent, AskInput{Question: "Go?", Options: dlvOptions("yes", "no")})
	if err != nil {
		t.Fatal(err)
	}
	// Before the timer fires: a.md is approved, page-d commented, the question answered.
	if _, err := e.Approve("demo", f.doc("a.md"), f.hash("openspec/a.md")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Comment("demo", f.item("page-d"), nil, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AnswerQuestion(q.ID, []string{"A"}, ""); err != nil {
		t.Fatal(err)
	}
	dlvEventually(t, "one message", 2*time.Second, func() bool {
		calls, _ := ch.snapshot()
		return len(calls) >= 1
	})
	time.Sleep(2 * dlvAfter)
	calls, _ := ch.snapshot()
	if want := "demo · to review: " + f.doc("b.md") + ", " + f.item("page-c"); len(calls) != 1 || calls[0] != want {
		t.Fatalf("sent %q, want exactly [%q]", calls, want)
	}
}

func TestDeliveryNotifyNothingLeftNothingSent(t *testing.T) {
	ch := &dlvChannel{}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a")
	if _, err := f.e.Approve("demo", f.item("page-a"), ""); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3 * dlvAfter)
	if calls, _ := ch.snapshot(); len(calls) != 0 {
		t.Fatalf("sent %q for an inbox that emptied before the message", calls)
	}
}

func TestDeliveryNotifyFailedSendKeepsPending(t *testing.T) {
	ch := &dlvChannel{fail: 1}
	f := dlvSetup(t, dlvNotifier(ch))
	dlvMarkOuter(t, f, "page-a", "page-b", "page-c")
	dlvEventually(t, "the first, failing send", 2*time.Second, func() bool {
		calls, _ := ch.snapshot()
		return len(calls) >= 1
	})
	time.Sleep(50 * time.Millisecond)
	calls, sent := ch.snapshot()
	if len(calls) != 1 || len(sent) != 0 || calls[0] != "demo · to review: w1:page-a, w1:page-b, w1:page-c" {
		t.Fatalf("first gathering: calls %q, sent %q", calls, sent)
	}
	// What was not told leaves with the next gathering.
	dlvMarkOuter(t, f, "page-d")
	dlvEventually(t, "the second send", 2*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) >= 1
	})
	time.Sleep(2 * dlvAfter)
	calls, sent = ch.snapshot()
	if len(calls) != 2 || len(sent) != 1 || sent[0] != "demo · to review: w1:page-a, w1:page-b, w1:page-c, w1:page-d" {
		t.Fatalf("after the failure: calls %q, sent %q, want one send of 4 items", calls, sent)
	}
}

func TestDeliveryNotifyMessageWording(t *testing.T) {
	items := func(n int) []string {
		var out []string
		for i := 0; i < n; i++ {
			out = append(out, itemKey("p", "w1:openspec/"+string(rune('a'+i))+".md"))
		}
		return out
	}
	qs := func(n int) []string {
		var out []string
		for i := 0; i < n; i++ {
			out = append(out, questionKey(int64(i+1)))
		}
		return out
	}
	cases := []struct {
		project string
		keys    []string
		want    string
	}{
		{"demo", items(1), "demo: 1 item needs review"},
		{"demo", items(3), "demo: 3 items need review"},
		{"demo", qs(1), "demo: 1 question"},
		{"demo", qs(2), "demo: 2 questions"},
		{"vggt_any", append(items(3), qs(1)...), "vggt_any: 3 items need review, 1 question"},
		{"x", append(qs(2), items(1)...), "x: 1 item needs review, 2 questions"},
	}
	for _, c := range cases {
		if got := Message(c.project, c.keys); got != c.want {
			t.Errorf("Message(%s, %d keys) = %q, want %q", c.project, len(c.keys), got, c.want)
		}
	}
}
