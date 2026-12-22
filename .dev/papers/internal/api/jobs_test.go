package api

import (
	"bufio"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"cortexpapers/internal/engine/enginetest"
	"cortexpapers/internal/events"
	"cortexpapers/internal/index"
	"cortexpapers/internal/jobs"
)

// newJobsFixture serves the index of newFixture's library and the jobs, on a stand-in hub with
// the project library, whose coordinator has named its terminal.
func newJobsFixture(t *testing.T) (*fixture, *enginetest.Engine) {
	t.Helper()
	zot, _ := zoteroStandIn(t)
	folder, upkeep := folders(t)
	write(t, folder, "a.md", read)
	hub := &events.Hub{}
	idx, err := index.Open(index.Config{API: zot.URL + "/api/users/0", Exclude: []string{}, VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep, Every: time.Hour, Emit: hub.Emit})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { idx.Close() })
	if s := idx.Refresh(t.Context()); s.State != "ok" {
		t.Fatal(s)
	}
	eng := enginetest.New(t)
	eng.Project("library")
	eng.Coordinator("library", "term_library")
	svc, err := jobs.Open(jobs.Config{VarDir: t.TempDir(), Engine: eng.Client(), Library: idx, Emit: hub.Emit, Every: time.Hour, TellEvery: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { svc.Close() })
	srv := httptest.NewServer((&Server{Index: idx, Jobs: svc, Events: hub, Version: "9.9.9", Ping: 50 * time.Millisecond}).Handler())
	t.Cleanup(srv.Close)
	return &fixture{srv, folder, upkeep, idx}, eng
}

