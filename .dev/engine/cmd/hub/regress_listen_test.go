package main

// Regression tests of the findings on a call the client gave up. The tools no longer wait (listen
// is gone), but the rule of the hub's MCP server stands for every call it relays: a call that is
// cancelled (notifications/cancelled, by a numeric or a string id) or whose client went away (the
// server's stdin closed) is ended at the hub and gets no answer; any other call is answered. The
// real command runs here against a stand-in hub that holds a read until its caller gives it up.
// Every top-level name starts with RgListen (or TestRgListen).

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"sync"
	"testing"
	"time"
)

// RgListenHub is a stand-in hub: it holds every read until the caller gives the call up (or the
// test lets it go), and answers every other tool at once.
type RgListenHub struct {
	*httptest.Server
	arrived  chan string   // the agent of each read that reached the hub
	given    chan string   // the agent of each read whose caller gave it up
	release  chan struct{} // lets one held read be answered
	mu       sync.Mutex
	answered []string // the tools the hub answered
}

func RgListenStandIn(t *testing.T) *RgListenHub {
	t.Helper()
	h := &RgListenHub{arrived: make(chan string, 16), given: make(chan string, 16), release: make(chan struct{})}
	h.Server = flowStandIn(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			Args struct {
				Agent string `json:"agent"`
			} `json:"args"`
		}
		json.Unmarshal(raw, &body)
		tool := r.URL.Path[len("/v1/mcp/"):]
		if tool == "read" {
			h.arrived <- body.Args.Agent
			select {
			case <-r.Context().Done():
				h.given <- body.Args.Agent
				return
			case <-h.release:
			}
		}
		h.mu.Lock()
		h.answered = append(h.answered, tool)
		h.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"agent":"`+body.Args.Agent+`","comments":[],"approved":[],"answers":[]}`)
	}))
	return h
}

// RgListenServer is the real MCP server command with every line it writes kept, whatever id it
// answers.
type RgListenServer struct {
	t      *testing.T
	stdin  io.WriteCloser
	lines  chan rpcMsg
	exited chan error
}

func RgListenStart(t *testing.T, url string) *RgListenServer {
	t.Helper()
	s := &RgListenServer{t: t, lines: make(chan rpcMsg, 64), exited: make(chan error, 1)}
	cmd := exec.Command(os.Args[0], "mcp", "--client", "cc", "--url", url, "--var", t.TempDir())
	cmd.Env = childEnv()
	stderr := &lockedBuffer{}
	cmd.Stderr = stderr
	var err error
	if s.stdin, err = cmd.StdinPipe(); err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatalf("start mcp: %v", err)
	}
	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 1<<20), 16<<20)
		for sc.Scan() {
			var m rpcMsg
			if json.Unmarshal(sc.Bytes(), &m) == nil {
				s.lines <- m
			}
		}
		s.exited <- cmd.Wait()
	}()
	t.Cleanup(func() {
		s.stdin.Close()
		select {
		case <-s.exited:
		case <-time.After(5 * time.Second):
			cmd.Process.Kill()
		}
		if t.Failed() {
			t.Logf("mcp stderr:\n%s", stderr)
		}
	})
	return s
}

// send writes one JSON-RPC message.
func (s *RgListenServer) send(msg map[string]any) {
	s.t.Helper()
	msg["jsonrpc"] = "2.0"
	b, _ := json.Marshal(msg)
	if _, err := s.stdin.Write(append(b, '\n')); err != nil {
		s.t.Fatal(err)
	}
}

// call sends a tools/call with the id given and does not wait for its answer.
func (s *RgListenServer) call(id any, tool string, args map[string]any) {
	s.t.Helper()
	s.send(map[string]any{"id": id, "method": "tools/call", "params": map[string]any{"name": tool, "arguments": args}})
}

// answer waits for the next line the server writes; ok is false when none comes within the time.
func (s *RgListenServer) answer(within time.Duration) (rpcMsg, bool) {
	select {
	case m := <-s.lines:
		return m, true
	case <-time.After(within):
		return rpcMsg{}, false
	}
}

// RgListenCancelled drives one cancellation: a read under way at the hub, cancelled by the id as
// the client wrote it, is given up at the hub and never answered; the server goes on serving.
func RgListenCancelled(t *testing.T, id any, wantNext string) {
	t.Helper()
	hub := RgListenStandIn(t)
	s := RgListenStart(t, hub.URL)
	s.call(id, "read", map[string]any{"agent": "p/w~1"})
	select {
	case agent := <-hub.arrived:
		if agent != "p/w~1" {
			t.Fatalf("the read reached the hub for %q", agent)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("the read did not reach the hub within 5s")
	}
	// A cancellation that names another call ends nothing.
	s.send(map[string]any{"method": "notifications/cancelled", "params": map[string]any{"requestId": "some-other-call"}})
	select {
	case <-hub.given:
		t.Fatalf("a cancellation of another call ended the read")
	case <-time.After(300 * time.Millisecond):
	}
	s.send(map[string]any{"method": "notifications/cancelled", "params": map[string]any{"requestId": id, "reason": "user pressed Esc"}})
	select {
	case <-hub.given:
	case <-time.After(5 * time.Second):
		t.Fatalf("the hub's call was not given up within 5s of notifications/cancelled: the relayed call was not cancelled")
	}
	if m, ok := s.answer(400 * time.Millisecond); ok {
		t.Errorf("the cancelled read was answered (it must not be): id %s result %s error %+v", m.ID, m.Result, m.Error)
	}
	// The same server goes on serving: the next call is answered, under its own id.
	s.call(wantNext, "items", map[string]any{"agent": "p/w~1"})
	m, ok := s.answer(5 * time.Second)
	if want, _ := json.Marshal(wantNext); !ok || string(m.ID) != string(want) || m.Error != nil {
		t.Fatalf("the call after the cancelled one was answered as %+v (answered: %v), want id %s", m, ok, want)
	}
	hub.mu.Lock()
	defer hub.mu.Unlock()
	if len(hub.answered) != 1 || hub.answered[0] != "items" {
		t.Errorf("the hub answered %v, want the items call alone: the read was given up", hub.answered)
	}
}

// Finding 2: master presses Esc while a call waits, so the client sends notifications/cancelled.
// The MCP server must cancel the relayed call: the hub sees its caller go, and no answer goes out.
func TestRgListenCancelledNotificationTakesNothing(t *testing.T) {
	t.Parallel()
	RgListenCancelled(t, 7, "after-7")
}

// Finding 2, a cancellation that names a string id: the id is matched as the client sent it.
func TestRgListenCancelledStringIDTakesNothing(t *testing.T) {
	t.Parallel()
	RgListenCancelled(t, "rg-read-1", "rg-items-2")
}

// Findings 1 and 2, the third cause: the MCP server's stdin closes while a call of it waits (the
// client went away). The server must cancel its relayed call and exit cleanly.
func TestRgListenStdinClosedTakesNothing(t *testing.T) {
	t.Parallel()
	hub := RgListenStandIn(t)
	s := RgListenStart(t, hub.URL)
	s.call(1, "read", map[string]any{"agent": "p/w~1"})
	select {
	case <-hub.arrived:
	case <-time.After(5 * time.Second):
		t.Fatalf("the read did not reach the hub within 5s")
	}
	if err := s.stdin.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-hub.given:
	case <-time.After(5 * time.Second):
		t.Fatalf("the hub's call was not given up within 5s of the MCP server's stdin closing")
	}
	select {
	case err := <-s.exited:
		if err != nil {
			t.Errorf("the MCP server with a call under way did not exit cleanly after its stdin closed: %v", err)
		}
		s.exited <- err // for the cleanup
	case <-time.After(5 * time.Second):
		t.Fatalf("the MCP server did not exit within 5s of its stdin closing")
	}
	if m, ok := s.answer(100 * time.Millisecond); ok {
		t.Errorf("the read of a client that went away was answered: %+v", m)
	}
	hub.mu.Lock()
	defer hub.mu.Unlock()
	if len(hub.answered) != 0 {
		t.Errorf("the hub answered %v, want nothing", hub.answered)
	}
}

// Finding 2, the control: a call nobody gave up is answered once the hub answers it, with what
// the hub said, and calls run side by side: one that waits holds back no other.
func TestRgListenAnsweredCallIsAnswered(t *testing.T) {
	t.Parallel()
	hub := RgListenStandIn(t)
	s := RgListenStart(t, hub.URL)
	s.call(1, "read", map[string]any{"agent": "p/w~1"})
	select {
	case <-hub.arrived:
	case <-time.After(5 * time.Second):
		t.Fatalf("the read did not reach the hub within 5s")
	}
	// While the read waits, another call of the same server is answered.
	s.call(2, "items", map[string]any{"agent": "p/w~2"})
	m, ok := s.answer(5 * time.Second)
	if !ok || string(m.ID) != "2" {
		t.Fatalf("a call beside the waiting read was answered as %+v (answered: %v), want id 2", m, ok)
	}
	if m, ok := s.answer(300 * time.Millisecond); ok {
		t.Fatalf("the read was answered before the hub answered it: %+v", m)
	}
	hub.release <- struct{}{}
	m, ok = s.answer(5 * time.Second)
	var res struct {
		Structured struct {
			Agent string `json:"agent"`
		} `json:"structuredContent"`
		IsError bool `json:"isError"`
	}
	if !ok || string(m.ID) != "1" || json.Unmarshal(m.Result, &res) != nil || res.IsError || res.Structured.Agent != "p/w~1" {
		t.Fatalf("the read the hub answered reached the client as %+v (answered: %v)", m, ok)
	}
	select {
	case <-hub.given:
		t.Errorf("an answered read was given up at the hub")
	default:
	}
}
