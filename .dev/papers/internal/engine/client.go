// Package engine is the papers service's small client of the hub of Cortex: the projects the hub
// lists, and one line told to a project's coordinator (POST
// /v1/projects/{id}/coordinator/line), which the hub sends to the terminal the coordinator named.
// It reads the hub's answers and nothing else of it.
package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultURL is the hub's address on this machine.
const DefaultURL = "http://127.0.0.1:46600"

// Client reaches the hub at Base.
type Client struct {
	Base string
	HTTP *http.Client // nil: directly, never through a proxy, no redirect followed
}

// The hub has no redirects: one must never carry a call to another address.
var direct = &http.Client{
	Transport:     &http.Transport{IdleConnTimeout: 30 * time.Second},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// Local says whether base is a hub address of this machine: http on a loopback host, with
// nothing but a path after it.
func Local(base string) bool {
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "http" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	switch strings.ToLower(u.Hostname()) {
	case "127.0.0.1", "localhost", "::1":
		return true
	}
	return false
}

// Project is a project as the hub lists it: There is false once its folder is gone.
type Project struct {
	ID    string `json:"id"`
	Docs  string `json:"docs"`
	Repo  string `json:"repo"`
	There bool   `json:"there"`
}

// Unreachable means the hub did not answer, or answered as no hub does: the call may be
// made again later.
type Unreachable struct {
	Call, Reason string
}

func (e *Unreachable) Error() string { return e.Call + ": " + e.Reason }

// Refused is the hub's refusal: its status, code and words. Made again, the call is refused
// again, save a 5xx.
type Refused struct {
	Call    string
	Status  int
	Code    string
	Message string
}

func (e *Refused) Error() string {
	return fmt.Sprintf("%s: the hub refused it (%d %s): %s", e.Call, e.Status, e.Code, e.Message)
}

// Lasting says whether the refusal stands however often the call is made: every 4xx does, save
// 409, the hub's word that no coordinator is named yet.
func (e *Refused) Lasting() bool {
	return e.Status >= 400 && e.Status < 500 && e.Status != http.StatusConflict
}

// NoCoordinator says whether the refusal is the hub's word that no coordinator is named.
func (e *Refused) NoCoordinator() bool { return e.Status == http.StatusConflict }

const timeout = 10 * time.Second

func (c Client) call(ctx context.Context, method, path string, in, out any) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	name := method + " " + path
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return 0, err
		}
		body = bytes.NewReader(b)
	}
	if !Local(c.Base) {
		return 0, &Unreachable{name, "the hub is reached on this machine only (http://127.0.0.1:<port>), not at " + c.Base}
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.Base, "/")+path, body)
	if err != nil {
		return 0, &Unreachable{name, "invalid address"}
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := c.HTTP
	if client == nil {
		client = direct
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, &Unreachable{name, "the hub at " + c.Base + " did not answer"}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return 0, &Unreachable{name, "the answer broke off"}
	}
	if resp.StatusCode >= 300 {
		var e struct {
			Error *struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &e) != nil || e.Error == nil {
			if resp.StatusCode >= 500 || resp.StatusCode < 400 {
				return resp.StatusCode, &Unreachable{name, fmt.Sprintf("HTTP %d with no answer of the hub's", resp.StatusCode)}
			}
			return resp.StatusCode, &Refused{name, resp.StatusCode, "", http.StatusText(resp.StatusCode)}
		}
		return resp.StatusCode, &Refused{name, resp.StatusCode, e.Error.Code, e.Error.Message}
	}
	if out != nil && json.Unmarshal(data, out) != nil {
		return resp.StatusCode, &Unreachable{name, "an answer that is not the hub's"}
	}
	return resp.StatusCode, nil
}

// Projects lists the hub's projects.
func (c Client) Projects(ctx context.Context) ([]Project, error) {
	var out []Project
	_, err := c.call(ctx, http.MethodGet, "/v1/projects", nil, &out)
	if out == nil && err == nil {
		out = []Project{}
	}
	return out, err
}

// Project answers one project whose folder is there; a project the hub does not know, or one
// that is gone, is a lasting refusal (404).
func (c Client) Project(ctx context.Context, id string) (Project, error) {
	all, err := c.Projects(ctx)
	if err != nil {
		return Project{}, err
	}
	for _, p := range all {
		if p.ID == id && p.There {
			return p, nil
		}
	}
	return Project{}, &Refused{"GET /v1/projects", http.StatusNotFound, "not_found", "no project " + id}
}

// Tell sends one line to the project's coordinator through the hub. The hub answers 200 once the
// line reached the coordinator's terminal; it refuses with 409 while no coordinator is named.
func (c Client) Tell(ctx context.Context, project, line string) error {
	_, err := c.call(ctx, http.MethodPost, "/v1/projects/"+url.PathEscape(project)+"/coordinator/line", map[string]string{"line": line}, nil)
	return err
}
