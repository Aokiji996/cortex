package jobs

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestJobKindsValidateEachInput(t *testing.T) {
	f := newFixture(t)
	f.lib.setAnchors("research-interests")
	for _, tc := range []struct{ kind, good, bad, field string }{
		{"search", `{"guidance":"depth"}`, `{"anchors":[]}`, "guidance"},
		{"search", `{"anchors":["research-interests"]}`, `{"anchors":["../bad"]}`, "anchors"},
		{"gmail_check", `{}`, `{"guidance":"depth"}`, "guidance"},
		{"venue_watch", `{"papers":[]}`, `{"papers":"DEPTH"}`, "papers"},
		{"venue_state", `{"papers":["DEPTH"],"state":"watch"}`, `{"papers":["DEPTH"],"state":"published"}`, "state"},
		{"venue_resolve", `{"papers":["DEPTH"]}`, `{"papers":[]}`, "papers"},
		{"venue_undo", `{"papers":["DEPTH"]}`, `{"papers":["DEPTH", "DEPTH"]}`, "papers"},
		{"sync", `{"collections":false,"notes":"rename"}`, `{"collections":false,"notes":""}`, "collections"},
	} {
		t.Run(tc.kind+"/"+tc.field, func(t *testing.T) {
			f.ask(tc.kind, tc.good)
			_, err := f.s.Ask(t.Context(), "library", Input{Kind: tc.kind, Input: json.RawMessage(tc.bad)})
			refused(t, err, "invalid", "input."+tc.field)
		})
	}
	_, err := f.s.Ask(t.Context(), "library", Input{Kind: "gmail_check", Input: json.RawMessage(`{}`), Agent: "library"})
	refused(t, err, "invalid", "<project>/<name>")
	_, err = f.s.Ask(t.Context(), "library", Input{Kind: "gmail_check", Input: json.RawMessage(`{}`), Agent: "other/j-1"})
	refused(t, err, "conflict", "of another project")
	_, err = f.s.Ask(t.Context(), "library", Input{Kind: "import", Input: json.RawMessage(`{}`)})
	refused(t, err, "invalid", "started from the candidates")
	for _, kind := range []string{"unlisted", "request"} {
		_, err = f.s.Ask(t.Context(), "library", Input{Kind: kind, Input: json.RawMessage(`{"text":"x"}`)})
		refused(t, err, "invalid", "unknown job kind")
	}
	registry := f.s.Kinds()
	var names []string
	for _, k := range registry {
		names = append(names, k.Kind)
	}
	if strings.Join(names, " ") != "search gmail_check venue_watch venue_state venue_resolve venue_undo sync import" ||
		registry[0].Fields[1].Type != "anchors" || !reflect.DeepEqual(fmt.Sprint(registry[0].Fields[1].Options), "[{research-interests }]") {
		t.Fatal(registry)
	}
	for _, k := range registry {
		if k.Finds != (k.Kind == "search" || k.Kind == "gmail_check") {
			t.Fatalf("%s files candidates: %v", k.Kind, k.Finds)
		}
	}
}

func TestJobsBelongToProjectsTheHubHas(t *testing.T) {
	f := newFixture(t)
	f.eng.Gone("other")
	for _, project := range []string{"gone", "other"} {
		_, err := f.s.Ask(t.Context(), project, Input{Kind: "gmail_check", Input: json.RawMessage(`{}`)})
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.Jobs(t.Context(), project, "")
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.Needs(t.Context(), project)
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.Look(t.Context(), project, LookIn{Agent: project + "/coordinator"})
		refused(t, err, "not_found", "no project "+project)
	}
	f.eng.Down(true)
	_, err := f.s.Ask(t.Context(), "library", Input{Kind: "gmail_check", Input: json.RawMessage(`{}`)})
	refused(t, err, "unavailable", "the hub")
	_, err = f.s.Needs(t.Context(), "library")
	refused(t, err, "unavailable", "the hub")
	f.eng.Down(false)
	_, err = f.s.Jobs(t.Context(), "library", "lost")
	refused(t, err, "invalid", "unknown job state")
	if jobs := f.list(); len(jobs) != 0 {
		t.Fatalf("a refused start made a job: %+v", jobs)
	}
}

