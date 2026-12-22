package core

// Tests of every changed file waiting (watch.go): the hub lists every file of every worktree
// that differs from what it is compared with (what master last approved of it, else the file at
// the merge base with the main checkout), whether or not an agent marked it. Every top-level
// helper starts with wt. The hub's own tick never fires: each test makes every look itself.

import (
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// wtOpen makes project wp with its worktree w1 on a hub that tells Notify n; master is away,
// so that Notify is told.
func wtOpen(t *testing.T, n *Notifier) *fx {
	t.Helper()
	e := fxOpen(t, Config{Notify: n})
	if n != nil {
		if _, err := e.SetAway(true); err != nil {
			t.Fatalf("SetAway: %v", err)
		}
	}
	return fxOn(t, e, "wp", "w1")
}

// wtWant fails the test unless the item stands as said.
func wtWant(t *testing.T, it *Item, what, state, last string) {
	t.Helper()
	if it == nil {
		t.Fatalf("%s: the item is not in review", what)
	}
	if it.State != state || it.Last != last {
		t.Fatalf("%s: %s is %s (last %q), want %s (last %q)", what, it.Item, it.State, it.Last, state, last)
	}
}

// wtApprove is master's approval of an item as the hash master was shown ("gone" for a deletion),
// with a note or without.
func wtApprove(t *testing.T, f *fx, item, hash string, note ...string) {
	t.Helper()
	in := ApproveIn{Item: item, Hash: hash}
	if len(note) > 0 {
		in.Note = &note[0]
	}
	if _, err := f.e.ApproveOne(f.p.ID, in); err != nil {
		t.Fatalf("approve %s: %v", item, err)
	}
}

func wtPending(n *Notifier, key string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	_, ok := n.pending[key]
	return ok
}

// wtRemove deletes a file of the worktree.
func wtRemove(t *testing.T, f *fx, rel string) {
	t.Helper()
	if err := os.Remove(filepath.Join(f.dir, filepath.FromSlash(rel))); err != nil {
		t.Fatal(err)
	}
}

// wtHeld answers how many approvals of the fixture's project wait for master's Send.
func wtHeld(t *testing.T, f *fx) int {
	t.Helper()
	return fxFind(t, f.e, f.p.ID).Held
}

// wtState answers the fixture's worktree as the worktrees request answers it.
func wtState(t *testing.T, f *fx) WorktreeState {
	t.Helper()
	ws, err := f.e.Worktrees(f.p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ws) != 1 || ws[0].Name != f.wt {
		t.Fatalf("the worktrees are %+v, want %s alone", ws, f.wt)
	}
	return ws[0]
}

func TestChangedDocWaitsUnmarked(t *testing.T) {
	n := NewNotifier(time.Hour, &dlvChannel{}, nil)
	f := wtOpen(t, n)
	const rel = "openspec/changes/depth/proposal.md"
	f.write(rel, "# Proposal\n")
	f.merge()
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Fatalf("an unchanged worktree lists %v", names)
	}
	f.write(rel, "# Proposal\n\nEdited by hand.\n")
	f.look()
	it := f.get(f.item(rel))
	wtWant(t, it, "an edited doc", "needs_review", "")
	if it.By != "" || it.Kind != "markdown" || it.Worktree != "w1" || it.Marked || !it.Baseline || it.Gone || it.Hash != f.hash(rel) {
		t.Errorf("the edited doc is listed as %+v", it)
	}
	if !f.inInbox(f.item(rel)) {
		t.Error("the edited doc is not in the inbox")
	}
	if wtPending(n, itemKey(f.p.ID, f.item(rel))) {
		t.Error("Notify was told of a file no agent marked")
	}
	if keys := f.e.inboxKeys(); keys[itemKey(f.p.ID, f.item(rel))] != "" {
		t.Error("after a restart Notify would be told of a file no agent marked")
	}
	// An agent's mark of the waiting file is told.
	f.mark(rel)
	if !wtPending(n, itemKey(f.p.ID, f.item(rel))) {
		t.Error("Notify was not told of the agent's mark of a file that waited unmarked")
	}
	if it := f.get(f.item(rel)); !it.Marked || it.By != "cc" {
		t.Errorf("the marked item: %+v", it)
	}
}

func TestNewFileWaits(t *testing.T) {
	f := newFx(t)
	f.write("openspec/notes.md", "n\n")
	f.merge()
	f.look()
	f.write("openspec/paper/references.bib", "@article{a}\n")
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n")
	rvWriteBytes(t, filepath.Join(f.docs, "paper", "main.pdf"), rvPDF(true))
	rvWriteBytes(t, filepath.Join(f.docs, "handout.pdf"), rvPDF(true))
	rvWriteBytes(t, filepath.Join(f.docs, "data.bin"), []byte("\x00\x01\x02"))
	f.write("openspec/.obsidian/workspace.json", "{}\n")
	f.write("openspec/ignored/out.log", "log\n")
	f.write("openspec/.gitignore", "ignored/\n")
	f.look()
	want := map[string]string{"openspec/paper/references.bib": "text", "openspec/paper/main.tex": "latex", "openspec/handout.pdf": "pdf"}
	var names []string
	for _, n := range f.names() {
		if n != f.item("openspec/paper/main.pdf") { // the document's PDF stands open for comments
			names = append(names, n)
		}
	}
	if len(names) != len(want) {
		t.Errorf("the new files listed: %v, want %v", names, want)
	}
	for rel, kind := range want {
		it := f.get(f.item(rel))
		if it == nil || it.Kind != kind || it.State != "needs_review" || it.Baseline {
			t.Errorf("%s: %+v, want a new %s item", rel, it, kind)
		}
	}
}

