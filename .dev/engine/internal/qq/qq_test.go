package qq

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// standIn is a server that stands in for the platform: it gives tokens and takes
// messages, and keeps what it was sent.
type standIn struct {
	*httptest.Server
	mu       sync.Mutex
	tokens   int                 // how many tokens it gave
	asked    []map[string]string // the token calls' bodies
	sent     []sentMessage
	expires  any                           // what expires_in reads, a number or a string
	refuse   func(n int, auth string) bool // answer 401 to this message call
	answer   func() (int, string)          // the answer to a message call that is not refused
	tokenBad func() (int, string)          // the answer to a token call, when set
}

type sentMessage struct {
	path, auth, kind string
	body             map[string]any
}

func newStandIn(t *testing.T) *standIn {
	s := &standIn{expires: 7200}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		s.mu.Lock()
		defer s.mu.Unlock()
		if r.URL.Path == "/app/getAppAccessToken" {
			var in map[string]string
			_ = json.Unmarshal(raw, &in)
			s.asked = append(s.asked, in)
			if s.tokenBad != nil {
				status, body := s.tokenBad()
				w.WriteHeader(status)
				io.WriteString(w, body)
				return
			}
			s.tokens++
			json.NewEncoder(w).Encode(map[string]any{"access_token": "token-" + strings.Repeat("x", s.tokens), "expires_in": s.expires})
			return
		}
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		m := sentMessage{r.RequestURI, r.Header.Get("Authorization"), r.Header.Get("Content-Type"), body}
		if s.refuse != nil && s.refuse(len(s.sent), m.auth) {
			s.sent = append(s.sent, m)
			w.WriteHeader(401)
			io.WriteString(w, `{"code": 11244, "message": "token expired"}`)
			return
		}
		s.sent = append(s.sent, m)
		if s.answer != nil {
			status, text := s.answer()
			w.WriteHeader(status)
			io.WriteString(w, text)
			return
		}
		io.WriteString(w, `{"id": "m1"}`)
	}))
	t.Cleanup(s.Close)
	return s
}

