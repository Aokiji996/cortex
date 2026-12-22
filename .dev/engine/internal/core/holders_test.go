package core

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Holders: one agent holds a worktree, taken with take and replaceable; what master sends goes to
// the holder and is kept until the holder's read.

// hdSend is master's Send of one comment on a file of the worktree.
func hdSend(f *fx, rel, text string) {
	f.t.Helper()
	f.send(SendIn{Rounds: []RoundIn{f.round(rel, text)}})
}

// hdDoc writes a document of the worktree and lets the hub see it.
func hdDoc(f *fx, rel, content string) {
	f.t.Helper()
	f.write(rel, content)
	f.look()
}

// hdAsk asks a question from the worktree and answers its id.
func hdAsk(f *fx, question string) int64 {
	f.t.Helper()
	q, err := f.e.Ask(f.agent, AskInput{Question: question, Options: dlvOptions("a", "b")})
	if err != nil {
		f.t.Fatalf("ask: %v", err)
	}
	return q.ID
}

func TestTakeFindsTheWorktreeOfAFolder(t *testing.T) {
	e := fxOpen(t, Config{})
	p := fxProject(t, e, "demo")
	dir := fxWorktree(t, p, "add-head")
	sub := filepath.Join(dir, "src", "deep")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	r, err := e.Take("cx", TakeIn{Dir: sub, Terminal: "term_1"})
	if err != nil {
		t.Fatal(err)
	}
	real, _ := filepath.EvalSymlinks(dir)
	if r.Agent != "demo/add-head~1" || r.Project != "demo" || r.Worktree != "add-head" || r.Path != real || r.Repo != p.Repo || r.Replaced != nil || r.Unread != 0 || r.Next == "" {
		t.Fatalf("take answers %+v", r)
	}
	// The answer as an agent reads it.
	b, _ := json.Marshal(r)
	var m map[string]any
	json.Unmarshal(b, &m)
	for _, k := range []string{"agent", "project", "worktree", "path", "repo", "replaced", "unread", "next"} {
		if _, ok := m[k]; !ok {
			t.Errorf("take's answer has no %q: %s", k, b)
		}
	}
	if m["replaced"] != nil {
		t.Errorf("replaced is %v, want null when nobody held the worktree", m["replaced"])
	}
	// The holder is listed with the worktree.
	list, err := e.Worktrees("demo")
	if err != nil || len(list) != 1 {
		t.Fatalf("Worktrees: %+v, %v", list, err)
	}
	h := list[0].Holder
	if h == nil || h.Client != "cx" || h.Terminal != "term_1" || h.Gen != 1 {
		t.Fatalf("the holder is %+v", h)
	}
	if _, err := time.Parse(storeTime, h.Since); err != nil {
		t.Errorf("since %q is no time of the store's: %v", h.Since, err)
	}
	// A folder reached through a link is the worktree it leads to.
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	r2, err := e.Take("cx", TakeIn{Dir: link, Agent: r.Agent})
	if err != nil || r2.Agent != r.Agent {
		t.Fatalf("a take through a link: %+v, %v", r2, err)
	}
}

func TestTakeRefusals(t *testing.T) {
	e := fxOpen(t, Config{})
	p := fxProject(t, e, "demo")
	dir := fxWorktree(t, p, "w1")
	_, err := e.Take("cc", TakeIn{Dir: p.Repo})
	addWantWords(t, "a take in the main checkout", err, 400, "main checkout", "worktree")
	_, err = e.Take("cc", TakeIn{Dir: filepath.Join(p.Repo, "openspec")})
	addWantWords(t, "a take inside the main checkout", err, 400, "main checkout")
	_, err = e.Take("cc", TakeIn{Dir: t.TempDir()})
	addWantWords(t, "a take in no project", err, 404, "no worktree of a project", "demo")
	_, err = e.Take("cc", TakeIn{Dir: "relative/path"})
	addWantWords(t, "a take with a path that is not full", err, 400, "full path")
	_, err = e.Take("cc", TakeIn{})
	addWantWords(t, "a take with no folder", err, 400, "dir")
	_, err = e.Take("gpt", TakeIn{Dir: dir})
	addWantWords(t, "a take of no type", err, 400, "cc", "cx", "ag")
	if n := rvCount(t, e, `SELECT count(*) FROM holders`); n != 0 {
		t.Fatalf("%d holders after refused takes, want none", n)
	}
}