func TestCommittedChangeStillWaits(t *testing.T) {
	f := newFx(t)
	f.write("openspec/a.md", "a\n")
	f.merge()
	f.look()
	f.write("openspec/a.md", "a, edited\n")
	f.commit()
	f.look()
	f.look()
	wtWant(t, f.get(f.doc("a.md")), "a change the agent committed", "needs_review", "")
}

func TestRevertedUnmarkedLeaves(t *testing.T) {
	f := newFx(t)
	f.write("openspec/a.md", "a\n")
	f.write("openspec/b.md", "b\n")
	f.merge()
	f.look()
	f.write("openspec/a.md", "a, edited\n")
	f.write("openspec/b.md", "b, edited\n")
	f.look()
	// An agent marks b.md as it stands in the baseline: master is asked to read it.
	f.write("openspec/b.md", "b\n")
	f.mark("openspec/b.md")
	f.write("openspec/a.md", "a\n")
	f.look()
	if it := f.get(f.doc("a.md")); it != nil {
		t.Errorf("a.md put back as it was still waits: %+v", it)
	}
	if it := f.get(f.doc("b.md")); it == nil || !it.Marked || it.State != "needs_review" {
		t.Errorf("b.md, marked by an agent as it stands in the baseline: %+v, want it waiting", it)
	}
}

func TestWorktreeAgainstMergeBase(t *testing.T) {
	f := newFx(t)
	f.write("README.txt", "fixture\n")
	f.merge()
	main := rvGit(t, f.p.Repo, "rev-parse", "--abbrev-ref", "HEAD")
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Fatalf("a worktree as it was branched lists %v", names)
	}
	f.write("README.txt", "fixture, edited on the branch\n")
	f.write("src/new.py", "x = 1\n")
	// The main branch moves on and is merged into the worktree's branch.
	dlvWrite(t, f.p.Repo, "shared.py", "y = 2\n")
	fxCommit(t, f.p.Repo)
	rvGit(t, f.dir, "merge", "-q", "--no-edit", main)
	f.look()
	wtWant(t, f.get(f.item("README.txt")), "an edit of the branch", "needs_review", "")
	if it := f.get(f.item("README.txt")); it.Kind != "code" || !it.Baseline {
		t.Errorf("%s is listed as %+v", f.item("README.txt"), it)
	}
	if it := f.get(f.item("shared.py")); it != nil {
		t.Errorf("a file merged in from the main branch waits: %+v", it)
	}
	s, err := f.e.Serve(f.p.ID, f.item("README.txt"), false, true)
	if err != nil || string(s.Content) != "fixture\n" || s.Base != "baseline" {
		t.Errorf("base=1 of an edit never approved: %+v, %v; want the merge base's bytes, baseline", s, err)
	}
	_, err = f.e.Serve(f.p.ID, f.item("src/new.py"), false, true)
	addWantWords(t, "base=1 of a new file", err, http.StatusNotFound, "is new")
	if it := f.get(f.item("src/new.py")); it == nil || it.Baseline {
		t.Errorf("a new file of the branch: %+v", it)
	}
	if out, err := f.e.Diff(f.p.ID, f.item("README.txt")); err != nil || !strings.Contains(out, "-fixture\n") || !strings.Contains(out, "+fixture, edited on the branch") {
		t.Errorf("the diff of an edit never approved, from the merge base: %q, %v", out, err)
	}
}

func TestBinaryInWorktreeNotListed(t *testing.T) {
	f := newFx(t)
	rvWriteBytes(t, filepath.Join(f.dir, "checkpoints", "model.pt"), []byte("\x00\x01weights"))
	rvWriteBytes(t, filepath.Join(f.dir, "figures", "loss.png"), []byte("\x89PNG\r\n\x1a\n\x00\x00"))
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("binary files of a worktree outside openspec/ are listed: %v", names)
	}
}

func TestMainCheckoutNotWatched(t *testing.T) {
	f := newFx(t)
	f.look()
	dlvWrite(t, f.p.Repo, "README.txt", "edited in the main checkout\n")
	dlvWrite(t, f.p.Repo, "src/x.py", "x\n")
	dlvWrite(t, f.p.Repo, "openspec/notes.md", "a doc written in the main checkout\n")
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("the main checkout is watched: %v", names)
	}
}

