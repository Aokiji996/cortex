package events

import "testing"

func TestEveryListenerHearsAndOneBehindIsLetGo(t *testing.T) {
	var h Hub
	h.Emit("nobody", 0) // no listener: nothing happens
	fast, leaveFast := h.Subscribe()
	defer leaveFast()
	slow, leaveSlow := h.Subscribe()
	for i := range backlog {
		h.Emit("papers.changed", i)
		if ev := <-fast; ev.Name != "papers.changed" || ev.Data != i {
			t.Fatal(ev)
		}
	}
	h.Emit("papers.changed", backlog) // the slow one is full: it is let go
	if ev := <-fast; ev.Data != backlog {
		t.Fatal(ev)
	}
	n := 0
	for range slow {
		n++
	}
	if n != backlog {
		t.Fatalf("the slow listener had %d events before its channel closed", n)
	}
	leaveSlow() // leaving after being let go does nothing
	leaveFast()
	leaveFast()
	if _, ok := <-fast; ok {
		t.Fatal("a channel left open")
	}
}
