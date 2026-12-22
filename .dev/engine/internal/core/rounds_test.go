package core

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// Master's feedback over several items at once, of two worktrees: one transaction, all or
// nothing, a refusal naming its item, and each item's comments to the holder of its worktree.
// (That each holder is woken once, and none by a refused round: the wake's.)
func TestRoundsOverSeveralItems(t *testing.T) {
	f := apvSetup(t)
	e := f.e
	w2 := sndOther(t, f, "w2")
	a, b, code, demo := f.doc("a.md"), f.doc("b.md"), w2.item("src/loss.py"), f.item("the demo")
	f.write("openspec/b.md", "two\n")
	f.mark("openspec/b.md")
	w2.write("src/loss.py", "def loss():\n    return 0\n")
	w2.mark("src/loss.py")
	if _, err := e.Review(f.agent, demo, "outer", true, "http://127.0.0.1:1/demo"); err != nil {
		t.Fatal(err)
	}
	ha, hb := f.hash("openspec/a.md"), f.hash("openspec/b.md")
	hc := w2.hash("src/loss.py")

	events := addEvents(t, e)
	before := rvCount(t, e, `SELECT count(*) FROM comments`)

	// ---- refused: nothing is written, nothing is told, and the refusal names the item ----
	ok := func(text string) []CommentIn { return []CommentIn{{Text: text}} }
	bad := []struct {
		what   string
		rounds []RoundIn
		status int
		words  []string
	}{
		{"no rounds", nil, http.StatusBadRequest, []string{"at least one"}},
		{"an empty list of rounds", []RoundIn{}, http.StatusBadRequest, []string{"at least one"}},
		{"one file changed since it was shown", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("fine")},
			{Item: code, Hash: strings.Repeat("0", 40), Comments: ok("why 0")},
		}, http.StatusConflict, []string{code + ": changed since it was shown"}},
		{"an anchor that is no object", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("fine")},
			{Item: b, Hash: hb, Comments: []CommentIn{{Text: "ok"}, {Anchor: json.RawMessage(`[1]`), Text: "bad"}}},
		}, http.StatusBadRequest, []string{b + ": comment 2: anchor is a JSON object"}},
		{"an item not in review", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("fine")},
			{Item: f.doc("gone.md"), Hash: ha, Comments: ok("x")},
		}, http.StatusNotFound, []string{f.doc("gone.md") + " is not in review"}},
		{"an item named twice", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("one")},
			{Item: a, Hash: ha, Comments: ok("two")},
		}, http.StatusBadRequest, []string{a + ": named twice"}},
		{"an item with no comments", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("one")},
			{Item: b, Hash: hb},
		}, http.StatusBadRequest, []string{b + ": a round of comments holds at least one comment"}},
		{"an item with no hash", []RoundIn{
			{Item: b, Comments: ok("x")},
		}, http.StatusBadRequest, []string{b + ": hash is required"}},
		{"an anchor on an outer thing", []RoundIn{
			{Item: a, Hash: ha, Comments: ok("fine")},
			{Item: demo, Comments: []CommentIn{{Anchor: json.RawMessage(`{"lines":[1,1]}`), Text: "x"}}},
		}, http.StatusBadRequest, []string{demo + ": ", "outer"}},
		{"an item with too many comments", []RoundIn{
			{Item: a, Hash: ha, Comments: make([]CommentIn, MaxRound+1)},
		}, http.StatusBadRequest, []string{a + ": ", "at most 200"}},
		{"too many items", make([]RoundIn, MaxRound+1), http.StatusBadRequest, []string{"at most 200 items"}},
	}
	for _, c := range bad {
		_, err := e.Rounds(f.p.ID, c.rounds)
		addWantWords(t, c.what, err, c.status, c.words...)
	}
	if after := rvCount(t, e, `SELECT count(*) FROM comments`); after != before {
		t.Errorf("refused rounds wrote %d comments", after-before)
	}
	if n := rvCount(t, e, `SELECT count(*) FROM reviews WHERE state = 'commented'`); n != 0 {
		t.Errorf("refused rounds commented %d items", n)
	}
	if evs := addDrain(events); len(evs) != 0 {
		t.Errorf("refused rounds sent events %+v", evs)
	}
	sndUnread(t, f, "w1 after the refused rounds", 0)
	sndUnread(t, w2, "w2 after the refused rounds", 0)

	// ---- taken: three items, one transaction ----
	items, err := e.Rounds(f.p.ID, []RoundIn{
		{Item: a, Hash: ha, Comments: []CommentIn{{Anchor: json.RawMessage(`{"lines":[1,1],"quote":"one"}`), Text: " why one "}, {Text: "and the whole"}}},
		{Item: code, Hash: hc, Comments: []CommentIn{{Anchor: json.RawMessage(`{"lines":[2,2],"quote":"    return 0"}`), Text: "zero?"}}},
		{Item: demo, Comments: []CommentIn{{Text: ""}}},
	})
	if err != nil {
		t.Fatalf("Rounds: %v", err)
	}
	if len(items) != 3 || items[0].Item != a || items[1].Item != code || items[2].Item != demo {
		t.Fatalf("Rounds answered %+v, want the three items in the order sent", items)
	}
	for _, it := range items {
		if it.State != "commented" {
			t.Errorf("%s is %s after the round, want commented", it.Item, it.State)
		}
	}
	if len(items[0].Comments) != 2 || items[0].Comments[0].Text != "why one" || len(items[1].Comments) != 1 ||
		items[2].Comments[0].Text != "rejected" || items[0].Comments[0].At != items[1].Comments[0].At {
		t.Errorf("the rounds were kept as %+v", items)
	}
	if it := apvItem(t, f, b); it.State != "needs_review" || len(it.Comments) != 0 {
		t.Errorf("an item not in the rounds changed: %+v", it)
	}
	// One items.changed per item, one inbox.changed.
	evs := addDrain(events)
	if n := len(addItemEvents(t, evs)); n != 3 {
		t.Errorf("the rounds sent %d items.changed, want 3 (one per item)", n)
	}
	inbox := 0
	for _, ev := range evs {
		if ev.Name == "inbox.changed" {
			inbox++
		}
	}
	if inbox != 1 {
		t.Errorf("the rounds sent %d inbox.changed, want 1", inbox)
	}
	// Each item's comments go to the holder of its worktree, and to no other.
	sndUnread(t, w2, "w2 before any read", 1)
	r := sndTold(t, f, "w1's part of the rounds", 3, 0, 0)
	sndWant(t, "the comments w1's holder reads", sndSaid(r),
		a+" markdown commented: [comment] why one [comment] and the whole",
		demo+" outer commented: [comment] rejected")
	for _, rc := range r.Comments {
		if rc.Item == a && string(rc.Comments[0].Anchor) != `{"lines":[1,1],"quote":"one"}` {
			t.Errorf("the comment on a passage of a.md reads the anchor %s", rc.Comments[0].Anchor)
		}
	}
	r = sndTold(t, w2, "w2's part of the rounds", 1, 0, 0)
	sndWant(t, "the comments w2's holder reads", sndSaid(r), code+" code commented: [comment] zero?")

	// ---- the old shapes are unchanged: their refusals name no item in front ----
	_, err = e.Comments(f.p.ID, b, strings.Repeat("0", 40), ok("x"))
	if err == nil || err.Error() != b+" changed since it was shown: look at it again" {
		t.Errorf("a round on one item refused as %v", err)
	}
	_, err = e.Comment(f.p.ID, b, json.RawMessage(`"x"`), "bad", hb)
	if err == nil || err.Error() != "anchor is a JSON object" {
		t.Errorf("one comment with a bad anchor: %v", err)
	}
	if it, err := e.Comment(f.p.ID, b, nil, "fine", hb); err != nil || it.State != "commented" || len(it.Comments) != 1 {
		t.Errorf("one comment: %+v, %v", it, err)
	}
	// A round on one item answers its own faults before the project is looked up, as it always has.
	_, err = e.Comments("nope", b, hb, nil)
	addWantWords(t, "an empty round on an unknown project", err, http.StatusBadRequest, "a round of comments holds at least one comment")
	_, err = e.Comments("nope", b, hb, make([]CommentIn, MaxRound+1))
	addWantWords(t, "a round too long on an unknown project", err, http.StatusBadRequest, "at most 200")
	if err != nil && strings.HasPrefix(err.Error(), b) {
		t.Errorf("a round on one item named the item in front: %v", err)
	}
}