func TestTakeAgainChangesNothing(t *testing.T) {
	f := newFx(t)
	if f.agent != "demo/w1~1" {
		t.Fatalf("the first holder is %s", f.agent)
	}
	since := f.state().Holder.Since
	evs := addEvents(t, f.e)
	r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent})
	if err != nil || r.Agent != f.agent || r.Replaced != nil {
		t.Fatalf("taking again what the id holds: %+v, %v", r, err)
	}
	h := f.state().Holder
	if h.Gen != 1 || h.Since != since || h.Client != "cc" || h.Terminal != "" {
		t.Fatalf("the holder changed: %+v", h)
	}
	if fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("a take that changes nothing told worktrees.changed")
	}
	// The holder stays; only a terminal it names now is kept, so that the wake finds it there.
	r, err = f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent, Terminal: "term_other"})
	if err != nil || r.Agent != f.agent || r.Replaced != nil {
		t.Fatalf("taking again from another terminal: %+v, %v", r, err)
	}
	if h := f.state().Holder; h.Gen != 1 || h.Since != since || h.Terminal != "term_other" {
		t.Fatalf("the holder after a take from another terminal: %+v", h)
	}
	if !fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("the holder's terminal changed and worktrees.changed was not told")
	}
	if r, err := f.e.Take("cc", TakeIn{Dir: f.dir, Agent: f.agent}); err != nil || r.Agent != f.agent || f.state().Holder.Terminal != "term_other" {
		t.Fatalf("a take that names no terminal took the terminal away: %+v, %v", r, err)
	}
	// The same id from another type is another agent: it replaces.
	r, err = f.e.Take("cx", TakeIn{Dir: f.dir, Agent: f.agent})
	if err != nil || r.Agent != "demo/w1~2" || r.Replaced == nil || r.Replaced.Client != "cc" || r.Replaced.Since != since {
		t.Fatalf("a take by another type with the holder's id: %+v, %v", r, err)
	}
	// A take that names no id replaces too, also from the holder's own type.
	r, err = f.e.Take("cx", TakeIn{Dir: f.dir})
	if err != nil || r.Agent != "demo/w1~3" || r.Replaced == nil || r.Replaced.Client != "cx" {
		t.Fatalf("a take with no id: %+v, %v", r, err)
	}
}

func TestReplacedHolderIsRefused(t *testing.T) {
	f := newFx(t)
	hdDoc(f, "openspec/a.md", "# a\n")
	old := f.agent
	evs := addEvents(t, f.e)
	r := f.take("cx")
	if r.Agent != "demo/w1~2" || r.Replaced == nil || r.Replaced.Client != "cc" {
		t.Fatalf("the take that replaces answers %+v", r)
	}
	if !fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("a holder changed and worktrees.changed was not told")
	}
	since := f.state().Holder.Since
	want := func(what string, err error) {
		t.Helper()
		rvRefusal(t, what, err, 409, "replaced")
		addWantWords(t, what, err, 409, "cx", since, "demo/w1")
	}
	_, err := f.e.Read(context.Background(), old)
	want("read with the old id", err)
	_, err = f.e.Review(old, "openspec/a.md", "", true, "")
	want("review with the old id", err)
	_, err = f.e.Ask(old, AskInput{Question: "q?", Options: dlvOptions("a", "b")})
	want("ask with the old id", err)
	_, err = f.e.Done(old, "done")
	want("done with the old id", err)
	_, err = f.e.Settle(old, "openspec/a.md", "")
	want("settle with the old id", err)
	want("Holds with the old id", f.e.Holds("cc", old))
	// The new holder is not refused; an id of no holder is not found; the holder's id from
	// another type is refused.
	if _, err := f.e.Review(r.Agent, "openspec/a.md", "", true, ""); err != nil {
		t.Fatalf("the new holder is refused: %v", err)
	}
	if err := f.e.Holds("cx", r.Agent); err != nil {
		t.Fatalf("Holds for the holder: %v", err)
	}
	dlvWantStatus(t, "an id of a later holder", f.e.Holds("cx", "demo/w1~9"), 404)
	dlvWantStatus(t, "an id of a worktree nobody holds", f.e.Holds("cx", "demo/other~1"), 404)
	dlvWantStatus(t, "an id that is none", f.e.Holds("cx", "demo"), 400)
	dlvWantStatus(t, "the holder's id from another type", f.e.Holds("ag", r.Agent), 409)
}

