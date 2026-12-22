package jobs

import (
	"context"
	"strings"
	"testing"
	"time"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/index"
)

// A job master makes, a decision on its preview and a stop are each one line to the project's
// coordinator through the hub; the work itself tells nothing, and neither does the making of a
// job by the coordinator's side.
func TestEachChangeIsOneLine(t *testing.T) {
	f := newFixture(t)
	f.lib.change(func(r *index.Read) { r.Collections["CV"] = index.Collection{Key: "CV", Name: "CV", Path: "Vision/CV"} })
	j := f.ask("search", `{"guidance":"depth   from\nmotion"}`)
	if j.Told != "" {
		t.Fatalf("a job is told before its line is taken: %+v", j)
	}
	f.flush()
	if told := must[Job](t)(f.s.Job(j.ID)); told.Told == "" {
		t.Fatalf("a told job does not say when: %+v", told)
	}
	w := f.reader("j-1")
	f.run(j, w, "running")
	line := "Searching"
	must[Work](t)(f.work(j.ID, WorkInput{Agent: w, Line: &line}))
	rows := []Row{{ID: "a", Text: "A change"}}
	p := must[Work](t)(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &rows}))
	if d := f.decide(j.ID, "approved", []string{"a"}, p.Stamp); d.Told != "" {
		t.Fatalf("a decision's line waits and the job says it is told: %+v", d)
	}
	must[Work](t)(f.work(j.ID, WorkInput{Agent: w}))
	p = must[Work](t)(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &rows}))
	f.decide(j.ID, "dropped", nil, p.Stamp)
	f.run(j, w, "done")
	f.flush()
	chat := must[Job](t)(f.s.Ask(t.Context(), "library", Input{Kind: "sync", Input: []byte(`{"collections":true}`), Agent: f.coord}))
	if chat.State != "asked" || chat.Agent == nil || *chat.Agent != f.coord || chat.Holder != nil {
		t.Fatalf("a job from the coordinator's session: %+v", chat)
	}
	next := f.ask("search", `{"guidance":"depth from motion"}`)
	must[Job](t)(f.s.Stop(next.ID))
	must[Job](t)(f.s.Stop(chat.ID))
	ack := f.file(candidates.Row{Title: "A paper to import"})
	c := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]
	imp := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{c.ID}, Collection: "CV"}))
	f.flush()
	want := []string{
		"library Console job 1 · Search for papers: depth from motion · asked",
		"library Console job 1 · Search for papers: depth from motion · preview approved, 1 row",
		"library Console job 1 · Search for papers: depth from motion · preview dropped",
		"library Console job 3 · Search for papers: depth from motion · asked",
		"library Console job 3 · Search for papers: depth from motion · stopped",
		"library Console job 2 · Sync the library: collection pages · stopped",
		"library Console job 4 · Check Gmail subscriptions · asked",
		"library Console job 5 · Import candidates: 1 candidates into Vision/CV · asked",
	}
	if got := f.eng.Lines(); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("the lines:\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if must[Job](t)(f.s.Job(imp.ID)).Told == "" || must[Job](t)(f.s.Job(j.ID)).Told == "" {
		t.Fatal("a told job does not say when")
	}
	if got := f.needs(); got.Count != 0 {
		t.Fatalf("told jobs raised a need: %+v", got)
	}
}

// What the hub does not take waits in papers.db, across a restart, and goes in the order it was
// told; a line for a project the hub no longer has is let go.
func TestLinesWaitForTheHubInOrder(t *testing.T) {
	f := newFixture(t)
	a := f.ask("gmail_check", `{}`)
	f.ask("sync", `{"collections":true}`)
	f.eng.Down(true)
	must[Job](t)(f.s.Stop(a.ID))
	if n, err := f.s.Flush(t.Context()); n != 0 || err == nil {
		t.Fatalf("the hub away took %d: %v", n, err)
	}
	f.s.Close()
	f.open()
	f.eng.Down(false)
	f.eng.Failing("orca: no terminal term_library")
	if n, err := f.s.Flush(t.Context()); n != 0 || err == nil || !strings.Contains(err.Error(), "no terminal term_library") {
		t.Fatalf("Orca failing took %d: %v", n, err)
	}
	f.eng.Failing("")
	if n, err := f.s.Flush(t.Context()); n != 3 || err != nil {
		t.Fatalf("the hub back took %d: %v", n, err)
	}
	want := "library Console job 1 · Check Gmail subscriptions · asked,library Console job 2 · Sync the library: collection pages · asked,library Console job 1 · Check Gmail subscriptions · stopped"
	if got := strings.Join(f.eng.Lines(), ","); got != want {
		t.Fatalf("order:\n%s\nwant\n%s", got, want)
	}
	if n, _ := f.s.Flush(t.Context()); n != 0 {
		t.Fatalf("a line was sent twice: %d", n)
	}
	f.ask("gmail_check", `{}`)
	f.eng.Delete("library")
	if n, err := f.s.Flush(t.Context()); n != 0 || err != nil {
		t.Fatalf("a line for a project gone: %d, %v", n, err)
	}
	if rows, _ := (outbox{f.s.db}).List(); len(rows) != 0 {
		t.Fatalf("a line the hub refuses for good was kept: %+v", rows)
	}
}

