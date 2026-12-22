package core

// Tests of the fixes to the additions: a file touched without a change is no change, a holder that
// was replaced stays replaced, and a picture link to another place is never followed.

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hub/internal/sys"
)

// ---- a file touched without a change ----

// addFixWays are the two ways a file is in review: an agent marked it, or no agent did and a look
// found it changed.
var addFixWays = []string{"marked", "unmarked"}

// addFixInReview writes openspec/a.md in the fixture's worktree and has it in review one of the
// two ways; it answers the file.
func addFixInReview(f *fx, way string) string {
	f.t.Helper()
	f.write("openspec/a.md", "one\n")
	if way == "marked" {
		f.mark("openspec/a.md")
	} else {
		f.look()
	}
	if it := f.get(f.doc("a.md")); it == nil || it.State != "needs_review" || it.Marked != (way == "marked") {
		f.t.Fatalf("the fixture's item (%s) is %+v", way, it)
	}
	return filepath.Join(f.docs, "a.md")
}

// TestAddFixLookTouchIsNoChange: a file whose time moved but whose bytes are those told before
// sends no items.changed; a real change still does, once.
func TestAddFixLookTouchIsNoChange(t *testing.T) {
	for _, way := range addFixWays {
		t.Run(way, func(t *testing.T) {
			f := newFx(t)
			doc := addFixInReview(f, way)
			events := addEvents(t, f.e)
			f.look()
			if evs := addDrain(events); len(evs) != 0 {
				t.Fatalf("a look at a file that did not move sent %+v", evs)
			}

			at := time.Now().Add(time.Hour)
			touch := func() {
				t.Helper()
				at = at.Add(2 * time.Second)
				if err := os.Chtimes(doc, at, at); err != nil {
					t.Fatal(err)
				}
			}
			touch()
			f.look()
			if n := len(addItemEvents(t, addDrain(events))); n != 0 {
				t.Errorf("a touch without a change sent %d items.changed, want 0", n)
			}
			rvWrite(t, doc, "one\n") // the same bytes saved again
			touch()
			f.look()
			if n := len(addItemEvents(t, addDrain(events))); n != 0 {
				t.Errorf("the same bytes saved again sent %d items.changed, want 0", n)
			}

			rvWrite(t, doc, "two\n") // the same size, other bytes
			touch()
			f.look()
			changed := addItemEvents(t, addDrain(events))
			if len(changed) != 1 {
				t.Errorf("a real change sent %d items.changed, want 1: %v", len(changed), changed)
			}
			if len(changed) == 0 {
				t.FailNow()
			}
			if review, _ := changed[0]["review"].(map[string]any); review == nil || review["hash"] != rvHash(t, doc) {
				t.Errorf("the event of the change carries %v, want the hash of the file now", changed[0])
			}
			// What the event told is what the next looks compare with.
			touch()
			f.look()
			f.look()
			if n := len(addItemEvents(t, addDrain(events))); n != 0 {
				t.Errorf("a touch after the change was told sent %d items.changed, want 0", n)
			}
		})
	}
}

// TestAddFixLookTouchAfterStart: the first look after a start notes what the files hold, so a
// touch right after a start is no change either.
func TestAddFixLookTouchAfterStart(t *testing.T) {
	for _, way := range addFixWays {
		t.Run(way, func(t *testing.T) {
			root := t.TempDir()
			cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
			e1 := fxOpen(t, cfg)
			doc := addFixInReview(fxOn(t, e1, "look", "w1"), way)
			e1.Close()

			e := fxOpen(t, cfg)
			events := addEvents(t, e)
			at := time.Now().Add(time.Hour)
			if err := os.Chtimes(doc, at, at); err != nil {
				t.Fatal(err)
			}
			fxLook(e)
			if n := len(addItemEvents(t, addDrain(events))); n != 0 {
				t.Errorf("a touch right after a start sent %d items.changed, want 0", n)
			}
			rvWrite(t, doc, "one and two\n")
			fxLook(e)
			if n := len(addItemEvents(t, addDrain(events))); n != 1 {
				t.Errorf("a change after a start sent %d items.changed, want 1", n)
			}
		})
	}
}

// ---- a holder that was replaced ----

