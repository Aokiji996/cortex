package core

// Pins of Learn: a lesson goes level by level (its aim, its outline, every chapter's points, each
// chapter's text), each level a document master reviews. These tests hold the hub to what the
// lesson's rules and the page rest on: a check stands on a document and no mark of one is refused
// for want of it; an Ask (a comment of kind explain) sent on an approved chapter leaves it approved
// with its base, and the chapter put in review again shows the answer as the change since the
// approval; an Ask binds to the bytes master read; and the hash doc answers for a chapter is the
// hash of the same file as an item. The lesson's docs lie under openspec/ of a worktree, as every
// document does: its reader is the worktree's holder (type cc), which is told what master sends,
// and its checker an agent of another type (cx). Every top-level helper starts with lrn.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"hub/internal/gitx"
)

// The docs of the first topic, as the lesson's rules give them.
const (
	lrnGoal = "# Spherical Harmonics\n\n## Aim\nRead the view-dependent colour part of a splatting paper.\n\n" +
		"## Rests on\n- Vectors and unit directions: taken as known.\n\n" +
		"## Sources\n- [[3D Gaussian Splatting#View-dependent color with spherical harmonics]]\n\n" +
		"## Left out\n- Rotating the coefficients: not needed to read a colour.\n"

	lrnOutline = "# Spherical Harmonics\n\nAim: [goal.md](goal.md)\n\n" +
		"- [ ] [Sum of basis functions](01-sum-of-basis-functions.md): a function on the sphere is a weighted sum of fixed basis functions.\n" +
		"- [ ] [Bands](02-bands.md): band l has 2l+1 of them, so bands 0 to 3 hold 16.\n" +
		"- [ ] [Orthonormal](03-orthonormal.md): they are orthonormal, so a coefficient is one integral.\n"

	// A chapter at its points; line 12 is the heading of its third point, line 13 that point's
	// source.
	lrnPointsHead = "---\nlevel: points\n---\n# Bands\n\n" +
		"## Band $l$ is the $2l+1$ harmonic polynomials of degree $l$ in $x, y, z$, kept on the unit sphere\n" +
		"From: [[3D Gaussian Splatting#Real spherical harmonics]], \"Band $l$ consists of the $2l+1$ harmonic homogeneous polynomials\"\n\n" +
		"## Bands 0 to $L$ together hold $(L+1)^2$ functions: 1, 4, 9, 16\n" +
		"From: [[3D Gaussian Splatting#Real spherical harmonics]], \"Bands $0..L$ contain $(L+1)^2$ functions\"\n\n" +
		"## Band 0 is one constant, 0.2821; band 1 is three: $-0.4886\\,y$, $0.4886\\,z$, $-0.4886\\,x$\n" +
		"From: [[3D Gaussian Splatting#Real spherical harmonics]], the table's rows 0 to 3\n"
	lrnPointsTail = "\n## 3DGS stops at band 3: 16 numbers per colour channel of a Gaussian, 48 for RGB\n" +
		"From: [[3D Gaussian Splatting#Color of a Gaussian]] ($L = 3$); worked here: 3 × 16 = 48\n"
	lrnPoints = lrnPointsHead + lrnPointsTail

	// The answer to an Ask on that heading: a callout after the point's source, master's words
	// above the answer, the answer's own source last.
	lrnQuestion = "Why the minus on y and x, and none on z?"
	lrnAnswer   = "\n> [!question] " + lrnQuestion + "\n" +
		"> The signs are a convention, the Condon–Shortley phase, which the reference code's constants carry.\n" +
		">\n" +
		"> From: [[3D Gaussian Splatting#Real spherical harmonics]], \"The signs carry the Condon–Shortley phase\"\n"
	lrnAnswered = lrnPointsHead + lrnAnswer + lrnPointsTail

	// The chapter, by its path from the worktree's top.
	lrnChapter = "openspec/spherical-harmonics/02-bands.md"
)

// lrnOpen answers the fixture the lesson is written in: project demo, worktree w1 and its agent.
func lrnOpen(t *testing.T) *fx {
	t.Helper()
	return newFx(t)
}