func TestApprovedChangedWaitsAgain(t *testing.T) {
	n := NewNotifier(time.Hour, &dlvChannel{}, nil)
	f := wtOpen(t, n)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.merge()
	f.look()
	f.write(a, "a, edited\n")
	f.look()
	f.approve(a)
	if u := f.state().Unread; u != 0 {
		t.Fatalf("%d unread before master's Send, want none: an approval is told at the Send", u)
	}
	f.send(SendIn{})
	// The holder is told the approval of an item no agent marked.
	if it := f.get(f.item(a)); it == nil || it.By != "" {
		t.Fatalf("the approved item no agent marked: %+v", it)
	}
	if r := f.read(); len(r.Approved) != 1 || r.Approved[0].Item != f.item(a) || r.Approved[0].Kind != "markdown" || r.Approved[0].Note != "" || len(r.Comments) != 0 {
		t.Fatalf("the holder's read after the Send: %+v", r)
	}
	f.look()
	wtWant(t, f.get(f.item(a)), "approved and unchanged", "approved", "approved")
	f.write(a, "a, edited again\n")
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "an approved doc edited", "needs_review", "approved")
	if !it.Baseline || it.Marked {
		t.Errorf("the approved doc edited: %+v", it)
	}
	if s, err := f.e.Serve(f.p.ID, f.item(a), false, true); err != nil || string(s.Content) != "a, edited\n" || s.Base != "approved" {
		t.Errorf("base=1 of an approved doc: %+v, %v; want what master approved", s, err)
	}
	if wtPending(n, itemKey(f.p.ID, f.item(a))) {
		t.Error("Notify was told of an approved doc that changed")
	}
	// Put back as master approved it, it is approved again.
	f.write(a, "a, edited\n")
	f.look()
	wtWant(t, f.get(f.item(a)), "put back as approved", "approved", "approved")
}

func TestApprovalHeldIsReplacedByAnEdit(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.look()
	f.approve(a)
	if held := wtHeld(t, f); held != 1 {
		t.Fatalf("held after the approval: %d", held)
	}
	f.write(a, "a, edited before the Send\n")
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "an approval held, then an edit", "needs_review", "approved")
	if it.Held {
		t.Error("the replaced approval is still held")
	}
	if held := wtHeld(t, f); held != 0 {
		t.Errorf("held after the edit: %d", held)
	}
	// The approval that was replaced is never told: no Send carries it, and its holder reads none.
	_, err := f.e.Send(f.p.ID, SendIn{})
	addWantWords(t, "a Send after the held approval was replaced", err, http.StatusBadRequest, "nothing waits to be sent")
	if r := f.read(); len(r.Approved) != 0 || f.state().Unread != 0 {
		t.Errorf("the holder is told the replaced approval: %+v", r)
	}
}

func TestCommentedChangedWaitsAgainWithComments(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.look()
	f.send(SendIn{Rounds: []RoundIn{f.round(a, "Say why.")}})
	wtWant(t, f.get(f.item(a)), "commented", "commented", "commented")
	f.look()
	wtWant(t, f.get(f.item(a)), "commented, unchanged", "commented", "commented")
	f.write(a, "a, and why\n")
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "commented, then edited", "needs_review", "commented")
	if len(it.Comments) != 1 || it.Comments[0].Text != "Say why." {
		t.Errorf("the comments of the edited item: %+v", it.Comments)
	}
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(a), Kind: "markdown", Need: wtYes()}); err != nil {
		t.Fatal(err)
	}
	it = f.get(f.item(a))
	if len(it.Comments) != 0 || !it.Marked || it.Last != "commented" {
		t.Errorf("after the agent's mark: %+v, want no comments, marked, last commented", it)
	}
	// An edit after the mark: no agent marked it since it changed.
	f.write(a, "a, and why, and more\n")
	f.look()
	if it := f.get(f.item(a)); it.Marked || it.marked != "" || it.State != "needs_review" {
		t.Errorf("an edit after the mark: %+v (marked %q)", it, it.marked)
	}
}

func TestNoteHoldsOffReview(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.look()
	f.approve(a, "merge the Discussion")
	f.send(SendIn{})
	f.write(a, "a, merged\n")
	f.look()
	wtWant(t, f.get(f.item(a)), "an approval with a note, the change made", "approved", "approved")
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(a), Kind: "markdown", Settle: true}); err != nil {
		t.Fatalf("settle: %v", err)
	}
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "settled", "approved", "approved")
	if it.Base != f.hash(a) {
		t.Errorf("the settled base is %s, want the file as it is now", it.Base)
	}
	// Settled, the note stands no more: the next edit waits again.
	f.write(a, "a, merged, and edited\n")
	f.look()
	wtWant(t, f.get(f.item(a)), "an edit after the note was settled", "needs_review", "approved")
}

func TestCommentsOnApprovedWaitOnEdit(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.look()
	f.approve(a)
	f.send(SendIn{Rounds: []RoundIn{f.round(a, "Also fix the title.")}})
	it := f.get(f.item(a))
	wtWant(t, it, "approved with comments", "approved", "approved")
	if len(it.Comments) != 1 || it.Note != "" {
		t.Fatalf("the comments sent with the approval: %+v", it)
	}
	// The holder reads both: the approval, and the comments on the item that stays approved.
	if r := f.read(); len(r.Approved) != 1 || r.Approved[0].Item != f.item(a) || r.Approved[0].Note != "" ||
		len(r.Comments) != 1 || r.Comments[0].Item != f.item(a) || r.Comments[0].State != "approved" || len(r.Comments[0].Comments) != 1 {
		t.Errorf("the holder's read of an approval sent with comments: %+v", r)
	}
	f.write(a, "a, title fixed\n")
	f.look()
	it = f.get(f.item(a))
	wtWant(t, it, "the comments worked in", "needs_review", "approved")
	if len(it.Comments) != 1 {
		t.Errorf("the comments were dropped by the edit: %+v", it.Comments)
	}
}

