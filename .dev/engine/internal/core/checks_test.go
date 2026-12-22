package core

// Tests of checks (checks.go): a clean check, by an agent of another type than the worktree's
// holder, of exactly what master reviews; what check refuses, together or not at all; the gate on
// a holder's mark and settle of code and of a settled experiment record; a check that binds to
// the file it read and gives way to a newer one; an outer thing's check; master's approval
// recorded unchecked when no check stood; a check told on the stream and kept in the store. Every
// top-level helper starts with ck. (holders_test.go has the rule itself: a check counts only from
// another type and falls when the worktree goes to its type.)

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ckOpen makes project wp with its worktree w1, on a hub whose tick is stopped.
func ckOpen(t *testing.T) *fx {
	t.Helper()
	return fxOn(t, fxOpen(t, Config{}), "wp", "w1")
}

// ckMark is the agent's mark of a file of the worktree as it is now, with no check before it.
func ckMark(f *fx, rel string) error {
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(rel), Need: wtYes()})
	return err
}

// ckCheck is a check of files of the worktree as they are now, by an agent of the type given.
func ckCheck(f *fx, client string, rels ...string) error {
	f.t.Helper()
	list := make([]CheckIn, len(rels))
	for i, rel := range rels {
		list[i] = CheckIn{Item: f.item(rel), Hash: f.hash(rel)}
	}
	_, err := f.e.Check(client, f.p.ID, f.wt, list)
	return err
}

// ckRows counts the checks the store keeps.
func ckRows(f *fx) int {
	f.t.Helper()
	return rvCount(f.t, f.e, `SELECT count(*) FROM checks`)
}

// ckWant fails unless err is a refusal of status and code whose words hold each of words.
func ckWant(t *testing.T, what string, err error, status int, code string, words ...string) {
	t.Helper()
	var ce *Error
	if !errors.As(err, &ce) {
		t.Fatalf("%s: got %v, want a refusal %d %s", what, err, status, code)
	}
	if ce.Status != status || (code != "" && ce.Code != code) {
		t.Fatalf("%s: got %d %s (%s), want %d %s", what, ce.Status, ce.Code, ce.Message, status, code)
	}
	for _, w := range words {
		if !strings.Contains(ce.Message, w) {
			t.Errorf("%s: the words %q do not say %q", what, ce.Message, w)
		}
	}
}

func TestGateRefusesUnchecked(t *testing.T) {
	f := ckOpen(t)
	f.write("src/loss.py", "loss = 1\n")
	err := ckMark(f, "src/loss.py")
	ckWant(t, "a mark with no check", err, http.StatusConflict, "unchecked",
		"w1:src/loss.py: no clean check of another type stands on it as it is now: an agent of another type than cc checks it (check), then put it in review")
	f.check("src/loss.py")
	if err := ckMark(f, "src/loss.py"); err != nil {
		t.Fatalf("a mark after a check: %v", err)
	}
	it := f.get(f.item("src/loss.py"))
	if it == nil || it.State != "needs_review" || it.Check == nil || it.Check.By != "cx" || it.Check.At == "" {
		t.Fatalf("the marked item: %+v", it)
	}
	// A settled experiment record is gated too.
	f.write("openspec/experiments/b.md", "b\n")
	ckWant(t, "the mark of a settled record with no check", ckMark(f, "openspec/experiments/b.md"), http.StatusConflict, "unchecked")
}

// A check of the holder's own type does not count: it is refused when it is given, and one that
// came to be of the holder's type (the worktree went to the type that checked) no longer lets a
// mark in, in words that say so.
func TestOwnTypesCheckDoesNotCount(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	ckWant(t, "a check from the holder's own type", ckCheck(f, "cc", "src/a.py"), http.StatusConflict, "conflict",
		"cc holds w1: a check counts only from another type")
	if n := ckRows(f); n != 0 {
		t.Fatalf("a refused check wrote %d checks", n)
	}
	ckWant(t, "a mark after its own type's check was refused", ckMark(f, "src/a.py"), http.StatusConflict, "unchecked", "no clean check of another type")
	f.check("src/a.py")
	f.agent = f.take("cx").Agent
	ckWant(t, "a mark on a check of the holder's own type", ckMark(f, "src/a.py"), http.StatusConflict, "unchecked",
		"w1:src/a.py: the check on it is of your own type (cx): a check counts only from another type")
	if it := f.get(f.item("src/a.py")); it != nil {
		t.Fatalf("a refused mark put the item in review: %+v", it)
	}
}