func TestJobTakePreviewAndDecision(t *testing.T) {
	f := newFixture(t)
	a := f.ask("sync", `{"collections":true}`)
	b := f.ask("gmail_check", `{}`)
	for _, state := range []string{"running", "waiting", "done"} {
		_, err := f.work(a.ID, WorkInput{Agent: f.coord, State: state})
		refused(t, err, "conflict", fmt.Sprintf("the coordinator does not run job %d: start an agent for it, j-%d", a.ID, a.ID))
	}
	worker, second, also := f.reader("j-a"), f.reader("j-a2"), f.reader("j-b")
	f.run(a, worker, "running")
	f.run(b, also, "running")
	_, err := f.work(a.ID, WorkInput{Agent: second, State: "running"})
	refused(t, err, "conflict", "held by library/j-a. Tell the coordinator that the job is held and end your turn; only when the coordinator says that agent is gone, take it with takeover.")
	_, err = f.work(a.ID, WorkInput{Agent: worker, State: "waiting"})
	refused(t, err, "invalid", "waiting needs a preview")
	rows := []Row{{ID: "x", Text: "Collection X"}, {ID: "y", Text: "Collection Y"}}
	duplicate := []Row{rows[0], rows[0]}
	_, err = f.work(a.ID, WorkInput{Agent: worker, State: "waiting", Preview: &duplicate})
	refused(t, err, "invalid", "row id")
	many := make([]Row, maxRows+1)
	_, err = f.work(a.ID, WorkInput{Agent: worker, State: "waiting", Preview: &many})
	refused(t, err, "invalid", "2000")
	use := must[Work](t)
	w := use(f.work(a.ID, WorkInput{Agent: worker, State: "waiting", Preview: &rows}))
	if w.State != "waiting" || w.Stamp == "" || w.Next != wordsWait {
		t.Fatalf("preview: %+v", w)
	}
	if !f.hasNeed("job_waiting", a.ID) {
		t.Fatal("a waiting preview did not raise a need")
	}
	_, err = f.s.Decide(t.Context(), a.ID, PreviewInput{"approved", []string{"y"}, "old"})
	refused(t, err, "changed", "preview")
	_, err = f.s.Decide(t.Context(), a.ID, PreviewInput{"approved", []string{}, w.Stamp})
	refused(t, err, "invalid", "To write nothing, use decision 'dropped'")
	if after := must[Job](t)(f.s.Job(a.ID)); after.State != "waiting" || after.Stamp != w.Stamp || !reflect.DeepEqual(after.Preview, rows) {
		t.Fatalf("an empty approval changed the preview: %+v", after)
	}
	ap := f.decide(a.ID, "approved", []string{"y"}, w.Stamp)
	if ap.State != "running" || !reflect.DeepEqual(ap.Preview, rows[1:]) || ap.Stamp != "" || f.hasNeed("job_waiting", a.ID) {
		t.Fatalf("the selection was lost: %+v", ap)
	}
	if heard := use(f.work(a.ID, WorkInput{Agent: worker})); heard.Decision == nil || !reflect.DeepEqual(heard.Decision.Rows, []string{"y"}) ||
		!strings.Contains(heard.Next, "Apply only those rows") {
		t.Fatalf("the holder's look missed the decision: %+v", heard)
	}
	again := use(f.work(a.ID, WorkInput{Agent: worker, State: "waiting", Preview: &rows}))
	if again.Stamp == w.Stamp {
		t.Fatal("a fresh preview kept an old stamp")
	}
	_, err = f.s.Decide(t.Context(), a.ID, PreviewInput{"dropped", []string{"x"}, again.Stamp})
	refused(t, err, "invalid", "takes no rows")
	drop := f.decide(a.ID, "dropped", nil, again.Stamp)
	if len(drop.Preview) != 0 || drop.State != "running" {
		t.Fatalf("drop: %+v", drop)
	}
	if heard := use(f.work(a.ID, WorkInput{Agent: worker})); heard.Decision == nil || heard.Decision.Decision != "dropped" || heard.Next != wordsDropped {
		t.Fatalf("the drop: %+v", heard)
	}
	done := use(f.work(a.ID, WorkInput{Agent: worker, State: "done", Report: &Report{Text: "Nothing was written."}}))
	if done.Report == nil || done.Next != wordsEnd || done.EndedAt == "" {
		t.Fatalf("the job did not end: %+v", done)
	}
	_, err = f.s.Stop(a.ID)
	refused(t, err, "conflict", "done")
}