// TestAddFixReplacedHolderStaysReplacedAfterARestart: an agent whose worktree another took, also
// one of its own type, is refused from then on (409 replaced, naming the holder now), while the
// one that took it is not; the store keeps who holds what, so no old id outlives a restart.
func TestAddFixReplacedHolderStaysReplacedAfterARestart(t *testing.T) {
	root := t.TempDir()
	cfg := Config{Var: filepath.Join(root, "var"), Workspace: filepath.Join(root, "ws")}
	e1 := fxOpen(t, cfg)
	f := fxOn(t, e1, "demo", "w1")
	g := f.other("w2")
	old := f.agent
	r, err := e1.Take("cc", TakeIn{Dir: f.dir, Terminal: "term_2"})
	if err != nil || r.Agent != "demo/w1~2" || r.Replaced == nil || r.Replaced.Client != "cc" {
		t.Fatalf("the take that replaces a holder of the same type: %+v, %v", r, err)
	}
	held := *f.state().Holder
	if held.Client != "cc" || held.Terminal != "term_2" || held.Gen != 2 || held.Since == "" {
		t.Fatalf("the holder after the take: %+v", held)
	}
	holds := func(e *Engine, when string) {
		t.Helper()
		err := e.Holds("cc", old)
		rvRefusal(t, "the agent whose worktree was taken, "+when, err, http.StatusConflict, "replaced")
		addWantWords(t, "the agent whose worktree was taken, "+when, err, http.StatusConflict, old, "demo/w1", "cc", held.Since)
		_, err = e.Read(context.Background(), old)
		rvRefusal(t, "its read, "+when, err, http.StatusConflict, "replaced")
		_, err = e.Done(old, "done")
		rvRefusal(t, "its done, "+when, err, http.StatusConflict, "replaced")
		if err := e.Holds("cc", r.Agent); err != nil {
			t.Errorf("the agent that took the worktree is refused %s: %v", when, err)
		}
		if err := e.Holds("cc", g.agent); err != nil {
			t.Errorf("the holder of another worktree is refused %s: %v", when, err)
		}
		// A call that names no type is no agent's.
		dlvWantStatus(t, "a call of no type, "+when, e.Holds("", r.Agent), http.StatusBadRequest)
	}
	holds(e1, "before a restart")
	if err := e1.Close(); err != nil {
		t.Fatal(err)
	}

	// The same store and the same workspace, opened again.
	e := fxOpen(t, cfg)
	f.e, g.e = e, e
	holds(e, "after a restart")
	if h := f.state().Holder; h == nil || *h != held {
		t.Errorf("the holder after a restart: %+v, want %+v", h, held)
	}
	if h := g.state().Holder; h == nil || h.Gen != 1 || h.Client != "cc" {
		t.Errorf("the holder of the other worktree after a restart: %+v", h)
	}
	// The count of the worktree's holders goes on from the store.
	r3, err := e.Take("cx", TakeIn{Dir: f.dir})
	if err != nil || r3.Agent != "demo/w1~3" || r3.Replaced == nil || r3.Replaced.Client != "cc" || r3.Replaced.Since != held.Since {
		t.Fatalf("the take after a restart: %+v, %v", r3, err)
	}
	rvRefusal(t, "the holder of before the restart, replaced after it", e.Holds("cc", r.Agent), http.StatusConflict, "replaced")
}

// ---- a picture link to another place ----

// TestAddFixAssetRefusesAnotherPlace: a link with a URL scheme or to //host is refused, also where
// a file lies at the place the link would reach as a path.
func TestAddFixAssetRefusesAnotherPlace(t *testing.T) {
	f := newFx(t)
	f.write("openspec/notes/plan.md", "![fig](http://example.com/a.png)\n")
	f.mark("openspec/notes/plan.md")
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00binary\x00")
	for _, rel := range []string{"notes/http:/example.com/a.png", "notes/https:/example.com/a.png", "notes/file:/etc/a.png",
		"notes/javascript:alert(1).png", "notes/x:a.png", "example.com/a.png", "h/a.png"} {
		if sys.Windows && strings.Contains(rel, ":") {
			continue // no such name there: the links below are refused all the same
		}
		rvWriteBytes(t, filepath.Join(f.docs, filepath.FromSlash(rel)), png)
	}
	// The doc as an item in review, and as a doc that tree lists, of its worktree.
	for _, doc := range []struct{ worktree, item string }{{"", f.doc("notes/plan.md")}, {f.wt, "notes/plan.md"}} {
		// The files are there: a plain link to them is served.
		for _, link := range []string{"/h/a.png", "/example.com/a.png", "../h/a.png"} {
			if _, _, err := f.e.Asset("demo", doc.worktree, doc.item, link); err != nil {
				t.Fatalf("a plain link %q of %s to a picture that is there was refused: %v", link, doc.item, err)
			}
		}
		for _, link := range []string{"http://example.com/a.png", "https://example.com/a.png", "file:///etc/a.png", "file:/etc/a.png",
			"javascript:alert(1).png", "x:a.png", "//example.com/a.png", "//h/a.png", "///h/a.png"} {
			_, _, err := f.e.Asset("demo", doc.worktree, doc.item, link)
			dlvWantStatus(t, "Asset("+doc.item+", "+link+")", err, http.StatusNotFound)
		}
	}
}
