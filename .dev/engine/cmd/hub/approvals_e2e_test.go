package main

// End to end, through a real hub process and real MCP servers: master's approval waits for
// master's Send, then reaches the worktree's holder through its read, once; and the items tool
// answers where the items stand, by state and kind.

import (
	"strings"
	"testing"
)

func TestE2EApprovalReachesTheHolder(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "apv")
	f.hold(t)
	item, other := f.docItem("goal.md"), f.docItem("proposal.md")
	writeFile(t, f.doc("goal.md"), []byte("# Goal\n\none line\n"))
	writeFile(t, f.doc("proposal.md"), []byte("# Proposal\n"))
	f.mark(t, "openspec/goal.md")
	f.mark(t, "openspec/proposal.md")
	// A second worktree of the project, with a holder of its own: it is told nothing of the first.
	dir2 := e2eWorktree(t, f.repo, "w2")
	second := startMCPAs(t, e.url, "ag")
	tk2 := second.take(t, dir2)

	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Waits != 2 {
		t.Fatalf("the worktree before master decided: %+v", w)
	}
	hash := f.approve(t, item)

	// The approval waits for master's Send: nothing is unread, and a read brings nothing.
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.Held != 1 || w.Approved != 1 || w.Waits != 1 {
		t.Errorf("the worktree before master's Send: %+v, want the approval held and nothing unread", w)
	}
	if rd := f.read(t); len(rd.Approved) != 0 {
		t.Errorf("the holder's read before master's Send: %+v", rd.Approved)
	}
	if r := e.do(t, "POST", "/v1/projects/apv/send", map[string]any{}); r.status != 200 {
		t.Fatalf("send: HTTP %d %s", r.status, r.body)
	}
	// Then it is the holder's of that worktree, and of no other.
	w := f.worktree(t, "w1")
	if w.Unread != 1 || w.UnreadSince == "" || w.Held != 0 || w.Settled {
		t.Fatalf("the worktree after the Send: %+v, want 1 unread, nothing held, not settled while an item waits", w)
	}
	if w2 := f.worktree(t, "w2"); w2 == nil || w2.Unread != 0 {
		t.Errorf("the other worktree after the Send: %+v, want nothing unread", w2)
	}
	if rd := second.read(t, tk2.Agent); len(rd.Approved) != 0 {
		t.Errorf("the other worktree's holder was told the approval: %+v", rd.Approved)
	}
	// items marks nothing read: the approval is still unread after it.
	type standT struct {
		Project string  `json:"project"`
		Items   []itemT `json:"items"`
	}
	var st standT
	f.mcp.ok(t, "items", map[string]any{"agent": f.agent}).decode(t, &st)
	got := map[string]string{}
	for _, i := range st.Items {
		got[i.Item] = i.State
	}
	if st.Project != "apv" || len(got) != 2 || got[item] != "approved" || got[other] != "needs_review" {
		t.Errorf("items: %+v", st)
	}
	if w := f.worktree(t, "w1"); w.Unread != 1 {
		t.Fatalf("items read the approval: %d unread, want 1", w.Unread)
	}
	rd := f.read(t)
	if len(rd.Approved) != 1 || rd.Approved[0].Item != item || rd.Approved[0].Kind != "markdown" || rd.Approved[0].At == "" || rd.Approved[0].Note != "" ||
		len(rd.Comments) != 0 || rd.Settled {
		t.Fatalf("the holder's read: %+v, want the one approval", rd)
	}
	if rd := f.read(t); len(rd.Approved) != 0 {
		t.Errorf("an approval the holder read is said again: %+v", rd.Approved)
	}
	if w := f.worktree(t, "w1"); w.Unread != 0 || w.UnreadSince != "" {
		t.Errorf("the worktree after the read: %+v", w)
	}

	// Approving again what is approved already and has not changed is the same approval: it is
	// not told again.
	if r := e.do(t, "POST", "/v1/projects/apv/approve", map[string]any{"item": item, "hash": hash}); r.status != 200 {
		t.Fatalf("approve again: HTTP %d %s", r.status, r.body)
	}
	if it := e.item(t, "apv", item); it == nil || it.State != "approved" || it.Held {
		t.Errorf("the item approved again: %+v, want it approved with nothing held", it)
	}
	if r := e.do(t, "POST", "/v1/projects/apv/send", map[string]any{}); r.status != 400 {
		t.Errorf("a Send after the same approval again: HTTP %d %s, want 400: nothing waits to be sent", r.status, r.body)
	}
	if rd := f.read(t); len(rd.Approved) != 0 {
		t.Errorf("the same approval was told again: %+v", rd.Approved)
	}

	// Where the items stand, by state and kind, for any agent.
	st = standT{}
	second.ok(t, "items", map[string]any{"project": "apv", "state": "needs_review"}).decode(t, &st)
	if len(st.Items) != 1 || st.Items[0].Item != other {
		t.Errorf("items with state needs_review: %+v", st.Items)
	}
	for kind, n := range map[string]int{"markdown": 2, "docs": 2, "outer": 0, "code": 0} {
		st = standT{}
		f.mcp.ok(t, "items", map[string]any{"agent": f.agent, "kind": kind}).decode(t, &st)
		if len(st.Items) != n {
			t.Errorf("items of kind %s: %d, want %d: %+v", kind, len(st.Items), n, st.Items)
		}
	}
	st = standT{}
	second.ok(t, "items", map[string]any{"agent": tk2.Agent}).decode(t, &st)
	if st.Project != "apv" || len(st.Items) != 0 {
		t.Errorf("items by the agent of the worktree that holds none: %+v", st)
	}
	if bad := f.mcp.call(t, "items", map[string]any{"agent": f.agent, "state": "done"}); !bad.IsErr || !strings.Contains(bad.Text, "state is needs_review, commented, approved, evidence or standing") {
		t.Errorf("a state that is none was not refused in words: %+v", bad)
	}
	if bad := f.mcp.call(t, "items", map[string]any{"agent": f.agent, "kind": "word"}); !bad.IsErr || !strings.Contains(bad.Text, "kind is docs, markdown") {
		t.Errorf("a kind that is none was not refused in words: %+v", bad)
	}
}