// What check refuses, each with a good item beside it: together or not at all, nothing is written.
func TestCheckRefusals(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	f.write("src/b.py", "b = 1\n")
	f.write("openspec/changes/add-head/findings/run.md", "r\n")
	f.write("openspec/ideas/depth/notes.md", "n\n")
	f.write("openspec/paper/main.tex", "\\documentclass{article}\n")
	f.write("openspec/paper/main.aux", "\\relax\n")
	f.write("openspec/paper.yaml", "title: x\n")
	rvWriteBytes(t, filepath.Join(f.dir, "src", "blob.bin"), []byte("\x00\x01\x02 binary"))
	f.look() // a.py and b.py are in review, as code
	a := f.hash("src/a.py")
	good := CheckIn{Item: f.item("src/b.py"), Hash: f.hash("src/b.py")}
	events := addEvents(t, f.e)
	check := func(list ...CheckIn) error {
		_, err := f.e.Check(f.checker, f.p.ID, f.wt, list)
		return err
	}
	with := func(in CheckIn) error { return check(good, in) }

	ckWant(t, "no items", check(), http.StatusBadRequest, "invalid", "1 to 200")
	many := make([]CheckIn, MaxChecks+1)
	for i := range many {
		many[i] = CheckIn{Item: fmt.Sprintf("page %d", i), Kind: "outer"}
	}
	ckWant(t, "more than 200 items", check(many...), http.StatusBadRequest, "invalid", "1 to 200")
	ckWant(t, "no hash", with(CheckIn{Item: "src/a.py"}), http.StatusBadRequest, "invalid",
		"w1:src/a.py: give the hash of the file you read (git hash-object)")
	ckWant(t, "a hash that is no hash", with(CheckIn{Item: "src/a.py", Hash: "the file as I read it"}), http.StatusConflict, "changed",
		"w1:src/a.py: changed since you read it: read it again, then check it")
	ckWant(t, "the hash of another file", with(CheckIn{Item: "src/a.py", Hash: good.Hash}), http.StatusConflict, "changed", "w1:src/a.py: changed since you read it")
	ckWant(t, "an outer thing with a hash", with(CheckIn{Item: "demo page", Kind: "outer", Hash: "abc"}), http.StatusBadRequest, "invalid",
		"w1:demo page: an outer thing's check takes no hash")
	ckWant(t, "an item twice", check(good, good), http.StatusBadRequest, "invalid", "w1:src/b.py: named twice")
	ckWant(t, "an item twice, by its path and by its whole name", check(CheckIn{Item: "src/a.py", Hash: a}, CheckIn{Item: "w1:src/a.py", Hash: a}),
		http.StatusBadRequest, "invalid", "w1:src/a.py: named twice")
	ckWant(t, "an outer thing twice", check(CheckIn{Item: "demo page", Kind: "outer"}, CheckIn{Item: "w1:demo page", Kind: "outer"}),
		http.StatusBadRequest, "invalid", "named twice")
	for _, rel := range []string{"openspec/changes/add-head/findings/run.md", "openspec/ideas/depth/notes.md"} {
		ckWant(t, "evidence "+rel, with(CheckIn{Item: rel, Hash: f.hash(rel)}), http.StatusBadRequest, "invalid", f.item(rel)+" is evidence")
	}
	for _, rel := range []string{"openspec/paper/main.aux", "openspec/paper.yaml"} {
		ckWant(t, "a file that says nothing of the content, "+rel, with(CheckIn{Item: rel, Hash: f.hash(rel)}), http.StatusBadRequest, "invalid",
			f.item(rel)+": ", "master does not review it")
	}
	ckWant(t, "a binary file outside openspec/", with(CheckIn{Item: "src/blob.bin", Hash: f.hash("src/blob.bin")}), http.StatusBadRequest, "invalid",
		"w1:src/blob.bin is a binary file")
	ckWant(t, "a file that is not there", with(CheckIn{Item: "src/none.py", Hash: a}), http.StatusNotFound, "not_found", "w1:src/none.py")
	// An outer thing that is not in review, named with no kind, is taken for a file.
	ckWant(t, "an outer thing not in review, with no kind", with(CheckIn{Item: "demo page"}), http.StatusBadRequest, "invalid",
		"w1:demo page: give the hash of the file you read")
	ckWant(t, "an item in review as code, checked as a document", with(CheckIn{Item: "src/a.py", Hash: a, Kind: "markdown"}), http.StatusNotFound, "not_found",
		"w1:src/a.py is not in review as markdown in wp (it is in review as code)")
	f.write("src/late.py", "late = 1\n") // not in review: no look has seen it
	ckWant(t, "a file not in review, of a kind it is not", with(CheckIn{Item: "src/late.py", Hash: f.hash("src/late.py"), Kind: "markdown"}),
		http.StatusBadRequest, "invalid", "w1:src/late.py lies outside openspec/: it is reviewed as code, not as markdown")
	ckWant(t, "a kind that is none", with(CheckIn{Item: "src/none.py", Hash: a, Kind: "prose"}), http.StatusBadRequest, "invalid", "prose")
	ckWant(t, "an item with no name", with(CheckIn{Item: " ", Hash: a}), http.StatusBadRequest, "invalid", "item is required")
	_, err := f.e.Check("gpt", f.p.ID, f.wt, []CheckIn{good})
	ckWant(t, "a check of no type", err, http.StatusBadRequest, "invalid", "cc", "cx", "ag")
	_, err = f.e.Check(f.checker, "", f.wt, []CheckIn{good})
	ckWant(t, "a check that names no project", err, http.StatusBadRequest, "invalid", "wp")
	_, err = f.e.Check(f.checker, f.p.ID, "", []CheckIn{good})
	ckWant(t, "a check that names no worktree", err, http.StatusBadRequest, "invalid", "w1")
	// A good item first, a bad one last: the good one's check is not written either.
	ckWant(t, "one stale hash among good ones", check(good, CheckIn{Item: "src/a.py", Hash: strings.Repeat("0", 40)}), http.StatusConflict, "changed",
		"w1:src/a.py: changed since you read it: read it again, then check it")
	if h, by := f.e.checkRowLocked(f.p.ID, f.item("src/b.py")); h != "" || by != "" {
		t.Fatalf("a refused check wrote b.py's: %q by %q", h, by)
	}
	if n := ckRows(f); n != 0 {
		t.Fatalf("the refused checks wrote %d checks", n)
	}
	if evs := addDrain(events); len(evs) != 0 {
		t.Fatalf("the refused checks told the stream %+v", evs)
	}
	if it := f.get(f.item("src/b.py")); it == nil || it.Check != nil {
		t.Fatalf("b.py after the refused checks: %+v", it)
	}
	// 200 items are taken, and the same items again.
	if err := check(many[:MaxChecks]...); err != nil {
		t.Fatalf("a check of 200 items: %v", err)
	}
	if err := check(many[:MaxChecks]...); err != nil {
		t.Fatalf("the same 200 items checked again: %v", err)
	}
	if n := ckRows(f); n != MaxChecks {
		t.Fatalf("the store keeps %d checks of 200 items checked twice, want one each", n)
	}
}