func TestJobHolderRecoveryStopAndReport(t *testing.T) {
	f := newFixture(t)
	j := f.ask("sync", `{"notes":"missing"}`)
	first := f.reader("first")
	line := "Looking at the index"
	taken := must[Work](t)(f.work(j.ID, WorkInput{Agent: first, State: "running", Line: &line}))
	if *taken.Holder != first || taken.Line != line || taken.HeldAt == "" {
		t.Fatalf("take: %+v", taken)
	}
	// Another agent does nothing to a held job until it takes it over, on the coordinator's word.
	second := f.reader("second")
	_, err := f.work(j.ID, WorkInput{Agent: second, Line: &line})
	refused(t, err, "conflict", "held by library/first")
	_, err = f.work(j.ID, WorkInput{Agent: second, Batch: candidateInput()})
	refused(t, err, "conflict", "only the holder")
	_, err = f.work(j.ID, WorkInput{Agent: second, Takeover: true})
	refused(t, err, "invalid", "takeover goes with state running")
	_, err = f.work(j.ID, WorkInput{Agent: second, State: "done", Takeover: true, Report: &Report{Text: "x"}})
	refused(t, err, "invalid", "takeover goes with state running")
	if look := must[Work](t)(f.work(j.ID, WorkInput{Agent: f.coord})); look.Next != wordsLeader || *look.Holder != first {
		t.Fatalf("the coordinator's look at a held job: %+v", look)
	}
	if over := f.takeover(j, second); *over.Holder != second || over.Next != wordsRun {
		t.Fatalf("the take-over: %+v", over)
	}
	_, err = f.work(j.ID, WorkInput{Agent: first, Line: &line})
	refused(t, err, "conflict", "held by library/second")
	rows := []Row{{ID: "x", Text: "Change the index"}}
	ready := must[Work](t)(f.work(j.ID, WorkInput{Agent: second, State: "waiting", Preview: &rows}))
	third := f.reader("third")
	_, err = f.work(j.ID, WorkInput{Agent: third, State: "running", Takeover: true})
	refused(t, err, "conflict", "held by library/second")
	f.decide(j.ID, "approved", []string{"x"}, ready.Stamp)
	resumed := f.takeover(j, third)
	if resumed.Decision == nil || resumed.Next != wordsCheck || *resumed.Holder != third {
		t.Fatalf("the take-over missed the approval or the words to check: %+v", resumed)
	}
	must[Job](t)(f.s.Stop(j.ID))
	_, err = f.work(j.ID, WorkInput{Agent: third, State: "running"})
	refused(t, err, "conflict", "one report")
	if look := must[Work](t)(f.work(j.ID, WorkInput{Agent: third})); look.Next != wordsStop {
		t.Fatalf("the stopped holder's look: %+v", look)
	}
	report := WorkInput{Agent: third, Report: &Report{Text: "The index was updated."}}
	ended := must[Work](t)(f.work(j.ID, report))
	if ended.State != "stopped" || ended.Report == nil || ended.Next != wordsEnd {
		t.Fatalf("stop report: %+v", ended)
	}
	_, err = f.work(j.ID, report)
	refused(t, err, "conflict", "already has its stop report")
	_, err = f.s.Stop(j.ID)
	refused(t, err, "conflict", "stopped")
}

