// Package api is the papers service's HTTP face, under /v1/papers: the index's routes, the
// Console's jobs and the candidates, the event stream, and the guards every request passes first.
// The page reaches it through the hub, which passes /v1/papers on unread; scripts call it
// directly.
package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"cortexpapers/internal/events"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
	"cortexpapers/internal/jobs"
)

// MaxBody is the largest request body taken.
const MaxBody = 8 << 20

// VersionHeader names the service's version on every answer.
const VersionHeader = "X-Papers-Version"

type Server struct {
	Index   *index.Index
	Jobs    *jobs.Service // nil: no jobs' routes
	Events  *events.Hub
	Version string
	Ping    time.Duration // how often the stream says it is alive; 0: every 15 s
}

type handler func(*http.Request) (any, error)

// route answers one path with a handler per method; another method is 405, naming those taken.
type route map[string]http.HandlerFunc

func (rt route) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h, ok := rt[r.Method]
	if !ok && r.Method == http.MethodHead {
		h, ok = rt[http.MethodGet]
	}
	if !ok {
		methods := make([]string, 0, len(rt))
		for m := range rt {
			methods = append(methods, m)
		}
		slices.Sort(methods)
		w.Header().Set("Allow", strings.Join(methods, ", "))
		writeErr(w, &fail.Error{Status: http.StatusMethodNotAllowed, Code: "invalid", Message: r.Method + " is not taken here: " + strings.Join(methods, ", ")})
		return
	}
	h(w, r)
}

// Handler answers every route, behind the guards.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	routes := map[string]route{}
	on := func(method, path string, h http.HandlerFunc) {
		if routes[path] == nil {
			routes[path] = route{}
			mux.Handle(path, routes[path])
		}
		routes[path][method] = h
	}
	h := func(method, path string, fn handler) { on(method, path, wrap(fn)) }

	h("GET", "/v1/papers", func(r *http.Request) (any, error) { return s.Index.State(), nil })
	h("GET", "/v1/papers/collections", func(r *http.Request) (any, error) { return s.Index.Collections(), nil })
	h("GET", "/v1/papers/items", func(r *http.Request) (any, error) {
		q := r.URL.Query()
		return s.Index.Items(q.Get("collection"), q.Get("q"))
	})
	h("GET", "/v1/papers/items/{key}", func(r *http.Request) (any, error) { return s.Index.Paper(r.PathValue("key")) })
	h("POST", "/v1/papers/items/{key}/status", func(r *http.Request) (any, error) {
		var in struct {
			Status   *string `json:"status"`
			Rate     *int    `json:"rate"`
			Interest *int    `json:"interesting_rate"`
			Was      *string `json:"was"`
		}
		if err := StrictBody(r, &in); err != nil {
			return nil, err
		}
		var field, value string
		given := 0
		if in.Status != nil {
			field, value, given = index.FieldStatus, *in.Status, given+1
		}
		if in.Rate != nil {
			field, value, given = index.FieldRate, strconv.Itoa(*in.Rate), given+1
		}
		if in.Interest != nil {
			field, value, given = index.FieldInterest, strconv.Itoa(*in.Interest), given+1
		}
		if given != 1 {
			return nil, fail.Invalid("a press sets one of: %s", strings.Join(index.Fields, ", "))
		}
		return s.Index.Set(r.PathValue("key"), field, value, in.Was)
	})
	h("POST", "/v1/papers/refresh", func(r *http.Request) (any, error) {
		if err := emptyBody(r); err != nil {
			return nil, err
		}
		return s.Index.Refresh(r.Context()), nil
	})
	if s.Jobs != nil {
		s.jobRoutes(on)
	}
	on("GET", "/v1/papers/stream", s.stream)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeErr(w, fail.NotFound("no route %s %s", r.Method, r.URL.Path))
	})
	return s.guarded(mux)
}

// guarded refuses a request that does not come from this machine's own pages and tools: its
// Host must name a loopback address (421), and an Origin, when sent, an http page of one (403).
// So a web page that makes its name resolve to 127.0.0.1 (DNS rebinding) cannot reach the
// service. A body is read up to MaxBody.
func (s *Server) guarded(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set(VersionHeader, s.Version)
		if !loopbackHost(r.Host) {
			writeErr(w, &fail.Error{Status: http.StatusMisdirectedRequest, Code: "invalid", Message: "the papers service answers requests to its loopback address only"})
			return
		}
		if o := r.Header.Get("Origin"); o != "" {
			u, err := url.Parse(o)
			if err != nil || u.Scheme != "http" || !loopbackHost(u.Host) {
				writeErr(w, &fail.Error{Status: http.StatusForbidden, Code: "invalid", Message: "the papers service answers pages of this machine only"})
				return
			}
		}
		if r.ContentLength > MaxBody {
			if strings.HasSuffix(r.URL.Path, "/work") {
				writeErr(w, tooLargeWork)
			} else {
				writeErr(w, tooLarge())
			}
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, MaxBody)
		h.ServeHTTP(w, r)
	})
}

func tooLarge() *fail.Error {
	return &fail.Error{Status: http.StatusRequestEntityTooLarge, Code: "invalid", Message: fmt.Sprintf("a request body is at most %d MiB", MaxBody>>20)}
}

func loopbackHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func wrap(fn handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		v, err := fn(r)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, v)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	var fe *fail.Error
	if !errors.As(err, &fe) {
		fe = &fail.Error{Status: http.StatusInternalServerError, Code: "internal", Message: err.Error()}
	}
	writeJSON(w, fe.Status, map[string]any{"error": fe})
}

// StrictBody reads a request's one JSON object into v: application/json, at most MaxBody, and
// a field v does not have is refused by its name.
func StrictBody(r *http.Request, v any) error {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		return fail.Invalid("send application/json")
	}
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return tooLarge()
		}
		return fail.Invalid("the body could not be read")
	}
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' {
		return fail.Invalid("send exactly one JSON object")
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			return fail.Invalid("unknown field %s", field)
		}
		return fail.Invalid("bad JSON: %s", strings.TrimPrefix(err.Error(), "json: "))
	}
	if err := dec.Decode(new(json.RawMessage)); err != io.EOF {
		return fail.Invalid("send exactly one JSON object")
	}
	return nil
}

// emptyBody takes a request that carries nothing, or {}.
func emptyBody(r *http.Request) error {
	if r.ContentLength == 0 {
		return nil
	}
	return StrictBody(r, &struct{}{})
}

// stream sends server-sent events: hello first (the service's version), then every change.
func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, errors.New("streaming is not supported"))
		return
	}
	ch, leave := s.Events.Subscribe()
	defer leave()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	sendEvent(w, "hello", map[string]any{"version": s.Version})
	fl.Flush()
	every := s.Ping
	if every <= 0 {
		every = 15 * time.Second
	}
	ping := time.NewTicker(every)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return // fell behind: the reader connects again and reads the lists
			}
			sendEvent(w, ev.Name, ev.Data)
			fl.Flush()
		case <-ping.C:
			io.WriteString(w, ": ping\n\n")
			fl.Flush()
		}
	}
}

func sendEvent(w io.Writer, name string, data any) {
	b, _ := json.Marshal(data)
	fmt.Fprintf(w, "event: %s\ndata: %s\n\n", name, b)
}