func TestDeletionIsADecision(t *testing.T) {
	f := newFx(t)
	const a, b = "openspec/a.md", "openspec/b.md"
	f.write(a, "a\n")
	f.write(b, "b\n")
	f.merge()
	f.look()
	f.write(a, "a, edited\n")
	f.look()
	approved := f.hash(a)
	f.approve(a)
	f.send(SendIn{})
	if r := f.read(); len(r.Approved) != 1 || r.Approved[0].Item != f.item(a) {
		t.Fatalf("the holder's read of the approval: %+v", r)
	}
	wtRemove(t, f, a)
	wtRemove(t, f, b)
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "an approved doc deleted", "needs_review", "approved")
	if !it.Gone || it.Hash != "gone" {
		t.Errorf("the deleted doc: %+v, want gone, hash gone", it)
	}
	bi := f.get(f.item(b))
	wtWant(t, bi, "a doc of the baseline deleted", "needs_review", "")
	if !bi.Gone || bi.By != "" || bi.Kind != "markdown" {
		t.Errorf("the deleted doc of the baseline: %+v", bi)
	}
	if s, err := f.e.Serve(f.p.ID, f.item(a), false, true); err != nil || string(s.Content) != "a, edited\n" {
		t.Errorf("base=1 of a deletion: %+v, %v; want what it held", s, err)
	}
	if s, err := f.e.Serve(f.p.ID, f.item(b), false, true); err != nil || string(s.Content) != "b\n" || s.Base != "baseline" {
		t.Errorf("base=1 of a deletion of the baseline: %+v, %v", s, err)
	}
	_, err := f.e.Serve(f.p.ID, f.item(a), false, false)
	addWantWords(t, "the file of a deletion", err, http.StatusNotFound, "deleted")
	if ce, ok := err.(*Error); !ok || ce.Code != "gone" {
		t.Errorf("the file of a deletion is refused with %v, want the code gone", err)
	}
	if out, err := f.e.Diff(f.p.ID, f.item(a)); err != nil || !strings.Contains(out, "-a, edited") {
		t.Errorf("the diff of a deletion: %q, %v", out, err)
	}
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(b), Kind: "markdown", Need: wtNo()}); err == nil {
		t.Error("an agent took a deletion out of review")
	}
	// Master approves the deletion.
	if _, err := f.e.ApproveOne(f.p.ID, ApproveIn{Item: f.item(a), Hash: approved}); err == nil {
		t.Error("a deletion was approved with the hash of what it held")
	}
	wtApprove(t, f, f.item(a), "gone")
	r := f.send(SendIn{})
	if r.Approvals != 1 {
		t.Errorf("the Send of a deletion's approval told %d approvals", r.Approvals)
	}
	f.look()
	it = f.get(f.item(a))
	wtWant(t, it, "an approved deletion", "approved", "approved")
	if !it.Gone || it.Baseline {
		t.Errorf("the approved deletion: %+v", it)
	}
	// The holder reads the approved deletion, once.
	if rd := f.read(); len(rd.Approved) != 1 || rd.Approved[0].Item != f.item(a) || len(rd.Comments) != 0 {
		t.Errorf("the holder's read of an approved deletion: %+v", rd)
	}
	if rd := f.read(); len(rd.Approved) != 0 || len(rd.Comments) != 0 {
		t.Errorf("a second read of an approved deletion: %+v, want nothing", rd)
	}
	// A file that comes back at that path is new.
	f.write(a, "a, back\n")
	f.look()
	it = f.get(f.item(a))
	wtWant(t, it, "a file back after its deletion was approved", "needs_review", "approved")
	if it.Baseline || it.Gone {
		t.Errorf("the file back: %+v, want new", it)
	}
	_, err = f.e.Serve(f.p.ID, f.item(a), false, true)
	addWantWords(t, "base=1 of a file back after its approved deletion", err, http.StatusNotFound)
}

func TestShortGapChangesNothing(t *testing.T) {
	f := newFx(t)
	const a, b = "openspec/a.md", "openspec/b.md"
	f.write(a, "a\n")
	f.merge()
	f.look()
	f.write(a, "a, edited\n")
	f.look()
	approved := f.hash(a)
	f.approve(a)
	f.send(SendIn{})
	f.write(b, "b\n")
	f.look()
	wtWant(t, f.get(f.item(b)), "a new file", "needs_review", "")
	fxGrace(f.e, time.Hour)
	wtRemove(t, f, a)
	wtRemove(t, f, b)
	f.look()
	// Gone for less than the grace: an approved doc stays approved, and nothing says it is deleted.
	ai := f.get(f.item(a))
	wtWant(t, ai, "an approved doc gone for less than the grace", "approved", "approved")
	if ai.Gone || ai.Hash == "gone" || ai.Base != approved {
		t.Errorf("an approved doc gone for less than the grace: %+v", ai)
	}
	bi := f.get(f.item(b))
	wtWant(t, bi, "a new doc gone for less than the grace", "needs_review", "")
	if bi.Gone || bi.Hash == "gone" {
		t.Errorf("a new doc gone for less than the grace: %+v", bi)
	}
	for _, item := range []string{f.item(a), f.item(b)} {
		_, err := f.e.Serve(f.p.ID, item, false, false)
		if ce, ok := err.(*Error); err == nil || (ok && ce.Code == "gone") {
			t.Errorf("the file of %s gone for less than the grace: %v, want no deletion", item, err)
		}
		_, err = f.e.ApproveOne(f.p.ID, ApproveIn{Item: item, Hash: "gone"})
		addWantWords(t, "the approval of "+item+" as a deletion within the grace", err, http.StatusConflict, "changed since it was shown")
		_, err = f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: item, Hash: "gone", Comments: []CommentIn{{Text: "x"}}}}})
		addWantWords(t, "a round on "+item+" as a deletion within the grace", err, http.StatusConflict, "changed since it was shown")
		if _, err := f.e.Diff(f.p.ID, item); err == nil {
			t.Errorf("the diff of %s gone for less than the grace was answered as a deletion", item)
		}
	}
	// The same bytes back: master's approval stands.
	f.write(a, "a, edited\n")
	f.look()
	ai = f.get(f.item(a))
	wtWant(t, ai, "an approved doc back within the grace", "approved", "approved")
	if ai.Gone || ai.Base != approved || ai.Hash != approved {
		t.Errorf("an approved doc back within the grace: %+v", ai)
	}
	// Gone for the grace: the new file leaves review; the approved one is a deletion.
	wtRemove(t, f, a)
	f.look()
	fxGrace(f.e, time.Nanosecond)
	f.look()
	if bi := f.get(f.item(b)); bi != nil {
		t.Errorf("a new doc gone for the grace still waits: %+v", bi)
	}
	ai = f.get(f.item(a))
	wtWant(t, ai, "an approved doc gone for the grace", "needs_review", "approved")
	if !ai.Gone || ai.Hash != "gone" {
		t.Errorf("an approved doc gone for the grace: %+v", ai)
	}
}