func TestNewHolderIsToldWhatIsStillOpen(t *testing.T) {
	f := newFx(t)
	hdDoc(f, "openspec/commented.md", "# commented\n")
	hdDoc(f, "openspec/noted.md", "# noted\n")
	hdDoc(f, "openspec/plain.md", "# plain\n")
	q1 := hdAsk(f, "read by the old holder?")
	q2 := hdAsk(f, "not read by the old holder?")
	f.approve("openspec/noted.md", "fix the title")
	f.approve("openspec/plain.md")
	f.send(SendIn{Rounds: []RoundIn{f.round("openspec/commented.md", "say more")},
		Answers: []AnswerIn{{Question: q1, Text: "yes"}}})
	if u := f.state(); u.Unread != 4 || u.UnreadSince == "" {
		t.Fatalf("after the Send %d things are unread since %q, want 4 (a comment, two approvals, an answer)", u.Unread, u.UnreadSince)
	}
	got := f.read()
	if len(got.Comments) != 1 || len(got.Approved) != 2 || len(got.Answers) != 1 {
		t.Fatalf("the first holder reads %d items with comments, %d approvals, %d answers, want 1, 2, 1", len(got.Comments), len(got.Approved), len(got.Answers))
	}
	if u := f.state(); u.Unread != 0 || u.UnreadSince != "" {
		t.Fatalf("after the read %d things are unread since %q, want none", u.Unread, u.UnreadSince)
	}
	// An answer that arrives now is not read by the old holder.
	if _, err := f.e.AnswerQuestion(q2, nil, "no"); err != nil {
		t.Fatal(err)
	}
	// The new holder: the comment still on the item, the approval whose note still waits and the
	// answer not read count as unread again; the approval with no note, read once, does not.
	r := f.take("cx")
	if r.Unread != 3 {
		t.Fatalf("the new holder is told of %d things, want 3: %+v", r.Unread, r)
	}
	// Unread since master sent the oldest of it, whoever held the worktree then.
	if u := f.state(); u.Unread != 3 || u.UnreadSince == "" || u.UnreadSince >= u.Holder.Since {
		t.Fatalf("the worktree lists %d unread since %q, want 3 since before the take at %q", u.Unread, u.UnreadSince, u.Holder.Since)
	}
	f.agent = r.Agent
	got = f.read()
	if len(got.Comments) != 1 || got.Comments[0].Item != "w1:openspec/commented.md" || len(got.Comments[0].Comments) != 1 || got.Comments[0].Comments[0].Text != "say more" {
		t.Errorf("the new holder's comments: %+v", got.Comments)
	}
	if len(got.Approved) != 1 || got.Approved[0].Item != "w1:openspec/noted.md" || got.Approved[0].Note != "fix the title" {
		t.Errorf("the new holder's approvals: %+v", got.Approved)
	}
	if len(got.Answers) != 1 || got.Answers[0].ID != q2 {
		t.Errorf("the new holder's answers: %+v", got.Answers)
	}
	// A note that was settled waits no more: the next holder is not told of it.
	f.write("openspec/noted.md", "# noted, fixed\n")
	if _, err := f.e.Settle(f.agent, "openspec/noted.md", ""); err != nil {
		t.Fatal(err)
	}
	if r := f.take("ag"); r.Unread != 1 {
		t.Fatalf("after the note was settled the next holder is told of %d things, want 1 (the comment)", r.Unread)
	}
}

func TestReadMarksEverythingReadTogether(t *testing.T) {
	f := newFx(t)
	hdDoc(f, "openspec/a.md", "# a\n")
	hdDoc(f, "openspec/b.md", "# b\n")
	q := hdAsk(f, "which?")
	f.approve("openspec/b.md")
	f.send(SendIn{Rounds: []RoundIn{f.round("openspec/a.md", "one")}, Answers: []AnswerIn{{Question: q, Text: "this"}}})
	// items marks nothing read.
	st, err := f.e.Stand(StandIn{Agent: f.agent})
	if err != nil || len(st.Items) != 2 {
		t.Fatalf("items: %+v, %v", st, err)
	}
	for _, it := range st.Items {
		for _, c := range it.Comments {
			if c.Read {
				t.Errorf("items shows the comment on %s as read before any read", it.Item)
			}
		}
	}
	if u := f.state().Unread; u != 3 {
		t.Fatalf("%d unread after items, want 3", u)
	}
	// A caller that went away reads nothing and marks nothing.
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := f.e.Read(gone, f.agent); err == nil {
		t.Fatalf("a read whose caller went away answered")
	}
	if u := f.state().Unread; u != 3 {
		t.Fatalf("%d unread after a read whose caller went away, want 3", u)
	}
	// A read that cannot write marks nothing: all of it is read again.
	if _, err := f.e.db.Exec(`CREATE TRIGGER hd_fail BEFORE DELETE ON questions BEGIN SELECT RAISE(ABORT, 'no'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := f.e.Read(context.Background(), f.agent); err == nil {
		t.Fatalf("a read that could not drop the answer answered")
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM comments WHERE read = 1`) + rvCount(t, f.e, `SELECT count(*) FROM reviews WHERE news = 0 AND state = 'approved'`); n != 0 {
		t.Fatalf("a read that failed marked %d things read", n)
	}
	if _, err := f.e.db.Exec(`DROP TRIGGER hd_fail`); err != nil {
		t.Fatal(err)
	}
	evs := addEvents(t, f.e)
	got := f.read()
	if len(got.Comments) != 1 || len(got.Approved) != 1 || len(got.Answers) != 1 || got.Answers[0].Answer == nil || got.Answers[0].Answer.Text != "this" {
		t.Fatalf("the read brings %+v", got)
	}
	if got.Comments[0].Base != "" || got.Comments[0].Kind != "markdown" || got.Comments[0].State != "commented" {
		t.Errorf("the commented item reads %+v", got.Comments[0])
	}
	if !fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("what the holder has not read changed and worktrees.changed was not told")
	}
	// Read once: nothing is brought again, the answered question is dropped, and items still
	// shows the comment, as read.
	again := f.read()
	if len(again.Comments)+len(again.Approved)+len(again.Answers) != 0 {
		t.Fatalf("a second read brings %+v", again)
	}
	if n := rvCount(t, f.e, `SELECT count(*) FROM questions`); n != 0 {
		t.Errorf("%d questions stay after the answer was read, want none", n)
	}
	it := f.get("w1:openspec/a.md")
	if it == nil || len(it.Comments) != 1 || !it.Comments[0].Read {
		t.Errorf("items shows the read comment as %+v", it)
	}
}