func settings(t *testing.T, text string) string {
	dir := t.TempDir()
	if text != "-" {
		if err := os.WriteFile(filepath.Join(dir, SettingsFile), []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

const three = "QQBOT_APP_ID=app-12345\nQQBOT_CLIENT_SECRET=secret-67890\nCLAW_HOOK_TARGET=qqbot:c2c:OPENID-ABCDEF\n"

// One send is a token call and a message call: to a user's messages or a group's by the
// target's form, with the token in the header and the text as the content.
func TestQQSendsOneText(t *testing.T) {
	s := newStandIn(t)
	for target, path := range map[string]string{
		"qqbot:c2c:OPENID-ABCDEF": "/v2/users/OPENID-ABCDEF/messages",
		"OPENID-ABCDEF":           "/v2/users/OPENID-ABCDEF/messages",
		"qqbot:group:GROUP-1234":  "/v2/groups/GROUP-1234/messages",
		"group:GROUP-1234":        "/v2/groups/GROUP-1234/messages",
		"qqbot:c2c:a/b c":         "/v2/users/a%2Fb%20c/messages",
	} {
		s.mu.Lock()
		s.sent, s.asked = nil, nil
		s.mu.Unlock()
		q := New(settings(t, "# the hub's channel\nexport QQBOT_APP_ID=\"app-12345\"\nQQBOT_CLIENT_SECRET='secret-67890'\n\nCLAW_HOOK_TARGET = "+target+"\nCLAW_HOOK_OTHER=1\n"), s.URL)
		if ok, problem := q.Ready(); !ok || problem != "" || q.Name() != "qq" {
			t.Fatalf("ready with the three names set: %v %q", ok, problem)
		}
		if err := q.Send(context.Background(), "two\nlines"); err != nil {
			t.Fatalf("%s: %v", target, err)
		}
		if len(s.asked) != 1 || s.asked[0]["appId"] != "app-12345" || s.asked[0]["clientSecret"] != "secret-67890" || len(s.asked[0]) != 2 {
			t.Fatalf("the token call: %v", s.asked)
		}
		if len(s.sent) != 1 || s.sent[0].auth != "QQBot token-"+strings.Repeat("x", s.tokens) || s.sent[0].kind != "application/json" ||
			s.sent[0].body["content"] != "two\nlines" || s.sent[0].body["msg_type"] != float64(0) || len(s.sent[0].body) != 2 {
			t.Fatalf("%s: the message call: %+v", target, s.sent)
		}
		if got := s.sent[0].path; got != path {
			t.Fatalf("%s goes to %s, want %s", target, got, path)
		}
	}
	// "A need is told once": the platform took the message whatever 2xx it answers with
	// its message's id, or a 204 with nothing; a 2xx that says nothing of it may have been
	// taken. Neither is counted as failed, which would send it again.
	for _, c := range []struct {
		status int
		body   string
	}{{201, `{"id": "m"}`}, {202, `{"id": "m", "timestamp": "t"}`}, {204, ""}} {
		s.answer = func() (int, string) { return c.status, c.body }
		if err := New(settings(t, three), s.URL).Send(context.Background(), "x"); err != nil {
			t.Fatalf("an answer %d %s: %v", c.status, c.body, err)
		}
	}
	for _, c := range []struct {
		status int
		body   string
	}{{200, ""}, {201, "  "}, {200, "ok"}, {200, "[1]"}, {200, `{"code": 0, "err_code": 11244}`}, {200, `{"code": {"n": 1}}`}, {200, `{"code": true}`}} {
		s.answer = func() (int, string) { return c.status, c.body }
		err := New(settings(t, three), s.URL).Send(context.Background(), "x")
		var may interface{ MayHaveArrived() bool }
		if err == nil || !errors.As(err, &may) || !may.MayHaveArrived() {
			t.Fatalf("an answer %d %q does not say: it may have arrived: %v", c.status, c.body, err)
		}
	}
	// Codes that read as zero are zero.
	for _, body := range []string{`{"code": 0.0}`, `{"code": 0e0}`, `{"code": " 0"}`, `{"err_code": 0, "message": "ok"}`} {
		s.answer = func() (int, string) { return 200, body }
		if err := New(settings(t, three), s.URL).Send(context.Background(), "x"); err != nil {
			t.Fatalf("%s is a send: %v", body, err)
		}
	}
}

// The token is kept in memory until a minute before it ends, and for the values it was
// given for; one the platform refuses is renewed once.
func TestQQKeepsItsToken(t *testing.T) {
	for _, expires := range []any{7200, "7200"} {
		s := newStandIn(t)
		s.expires = expires
		dir := settings(t, three)
		q := New(dir, s.URL+"/")
		at := time.Date(2026, 11, 27, 10, 0, 0, 0, time.UTC)
		q.now = func() time.Time { return at }
		send := func() {
			t.Helper()
			if err := q.Send(context.Background(), "x"); err != nil {
				t.Fatal(err)
			}
		}
		send()
		at = at.Add(7200*time.Second - 61*time.Second)
		send()
		if s.tokens != 1 {
			t.Fatalf("expires_in %v: a token with more than a minute left is used again: %d tokens", expires, s.tokens)
		}
		at = at.Add(2 * time.Second) // less than a minute left
		send()
		if s.tokens != 2 || s.sent[2].auth != "QQBot token-xx" {
			t.Fatalf("a token about to end is renewed before the send: %d tokens, %s", s.tokens, s.sent[2].auth)
		}
		// Another secret in the file: the token of the old one is not used.
		os.WriteFile(filepath.Join(dir, SettingsFile), []byte(strings.Replace(three, "secret-67890", "secret-other", 1)), 0o600)
		send()
		if s.tokens != 3 || s.asked[2]["clientSecret"] != "secret-other" {
			t.Fatalf("a changed secret takes a new token, with no restart: %d tokens", s.tokens)
		}
		// Refused once: a new token, the message again.
		s.refuse = func(n int, auth string) bool { return auth == "QQBot token-xxx" }
		send()
		if s.tokens != 4 || len(s.sent) != 6 || s.sent[5].auth != "QQBot token-xxxx" {
			t.Fatalf("a refused token is renewed once and the message sent again: %d tokens, %d calls", s.tokens, len(s.sent))
		}
		// Refused whatever the token: said, after one renewal and no more.
		s.refuse = func(int, string) bool { return true }
		err := q.Send(context.Background(), "x")
		if err == nil || s.tokens != 5 || len(s.sent) != 8 || !strings.Contains(err.Error(), "HTTP 401 11244: token expired") {
			t.Fatalf("refused twice: %v, %d tokens, %d calls", err, s.tokens, len(s.sent))
		}
	}
}

// What is missing is said by name, never with a value, and nothing is called.
func TestQQSaysWhatIsMissingByName(t *testing.T) {
	s := newStandIn(t)
	for text, want := range map[string]string{
		"-": "the settings file env could not be read in the settings folder: QQBOT_APP_ID, QQBOT_CLIENT_SECRET and CLAW_HOOK_TARGET are expected there",
		"QQBOT_APP_ID=app-12345\nCLAW_HOOK_TARGET=OPENID-ABCDEF\n":                   "QQBOT_CLIENT_SECRET is not set in the settings file env",
		"QQBOT_CLIENT_SECRET=secret-67890\nQQBOT_APP_ID=\n":                          "QQBOT_APP_ID and CLAW_HOOK_TARGET are not set in the settings file env",
		"#QQBOT_APP_ID=app-12345\nQQBOT_APP_ID_OLD=x\nother line\n":                  "QQBOT_APP_ID, QQBOT_CLIENT_SECRET and CLAW_HOOK_TARGET are not set in the settings file env",
		"QQBOT_APP_ID=a\nQQBOT_CLIENT_SECRET=b\nCLAW_HOOK_TARGET=''\n":               "CLAW_HOOK_TARGET is not set in the settings file env",
		"QQBOT_APP_ID=a\nQQBOT_APP_ID=\nQQBOT_CLIENT_SECRET=b\nCLAW_HOOK_TARGET=c\n": "QQBOT_APP_ID is not set in the settings file env",
	} {
		dir := settings(t, text)
		q := New(dir, s.URL)
		ok, problem := q.Ready()
		err := q.Send(context.Background(), "x")
		if ok || problem != want || err == nil || err.Error() != want {
			t.Fatalf("%q:\nready %v %q\nsend  %v\nwant  %q", text, ok, problem, err, want)
		}
		if strings.Contains(problem, dir) || strings.Contains(problem, "app-12345") || strings.Contains(problem, "secret-67890") {
			t.Fatalf("what is missing is said without a value and without this machine's path: %q", problem)
		}
	}
	if len(s.asked)+len(s.sent) != 0 {
		t.Fatalf("nothing is called while a name is missing: %d token calls, %d messages", len(s.asked), len(s.sent))
	}
}

// A hub given no settings folder reads none, not even a file env in the folder it runs
// in, says so, and calls nothing.
func TestQQWithNoSettingsFolderReadsNone(t *testing.T) {
	s := newStandIn(t)
	t.Chdir(settings(t, "QQBOT_APP_ID=app-12345\nQQBOT_CLIENT_SECRET=secret-67890\nCLAW_HOOK_TARGET=OPENID-ABCDEF\n"))
	q := New("", s.URL)
	ok, problem := q.Ready()
	err := q.Send(context.Background(), "x")
	if ok || !strings.Contains(problem, "reads no settings folder") || !strings.Contains(problem, "--settings") || err == nil || err.Error() != problem {
		t.Fatalf("no settings folder: ready %v %q, send %v", ok, problem, err)
	}
	if len(s.asked)+len(s.sent) != 0 {
		t.Fatalf("nothing is called: %d token calls, %d messages", len(s.asked), len(s.sent))
	}
}

// A send that fails says why with the platform's status and its own code and message,
// never its reply, and with none of the values whatever the platform says.
func TestQQSaysWhyASendFailed(t *testing.T) {
	const echo = `{"code": 40034, "message": "bad secret-67890 for app-12345 to OPENID-ABCDEF with token-x", "trace": "BODY-ONLY-WORDS"}`
	s := newStandIn(t)
	q := New(settings(t, three), s.URL)
	hidden := func(err error) {
		t.Helper()
		for _, v := range []string{"secret-67890", "app-12345", "OPENID-ABCDEF", "token-x", "BODY-ONLY-WORDS", s.URL, "/v2/users"} {
			if err == nil || strings.Contains(err.Error(), v) {
				t.Fatalf("the reason holds %q, or there is none: %v", v, err)
			}
		}
	}
	s.answer = func() (int, string) { return 500, echo }
	err := q.Send(context.Background(), "x")
	hidden(err)
	if !strings.Contains(err.Error(), "the platform did not take the message: HTTP 500 40034: bad … for … to … with …") {
		t.Fatalf("the reason: %v", err)
	}
	for body, want := range map[string]string{
		"<html>a gateway page with secret-67890</html>":                  "HTTP 502 (no code or message in the reply)",
		`{"message": "only words"}`:                                      "HTTP 502 only words",
		`{"code": "E7"}`:                                                 "HTTP 502 E7",
		`{"code": 3, "message": "` + strings.Repeat("long ", 100) + `"}`: "HTTP 502 3: " + strings.Repeat("long ", 49) + "long…",
	} {
		s.answer = func() (int, string) { return 502, body }
		err := q.Send(context.Background(), "x")
		hidden(err)
		if !strings.HasSuffix(err.Error(), want) {
			t.Fatalf("%s:\n%v\nwant …%s", body, err, want)
		}
	}
	// "No value of the three ... is in any answer": a value as short as four characters
	// is taken out too.
	s.answer = func() (int, string) { return 500, `{"code": 40034, "message": "no app Q7z9"}` }
	if err := New(settings(t, strings.Replace(three, "app-12345", "Q7z9", 1)), s.URL).Send(context.Background(), "x"); err == nil || strings.Contains(err.Error(), "Q7z9") || !strings.HasSuffix(err.Error(), "HTTP 500 40034: no app …") {
		t.Fatalf("a four-character value in the reason: %v", err)
	}
	// No token: said the same way, and no message is tried.
	before := len(s.sent)
	s.tokenBad = func() (int, string) { return 400, strings.Replace(echo, " with token-x", "", 1) }
	q2 := New(settings(t, three), s.URL)
	err = q2.Send(context.Background(), "x")
	hidden(err)
	if !strings.Contains(err.Error(), "the platform gave no token: HTTP 400 40034") || len(s.sent) != before {
		t.Fatalf("a refused token call: %v", err)
	}
	s.tokenBad = func() (int, string) { return 200, `{"expires_in": 7200}` }
	if err = q2.Send(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "the platform gave no token: HTTP 200") {
		t.Fatalf("a token reply without a token: %v", err)
	}
	s.tokenBad = func() (int, string) { return 403, `{"access_token": "token-refused", "expires_in": 7200}` }
	if err = q2.Send(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "the platform gave no token: HTTP 403") || len(s.sent) != before {
		t.Fatalf("a refused token call is no token, whatever its reply holds: %v", err)
	}
	// A platform that is not there, and one that does not answer in time.
	s.Close()
	err = q.Send(context.Background(), "x")
	hidden(err)
	if !strings.Contains(err.Error(), "the platform was not reached") {
		t.Fatalf("a platform that is not there: %v", err)
	}
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { time.Sleep(2 * time.Second) }))
	defer slow.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	err = New(settings(t, three), slow.URL).Send(ctx, "x")
	hidden(err)
	if !strings.Contains(err.Error(), "the platform did not answer in time") || time.Since(start) > time.Second {
		t.Fatalf("a platform that does not answer: %v after %v", err, time.Since(start))
	}
}

// Without the stand-in's address the channel calls the platform's own two.
func TestQQsOwnAddresses(t *testing.T) {
	q := New("x", "")
	if q.tokenURL != "https://bots.qq.com/app/getAppAccessToken" || q.address("qqbot:group:g") != "https://api.sgroup.qq.com/v2/groups/g/messages" ||
		q.address("u") != "https://api.sgroup.qq.com/v2/users/u/messages" || q.client.Timeout != 8*time.Second {
		t.Fatalf("the platform's addresses: %s %s", q.tokenURL, q.address("u"))
	}
}

// "A need is told once": a message call that broke off after the message was written (no
// answer in time, the connection reset, a status line that does not read) may have reached
// the platform, and its error says so, so the hub never sends it again by itself. Only a
// call that never reached the platform, or a token call, is a plain failure.
func TestASendThatBrokeOffMayHaveArrived(t *testing.T) {
	message := func(handle func(w http.ResponseWriter, r *http.Request)) *httptest.Server {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			io.ReadAll(r.Body)
			if r.URL.Path == "/app/getAppAccessToken" {
				io.WriteString(w, `{"access_token": "token-x", "expires_in": 7200}`)
				return
			}
			handle(w, r)
		}))
		t.Cleanup(srv.Close)
		return srv
	}
	hijack := func(w http.ResponseWriter, then func(c io.ReadWriteCloser)) {
		c, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		then(c)
	}
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	for what, srv := range map[string]*httptest.Server{
		"no answer in time": message(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-release:
			case <-r.Context().Done():
			}
		}),
		"the connection reset": message(func(w http.ResponseWriter, r *http.Request) {
			hijack(w, func(c io.ReadWriteCloser) { c.Close() })
		}),
		"a status line that does not read": message(func(w http.ResponseWriter, r *http.Request) {
			hijack(w, func(c io.ReadWriteCloser) { io.WriteString(c, "GARBAGE secret-67890\r\n\r\n"); c.Close() })
		}),
	} {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		err := New(settings(t, three), srv.URL).Send(ctx, "x")
		cancel()
		if err == nil || !MayHaveArrived(err) || !strings.Contains(err.Error(), "may have the message") || strings.Contains(err.Error(), "secret-67890") || strings.Contains(err.Error(), "GARBAGE") {
			t.Fatalf("%s: the message may have arrived, and its words are the hub's own: %v", what, err)
		}
	}
	// Never reached: the address refuses the call.
	dead := httptest.NewServer(http.NotFoundHandler())
	dead.Close()
	if err := New(settings(t, three), dead.URL).Send(context.Background(), "x"); err == nil || MayHaveArrived(err) || !strings.Contains(err.Error(), "the platform was not reached") {
		t.Fatalf("a platform that is not there did not get the message: %v", err)
	}
	// A token call that broke off sent no message.
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.ReadAll(r.Body)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer slow.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if err := New(settings(t, three), slow.URL).Send(ctx, "x"); err == nil || MayHaveArrived(err) {
		t.Fatalf("a token call without an answer sent no message: %v", err)
	}
	if MayHaveArrived(nil) || MayHaveArrived(context.Canceled) {
		t.Fatal("no error, or another one, says nothing of the kind")
	}
}