func TestDeletionStandsAfterARestart(t *testing.T) {
	f := newFx(t)
	const a, b = "openspec/a.md", "openspec/b.md"
	f.write(a, "a\n")
	f.write(b, "b\n")
	f.merge()
	f.look()
	f.write(b, "b, edited\n")
	f.look()
	approved := f.hash(b)
	f.approve(b)
	f.send(SendIn{})
	wtRemove(t, f, a)
	f.look()
	if ai := f.get(f.item(a)); ai == nil || !ai.Gone {
		t.Fatalf("the deletion before the restart: %+v", ai)
	}
	wtRemove(t, f, b)
	cfg := f.e.cfg
	cfg.MissingGrace = time.Hour
	if err := f.e.Close(); err != nil {
		t.Fatal(err)
	}
	// The same store and the same workspace, opened again.
	f.e = fxOpen(t, cfg)
	f.look()
	ai := f.get(f.item(a))
	wtWant(t, ai, "a deletion after a restart", "needs_review", "")
	if !ai.Gone || ai.Hash != "gone" {
		t.Errorf("a deletion after a restart: %+v", ai)
	}
	if _, err := f.e.ApproveOne(f.p.ID, ApproveIn{Item: f.item(a), Hash: "gone"}); err != nil {
		t.Errorf("the approval of a deletion after a restart: %v", err)
	}
	// An approved file found gone at the start still waits out the grace.
	bi := f.get(f.item(b))
	wtWant(t, bi, "an approved doc gone at the start", "approved", "approved")
	if bi.Gone || bi.Hash == "gone" || bi.Base != approved {
		t.Errorf("an approved doc gone at the start: %+v", bi)
	}
}

func TestDeletedNewFileLeaves(t *testing.T) {
	f := newFx(t)
	const c = "openspec/c.md"
	f.look()
	f.write(c, "c\n")
	f.look()
	if it := f.get(f.item(c)); it == nil {
		t.Fatal("a new file does not wait")
	}
	wtRemove(t, f, c)
	f.look()
	if it := f.get(f.item(c)); it != nil {
		t.Errorf("a new file made and deleted still waits: %+v", it)
	}
}

func TestCommentOnDeletion(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.merge()
	f.look()
	wtRemove(t, f, a)
	f.look()
	round := RoundIn{Item: f.item(a), Hash: "gone", Comments: []CommentIn{{Text: "Keep its first section."}}}
	f.send(SendIn{Rounds: []RoundIn{round}})
	f.look()
	it := f.get(f.item(a))
	wtWant(t, it, "a deletion commented on", "commented", "commented")
	if !it.Gone || len(it.Comments) != 1 {
		t.Errorf("the deletion commented on: %+v", it)
	}
	// The holder reads master's comment on what the deleted file held.
	if r := f.read(); len(r.Comments) != 1 || r.Comments[0].Item != f.item(a) || r.Comments[0].State != "commented" ||
		len(r.Comments[0].Comments) != 1 || r.Comments[0].Comments[0].Text != "Keep its first section." {
		t.Errorf("the holder's read of a comment on a deletion: %+v", r)
	}
	// The file back meanwhile: a round on the deletion is refused.
	f.write(a, "a\n")
	_, err := f.e.Send(f.p.ID, SendIn{Rounds: []RoundIn{round}})
	addWantWords(t, "a round on a deletion whose file came back", err, http.StatusConflict, "changed since it was shown")
	_, err = f.e.Comments(f.p.ID, f.item(a), "gone", []CommentIn{{Text: "x"}})
	addWantWords(t, "one comment on a deletion whose file came back", err, http.StatusConflict, "changed since it was shown")
}