func TestWorktreeWithNoHolderKeepsWhatWasSent(t *testing.T) {
	e := fxOpen(t, Config{})
	p := fxProject(t, e, "demo")
	f := &fx{t: t, e: e, p: p, wt: "w1", checker: "cx"}
	f.dir = fxWorktree(t, p, "w1")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdDoc(f, "openspec/b.md", "# b\n")
	f.approve("openspec/b.md", "a small thing")
	hdSend(f, "openspec/a.md", "nobody is here yet")
	st := f.state()
	if st.Holder != nil || st.Unread != 2 || st.UnreadSince == "" || st.Commented != 1 || st.Approved != 1 {
		t.Fatalf("the worktree with no holder: %+v", st)
	}
	if _, err := time.Parse(storeTime, st.UnreadSince); err != nil {
		t.Errorf("unread_since %q is no time of the store's", st.UnreadSince)
	}
	// It is kept over a restart of nothing but time: the holder that comes is told and reads it.
	r := f.take("cc")
	if r.Unread != 2 || r.Replaced != nil {
		t.Fatalf("the first holder is told %+v, want 2 unread", r)
	}
	f.agent = r.Agent
	got := f.read()
	if len(got.Comments) != 1 || got.Comments[0].Comments[0].Text != "nobody is here yet" || len(got.Approved) != 1 || got.Approved[0].Note != "a small thing" {
		t.Fatalf("the first holder reads %+v", got)
	}
}