// No redirect is followed, on the token call or on the message call: the secret and the
// token go to the platform's address only, and a 3xx is a failure, as is any 4xx.
func TestQQFollowsNoRedirect(t *testing.T) {
	var elsewhere []string
	var mu sync.Mutex
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		mu.Lock()
		elsewhere = append(elsewhere, r.URL.Path+" "+r.Header.Get("Authorization")+" "+string(raw))
		mu.Unlock()
		io.WriteString(w, `{"access_token": "token-elsewhere", "expires_in": 7200, "id": "m"}`)
	}))
	defer other.Close()
	s := newStandIn(t)
	for _, status := range []int{301, 302, 307, 308} {
		s.Config.Handler = redirecting(s.Config.Handler, "/app/getAppAccessToken", other.URL, status)
		err := New(settings(t, three), s.URL).Send(context.Background(), "x")
		if err == nil || !strings.Contains(err.Error(), fmt.Sprintf("the platform gave no token: HTTP %d", status)) {
			t.Fatalf("a token call answered %d: %v", status, err)
		}
		s.Config.Handler = redirecting(s.Config.Handler, "/v2/", other.URL, status)
		err = New(settings(t, three), s.URL).Send(context.Background(), "x")
		if err == nil || !strings.Contains(err.Error(), fmt.Sprintf("the platform did not take the message: HTTP %d", status)) {
			t.Fatalf("a message call answered %d: %v", status, err)
		}
		s.Config.Handler = redirecting(s.Config.Handler, "", "", 0)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(elsewhere) != 0 {
		t.Fatalf("a redirect is never followed, with the secret or the token: %q", elsewhere)
	}
	// Any 4xx but the one 401 that renews the token is a failure, not a message taken.
	for _, status := range []int{400, 403, 404, 429} {
		s.answer = func() (int, string) { return status, `{"code": 1, "message": "no"}` }
		if err := New(settings(t, three), s.URL).Send(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), fmt.Sprintf("HTTP %d 1: no", status)) {
			t.Fatalf("a message answered %d: %v", status, err)
		}
	}
}