// lrnMark is a reader's review {item, kind: "markdown", need: true} of a doc of the worktree.
func lrnMark(f *fx, rel string) error {
	_, err := f.e.Mark(f.agent, ReviewIn{Item: f.item(rel), Kind: "markdown", Need: wtYes()})
	return err
}

// lrnCheck is the checker's clean check as its role gives the call: the doc by its path from the
// worktree's top, the hash of the bytes it read, and its kind.
func lrnCheck(t *testing.T, f *fx, rel string) *CheckResult {
	t.Helper()
	var list []CheckIn
	call := fmt.Sprintf(`[{"item": %q, "hash": %q, "kind": "markdown"}]`, rel, f.hash(rel))
	if err := json.Unmarshal([]byte(call), &list); err != nil {
		t.Fatal(err)
	}
	r, err := f.e.Check(f.checker, f.p.ID, f.wt, list)
	if err != nil {
		t.Fatalf("check %s: %v", rel, err)
	}
	return r
}

// lrnInReview writes a doc of the lesson, has a checker check it and its reader mark it.
func lrnInReview(t *testing.T, f *fx, rel, content string) {
	t.Helper()
	f.write(rel, content)
	lrnCheck(t, f, rel)
	if err := lrnMark(f, rel); err != nil {
		t.Fatalf("mark %s: %v", rel, err)
	}
}

// lrnApproved has master approve a doc as it is now and send the approval, and the reader read
// it; it answers the hash master approved.
func lrnApproved(t *testing.T, f *fx, rel string) string {
	t.Helper()
	hash := f.hash(rel)
	f.approve(rel)
	f.send(SendIn{})
	if r := sndTold(t, f, "the approval of "+rel, 0, 1, 0); r.Approved[0].Item != f.item(rel) {
		t.Fatalf("the reader's read of the approval of %s: %+v", rel, r.Approved)
	}
	return hash
}

// lrnAsk is master's Send of one Ask as the page writes it: a round on the chapter, bound to the
// hash master was shown, with one comment of kind explain on a passage.
func lrnAsk(t *testing.T, item, hash string, line int, quote, words string) SendIn {
	t.Helper()
	q, _ := json.Marshal(quote)
	w, _ := json.Marshal(words)
	body := fmt.Sprintf(`{"rounds": [{"item": %q, "hash": %q, "comments": [{"anchor": {"lines": [%d, %d], "quote": %s}, "text": %s, "kind": "explain"}]}]}`,
		item, hash, line, line, q, w)
	var in SendIn
	if err := json.Unmarshal([]byte(body), &in); err != nil {
		t.Fatal(err)
	}
	return in
}

// lrnItem answers the item of a doc of the worktree; it fails when the doc is not in review.
func lrnItem(t *testing.T, f *fx, rel string) *Item {
	t.Helper()
	it := f.get(f.item(rel))
	if it == nil {
		t.Fatalf("%s is not in review in %s", f.item(rel), f.p.ID)
	}
	return it
}