func TestCheckCountsOnlyFromAnotherType(t *testing.T) {
	f := newFx(t)
	f.write("src/loss.py", "x = 1\n")
	f.write("openspec/experiments/run-1.md", "# run 1\n")
	f.write("openspec/specs/method/spec.md", "# spec\n")
	f.look()
	one := func(rel string) []CheckIn { return []CheckIn{{Item: rel, Hash: f.hash(rel)}} }
	// Refused from the holder's own type, for a worktree nobody holds and for one that is none.
	_, err := f.e.Check("cc", "demo", "w1", one("src/loss.py"))
	addWantWords(t, "a check from the holder's type", err, 409, "cc holds w1", "another type")
	fxWorktree(t, f.p, "empty")
	f.look()
	_, err = f.e.Check("cx", "demo", "empty", one("src/loss.py"))
	addWantWords(t, "a check of a worktree nobody holds", err, 409, "nobody holds empty")
	_, err = f.e.Check("cx", "demo", "nope", one("src/loss.py"))
	addWantWords(t, "a check of no worktree", err, 404, "nope", "w1")
	_, err = f.e.Check("cx", "nope", "w1", one("src/loss.py"))
	addWantWords(t, "a check in no project", err, 404, "demo")
	_, err = f.e.Check("cx", "demo", "w1", []CheckIn{{Item: "src/loss.py", Hash: strings.Repeat("0", 40)}})
	addWantWords(t, "a check of another hash", err, 409, "src/loss.py")
	_, err = f.e.Check("cx", "demo", "w1", []CheckIn{{Item: "empty:src/loss.py", Hash: f.hash("src/loss.py")}})
	addWantWords(t, "a check of another worktree's item", err, 400, "empty")
	// The gate: code and files under openspec/experiments/ need a standing check of another
	// type; a document does not.
	_, err = f.e.Review(f.agent, "src/loss.py", "", true, "")
	addWantWords(t, "a mark of code with no check", err, 409, "check")
	_, err = f.e.Review(f.agent, "openspec/experiments/run-1.md", "", true, "")
	addWantWords(t, "a mark of a settled experiment with no check", err, 409, "check")
	if _, err := f.e.Review(f.agent, "openspec/specs/method/spec.md", "", true, ""); err != nil {
		t.Fatalf("a document is gated: %v", err)
	}
	// Both forms of an item's name, together.
	evs := addEvents(t, f.e)
	res, err := f.e.Check("cx", "demo", "w1", []CheckIn{{Item: "src/loss.py", Hash: f.hash("src/loss.py")},
		{Item: "w1:openspec/experiments/run-1.md", Hash: f.hash("openspec/experiments/run-1.md")}})
	if err != nil || len(res.Items) != 2 {
		t.Fatalf("a check of two items: %+v, %v", res, err)
	}
	if n := len(addItemEvents(t, addDrain(evs))); n != 2 {
		t.Errorf("%d items.changed after two checks, want 2", n)
	}
	it := f.get("w1:src/loss.py")
	if it.Check == nil || it.Check.By != "cx" || it.Check.At == "" {
		t.Fatalf("the check on the item: %+v", it.Check)
	}
	for _, rel := range []string{"src/loss.py", "openspec/experiments/run-1.md"} {
		if _, err := f.e.Review(f.agent, rel, "", true, ""); err != nil {
			t.Fatalf("a mark of %s with a standing check: %v", rel, err)
		}
		if it := f.get(f.item(rel)); it.By != "cc" || !it.Marked {
			t.Fatalf("the marked item %s: by %q, marked %v, want by the holder's type", rel, it.By, it.Marked)
		}
	}
	// A check of a file that changed stands no more.
	f.write("src/loss.py", "x = 2\n")
	f.look()
	if it := f.get("w1:src/loss.py"); it.Check != nil || it.Marked {
		t.Fatalf("after the file changed: check %+v, marked %v", it.Check, it.Marked)
	}
	_, err = f.e.Review(f.agent, "src/loss.py", "", true, "")
	addWantWords(t, "a mark after the file changed", err, 409, "check")
}

func TestCheckFallsWhenTheWorktreeGoesToItsType(t *testing.T) {
	f := newFx(t)
	f.write("src/loss.py", "x = 1\n")
	f.look()
	f.check("src/loss.py")
	if it := f.get("w1:src/loss.py"); it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("the check does not stand: %+v", it.Check)
	}
	// The worktree goes to the checker's type: its check counts no more.
	evs := addEvents(t, f.e)
	r := f.take("cx")
	if it := f.get("w1:src/loss.py"); it.Check != nil {
		t.Fatalf("a check by cx stands on a worktree cx holds: %+v", it.Check)
	}
	told := false
	for _, m := range addItemEvents(t, addDrain(evs)) {
		if m["item"] == "w1:src/loss.py" {
			if rev, _ := m["review"].(map[string]any); rev != nil && rev["check"] == nil {
				told = true
			}
		}
	}
	if !told {
		t.Errorf("the item whose check fell was not told on the stream")
	}
	_, err := f.e.Review(r.Agent, "src/loss.py", "", true, "")
	addWantWords(t, "the new holder's mark on its own type's check", err, 409, "check")
	// Master is never gated: the approval goes through, and says that no check stood.
	if it := f.approve("src/loss.py"); !it.Unchecked {
		t.Fatalf("an approval with no standing check is not unchecked: %+v", it)
	}
	// A check from the type that held it before counts now, and the worktree going back makes
	// the first check count again while the file is the same.
	if _, err := f.e.Check("cc", "demo", "w1", []CheckIn{{Item: "src/loss.py", Hash: f.hash("src/loss.py")}}); err != nil {
		t.Fatalf("a check from the type that no longer holds it: %v", err)
	}
	if it := f.get("w1:src/loss.py"); it.Check == nil || it.Check.By != "cc" {
		t.Fatalf("the check by cc: %+v", it.Check)
	}
}

func TestUncheckedIsOnlyForGatedItems(t *testing.T) {
	f := newFx(t)
	f.write("src/loss.py", "x = 1\n")
	f.write("src/checked.py", "y = 1\n")
	f.write("openspec/experiments/run-1.md", "# run\n")
	f.write("openspec/specs/method/spec.md", "# spec\n")
	f.look()
	f.check("src/checked.py")
	for rel, want := range map[string]bool{"src/loss.py": true, "src/checked.py": false, "openspec/experiments/run-1.md": true, "openspec/specs/method/spec.md": false} {
		if it := f.approve(rel); it.Unchecked != want {
			t.Errorf("unchecked of %s is %v, want %v", rel, it.Unchecked, want)
		}
	}
}

