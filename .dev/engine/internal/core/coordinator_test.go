package core

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// The coordinator of a project names its terminal, and one line told for the project is sent
// there through the wake's command; the hub keeps no line.

func TestCoordinatorNamedAndTold(t *testing.T) {
	k := &wkWakes{}
	e := fxOpen(t, Config{Wake: k.wake})
	fxProject(t, e, "library")
	events, end := e.Subscribe()
	defer end()

	if c, err := e.Coordinator("library"); err != nil || c.Terminal != "" || c.Since != "" || c.Project != "library" {
		t.Fatalf("a project with no coordinator named: %+v %v", c, err)
	}
	var refusal *Error
	if _, err := e.TellCoordinator(context.Background(), "library", "job 1 asked"); !errors.As(err, &refusal) || refusal.Status != 409 ||
		!strings.Contains(refusal.Message, "no coordinator is named for library") {
		t.Fatalf("a line with no coordinator named: %v", err)
	}
	if len(k.all()) != 0 {
		t.Fatalf("a line was sent with no coordinator named: %+v", k.all())
	}

	c, err := e.SetCoordinator("library", "  term_coord_1 ")
	if err != nil || c.Terminal != "term_coord_1" || c.Since == "" {
		t.Fatalf("naming the coordinator: %+v %v", c, err)
	}
	if !fxNamed(drain(events), "coordinator.changed") {
		t.Error("naming the coordinator told the stream nothing")
	}
	// Naming the same terminal again changes nothing, and tells nothing.
	again, err := e.SetCoordinator("library", "term_coord_1")
	if err != nil || again != c {
		t.Fatalf("naming the same terminal again: %+v %v, want %+v", again, err, c)
	}
	if fxNamed(drain(events), "coordinator.changed") {
		t.Error("naming the same terminal again told the stream")
	}

	sent, err := e.TellCoordinator(context.Background(), "library", "  job 1 asked · Search for papers: splats  ")
	if err != nil || !sent.Sent || sent.Terminal != "term_coord_1" || sent.Project != "library" {
		t.Fatalf("a line for the coordinator: %+v %v", sent, err)
	}
	got := k.all()
	if len(got) != 1 || got[0].Terminal != "term_coord_1" || got[0].Project != "library" ||
		got[0].Body() != "job 1 asked · Search for papers: splats" || got[0].Subject() != "hub: a line for the coordinator of library" {
		t.Fatalf("the line as it was sent: %+v", got)
	}

	// Another terminal takes the place of the one named; none named again refuses the line.
	if c, err := e.SetCoordinator("library", "term_coord_2"); err != nil || c.Terminal != "term_coord_2" {
		t.Fatalf("naming another terminal: %+v %v", c, err)
	}
	k.reset()
	if _, err := e.TellCoordinator(context.Background(), "library", "job 2 asked"); err != nil || k.all()[0].Terminal != "term_coord_2" {
		t.Fatalf("a line after another terminal was named: %v %+v", err, k.all())
	}
	if c, err := e.SetCoordinator("library", ""); err != nil || c.Terminal != "" || c.Since != "" {
		t.Fatalf("naming none: %+v %v", c, err)
	}
	if _, err := e.TellCoordinator(context.Background(), "library", "job 3 asked"); !errors.As(err, &refusal) || refusal.Status != 409 {
		t.Fatalf("a line after none was named: %v", err)
	}
}

// drain answers the events that wait on a subscription now.
func drain(c <-chan Event) []Event {
	var out []Event
	for {
		select {
		case ev := <-c:
			out = append(out, ev)
		default:
			return out
		}
	}
}

func TestCoordinatorRefusals(t *testing.T) {
	k := &wkWakes{do: func(context.Context, Wake) error { return errors.New("exit status 1: no terminal term_gone") }}
	e := fxOpen(t, Config{Wake: k.wake})
	fxProject(t, e, "library")
	var refusal *Error
	if _, err := e.SetCoordinator("nope", "term_1"); !errors.As(err, &refusal) || refusal.Status != 404 {
		t.Errorf("a coordinator for a project that is not there: %v", err)
	}
	if _, err := e.Coordinator("nope"); !errors.As(err, &refusal) || refusal.Status != 404 {
		t.Errorf("the coordinator of a project that is not there: %v", err)
	}
	for _, terminal := range []string{"two\nlines", strings.Repeat("t", 201)} {
		if _, err := e.SetCoordinator("library", terminal); !errors.As(err, &refusal) || refusal.Status != 400 {
			t.Errorf("terminal %q: %v, want 400", terminal, err)
		}
	}
	if _, err := e.SetCoordinator("library", "term_gone"); err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{"", "   ", "two\nlines", "a\ttab", strings.Repeat("x", maxLine+1)} {
		if _, err := e.TellCoordinator(context.Background(), "library", line); !errors.As(err, &refusal) || refusal.Status != 400 {
			t.Errorf("line %.20q: %v, want 400", line, err)
		}
	}
	if len(k.all()) != 0 {
		t.Fatalf("a refused line was sent: %+v", k.all())
	}
	if _, err := e.TellCoordinator(context.Background(), "library", strings.Repeat("é", maxLine)); !errors.As(err, &refusal) || refusal.Status != 502 ||
		!strings.Contains(refusal.Message, "did not reach the coordinator of library at terminal term_gone") || !strings.Contains(refusal.Message, "no terminal term_gone") {
		t.Fatalf("a line Orca did not take: %v", err)
	}
	if _, err := e.TellCoordinator(context.Background(), "nope", "a line"); !errors.As(err, &refusal) || refusal.Status != 404 {
		t.Errorf("a line for a project that is not there: %v", err)
	}

	// A hub with no command to reach a terminal keeps the name and refuses the line.
	off := fxOpen(t, Config{})
	fxProject(t, off, "library")
	if _, err := off.SetCoordinator("library", "term_1"); err != nil {
		t.Fatal(err)
	}
	if _, err := off.TellCoordinator(context.Background(), "library", "a line"); !errors.As(err, &refusal) || refusal.Status != 502 ||
		!strings.Contains(refusal.Message, "--orca") {
		t.Fatalf("a line on a hub that wakes no one: %v", err)
	}
}

// The name is kept in the store: a hub started again on it still knows the coordinator.
func TestCoordinatorKeptAcrossRestart(t *testing.T) {
	ws, dir := t.TempDir(), t.TempDir()
	open := func() *Engine {
		e, err := Open(Config{Var: dir, Workspace: ws})
		if err != nil {
			t.Fatal(err)
		}
		return e
	}
	e := open()
	fxMakeProject(t, ws, "library")
	if _, err := e.SetCoordinator("library", "term_kept"); err != nil {
		t.Fatal(err)
	}
	e.Close()
	e = open()
	defer e.Close()
	if c, err := e.Coordinator("library"); err != nil || c.Terminal != "term_kept" {
		t.Fatalf("after a restart: %+v %v", c, err)
	}
}