// lrnJSON is an item as items answers it on the wire.
func lrnJSON(t *testing.T, it *Item) string {
	t.Helper()
	b, err := json.Marshal(it)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// lrnWant fails unless err is a refusal of status and code whose words hold each of words.
func lrnWant(t *testing.T, what string, err error, status int, code string, words ...string) {
	t.Helper()
	rvRefusal(t, what, err, status, code)
	addWantWords(t, what, err, status, words...)
}

// The hub records a clean check of a lesson's doc, by an agent of another type than its
// reader's, and shows it on the item while the file is still those bytes, and refuses no mark of
// a document for want of one: that a lesson's doc is checked before master sees it is the
// harness's rule, and the page says who checked.
func TestLrnCheckStandsAndGatesNoMark(t *testing.T) {
	f := lrnOpen(t)
	// A mark with no check is taken: of the documents, the hub gates openspec/experiments/ alone.
	const goal = "openspec/spherical-harmonics/goal.md"
	f.write(goal, lrnGoal)
	if err := lrnMark(f, goal); err != nil {
		t.Fatalf("a mark of a document with no check: %v", err)
	}
	it := lrnItem(t, f, goal)
	if it.State != "needs_review" || it.Kind != "markdown" || it.By != "cc" || it.Check != nil {
		t.Fatalf("the aim marked with no check: %+v", it)
	}
	if js := lrnJSON(t, it); !strings.Contains(js, `"check":null`) {
		t.Errorf("an item no check stands on does not answer check: null: %s", js)
	}
	// The checker's check of the aim in review stands on it, by its type.
	r := lrnCheck(t, f, goal)
	if it = lrnItem(t, f, goal); it.Check == nil || it.Check.By != "cx" || it.Check.At == "" {
		t.Fatalf("the aim after its check: %+v", it)
	}
	if len(r.Items) != 1 || r.Items[0].Check != *it.Check {
		t.Errorf("the check answers %+v, the item says %+v", r.Items, it.Check)
	}
	// A doc not in review yet is checked first, by its kind, and the mark after it shows the check.
	const outline = "openspec/spherical-harmonics/index.md"
	f.write(outline, lrnOutline)
	r = lrnCheck(t, f, outline)
	if r.Project != f.p.ID || r.Worktree != f.wt || len(r.Items) != 1 || r.Items[0].Item != f.item(outline) || r.Items[0].Kind != "markdown" ||
		r.Items[0].Hash != f.hash(outline) || r.Items[0].Check.By != "cx" || r.Items[0].Check.At == "" {
		t.Fatalf("the check of a doc not in review: %+v", r)
	}
	if f.get(f.item(outline)) != nil {
		t.Fatalf("a check put the outline in review")
	}
	if err := lrnMark(f, outline); err != nil {
		t.Fatalf("the mark after the check: %v", err)
	}
	it = lrnItem(t, f, outline)
	if it.State != "needs_review" || it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("the outline marked after its check: %+v", it)
	}
	if js := lrnJSON(t, it); !strings.Contains(js, `"check":{"by":"cx","at":"`) {
		t.Errorf("the item does not answer check: {by, at}: %s", js)
	}
	// The check stands on the bytes it named: the doc changed, none stands, and the mark of the
	// changed doc is still taken.
	f.write(outline, lrnOutline+"- [ ] [Cutting at a low band](04-band-limit.md): cutting at a low band keeps the smooth part.\n")
	if it = lrnItem(t, f, outline); it.Check != nil || it.Marked {
		t.Fatalf("the outline changed after its check: check %+v, marked %v; want none", it.Check, it.Marked)
	}
	if err := lrnMark(f, outline); err != nil {
		t.Fatalf("the mark of the changed outline: %v", err)
	}
	if it = lrnItem(t, f, outline); it.Check != nil {
		t.Fatalf("a mark brought back the check of other bytes: %+v", it.Check)
	}
	lrnCheck(t, f, outline)
	if it = lrnItem(t, f, outline); it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("the outline checked again: %+v", it)
	}
	// A check of bytes that are no longer the file's is refused, and the check that stands stays.
	// (That the reader's own type does not check: holders_test.go.)
	_, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: goal, Hash: gitx.BlobHash([]byte("other bytes\n"))}})
	lrnWant(t, "a check of other bytes", err, http.StatusConflict, "changed", f.item(goal)+": changed since you read it")
	if it = lrnItem(t, f, goal); it.Check == nil || it.Check.By != "cx" {
		t.Fatalf("a refused check took the aim's check away: %+v", it)
	}
	// Master approves the checked aim: nothing says unchecked.
	f.approve(goal)
	if it = lrnItem(t, f, goal); it.State != "approved" || it.Unchecked || it.Check == nil {
		t.Fatalf("the checked aim approved: %+v", it)
	}
}

