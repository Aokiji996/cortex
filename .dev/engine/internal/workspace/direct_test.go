package workspace

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// aTailnet has this machine, two devices of master's, one that has to sign in again, and one of another user's.
// The addresses are this machine's loopback, so that a test connects as the device that has 127.0.0.1.
func aTailnet(phone, tablet string) tailnet {
	ip := func(s string) []netip.Addr { return []netip.Addr{netip.MustParseAddr(s)} }
	return tailnet{BackendState: "Running", Self: node{ID: "me", DNSName: "desk.x.ts.net.", UserID: 7, TailscaleIPs: ip("127.0.0.1")}, Peer: map[string]node{
		"a": {ID: "n1", DNSName: "phone.x.ts.net.", OS: "android", UserID: 7, Online: true, TailscaleIPs: ip(phone)},
		"b": {ID: "n2", DNSName: "tablet.x.ts.net.", OS: "android", UserID: 7, TailscaleIPs: ip(tablet)},
		"c": {ID: "n3", DNSName: "old.x.ts.net.", OS: "android", UserID: 7, Expired: true, TailscaleIPs: ip("100.64.0.9")},
		"d": {ID: "n4", DNSName: "theirs.x.ts.net.", OS: "android", UserID: 8, Online: true, TailscaleIPs: ip("100.64.0.8")},
	}}
}

// aHub answers what it was asked, and streams.
func aHub(t *testing.T) {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/stream" {
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, "event: hello\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		w.Header().Set("Content-Security-Policy", "frame-ancestors http://"+r.Host)
		body, _ := io.ReadAll(r.Body)
		json.NewEncoder(w).Encode(map[string]string{"host": r.Host, "origin": r.Header.Get("Origin"), "agent": r.Header.Get("X-Hub-Client"),
			"forwarded": r.Header.Get("X-Forwarded-For"), "asked": r.Method + " " + r.URL.RequestURI(), "body": string(body)})
	}))
	t.Cleanup(s.Close)
	u, _ := url.Parse(s.URL)
	t.Setenv("CORTEX_PORT", u.Port())
}

// said is what the command wrote, read while it runs.
type said struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *said) Write(b []byte) (int, error) { s.mu.Lock(); defer s.mu.Unlock(); return s.b.Write(b) }
func (s *said) String() string              { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

// freePort answers a port nothing listens at. It is taken from below the ports a system gives out by itself (from 32768
// on Linux, from 49152 on Windows and macOS): one of those may be given to another test, or to a connection, before the
// test that asked for it listens there.
func freePort(t *testing.T) int {
	t.Helper()
	var err error
	for range 100 {
		port := 20000 + rand.IntN(12000)
		var l net.Listener
		if l, err = net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port)); err == nil {
			must(t, l.Close())
			return port
		}
	}
	t.Fatal(err)
	return 0
}

// served runs the command until the test ends and answers its address, and how to end it before.
func served(t *testing.T, w *W, d Direct, ask func() (tailnet, error)) (string, *said, func()) {
	t.Helper()
	out := &said{}
	w.Out, w.Err = out, out
	ctx, stop := context.WithCancel(context.Background())
	ended := make(chan error, 1)
	go func() { ended <- w.direct(ctx, d, ask, 20*time.Millisecond) }()
	end := sync.OnceFunc(func() {
		stop()
		if err := <-ended; err != nil {
			t.Error(err)
		}
	})
	t.Cleanup(end)
	at := fmt.Sprintf("127.0.0.1:%d", d.Port)
	for i := 0; !strings.Contains(out.String(), "Open http://"+at); i++ {
		if i > 200 {
			t.Fatalf("not served: %s", out)
		}
		time.Sleep(10 * time.Millisecond)
	}
	return at, out, end
}

func do(t *testing.T, method, at, path string, head map[string]string) (int, map[string]string, http.Header, error) {
	t.Helper()
	r, err := http.NewRequest(method, "http://"+at+path, strings.NewReader("words"))
	must(t, err)
	for k, v := range head {
		if k == "Host" {
			r.Host = v
		} else {
			r.Header.Set(k, v)
		}
	}
	c := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	a, err := c.Do(r)
	if err != nil {
		return 0, nil, nil, err
	}
	defer a.Body.Close()
	var said map[string]string
	json.NewDecoder(a.Body).Decode(&said)
	return a.StatusCode, said, a.Header, nil
}