func TestTheJobRoutes(t *testing.T) {
	f, eng := newJobsFixture(t)
	js := "Content-Type"
	post := func(path, body string, headers ...string) answer {
		t.Helper()
		return f.do(t, "POST", path, strings.NewReader(body), append([]string{js, "application/json"}, headers...)...)
	}
	var kinds []jobs.Kind
	f.do(t, "GET", "/v1/papers/job-kinds", nil).decode(t, &kinds)
	if len(kinds) != 8 || kinds[0].Kind != "search" {
		t.Fatalf("kinds: %+v", kinds)
	}
	for _, tc := range []struct{ path, body, field string }{
		{"/v1/papers/projects/library/jobs", `{"kind":"gmail_check","input":{},"repeat_days":7}`, "repeat_days"},
		{"/v1/papers/projects/library/look", `{"agent":"library/coordinator","drain":true}`, "drain"},
		{"/v1/papers/jobs/1/preview", `{"decision":"approved","typo":[]}`, "typo"},
		{"/v1/papers/jobs/1/stop", `{"force":true}`, "force"},
	} {
		post(tc.path, tc.body).refusal(t, 400, "invalid", `unknown field "`+tc.field+`"`)
	}
	post("/v1/papers/projects/vggt/jobs", `{"kind":"gmail_check","input":{}}`).refusal(t, 404, "not_found", "no project vggt")
	page := "http://127.0.0.1:46600"
	post("/v1/papers/projects/library/jobs", `{"kind":"gmail_check","input":{},"agent":"library/coordinator"}`, "Origin", page).refusal(t, 403, "forbidden", "not for a page")
	post("/v1/papers/projects/library/look", `{"agent":"library/coordinator"}`, "Origin", page).refusal(t, 403, "forbidden", "not for a page")
	made := post("/v1/papers/projects/library/jobs", `{"kind":"sync","input":{"collections":true}}`)
	var j jobs.Job
	made.decode(t, &j)
	if made.status != 201 || j.ID != 1 || j.State != "asked" {
		t.Fatalf("a job made: %d %s", made.status, made.body)
	}
	var list []jobs.Job
	f.do(t, "GET", "/v1/papers/projects/library/jobs?state=open", nil).decode(t, &list)
	if len(list) != 1 {
		t.Fatalf("open jobs: %+v", list)
	}
	f.do(t, "GET", "/v1/papers/jobs/one", nil).refusal(t, 404, "not_found", "a job's id is a number")
	f.do(t, "GET", "/v1/papers/jobs/9", nil).refusal(t, 404, "not_found", "no job 9")

	// The coordinator's look answers the open jobs and takes the lines that waited for it; a
	// job made from its session is asked and tells no line.
	var look jobs.Look
	post("/v1/papers/projects/library/look", `{"agent":"library/coordinator"}`).decode(t, &look)
	if len(look.Jobs) != 1 || len(look.Lines) != 1 || look.Lines[0] != "Console job 1 · Sync the library: collection pages · asked" || look.Jobs[0].Told == "" {
		t.Fatalf("the look: %+v", look)
	}
	post("/v1/papers/projects/library/look", `{"agent":"library/j-1"}`).refusal(t, 409, "conflict", "only the coordinator of library")
	chat := post("/v1/papers/projects/library/jobs", `{"kind":"gmail_check","input":{},"agent":"library/coordinator"}`)
	var fromChat jobs.Job
	chat.decode(t, &fromChat)
	if chat.status != 201 || fromChat.ID != 2 || fromChat.State != "asked" || fromChat.Agent == nil || *fromChat.Agent != "library/coordinator" {
		t.Fatalf("a job from the coordinator's session: %d %s", chat.status, chat.body)
	}
	post("/v1/papers/projects/library/look", `{"agent":"library/coordinator"}`).decode(t, &look)
	if len(look.Jobs) != 2 || len(look.Lines) != 0 || len(eng.Lines()) != 0 {
		t.Fatalf("a job from chat told a line: %+v, %v", look, eng.Lines())
	}
	post("/v1/papers/jobs/2/stop", "")

	work := "/v1/papers/jobs/1/work"
	post(work, `{"agent":"library/j-1","state":"running"}`, "Origin", page).refusal(t, 403, "forbidden", "not for a page")
	post(work, `{"agent":"library/j-1","job":1}`).refusal(t, 400, "invalid", `job has no field "job"`)
	big := strings.NewReader("{" + strings.Repeat(" ", MaxBody) + "}")
	f.do(t, "POST", work, big, js, "application/json").refusal(t, 413, "invalid", "a job batch can be sent in several calls")
	var w jobs.Work
	took := post(work, `{"agent":"library/j-1","state":"running"}`)
	took.decode(t, &w)
	if took.status != 200 || w.State != "running" || w.Holder == nil || *w.Holder != "library/j-1" || w.Next == "" || strings.Contains(string(took.body), "holder_present") {
		t.Fatalf("a take: %d %s", took.status, took.body)
	}
	post(work, `{"agent":"library/j-1b","state":"running"}`).refusal(t, 409, "conflict", "held by library/j-1")
	post(work, `{"agent":"library/j-1b","state":"running","takeover":true}`).decode(t, &w)
	if w.Holder == nil || *w.Holder != "library/j-1b" {
		t.Fatalf("a takeover: %+v", w)
	}
	post(work, `{"agent":"library/j-1","state":"running","takeover":true}`).decode(t, &w)
	post(work, `{"agent":"library/j-1","state":"waiting","preview":[{"id":"a","text":"Write page A"}]}`).decode(t, &w)
	post("/v1/papers/jobs/1/preview", `{"decision":"approved","rows":["a"],"stamp":"old"}`).refusal(t, 409, "changed", "look at the job again")
	var needs jobs.Needs
	f.do(t, "GET", "/v1/papers/projects/library/needs", nil).decode(t, &needs)
	if needs.Count != 1 || needs.Needs[0].Kind != "job_waiting" || needs.Needs[0].Ident != "job:1:1" {
		t.Fatalf("needs: %+v", needs)
	}
	post("/v1/papers/jobs/1/preview", fmt.Sprintf(`{"decision":"approved","rows":["a"],"stamp":%q}`, w.Stamp)).decode(t, &j)
	if j.State != "running" {
		t.Fatalf("after the decision: %+v", j)
	}
	if a := f.do(t, "POST", "/v1/papers/jobs/1/stop", nil); a.status != 200 {
		t.Fatalf("a stop with no body: %d %s", a.status, a.body)
	}
	f.do(t, "DELETE", "/v1/papers/jobs/1/repeat", nil).refusal(t, 404, "not_found", "no route DELETE /v1/papers/jobs/1/repeat")
	var ended jobs.Job
	f.do(t, "GET", "/v1/papers/jobs/1", nil).decode(t, &ended)
	var raw map[string]any
	f.do(t, "GET", "/v1/papers/jobs/1", nil).decode(t, &raw)
	for _, gone := range []string{"repeat_days", "next_at", "since", "parent", "holder_present"} {
		if _, ok := raw[gone]; ok {
			t.Fatalf("a job still answers %q: %v", gone, raw)
		}
	}
	if ended.State != "stopped" || raw["told"] != "" {
		t.Fatalf("the stopped job, its line not yet taken: %+v", raw)
	}
	f.do(t, "PUT", "/v1/papers/jobs/1/stop", nil).refusal(t, 405, "invalid", "POST")
}

