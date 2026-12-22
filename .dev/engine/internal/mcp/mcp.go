// Package mcp is the hub's MCP server over stdio: one per agent session, started by the agent's
// CLI from that CLI's own config, one JSON-RPC message per line. It relays every tool call to
// the hub and adds what the agent does not say itself: its type (the --client it was started
// with) to every call, and to take the Orca terminal it runs in and the id this session already
// holds for the worktree the folder it names lies in.
package mcp

import (
	"bufio"
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed tools.json
var toolsJSON []byte

// Tools is the tool list as tools/list answers it.
func Tools() []any {
	var t []any
	if err := json.Unmarshal(toolsJSON, &t); err != nil {
		panic(err)
	}
	return t
}

// ClientHeader is the header the hub takes a tool call by: only this command sends it.
const ClientHeader = "X-Hub-Client"

// Server is one MCP server.
type Server struct {
	URL     func() string // the hub's address now; "" while it is not running
	Version string
	// Client is the type of the agent this server serves: cc, cx or ag.
	Client string
	// Terminal is the Orca terminal the agent runs in, as the environment names it; "" for none.
	Terminal string

	out    *bufio.Writer
	outMu  sync.Mutex
	client *http.Client

	mu    sync.Mutex
	calls map[string]context.CancelFunc // a running call's cancel, by its JSON-RPC id
	taken map[string]string             // a worktree's folder, as take answered it -> the agent id this session holds for it
}

type request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

// Serve reads requests from in and answers on out until in ends.
func (s *Server) Serve(ctx context.Context, in io.Reader, out io.Writer) error {
	s.out = bufio.NewWriter(out)
	s.client = &http.Client{}
	s.calls = map[string]context.CancelFunc{}
	s.taken = map[string]string{}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 1<<20), 16<<20)
	var wg sync.WaitGroup
	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		var req request
		if err := json.Unmarshal(line, &req); err != nil {
			s.send(map[string]any{"jsonrpc": "2.0", "id": nil, "error": map[string]any{"code": -32700, "message": "parse error"}})
			continue
		}
		if len(req.ID) == 0 || string(req.ID) == "null" {
			// A notification is never answered. A cancellation ends the call it names.
			if req.Method == "notifications/cancelled" {
				var p struct {
					RequestID json.RawMessage `json:"requestId"`
				}
				json.Unmarshal(req.Params, &p)
				s.mu.Lock()
				if cancel, ok := s.calls[string(p.RequestID)]; ok {
					cancel()
				}
				s.mu.Unlock()
			}
			continue
		}
		callCtx, cancel := context.WithCancel(ctx)
		s.mu.Lock()
		s.calls[string(req.ID)] = cancel
		s.mu.Unlock()
		wg.Add(1)
		go func() { // calls run side by side
			defer wg.Done()
			defer func() {
				s.mu.Lock()
				delete(s.calls, string(req.ID))
				s.mu.Unlock()
				cancel()
			}()
			s.handle(callCtx, req)
		}()
	}
	cancel()
	wg.Wait()
	return sc.Err()
}

func (s *Server) send(msg any) {
	b, _ := json.Marshal(msg)
	s.outMu.Lock()
	defer s.outMu.Unlock()
	s.out.Write(b)
	s.out.WriteByte('\n')
	s.out.Flush()
}

func (s *Server) result(id json.RawMessage, v any) {
	s.send(map[string]any{"jsonrpc": "2.0", "id": id, "result": v})
}

func (s *Server) handle(ctx context.Context, req request) {
	switch req.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		json.Unmarshal(req.Params, &p)
		if p.ProtocolVersion == "" {
			p.ProtocolVersion = "2025-06-18"
		}
		s.result(req.ID, map[string]any{
			"protocolVersion": p.ProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "hub", "version": s.Version},
		})
	case "ping":
		s.result(req.ID, map[string]any{})
	case "tools/list":
		s.result(req.ID, map[string]any{"tools": Tools()})
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		json.Unmarshal(req.Params, &p)
		r := s.call(ctx, p.Name, p.Arguments)
		if ctx.Err() != nil {
			return // cancelled: the client expects no answer
		}
		s.result(req.ID, r)
	default:
		s.send(map[string]any{"jsonrpc": "2.0", "id": req.ID, "error": map[string]any{"code": -32601, "message": "method not found: " + req.Method}})
	}
}