func TestDirectPassesADevicesRequests(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	at, _, end := served(t, w, Direct{Names: []string{"phone", "Tablet"}, Port: freePort(t)}, func() (tailnet, error) { return aTailnet("127.0.0.1", "100.64.0.2"), nil })
	hub := "127.0.0.1:" + strconv.Itoa(Port())

	code, got, head, err := do(t, "POST", at, "/v1/projects/p/send?x=1", map[string]string{"Origin": "http://" + at, "X-Hub-Client": "cc", "X-Forwarded-For": "1.2.3.4"})
	must(t, err)
	want := map[string]string{"host": hub, "origin": "http://" + hub, "agent": "", "forwarded": "", "asked": "POST /v1/projects/p/send?x=1", "body": "words"}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: the hub got %q, not %q", k, got[k], v)
		}
	}
	if code != 200 || head.Get("Content-Security-Policy") != "frame-ancestors http://"+at {
		t.Errorf("%d, %q", code, head.Get("Content-Security-Policy"))
	}
	for name, h := range map[string]map[string]string{"a name that points here": {"Host": "evil.example:46700"}, "the hub's own name": {"Host": hub},
		"another page": {"Origin": "https://evil.example"}, "no page": {"Origin": "null"}, "the hub's page": {"Origin": "http://" + hub}} {
		if code, got, _, err := do(t, "POST", at, "/v1/projects/p/send", h); err != nil || code < 400 || got != nil {
			t.Errorf("%s: %d %v %v", name, code, got, err)
		}
	}

	// the stream comes as it is written
	r, err := http.Get("http://" + at + "/v1/stream")
	must(t, err)
	line, err := bufio.NewReader(r.Body).ReadString('\n')
	if err != nil || line != "event: hello\n" {
		t.Fatal(line, err)
	}
	end() // also while a stream is open
	r.Body.Close()
	if c, err := net.Dial("tcp4", at); err == nil {
		c.Close()
		t.Fatal("it still listens after it ended")
	}
}