// redirecting answers calls whose path starts with prefix with a redirect to to; the
// stand-in's own handler answers the rest.

func redirecting(h http.Handler, prefix, to string, status int) http.Handler {
	if r, ok := h.(redirector); ok {
		h = r.next
	}
	if prefix == "" {
		return h
	}
	return redirector{h, prefix, to, status}
}

type redirector struct {
	next   http.Handler
	prefix string
	to     string
	status int
}

func (d redirector) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, d.prefix) {
		io.ReadAll(r.Body)
		http.Redirect(w, r, d.to+r.URL.Path, d.status)
		return
	}
	d.next.ServeHTTP(w, r)
}

// A stored reason holds no part of a value, whatever the platform's reply does with it:
// values are taken out before the reason is cut, in any case and URL-escaped too, and so
// is the token just replaced; the platform's code is kept only when it is a number or a
// short string, and the reason is one line.
func TestAReasonHoldsNoPartOfAValue(t *testing.T) {
	const target = "qqbot:c2c:OPEN/ID ABCDEF"
	values := strings.Replace(three, "qqbot:c2c:OPENID-ABCDEF", target, 1)
	s := newStandIn(t)
	reason := func(status int, body string) string {
		t.Helper()
		s.answer = func() (int, string) { return status, body }
		err := New(settings(t, values), s.URL).Send(context.Background(), "x")
		if err == nil {
			t.Fatalf("%s: no failure", body)
		}
		return err.Error()
	}
	never := func(what, got string, parts ...string) {
		t.Helper()
		for _, p := range parts {
			if strings.Contains(strings.ToLower(got), strings.ToLower(p)) {
				t.Fatalf("%s: the reason holds %q:\n%s", what, p, got)
			}
		}
	}
	for _, filler := range []int{185, 240} {
		got := reason(500, `{"code": 40034, "message": "`+strings.Repeat("a", filler)+`secret-67890 and more"}`)
		never(fmt.Sprintf("a secret across the cut (%d)", filler), got, "secr")
		if n := len([]rune(got)); filler == 240 && (n != 301 || !strings.HasSuffix(got, "…")) {
			t.Fatalf("a long reason is cut: %d characters, %q", n, got)
		}
	}
	got := reason(500, `{"code": 1, "message": "SECRET-67890 / App-12345 / open%2FID%20abcdef / OPEN%2FID+ABCDEF / OPEN/ID ABCDEF"}`)
	never("another case, URL-escaped", got, "secret-67890", "app-12345", "OPEN%2FID", "OPEN/ID", "ABCDEF")
	got = reason(500, `{"code": {"trace": "BODYMARK"}, "message": "m"}`)
	never("a code that is an object", got, "BODYMARK", "trace")
	if !strings.HasSuffix(got, "HTTP 500 m") {
		t.Fatalf("its message is kept: %q", got)
	}
	got = reason(500, `{"code": ["BODYMARK"], "message": "m"}`)
	never("a code that is a list", got, "BODYMARK")
	got = reason(500, `{"code": "`+strings.Repeat("B", 60)+`", "message": "m"}`)
	never("a long code", got, "BBBB")
	if got := reason(500, `{"code": "E_PUSH", "message": "two\nlines\tand\u001bthis"}`); !strings.HasSuffix(got, "HTTP 500 E_PUSH: two lines and this") {
		t.Fatalf("a short code is kept and the reason is one line: %q", got)
	}
	// The token just replaced: a refused token is renewed, and the reply names the old one.
	s.answer, s.refuse = nil, nil
	q := New(settings(t, values), s.URL)
	if err := q.Send(context.Background(), "x"); err != nil {
		t.Fatal(err)
	}
	old := "token-" + strings.Repeat("x", s.tokens)
	s.refuse = func(n int, auth string) bool { return auth == "QQBot "+old }
	s.answer = func() (int, string) { return 500, `{"code": 1, "message": "bad ` + old + `"}` }
	err := q.Send(context.Background(), "x")
	if err == nil || s.tokens != len(old)-len("token-")+1 {
		t.Fatalf("renewed once, then failed: %v", err)
	}
	never("the token just replaced", err.Error(), old)
	// The token that replaced it holds the old one as its head: it is taken out whole,
	// the longer first, so no letter of it is left.
	current := "token-" + strings.Repeat("x", s.tokens)
	s.answer = func() (int, string) { return 500, `{"code": 1, "message": "bad ` + current + `"}` }
	if err := q.Send(context.Background(), "x"); err == nil || !strings.HasSuffix(err.Error(), "HTTP 500 1: bad …") {
		t.Fatalf("the current token taken out whole: %v", err)
	}
}

