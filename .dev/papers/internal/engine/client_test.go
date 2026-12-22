package engine

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cortexpapers/internal/runlog"
)

// standIn answers the hub's routes the service calls, as the hub's contract says: the projects,
// and one line for a project's coordinator, refused (409) while none is named.
type standIn struct {
	mu          sync.Mutex
	down        atomic.Bool // answers 503 with no hub's words, as a proxy before a stopped hub
	projects    []Project
	coordinator map[string]string
	lines       []string // "project line", in the order they came
	tries       int
}

func newStandIn(t *testing.T) (*standIn, *httptest.Server) {
	s := &standIn{
		projects:    []Project{{ID: "library", Docs: "/ws/01-projects/library/openspec", There: true}, {ID: "vggt", There: true}, {ID: "old"}},
		coordinator: map[string]string{"library": "term_coord", "old": "term_old"},
	}
	mux := http.NewServeMux()
	fail := func(w http.ResponseWriter, status int, code, msg string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": code, "message": msg}})
	}
	mux.HandleFunc("GET /v1/projects", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		json.NewEncoder(w).Encode(s.projects)
	})
	mux.HandleFunc("POST /v1/projects/{id}/coordinator/line", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.tries++
		id := r.PathValue("id")
		if r.Header.Get("Content-Type") != "application/json" {
			fail(w, 400, "invalid", "send the body as application/json")
			return
		}
		var in struct {
			Line string `json:"line"`
		}
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&in); err != nil || in.Line == "" {
			fail(w, 400, "invalid", "line is one line of 1 to 2000 characters")
			return
		}
		there := false
		for _, p := range s.projects {
			there = there || p.ID == id && p.There
		}
		if !there {
			fail(w, 404, "not_found", "no project "+id)
			return
		}
		if s.coordinator[id] == "" {
			fail(w, 409, "conflict", "no coordinator is named for "+id+": the line is not sent")
			return
		}
		s.lines = append(s.lines, id+" "+in.Line)
		json.NewEncoder(w).Encode(map[string]any{"project": id, "terminal": s.coordinator[id], "sent": true})
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.down.Load() {
			http.Error(w, "Service Unavailable", 503)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	return s, srv
}

func (s *standIn) seen() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string{}, s.lines...)
}

func (s *standIn) name(project, terminal string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.coordinator[project] = terminal
}

func TestTheProjectsThatAreThere(t *testing.T) {
	_, srv := newStandIn(t)
	c := Client{Base: srv.URL}
	all, err := c.Projects(t.Context())
	if err != nil || len(all) != 3 || all[0].ID != "library" || all[0].Docs != "/ws/01-projects/library/openspec" {
		t.Fatalf("%+v %v", all, err)
	}
	if p, err := c.Project(t.Context(), "vggt"); err != nil || p.ID != "vggt" {
		t.Fatalf("%+v %v", p, err)
	}
	var refused *Refused
	for _, id := range []string{"gone", "old"} {
		if _, err := c.Project(t.Context(), id); !errors.As(err, &refused) || !refused.Lasting() || refused.Status != 404 {
			t.Fatalf("project %s, unknown or gone: %v", id, err)
		}
	}
}

func TestTellSendsOneLineOrSaysWhyNot(t *testing.T) {
	s, srv := newStandIn(t)
	c := Client{Base: srv.URL}
	if err := c.Tell(t.Context(), "library", "Console job 1 · Search for papers: depth · asked"); err != nil {
		t.Fatal(err)
	}
	if got := s.seen(); len(got) != 1 || got[0] != "library Console job 1 · Search for papers: depth · asked" {
		t.Fatalf("the line as the hub got it: %q", got)
	}
	var refused *Refused
	err := c.Tell(t.Context(), "vggt", "a line")
	if !errors.As(err, &refused) || refused.Status != 409 || !refused.NoCoordinator() || refused.Lasting() ||
		refused.Message != "no coordinator is named for vggt: the line is not sent" {
		t.Fatalf("a line with no coordinator named: %v", err)
	}
	if err := c.Tell(t.Context(), "gone", "a line"); !errors.As(err, &refused) || refused.Status != 404 || !refused.Lasting() || refused.NoCoordinator() {
		t.Fatalf("a line for a project the hub does not know: %v", err)
	}
	if err := c.Tell(t.Context(), "old", "a line"); !errors.As(err, &refused) || refused.Status != 404 {
		t.Fatalf("a line for a project that is gone: %v", err)
	}
}

func TestTheHubIsReachedOnThisMachineOnly(t *testing.T) {
	for _, base := range []string{"http://example.com", "https://127.0.0.1:46600", "http://127.0.0.2:46600", "http://localhost@outside.invalid", "//localhost:46600", "http://127.0.0.1:46600?x=1"} {
		if Local(base) {
			t.Errorf("took %s", base)
		}
	}
	for _, base := range []string{DefaultURL, "http://localhost:3", "http://[::1]:3"} {
		if !Local(base) {
			t.Errorf("refused %s", base)
		}
	}
	var unreachable *Unreachable
	if _, err := (Client{Base: "http://example.com"}).Projects(t.Context()); !errors.As(err, &unreachable) {
		t.Fatalf("a call to another machine: %v", err)
	}
}

func TestNoRedirectIsFollowedAndOnlyTheHubsAnswersCount(t *testing.T) {
	var reached atomic.Bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached.Store(true)
		w.Write([]byte("[]"))
	}))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL+"/v1/projects", http.StatusFound)
	}))
	defer source.Close()
	var unreachable *Unreachable
	if _, err := (Client{Base: source.URL}).Projects(t.Context()); !errors.As(err, &unreachable) || reached.Load() {
		t.Fatalf("a redirect: %v, followed %v", err, reached.Load())
	}
	words := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("not json")) }))
	defer words.Close()
	if _, err := (Client{Base: words.URL}).Projects(t.Context()); !errors.As(err, &unreachable) || !strings.Contains(err.Error(), "not the hub's") {
		t.Fatalf("an answer that is not JSON: %v", err)
	}
}