// A file that is not in review yet is checked as any other: the checker reads it before its
// holder puts it in review. check answers each item with its kind, its hash and the check.
func TestCheckOfAFileNotInReview(t *testing.T) {
	f := ckOpen(t)
	f.write("src/new.py", "new = 1\n")
	f.write("openspec/specs/head/spec.md", "# spec\n")
	events := addEvents(t, f.e)
	res, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: "src/new.py", Hash: f.hash("src/new.py")},
		{Item: "w1:openspec/specs/head/spec.md", Hash: f.hash("openspec/specs/head/spec.md")}})
	if err != nil {
		t.Fatalf("a check of files not in review: %v", err)
	}
	if res.Project != "wp" || res.Worktree != "w1" || len(res.Items) != 2 || res.Next == "" {
		t.Fatalf("check answers %+v", res)
	}
	for i, want := range []CheckedItem{{Item: "w1:src/new.py", Kind: "code", Hash: f.hash("src/new.py")},
		{Item: "w1:openspec/specs/head/spec.md", Kind: "markdown", Hash: f.hash("openspec/specs/head/spec.md")}} {
		got := res.Items[i]
		if got.Item != want.Item || got.Kind != want.Kind || got.Hash != want.Hash || got.Check.By != "cx" || got.Check.At == "" {
			t.Errorf("item %d of check's answer: %+v, want %+v checked by cx", i, got, want)
		}
		if _, err := time.Parse(storeTime, got.Check.At); err != nil {
			t.Errorf("the check's time %q is no time of the store's", got.Check.At)
		}
	}
	// As an agent reads it.
	b, _ := json.Marshal(res)
	var m struct {
		Project, Worktree, Next string
		Items                   []map[string]any
	}
	if err := json.Unmarshal(b, &m); err != nil || len(m.Items) != 2 {
		t.Fatalf("check's answer as JSON: %s, %v", b, err)
	}
	for _, k := range []string{"item", "kind", "hash", "check"} {
		if _, ok := m.Items[0][k]; !ok {
			t.Errorf("an item of check's answer has no %q: %s", k, b)
		}
	}
	if c, _ := m.Items[0]["check"].(map[string]any); c["by"] != "cx" || c["at"] == nil {
		t.Errorf("the check of check's answer: %s", b)
	}
	// Nothing is in review, so nothing is told; once the files are seen, each says its check.
	if evs := addItemEvents(t, addDrain(events)); len(evs) != 0 {
		t.Errorf("a check of files not in review told %d items", len(evs))
	}
	if names := f.names(); len(names) != 0 {
		t.Fatalf("a check put %v in review", names)
	}
	f.look()
	for _, rel := range []string{"src/new.py", "openspec/specs/head/spec.md"} {
		if it := f.get(f.item(rel)); it == nil || it.Check == nil || it.Check.By != "cx" || it.Marked || it.By != "" {
			t.Errorf("%s once it waits: %+v, want its check and no mark", rel, it)
		}
	}
}

