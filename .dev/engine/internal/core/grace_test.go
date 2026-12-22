package core

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A file gone for less than the grace keeps its item as it was; a marked file that master never
// approved and that does not stand in what it is compared with, gone for longer, leaves review at a
// look.
func TestSweepWaitsOutTheGrace(t *testing.T) {
	e := fxOpen(t, Config{MissingGrace: 300 * time.Millisecond})
	f := fxOn(t, e, "g", "w1")
	rel, item := "openspec/a.md", "w1:openspec/a.md"
	doc := filepath.Join(f.dir, filepath.FromSlash(rel))
	f.write(rel, "one\n")
	if _, err := e.Review(f.agent, item, "markdown", true, ""); err != nil {
		t.Fatal(err)
	}
	as := func(when string) *Item {
		t.Helper()
		items, _ := e.Items("g", "", "")
		if len(items) != 1 || items[0].Item != item || items[0].State != "needs_review" || items[0].By != "cc" || items[0].Gone {
			t.Fatalf("%s: %+v", when, items)
		}
		return &items[0]
	}
	os.Remove(doc)
	f.look()
	as("a file gone for a moment left review")
	f.write(rel, "one\n") // back, as after a checkout
	time.Sleep(400 * time.Millisecond)
	f.look()
	if it := as("a file that came back left review"); !it.Marked {
		t.Fatalf("a file that came back as it was is no longer marked: %+v", it)
	}
	os.Remove(doc)
	f.look()
	as("a file just gone left review before the grace")
	time.Sleep(400 * time.Millisecond)
	f.look()
	if items, _ := e.Items("g", "", ""); len(items) != 0 {
		t.Fatalf("a file gone past the grace is still in review: %+v", items)
	}
}
