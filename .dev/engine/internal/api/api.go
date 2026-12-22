// Package api is the hub's HTTP face: the page and VS Code use it, and so does the hub's own MCP
// server, which relays agents' calls.
package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"hub/internal/core"
)

// Server serves the hub over HTTP.
type Server struct {
	E       *core.Engine
	Version string
	UI      string // a folder of the built page, served at /; "" for none
	// Papers is the papers service's address, to which /v1/papers… is passed; "" for none.
	Papers string
	Log    func(format string, a ...any)
}

// Handler answers every request of the hub.
func (s *Server) Handler() http.Handler {
	if s.Log == nil {
		s.Log = func(string, ...any) {}
	}
	m := http.NewServeMux()
	m.HandleFunc("GET /v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "version": s.Version, "workspace": s.E.Workspace(), "notify": s.E.NotifyState(), "vault": s.E.Vault(),
			"orca": s.E.WakeState(), "latexmk": s.E.BuildState(), "synctex": s.E.SynctexState()})
	})
	m.HandleFunc("GET /v1/projects", s.wrap(func(r *http.Request) (any, error) { return s.E.Projects() }))
	m.HandleFunc("DELETE /v1/projects/{id}", s.wrap(func(r *http.Request) (any, error) {
		return map[string]any{"deleted": r.PathValue("id")}, s.E.DeleteProject(r.PathValue("id"))
	}))
	m.HandleFunc("PATCH /v1/projects/{id}", s.wrap(func(r *http.Request) (any, error) {
		raw, err := readBody(r)
		if err != nil {
			return nil, err
		}
		priority, err := core.ReadPriority(raw)
		if err != nil {
			return nil, err
		}
		return s.E.SetProjectPriority(r.PathValue("id"), priority)
	}))
	m.HandleFunc("GET /v1/vault/tree", s.wrap(func(r *http.Request) (any, error) { return s.E.VaultTree(r.URL.Query().Get("root")) }))
	m.HandleFunc("GET /v1/vault/doc", s.vaultDoc)
	m.HandleFunc("POST /v1/vault/tick", s.wrap(func(r *http.Request) (any, error) {
		var in core.TickIn
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		return s.E.Tick(in)
	}))
	papers := s.papers()
	m.Handle("/v1/papers", papers)
	m.Handle("/v1/papers/", papers)
	s.coordinator(m)
	m.HandleFunc("GET /v1/inbox", s.wrap(func(r *http.Request) (any, error) { return s.E.Inbox() }))
	m.HandleFunc("GET /v1/projects/{id}/items", s.wrap(func(r *http.Request) (any, error) {
		return s.E.Items(r.PathValue("id"), r.URL.Query().Get("kind"), r.URL.Query().Get("worktree"))
	}))
	m.HandleFunc("GET /v1/projects/{id}/worktrees", s.wrap(func(r *http.Request) (any, error) { return s.E.Worktrees(r.PathValue("id")) }))
	m.HandleFunc("GET /v1/projects/{id}/worktrees/{name}", s.wrap(func(r *http.Request) (any, error) {
		return s.E.Worktree(r.PathValue("id"), r.PathValue("name"))
	}))
	m.HandleFunc("GET /v1/projects/{id}/builds", s.wrap(func(r *http.Request) (any, error) {
		return s.E.Builds(r.PathValue("id"), r.URL.Query().Get("worktree"), r.URL.Query().Get("item"))
	}))
	m.HandleFunc("GET /v1/projects/{id}/file", s.file)
	m.HandleFunc("GET /v1/projects/{id}/asset", s.asset)
	m.HandleFunc("GET /v1/projects/{id}/media/{path...}", s.media)
	m.HandleFunc("GET /v1/projects/{id}/tree", s.wrap(func(r *http.Request) (any, error) {
		return s.E.Tree(r.PathValue("id"), r.URL.Query().Get("worktree"))
	}))
	m.HandleFunc("GET /v1/projects/{id}/doc", s.doc)
	m.HandleFunc("GET /v1/projects/{id}/diff", func(w http.ResponseWriter, r *http.Request) {
		out, err := s.E.Diff(r.PathValue("id"), r.URL.Query().Get("item"))
		if err != nil {
			writeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, out)
	})
	m.HandleFunc("POST /v1/projects/{id}/comments", s.wrap(func(r *http.Request) (any, error) {
		var in struct {
			Item     string          `json:"item"`
			Kind     string          `json:"kind"`
			Anchor   json.RawMessage `json:"anchor"`
			Text     *string         `json:"text"`
			Hash     string          `json:"hash"`
			Comments json.RawMessage `json:"comments"`
			Rounds   json.RawMessage `json:"rounds"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		if given(in.Rounds) { // a round over several items: one transaction
			if in.Item != "" || in.Hash != "" || in.Text != nil || in.Kind != "" || given(in.Anchor) || given(in.Comments) {
				return nil, &core.Error{Status: 400, Code: "invalid", Message: "send rounds alone: {rounds: [{item, hash, comments}, …]}, without item, hash, kind, text, anchor or comments beside it"}
			}
			list, err := readRounds(in.Rounds)
			if err != nil {
				return nil, err
			}
			items, err := s.E.Rounds(r.PathValue("id"), list)
			if err != nil {
				return nil, err
			}
			return map[string]any{"items": items}, nil
		}
		if len(in.Comments) == 0 || string(in.Comments) == "null" { // one comment
			text := ""
			if in.Text != nil {
				text = *in.Text
			}
			return s.E.Comments(r.PathValue("id"), in.Item, in.Hash, []core.CommentIn{{Kind: in.Kind, Anchor: in.Anchor, Text: text}})
		}
		// A round of comments: written together.
		if in.Text != nil || in.Kind != "" || (len(in.Anchor) > 0 && string(in.Anchor) != "null") {
			return nil, &core.Error{Status: 400, Code: "invalid", Message: "send one comment (kind, text, anchor) or a round of them (comments), not both"}
		}
		var round []*core.CommentIn
		if err := json.Unmarshal(in.Comments, &round); err != nil || round == nil {
			return nil, &core.Error{Status: 400, Code: "invalid", Message: "comments is a list of comments, each {kind?, anchor?, text}"}
		}
		list := make([]core.CommentIn, len(round))
		for i, c := range round {
			if c == nil {
				return nil, &core.Error{Status: 400, Code: "invalid", Message: "comments is a list of comments, each {kind?, anchor?, text}"}
			}
			list[i] = *c
		}
		return s.E.Comments(r.PathValue("id"), in.Item, in.Hash, list)
	}))
	m.HandleFunc("POST /v1/projects/{id}/send", s.wrap(func(r *http.Request) (any, error) {
		var in struct {
			Rounds   json.RawMessage `json:"rounds"`
			Answers  json.RawMessage `json:"answers"`
			Worktree string          `json:"worktree"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		send := core.SendIn{Worktree: in.Worktree}
		if given(in.Rounds) {
			list, err := readRounds(in.Rounds)
			if err != nil {
				return nil, err
			}
			send.Rounds = list
		}
		if given(in.Answers) {
			var answers []*core.AnswerIn
			bad := &core.Error{Status: 400, Code: "invalid", Message: "answers is a list of answers, each {question, options?, text?}"}
			if err := json.Unmarshal(in.Answers, &answers); err != nil {
				return nil, bad
			}
			for _, a := range answers {
				if a == nil {
					return nil, bad
				}
				send.Answers = append(send.Answers, *a)
			}
		}
		return s.E.Send(r.PathValue("id"), send)
	}))
	m.HandleFunc("POST /v1/projects/{id}/approve", s.wrap(func(r *http.Request) (any, error) {
		var in struct {
			Item     string          `json:"item"`
			Hash     string          `json:"hash"`
			Compiled string          `json:"compiled"`
			Note     *string         `json:"note"`
			Items    json.RawMessage `json:"items"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		if given(in.Items) { // approvals of many items: one transaction, all or nothing
			if in.Item != "" || in.Hash != "" || in.Compiled != "" || in.Note != nil {
				return nil, &core.Error{Status: 400, Code: "invalid", Message: "send items alone: {items: [{item, hash, compiled?, note?}, …]}, without item, hash, compiled or note beside it"}
			}
			bad := &core.Error{Status: 400, Code: "invalid", Message: "items is a list of approvals, each {item, hash, compiled?, note?}"}
			var list []*core.ApproveIn
			if err := json.Unmarshal(in.Items, &list); err != nil || list == nil {
				return nil, bad
			}
			approvals := make([]core.ApproveIn, len(list))
			for i, a := range list {
				if a == nil {
					return nil, bad
				}
				approvals[i] = *a
			}
			items, err := s.E.ApproveMany(r.PathValue("id"), approvals)
			if err != nil {
				return nil, err
			}
			return map[string]any{"items": items}, nil
		}
		return s.E.ApproveOne(r.PathValue("id"), core.ApproveIn{Item: in.Item, Hash: in.Hash, Compiled: in.Compiled, Note: in.Note})
	}))
	m.HandleFunc("POST /v1/questions/{id}/answer", s.wrap(func(r *http.Request) (any, error) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			return nil, &core.Error{Status: 404, Code: "not_found", Message: "no question " + r.PathValue("id")}
		}
		var in struct {
			Options []string `json:"options"`
			Text    string   `json:"text"`
		}
		if err := readJSON(r, &in); err != nil {
			return nil, err
		}
		return s.E.AnswerQuestion(id, in.Options, in.Text)
	}))
	m.HandleFunc("POST /v1/notices/{id}/known", s.wrap(func(r *http.Request) (any, error) {
		id, err := core.ParseNoticeID(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		return s.E.Known(id)
	}))
	m.HandleFunc("GET /v1/away", s.wrap(func(r *http.Request) (any, error) { return s.E.Away(), nil }))
	m.HandleFunc("PUT /v1/away", s.wrap(func(r *http.Request) (any, error) {
		raw, err := readBody(r)
		if err != nil {
			return nil, err
		}
		var in map[string]json.RawMessage
		var on bool
		if json.Unmarshal(raw, &in) != nil || (string(in["away"]) != "true" && string(in["away"]) != "false") || json.Unmarshal(in["away"], &on) != nil {
			return nil, &core.Error{Status: 400, Code: "invalid", Message: "send {away: true} or {away: false}"}
		}
		return s.E.SetAway(on)
	}))
	m.HandleFunc("GET /v1/notify", s.wrap(func(r *http.Request) (any, error) { return s.E.NotifyStatus(), nil }))
	m.HandleFunc("GET /v1/stream", s.stream)
	m.HandleFunc("POST /v1/mcp/{tool}", s.wrap(s.tool))
	m.HandleFunc("/v1/", func(w http.ResponseWriter, r *http.Request) {
		writeErr(w, &core.Error{Status: 404, Code: "not_found", Message: "no such request: " + r.Method + " " + r.URL.Path})
	})
	if s.UI != "" {
		m.Handle("/", page(http.FileServer(pageDir(s.UI))))
	}
	return s.guarded(s.logged(m))
}

// page serves the page's own files so that no other page can show them in a frame and no browser
// keeps an old page after a new build. A script of pdf.js, which also runs as a worker, loads and
// reaches nothing but the hub itself.
func page(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		policy := "frame-ancestors 'none'"
		if p := r.URL.Path; strings.HasPrefix(p, "/pdfjs/") && (strings.HasSuffix(p, ".js") || strings.HasSuffix(p, ".mjs")) {
			policy = "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"
		}
		h.ServeHTTP(&pageWriter{ResponseWriter: w, policy: policy}, r)
	})
}

// pageDir is the page's folder as the file handler reads it: a file is served only where it lies
// inside the folder once links are followed, and a folder only through its index.html, never as
// a list of what it holds.
type pageDir string

func (d pageDir) Open(name string) (http.File, error) {
	if strings.ContainsRune(name, 0) {
		return nil, fs.ErrNotExist
	}
	root, err := filepath.EvalSymlinks(string(d))
	if err != nil {
		return nil, fs.ErrNotExist
	}
	full, err := filepath.EvalSymlinks(filepath.Join(root, filepath.FromSlash(path.Clean("/"+name))))
	if err != nil {
		return nil, fs.ErrNotExist
	}
	if !inside(root, full) {
		return nil, fs.ErrNotExist
	}
	f, err := os.Open(full)
	if err != nil {
		return nil, fs.ErrNotExist
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, fs.ErrNotExist
	}
	if st.IsDir() {
		index, err := filepath.EvalSymlinks(filepath.Join(full, "index.html"))
		ist, serr := os.Stat(index)
		if err != nil || serr != nil || !ist.Mode().IsRegular() || !inside(root, index) {
			f.Close()
			return nil, fs.ErrNotExist
		}
	}
	return f, nil
}

// inside says whether p is dir or lies inside it.
func inside(dir, p string) bool {
	rel, err := filepath.Rel(dir, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// pageWriter writes the page's headers at the moment an answer leaves, so that every answer of
// the file handler carries them: also one for no such file, which drops what was set before.
type pageWriter struct {
	http.ResponseWriter
	policy string
}

func (p *pageWriter) stamp() {
	h := p.ResponseWriter.Header()
	h.Set("X-Frame-Options", "DENY")
	h.Set("Content-Security-Policy", p.policy)
	h.Set("Cache-Control", "no-cache")
}

func (p *pageWriter) WriteHeader(code int) { p.stamp(); p.ResponseWriter.WriteHeader(code) }

func (p *pageWriter) Write(b []byte) (int, error) { p.stamp(); return p.ResponseWriter.Write(b) }

func (p *pageWriter) Unwrap() http.ResponseWriter { return p.ResponseWriter }

// guarded refuses a request that does not come from this machine's own pages and tools: its
// Host must name a loopback address, and an Origin, when sent, too. So a web page that makes its
// name resolve to 127.0.0.1 (DNS rebinding) cannot reach the hub.
func (s *Server) guarded(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !loopbackHost(r.Host) {
			writeErr(w, &core.Error{Status: http.StatusMisdirectedRequest, Code: "invalid", Message: "the hub answers requests to its loopback address only"})
			return
		}
		if o := r.Header.Get("Origin"); o != "" {
			u, err := url.Parse(o)
			if err != nil || u.Scheme != "http" || !loopbackHost(u.Host) {
				writeErr(w, &core.Error{Status: http.StatusForbidden, Code: "invalid", Message: "the hub answers pages of its own address only"})
				return
			}
		}
		// An agent's tool call takes a header that only the hub's own command sends, and that a web
		// page cannot send without asking first (which the hub never allows).
		if strings.HasPrefix(r.URL.Path, "/v1/mcp/") && r.Header.Get(ClientHeader) == "" {
			writeErr(w, &core.Error{Status: http.StatusForbidden, Code: "invalid", Message: "this call is for the hub's own mcp command"})
			return
		}
		h.ServeHTTP(w, r)
	})
}

// ClientHeader is sent by the hub's own mcp command with every tool call.
const ClientHeader = "X-Hub-Client"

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

// logged writes one line for every call that changes something.
func (s *Server) logged(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			h.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		rec := &recorder{ResponseWriter: w, status: 200}
		h.ServeHTTP(rec, r)
		s.Log("http %s %s status=%d ms=%d", r.Method, r.URL.Path, rec.status, time.Since(start).Milliseconds())
	})
}

type recorder struct {
	http.ResponseWriter
	status int
}

func (r *recorder) WriteHeader(code int) { r.status = code; r.ResponseWriter.WriteHeader(code) }

func (r *recorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func (s *Server) wrap(f func(*http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		v, err := f(r)
		if err != nil {
			writeErr(w, err)
			return
		}
		status := 200
		if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/comments") {
			status = 201
		}
		writeJSON(w, status, v)
	}
}

// file serves the exact bytes the hub hashed, with that hash: what master is shown is what
// master's decision is bound to. A file goes out inert, never as a page of the hub's own.
func (s *Server) file(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	on := func(name string) bool { return q.Get(name) == "1" || q.Get(name) == "true" }
	f, err := s.E.Serve(r.PathValue("id"), q.Get("item"), on("compiled"), on("base"))
	if err != nil {
		// A deleted item has no file now: its hash is gone.
		var ce *core.Error
		if errors.As(err, &ce) && ce.Code == "gone" {
			w.Header().Set("X-Hub-Hash", "gone")
		}
		writeErr(w, err)
		return
	}
	ctype := "text/plain; charset=utf-8"
	switch {
	case f.Kind == "pdf":
		ctype = "application/pdf"
	case f.Type != "":
		// A picture is sent as its own type, as asset sends one, and never kept by the browser.
		ctype = f.Type
		w.Header().Set("Cache-Control", "no-store")
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("X-Hub-Hash", f.Hash)
	if f.Base != "" {
		w.Header().Set("X-Hub-Base", f.Base)
	}
	if f.Compiled != "" {
		// A path may hold any character: it is sent URL-escaped, slashes kept.
		w.Header().Set("X-Hub-Compiled", escapePath(f.Compiled))
	}
	if f.Stale {
		w.Header().Set("X-Hub-Compiled-Stale", "1")
	}
	w.Write(f.Content)
}

// escapePath writes a path for a header: each part URL-escaped, the slashes kept.
func escapePath(rel string) string {
	parts := strings.Split(rel, "/")
	for i, part := range parts {
		parts[i] = url.PathEscape(part)
	}
	return strings.Join(parts, "/")
}

// doc serves one file of an openspec folder (the main checkout's, or with worktree that
// worktree's), in review or not, as the file request serves an item's: the exact bytes hashed,
// with that hash, inert, and never kept by the browser. No decision binds to it.
func (s *Server) doc(w http.ResponseWriter, r *http.Request) {
	f, err := s.E.Doc(r.PathValue("id"), r.URL.Query().Get("worktree"), r.URL.Query().Get("path"))
	if err != nil {
		writeErr(w, err)
		return
	}
	ctype := "text/plain; charset=utf-8"
	if f.Kind == "pdf" {
		ctype = "application/pdf"
	}
	if f.Type != "" {
		ctype = f.Type
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Hub-Hash", f.Hash)
	w.Write(f.Content)
}

// vaultDoc serves one file of the vault as doc serves one of an openspec folder: the exact bytes
// hashed, with that hash, as its own type, inert, and never kept by the browser.
func (s *Server) vaultDoc(w http.ResponseWriter, r *http.Request) {
	f, err := s.E.VaultDoc(r.URL.Query().Get("path"))
	if err != nil {
		writeErr(w, err)
		return
	}
	w.Header().Set("Content-Type", f.Type)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Hub-Hash", f.Hash)
	w.Write(f.Content)
}

// asset serves a picture a markdown doc links to (an item in review, or a doc that tree lists):
// as its own type, never sniffed, sandboxed, and never kept by the browser. It is drawn in the
// doc and bound by no approval.
func (s *Server) asset(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	content, ctype, err := s.E.Asset(r.PathValue("id"), q.Get("worktree"), q.Get("item"), q.Get("path"))
	if err != nil {
		writeErr(w, err)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(content)
}

// media serves one file of a project's media folder, whole or the part a Range header asks for:
// a video is sought in, and a large scene is read, without the hub holding the file in memory.
// The file's name ends the address, since what draws it reads its kind from there. It is sent as
// its own type and never sniffed. A page among them (an HTML file a document shows in a frame)
// runs its scripts apart from the hub's own page, as a page of no origin, shown only in a frame of
// the hub's page, and loads nothing from outside the hub.
func (s *Server) media(w http.ResponseWriter, r *http.Request) {
	f, err := s.E.Media(r.PathValue("id"), r.URL.Query().Get("worktree"), r.PathValue("path"))
	if err != nil {
		writeErr(w, err)
		return
	}
	file, err := os.Open(f.Path)
	if err != nil {
		writeErr(w, &core.Error{Status: 404, Code: "not_found", Message: "no media file " + r.PathValue("path")})
		return
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil || !st.Mode().IsRegular() {
		writeErr(w, &core.Error{Status: 404, Code: "not_found", Message: "no media file " + r.PathValue("path")})
		return
	}
	policy := "sandbox"
	if strings.HasPrefix(f.Type, "text/html") {
		policy = "sandbox allow-scripts; default-src 'unsafe-inline' data: blob:; frame-ancestors 'none'"
		if own := ownAddress(r.Host); own != "" {
			policy = "sandbox allow-scripts; default-src 'unsafe-inline' data: blob: " + own + "; frame-ancestors " + own
		}
	}
	w.Header().Set("Content-Type", f.Type)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", policy)
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, "", st.ModTime(), file)
}

// ownAddress is the hub's own address as a request named it (guarded: a loopback host), for a
// policy that lets a framed page load from the hub alone; "" when the host holds anything but a
// host's and a port's characters.
func ownAddress(host string) string {
	if host == "" {
		return ""
	}
	for _, c := range host {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '-' || c == ':' || c == '[' || c == ']') {
			return ""
		}
	}
	return "http://" + host
}

// stream sends server-sent events: hello first, then every change.
func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, errors.New("streaming is not supported"))
		return
	}
	events, done := s.E.Subscribe()
	defer done()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	sendEvent(w, "hello", map[string]any{"version": s.Version})
	fl.Flush()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev, ok := <-events:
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

// tool answers an agent's tool call, relayed by the hub's MCP server, which adds the agent's type
// (client): no tool takes a type from the agent.
func (s *Server) tool(r *http.Request) (any, error) {
	var in struct {
		Client string          `json:"client"`
		Args   json.RawMessage `json:"args"`
	}
	if err := readJSON(r, &in); err != nil {
		return nil, err
	}
	if len(in.Args) == 0 || string(in.Args) == "null" {
		in.Args = json.RawMessage("{}")
	}
	var a struct {
		Agent    string          `json:"agent"`
		Project  string          `json:"project"`
		Worktree string          `json:"worktree"`
		Dir      string          `json:"dir"`
		Terminal string          `json:"terminal"`
		Item     string          `json:"item"`
		Kind     string          `json:"kind"`
		Need     *bool           `json:"need"`
		Open     string          `json:"open"`
		Settle   bool            `json:"settle"`
		State    string          `json:"state"`
		Items    json.RawMessage `json:"items"`
		Text     string          `json:"text"`
		core.AskInput
	}
	if err := json.Unmarshal(in.Args, &a); err != nil {
		return nil, &core.Error{Status: 400, Code: "invalid", Message: "the arguments do not read: " + err.Error()}
	}
	tool := r.PathValue("tool")
	switch tool {
	case "take", "items", "check":
		// Open to any agent.
		if err := core.CheckClient(in.Client); err != nil {
			return nil, err
		}
	case "read", "review", "ask", "done":
		// The holder's alone.
		if err := s.E.Holds(in.Client, a.Agent); err != nil {
			return nil, err
		}
	}
	switch tool {
	case "take":
		return s.E.Take(in.Client, core.TakeIn{Dir: a.Dir, Terminal: a.Terminal, Agent: a.Agent})
	case "read":
		return s.E.Read(r.Context(), a.Agent)
	case "items":
		return s.E.Stand(core.StandIn{Agent: a.Agent, Project: a.Project, Worktree: a.Worktree, Kind: a.Kind, State: a.State})
	case "review":
		return s.E.Mark(a.Agent, core.ReviewIn{Item: a.Item, Kind: a.Kind, Need: a.Need, Open: a.Open, Settle: a.Settle})
	case "check":
		bad := &core.Error{Status: 400, Code: "invalid", Message: "items is a list of the files you checked, each {item, hash, kind?}"}
		var list []*core.CheckIn
		if err := json.Unmarshal(a.Items, &list); err != nil || list == nil {
			return nil, bad
		}
		checks := make([]core.CheckIn, len(list))
		for i, c := range list {
			if c == nil {
				return nil, bad
			}
			checks[i] = *c
		}
		return s.E.Check(in.Client, a.Project, a.Worktree, checks)
	case "ask":
		return s.E.Ask(a.Agent, a.AskInput)
	case "done":
		return s.E.Done(a.Agent, a.Text)
	default:
		return nil, &core.Error{Status: 404, Code: "not_found", Message: "no tool " + tool + ": the tools are take, read, items, review, check, ask and done"}
	}
}

// readRounds reads master's rounds of comments, each {item, hash, comments: [{kind?, anchor?, text}, …]}.
func readRounds(raw json.RawMessage) ([]core.RoundIn, error) {
	bad := &core.Error{Status: 400, Code: "invalid", Message: "rounds is a list of rounds, each {item, hash, comments: [{kind?, anchor?, text}, …]}"}
	var rounds []*struct {
		Item     string            `json:"item"`
		Hash     string            `json:"hash"`
		Comments []*core.CommentIn `json:"comments"`
	}
	if err := json.Unmarshal(raw, &rounds); err != nil || rounds == nil {
		return nil, bad
	}
	list := make([]core.RoundIn, len(rounds))
	for i, rd := range rounds {
		if rd == nil {
			return nil, bad
		}
		list[i] = core.RoundIn{Item: rd.Item, Hash: rd.Hash, Comments: make([]core.CommentIn, len(rd.Comments))}
		for j, c := range rd.Comments {
			if c == nil {
				return nil, bad
			}
			list[i].Comments[j] = *c
		}
	}
	return list, nil
}

// given tells whether a JSON field was sent with a value other than null.
func given(raw json.RawMessage) bool { return len(raw) > 0 && string(raw) != "null" }

// readBody reads a JSON body whole, of at most 4 MB.
func readBody(r *http.Request) ([]byte, error) {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		return nil, &core.Error{Status: 400, Code: "invalid", Message: "send the body as application/json"}
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		return nil, &core.Error{Status: 400, Code: "invalid", Message: "the body does not read: " + err.Error()}
	}
	return b, nil
}

func readJSON(r *http.Request, v any) error {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		return &core.Error{Status: 400, Code: "invalid", Message: "send the body as application/json"}
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 4<<20))
	if err := dec.Decode(v); err != nil && !errors.Is(err, io.EOF) {
		return &core.Error{Status: 400, Code: "invalid", Message: "the body does not read: " + err.Error()}
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	var ce *core.Error
	if !errors.As(err, &ce) {
		ce = &core.Error{Status: 500, Code: "internal", Message: err.Error()}
	}
	writeJSON(w, ce.Status, map[string]any{"error": ce})
}
