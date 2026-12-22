package api

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/jobs"
)

// tooLargeWork is the refusal of a work call over the body limit: a finder's batch is sent in
// several calls instead.
var tooLargeWork = &fail.Error{Status: http.StatusRequestEntityTooLarge, Code: "invalid",
	Message: "The request body limit is 8388608 bytes (8 MiB), and a job batch can be sent in several calls with fewer rows each."}

// jobRoutes answers the Console's jobs and the candidates, under /v1/papers.
func (s *Server) jobRoutes(on func(string, string, http.HandlerFunc)) {
	h := func(method, path string, fn handler) { on(method, path, wrap(fn)) }
	made := func(method, path string, fn handler) { on(method, path, wrapStatus(http.StatusCreated, fn)) }
	j := s.Jobs

	h("GET", "/v1/papers/job-kinds", func(r *http.Request) (any, error) { return j.Kinds(), nil })
	made("POST", "/v1/papers/projects/{project}/jobs", func(r *http.Request) (any, error) {
		var in jobs.Input
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		if in.Agent != "" && r.Header.Get("Origin") != "" {
			return nil, fail.Forbidden("a job made by an agent is for the scripts on this machine, not for a page")
		}
		return j.Ask(r.Context(), r.PathValue("project"), in)
	})
	h("POST", "/v1/papers/projects/{project}/look", func(r *http.Request) (any, error) {
		if r.Header.Get("Origin") != "" {
			return nil, fail.Forbidden("the coordinator's look is for the scripts on this machine, not for a page")
		}
		var in jobs.LookIn
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		return j.Look(r.Context(), r.PathValue("project"), in)
	})
	h("GET", "/v1/papers/projects/{project}/jobs", func(r *http.Request) (any, error) {
		return j.Jobs(r.Context(), r.PathValue("project"), r.URL.Query().Get("state"))
	})
	h("GET", "/v1/papers/jobs/{id}", func(r *http.Request) (any, error) {
		id, err := jobID(r)
		if err != nil {
			return nil, err
		}
		return j.Job(id)
	})
	h("POST", "/v1/papers/jobs/{id}/preview", func(r *http.Request) (any, error) {
		id, err := jobID(r)
		if err != nil {
			return nil, err
		}
		var in jobs.PreviewInput
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		return j.Decide(r.Context(), id, in)
	})
	h("POST", "/v1/papers/jobs/{id}/stop", func(r *http.Request) (any, error) {
		id, err := jobID(r)
		if err != nil {
			return nil, err
		}
		if err := emptyBody(r); err != nil {
			return nil, err
		}
		return j.Stop(id)
	})
	h("POST", "/v1/papers/jobs/{id}/work", func(r *http.Request) (any, error) {
		if r.Header.Get("Origin") != "" {
			return nil, fail.Forbidden("work on a job is for the agents' scripts on this machine, not for a page")
		}
		id, err := jobID(r)
		if err != nil {
			return nil, err
		}
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
			return nil, fail.Invalid("send application/json")
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				return nil, tooLargeWork
			}
			return nil, fail.Invalid("the body could not be read")
		}
		in, err := jobs.DecodeWork(body)
		if err != nil {
			return nil, err
		}
		return j.Work(r.Context(), id, in)
	})
	h("GET", "/v1/papers/projects/{project}/needs", func(r *http.Request) (any, error) {
		return j.Needs(r.Context(), r.PathValue("project"))
	})

	h("GET", "/v1/papers/projects/{project}/candidate-batches", func(r *http.Request) (any, error) {
		f, err := candidateFilter(r)
		if err != nil {
			return nil, err
		}
		return j.Batches(r.Context(), r.PathValue("project"), f.Limit, f.Before)
	})
	h("GET", "/v1/papers/candidate-batches/{id}", func(r *http.Request) (any, error) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			return nil, fail.NotFound("a batch's id is a number")
		}
		q := r.URL.Query()
		return j.Batch(id, candidates.Filter{Query: q.Get("q"), State: q.Get("state")})
	})
	h("GET", "/v1/papers/projects/{project}/candidates", func(r *http.Request) (any, error) {
		f, err := candidateFilter(r)
		if err != nil {
			return nil, err
		}
		return j.Candidates(r.Context(), r.PathValue("project"), f)
	})
	h("PATCH", "/v1/papers/projects/{project}/candidates", func(r *http.Request) (any, error) {
		var in candidates.StateInput
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		return j.SetCandidates(r.Context(), r.PathValue("project"), in)
	})
	made("POST", "/v1/papers/projects/{project}/candidates/import", func(r *http.Request) (any, error) {
		var in candidates.ImportInput
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		return j.Import(r.Context(), r.PathValue("project"), in)
	})
}

func jobID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return 0, fail.NotFound("a job's id is a number")
	}
	return id, nil
}

func candidateFilter(r *http.Request) (candidates.Filter, error) {
	q := r.URL.Query()
	f := candidates.Filter{Query: q.Get("q"), State: q.Get("state"), Limit: 100}
	if q.Has("limit") {
		limit, err := strconv.Atoi(q.Get("limit"))
		if err != nil || limit < 1 || limit > 200 {
			return f, fail.Invalid("limit must be an integer from 1 to 200")
		}
		f.Limit = limit
	}
	if q.Has("before") {
		before, err := strconv.ParseInt(q.Get("before"), 10, 64)
		if err != nil || before < 1 {
			return f, fail.Invalid("before must be a positive id")
		}
		f.Before = before
	}
	return f, nil
}

func wrapStatus(status int, fn handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		v, err := fn(r)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, status, v)
	}
}
