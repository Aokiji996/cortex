package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// Master's feedback over several items in one request: {rounds: [{item, hash, comments}, …]}.
// Refused shapes name the item, write nothing, send no event and give the worktree's holder
// nothing to read; taken, it answers the items, sends one items.changed per item and one
// inbox.changed, and the holder reads the whole of it in one read. (That the holder's terminal is
// woken once belongs to the wake's own tests.)
func TestE2ERoundsOverSeveralItems(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rounds")
	f.hold(t)
	writeFile(t, f.doc("a.md"), []byte("alpha\nbeta\n"))
	writeFile(t, f.path("src/loss.py"), []byte("def loss():\n    return 0\n"))
	writeFile(t, f.path("src/data.py"), []byte("rows = []\n"))
	f.mark(t, "openspec/a.md")
	f.mark(t, "src/loss.py")
	f.mark(t, "src/data.py")
	a, loss, data := f.docItem("a.md"), f.item("src/loss.py"), f.item("src/data.py")
	ha, hl, hd := f.hash(t, "openspec/a.md"), f.hash(t, "src/loss.py"), f.hash(t, "src/data.py")
	f.read(t)
	events := addStream(t, e)
	post := func(body any) httpResp {
		t.Helper()
		return e.do(t, "POST", "/v1/projects/rounds/comments", body)
	}
	message := func(r httpResp) string {
		var b struct {
			Error struct{ Message string } `json:"error"`
		}
		json.Unmarshal(r.body, &b)
		return b.Error.Message
	}
	one := []map[string]any{{"text": "x"}}
	many := make([]any, 201)
	for i := range many {
		many[i] = map[string]any{"item": a, "hash": ha, "comments": one}
	}

	// ---- refused: nothing written, nothing told, the item named ----
	refused := []struct {
		what   string
		body   any
		status int
		words  string
	}{
		{"one file changed since it was shown", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": one},
			map[string]any{"item": loss, "hash": strings.Repeat("0", 40), "comments": one},
		}}, 409, loss + ": changed since it was shown"},
		{"a comment with an anchor that is no object", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": one},
			map[string]any{"item": data, "hash": hd, "comments": []any{map[string]any{"text": "a"}, map[string]any{"anchor": 3, "text": "b"}}},
		}}, 400, data + ": comment 2: anchor is a JSON object"},
		{"an explain with no anchor", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": []any{map[string]any{"kind": "explain"}}},
		}}, 400, a + ": an explain is on a passage"},
		{"a kind that is none", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": []any{map[string]any{"kind": "praise", "text": "x"}}},
		}}, 400, a + ": kind is comment, explain or approve"},
		{"an item not in review", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": one},
			map[string]any{"item": f.docItem("nope.md"), "hash": ha, "comments": one}}}, 404, f.docItem("nope.md") + " is not in review in rounds"},
		{"an item named twice", map[string]any{"rounds": []any{
			map[string]any{"item": a, "hash": ha, "comments": one}, map[string]any{"item": a, "hash": ha, "comments": one}}}, 400, a + ": named twice"},
		{"201 items", map[string]any{"rounds": many}, 400, "at most 200"},
		{"an empty list", map[string]any{"rounds": []any{}}, 400, "at least one"},
		{"rounds that is no list", map[string]any{"rounds": map[string]any{"item": a}}, 400, "rounds is a list"},
		{"a round that is null", map[string]any{"rounds": []any{nil}}, 400, "rounds is a list"},
		{"a comment that is null", map[string]any{"rounds": []any{map[string]any{"item": a, "hash": ha, "comments": []any{nil}}}}, 400, "rounds is a list"},
		{"a round with no comments", map[string]any{"rounds": []any{map[string]any{"item": a, "hash": ha}}}, 400, a + ": a round of comments holds at least one"},
		{"item beside rounds", map[string]any{"item": a, "rounds": []any{map[string]any{"item": a, "hash": ha, "comments": one}}}, 400, "send rounds alone"},
		{"comments beside rounds", map[string]any{"comments": one, "rounds": []any{map[string]any{"item": a, "hash": ha, "comments": one}}}, 400, "send rounds alone"},
		{"text beside rounds", map[string]any{"text": "", "rounds": []any{map[string]any{"item": a, "hash": ha, "comments": one}}}, 400, "send rounds alone"},
	}
	for _, c := range refused {
		r := post(c.body)
		if r.status != c.status || !strings.Contains(message(r), c.words) {
			t.Errorf("%s: HTTP %d %s, want %d saying %q", c.what, r.status, r.body, c.status, c.words)
		}
	}
	// A round on an item with no row is refused so by the Send too: 404 not_found, the item named.
	if r := e.do(t, "POST", "/v1/projects/rounds/send", map[string]any{"rounds": []any{
		map[string]any{"item": a, "hash": ha, "comments": one}, map[string]any{"item": f.docItem("nope.md"), "hash": ha, "comments": one}}}); r.status != 404 ||
		r.errCode() != "not_found" || message(r) != f.docItem("nope.md")+" is not in review in rounds" {
		t.Errorf("a Send with a round on an item with no row: HTTP %d %s", r.status, r.body)
	}
	for _, it := range e.items(t, "rounds") {
		if it.State != "needs_review" || len(it.Comments) != 0 {
			t.Errorf("refused rounds changed %s: %+v", it.Item, it)
		}
	}
	if extra := addItemsChanged(t, events, 500*time.Millisecond); len(extra) != 0 {
		t.Errorf("refused rounds sent items.changed: %+v", extra)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Commented != 0 || w.Waits != 3 {
		t.Errorf("refused rounds gave the holder something to read: %+v", w)
	}
	if rd := f.read(t); len(rd.Comments) != 0 {
		t.Errorf("refused rounds told the holder %+v", rd)
	}

	// ---- taken: two files of code and a doc, in one request ----
	anchor := map[string]any{"lines": []int{2, 2}, "quote": "    return 0"}
	r := post(map[string]any{"rounds": []any{
		map[string]any{"item": loss, "hash": hl, "comments": []any{
			map[string]any{"anchor": anchor, "text": "why zero"},
			map[string]any{"text": "and name it"},
		}},
		map[string]any{"item": data, "hash": hd, "comments": one},
		map[string]any{"item": a, "hash": ha, "comments": []any{map[string]any{"text": "  "}}},
	}})
	if r.status != 201 {
		t.Fatalf("rounds over three items: HTTP %d %s, want 201", r.status, r.body)
	}
	var got struct {
		Items []itemT `json:"items"`
	}
	r.decode(t, &got)
	if len(got.Items) != 3 || got.Items[0].Item != loss || len(got.Items[0].Comments) != 2 ||
		got.Items[1].Item != data || got.Items[2].Item != a || got.Items[2].Comments[0].Text != "rejected" {
		t.Fatalf("rounds answered %+v", got.Items)
	}
	for _, it := range got.Items {
		if it.State != "commented" || it.Hash == "" || it.Last != "commented" {
			t.Errorf("%s after the rounds: %+v, want commented with its hash", it.Item, it)
		}
	}
	// One items.changed per item, one inbox.changed for the request, and worktrees.changed.
	var names []string
	inbox, worktrees := 0, 0
	end := time.After(1500 * time.Millisecond)
gather:
	for {
		select {
		case ev := <-events:
			switch ev.name {
			case "items.changed":
				var c addChangedT
				json.Unmarshal([]byte(ev.data), &c)
				names = append(names, c.Item)
				if c.Review == nil || c.Review.State != "commented" || c.Review.Hash == "" || len(c.Review.Comments) == 0 {
					t.Errorf("items.changed of %s does not carry the item as it is: %s", c.Item, ev.data)
				}
			case "inbox.changed":
				inbox++
			case "worktrees.changed":
				worktrees++
			}
		case <-end:
			break gather
		}
	}
	if len(names) != 3 || inbox != 1 || worktrees != 1 {
		t.Errorf("rounds sent items.changed for %v, %d inbox.changed and %d worktrees.changed, want the three items, 1 and 1", names, inbox, worktrees)
	}
	// The holder is given the whole of it at once: four comments unread, each item with its own.
	if w := f.worktree(t, "w1"); w.Unread != 4 || w.UnreadSince == "" || w.Commented != 3 || w.Waits != 0 {
		t.Errorf("the worktree after the rounds: %+v, want 4 comments unread", w)
	}
	rd := f.read(t)
	byItem := map[string]int{}
	for _, it := range rd.Comments {
		byItem[it.Item] = len(it.Comments)
		if it.State != "commented" {
			t.Errorf("read brings %s as %s", it.Item, it.State)
		}
		if it.Item == loss {
			var back map[string]any
			if json.Unmarshal(it.Comments[0].Anchor, &back) != nil || e2eJSON(t, back) != e2eJSON(t, anchor) || it.Comments[0].Text != "why zero" || it.Kind != "code" {
				t.Errorf("the comment on the code as read: %+v (anchor %s)", it, it.Comments[0].Anchor)
			}
		}
	}
	if len(rd.Comments) != 3 || byItem[loss] != 2 || byItem[data] != 1 || byItem[a] != 1 || len(rd.Approved) != 0 {
		t.Errorf("the holder's read brought %v", byItem)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 {
		t.Errorf("the worktree after the read: %+v", w)
	}

	// ---- the two old shapes answer as they did ----
	if r := post(map[string]any{"item": a, "hash": ha, "text": "one more"}); r.status != 201 {
		t.Errorf("one comment: HTTP %d %s", r.status, r.body)
	}
	if r := post(map[string]any{"item": a, "hash": ha, "comments": one, "rounds": nil}); r.status != 201 {
		t.Errorf("a round on one item with rounds null beside it: HTTP %d %s", r.status, r.body)
	}
	if r := post(map[string]any{"item": a, "hash": strings.Repeat("0", 40), "text": "x"}); r.status != 409 || message(r) != a+" changed since it was shown: look at it again" {
		t.Errorf("one comment on a changed file: HTTP %d %s", r.status, r.body)
	}
	// The comments of the earlier Sends stay on the item beside the new ones, and only the new
	// ones are unread.
	if it := e.item(t, "rounds", a); it == nil || len(it.Comments) != 3 {
		t.Errorf("a.md after two more Sends: %+v, want three comments", it)
	}
	if rd := f.read(t); len(rd.Comments) != 1 || rd.Comments[0].Item != a || len(rd.Comments[0].Comments) != 2 {
		t.Errorf("the read after two more Sends: %+v, want the two new comments", rd)
	}
	// Put in review again, the item's comments are dropped at once.
	f.mark(t, "openspec/a.md")
	if it := e.item(t, "rounds", a); it == nil || it.State != "needs_review" || len(it.Comments) != 0 {
		t.Errorf("a.md put in review again: %+v, want no comment", it)
	}

	// ---- evidence takes no decision: master's comments on it make an item that waits for no one ----
	const evRel = "openspec/changes/depth/findings/run.md"
	writeFile(t, f.path(evRel), []byte("# Run\n\nloss 0.3\n"))
	ev := f.item(evRel)
	if r := e.do(t, "POST", "/v1/projects/rounds/approve", map[string]any{"item": ev, "hash": f.hash(t, evRel)}); r.status == 200 {
		t.Errorf("an approval of evidence was taken: %s", r.body)
	}
	waits := f.worktree(t, "w1").Waits
	r = post(map[string]any{"rounds": []any{map[string]any{"item": ev, "hash": f.hash(t, evRel), "comments": []any{map[string]any{"text": "which seed"}}}}})
	got.Items = nil
	r.decode(t, &got)
	if r.status != 201 || len(got.Items) != 1 || got.Items[0].Item != ev || got.Items[0].State != "evidence" || got.Items[0].Kind != "markdown" || len(got.Items[0].Comments) != 1 {
		t.Fatalf("a comment on evidence: HTTP %d %s, want its item in state evidence", r.status, r.body)
	}
	for _, en := range e.inbox(t) {
		if en.Item != nil && en.Item.Item == ev {
			t.Errorf("evidence waits in the inbox: %+v", en.Item)
		}
	}
	if w := f.worktree(t, "w1"); w.Waits != waits || w.Unread != 1 {
		t.Errorf("the worktree after a comment on evidence: %+v, want %d waiting and the comment unread", w, waits)
	}
	if rd := f.read(t); len(rd.Comments) != 1 || rd.Comments[0].Item != ev || rd.Comments[0].State != "evidence" || rd.Comments[0].Comments[0].Text != "which seed" {
		t.Errorf("the read of the comment on evidence: %+v", rd)
	}
	// It is never put in review; its holder takes it out when the comment is dealt with.
	if out := f.mcp.call(t, "review", map[string]any{"agent": f.agent, "item": evRel, "need": true}); !out.IsErr || !strings.Contains(out.Text, "is evidence") {
		t.Errorf("evidence put in review: %+v", out)
	}
	f.mcp.ok(t, "review", map[string]any{"agent": f.agent, "item": evRel, "need": false})
	if it := e.item(t, "rounds", ev); it != nil {
		t.Errorf("the evidence item after it was taken out: %+v", it)
	}
}
