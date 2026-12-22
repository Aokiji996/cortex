package api

// Tests of the forward of /v1/papers… to the papers service: what is passed each way, the event
// stream unbuffered, the hub's guards before the service, the body's bound, a service that does
// not answer, and the forward turned off. The papers service is a stand-in on a free port.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"hub/internal/core"
)

// ppEngine serves the hub's HTTP with the papers service at papers.
func ppEngine(t *testing.T, papers string) *httptest.Server {
	t.Helper()
	e, err := core.Open(core.Config{Var: t.TempDir(), Workspace: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { e.Close() })
	srv := httptest.NewServer((&Server{E: e, Version: "test", Papers: papers}).Handler())
	t.Cleanup(srv.Close)
	return srv
}

// ppService is a stand-in papers service: it answers what it was sent, and a stream on
// /v1/papers/stream that sends one event, then waits for release before the second.
type ppService struct {
	*httptest.Server
	hits    atomic.Int32
	release chan struct{}
}

func ppStart(t *testing.T) *ppService {
	t.Helper()
	s := &ppService{release: make(chan struct{})}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.hits.Add(1)
		if r.URL.Path == "/v1/papers/stream" {
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "event: papers.changed\ndata: {\"n\":1}\n\n")
			w.(http.Flusher).Flush()
			select {
			case <-s.release:
			case <-r.Context().Done():
				return
			}
			fmt.Fprint(w, "event: papers.changed\ndata: {\"n\":2}\n\n")
			return
		}
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Papers-Count", "3")
		w.Header().Set("Set-Cookie", "a=b")
		w.Header().Set("X-Other", "kept back")
		w.WriteHeader(http.StatusAccepted)
		headers := map[string]string{}
		for k := range r.Header {
			headers[k] = r.Header.Get(k)
		}
		json.NewEncoder(w).Encode(map[string]any{"method": r.Method, "path": r.URL.Path, "query": r.URL.RawQuery,
			"body": string(body), "headers": headers, "host": r.Host})
	}))
	t.Cleanup(func() {
		select {
		case <-s.release:
		default:
			close(s.release)
		}
		s.Server.Close()
	})
	return s
}

type ppEcho struct {
	Method  string            `json:"method"`
	Path    string            `json:"path"`
	Query   string            `json:"query"`
	Body    string            `json:"body"`
	Headers map[string]string `json:"headers"`
	Host    string            `json:"host"`
}

func ppDo(t *testing.T, method, url, body string, header map[string]string) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range header {
		if k == "Host" {
			req.Host = v
			continue
		}
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func ppError(t *testing.T, resp *http.Response) string {
	t.Helper()
	var e struct {
		Error struct{ Code, Message string } `json:"error"`
	}
	json.NewDecoder(resp.Body).Decode(&e)
	return e.Error.Message
}

func TestPapersPassedEachWay(t *testing.T) {
	svc := ppStart(t)
	eng := ppEngine(t, svc.URL)
	resp := ppDo(t, "POST", eng.URL+"/v1/papers/items?q=gaussian&n=2", `{"key":"ABCD"}`,
		map[string]string{"Content-Type": "application/json", "Origin": eng.URL, "Cookie": "s=1", "Authorization": "Bearer x", "X-Other": "y"})
	if resp.StatusCode != http.StatusAccepted {
		t.Fatalf("status %d, want the service's 202", resp.StatusCode)
	}
	if resp.Header.Get("X-Papers-Count") != "3" || resp.Header.Get("Content-Type") != "application/json" {
		t.Errorf("the service's own headers did not come back: %v", resp.Header)
	}
	if resp.Header.Get("Set-Cookie") != "" || resp.Header.Get("X-Other") != "" {
		t.Errorf("headers other than Content-Type and X-Papers-* came back: %v", resp.Header)
	}
	var got ppEcho
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	if got.Method != "POST" || got.Path != "/v1/papers/items" || got.Query != "q=gaussian&n=2" || got.Body != `{"key":"ABCD"}` {
		t.Errorf("the service was sent %+v", got)
	}
	if got.Headers["Content-Type"] != "application/json" || got.Headers["Origin"] != eng.URL {
		t.Errorf("Content-Type and Origin did not reach the service: %v", got.Headers)
	}
	for _, k := range []string{"Cookie", "Authorization", "X-Other", "X-Forwarded-For", "Forwarded"} {
		if _, ok := got.Headers[k]; ok {
			t.Errorf("%s reached the service: %v", k, got.Headers)
		}
	}
	// /v1/papers itself and every method pass; a path that only starts alike does not.
	for _, m := range []string{"GET", "PUT", "PATCH", "DELETE"} {
		resp := ppDo(t, m, eng.URL+"/v1/papers", "", nil)
		var e ppEcho
		json.NewDecoder(resp.Body).Decode(&e)
		if resp.StatusCode != http.StatusAccepted || e.Method != m || e.Path != "/v1/papers" {
			t.Errorf("%s /v1/papers: %d %+v", m, resp.StatusCode, e)
		}
	}
	before := svc.hits.Load()
	if resp := ppDo(t, "GET", eng.URL+"/v1/papersx", "", nil); resp.StatusCode != http.StatusNotFound || svc.hits.Load() != before {
		t.Errorf("/v1/papersx reached the service or answered %d", resp.StatusCode)
	}
}

func TestPapersStreamPassesUnbuffered(t *testing.T) {
	svc := ppStart(t)
	eng := ppEngine(t, svc.URL)
	resp := ppDo(t, "GET", eng.URL+"/v1/papers/stream", "", nil)
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("the stream answered %d %v", resp.StatusCode, resp.Header)
	}
	lines := make(chan string, 16)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	next := func() string {
		select {
		case l := <-lines:
			return l
		case <-time.After(3 * time.Second):
			return "(nothing within 3 s)"
		}
	}
	if l := next(); l != "event: papers.changed" {
		t.Fatalf("the first event did not pass before the service's answer ended: %q", l)
	}
	if l := next(); l != `data: {"n":1}` {
		t.Fatalf("the first event's data: %q", l)
	}
	close(svc.release)
	next()
	if l := next(); l != "event: papers.changed" {
		t.Fatalf("the second event: %q", l)
	}
}