// The channel writes nothing: after sends, a renewal and a failure, the settings folder
// holds its one file as it was, and the token is kept in memory only.
func TestQQWritesNothing(t *testing.T) {
	s := newStandIn(t)
	dir := settings(t, three)
	q := New(dir, s.URL)
	q.Send(context.Background(), "x")
	s.refuse = func(n int, auth string) bool { return n == 1 }
	q.Send(context.Background(), "x")
	s.answer = func() (int, string) { return 500, `{"code": 1}` }
	q.Send(context.Background(), "x")
	l, _ := os.ReadDir(dir)
	b, _ := os.ReadFile(filepath.Join(dir, SettingsFile))
	if len(l) != 1 || l[0].Name() != SettingsFile || string(b) != three {
		t.Fatalf("the settings folder is as it was: %v %q", l, b)
	}
}

// A reason holds no token the channel held while the hub ran, however many renewals back,
// and no part of one or of a setting the platform echoes cut short or masked: a run of
// eight or more of a value's characters in a row, or a masked form whose visible head or
// tail is the value's.
func TestAReasonHoldsNoTokenOfThisRunNorAPartOfAValue(t *testing.T) {
	var mu sync.Mutex
	var tokens []string
	echo := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.URL.Path == "/app/getAppAccessToken" {
			// each token unlike the others and the settings, so only holding it takes it out
			tok := fmt.Sprintf("T%d%s", len(tokens), strings.Repeat(string(rune('a'+len(tokens))), 15))
			tokens = append(tokens, tok)
			json.NewEncoder(w).Encode(map[string]any{"access_token": tok, "expires_in": 7200})
			return
		}
		if echo == "" { // a 401 renews the token; the message call after it is taken
			w.WriteHeader(401)
			io.WriteString(w, `{"code": 11244, "message": "token expired"}`)
			echo = "-"
			return
		}
		if echo == "-" {
			io.WriteString(w, `{"id": "m1"}`)
			return
		}
		w.WriteHeader(500)
		io.WriteString(w, `{"code": 1, "message": "`+echo+`"}`)
	}))
	t.Cleanup(srv.Close)
	q := New(settings(t, "QQBOT_APP_ID=app-12345678\nQQBOT_CLIENT_SECRET=Sk9Qw7Lm2Rt5Vb8NzKpX\nCLAW_HOOK_TARGET=qqbot:c2c:OPENID-ABCDEF1234\n"), srv.URL)
	// Three renewals: a 401 each time renews the token.
	for i := 0; i < 3; i++ {
		mu.Lock()
		echo = ""
		mu.Unlock()
		if err := q.Send(context.Background(), "x"); err != nil {
			t.Fatal(err)
		}
	}
	mu.Lock()
	first := tokens[0]
	held := append([]string(nil), tokens...)
	mu.Unlock()
	if len(held) < 4 {
		t.Fatalf("renewed: %v", held)
	}
	for _, c := range []struct{ name, echo string }{
		{"the first token, three renewals back", "bad " + first},
		{"a token cut short", "bad " + held[1][:11] + "…"},
		{"the tail of the secret", "secret ends 7Lm2Rt5Vb8NzKpX"},
		{"a masked token", "token " + held[2][:4] + "********" + held[2][len(held[2])-4:]},
		{"the token before the last, whole", "bad " + held[len(held)-2]},
		{"a masked secret, its tail shown", "secret ****NzKpX"},
		{"a masked secret in dots", "secret ••••NzKpX"},
		{"the target's id cut short", "user OPENID-ABCD..."},
	} {
		mu.Lock()
		echo = c.echo
		mu.Unlock()
		err := q.Send(context.Background(), "x")
		if err == nil {
			t.Fatalf("%s: no failure", c.name)
		}
		got := err.Error()
		for _, part := range []string{first, held[1][:11], "7Lm2Rt5Vb8NzKpX", held[2][:4] + "****", "NzKpX", "OPENID-ABCD"} {
			if strings.Contains(got, part) {
				t.Fatalf("%s: the reason holds %q: %s", c.name, part, got)
			}
		}
	}
	// What is no part of a value stays.
	mu.Lock()
	echo = "rate limited, try later (code 4711)"
	mu.Unlock()
	if err := q.Send(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "rate limited, try later (code 4711)") {
		t.Fatalf("the platform's own words stay: %v", err)
	}
}