func TestDoneIsPerWorktree(t *testing.T) {
	f := newFx(t)
	g := fxOn(t, f.e, "demo", "w2")
	hdDoc(g, "openspec/other.md", "# waits in w2\n")
	hdAsk(g, "a question of w2?")
	// Nothing of w1 waits: w2's item and question do not hold its done back.
	n, err := f.e.Done(f.agent, "the head is added")
	if err != nil {
		t.Fatalf("done in w1 while w2 waits: %v", err)
	}
	if n.Project != "demo" || n.Worktree != "w1" || n.Kind != "done" || n.Agent != "cc" || n.Text != "the head is added" {
		t.Fatalf("the notice is %+v", n)
	}
	_, err = g.e.Done(g.agent, "done too")
	addWantWords(t, "done while the worktree's own things wait", err, 409, "demo/w2", "1 item in review", "1 question not answered")
	// One stands per worktree: a new one takes the place of the worktree's notice before.
	if _, err := f.e.Done(f.agent, "and tested"); err != nil {
		t.Fatal(err)
	}
	ns := fxNotices(t, f.e)
	if len(ns) != 1 || ns[0].Text != "and tested" || ns[0].Worktree != "w1" {
		t.Fatalf("the inbox lists %+v, want the one notice of w1", ns)
	}
	// The worktree's page holds its notice.
	page, err := f.e.Worktree("demo", "w1")
	if err != nil || len(page.Notices) != 1 || page.Notices[0].ID != ns[0].ID {
		t.Fatalf("the worktree's page: %+v, %v", page, err)
	}
	// An approval that waits for master's Send does not hold a done back.
	hdDoc(f, "openspec/held.md", "# held\n")
	_, err = f.e.Done(f.agent, "not yet")
	dlvWantStatus(t, "done while an item waits", err, 409)
	f.approve("openspec/held.md")
	if _, err := f.e.Done(f.agent, "with an approval held"); err != nil {
		t.Fatalf("done while an approval waits for the Send: %v", err)
	}
	_, err = f.e.Done(f.agent, strings.Repeat("x", 1001))
	dlvWantStatus(t, "a done text that is too long", err, 400)
}

func TestSettledWorktreeIsToldToItsHolder(t *testing.T) {
	f := newFx(t)
	hdDoc(f, "openspec/a.md", "# a\n")
	hdDoc(f, "openspec/b.md", "# b\n")
	if f.state().Settled {
		t.Fatalf("a worktree whose items wait is settled")
	}
	f.approve("openspec/a.md")
	f.approve("openspec/b.md", "a note")
	if f.state().Settled {
		t.Fatalf("a worktree whose approvals wait for the Send is settled")
	}
	evs := addEvents(t, f.e)
	f.send(SendIn{})
	if !fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("a Send changed held and unread and worktrees.changed was not told")
	}
	if f.state().Settled {
		t.Fatalf("a worktree whose note waits is settled")
	}
	if got := f.read(); got.Settled {
		t.Fatalf("read says settled while a note waits")
	}
	f.write("openspec/b.md", "# b, noted\n")
	evs = addEvents(t, f.e)
	if _, err := f.e.Settle(f.agent, "openspec/b.md", ""); err != nil {
		t.Fatal(err)
	}
	if !fxNamed(addDrain(evs), "worktrees.changed") {
		t.Errorf("the worktree became settled and worktrees.changed was not told")
	}
	if !f.state().Settled {
		t.Fatalf("a worktree with every item approved and sent, no comments and no note is not settled")
	}
	got := f.read()
	if !got.Settled || !strings.Contains(got.Next, "settled") {
		t.Fatalf("read does not say the worktree is settled: %+v", got)
	}
	// A comment on an approved item: it stays approved and is settled no more.
	hdSend(f, "openspec/a.md", "one more thing")
	if st := f.state(); st.Settled || st.Approved != 2 {
		t.Fatalf("a worktree whose approved item holds a comment: %+v", st)
	}
	// A worktree with no items is not settled.
	g := fxOn(t, f.e, "demo", "w2")
	if g.state().Settled {
		t.Fatalf("a worktree with no items is settled")
	}
}