// With no coordinator named nothing is lost: the job stays asked and not told, its line waits,
// after a quarter of a minute the inbox says so, and the coordinator that starts later gets the
// line by its look, once, or through the hub once it has named its terminal.
func TestLinesWaitForACoordinator(t *testing.T) {
	f := newFixture(t)
	now := time.Date(2026, 6, 1, 9, 0, 0, 0, time.UTC)
	f.setNow(now)
	f.eng.Coordinator("library", "")
	a := f.ask("gmail_check", `{}`)
	if n, err := f.s.Flush(t.Context()); n != 0 || err == nil || !strings.Contains(err.Error(), "no coordinator is named for library") {
		t.Fatalf("no coordinator took %d: %v", n, err)
	}
	if j := must[Job](t)(f.s.Job(a.ID)); j.State != "asked" || j.Told != "" {
		t.Fatalf("the job while no coordinator is reached: %+v", j)
	}
	if got := f.needs(); got.Count != 0 {
		t.Fatalf("a line just told is a need already: %+v", got)
	}
	f.setNow(now.Add(untoldAfter + time.Second))
	got := f.needs()
	if got.Count != 1 || got.Needs[0] != (Need{Kind: "job_untold", Project: "library", Ident: "job:1:line:1", Job: a.ID,
		Title: "Check Gmail subscriptions", Since: now.Format(timeLayout)}) {
		t.Fatalf("a line that waits: %+v", got)
	}
	must[Job](t)(f.s.Stop(a.ID))
	b := f.ask("sync", `{"collections":true}`)
	f.setNow(now.Add(time.Minute))
	if got = f.needs(); got.Count != 2 || got.Needs[0].Ident != "job:1:line:1" || got.Needs[1].Ident != "job:2:line:3" {
		t.Fatalf("one need for each job whose lines wait, named by its oldest line: %+v", got)
	}
	// Only the coordinator takes the lines.
	_, err := f.s.Look(t.Context(), "library", LookIn{Agent: "library/j-1"})
	refused(t, err, "conflict", "only the coordinator of library (library/coordinator)")
	_, err = f.s.Look(t.Context(), "library", LookIn{Agent: "other/coordinator"})
	refused(t, err, "conflict", "only the coordinator of library")
	_, err = f.s.Look(t.Context(), "library", LookIn{})
	refused(t, err, "invalid", "<project>/<name>")
	look := must[Look](t)(f.s.Look(t.Context(), "library", LookIn{Agent: f.coord}))
	want := "Console job 1 · Check Gmail subscriptions · asked|Console job 1 · Check Gmail subscriptions · stopped|Console job 2 · Sync the library: collection pages · asked"
	if strings.Join(look.Lines, "|") != want || len(look.Jobs) != 1 || look.Jobs[0].ID != b.ID || look.Jobs[0].Told == "" {
		t.Fatalf("the coordinator's look: %+v", look)
	}
	if j := must[Job](t)(f.s.Job(a.ID)); j.Told == "" {
		t.Fatalf("a job whose lines the coordinator took is not told: %+v", j)
	}
	if got = f.needs(); got.Count != 0 {
		t.Fatalf("lines taken left a need: %+v", got)
	}
	again := must[Look](t)(f.s.Look(t.Context(), "library", LookIn{Agent: f.coord}))
	if len(again.Lines) != 0 || len(again.Jobs) != 1 {
		t.Fatalf("a second look: %+v", again)
	}
	f.eng.Coordinator("library", "term_library")
	if n, err := f.s.Flush(t.Context()); n != 0 || err != nil || len(f.eng.Lines()) != 0 {
		t.Fatalf("a line the coordinator took by its look went through the hub too: %d, %v, %v", n, err, f.eng.Lines())
	}
	// A coordinator that names its terminal without looking gets what waits through the hub.
	f.eng.Coordinator("library", "")
	c := f.ask("gmail_check", `{}`)
	if n, _ := f.s.Flush(t.Context()); n != 0 {
		t.Fatalf("no coordinator took %d", n)
	}
	f.eng.Coordinator("library", "term_new")
	if n, err := f.s.Flush(t.Context()); n != 1 || err != nil {
		t.Fatalf("the coordinator back took %d: %v", n, err)
	}
	if got := f.eng.Lines(); len(got) != 1 || got[0] != "library Console job 3 · Check Gmail subscriptions · asked" {
		t.Fatalf("the line through the hub: %v", got)
	}
	if j := must[Job](t)(f.s.Job(c.ID)); j.Told == "" {
		t.Fatalf("a job whose line the hub took is not told: %+v", j)
	}
}

// Run tells the hub at once, not at its next round, and the page hears that the job is told.
func TestRunTellsAtOnce(t *testing.T) {
	f := newFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { f.s.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	ch, leave := f.hub.Subscribe()
	defer leave()
	j := f.ask("gmail_check", `{}`)
	deadline := time.Now().Add(3 * time.Second)
	for len(f.eng.Lines()) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the line was not sent within 3 s")
		}
		time.Sleep(5 * time.Millisecond)
	}
	for time.Now().Before(deadline) {
		for _, ev := range drain(ch) {
			if got, ok := ev.Data.(Job); ok && ev.Name == "job.changed" && got.ID == j.ID && got.Told != "" {
				return
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("no job.changed said the job was told")
}