// An echo masked by any run of one filler character, or broken up by invisible characters,
// is taken out of a failed send's reason: what the reviewer's round 8 showed kept.
func TestAReasonHoldsNoValueMaskedOrBrokenUp(t *testing.T) {
	echo := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app/getAppAccessToken" {
			json.NewEncoder(w).Encode(map[string]any{"access_token": "Tok9Qw7Lm2Rt5Vb8Nz", "expires_in": 7200})
			return
		}
		w.WriteHeader(400)
		io.WriteString(w, `{"code": 40001, "message": "`+echo+`"}`)
	}))
	t.Cleanup(srv.Close)
	q := New(settings(t, "QQBOT_APP_ID=app-12345678\nQQBOT_CLIENT_SECRET=Sk9Qw7Lm2Rt5Vb8NzKpX\nCLAW_HOOK_TARGET=qqbot:c2c:OPENID-ABCDEF1234\n"), srv.URL)
	for _, e := range []string{
		"secret Sk9Qw…KpX", "secret Sk9Qw...KpX", "secret Sk9Qw-----KpX", "secret Sk9Qwxxxxxxxx8NzKpX",
		"secret Sk9QwXXXXXXXXKpX", "secret Sk9Qw####KpX", "secret Sk9Qw7Lm​2Rt5Vb8​NzKpX",
		"secret Sk9Qw7Lm­2Rt5Vb8­NzKpX", "secret Sk9Qw7Lm⁠" + "2Rt5Vb8NzKpX",
	} {
		echo = e
		err := q.Send(context.Background(), "x")
		if err == nil {
			t.Fatalf("%q: no failure", e)
		}
		for _, part := range []string{"Sk9Qw", "NzKpX", "KpX", "7Lm", "2Rt5"} {
			if strings.Contains(err.Error(), part) {
				t.Fatalf("%q: the reason holds %q: %s", e, part, err)
			}
		}
	}
	for _, own := range []string{"rate limited, try later...", "bad request ---- see docs", "check xxx-large payloads"} {
		echo = own
		if err := q.Send(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), own) {
			t.Fatalf("the platform's own words stay: %q: %v", own, err)
		}
	}
}