func TestWorktreeGoneTakesItsItems(t *testing.T) {
	f := newFx(t)
	f.write("README.txt", "fixture\n")
	f.merge()
	f.look()
	f.write("README.txt", "edited\n")
	f.write("src/a.py", "a\n")
	f.look()
	f.approve("src/a.py")
	if names := f.names(); len(names) != 2 {
		t.Fatalf("the worktree's items: %v", names)
	}
	if held := wtHeld(t, f); held != 1 {
		t.Fatalf("held after the approval: %d", held)
	}
	fxGrace(f.e, 0)
	rvGit(t, f.p.Repo, "worktree", "remove", "--force", f.dir)
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("a worktree removed keeps its items: %v", names)
	}
	if held := wtHeld(t, f); held != 0 {
		t.Errorf("an approval of a removed worktree is still held")
	}
}

func TestEvidenceNeverDecided(t *testing.T) {
	f := newFx(t)
	f.look()
	const ev = "openspec/changes/g/findings/x.md"
	const doc = "openspec/changes/g/findings.md"
	f.write(ev, "a finding\n")
	f.write(doc, "a doc named findings is no evidence\n")
	f.look()
	if it := f.get(f.item(ev)); it != nil {
		t.Errorf("evidence is listed: %+v", it)
	}
	if it := f.get(f.item(doc)); it == nil {
		t.Error("a file named findings.md is taken for evidence")
	}
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(ev), Kind: "markdown", Need: wtYes()})
	addWantWords(t, "a mark on evidence", err, http.StatusBadRequest, f.item(ev)+" is evidence: master reads it and decides nothing on it; link it from the doc it backs")
	_, err = f.e.ApproveOne(f.p.ID, ApproveIn{Item: f.item(ev), Hash: f.hash(ev)})
	addWantWords(t, "an approval of evidence", err, http.StatusBadRequest, "is evidence")
	// Master's comments make an item in state evidence, which waits for no one.
	f.send(SendIn{Rounds: []RoundIn{f.round(ev, "Is this the run of Tuesday?")}})
	it := f.get(f.item(ev))
	if it == nil || it.State != "evidence" || it.By != "" || len(it.Comments) != 1 {
		t.Fatalf("evidence commented on: %+v", it)
	}
	if f.inInbox(f.item(ev)) {
		t.Error("evidence commented on is in the inbox")
	}
	_, err = f.e.ApproveOne(f.p.ID, ApproveIn{Item: f.item(ev), Hash: f.hash(ev)})
	addWantWords(t, "an approval of evidence commented on", err, http.StatusBadRequest, "is evidence")
	// items lists it by its state, for the holder and for any agent that names the project, and
	// marks nothing read; the holder's read brings master's comments on it.
	for _, in := range []StandIn{{Agent: f.agent, State: "evidence"}, {Project: f.p.ID, State: "evidence"}} {
		st, err := f.e.Stand(in)
		if err != nil || len(st.Items) != 1 || st.Items[0].Item != f.item(ev) || len(st.Items[0].Comments) != 1 || st.Items[0].Comments[0].Read {
			t.Errorf("items of state evidence (%+v): %+v, %v", in, st, err)
		}
	}
	if u := f.state().Unread; u != 1 {
		t.Errorf("%d unread after master's comment on evidence, want 1", u)
	}
	r := f.read()
	if len(r.Comments) != 1 || r.Comments[0].Item != f.item(ev) || r.Comments[0].State != "evidence" || r.Comments[0].Kind != "markdown" ||
		len(r.Comments[0].Comments) != 1 || r.Comments[0].Comments[0].Text != "Is this the run of Tuesday?" || len(r.Approved) != 0 {
		t.Errorf("the holder's read of comments on evidence: %+v", r)
	}
	if st, err := f.e.Stand(StandIn{Agent: f.agent, State: "evidence"}); err != nil || len(st.Items) != 1 || !st.Items[0].Comments[0].Read {
		t.Errorf("items of state evidence after the read: %+v, %v; want the item still, its comment read", st, err)
	}
	f.write(ev, "a finding, edited\n")
	f.look()
	if it := f.get(f.item(ev)); it == nil || it.State != "evidence" {
		t.Errorf("evidence edited: %+v, want it still evidence", it)
	}
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(ev), Kind: "markdown", Need: wtNo()}); err != nil {
		t.Fatalf("need false on evidence: %v", err)
	}
	if it := f.get(f.item(ev)); it != nil {
		t.Errorf("evidence taken out still stands: %+v", it)
	}
	tr, err := f.e.Tree(f.p.ID, f.wt)
	if err != nil {
		t.Fatal(err)
	}
	listed := false
	for _, file := range tr.Files {
		is := file.Path == strings.TrimPrefix(ev, "openspec/")
		listed = listed || is
		if is != file.Evidence {
			t.Errorf("tree marks %s evidence: %v", file.Path, file.Evidence)
		}
	}
	if !listed {
		t.Errorf("the tree of the worktree does not list the evidence file: %+v", tr.Files)
	}
}