func TestWorktreesChangedIsToldWhenAnEntryChanges(t *testing.T) {
	f := newFx(t)
	evs := addEvents(t, f.e)
	told := func(what string, want bool) {
		t.Helper()
		if got := fxNamed(addDrain(evs), "worktrees.changed"); got != want {
			t.Errorf("%s: worktrees.changed told %v, want %v", what, got, want)
		}
	}
	f.look()
	told("a look that finds nothing new", false)
	hdDoc(f, "openspec/a.md", "# a\n")
	told("an item waits (waits)", true)
	f.look()
	told("a look that finds nothing new", false)
	f.approve("openspec/a.md")
	told("an approval (approved, held)", true)
	f.send(SendIn{})
	told("a Send (held, unread, settled)", true)
	f.read()
	told("the holder's read (unread)", true)
	f.read()
	told("a read that brings nothing", false)
	hdSend(f, "openspec/a.md", "more")
	told("a comment sent (unread, settled)", true)
	f.take("ag")
	told("a new holder", true)
	fxWorktree(t, f.p, "w2")
	f.look()
	told("a worktree came", true)
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", fxWorktreeDir(f.p, "w2"))
	fxGrace(f.e, 0)
	f.look()
	f.look()
	told("a worktree went", true)
}

func TestWorktreeThatGoesTakesItsHolder(t *testing.T) {
	f := newFx(t)
	hdDoc(f, "openspec/a.md", "# a\n")
	hdAsk(f, "a question?")
	hdSend(f, "openspec/a.md", "a comment")
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", f.dir)
	fxGrace(f.e, 0)
	f.look()
	f.look()
	for _, table := range []string{"holders", "reviews", "comments", "questions", "notices", "checks"} {
		if n := rvCount(t, f.e, `SELECT count(*) FROM `+table); n != 0 {
			t.Errorf("%d rows stay in %s after the worktree went", n, table)
		}
	}
	_, err := f.e.Read(context.Background(), f.agent)
	dlvWantStatus(t, "a read for a worktree that is gone", err, 404)
	// A worktree made again under the name counts its holders on while the hub runs: the id of
	// before names no later holder.
	rvGit(t, f.p.Repo, "worktree", "add", "-q", f.dir, "wt-w1")
	f.look()
	if r := f.take("cc"); r.Agent != "demo/w1~2" || r.Replaced != nil || r.Unread != 0 {
		t.Fatalf("the first holder of the worktree made again: %+v, want demo/w1~2 with nobody replaced", r)
	}
	_, err = f.e.Read(context.Background(), f.agent)
	rvRefusal(t, "a read with the id of the worktree that went", err, 409, "replaced")
}

func TestItemsOfAProjectAWorktreeOrAnAgent(t *testing.T) {
	f := newFx(t)
	g := fxOn(t, f.e, "demo", "w2")
	hdDoc(f, "openspec/a.md", "# a\n")
	f.write("src/x.py", "x = 1\n")
	f.look()
	hdDoc(g, "openspec/b.md", "# b\n")
	count := func(in StandIn) int {
		t.Helper()
		r, err := f.e.Stand(in)
		if err != nil {
			t.Fatalf("items %+v: %v", in, err)
		}
		if len(r.Worktrees) != 2 {
			t.Fatalf("items %+v lists %d worktrees, want the project's 2", in, len(r.Worktrees))
		}
		return len(r.Items)
	}
	if n := count(StandIn{Project: "demo"}); n != 3 {
		t.Errorf("items of the project: %d, want 3", n)
	}
	if n := count(StandIn{Project: "demo", Worktree: "w2"}); n != 1 {
		t.Errorf("items of w2: %d, want 1", n)
	}
	if n := count(StandIn{Agent: f.agent}); n != 2 {
		t.Errorf("items by the agent of w1: %d, want its worktree's 2", n)
	}
	if n := count(StandIn{Agent: f.agent, Kind: "code"}); n != 1 {
		t.Errorf("items of kind code by the agent of w1: %d, want 1", n)
	}
	if n := count(StandIn{Project: "demo", Kind: "docs", State: "needs_review"}); n != 2 {
		t.Errorf("document items that wait: %d, want 2", n)
	}
	_, err := f.e.Stand(StandIn{})
	dlvWantStatus(t, "items of nothing", err, 400)
	_, err = f.e.Stand(StandIn{Project: "nope"})
	addWantWords(t, "items of no project", err, 404, "demo")
	_, err = f.e.Stand(StandIn{Project: "demo", Worktree: "nope"})
	addWantWords(t, "items of no worktree", err, 404, "w1", "w2")
	_, err = f.e.Stand(StandIn{Project: "demo", State: "open"})
	dlvWantStatus(t, "items of no state", err, 400)
	// An agent's items are its own worktree's alone.
	_, err = f.e.Review(f.agent, "w2:openspec/b.md", "", true, "")
	addWantWords(t, "a mark on another worktree's item", err, 400, "w2", "w1")
}

