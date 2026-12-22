// Package enginetest is a stand-in for the hub of Cortex in the service's tests: it answers the
// routes the service calls as the hub's contract has them (the projects, and one line for a
// project's coordinator), and lets a test name a coordinator, take the hub away, make Orca fail,
// and read the lines that reached the coordinator.
package enginetest

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"cortexpapers/internal/engine"
)

type Engine struct {
	srv  *httptest.Server
	down atomic.Bool

	mu          sync.Mutex
	projects    []engine.Project
	coordinator map[string]string // project → the terminal its coordinator named
	failing     string            // why Orca takes no line ("" when it takes them)
	lines       []string
	tries       int
}

// New starts a stand-in with no project and no coordinator; it stops when the test ends.
func New(t testing.TB) *Engine {
	e := &Engine{coordinator: map[string]string{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/projects", func(w http.ResponseWriter, r *http.Request) {
		e.mu.Lock()
		defer e.mu.Unlock()
		out := append([]engine.Project{}, e.projects...)
		json.NewEncoder(w).Encode(out)
	})
	mux.HandleFunc("POST /v1/projects/{id}/coordinator/line", func(w http.ResponseWriter, r *http.Request) {
		e.mu.Lock()
		defer e.mu.Unlock()
		id := r.PathValue("id")
		e.tries++
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			refuse(w, 400, "invalid", "send the body as application/json")
			return
		}
		var in struct {
			Line string `json:"line"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil || strings.TrimSpace(in.Line) == "" || strings.ContainsAny(in.Line, "\n\r\t") {
			refuse(w, 400, "invalid", "line is one line of 1 to 2000 characters")
			return
		}
		if !e.there(id) {
			refuse(w, 404, "not_found", "no project "+id)
			return
		}
		terminal := e.coordinator[id]
		if terminal == "" {
			refuse(w, 409, "conflict", "no coordinator is named for "+id+": the line is not sent")
			return
		}
		if e.failing != "" {
			refuse(w, 502, "unavailable", "the line did not reach the coordinator of "+id+" at terminal "+terminal+": "+e.failing)
			return
		}
		e.lines = append(e.lines, id+" "+in.Line)
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"project": id, "terminal": terminal, "sent": true})
	})
	e.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if e.down.Load() {
			http.Error(w, "Service Unavailable", http.StatusServiceUnavailable)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(e.srv.Close)
	return e
}

func refuse(w http.ResponseWriter, status int, code, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": code, "message": msg}})
}

// called with mu held
func (e *Engine) there(id string) bool {
	for _, p := range e.projects {
		if p.ID == id && p.There {
			return true
		}
	}
	return false
}

// URL is the stand-in's address, a hub address of this machine.
func (e *Engine) URL() string { return e.srv.URL }

// Client reaches the stand-in.
func (e *Engine) Client() engine.Client { return engine.Client{Base: e.srv.URL} }

// Project makes a project whose folder is there.
func (e *Engine) Project(id string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i, p := range e.projects {
		if p.ID == id {
			e.projects[i].There = true
			return
		}
	}
	e.projects = append(e.projects, engine.Project{ID: id, There: true, Repo: "/ws/01-projects/" + id, Docs: "/ws/01-projects/" + id + "/openspec"})
}

// Gone marks a project's folder gone: the hub still lists it, with there false.
func (e *Engine) Gone(id string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i, p := range e.projects {
		if p.ID == id {
			e.projects[i].There = false
		}
	}
}

// Delete forgets a project, as master's delete on the page does, with its coordinator.
func (e *Engine) Delete(id string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i, p := range e.projects {
		if p.ID == id {
			e.projects = append(e.projects[:i], e.projects[i+1:]...)
			break
		}
	}
	delete(e.coordinator, id)
}

// Coordinator names the terminal of a project's coordinator, as its session does; "" names none.
func (e *Engine) Coordinator(project, terminal string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.coordinator[project] = terminal
}

// Failing makes Orca take no line, for the reason given; "" makes it take them again.
func (e *Engine) Failing(why string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.failing = why
}

// Down takes the hub away (every call answers 503, as a stopped hub behind nothing) or brings it
// back.
func (e *Engine) Down(down bool) { e.down.Store(down) }

// Lines answers every line that reached a coordinator, in order: "<project> <line>".
func (e *Engine) Lines() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]string{}, e.lines...)
}

// Tries answers how many lines were sent to the stand-in, taken or not.
func (e *Engine) Tries() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.tries
}