func TestTheCandidateRoutes(t *testing.T) {
	f, _ := newJobsFixture(t)
	js := "Content-Type"
	post := func(method, path, body string) answer {
		t.Helper()
		return f.do(t, method, path, strings.NewReader(body), js, "application/json")
	}
	post("POST", "/v1/papers/projects/library/jobs", `{"kind":"gmail_check","input":{}}`)
	post("POST", "/v1/papers/jobs/1/work", `{"agent":"library/j-1","state":"running"}`)
	var w jobs.Work
	post("POST", "/v1/papers/jobs/1/work", `{"agent":"library/j-1","batch":{"done":true,"candidates":[{"title":"Depth Pro: Sharp Monocular Metric Depth","arxiv_id":"2410.02073"},{"title":"A new paper"}]}}`).decode(t, &w)
	if w.Batch == nil || w.Batch.FiledRows != 2 || w.Batch.InLibrary != 1 {
		t.Fatalf("the run: %+v", w)
	}
	var batches struct {
		Library string
		Batches []struct{ ID int64 }
	}
	f.do(t, "GET", "/v1/papers/projects/library/candidate-batches", nil).decode(t, &batches)
	if batches.Library != "current" || len(batches.Batches) != 1 {
		t.Fatalf("batches: %+v", batches)
	}
	f.do(t, "GET", "/v1/papers/candidate-batches/x", nil).refusal(t, 404, "not_found", "a batch's id is a number")
	f.do(t, "GET", "/v1/papers/projects/library/candidates?limit=500", nil).refusal(t, 400, "invalid", "limit must be an integer from 1 to 200")
	f.do(t, "GET", "/v1/papers/projects/library/candidates?before=0", nil).refusal(t, 400, "invalid", "before must be a positive id")
	var list struct {
		Candidates []struct {
			ID         int64
			State      string
			LibraryKey string `json:"library_key"`
		}
	}
	f.do(t, "GET", fmt.Sprintf("/v1/papers/candidate-batches/%d?state=in_library", batches.Batches[0].ID), nil).decode(t, &list)
	if len(list.Candidates) != 1 || list.Candidates[0].LibraryKey != "PRO00001" {
		t.Fatalf("the library match: %+v", list)
	}
	post("PATCH", "/v1/papers/projects/library/candidates", `{"ids":[1],"state":"dropped","why":"x"}`).refusal(t, 400, "invalid", `unknown field "why"`)
	post("PATCH", "/v1/papers/projects/library/candidates", `{"ids":[1],"state":"dropped"}`).decode(t, &list)
	if list.Candidates[0].State != "dropped" {
		t.Fatalf("a drop: %+v", list)
	}
	post("POST", "/v1/papers/projects/library/candidates/import", `{"ids":[2],"collection":"NOPE0000"}`).refusal(t, 400, "invalid", "unknown Zotero collection key")
	imp := post("POST", "/v1/papers/projects/library/candidates/import", `{"ids":[2],"collection":"CV000001"}`)
	var j jobs.Job
	imp.decode(t, &j)
	if imp.status != 201 || j.Kind != "import" {
		t.Fatalf("an import: %d %s", imp.status, imp.body)
	}
	f.do(t, "GET", "/v1/papers/projects/gone/candidates", nil).refusal(t, 404, "not_found", "no project gone")
}

func TestTheStreamTellsJobsAndCandidates(t *testing.T) {
	f, _ := newJobsFixture(t)
	resp, err := http.Get(f.srv.URL + "/v1/papers/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	lines := bufio.NewScanner(resp.Body)
	next := func() string {
		t.Helper()
		for lines.Scan() {
			if name, ok := strings.CutPrefix(lines.Text(), "event: "); ok {
				return name
			}
		}
		t.Fatal("the stream ended")
		return ""
	}
	if got := next(); got != "hello" {
		t.Fatal(got)
	}
	f.do(t, "POST", "/v1/papers/projects/library/jobs", strings.NewReader(`{"kind":"gmail_check","input":{}}`), "Content-Type", "application/json")
	if got := next(); got != "job.changed" {
		t.Fatal(got)
	}
	f.do(t, "POST", "/v1/papers/jobs/1/work", strings.NewReader(`{"agent":"library/j-1","state":"running"}`), "Content-Type", "application/json")
	f.do(t, "POST", "/v1/papers/jobs/1/work", strings.NewReader(`{"agent":"library/j-1","batch":{"candidates":[{"title":"A"}]}}`), "Content-Type", "application/json")
	var got []string
	for len(got) < 3 {
		got = append(got, next())
	}
	if strings.Join(got, " ") != "job.changed job.changed candidate.changed" {
		t.Fatal(got)
	}
}