func TestJobStopInOtherStates(t *testing.T) {
	f := newFixture(t)
	asked := f.ask("gmail_check", `{}`)
	if st := must[Job](t)(f.s.Stop(asked.ID)); st.State != "stopped" || st.EndedAt == "" {
		t.Fatalf("an asked job: %+v", st)
	}
	unheld := f.ask("gmail_check", `{}`)
	fail := must[Work](t)(f.work(unheld.ID, WorkInput{Agent: f.coord, State: "failed", Report: &Report{Text: "No agent could be started."}}))
	if fail.State != "failed" || !f.hasNeed("job_failed", unheld.ID) || fail.Next != "The job's report is in this answer. "+wordsLeaderEnd {
		t.Fatalf("the coordinator's failure: %+v", fail)
	}
	_, err := f.s.Stop(unheld.ID)
	refused(t, err, "conflict", "failed")
	wait := f.ask("gmail_check", `{}`)
	w := f.reader("worker")
	f.run(wait, w, "running")
	rows := []Row{{ID: "current", Text: "Update the subscription index"}}
	must[Work](t)(f.work(wait.ID, WorkInput{Agent: w, State: "waiting", Preview: &rows}))
	if st := must[Job](t)(f.s.Stop(wait.ID)); st.State != "stopped" || st.Stamp != "" || f.hasNeed("job_waiting", wait.ID) {
		t.Fatalf("a waiting job did not stop: %+v", st)
	}
}

func TestJobReportCapAndAbandonedFailure(t *testing.T) {
	f := newFixture(t)
	j := f.ask("gmail_check", `{}`)
	w := f.reader("work")
	f.run(j, w, "running")
	_, err := f.work(j.ID, WorkInput{Agent: w, State: "done", Report: &Report{Text: strings.Repeat("x", maxReport)}})
	refused(t, err, "invalid", "report holds at most")
	// The coordinator, who started the agent and sees its terminal, ends the job its agent left.
	failed := must[Work](t)(f.work(j.ID, WorkInput{Agent: f.coord, State: "failed", Report: &Report{Text: "Its agent left."}}))
	if failed.State != "failed" || failed.Agent == nil || *failed.Agent != f.coord || *failed.Holder != w || !f.hasNeed("job_failed", j.ID) {
		t.Fatalf("the coordinator's failure should settle the abandoned job: %+v", failed)
	}
	_, err = f.work(j.ID, WorkInput{Agent: w, State: "done", Report: &Report{Text: "Late."}})
	refused(t, err, "conflict", "is failed")
}

func TestJobDecisionsAreShownUntilActedOn(t *testing.T) {
	f := newFixture(t)
	j := f.ask("sync", `{"collections":true}`)
	worker := f.reader("worker")
	f.run(j, worker, "running")
	if look := must[Work](t)(f.work(j.ID, WorkInput{Agent: f.coord})); look.State != "running" || look.Decision != nil || look.Next != wordsLeader {
		t.Fatalf("the coordinator's look at a running job: %+v", look)
	}
	work := must[Work](t)
	firstRows := []Row{{ID: "same-id", Text: "First version", Link: "https://example.invalid/first"}}
	preview := work(f.work(j.ID, WorkInput{Agent: worker, State: "waiting", Preview: &firstRows}))
	f.decide(j.ID, "approved", []string{"same-id"}, preview.Stamp)
	if got := work(f.work(j.ID, WorkInput{Agent: worker})); got.Decision == nil || !reflect.DeepEqual(got.Decision.Preview, firstRows) ||
		!strings.Contains(got.Next, "Apply only those rows") {
		t.Fatalf("the worker's look did not get its selected rows: %+v", got)
	}
	secondRows := []Row{{ID: "same-id", Text: "Second version"}}
	second := work(f.work(j.ID, WorkInput{Agent: worker, State: "waiting", Preview: &secondRows}))
	if d := must[*Decision](t)(latestDecision(f.s.db, j.ID)); d == nil || !d.Acted || !reflect.DeepEqual(d.Preview, firstRows) {
		t.Fatalf("the second preview lost the first decision's rows or left it unacted: %+v", d)
	}
	f.decide(j.ID, "approved", []string{"same-id"}, second.Stamp)
	standing := work(f.work(j.ID, WorkInput{Agent: f.coord}))
	if standing.Decision == nil || standing.Decision.Acted {
		t.Fatalf("the coordinator's look missed the standing decision: %+v", standing)
	}
	look := WorkInput{Agent: worker}
	if got := work(f.work(j.ID, look)); got.Decision == nil || got.Decision.ID != standing.Decision.ID || !strings.Contains(got.Next, "Apply only those rows") {
		t.Fatalf("the worker lost its standing decision: %+v", got)
	}
	line := "Wrote the selected row."
	work(f.work(j.ID, WorkInput{Agent: worker, Line: &line}))
	if got := work(f.work(j.ID, look)); got.Decision != nil || strings.Contains(got.Next, "Apply only those rows") {
		t.Fatalf("the worker got stale words to write: %+v", got)
	}
	if got := work(f.work(j.ID, WorkInput{Agent: f.coord})); got.Decision != nil {
		t.Fatalf("the coordinator's look showed an acted decision: %+v", got)
	}
	backup := f.reader("backup")
	if got := f.takeover(j, backup); got.Decision == nil || !got.Decision.Acted || got.Next != wordsCheck {
		t.Fatalf("the replacement's take-over: %+v", got)
	}
}