func toolResult(text string, structured any, isErr bool) map[string]any {
	r := map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}}
	if structured != nil {
		r["structuredContent"] = structured
	}
	if isErr {
		r["isError"] = true
	}
	return r
}

// takeArgs adds to a take what the agent did not say itself: the Orca terminal it runs in, and the
// id this session already holds for the worktree the folder it names lies in, so that taking its
// own worktree again, from whatever folder of it, changes nothing.
func (s *Server) takeArgs(args json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if json.Unmarshal(args, &m) != nil || m == nil {
		return args
	}
	var dir string
	json.Unmarshal(m["dir"], &dir)
	said := func(name string) bool {
		var v string
		return json.Unmarshal(m[name], &v) == nil && v != ""
	}
	if !said("terminal") && s.Terminal != "" {
		m["terminal"], _ = json.Marshal(s.Terminal)
	}
	if held := s.heldFor(dir); !said("agent") && held != "" {
		m["agent"], _ = json.Marshal(held)
	}
	out, err := json.Marshal(m)
	if err != nil {
		return args
	}
	return out
}

// heldFor answers the id this session holds for the worktree a folder lies in, where links lead:
// of the worktrees it took, the innermost that holds the folder. "" for none.
func (s *Server) heldFor(dir string) string {
	if dir == "" {
		return ""
	}
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	dir = filepath.Clean(dir)
	s.mu.Lock()
	defer s.mu.Unlock()
	best, id := "", ""
	for path, agent := range s.taken {
		if (dir == path || strings.HasPrefix(dir, path+string(filepath.Separator))) && len(path) > len(best) {
			best, id = path, agent
		}
	}
	return id
}

// notRunning is what an agent reads where no hub answers.
const notRunning = "the hub is not running: cortex service start (or cortex run where no service is installed), then call again"

// listens says whether anything takes a connection at the hub's address.
func listens(address string) bool {
	u, err := url.Parse(address)
	if err != nil {
		return false
	}
	conn, err := net.DialTimeout("tcp", u.Host, 2*time.Second)
	if err != nil {
		return false
	}
	conn.Close()
	return true
}

// call relays one tool call to the hub. No tool waits: each is answered at once.
func (s *Server) call(ctx context.Context, name string, args json.RawMessage) map[string]any {
	known := false
	for _, t := range Tools() {
		if t.(map[string]any)["name"] == name {
			known = true
		}
	}
	if !known {
		return toolResult("no tool "+name+": the tools are take, read, items, review, check, ask and done", nil, true)
	}
	url := s.URL()
	if url == "" {
		return toolResult(notRunning, nil, true)
	}
	if len(bytes.TrimSpace(args)) == 0 || string(bytes.TrimSpace(args)) == "null" {
		args = json.RawMessage("{}")
	}
	if name == "take" {
		args = s.takeArgs(args)
	}
	body, _ := json.Marshal(map[string]any{"client": s.Client, "args": args})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, url+"/v1/mcp/"+name, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(ClientHeader, "mcp")
	resp, err := s.client.Do(req)
	if err != nil && ctx.Err() == nil && !listens(url) {
		// A hub that was killed leaves its address behind.
		return toolResult(notRunning, nil, true)
	}
	if err != nil {
		return toolResult("the hub could not be reached: "+err.Error(), nil, true)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		var e struct {
			Error struct{ Code, Message string } `json:"error"`
		}
		json.Unmarshal(b, &e)
		if e.Error.Message == "" {
			e.Error.Message = fmt.Sprintf("the hub answered HTTP %d", resp.StatusCode)
		}
		return toolResult(e.Error.Message, nil, true)
	}
	var v any
	json.Unmarshal(b, &v)
	if name == "take" {
		// The worktree's folder, as the hub answers it with links resolved, names what is held.
		if m, ok := v.(map[string]any); ok {
			id, _ := m["agent"].(string)
			path, _ := m["path"].(string)
			if id != "" && path != "" {
				s.mu.Lock()
				s.taken[filepath.Clean(path)] = id
				s.mu.Unlock()
			}
		}
	}
	return toolResult(string(bytes.TrimSpace(b)), v, false)
}