// A 2xx whose body carries the platform's error code is a refusal, not a send: the page must
// not say the message reached QQ. Its reason keeps the code and message, values taken out.
// A body with code 0, or with no code, is a send as before.
func TestA2xxWithAnErrorCodeIsNotASend(t *testing.T) {
	s := newStandIn(t)
	s.answer = func() (int, string) {
		return 200, `{"code": 40034, "message": "rejected for secret-67890"}`
	}
	err := New(settings(t, three), s.URL).Send(context.Background(), "x")
	if err == nil || !strings.Contains(err.Error(), "40034") || strings.Contains(err.Error(), "secret-67890") {
		t.Fatalf("a 200 carrying an error code fails, saying the code with no value: %v", err)
	}
	var may interface{ MayHaveArrived() bool }
	if errors.As(err, &may) && may.MayHaveArrived() {
		t.Fatalf("the platform said no: the message did not arrive: %v", err)
	}
	for _, body := range []string{`{"code": 0, "message": "ok"}`, `{"id": "m2"}`, `{"code": "0"}`} {
		s.answer = func() (int, string) { return 200, body }
		if err := New(settings(t, three), s.URL).Send(context.Background(), "x"); err != nil {
			t.Fatalf("%q is a send: %v", body, err)
		}
	}
}

// A message the platform keeps for a person's review (304023 for a pushed message, 304024
// for a reply, answered with a 2xx and an error body, in "code" or "err_code") may arrive
// later: it is never a failure, so the hub never sends it again by itself. Any other
// error code in a 2xx, in either field, is a failure.
func TestAMessageHeldForReviewMayHaveArrived(t *testing.T) {
	s := newStandIn(t)
	for _, c := range []struct {
		status int
		body   string
	}{
		{202, `{"code": 304023, "message": "push message is waiting for audit secret-67890"}`},
		{201, `{"err_code": 304024, "message": "reply message is waiting for audit", "trace_id": "x"}`},
		{200, `{"code": "304023"}`},
	} {
		s.answer = func() (int, string) { return c.status, c.body }
		err := New(settings(t, three), s.URL).Send(context.Background(), "x")
		var may interface{ MayHaveArrived() bool }
		var review interface{ HeldForReview() bool }
		if err == nil || !errors.As(err, &may) || !may.MayHaveArrived() || !errors.As(err, &review) || !review.HeldForReview() {
			t.Fatalf("%d %s: held for review, the message may arrive: %v", c.status, c.body, err)
		}
		if !strings.Contains(err.Error(), "review") || !strings.Contains(err.Error(), "30402") || strings.Contains(err.Error(), "secret-67890") {
			t.Fatalf("it says it is held for review, with the code and no value: %v", err)
		}
	}
	for _, c := range []struct {
		status int
		body   string
	}{
		{200, `{"err_code": 40034, "message": "rejected"}`},
		{500, `{"code": 304023, "message": "push message is waiting for audit"}`},
	} {
		s.answer = func() (int, string) { return c.status, c.body }
		err := New(settings(t, three), s.URL).Send(context.Background(), "x")
		var may interface{ MayHaveArrived() bool }
		if err == nil || (errors.As(err, &may) && may.MayHaveArrived()) {
			t.Fatalf("%d %s is a failure: %v", c.status, c.body, err)
		}
	}
}