func TestTellerKeepsOrderWhileTheHubIsAway(t *testing.T) {
	s, srv := newStandIn(t)
	box := &MemoryOutbox{}
	var told []string
	teller := &Teller{Client: Client{Base: srv.URL}, Box: box, Every: time.Hour, Told: func(p Pending) { told = append(told, p.Key) }}
	s.down.Store(true)
	for _, key := range []string{"job:1", "job:2", "job:3"} {
		if err := teller.Tell("library", key, "line of "+key); err != nil {
			t.Fatal(err)
		}
	}
	var unreachable *Unreachable
	if n, err := teller.Flush(t.Context()); n != 0 || !errors.As(err, &unreachable) {
		t.Fatalf("the hub away: %d sent, %v", n, err)
	}
	if rows, _ := box.List(); len(rows) != 3 || len(s.seen()) != 0 || len(told) != 0 {
		t.Fatalf("kept %+v, the hub saw %v, told %v", rows, s.seen(), told)
	}
	s.down.Store(false)
	if n, err := teller.Flush(t.Context()); n != 3 || err != nil {
		t.Fatalf("the hub back: %d sent, %v", n, err)
	}
	if got := strings.Join(s.seen(), ","); got != "library line of job:1,library line of job:2,library line of job:3" {
		t.Fatal(got)
	}
	if rows, _ := box.List(); len(rows) != 0 || strings.Join(told, ",") != "job:1,job:2,job:3" {
		t.Fatalf("still kept: %+v; told %v", rows, told)
	}
}

// While no coordinator is named the lines wait, none is lost, and the reason is logged once.
func TestTellerWaitsForACoordinator(t *testing.T) {
	s, srv := newStandIn(t)
	box := &MemoryOutbox{}
	var log bytes.Buffer
	teller := &Teller{Client: Client{Base: srv.URL}, Box: box, Every: time.Hour, Log: runlog.New(&log)}
	s.name("library", "")
	teller.Tell("library", "job:1", "first")
	teller.Tell("library", "job:2", "second")
	var refused *Refused
	for range 3 {
		if n, err := teller.Flush(t.Context()); n != 0 || !errors.As(err, &refused) || !refused.NoCoordinator() {
			t.Fatalf("no coordinator named: %d sent, %v", n, err)
		}
	}
	if rows, _ := box.List(); len(rows) != 2 {
		t.Fatalf("a line was lost while no coordinator is named: %+v", rows)
	}
	if n := strings.Count(log.String(), "a line waits for the coordinator"); n != 1 || !strings.Contains(log.String(), `why="no coordinator is named for library: the line is not sent"`) {
		t.Fatalf("the reason is logged once, got %d:\n%s", n, log.String())
	}
	s.name("library", "term_new")
	if n, err := teller.Flush(t.Context()); n != 2 || err != nil {
		t.Fatalf("a coordinator named: %d sent, %v", n, err)
	}
	if got := strings.Join(s.seen(), ","); got != "library first,library second" {
		t.Fatal(got)
	}
}

func TestTellerLetsGoWhatTheHubRefusesForGood(t *testing.T) {
	s, srv := newStandIn(t)
	var log bytes.Buffer
	var told []string
	teller := &Teller{Client: Client{Base: srv.URL}, Every: time.Hour, Log: runlog.New(&log), Told: func(p Pending) { told = append(told, p.Key) }}
	teller.Tell("gone", "job:7", "a line")
	teller.Tell("library", "job:8", "another")
	if n, err := teller.Flush(t.Context()); n != 1 || err != nil {
		t.Fatalf("%d sent, %v", n, err)
	}
	if got := strings.Join(s.seen(), ","); got != "library another" || strings.Join(told, ",") != "job:8" {
		t.Fatal(got, told)
	}
	if !strings.Contains(log.String(), `lines problem="the hub refused a line: it is let go" project=gone key=job:7 why="no project gone"`) {
		t.Fatal(log.String())
	}
}

func TestTellerRunSendsAtOnceAndAgainLater(t *testing.T) {
	s, srv := newStandIn(t)
	teller := &Teller{Client: Client{Base: srv.URL}, Every: 50 * time.Millisecond}
	done := make(chan struct{})
	ctx := t.Context()
	go func() { teller.Run(ctx); close(done) }()
	teller.Tell("library", "job:1", "one")
	waitFor(t, func() bool { return len(s.seen()) == 1 })
	s.down.Store(true)
	teller.Tell("library", "job:2", "two")
	time.Sleep(120 * time.Millisecond)
	s.down.Store(false)
	waitFor(t, func() bool { return len(s.seen()) == 2 })
	if got := strings.Join(s.seen(), ","); got != "library one,library two" {
		t.Fatal(got)
	}
}

// Each try that fails doubles the wait: a hub that stays away is not asked every few moments.
func TestTellerRunBacksOff(t *testing.T) {
	s, srv := newStandIn(t)
	teller := &Teller{Client: Client{Base: srv.URL}, Every: 20 * time.Millisecond}
	s.name("library", "")
	ctx := t.Context()
	go teller.Run(ctx)
	teller.Tell("library", "job:1", "one")
	time.Sleep(500 * time.Millisecond)
	s.mu.Lock()
	tries := s.tries
	s.mu.Unlock()
	// 20, 40, 80, 160, 320 ms after the first try: five or six tries in half a second, not 25.
	if tries < 3 || tries > 8 {
		t.Fatalf("%d tries in 500 ms with a 20 ms start", tries)
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("not within 3 s")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