func TestEvidenceInWorktree(t *testing.T) {
	f := newFx(t)
	f.look()
	const log, csv = "openspec/changes/calib/experiments/run1/log.txt", "openspec/changes/calib/records/r.csv"
	f.write(log, "loss 0.1\n")
	f.write(csv, "a,b\n")
	f.look()
	if names := f.names(); len(names) != 0 {
		t.Errorf("evidence of a worktree is listed: %v", names)
	}
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(log), Need: wtYes()})
	addWantWords(t, "a mark on evidence of a worktree", err, http.StatusBadRequest, "is evidence")
	f.send(SendIn{Rounds: []RoundIn{f.round(csv, "Which seed?")}})
	if it := f.get(f.item(csv)); it == nil || it.State != "evidence" || it.Kind != "text" {
		t.Errorf("evidence of a worktree commented on: %+v", it)
	}
	// Comments on evidence stand open: the worktree is not settled.
	if w := wtState(t, f); w.Settled {
		t.Errorf("the worktree with comments on its evidence: %+v", w)
	}
	// Outside openspec/ nothing is evidence: folders of those names at the worktree's top hold
	// code, which waits like any other.
	f.write("experiments/run1/log.txt", "loss 0.1\n")
	f.write("records/r.csv", "a,b\n")
	f.look()
	for _, rel := range []string{"experiments/run1/log.txt", "records/r.csv"} {
		if it := f.get(f.item(rel)); it == nil || it.Kind != "code" || it.State != "needs_review" {
			t.Errorf("%s, outside openspec/: %+v, want it waiting as code", rel, it)
		}
	}
}

func TestNeedFalseRefusedForChanged(t *testing.T) {
	f := newFx(t)
	const a = "openspec/a.md"
	f.write(a, "a\n")
	f.merge()
	f.look()
	f.write(a, "a, edited\n")
	f.mark(a)
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(a), Kind: "markdown", Need: wtNo()})
	addWantWords(t, "need false on a changed file", err, http.StatusConflict, f.item(a)+" differs from where it started", "every changed file waits for master")
	f.approve(a)
	f.write(a, "a, edited twice\n")
	f.mark(a)
	_, err = f.e.Mark(f.agent, ReviewIn{Item: f.item(a), Kind: "markdown", Need: wtNo()})
	addWantWords(t, "need false on a file changed since its approval", err, http.StatusConflict, f.item(a)+" differs from what master last approved: every changed file waits for master")
	f.write(a, "a\n")
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(a), Kind: "markdown", Need: wtNo()}); err != nil {
		t.Errorf("need false on a file put back as in the baseline: %v", err)
	}
	if it := f.get(f.item(a)); it != nil {
		t.Errorf("taken out, it stands: %+v", it)
	}
}

// Master's comments on a file no agent marked go to the holder of the file's worktree, and to no
// other holder.
func TestUnmarkedGoesToHolder(t *testing.T) {
	f := newFx(t)
	g := f.other("w2")
	const a = "openspec/a.md"
	f.look()
	f.write(a, "a\n")
	f.look()
	if it := f.get(f.item(a)); it == nil || it.By != "" || it.Marked {
		t.Fatalf("a changed file no agent marked: %+v", it)
	}
	f.send(SendIn{Rounds: []RoundIn{f.round(a, "Shorter.")}})
	if u, o := f.state().Unread, g.state().Unread; u != 1 || o != 0 {
		t.Errorf("after the Send %s lists %d unread and %s %d, want 1 and 0", f.wt, u, g.wt, o)
	}
	if r := g.read(); len(r.Comments)+len(r.Approved)+len(r.Answers) != 0 {
		t.Errorf("the holder of another worktree was told the comments too: %+v", r)
	}
	r := f.read()
	if len(r.Comments) != 1 || r.Comments[0].Item != f.item(a) || r.Comments[0].State != "commented" ||
		len(r.Comments[0].Comments) != 1 || r.Comments[0].Comments[0].Text != "Shorter." {
		t.Errorf("the holder's read of comments on an unmarked item: %+v", r)
	}
	// The read changes nothing of the item: it is still no agent's, and commented.
	if it := f.get(f.item(a)); it == nil || it.By != "" || it.State != "commented" || len(it.Comments) != 1 || !it.Comments[0].Read {
		t.Errorf("the unmarked item after its holder's read: %+v", it)
	}
	if u := f.state().Unread; u != 0 {
		t.Errorf("%d unread after the read, want none", u)
	}
}

func TestSettledWorktree(t *testing.T) {
	f := newFx(t)
	f.look()
	f.write("src/a.py", "a\n")
	f.write("src/b.py", "b\n")
	f.look()
	// settled is the worktree's settled as items answers it to the holder, which is what the
	// worktrees request answers.
	settled := func() bool {
		t.Helper()
		st, err := f.e.Stand(StandIn{Agent: f.agent})
		if err != nil {
			t.Fatal(err)
		}
		if len(st.Worktrees) != 1 || st.Worktrees[0].Name != f.wt {
			t.Fatalf("items answers the worktrees %+v, want %s alone", st.Worktrees, f.wt)
		}
		if w := wtState(t, f); !reflect.DeepEqual(w, st.Worktrees[0]) {
			t.Fatalf("items answers the worktree as %+v, the worktrees request as %+v", st.Worktrees[0], w)
		}
		return st.Worktrees[0].Settled
	}
	if settled() {
		t.Fatal("a worktree whose items wait is settled")
	}
	f.approve("src/a.py")
	f.approve("src/b.py")
	if settled() {
		t.Error("a worktree whose approvals wait for the Send is settled")
	}
	if w := wtState(t, f); w.Held != 2 || w.Waits != 0 || w.Approved != 2 {
		t.Errorf("the worktree before the Send: %+v", w)
	}
	f.send(SendIn{Worktree: f.wt})
	if !settled() {
		t.Error("every item approved and sent: not settled")
	}
	// The holder's read after the Send that settled the worktree says so, also in its words.
	if r := f.read(); len(r.Approved) != 2 || !r.Settled || !strings.Contains(r.Next, "settled") {
		t.Errorf("the holder's read after the Send that settled %s: %+v", f.wt, r)
	}
	f.write("src/a.py", "a, again\n")
	f.look()
	if settled() {
		t.Error("an item changed since its approval: still settled")
	}
	f.approve("src/a.py")
	if settled() {
		t.Error("one approval held: settled")
	}
	// A read while the approval waits for the Send: nothing came, and the worktree is not settled.
	if r := f.read(); len(r.Approved) != 0 || r.Settled || strings.Contains(r.Next, "settled") {
		t.Errorf("a read with no Send since the last: %+v", r)
	}
	f.send(SendIn{Worktree: f.wt})
	if !settled() {
		t.Error("the Send of the approval that was held: not settled again")
	}
	if r := f.read(); len(r.Approved) != 1 || r.Approved[0].Item != f.item("src/a.py") || !r.Settled || !strings.Contains(r.Next, "settled") {
		t.Errorf("the read after the Send that settled %s again: %+v", f.wt, r)
	}
	// A second read brings nothing; settled is the worktree's state, and read still says it.
	if r := f.read(); len(r.Approved)+len(r.Comments)+len(r.Answers) != 0 || !r.Settled || !strings.HasPrefix(r.Next, "Nothing waits for you.") {
		t.Errorf("a second read after that Send: %+v", r)
	}
}