func TestDirectRefusesAnyoneElse(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	var mu sync.Mutex
	now := aTailnet("100.64.0.1", "100.64.0.2") // this machine is neither
	ask := func() (tailnet, error) { mu.Lock(); defer mu.Unlock(); return now, nil }
	at, out, _ := served(t, w, Direct{Names: []string{"phone"}, Port: freePort(t)}, ask)
	if _, got, _, err := do(t, "GET", at, "/", nil); err == nil {
		t.Fatalf("a stranger was answered: %v", got)
	}
	if !strings.Contains(out.String(), "refused  this computer") {
		t.Fatal(out)
	}
	wait := func(want bool, why string) {
		t.Helper()
		for i := 0; i < 100; i++ {
			if _, _, _, err := do(t, "GET", at, "/", nil); (err == nil) == want {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal(why)
	}
	set := func(n tailnet) { mu.Lock(); now = n; mu.Unlock() }
	set(aTailnet("127.0.0.1", "100.64.0.2"))
	wait(true, "the phone came with a new address and is not let in")
	set(aTailnet("100.64.0.1", "127.0.0.1"))
	wait(false, "a device not named has the address now and is let in")
	set(aTailnet("127.0.0.1", "100.64.0.2"))
	wait(true, "let in again")
	r, err := http.Get("http://" + at + "/v1/stream") // open while the device is let in, and never ended by the hub
	must(t, err)
	defer r.Body.Close()
	set(tailnet{BackendState: "Stopped"})
	wait(false, "Tailscale is off and the address is still let in")
	shut := make(chan struct{})
	go func() { io.Copy(io.Discard, r.Body); close(shut) }()
	select {
	case <-shut:
	case <-time.After(5 * time.Second):
		t.Fatal("a connection opened before is still served")
	}
}

func TestDirectKeepsTheDevices(t *testing.T) {
	w, _ := open(t)
	n := aTailnet("100.64.0.1", "100.64.0.2")
	c, err := w.namedDirect(Direct{Names: []string{"phone", "Tablet", "phone"}}, n)
	must(t, err)
	if len(c.Devices) != 2 || c.Port != 46700 || len(c.addresses(n)) != 2 {
		t.Fatalf("%+v", c)
	}
	// kept by Tailscale's id: another device under the same name is not let in, and it is said why
	other := aTailnet("100.64.0.1", "100.64.0.2")
	x := other.Peer["a"]
	x.ID = "n9"
	other.Peer["a"] = x
	c, err = w.namedDirect(Direct{}, other)
	must(t, err)
	if got := c.addresses(other); len(got) != 1 || got[0].String() != "100.64.0.2" {
		t.Fatalf("%v", got)
	}
	if s := c.missing(other); !strings.Contains(s, "phone is another device now") || strings.Contains(s, "tablet") {
		t.Fatal(s)
	}
	for _, d := range []Direct{{Names: []string{"theirs"}}, {Names: []string{"nobody"}}, {Port: 80}, {Port: 70000}} {
		if _, err := w.namedDirect(d, n); err == nil {
			t.Errorf("%+v was taken", d)
		}
	}
	if c, err := w.namedDirect(Direct{Names: []string{"old"}}, n); err != nil || len(c.addresses(n)) != 0 || !strings.Contains(c.missing(n), "sign-in of old ran out") {
		t.Errorf("a device that has to sign in again is kept and not let in: %v %v", c, err)
	}
	must(t, os.Remove(w.path(localDirect)))
	if _, err := w.namedDirect(Direct{}, n); err == nil {
		t.Error("nobody named, and it would serve")
	}
}

func config(t *testing.T, w *W, says string) {
	t.Helper()
	must(t, os.WriteFile(w.path(localDirect), []byte(says), 0o644))
}

func TestDirectConfigByHand(t *testing.T) {
	w, _ := open(t)
	n := aTailnet("100.64.0.1", "100.64.0.2")
	config(t, w, `{"devices": ["phone", {"name": "tablet"}, "not-yet"]}`)
	c, err := w.keptDirect(n)
	must(t, err)
	if c.Port != 46700 || len(c.addresses(n)) != 2 || !strings.Contains(c.missing(n), `named "not-yet"`) {
		t.Fatalf("%+v %s", c, c.missing(n))
	}
	b, err := os.ReadFile(w.path(localDirect))
	must(t, err)
	if s := string(b); !strings.Contains(s, `"always": false`) || !strings.Contains(s, `"id": "n1"`) || !strings.Contains(s, `"id": "n2"`) || !strings.Contains(s, "not-yet") {
		t.Fatalf("the ids are not put beside the names: %s", s)
	}
	for _, bad := range []string{`{"devices": ["phone"`, `{"device": ["phone"]}`, `{"devices": [{"nam": "phone"}]}`, `{"devices": [""]}`, `{"port": 80, "devices": ["phone"]}`} {
		config(t, w, bad)
		if _, err := w.keptDirect(n); err == nil || !strings.Contains(err.Error(), localDirect) {
			t.Errorf("%s was taken: %v", bad, err)
		}
	}
	// the example that goes with the program reads
	b, err = os.ReadFile("../../../../direct.local.example.json")
	must(t, err)
	config(t, w, string(b))
	if c, err := w.keptDirect(n); err != nil || len(c.Devices) != 2 {
		t.Fatalf("%+v %v", c, err)
	}
}

func TestDirectFollowsTheConfig(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	n := aTailnet("127.0.0.1", "100.64.0.2")
	port := freePort(t)
	config(t, w, fmt.Sprintf(`{"port": %d, "devices": ["tablet"]}`, port))
	at, out, _ := served(t, w, Direct{Port: port}, func() (tailnet, error) { return n, nil })
	wait := func(want bool, says, why string) {
		t.Helper()
		for i := 0; i < 150; i++ {
			if _, _, _, err := do(t, "GET", at, "/", nil); (err == nil) == want && strings.Contains(out.String(), says) {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %s", why, out)
	}
	wait(false, "let in   tablet", "the phone is not in the config and is let in")
	config(t, w, fmt.Sprintf(`{"port": %d, "devices": ["tablet", "phone"]}`, port))
	wait(true, "let in   phone", "the phone was added to the config")
	config(t, w, fmt.Sprintf(`{"port": %d, "devices": ["tablet"]}`, port))
	wait(false, "shut out phone", "the phone was taken out of the config")
	config(t, w, `{"devices": ["phone"], "port": 46799}`)
	wait(true, "the port 46799 counts from the next start", "the phone alone, and another port")
	config(t, w, `{"devices": ["phone",`)
	wait(false, "nobody is let in until it is put right", "a config that does not read lets nobody in")
	config(t, w, `{"devices": ["old"]}`)
	wait(false, "sign-in of old ran out", "it is said why")
	if strings.Contains(out.String(), "let in   old") {
		t.Fatal("a device whose sign-in ran out is said to be let in")
	}
}

func TestTailscaleIsLookedForWhereEachSystemHasIt(t *testing.T) {
	env := func(string) string { return `C:\Program Files` }
	if at := tailscaleAt("windows", env); at[0] != `C:\Program Files\Tailscale\tailscale.exe` {
		t.Error(at)
	}
	if at := tailscaleAt("darwin", env); !strings.Contains(strings.Join(at, " "), "/Applications/Tailscale.app/") {
		t.Error(at)
	}
}

func TestDirectList(t *testing.T) {
	w, out := open(t)
	config(t, w, `{"devices": ["phone"]}`)
	must(t, w.direct(context.Background(), Direct{List: true}, func() (tailnet, error) { return aTailnet("100.64.0.1", "100.64.0.2"), nil }, time.Minute))
	if s := out.String(); strings.Count(s, "let in") != 1 || !strings.Contains(s, "tablet") || !strings.Contains(s, "sign in again") || strings.Contains(s, "theirs") {
		t.Fatal(s)
	}
	err := w.direct(context.Background(), Direct{Names: []string{"phone"}}, func() (tailnet, error) { return tailnet{BackendState: "NeedsLogin"}, nil }, time.Minute)
	if err == nil || !strings.Contains(err.Error(), "tailscale up") {
		t.Fatal(err)
	}
}

// kept runs the service until the test ends.
func kept(t *testing.T, w *W, ask func() (tailnet, error)) *said {
	t.Helper()
	out := &said{}
	w.Out, w.Err = out, out
	ctx, stop := context.WithCancel(context.Background())
	ended := make(chan struct{})
	go func() { w.keepOpen(ctx, ask, 20*time.Millisecond); close(ended) }()
	t.Cleanup(func() { stop(); <-ended })
	return out
}

func TestDirectKeptOpenFollowsTheConfig(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	var mu sync.Mutex
	now := aTailnet("127.0.0.1", "100.64.0.2")
	set := func(n tailnet) { mu.Lock(); now = n; mu.Unlock() }
	port, other := freePort(t), freePort(t)
	out := kept(t, w, func() (tailnet, error) { mu.Lock(); defer mu.Unlock(); return now, nil })
	says := func(port int, always, device string) {
		config(t, w, fmt.Sprintf(`{"port": %d%s, "devices": [%q]}`, port, always, device))
	}
	wait := func(port int, want bool, why string) {
		t.Helper()
		for i := 0; i < 150; i++ {
			if _, _, _, err := do(t, "GET", fmt.Sprintf("127.0.0.1:%d", port), "/", nil); (err == nil) == want {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %s", why, out)
	}
	shut := func(port int, why string) { // not only refused: nothing listens
		t.Helper()
		for i := 0; listens(fmt.Sprintf("127.0.0.1:%d", port)); i++ {
			if i > 150 {
				t.Fatalf("%s: %s", why, out)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	never := func(port int, why string) {
		t.Helper()
		for i := 0; i < 10; i++ {
			if listens(fmt.Sprintf("127.0.0.1:%d", port)) {
				t.Fatalf("%s: %s", why, out)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}

	never(port, "no config, and it listens")
	says(port, "", "phone")
	never(port, "the config does not say always, and it listens")
	says(port, `, "always": true`, "phone")
	wait(port, true, "always, and it is not open")
	says(port, `, "always": true`, "tablet")
	wait(port, false, "the phone was taken out and is let in")
	says(port, `, "always": true`, "phone")
	wait(port, true, "the phone was put back")
	says(other, `, "always": true`, "phone")
	wait(other, true, "another port, and it is not open there")
	shut(port, "it still listens at the port from before")
	set(tailnet{BackendState: "Stopped"})
	shut(other, "Tailscale is off, and it listens")
	set(aTailnet("127.0.0.1", "100.64.0.2"))
	wait(other, true, "Tailscale is on again, and it is not open")
	says(other, `, "always": false`, "phone")
	shut(other, "always is false, and it listens")
	never(other, "always is false, and it opened again")
	must(t, os.WriteFile(w.path(localDirect), []byte(`{"always": true, "devices": [`), 0o644))
	never(other, "a config that does not read opened it")
	says(other, `, "always": true`, "phone")
	wait(other, true, "the config was put right")
	removeRead(t, w.path(localDirect))
	shut(other, "the config is gone, and it listens")
}

// removeRead removes a file the running service reads every few milliseconds: Windows refuses to remove a file while
// anybody has it open, so it is asked again until the reader is done with it.
func removeRead(t *testing.T, path string) {
	t.Helper()
	var err error
	for i := 0; i < 150; i++ {
		if err = os.Remove(path); err == nil {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal(err)
}

func TestDirectKeptOpenWaitsForTailscaleAndTheHub(t *testing.T) {
	w, _ := open(t)
	hub, port := freePort(t), freePort(t)
	t.Setenv("CORTEX_PORT", strconv.Itoa(hub))
	config(t, w, fmt.Sprintf(`{"port": %d, "always": true, "devices": ["phone"]}`, port))
	var mu sync.Mutex
	var now tailnet
	why := fmt.Errorf("no answer yet")
	out := kept(t, w, func() (tailnet, error) { mu.Lock(); defer mu.Unlock(); return now, why })
	until := func(what string) {
		t.Helper()
		for i := 0; !strings.Contains(out.String(), what); i++ {
			if i > 200 {
				t.Fatalf("not said: %s: %s", what, out)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	until("no answer yet")
	mu.Lock()
	now, why = tailnet{BackendState: "Starting"}, nil
	mu.Unlock()
	until("Tailscale is not on (Starting)")
	mu.Lock()
	now = aTailnet("127.0.0.1", "100.64.0.2")
	mu.Unlock()
	until("the hub does not answer")
	l, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", hub))
	must(t, err)
	s := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "{}") })}
	go s.Serve(l)
	t.Cleanup(func() { s.Close() })
	until(fmt.Sprintf("Open http://127.0.0.1:%d", port))
	if n := strings.Count(out.String(), "the hub does not answer"); n != 1 {
		t.Errorf("said %d times: %s", n, out)
	}
	if code, _, _, err := do(t, "GET", fmt.Sprintf("127.0.0.1:%d", port), "/", nil); err != nil || code != 200 {
		t.Error(code, err)
	}
}

func TestDirectIsAServiceWhereTheConfigSaysAlways(t *testing.T) {
	w, _ := open(t)
	for says, want := range map[string]int{"": 0, `{"devices": ["phone"]}`: 0, `{"always": false, "devices": ["phone"]}`: 0, `{"always": tr`: 0, `{"always": true, "devices": ["phone"]}`: 1} {
		if says != "" {
			config(t, w, says)
		}
		if got := w.always(); len(got) != want {
			t.Errorf("%s: %v", says, got)
		}
		must(t, os.RemoveAll(w.path(localDirect)))
	}
	s := w.directService()
	if s.Name != "cortex-direct" || s.After != "cortex-hub" || strings.Join(s.Args, " ") != "direct --kept --root "+w.Root {
		t.Errorf("%+v", s)
	}
	// the names given to the command leave it as it is
	config(t, w, `{"always": true, "devices": ["phone"]}`)
	_, err := w.namedDirect(Direct{Names: []string{"tablet"}}, aTailnet("100.64.0.1", "100.64.0.2"))
	must(t, err)
	if c, err := w.readDirect(); err != nil || !c.Always || c.Devices[0].ID != "n2" {
		t.Errorf("%+v %v", c, err)
	}
}

func TestDirectSaysHowItStands(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	n := aTailnet("127.0.0.1", "100.64.0.2")
	ask := func() (tailnet, error) { return n, nil }
	port := freePort(t)
	check := func(ask func() (tailnet, error), want bool, words ...string) {
		t.Helper()
		out := &said{}
		c := *w
		c.Out, c.Err = out, out
		if got := c.openTo(ask, 0); got != want {
			t.Errorf("%v: %s", got, out)
		}
		for _, x := range words {
			if !strings.Contains(out.String(), x) {
				t.Errorf("%q is not said: %s", x, out)
			}
		}
		if len(words) == 0 && out.String() != "" {
			t.Errorf("said, and it is not used: %s", out)
		}
	}
	check(ask, true)
	config(t, w, fmt.Sprintf(`{"port": %d, "devices": ["phone", "tablet"]}`, port))
	check(ask, true, "closed ")
	config(t, w, fmt.Sprintf(`{"port": %d, "always": true, "devices": ["phone", "tablet"]}`, port))
	check(ask, false, "missing ", "cortex service install")
	check(func() (tailnet, error) { return tailnet{BackendState: "Stopped"}, nil }, false, "missing ", "Tailscale is not on (Stopped)")
	kept(t, w, ask)
	for i := 0; !listens(fmt.Sprintf("127.0.0.1:%d", port)) && i < 200; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	check(ask, true, fmt.Sprintf("the page is open at http://127.0.0.1:%d to phone, tablet", port))
	// started by hand beside the service: it says so and ends
	hand := &said{}
	c := *w
	c.Out, c.Err = hand, hand
	must(t, c.direct(context.Background(), Direct{}, ask, time.Minute))
	if !strings.Contains(hand.String(), "cortex-direct keeps it open") {
		t.Error(hand)
	}
	config(t, w, `{"port": 80}`)
	check(ask, false, "missing ", "the port is 1024 to 65535")
}

func TestDirectSaysWhenASignInEndsSoon(t *testing.T) {
	w, _ := open(t)
	aHub(t)
	n := aTailnet("127.0.0.1", "100.64.0.2")
	in := func(days int) *time.Time {
		at := time.Now().Add(time.Duration(days)*24*time.Hour + time.Minute).UTC().Truncate(time.Second)
		return &at
	}
	set := func(self, phone, tablet *time.Time) {
		n.Self.KeyExpiry = self
		for k, at := range map[string]*time.Time{"a": phone, "b": tablet} {
			x := n.Peer[k]
			x.KeyExpiry = at
			n.Peer[k] = x
		}
	}
	at := func(when *time.Time) string { return when.Format(time.RFC3339) }
	phone, far, near := netip.MustParseAddr("127.0.0.1"), in(15), in(13)
	for _, c := range []struct {
		self, phone, tablet *time.Time
		want                string
	}{{nil, nil, nil, ""}, {far, far, near, ""}, {near, far, far, "computer=" + at(near)}, {far, near, far, "device=" + at(near)}, {near, near, nil, "computer=" + at(near) + " device=" + at(near)}} {
		set(c.self, c.phone, c.tablet)
		if got := n.signIn(phone, time.Now()); got != c.want {
			t.Errorf("%q, not %q", got, c.want)
		}
	}
	where, out, _ := served(t, w, Direct{Names: []string{"phone"}, Port: freePort(t)}, func() (tailnet, error) { return n, nil })
	_, _, head, err := do(t, "GET", where, "/v1/health", nil)
	must(t, err)
	if got := head.Get("X-Cortex-Sign-In"); got != "computer="+at(near)+" device="+at(near) {
		t.Errorf("the page is told %q", got)
	}
	if _, _, head, _ := do(t, "GET", where, "/", nil); head.Get("X-Cortex-Sign-In") != "" {
		t.Error("said with every answer")
	}
	for _, x := range []string{"the sign-in of this computer to Tailscale ends on " + near.Local().Format("2 January 2006"), "the sign-in of phone to Tailscale ends on"} {
		if !strings.Contains(out.String(), x) {
			t.Errorf("%q is not said: %s", x, out)
		}
	}
}