func TestJobTerminalReportsAndStoppedLooks(t *testing.T) {
	f := newFixture(t)
	j := f.ask("gmail_check", `{}`)
	worker := f.reader("worker")
	f.run(j, worker, "running")
	for _, in := range []WorkInput{
		{Agent: worker, State: "done"},
		{Agent: worker, State: "failed", Report: &Report{Text: " \n\t "}},
	} {
		_, err := f.work(j.ID, in)
		refused(t, err, "invalid", "non-empty report.text")
	}
	_, err := f.work(j.ID, WorkInput{Agent: "other/j-1"})
	refused(t, err, "conflict", "belongs to project library")
	for _, name := range []string{"worker", "library/", "library/Worker", "library/a b", "/worker", "library/" + strings.Repeat("a", 65)} {
		_, err = f.work(j.ID, WorkInput{Agent: name})
		refused(t, err, "invalid", "<project>/<name>")
	}
	must[Job](t)(f.s.Stop(j.ID))
	look := WorkInput{Agent: f.coord}
	work := must[Work](t)
	if got := work(f.work(j.ID, look)); got.Report != nil || !strings.Contains(got.Next, "Ask library/worker for the stop report; when that agent is gone, give it yourself") {
		t.Fatalf("the coordinator was not sent to the holder for the stop report: %+v", got)
	}
	fail := WorkInput{Agent: f.coord, State: "failed", Report: &Report{Text: "No writes."}}
	_, err = f.work(j.ID, fail)
	refused(t, err, "conflict", "is stopped")
	if got := work(f.work(j.ID, WorkInput{Agent: worker})); !strings.Contains(got.Next, "one report") || strings.Contains(got.Next, "state running") {
		t.Fatalf("the stopped agent was told to take the job: %+v", got)
	}
	blank := WorkInput{Agent: worker, Report: &Report{Text: " \t "}}
	_, err = f.work(j.ID, blank)
	refused(t, err, "invalid", "non-empty report.text")
	blank.Agent = f.coord
	_, err = f.work(j.ID, blank)
	refused(t, err, "invalid", "non-empty report.text")
	// The holder is gone, says the coordinator, and gives the stop report in its place.
	report := WorkInput{Agent: f.coord, Report: &Report{Text: "The agent confirmed no writes."}}
	got := work(f.work(j.ID, report))
	if got.State != "stopped" || got.Report == nil || got.Agent == nil || *got.Agent != f.coord || got.Next != "The stop report is in this answer. "+wordsLeaderEnd {
		t.Fatalf("the coordinator's stop report: %+v", got)
	}
	_, err = f.work(j.ID, report)
	refused(t, err, "conflict", "already has its stop report")
	_, err = f.work(j.ID, WorkInput{Agent: worker, Report: &Report{Text: "Mine."}})
	refused(t, err, "conflict", "already has its stop report")
	unheld := f.ask("gmail_check", `{}`)
	_, err = f.work(unheld.ID, WorkInput{Agent: f.coord, State: "failed"})
	refused(t, err, "invalid", "non-empty report.text")
	w2 := f.reader("other-worker")
	f.run(unheld, w2, "running")
	f.run(unheld, w2, "done")
	_, err = f.work(unheld.ID, WorkInput{Agent: f.coord, State: "failed", Report: &Report{Text: "No writes."}})
	refused(t, err, "conflict", "is done")
}