func TestCheckBindsToHash(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	old := f.hash("src/a.py")
	f.write("src/a.py", "a = 1  # edited\n")
	_, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: f.item("src/a.py"), Hash: old}})
	ckWant(t, "a check with an old hash", err, http.StatusConflict, "changed", "w1:src/a.py: changed since you read it")
	if n := ckRows(f); n != 0 {
		t.Fatalf("a check with an old hash wrote %d checks", n)
	}
	f.check("src/a.py")
	if err := ckMark(f, "src/a.py"); err != nil {
		t.Fatal(err)
	}
	f.write("src/a.py", "a = 2\n")
	if it := f.get(f.item("src/a.py")); it == nil || it.Check != nil {
		t.Fatalf("after a change the check still stands: %+v", it)
	}
	ckWant(t, "a mark after the file changed", ckMark(f, "src/a.py"), http.StatusConflict, "unchecked")
}

// One check per item, the newest: a new check takes the place of the one before, whoever made it.
func TestCheckReplacesBefore(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	f.look()
	if err := ckCheck(f, "cx", "src/a.py"); err != nil {
		t.Fatal(err)
	}
	first := f.get(f.item("src/a.py")).Check
	if first == nil || first.By != "cx" {
		t.Fatalf("the first check: %+v", first)
	}
	time.Sleep(2 * time.Millisecond)
	if err := ckCheck(f, "ag", "src/a.py"); err != nil {
		t.Fatalf("a check by a third type: %v", err)
	}
	if err := ckMark(f, "src/a.py"); err != nil {
		t.Fatal(err)
	}
	if it := f.get(f.item("src/a.py")); it == nil || it.Check == nil || it.Check.By != "ag" || it.Check.At <= first.At {
		t.Fatalf("the newer check does not stand: %+v, after %+v", it, first)
	}
	if n := ckRows(f); n != 1 {
		t.Fatalf("the store keeps %d checks of one item, want the newest alone", n)
	}
	// The holder's own type puts no check in the place of another's: it is refused, and the check
	// before stands.
	f.write("src/b.py", "b = 1\n")
	if err := ckCheck(f, "cx", "src/b.py"); err != nil {
		t.Fatal(err)
	}
	ckWant(t, "a check of the holder's type after another's", ckCheck(f, "cc", "src/b.py"), http.StatusConflict, "conflict", "cc holds w1")
	if err := ckMark(f, "src/b.py"); err != nil {
		t.Fatalf("a mark on the check that a refused one did not replace: %v", err)
	}
	if it := f.get(f.item("src/b.py")); it == nil || it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("the check before a refused one: %+v", it)
	}
	// The newer check is of the type the worktree then goes to: it took the place of cx's, so
	// none stands for the new holder, though cx checked the same bytes before.
	f.write("src/c.py", "c = 1\n")
	if err := ckCheck(f, "cx", "src/c.py"); err != nil {
		t.Fatal(err)
	}
	if err := ckCheck(f, "ag", "src/c.py"); err != nil {
		t.Fatal(err)
	}
	f.agent = f.take("ag").Agent
	ckWant(t, "cx's check replaced by one of the holder's own type", ckMark(f, "src/c.py"), http.StatusConflict, "unchecked",
		"w1:src/c.py: the check on it is of your own type (ag): a check counts only from another type")
	if err := ckCheck(f, "cx", "src/c.py"); err != nil {
		t.Fatal(err)
	}
	if err := ckMark(f, "src/c.py"); err != nil {
		t.Fatalf("a mark after cx checked again: %v", err)
	}
}

