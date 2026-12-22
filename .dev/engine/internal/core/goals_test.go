package core

// Tests of master's priority of projects: a whole number per project, which orders the projects
// and the inbox (higher first, then oldest first), is told on the stream and goes with the
// project's row. Goals are gone; what this file held of them is removed. Every top-level name
// starts with gl or TestProjectPriority.

import (
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

func ptr[T any](v T) *T { return &v }

// glInboxOrder answers the inbox as "project item" and "project q<question>" lines, in its order.
func glInboxOrder(t *testing.T, e *Engine) []string {
	t.Helper()
	in, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, en := range in {
		switch {
		case en.Item != nil:
			out = append(out, en.Item.Project+" "+en.Item.Item)
		case en.Question != nil:
			out = append(out, en.Question.Project+" q"+en.Question.Question)
		default:
			t.Fatalf("an inbox entry that is neither an item nor a question: %+v", en)
		}
	}
	return out
}

// glAsk asks master a question of two options from a project's worktree.
func glAsk(t *testing.T, f *fx, question string) *Question {
	t.Helper()
	q, err := f.e.Ask(f.agent, AskInput{Question: question, Options: []Option{{Label: "a", Detail: "a, for example"}, {Label: "b", Detail: "b, for example"}}})
	if err != nil {
		t.Fatalf("ask %q: %v", question, err)
	}
	return q
}

// glProjects answers the projects as "id:priority", in the order Projects lists them.
func glProjects(t *testing.T, e *Engine) string {
	t.Helper()
	ps, err := e.Projects()
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, p := range ps {
		out = append(out, p.ID+":"+strconv.FormatInt(p.Priority, 10))
	}
	return strings.Join(out, ",")
}

func TestProjectPriorityOrders(t *testing.T) {
	e := fxOpen(t, Config{})
	atlas, thesis := fxOn(t, e, "atlas", "w1"), fxOn(t, e, "thesis", "w1")
	atlas.write("openspec/a.md", "a\n")
	thesis.write("openspec/t.md", "t\n")
	atlas.mark("openspec/a.md")
	time.Sleep(5 * time.Millisecond)
	thesis.mark("openspec/t.md")
	if got := strings.Join(glInboxOrder(t, e), ","); got != "atlas w1:openspec/a.md,thesis w1:openspec/t.md" {
		t.Fatalf("with no priority the inbox is oldest first: %s", got)
	}
	if p, err := e.SetProjectPriority("thesis", 5); err != nil || p.Priority != 5 {
		t.Fatalf("priority of thesis: %+v, %v", p, err)
	}
	ps, _ := e.Projects()
	if len(ps) != 2 || ps[0].ID != "thesis" || ps[0].Priority != 5 || ps[1].ID != "atlas" || ps[1].Priority != 0 {
		t.Fatalf("projects: %+v", ps)
	}
	if got := strings.Join(glInboxOrder(t, e), ","); got != "thesis w1:openspec/t.md,atlas w1:openspec/a.md" {
		t.Fatalf("the inbox puts the project of the higher priority first: %s", got)
	}
	// A priority that is no whole number is refused before anything changes.
	for _, body := range []string{`{"priority": "high"}`, `{"priority": 2.5}`, `{"priority": 1e3}`, `{"priority": null}`, `{}`, `{"priority": 1, "name": "x"}`, `[]`} {
		_, err := ReadPriority([]byte(body))
		dlvWantStatus(t, body, err, http.StatusBadRequest)
	}
	if n, err := ReadPriority([]byte(`{"priority": -3}`)); err != nil || n != -3 {
		t.Errorf("a negative whole number is a priority: %d, %v", n, err)
	}
	if ps, _ := e.Projects(); ps[0].ID != "thesis" || ps[0].Priority != 5 {
		t.Errorf("a refused priority changed something: %+v", ps)
	}
	_, err := e.SetProjectPriority("none", 1)
	dlvWantStatus(t, "the priority of a project that is not there", err, http.StatusNotFound)
	if got := glProjects(t, e); got != "thesis:5,atlas:0" {
		t.Errorf("the priority of a project that is not there changed the projects: %s", got)
	}
}

// The inbox is ordered by the priority of the project, higher first, then oldest first: items and
// questions alike, a project master never ordered standing at 0, above one below 0. Projects of
// the same priority are listed by name.
func TestProjectPriorityThenOldestFirst(t *testing.T) {
	e := fxOpen(t, Config{})
	atlas, thesis, zeta := fxOn(t, e, "atlas", "w1"), fxOn(t, e, "thesis", "w1"), fxOn(t, e, "zeta", "w1")
	atlas.write("openspec/a.md", "a\n")
	thesis.write("openspec/t.md", "t\n")
	thesis.write("src/u.py", "u = 1\n")
	atlas.mark("openspec/a.md")
	time.Sleep(5 * time.Millisecond)
	thesis.mark("openspec/t.md")
	time.Sleep(5 * time.Millisecond)
	glAsk(t, atlas, "which depth?")
	time.Sleep(5 * time.Millisecond)
	thesis.mark("src/u.py")
	time.Sleep(5 * time.Millisecond)
	glAsk(t, zeta, "last?")
	const a, q, tm, u, z = "atlas w1:openspec/a.md", "atlas qwhich depth?", "thesis w1:openspec/t.md", "thesis w1:src/u.py", "zeta qlast?"
	order := func() string { return strings.Join(glInboxOrder(t, e), ",") }
	if got, want := order(), strings.Join([]string{a, tm, q, u, z}, ","); got != want {
		t.Fatalf("with no priority the inbox is oldest first across the projects:\n%s, want\n%s", got, want)
	}
	if got := glProjects(t, e); got != "atlas:0,thesis:0,zeta:0" {
		t.Fatalf("with no priority the projects are listed by name: %s", got)
	}
	if _, err := e.SetProjectPriority("thesis", 3); err != nil {
		t.Fatal(err)
	}
	if got, want := order(), strings.Join([]string{tm, u, a, q, z}, ","); got != want {
		t.Fatalf("the inbox puts the project of the higher priority first, each project oldest first:\n%s, want\n%s", got, want)
	}
	if got := glProjects(t, e); got != "thesis:3,atlas:0,zeta:0" {
		t.Fatalf("the projects, higher priority first, then by name: %s", got)
	}
	// A project below 0 stands below the projects master never ordered.
	if _, err := e.SetProjectPriority("thesis", -1); err != nil {
		t.Fatal(err)
	}
	if got, want := order(), strings.Join([]string{a, q, z, tm, u}, ","); got != want {
		t.Fatalf("a project of priority -1:\n%s, want\n%s", got, want)
	}
	if got := glProjects(t, e); got != "atlas:0,zeta:0,thesis:-1" {
		t.Fatalf("the projects with one below 0: %s", got)
	}
	// Projects of the same priority are oldest first together again.
	if _, err := e.SetProjectPriority("atlas", -1); err != nil {
		t.Fatal(err)
	}
	if got, want := order(), strings.Join([]string{z, a, tm, q, u}, ","); got != want {
		t.Fatalf("two projects of priority -1:\n%s, want\n%s", got, want)
	}
	// A file no agent marked waits in the same order: by its project first.
	zeta.write("openspec/late.md", "late\n")
	fxLook(e)
	if got, want := order(), strings.Join([]string{z, "zeta w1:openspec/late.md", a, tm, q, u}, ","); got != want {
		t.Fatalf("with a file no agent marked:\n%s, want\n%s", got, want)
	}
}

// The project's priority rides on projects.changed, and the inbox, whose order it changes, is told.
func TestProjectPriorityChangedTold(t *testing.T) {
	f := newFx(t)
	evs := addEvents(t, f.e)
	if _, err := f.e.SetProjectPriority("demo", 4); err != nil {
		t.Fatal(err)
	}
	told, inbox := false, false
	for _, ev := range addDrain(evs) {
		switch ev.Name {
		case "projects.changed":
			b, _ := json.Marshal(ev.Data)
			told = told || (strings.Contains(string(b), `"priority":4`) && strings.Contains(string(b), `"id":"demo"`))
		case "inbox.changed":
			inbox = true
		}
	}
	if !told {
		t.Errorf("the project's priority was not told on projects.changed")
	}
	if !inbox {
		t.Errorf("a priority, which orders the inbox, was not told on inbox.changed")
	}
	// A refused priority tells nothing.
	if _, err := f.e.SetProjectPriority("none", 1); err == nil {
		t.Fatal("the priority of a project that is not there was taken")
	}
	if evs := addDrain(evs); len(evs) != 0 {
		t.Errorf("a refused priority told %+v", evs)
	}
}

// The priority is the project's row's: it stays while the folder is gone, and goes when master
// deletes the project. A folder that comes back after the delete is a new project, at 0.
func TestProjectPriorityIsForgottenWithTheProject(t *testing.T) {
	f := newFx(t)
	if _, err := f.e.SetProjectPriority("demo", 7); err != nil {
		t.Fatal(err)
	}
	away := f.p.Repo + ".away"
	if err := os.Rename(f.p.Repo, away); err != nil {
		t.Fatal(err)
	}
	if got := glProjects(t, f.e); got != "demo:7" {
		t.Fatalf("a project whose folder is gone keeps its priority: %s", got)
	}
	if err := f.e.DeleteProject("demo"); err != nil {
		t.Fatal(err)
	}
	if got := glProjects(t, f.e); got != "" {
		t.Fatalf("the projects after the delete: %s", got)
	}
	if err := os.Rename(away, f.p.Repo); err != nil {
		t.Fatal(err)
	}
	ps, err := f.e.Projects()
	if err != nil || len(ps) != 1 || ps[0].ID != "demo" || !ps[0].There {
		t.Fatalf("the folder that came back was not found again: %+v, %v", ps, err)
	}
	if ps[0].Priority != 0 {
		t.Errorf("the project found again keeps the old priority: %+v", ps)
	}
}