func TestWorktreePage(t *testing.T) {
	f := newFx(t)
	g := f.other("w2")
	hdDoc(f, "openspec/a.md", "# a\n")
	hdDoc(g, "openspec/b.md", "# b\n")
	open := hdAsk(f, "still open?")
	answered := hdAsk(f, "answered, not read?")
	read := hdAsk(f, "answered and read?")
	if _, err := f.e.AnswerQuestion(read, nil, "yes"); err != nil {
		t.Fatal(err)
	}
	f.read()
	if _, err := f.e.AnswerQuestion(answered, nil, "no"); err != nil {
		t.Fatal(err)
	}
	_, err := f.e.AnswerQuestion(answered, nil, "again")
	rvRefusal(t, "an answer to an answered question", err, 409, "conflict")
	page, err := f.e.Worktree("demo", "w1")
	if err != nil {
		t.Fatal(err)
	}
	if page.Project != "demo" || page.Worktree.Name != "w1" || page.Worktree.Waits != 1 || page.Worktree.Unread != 1 || page.Worktree.Holder == nil {
		t.Errorf("the page's worktree: %+v", page)
	}
	if len(page.Items) != 1 || page.Items[0].Item != "w1:openspec/a.md" {
		t.Errorf("the page's items: %+v", page.Items)
	}
	// Its questions not yet dropped: the one not answered, and the one whose answer is not read.
	if len(page.Questions) != 2 || page.Questions[0].ID != open || page.Questions[0].Answer != nil ||
		page.Questions[1].ID != answered || page.Questions[1].Answer == nil || page.Questions[1].AnsweredAt == "" {
		t.Errorf("the page's questions: %+v", page.Questions)
	}
	if len(page.Notices) != 0 {
		t.Errorf("the page's notices: %+v", page.Notices)
	}
	// As the page reads it.
	b, _ := json.Marshal(page)
	var m map[string]json.RawMessage
	json.Unmarshal(b, &m)
	for _, k := range []string{"project", "worktree", "items", "questions", "notices"} {
		if _, ok := m[k]; !ok {
			t.Errorf("the page has no %q: %s", k, b)
		}
	}
	var row map[string]any
	json.Unmarshal(m["worktree"], &row)
	for _, k := range []string{"name", "path", "branch", "head", "holder", "openspec", "waits", "commented", "approved", "held", "unread", "unread_since", "settled"} {
		if _, ok := row[k]; !ok {
			t.Errorf("the worktree's row has no %q: %s", k, m["worktree"])
		}
	}
	_, err = f.e.Worktree("demo", "nope")
	addWantWords(t, "the page of no worktree", err, 404, "w1", "w2")
	_, err = f.e.Worktree("demo", "no name")
	addWantWords(t, "the page of a name that is none", err, 400, "w1", "w2")
	// A project that is gone lists no worktrees, and has no page.
	if err := os.Rename(f.p.Repo, f.p.Repo+".aside"); err != nil {
		t.Fatal(err)
	}
	f.look()
	list, err := f.e.Worktrees("demo")
	if err != nil || list == nil || len(list) != 0 {
		t.Fatalf("the worktrees of a project that is gone: %+v, %v, want an empty list", list, err)
	}
	if b, _ := json.Marshal(list); string(b) != "[]" {
		t.Errorf("the empty list writes as %s", b)
	}
	_, err = f.e.Worktree("demo", "w1")
	dlvWantStatus(t, "the page of a worktree of a project that is gone", err, 404)
}

// A Send of one worktree carries that worktree's answers alone, as its comments and approvals.
func TestSendOfAWorktreeCarriesItsAnswersAlone(t *testing.T) {
	f := newFx(t)
	g := f.other("w2")
	own := hdAsk(f, "a question of w1?")
	other := hdAsk(g, "a question of w2?")
	_, err := f.e.Send("demo", SendIn{Worktree: "w1", Answers: []AnswerIn{{Question: own, Text: "yes"}, {Question: other, Text: "no"}}})
	addWantWords(t, "a Send of w1 with an answer for w2", err, 400, "was asked from worktree w2, not w1")
	if f.state().Unread != 0 || g.state().Unread != 0 {
		t.Fatalf("a refused Send gave something to read: w1 %d, w2 %d", f.state().Unread, g.state().Unread)
	}
	f.send(SendIn{Worktree: "w1", Answers: []AnswerIn{{Question: own, Text: "yes"}}})
	if f.state().Unread != 1 || g.state().Unread != 0 {
		t.Fatalf("after the Send of w1: w1 %d unread, w2 %d, want 1 and 0", f.state().Unread, g.state().Unread)
	}
}