// An outer thing has no file and so no hash: its check names its kind and stands on the thing as
// it is put in review after it, until the thing is put in review again. It is never gated.
func TestCkOuterCheck(t *testing.T) {
	f := ckOpen(t)
	page := f.item("demo page")
	mark := func() {
		t.Helper()
		time.Sleep(2 * time.Millisecond) // a mark of an outer thing is its time
		if _, err := f.e.Mark(f.agent, ReviewIn{Item: "demo page", Kind: "outer", Need: wtYes(), Open: "http://127.0.0.1:9/demo"}); err != nil {
			t.Fatalf("the mark of an outer thing: %v", err)
		}
	}
	stands := func(what string, want bool) {
		t.Helper()
		it := f.get(page)
		if it == nil || it.Kind != "outer" || (it.Check != nil) != want || (want && it.Check.By != "cx") {
			t.Fatalf("%s: the outer thing is %+v, want a check standing: %v", what, it, want)
		}
	}
	// Checked before it is in review: the kind says what it is.
	res, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: "demo page", Kind: "outer"}})
	if err != nil {
		t.Fatalf("a check of an outer thing: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].Item != page || res.Items[0].Kind != "outer" || res.Items[0].Hash != "" || res.Items[0].Check.By != "cx" {
		t.Fatalf("check answers %+v", res)
	}
	mark()
	stands("put in review after its check", true)
	mark()
	stands("put in review again with no new check", false)
	// In review, it is checked without its kind; the check stands on it now and as next marked.
	if _, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: page}}); err != nil {
		t.Fatalf("an outer thing in review is checked without its kind: %v", err)
	}
	stands("checked while it is in review", true)
	mark()
	stands("put in review after that check", true)
	mark()
	stands("put in review once more", false)
	// Master's approval of an outer thing is never unchecked.
	it, err := f.e.ApproveOne(f.p.ID, ApproveIn{Item: page})
	if err != nil || it.State != "approved" || it.Unchecked {
		t.Fatalf("an outer thing approved with no check: %+v, %v", it, err)
	}
}

