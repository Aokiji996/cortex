package jobs

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/engine/enginetest"
	"cortexpapers/internal/events"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
	"cortexpapers/internal/zotero"
)

// fakeLibrary is the papers index as the jobs read it: a read of Zotero with its state, and
// the anchors. The library holds DEPTH, FLOW, POSE and WEB, titled "Paper <key>"; its state is
// "none" until a test says otherwise.
type fakeLibrary struct {
	mu      sync.Mutex
	read    *index.Read
	state   string
	anchors []index.Anchor
}

func newLibrary() *fakeLibrary {
	items := map[string]index.Paper{}
	for _, key := range []string{"DEPTH", "FLOW", "POSE", "WEB"} {
		items[key] = index.Paper{Paper: zotero.Paper{Key: key, Title: "Paper " + key}}
	}
	return &fakeLibrary{read: &index.Read{Items: items, Collections: map[string]index.Collection{}}, state: "none"}
}

func (f *fakeLibrary) Library() (*index.Read, index.State) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.read, index.State{State: f.state}
}

func (f *fakeLibrary) Anchors() []index.Anchor {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]index.Anchor(nil), f.anchors...)
}

func (f *fakeLibrary) setState(state string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.state = state
}

func (f *fakeLibrary) setAnchors(names ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.anchors = nil
	for _, n := range names {
		f.anchors = append(f.anchors, index.Anchor{Name: n})
	}
}

// change publishes a new read made from the last one, as a look at Zotero would.
func (f *fakeLibrary) change(edit func(*index.Read)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	next := *f.read
	next.Items = map[string]index.Paper{}
	for k, v := range f.read.Items {
		next.Items[k] = v
	}
	next.Collections = map[string]index.Collection{}
	for k, v := range f.read.Collections {
		next.Collections[k] = v
	}
	edit(&next)
	f.read = &next
}

type fixture struct {
	t     *testing.T
	s     *Service
	eng   *enginetest.Engine
	lib   *fakeLibrary
	hub   *events.Hub
	cfg   Config
	mu    sync.Mutex
	clock time.Time // zero: the real time
	coord string
}

// newFixture opens a service on a stand-in hub that holds the projects library and other;
// library's coordinator has named its terminal, other's has not.
func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{t: t, eng: enginetest.New(t), lib: newLibrary(), hub: &events.Hub{}, coord: "library/" + Coordinator}
	f.eng.Project("library")
	f.eng.Project("other")
	f.eng.Coordinator("library", "term_library")
	f.cfg = Config{VarDir: t.TempDir(), Engine: f.eng.Client(), Library: f.lib, Emit: f.hub.Emit, Now: f.now, Every: time.Hour, TellEvery: time.Hour}
	f.open()
	return f
}

func (f *fixture) open() {
	f.t.Helper()
	s, err := Open(f.cfg)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { s.Close() })
	f.s = s
}

func (f *fixture) now() time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.clock.IsZero() {
		return time.Now()
	}
	return f.clock
}

func (f *fixture) setNow(t time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.clock = t
}

func (f *fixture) ask(kind, input string) Job {
	f.t.Helper()
	return must[Job](f.t)(f.s.Ask(f.t.Context(), "library", Input{Kind: kind, Input: json.RawMessage(input)}))
}

// reader names an agent the coordinator of library started.
func (f *fixture) reader(name string) string { return "library/" + name }

// takeover has agent take a running job from its holder, on the coordinator's word.
func (f *fixture) takeover(j Job, agent string) Work {
	f.t.Helper()
	return must[Work](f.t)(f.work(j.ID, WorkInput{Agent: agent, State: "running", Takeover: true}))
}

func (f *fixture) flush() {
	f.t.Helper()
	if _, err := f.s.Flush(f.t.Context()); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) needs() Needs {
	f.t.Helper()
	return must[Needs](f.t)(f.s.Needs(f.t.Context(), "library"))
}

func (f *fixture) work(id int64, in WorkInput) (Work, error) {
	f.t.Helper()
	return f.s.Work(f.t.Context(), id, in)
}

func (f *fixture) run(j Job, agent, state string) Work {
	f.t.Helper()
	in := WorkInput{Agent: agent, State: state}
	if state == "done" || state == "failed" {
		in.Report = &Report{Text: "Run finished as " + state + "."}
	}
	return must[Work](f.t)(f.work(j.ID, in))
}

func (f *fixture) decide(id int64, decision string, rows []string, stamp string) Job {
	f.t.Helper()
	return must[Job](f.t)(f.s.Decide(f.t.Context(), id, PreviewInput{decision, rows, stamp}))
}

func (f *fixture) list() []Job {
	f.t.Helper()
	return must[[]Job](f.t)(f.s.Jobs(f.t.Context(), "library", ""))
}

func (f *fixture) hasNeed(kind string, id int64) bool {
	f.t.Helper()
	prefix := fmt.Sprintf("job:%d", id)
	for _, n := range f.needs().Needs {
		if n.Kind == kind && (n.Ident == prefix || strings.HasPrefix(n.Ident, prefix+":")) {
			return true
		}
	}
	return false
}

// candidateJob starts a job of kind and has a reader of its own take it.
func (f *fixture) candidateJob(kind string) (Job, string) {
	f.t.Helper()
	input := `{}`
	switch kind {
	case "search":
		input = `{"guidance":"test"}`
	case "sync":
		input = `{"collections":true}`
	}
	j := f.ask(kind, input)
	w := f.reader(fmt.Sprintf("j-%d", j.ID))
	f.run(j, w, "running")
	return j, w
}

func candidateInput(rows ...candidates.Row) *candidates.BatchInput {
	raw := make([]json.RawMessage, len(rows))
	for i, row := range rows {
		raw[i] = json.RawMessage(toJSON(row))
	}
	return &candidates.BatchInput{Candidates: raw}
}

// file files rows as one whole run of a new mail check.
func (f *fixture) file(rows ...candidates.Row) candidates.BatchAck {
	f.t.Helper()
	j, w := f.candidateJob("gmail_check")
	in := candidateInput(rows...)
	in.Done = true
	return *must[Work](f.t)(f.work(j.ID, WorkInput{Agent: w, Batch: in})).Batch
}

func (f *fixture) batch(id int64, filter candidates.Filter) candidates.BatchDetail {
	f.t.Helper()
	return must[candidates.BatchDetail](f.t)(f.s.Batch(id, filter))
}

// must is curried so that a test passes both results of a call.
func must[T any](t *testing.T) func(T, error) T {
	t.Helper()
	return func(result T, err error) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
}

func refused(t *testing.T, err error, code, words string) {
	t.Helper()
	var got *fail.Error
	if !errors.As(err, &got) || got.Code != code || !strings.Contains(got.Message, words) {
		t.Fatalf("wanted %s containing %q, got %v", code, words, err)
	}
}

// drain answers the events of a subscription that are already there.
func drain(ch <-chan events.Event) []events.Event {
	var out []events.Event
	for {
		select {
		case ev := <-ch:
			out = append(out, ev)
		default:
			return out
		}
	}
}

// errDecision answers the decision a refusal carries back to the worker.
func errDecision(err error) (*Decision, bool) {
	var fe *fail.Error
	if !errors.As(err, &fe) {
		return nil, false
	}
	d, ok := fe.Decision.(*Decision)
	return d, ok
}