func TestJobPayloadCapsAndIndexedNames(t *testing.T) {
	f := newFixture(t)
	j := f.ask("sync", `{"collections":true}`)
	w := f.reader("worker")
	f.run(j, w, "running")
	tooManyBytes := make([]Row, 135)
	for i := range tooManyBytes {
		tooManyBytes[i] = Row{ID: fmt.Sprint(i), Text: strings.Repeat("x", 2000)}
	}
	for _, tc := range []struct {
		rows []Row
		want string
	}{
		{[]Row{}, "with a report"},
		{[]Row{{ID: "x", Text: strings.Repeat("é", 1001)}}, "text holds at most 2000 bytes"},
		{[]Row{{ID: "x", Text: "change", Link: strings.Repeat("x", 2049)}}, "link holds at most 2048 bytes"},
		{tooManyBytes, "preview holds at most 262144 bytes"},
	} {
		_, err := f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &tc.rows})
		refused(t, err, "invalid", tc.want)
	}
	in := Input{Kind: "search", Input: json.RawMessage(toJSON(map[string]string{"guidance": strings.Repeat("x", 65537)}))}
	_, err := f.s.Ask(t.Context(), "library", in)
	refused(t, err, "invalid", "input.guidance holds at most 65536 bytes")
	f.lib.setAnchors("depth", "flow")
	_, err = f.s.Ask(t.Context(), "library", Input{Kind: "search", Input: json.RawMessage(`{"anchors":["bad"]}`)})
	refused(t, err, "invalid", "Known anchors: depth, flow")
	papers := Input{Kind: "venue_resolve", Input: json.RawMessage(`{"papers":["UNKNOWN"]}`)}
	f.lib.setState("ok")
	_, err = f.s.Ask(t.Context(), "library", papers)
	refused(t, err, "invalid", "unknown paper key \"UNKNOWN\"")
	f.lib.setState("stale")
	must[Job](t)(f.s.Ask(t.Context(), "library", papers))
}

func TestJobFailedNeedLifetimes(t *testing.T) {
	f := newFixture(t)
	now := time.Date(2026, 5, 1, 9, 0, 0, 0, time.UTC)
	f.setNow(now)
	fails := func(kind, input string) Job {
		j := f.ask(kind, input)
		must[Work](t)(f.work(j.ID, WorkInput{Agent: f.coord, State: "failed", Report: &Report{Text: "No agent."}}))
		return j
	}
	mail := fails("gmail_check", `{}`)
	search := fails("search", `{"guidance":"depth"}`)
	if !f.hasNeed("job_failed", mail.ID) || !f.hasNeed("job_failed", search.ID) {
		t.Fatal("a recent failure was missing")
	}
	later := f.ask("gmail_check", `{}`)
	w := f.reader("j-3")
	f.run(later, w, "running")
	if !f.hasNeed("job_failed", mail.ID) {
		t.Fatal("a newer job of the kind that has not ended done cleared the failure")
	}
	f.run(later, w, "done")
	if f.hasNeed("job_failed", mail.ID) || !f.hasNeed("job_failed", search.ID) {
		t.Fatal("a newer success clears the failure of its kind, and no other")
	}
	f.setNow(now.Add(7*24*time.Hour - time.Minute))
	if !f.hasNeed("job_failed", search.ID) {
		t.Fatal("a failure ended before seven days")
	}
	f.setNow(now.Add(7 * 24 * time.Hour))
	if f.hasNeed("job_failed", search.ID) {
		t.Fatal("a failure outlived seven days")
	}
}