// An Ask is a comment of kind explain that master's Send carries for a chapter, also one approved
// and sent long ago. The chapter stays approved with its base and holds the question; its reader
// is told; and once the reader put the chapter in review again, master is shown the answer alone
// as the change since the approval.
func TestLrnAskOnAnApprovedChapter(t *testing.T) {
	f := lrnOpen(t)
	e, chapter := f.e, f.item(lrnChapter)
	lrnInReview(t, f, lrnChapter, lrnPoints)
	// The approval is held until master's Send.
	approved := f.hash(lrnChapter)
	f.approve(lrnChapter)
	if it := lrnItem(t, f, lrnChapter); it.State != "approved" || !it.Held || it.Base != approved {
		t.Fatalf("the chapter approved, not sent: %+v", it)
	}
	f.send(SendIn{})
	if it := lrnItem(t, f, lrnChapter); it.State != "approved" || it.Held || len(it.Comments) != 0 {
		t.Fatalf("the chapter approved and sent: %+v", it)
	}
	// The reader reads the approval; after its read nothing waits for it.
	if r := sndTold(t, f, "the chapter's approval", 0, 1, 0); r.Approved[0].Item != chapter || r.Approved[0].Kind != "markdown" || r.Approved[0].Note != "" {
		t.Fatalf("the reader's read of the approval: %+v", r.Approved)
	}

	// Master selects "-0.4886\,y" in the heading on line 12, asks, and sends.
	res := f.send(lrnAsk(t, chapter, approved, 12, `-0.4886\,y`, lrnQuestion))
	if res.Comments != 1 || res.Approvals != 0 {
		t.Fatalf("the Send of the Ask: %+v", res)
	}
	it := lrnItem(t, f, lrnChapter)
	if it.State != "approved" || it.Base != approved || it.Hash != approved || it.Held || it.Note != "" || it.By != "cc" {
		t.Fatalf("the chapter after the Ask: %+v; want approved, its base and its reader kept", it)
	}
	if len(it.Comments) != 1 || it.Comments[0].Kind != "explain" || it.Comments[0].Text != lrnQuestion {
		t.Fatalf("the Ask on the chapter: %+v", it.Comments)
	}
	var anchor struct {
		Lines []int  `json:"lines"`
		Quote string `json:"quote"`
	}
	if err := json.Unmarshal(it.Comments[0].Anchor, &anchor); err != nil || len(anchor.Lines) != 2 || anchor.Lines[0] != 12 || anchor.Lines[1] != 12 || anchor.Quote != `-0.4886\,y` {
		t.Fatalf("the Ask's passage is kept as %s (%v)", it.Comments[0].Anchor, err)
	}
	if f.inInbox(chapter) {
		t.Errorf("an approved chapter that holds an Ask waits for master")
	}
	// It reaches the chapter's reader: the approved chapter with its base and the question on its
	// passage, and no approval again.
	r := sndTold(t, f, "the Ask", 1, 0, 0)
	if rc := r.Comments[0]; rc.Item != chapter || rc.Kind != "markdown" || rc.State != "approved" || rc.Base != approved ||
		rc.Comments[0].Kind != "explain" || rc.Comments[0].Text != lrnQuestion || string(rc.Comments[0].Anchor) != string(it.Comments[0].Anchor) {
		t.Errorf("the reader's read of the Ask: %+v", rc)
	}
	// A question left empty asks "Explain this passage", and is kept beside the first; an Ask
	// names its passage.
	f.send(lrnAsk(t, chapter, approved, 9, `$(L+1)^2$`, ""))
	it = lrnItem(t, f, lrnChapter)
	if it.State != "approved" || len(it.Comments) != 2 || it.Comments[1].Kind != "explain" || it.Comments[1].Text != "Explain this passage" {
		t.Fatalf("the chapter after a second Ask with no words: %+v", it)
	}
	// The chapter holds both questions; the second alone is unread.
	sndUnread(t, f, "a second Ask after the first was read", 1)
	_, err := e.Send(f.p.ID, SendIn{Rounds: []RoundIn{{Item: chapter, Hash: approved, Comments: []CommentIn{{Kind: "explain", Text: "why?"}}}}})
	lrnWant(t, "an Ask with no passage", err, http.StatusBadRequest, "invalid", "an explain is on a passage: give its anchor")

	// The reader writes the answer at the passage; the checker checks it; the chapter is put in
	// review again.
	lrnInReview(t, f, lrnChapter, lrnAnswered)
	answered := f.hash(lrnChapter)
	it = lrnItem(t, f, lrnChapter)
	if it.State != "needs_review" || it.Base != approved || it.Hash != answered || len(it.Comments) != 0 || !it.Marked ||
		it.Check == nil || it.Check.By != "cx" || it.By != "cc" {
		t.Fatalf("the answered chapter in review: %+v; want needs_review on the approved base, the questions dropped", it)
	}
	// The questions are dropped with the mark, the one never read too: nothing is left to read.
	sndNothing(t, f, "the chapter put in review again")
	if !f.inInbox(chapter) {
		t.Errorf("the answered chapter does not wait for master")
	}
	// What master is shown as the change since the approval is the answer, and nothing else.
	diff, err := e.Diff(f.p.ID, chapter)
	if err != nil {
		t.Fatalf("Diff: %v", err)
	}
	var added, removed []string
	for _, line := range strings.Split(diff, "\n") {
		switch {
		case strings.HasPrefix(line, "+++"), strings.HasPrefix(line, "---"):
		case strings.HasPrefix(line, "+"):
			added = append(added, line[1:])
		case strings.HasPrefix(line, "-"):
			removed = append(removed, line[1:])
		}
	}
	// The answer's lines in their order, and the one empty line that sets it apart (which of the
	// two empty lines around it a diff calls the new one is the diff's own choice).
	words := func(lines []string) (out []string, empty int) {
		for _, l := range lines {
			if l == "" {
				empty++
				continue
			}
			out = append(out, l)
		}
		return out, empty
	}
	got, empty := words(added)
	want, _ := words(strings.Split(lrnAnswer, "\n"))
	if strings.Join(got, "\n") != strings.Join(want, "\n") || empty != 1 || len(removed) != 0 {
		t.Fatalf("the change since the approval adds\n%q\nand removes %q; want only the answer\n%q", added, removed, want)
	}
	base, err := e.Serve(f.p.ID, chapter, false, true)
	if err != nil || base.Base != "approved" || base.Hash != approved || string(base.Content) != lrnPoints {
		t.Fatalf("the chapter's base: %+v, %v; want the approved points", base, err)
	}
	// The base items answers is a blob the project's repository holds: a checker reads the same
	// change in the worktree.
	out, err := rvGitTry(f.dir, "diff", "--no-color", approved, "--", lrnChapter)
	if err != nil || !strings.Contains(out, "+> [!question] "+lrnQuestion) {
		t.Errorf("git diff <base> -- <file> in the worktree: %v\n%s", err, out)
	}
	// Master approves the change: the answered chapter is the base from then on.
	f.approve(lrnChapter)
	if it = lrnItem(t, f, lrnChapter); it.State != "approved" || it.Base != answered || it.Unchecked {
		t.Fatalf("the answered chapter approved: %+v", it)
	}
}