func TestWorktreeNotSettledWhileNoteWaits(t *testing.T) {
	f := newFx(t)
	f.look()
	f.write("src/a.py", "a\n")
	f.look()
	f.approve("src/a.py", "rename x to y")
	f.send(SendIn{})
	if w := wtState(t, f); w.Settled {
		t.Errorf("a note waits: %+v", w)
	}
	f.write("src/a.py", "a, renamed\n")
	f.check("src/a.py")
	if _, err := f.e.Mark(f.agent, ReviewIn{Item: f.item("src/a.py"), Kind: "code", Settle: true}); err != nil {
		t.Fatal(err)
	}
	if w := wtState(t, f); !w.Settled {
		t.Errorf("the note settled: %+v", w)
	}
}

func TestWorktreeNotSettledWhileCommentsStand(t *testing.T) {
	f := newFx(t)
	f.look()
	f.write("src/a.py", "a\n")
	f.look()
	f.approve("src/a.py")
	f.send(SendIn{Rounds: []RoundIn{f.round("src/a.py", "And a test.")}})
	if it := f.get(f.item("src/a.py")); it == nil || it.State != "approved" || len(it.Comments) != 1 {
		t.Fatalf("approved with a comment: %+v", it)
	}
	if w := wtState(t, f); w.Settled {
		t.Errorf("comments stand: %+v", w)
	}
}

func TestBaselineFact(t *testing.T) {
	f := newFx(t)
	f.write("openspec/old.md", "old\n")
	f.merge()
	f.look()
	f.write("openspec/old.md", "old, edited\n")
	f.write("openspec/new.md", "new\n")
	f.look()
	if it := f.get(f.doc("old.md")); !it.Baseline {
		t.Errorf("a doc of the baseline: %+v", it)
	}
	if it := f.get(f.doc("new.md")); it.Baseline {
		t.Errorf("a new doc: %+v", it)
	}
	f.approve("openspec/new.md")
	if it := f.get(f.doc("new.md")); !it.Baseline {
		t.Errorf("a new doc approved: %+v", it)
	}
}

func TestLatexNeverApprovedBasePDF(t *testing.T) {
	f := newFx(t)
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n")
	basePDF := rvPDF(true)
	rvWriteBytes(t, filepath.Join(f.docs, "paper", "main.pdf"), basePDF)
	f.merge()
	f.look()
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n% edited\n")
	rvWriteBytes(t, filepath.Join(f.docs, "paper", "main.pdf"), append(rvPDF(true), []byte("% again\n")...))
	f.write("openspec/notes/x.tex", "\\section{X}\n")
	f.look()
	if it := f.get(f.doc("paper/main.pdf")); it != nil && it.State != "standing" {
		t.Errorf("the PDF of a latex item waits on its own: %+v", it)
	}
	s, err := f.e.Serve(f.p.ID, f.doc("paper/main.tex"), true, true)
	if err != nil || string(s.Content) != string(basePDF) || s.Base != "baseline" || s.Kind != "pdf" {
		t.Errorf("compiled=1&base=1 of a latex item never approved: %+v, %v; want the baseline's PDF", s, err)
	}
	_, err = f.e.Serve(f.p.ID, f.doc("notes/x.tex"), true, true)
	addWantWords(t, "compiled=1&base=1 with no PDF in the baseline", err, http.StatusNotFound)
}

func TestWatchListsPictures(t *testing.T) {
	f := newFx(t)
	f.look()
	rvWriteBytes(t, filepath.Join(f.docs, "figures", "loss.png"), append([]byte("\x89PNG\r\n\x1a\n"), 0, 1, 2))
	f.write("openspec/data/table.csv", "a,b\n1,2\n")
	f.look()
	if it := f.get(f.doc("figures/loss.png")); it == nil || it.Kind != "image" || it.State != "needs_review" {
		t.Errorf("a new figure: %+v, want a waiting image", it)
	}
	if it := f.get(f.doc("data/table.csv")); it == nil || it.Kind != "text" {
		t.Errorf("a new table: %+v, want a waiting text", it)
	}
}
