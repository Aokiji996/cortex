package core

// Regressions of round 6's review: the away switch read and turned in one step, since when a
// failed message has not been told, and which of a folder's documents names a section. Every
// top-level helper starts with rg6.

import (
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// rg6Open opens a hub with a Notifier on a channel, which gathers a question for soon and an
// item for after. An empty store or workspace is a temporary one; named, they are opened again.
func rg6Open(t *testing.T, varDir, ws string, ch Channel, soon, after time.Duration) (*Engine, *Notifier) {
	t.Helper()
	n := NewNotifier(after, ch, nil)
	n.Soon = soon
	return fxOpen(t, Config{Var: varDir, Workspace: ws, Notify: n}), n
}

func rg6Away(t *testing.T, e *Engine, on bool) {
	t.Helper()
	if _, err := e.SetAway(on); err != nil {
		t.Fatalf("SetAway(%v): %v", on, err)
	}
}

// rg6Ask is a question of the fixture's agent to master.
func rg6Ask(t *testing.T, f *fx, question string) {
	t.Helper()
	if _, err := f.e.Ask(f.agent, AskInput{Question: question, Options: dlvOptions("yes", "no")}); err != nil {
		t.Fatalf("ask: %v", err)
	}
}

// Master turns the switch off, and on again just after Notify read it as off: Notify stands as
// the store does, on, and what waits leaves.
func TestRg6SwitchTurnedOnJustAfterItWasReadOff(t *testing.T) {
	ch := &dlvChannel{}
	e, n := rg6Open(t, "", "", ch, 150*time.Millisecond, 150*time.Millisecond)
	f := fxOn(t, e, "demo", "w1")
	rg6Away(t, e, true)
	// The look at the switch is the hub's; right after its first answer of off, master turns
	// it on again.
	look := n.follow
	var once sync.Once
	n.follow = func() bool {
		on := look()
		if !on {
			once.Do(func() { e.SetAway(true) })
		}
		return on
	}
	rg6Ask(t, f, "Go?")
	rg6Away(t, e, false) // the look for the question is armed already and finds the switch off
	dlvEventually(t, "the message leaves once the switch is on again", 3*time.Second, func() bool {
		_, sent := ch.snapshot()
		return len(sent) == 1
	})
	n.mu.Lock()
	on := n.on
	n.mu.Unlock()
	if st := e.NotifyStatus(); !st.Away || !on {
		t.Fatalf("the store says away %v, Notify stands %v; want both on", st.Away, on)
	}
}

// A failed message's since is when its first try failed and stays there; at moves with each try.
// Both are kept across a restart.
func TestRg6FailedSinceIsTheFirstFailure(t *testing.T) {
	ch := &dlvChannel{fail: 1 << 30}
	root := t.TempDir()
	varDir, ws := filepath.Join(root, "var"), filepath.Join(root, "ws")
	e, _ := rg6Open(t, varDir, ws, ch, 20*time.Millisecond, 20*time.Millisecond)
	f := fxOn(t, e, "demo", "w1")
	rg6Away(t, e, true)
	rg6Ask(t, f, "Go?")
	dlvEventually(t, "the first try failed", 3*time.Second, func() bool { return len(e.NotifyStatus().Failed) == 1 })
	first := e.NotifyStatus().Failed[0]
	if first.Since == "" || first.Since > first.At {
		t.Fatalf("after the first try: since %q, at %q", first.Since, first.At)
	}
	dlvEventually(t, "it was tried three times", 5*time.Second, func() bool {
		f := e.NotifyStatus().Failed
		return len(f) == 1 && f[0].Tries >= 3
	})
	later := e.NotifyStatus().Failed[0]
	if later.Since != first.Since || later.At <= first.Since {
		t.Fatalf("after %d tries: since %q, at %q; want since still %q and at after it", later.Tries, later.Since, later.At, first.Since)
	}
	// The store keeps both.
	e.Close()
	var since, at string
	e2, _ := rg6Open(t, varDir, ws, &dlvChannel{fail: 1 << 30}, time.Hour, time.Hour)
	if err := e2.db.QueryRow(`SELECT since, at FROM messages`).Scan(&since, &at); err != nil {
		t.Fatalf("the kept message: %v", err)
	}
	failed := e2.NotifyStatus().Failed
	if len(failed) != 1 || failed[0].Since != first.Since || failed[0].Since != since || failed[0].At != at {
		t.Fatalf("after a restart: %+v (store: since %q, at %q); want since %q", failed, since, at, first.Since)
	}
}

// Of two documents in one folder, the one that names the section is found however the name is
// spelt in its braces.
func TestRg6DocumentNamesTheSectionInAnySpelling(t *testing.T) {
	for _, tc := range []struct{ name, input string }{
		{"spaces", `\input{ sections/s1 }`},
		{"dot slash", `\input{./sections/s1}`},
		{"dot slash and ending", `\include{ ./sections/s1.tex }`},
		{"import", `\import{sections/}{s1}`},
		{"import with spaces", `\import{ ./sections/ }{ s1.tex }`},
		{"subfile", `\subfile{sections/s1}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFx(t)
			// The other document comes first by name and does not name the section.
			f.write("openspec/p/appendix.tex", "\\documentclass{article}\n\\begin{document}\n\\input{sections/s10}\nalone\n\\end{document}\n")
			rvWriteBytes(t, filepath.Join(f.docs, "p/appendix.pdf"), cmpPDF("appendix"))
			f.write("openspec/p/main.tex", "\\documentclass{article}\n\\begin{document}\n% \\input{sections/zz}\n"+tc.input+"\n\\end{document}\n")
			rvWriteBytes(t, filepath.Join(f.docs, "p/main.pdf"), cmpPDF("main"))
			f.write("openspec/p/sections/s1.tex", "\\section{One}\n")
			f.mark("openspec/p/sections/s1.tex")
			s, err := f.e.Serve(f.p.ID, f.doc("p/sections/s1.tex"), true, false)
			if err != nil {
				t.Fatalf("%s: Serve(compiled): %v", tc.input, err)
			}
			if s.Compiled != "openspec/p/main.pdf" {
				t.Fatalf("%s: the section's compiled PDF is %s; want openspec/p/main.pdf", tc.input, s.Compiled)
			}
		})
	}
}