// A document that is no settled experiment record is not gated: a check of it is shown all the
// same.
func TestCkDocumentsNotGated(t *testing.T) {
	f := ckOpen(t)
	for rel, content := range map[string]string{
		"openspec/a.md":                         "a\n",
		"openspec/changes/add-head/proposal.md": "# proposal\n",
		"openspec/paper/main.tex":               "\\documentclass{article}\n",
	} {
		f.write(rel, content)
		if err := ckMark(f, rel); err != nil {
			t.Fatalf("%s: a mark with no check: %v", rel, err)
		}
		f.check(rel)
		if it := f.get(f.item(rel)); it == nil || it.Check == nil || it.Check.By != "cx" {
			t.Fatalf("%s: the check is not shown: %+v", rel, it)
		}
	}
}

func TestApproveUnchecked(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	f.write("src/b.py", "b = 1\n")
	f.look() // both wait for master, no agent having marked them
	f.check("src/b.py")
	f.approve("src/a.py")
	f.approve("src/b.py")
	if it := f.get(f.item("src/a.py")); it == nil || !it.Unchecked {
		t.Errorf("approved with no check: %+v", it)
	}
	if it := f.get(f.item("src/b.py")); it == nil || it.Unchecked || it.Check == nil || it.Check.By != "cx" {
		t.Errorf("approved with a check standing: %+v", it)
	}
	// An item that is not gated is never unchecked.
	f.write("openspec/d.md", "d\n")
	if err := ckMark(f, "openspec/d.md"); err != nil {
		t.Fatal(err)
	}
	f.approve("openspec/d.md")
	if it := f.get(f.doc("d.md")); it == nil || it.State != "approved" || it.Unchecked {
		t.Errorf("a document approved with no check: %+v", it)
	}
	// In review again, the item is no approval and says no unchecked: the check of what master
	// approved does not stand on what it is now.
	f.check("src/a.py")
	f.write("src/a.py", "a = 2\n")
	f.look()
	if it := f.get(f.item("src/a.py")); it == nil || it.State != "needs_review" || it.Unchecked || it.Check != nil {
		t.Errorf("waiting again: %+v", it)
	}
	f.mark("src/a.py")
	if it := f.get(f.item("src/a.py")); it == nil || !it.Marked || it.Unchecked {
		t.Errorf("marked again: %+v", it)
	}
	// The inbox carries the check too.
	f.write("src/c.py", "c = 1\n")
	f.mark("src/c.py")
	in, err := f.e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, en := range in {
		if en.Item != nil && en.Item.Item == f.item("src/c.py") {
			found = en.Item.Check != nil && en.Item.Check.By == "cx"
		}
	}
	if !found {
		t.Errorf("the inbox does not carry c.py's check: %+v", in)
	}
}

// The approval of a deletion is never unchecked: no checker reads a file that is gone.
func TestCkDeletionIsNeverUnchecked(t *testing.T) {
	f := ckOpen(t)
	f.write("src/a.py", "a = 1\n")
	f.merge()
	f.look()
	if err := os.Remove(filepath.Join(f.dir, "src", "a.py")); err != nil {
		t.Fatal(err)
	}
	f.look()
	if it := f.get(f.item("src/a.py")); it == nil || !it.Gone || it.Kind != "code" || it.Check != nil {
		t.Fatalf("the deleted code file: %+v, want a deletion that waits", it)
	}
	it, err := f.e.ApproveOne(f.p.ID, ApproveIn{Item: f.item("src/a.py"), Hash: "gone"})
	if err != nil || it.State != "approved" || it.Unchecked {
		t.Fatalf("the approval of a deletion of code: %+v, %v; want approved and not unchecked", it, err)
	}
}