func TestJobLooksAtEndedWork(t *testing.T) {
	f := newFixture(t)
	for _, state := range []string{"done", "failed", "stopped"} {
		t.Run(state, func(t *testing.T) {
			work := must[Work](t)
			j := f.ask("gmail_check", `{}`)
			w := f.reader("worker-" + state)
			f.run(j, w, "running")
			if state == "stopped" {
				must[Job](t)(f.s.Stop(j.ID))
				if got := work(f.work(j.ID, WorkInput{Agent: w})); got.State != "stopped" || got.Report != nil || got.Next != wordsStop {
					t.Fatalf("the holder's look before a stop report: %+v", got)
				}
				if got := work(f.work(j.ID, WorkInput{Agent: f.coord})); got.Report != nil ||
					!strings.Contains(got.Next, "no report yet") || !strings.Contains(got.Next, "Ask "+w+" for the stop report") {
					t.Fatalf("the coordinator's look before a stop report: %+v", got)
				}
				work(f.work(j.ID, WorkInput{Agent: w, Report: &Report{Text: "No writes."}}))
			} else {
				f.run(j, w, state)
			}
			for _, tc := range []struct {
				agent string
				words string
			}{{f.coord, "The job's report is in this answer. " + wordsLeaderEnd}, {w, wordsEnd}} {
				look := WorkInput{Agent: tc.agent}
				got := work(f.work(j.ID, look))
				if got.State != state || got.Report == nil || got.Next != tc.words {
					t.Fatalf("%s's look at an ended job: %+v", tc.agent, got)
				}
				line := "This may not change the job."
				look.Line = &line
				_, err := f.work(j.ID, look)
				refused(t, err, "conflict", "is "+state)
				if tc.agent == f.coord {
					refused(t, err, "conflict", wordsLeaderEnd)
					if strings.Contains(err.Error(), wordsEnd) {
						t.Fatalf("the refusal gave the agent's words: %v", err)
					}
				}
			}
		})
	}
}

func TestAnUntakenStopOwesNoReport(t *testing.T) {
	f := newFixture(t)
	work := must[Work](t)
	unstarted := f.ask("gmail_check", `{}`)
	must[Job](t)(f.s.Stop(unstarted.ID))
	look := WorkInput{Agent: f.coord}
	if got := work(f.work(unstarted.ID, look)); !strings.Contains(got.Next, "No stop report is needed") || got.Report != nil {
		t.Fatalf("an untaken job was asked for a stop report: %s", got.Next)
	}
	look.Report = &Report{Text: "Never started."}
	_, err := f.work(unstarted.ID, look)
	refused(t, err, "conflict", "No stop report is needed")
}