// An Ask binds to the bytes master read and needs the chapter's item: a round on a file that is
// not in review is refused, and a round that names other bytes than the file's refuses the whole
// Send, every other question of it too.
func TestLrnAskBindsToTheBytesShown(t *testing.T) {
	f := lrnOpen(t)
	e := f.e
	// A chapter that lies in the folder and is not in review: it is merged, and as it was merged.
	const never = "openspec/spherical-harmonics/03-orthonormal.md"
	f.write(never, "---\nlevel: points\n---\n# Orthonormal\n")
	f.merge()
	f.look()
	_, err := e.Send(f.p.ID, lrnAsk(t, f.item(never), f.hash(never), 4, "Orthonormal", "why?"))
	lrnWant(t, "an Ask on a file that is not in review", err, http.StatusNotFound, "not_found", f.item(never)+" is not in review in "+f.p.ID)
	if f.get(f.item(never)) != nil {
		t.Fatalf("a refused Ask made an item")
	}
	// Two approved chapters; master asks on both, and one changed since master read it.
	const other = "openspec/spherical-harmonics/01-sum-of-basis-functions.md"
	lrnInReview(t, f, lrnChapter, lrnPoints)
	lrnInReview(t, f, other, "---\nlevel: points\n---\n# Sum of basis functions\n")
	shown := lrnApproved(t, f, lrnChapter)
	lrnApproved(t, f, other)
	f.write(lrnChapter, lrnAnswered)
	in := lrnAsk(t, f.item(other), f.hash(other), 4, "basis functions", "which ones?")
	in.Rounds = append(in.Rounds, lrnAsk(t, f.item(lrnChapter), shown, 12, `-0.4886\,y`, lrnQuestion).Rounds...)
	_, err = e.Send(f.p.ID, in)
	lrnWant(t, "an Ask on bytes that are no longer the chapter's", err, http.StatusConflict, "changed", f.item(lrnChapter)+": changed since it was shown")
	for _, rel := range []string{other, lrnChapter} {
		if it := lrnItem(t, f, rel); it.State != "approved" || len(it.Comments) != 0 {
			t.Errorf("%s after the refused Send: %+v; want approved, holding nothing", rel, it)
		}
	}
	// Nothing of the refused Send is kept for the reader, and none of it reaches it.
	if n := rvCount(t, e, `SELECT count(*) FROM comments`); n != 0 {
		t.Errorf("the refused Send wrote %d comments", n)
	}
	sndNothing(t, f, "the reader after the refused Send")
	// Asked again on the bytes as they are, the same Send is taken, and both questions reach the
	// reader.
	in.Rounds[1].Hash = f.hash(lrnChapter)
	if res := f.send(in); res.Comments != 2 {
		t.Fatalf("the Send on the bytes shown: %+v", res)
	}
	r := sndTold(t, f, "the Send on the bytes shown", 2, 0, 0)
	sndWant(t, "the questions the reader reads", sndSaid(r),
		f.item(other)+" markdown approved: [explain] which ones?",
		f.item(lrnChapter)+" markdown approved: [explain] "+lrnQuestion)
}