func TestSettleGated(t *testing.T) {
	f := ckOpen(t)
	for _, c := range []struct {
		rel   string
		gated bool
	}{{"src/a.py", true}, {"openspec/a.md", false}} {
		f.write(c.rel, "a = 1\n")
		f.mark(c.rel)
		f.approve(c.rel, "merge the Discussion")
		f.send(SendIn{})
		f.write(c.rel, "a = 1  # merged\n")
		settle := func() error {
			_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(c.rel), Settle: true})
			return err
		}
		if !c.gated {
			if err := settle(); err != nil {
				t.Fatalf("%s: settle with no check: %v", c.rel, err)
			}
			continue
		}
		ckWant(t, c.rel+": settle with no check on the new bytes", settle(), http.StatusConflict, "unchecked",
			f.item(c.rel)+": no clean check of another type stands on it as it is now: an agent of another type than cc checks it (check), then settle it")
		// A check of the holder's own type lets no settle in: the holder's type is refused as a
		// checker, and the check of a type the worktree then goes to is the new holder's own.
		ckWant(t, c.rel+": the holder's own check of the new bytes", ckCheck(f, "cc", c.rel), http.StatusConflict, "conflict", "cc holds w1")
		if err := ckCheck(f, "ag", c.rel); err != nil {
			t.Fatal(err)
		}
		f.agent = f.take("ag").Agent
		ckWant(t, c.rel+": settle on a check of its own type", settle(), http.StatusConflict, "unchecked",
			f.item(c.rel)+": the check on it is of your own type (ag): a check counts only from another type")
		if it := f.get(f.item(c.rel)); it == nil || it.State != "approved" || it.NoteDone {
			t.Fatalf("after the refused settles: %+v", it)
		}
		f.check(c.rel)
		if err := settle(); err != nil {
			t.Fatalf("%s: settle with a check: %v", c.rel, err)
		}
		if it := f.get(f.item(c.rel)); it == nil || it.State != "approved" || !it.NoteDone || it.Base != f.hash(c.rel) {
			t.Fatalf("settled: %+v", it)
		}
	}
}

func TestCheckToldLive(t *testing.T) {
	f := ckOpen(t)
	f.write("openspec/a.md", "a\n")
	if err := ckMark(f, "openspec/a.md"); err != nil {
		t.Fatal(err)
	}
	events, done := f.e.Subscribe()
	defer done()
	f.check("openspec/a.md")
	deadline := time.After(2 * time.Second)
	for {
		select {
		case ev := <-events:
			if ev.Name != "items.changed" {
				continue
			}
			d, _ := ev.Data.(map[string]any)
			it, _ := d["review"].(*Item)
			if it != nil && it.Item == f.doc("a.md") && it.Check != nil && it.Check.By == "cx" {
				return
			}
		case <-deadline:
			t.Fatal("no items.changed with the check")
		}
	}
}

func TestCheckKeptAcrossRestartAndDeleted(t *testing.T) {
	dir := t.TempDir()
	cfg := Config{Var: filepath.Join(dir, "var"), Workspace: filepath.Join(dir, "ws")}
	e := fxOpen(t, cfg)
	f := fxOn(t, e, "cp", "w1")
	f.write("src/a.py", "a = 1\n")
	f.check("src/a.py")
	e.Close()
	e = fxOpen(t, cfg)
	if h, by := e.checkRowLocked("cp", f.item("src/a.py")); h != f.hash("src/a.py") || by != "cx" {
		t.Fatalf("after a restart the check is %q by %q", h, by)
	}
	// The holder is kept too, so the check still lets its mark in.
	g := ntOn(f, e)
	if err := ckMark(g, "src/a.py"); err != nil {
		t.Fatalf("a mark after the restart, on the check from before it: %v", err)
	}
	if it := g.get(f.item("src/a.py")); it == nil || it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("the item after the restart: %+v", it)
	}
	RgNotifyForget(t, e, f.p)
	var n int
	e.db.QueryRow(`SELECT count(*) FROM checks WHERE project = 'cp'`).Scan(&n)
	if n != 0 {
		t.Fatalf("a deleted project left %d checks", n)
	}
}