func TestJobPreviewReturnsUnseenDecisionBeforeReplacingRows(t *testing.T) {
	for _, tc := range []struct {
		name, decision string
		relayed        bool
	}{
		{"approved", "approved", false},
		{"relayed approval", "approved", true},
		{"dropped", "dropped", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			j := f.ask("sync", `{"collections":true}`)
			w := f.reader("worker")
			f.run(j, w, "running")
			work := must[Work](t)
			oldRows := []Row{{ID: "a", Text: "Approved change"}}
			newRows := []Row{{ID: "b", Text: "Remaining change"}}
			in := WorkInput{Agent: w, State: "waiting", Preview: &oldRows}
			preview := work(f.work(j.ID, in))
			var selected []string
			if tc.decision == "approved" {
				selected = []string{"a"}
			}
			want := f.decide(j.ID, tc.decision, selected, preview.Stamp)
			var relayedID int64
			if tc.relayed {
				news := work(f.work(j.ID, WorkInput{Agent: f.coord}))
				if news.Decision == nil || news.Decision.Acted {
					t.Fatalf("the coordinator did not get the approval to pass on: %+v", news)
				}
				relayedID = news.Decision.ID
			}
			in.Preview = &newRows
			_, err := f.work(j.ID, in)
			words := "then send the preview again"
			if tc.decision == "dropped" {
				words = "Write nothing and end the job"
			}
			refused(t, err, "conflict", words)
			d, ok := errDecision(err)
			if !ok || d.Decision != tc.decision || d.Acted || !reflect.DeepEqual(d.Rows, nonNil(selected)) || !reflect.DeepEqual(d.Preview, want.Preview) {
				t.Fatalf("the refusal lost the standing decision: %+v", d)
			}
			if tc.relayed {
				if d.ID != relayedID {
					t.Fatalf("the refusal did not carry the decision %d the coordinator passed on: %+v", relayedID, d)
				}
				refused(t, err, "conflict", fmt.Sprintf("decision %d", relayedID))
				refused(t, err, "conflict", "If the coordinator already gave you this decision and you carried it out, send the preview again as it is.")
				refused(t, err, "conflict", "Otherwise, apply only the approved rows first")
			}
			if got := must[Job](t)(f.s.Job(j.ID)); !reflect.DeepEqual(got, want) {
				t.Fatalf("the refusal changed the job: got %+v, want %+v", got, want)
			}
			if tc.decision == "dropped" {
				_, err = f.work(j.ID, in)
				refused(t, err, "conflict", "master dropped the preview")
				return
			}
			if retry := work(f.work(j.ID, in)); retry.State != "waiting" || !reflect.DeepEqual(retry.Preview, newRows) {
				t.Fatalf("the next preview after the decision was shown: %+v", retry)
			}
		})
	}
}

func TestJobRefusalsNameFieldsInPlainWords(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	for _, tc := range []struct{ key, value, words string }{
		{"agent", `5`, "agent must be text"},
		{"imported", `{}`, "imported must be a list of {candidate, key}, one per row written"},
		{"imported", `[{"candidate":"one","key":"FAKE0001"}]`, "imported[0].candidate must be an integer"},
		{"line", `5`, "line must be text"},
		{"state", `true`, "state must be text"},
		{"takeover", `"yes"`, "takeover must be a boolean"},
		{"preview", `[{"text":4}]`, "preview[0].text must be text"},
		{"report", `{"failed":[null]}`, "report.failed[0] must be text"},
		{"batch", `[]`, "batch must be an object"},
		{"batch", `{"other":true,"candidates":[]}`, `batch has no field "other": its fields are queries, candidates, done`},
		{"batch", `{"queries":[null],"candidates":[]}`, "batch.queries[0] must be text"},
		{"batch", `{"candidates":[{"title":"T","sources":[null]}]}`, "batch.candidates[0].sources[0] must be text"},
		{"job", `3`, `job has no field "job": its fields are agent, state, takeover, line, preview, report, batch, imported`},
	} {
		raw := fmt.Sprintf(`{"agent":%q,%q:%s}`, w, tc.key, tc.value)
		if tc.key == "agent" {
			raw = fmt.Sprintf(`{"agent":%s}`, tc.value)
		}
		in, err := DecodeWork([]byte(raw))
		if err == nil {
			_, err = f.work(j.ID, in)
		}
		refused(t, err, "invalid", tc.words)
		for _, bad := range []string{"unmarshal", "Go struct", "json:", "WorkInput"} {
			if strings.Contains(err.Error(), bad) {
				t.Fatalf("decoder words leaked for %s: %v", raw, err)
			}
		}
	}
	for _, raw := range []string{`{"candidates":[]}`, `{"queries":[],"candidates":[]}`} {
		in, err := DecodeWork([]byte(fmt.Sprintf(`{"agent":%q,"batch":%s}`, w, raw)))
		if err != nil {
			t.Fatal(err)
		}
		must[Work](t)(f.work(j.ID, in))
	}
	line := strings.Repeat("x", maxLine+1)
	_, err := f.work(j.ID, WorkInput{Agent: w, Line: &line})
	refused(t, err, "invalid", fmt.Sprintf("line holds at most %d bytes", maxLine))
}
