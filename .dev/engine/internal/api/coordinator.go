package api

import (
	"net/http"

	"hub/internal/core"
)

// coordinator adds the routes of a project's coordinator: the terminal it named, and one line
// sent to that terminal.
func (s *Server) coordinator(m *http.ServeMux) {
	m.HandleFunc("GET /v1/projects/{id}/coordinator", s.wrap(func(r *http.Request) (any, error) {
		return s.E.Coordinator(r.PathValue("id"))
	}))
	m.HandleFunc("PUT /v1/projects/{id}/coordinator", s.wrap(func(r *http.Request) (any, error) {
		var in struct {
			Terminal *string `json:"terminal"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		if in.Terminal == nil {
			return nil, &core.Error{Status: 400, Code: "invalid", Message: `send {"terminal": "<the Orca terminal's handle>"}, or "" for none`}
		}
		return s.E.SetCoordinator(r.PathValue("id"), *in.Terminal)
	}))
	m.HandleFunc("POST /v1/projects/{id}/coordinator/line", s.wrap(func(r *http.Request) (any, error) {
		var in struct {
			Line string `json:"line"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		return s.E.TellCoordinator(r.Context(), r.PathValue("id"), in.Line)
	}))
}