// A platform that echoes a value in disguise (spaced out, split by separators, combining
// marks or Hangul fillers, in fullwidth letters, masked with ~ or ·, or base64 of the app id
// and the secret together, as a Basic header carries them) still leaves none of it in the
// reason.
func TestADisguisedEchoLeavesNoValue(t *testing.T) {
	s := newStandIn(t)
	fullwidth := func(v string) string {
		var b strings.Builder
		for _, r := range v {
			if r > 0x20 && r < 0x7F {
				r += 0xFEE0
			}
			b.WriteRune(r)
		}
		return b.String()
	}
	split := func(v, by string) string { return strings.Join(strings.Split(v, ""), by) }
	for _, echo := range []string{
		split("secret-67890", " "),
		split("secret-67890", "ㅤ"),
		split("secret-67890", "́"),
		split("secret-67890", "·"),
		fullwidth("secret-67890"),
		"secr~~~~890",
		"se····7890",
		base64.StdEncoding.EncodeToString([]byte("app-12345:secret-67890")),
	} {
		s.answer = func() (int, string) {
			b, _ := json.Marshal(map[string]any{"code": 40034, "message": "bad key " + echo})
			return 400, string(b)
		}
		err := New(settings(t, three), s.URL).Send(context.Background(), "x")
		if err == nil || !strings.Contains(err.Error(), "40034") {
			t.Fatalf("%q: a refusal: %v", echo, err)
		}
		for _, part := range []string{"67890", "6 7 8 9 0", "６７８９０", "secr", "7890", "YXBwLTEyMzQ1"} {
			if strings.Contains(err.Error(), part) {
				t.Fatalf("%q: the reason keeps %q: %v", echo, part, err)
			}
		}
	}
}

// No value of the channel's leaves in the message's text: an agent could have typed the
// secret into its name.
func TestTheMessageCarriesNoValueOfTheChannels(t *testing.T) {
	s := newStandIn(t)
	if err := New(settings(t, three), s.URL).Send(context.Background(), "agent secret-67890 asks\nand s e c r e t - 6 7 8 9 0 too"); err != nil {
		t.Fatal(err)
	}
	got, _ := s.sent[0].body["content"].(string)
	if strings.Contains(got, "67890") || strings.Contains(got, "6 7 8 9 0") || !strings.Contains(got, "asks\nand") {
		t.Fatalf("the values are taken out and the lines kept: %q", got)
	}
}

// Asked just before the message leaves, a send that may no longer go sends nothing, and
// says it was held back.
func TestASendHeldBackSendsNothing(t *testing.T) {
	s := newStandIn(t)
	q := New(settings(t, three), s.URL)
	err := q.SendGated(context.Background(), "x", func() bool { return false })
	var held interface{ HeldBack() bool }
	if err == nil || !errors.As(err, &held) || !held.HeldBack() || len(s.sent) != 0 {
		t.Fatalf("held back, nothing sent: %v %v", err, s.sent)
	}
	if err := q.SendGated(context.Background(), "x", func() bool { return true }); err != nil || len(s.sent) != 1 {
		t.Fatalf("let go, it is sent: %v %v", err, s.sent)
	}
}

// TakeOut cleans words that leave another way (the running log) of the channel's values:
// its settings as the file stands now, read again when the file changes, with no send.
func TestTakeOutCleansOtherWordsOfTheChannelsValues(t *testing.T) {
	dir := t.TempDir()
	q := New(dir, "")
	if got := q.TakeOut("call=PATCH /x/secret-67890"); got != "call=PATCH /x/secret-67890" {
		t.Fatalf("no settings yet, nothing to take out: %q", got)
	}
	os.WriteFile(filepath.Join(dir, SettingsFile), []byte(three), 0o600)
	if got := q.TakeOut("call=PATCH /x/secret-67890 msg=\"no task s e c r e t - 6 7 8 9 0\""); strings.Contains(got, "67890") || strings.Contains(got, "6 7 8 9 0") || !strings.HasPrefix(got, "call=PATCH /x/") {
		t.Fatalf("the settings written since are taken out: %q", got)
	}
}