// Learn draws a chapter from doc; the review binds to the item's hash. Both are the hash of the
// same bytes, whatever the file's line endings and first bytes, and whatever the worktree's git
// would filter.
func TestLrnDocHashIsTheItemsHash(t *testing.T) {
	f := lrnOpen(t)
	e := f.e
	// The worktree's own git would turn line endings; no hash here may.
	f.write(".gitattributes", "*.md text eol=lf\n")
	for i, tc := range []struct{ name, content string }{
		{"as written", lrnPoints},
		{"an answered chapter", lrnAnswered},
		{"CRLF line endings", strings.ReplaceAll(lrnPoints, "\n", "\r\n")},
		{"a byte-order mark", bom + lrnPoints},
		{"no final newline", strings.TrimSuffix(lrnPoints, "\n")},
	} {
		inDocs := fmt.Sprintf("spherical-harmonics/%02d-bands.md", i+1) // from the openspec folder
		rel := "openspec/" + inDocs
		item := f.item(rel)
		f.write(rel, tc.content)
		doc, err := e.Doc(f.p.ID, f.wt, inDocs)
		if err != nil {
			t.Fatalf("%s: doc: %v", tc.name, err)
		}
		if !bytes.Equal(doc.Content, []byte(tc.content)) {
			t.Fatalf("%s: doc answers other bytes than the file's", tc.name)
		}
		// The checker's own way to the hash, and the hub's of a file of the worktree.
		if own := rvGit(t, f.dir, "hash-object", "--no-filters", "--", rel); own != doc.Hash {
			t.Errorf("%s: doc answers %s, git hash-object --no-filters %s", tc.name, doc.Hash, own)
		}
		if own := f.hash(rel); own != doc.Hash {
			t.Fatalf("%s: doc answers %s, the hash a check names is %s", tc.name, doc.Hash, own)
		}
		f.check(rel) // a check on the hash doc answers
		if err := lrnMark(f, rel); err != nil {
			t.Fatalf("%s: mark: %v", tc.name, err)
		}
		it := lrnItem(t, f, rel)
		if it.Hash != doc.Hash || it.Check == nil {
			t.Fatalf("%s: the item's hash is %s (check %+v), doc answers %s", tc.name, it.Hash, it.Check, doc.Hash)
		}
		if s, err := e.Serve(f.p.ID, item, false, false); err != nil || s.Hash != doc.Hash || !bytes.Equal(s.Content, doc.Content) {
			t.Fatalf("%s: the item's file is served as %+v, %v; doc answers %s", tc.name, s, err, doc.Hash)
		}
		// An approval and an Ask bound to the hash of doc are taken, and the base is that hash.
		if _, err := e.Approve(f.p.ID, item, doc.Hash); err != nil {
			t.Fatalf("%s: an approval on the hash of doc: %v", tc.name, err)
		}
		f.send(lrnAsk(t, item, doc.Hash, 4, "Bands", ""))
		if it = lrnItem(t, f, rel); it.State != "approved" || it.Base != doc.Hash || len(it.Comments) != 1 {
			t.Fatalf("%s: approved and asked on the hash of doc: %+v", tc.name, it)
		}
	}
}