func TestPapersGuardedFirst(t *testing.T) {
	svc := ppStart(t)
	eng := ppEngine(t, svc.URL)
	for name, c := range map[string]struct {
		header map[string]string
		status int
	}{
		"a foreign Host":   {map[string]string{"Host": "papers.example"}, http.StatusMisdirectedRequest},
		"a foreign Origin": {map[string]string{"Origin": "http://evil.example"}, http.StatusForbidden},
		"an https Origin":  {map[string]string{"Origin": "https://127.0.0.1"}, http.StatusForbidden},
	} {
		resp := ppDo(t, "GET", eng.URL+"/v1/papers/items", "", c.header)
		if resp.StatusCode != c.status {
			t.Errorf("%s: %d, want %d", name, resp.StatusCode, c.status)
		}
	}
	// A body over 8 MB, with its length said or not.
	big := strings.Repeat("x", maxPapersBody+1)
	resp := ppDo(t, "POST", eng.URL+"/v1/papers/import", big, map[string]string{"Content-Type": "application/json"})
	if resp.StatusCode != http.StatusRequestEntityTooLarge || !strings.Contains(ppError(t, resp), "at most 8 MB") {
		t.Errorf("a body over 8 MB: %d", resp.StatusCode)
	}
	req, _ := http.NewRequest("POST", eng.URL+"/v1/papers/import", io.MultiReader(strings.NewReader(big)))
	req.ContentLength = -1
	resp2, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusRequestEntityTooLarge {
		t.Errorf("a body over 8 MB of no said length: %d", resp2.StatusCode)
	}
	if n := svc.hits.Load(); n > 1 {
		t.Errorf("the service was reached %d times by refused requests", n)
	}
	// A body of 8 MB exactly passes.
	ok := ppDo(t, "POST", eng.URL+"/v1/papers/import", big[:maxPapersBody], map[string]string{"Content-Type": "application/json"})
	if ok.StatusCode != http.StatusAccepted {
		t.Errorf("a body of 8 MB: %d", ok.StatusCode)
	}
}

func TestPapersServiceDown(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := "http://" + ln.Addr().String()
	ln.Close()
	eng := ppEngine(t, addr)
	resp := ppDo(t, "GET", eng.URL+"/v1/papers/items", "", nil)
	if resp.StatusCode != http.StatusBadGateway {
		t.Fatalf("a service that does not answer: %d", resp.StatusCode)
	}
	if msg := ppError(t, resp); msg != "the papers service at "+addr+" does not answer: cortex service start" {
		t.Errorf("its words: %q", msg)
	}
}

func TestPapersOff(t *testing.T) {
	eng := ppEngine(t, "")
	resp := ppDo(t, "GET", eng.URL+"/v1/papers/items", "", nil)
	if resp.StatusCode != http.StatusNotFound || ppError(t, resp) != "the papers service is off" {
		t.Errorf("the forward turned off: %d", resp.StatusCode)
	}
}
