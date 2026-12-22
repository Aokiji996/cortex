// Package qq tells master through a QQ bot: an app access token from the app's id and secret, then
// one message to a user or a group. It reads its settings from the settings folder's env file at
// each send and keeps no value anywhere: not in the store, not in a log line. A send's error says
// what became of the message: failed, may have arrived, held by the platform for review, or held
// back because the one who asked no longer wanted it sent.
package qq

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"hub/internal/sys"
)

// The names the QQ channel reads from the settings file. Their values are kept in
// memory for one send and never written anywhere.
const (
	QQAppID  = "QQBOT_APP_ID"
	QQSecret = "QQBOT_CLIENT_SECRET"
	QQTarget = "CLAW_HOOK_TARGET"

	// SettingsFile is the file of the settings folder the names are read from.
	SettingsFile = "env"

	qqTokenURL = "https://bots.qq.com/app/getAppAccessToken"
	qqAPI      = "https://api.sgroup.qq.com"
)

// QQ sends through the QQ Bot open platform: an app access token from the app's id and
// secret, then one message to a user or a group. The hub makes the calls itself.
type QQ struct {
	settings string // the folder that holds the settings file
	tokenURL string
	api      string
	client   *http.Client
	now      func() time.Time

	mu      sync.Mutex
	held    []string // the tokens and settings values this run has held, newest last
	token   string
	forApp  string // the id and secret the token was given for
	expires time.Time
	readAs  string // the settings file's time and size when TakeOut last read it
}

// New makes the channel. settings is the folder whose file env holds the three names.
// platform, when set, is one address that stands in for the platform's two: a test's
// stand-in server, never used otherwise.
func New(settings, platform string) *QQ {
	// No redirect is followed: it would carry the secret or the token to wherever it
	// points, and a 3xx is answered as the platform's reply, which is a failure.
	q := &QQ{settings: settings, tokenURL: qqTokenURL, api: qqAPI, now: time.Now,
		client: &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if platform != "" {
		platform = strings.TrimRight(platform, "/")
		q.tokenURL, q.api = platform+"/app/getAppAccessToken", platform
	}
	return q
}

// Name is the channel's name.
func (q *QQ) Name() string { return "qq" }

// mayHaveArrived is a send's error when the message was written to the platform and no answer
// said whether it was taken: the platform may have it.
type mayHaveArrived struct{ error }

// MayHaveArrived answers true: the hub reads it through this method, without knowing the
// channel.
func (mayHaveArrived) MayHaveArrived() bool { return true }

// MayHaveArrived says whether a send's error is of a message that may have reached the platform
// all the same, which is never sent again.
func MayHaveArrived(err error) bool {
	var m interface{ MayHaveArrived() bool }
	return errors.As(err, &m) && m.MayHaveArrived()
}

// heldForReview is a send's error when the platform answered that it holds the message for a
// person's review: it may arrive once the review passes, so it is never sent again.
type heldForReview struct{ error }

// MayHaveArrived answers true: the message may arrive.
func (heldForReview) MayHaveArrived() bool { return true }

// HeldForReview answers true.
func (heldForReview) HeldForReview() bool { return true }

// heldBack is a send's error when the message never left because the one who asked for it no
// longer wanted it sent (master turned the away switch off on its way).
type heldBack struct{ error }

// HeldBack answers true.
func (heldBack) HeldBack() bool { return true }

// Missing answers the name of the first setting that is not set, "" when the channel has all it
// needs to send or reads no settings folder at all (Problem says that). It reads the settings as
// Send does and answers a name only, never a value.
func (q *QQ) Missing() string {
	if q.settings == "" {
		return ""
	}
	set, _ := q.read() // no env file: every setting is missing
	for _, name := range []string{QQAppID, QQSecret, QQTarget} {
		if set[name] == "" {
			return name
		}
	}
	return ""
}

// Problem says why the channel cannot send for a reason other than a setting that is missing: an
// hub on a store of its own reads no settings folder. "" otherwise.
func (q *QQ) Problem() string {
	if q.settings == "" {
		return "no settings folder for a store of its own"
	}
	return ""
}

// read reads the settings file as it is now, so a changed value needs no restart: lines
// NAME=value, a leading "export" and quotes around the value allowed, the last one wins.
// A commented line sets no name that is asked for: its name starts with the "#".
func (q *QQ) read() (map[string]string, error) {
	b, err := os.ReadFile(filepath.Join(q.settings, SettingsFile))
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "export "))
		name, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if len(value) >= 2 && (value[0] == '"' || value[0] == '\'') && value[len(value)-1] == value[0] {
			value = value[1 : len(value)-1]
		}
		out[strings.TrimSpace(name)] = value
	}
	return out, nil
}

// settingsNow answers the three values, or what is missing, by name only.
func (q *QQ) settingsNow() (app, secret, target string, problem string) {
	if q.settings == "" {
		return "", "", "", "this hub reads no settings folder: it runs on a store other than the workspace's own and was started without --settings, so it tells master nothing"
	}
	set, err := q.read()
	if err != nil {
		return "", "", "", fmt.Sprintf("the settings file %s could not be read in the settings folder: %s, %s and %s are expected there", SettingsFile, QQAppID, QQSecret, QQTarget)
	}
	var missing []string
	for _, name := range []string{QQAppID, QQSecret, QQTarget} {
		if set[name] == "" {
			missing = append(missing, name)
		}
	}
	switch len(missing) {
	case 0:
		return set[QQAppID], set[QQSecret], set[QQTarget], ""
	case 1:
		return "", "", "", missing[0] + " is not set in the settings file " + SettingsFile
	}
	return "", "", "", strings.Join(missing[:len(missing)-1], ", ") + " and " + missing[len(missing)-1] + " are not set in the settings file " + SettingsFile
}

func (q *QQ) Ready() (bool, string) {
	_, _, _, problem := q.settingsNow()
	return problem == "", problem
}

// reply is what a call to the platform came back with.
type reply struct {
	status int
	body   []byte
}

// post sends a JSON body. written says whether the whole request was written before a
// transport error, which then may have reached the platform. A transport error is said
// in the hub's own words (lost), never with the address called or what came back.
func (q *QQ) post(ctx context.Context, address string, header map[string]string, body any) (r reply, written bool, err error) {
	b, err := json.Marshal(body)
	if err != nil {
		return reply{}, false, err
	}
	var wrote atomic.Bool
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{WroteRequest: func(w httptrace.WroteRequestInfo) {
		if w.Err == nil {
			wrote.Store(true)
		}
	}})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(b))
	if err != nil {
		return reply{}, false, errors.New("the platform's address does not read as one")
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range header {
		req.Header.Set(k, v)
	}
	resp, err := q.client.Do(req)
	if err != nil {
		return reply{}, wrote.Load(), errors.New(lost(err, wrote.Load()))
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return reply{resp.StatusCode, raw}, true, nil
}

// lost says a transport error in the hub's own words: what went wrong, never the error's
// text, which can carry the address called or bytes the other end sent.
func lost(err error, written bool) string {
	var dns *net.DNSError
	timeout := errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded)
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		timeout = true
	}
	switch {
	case written && timeout:
		return "the platform did not answer in time"
	case written:
		return "the connection to the platform broke before it answered"
	case errors.As(err, &dns):
		return "the platform was not reached: its address could not be resolved"
	case sys.Refused(err):
		return "the platform was not reached: the connection was refused"
	case timeout:
		return "the platform was not reached in time"
	case errors.Is(err, context.Canceled):
		return "the platform was not reached: the send was given up"
	}
	return "the platform was not reached"
}

// codes reads the platform's own codes from a reply's body, in "code" and, in the
// platform's error bodies, "err_code": each as said, with a number or a string that reads
// as zero said "0". ok is false when the body is no JSON object, or a code is there that
// does not read (an object, a list, true or false, a string longer than 32 characters).
func (r reply) codes() (codes []string, message string, ok bool) {
	var body map[string]json.RawMessage
	if len(bytes.TrimSpace(r.body)) == 0 || json.Unmarshal(r.body, &body) != nil || body == nil {
		return nil, "", false
	}
	if m, found := body["message"]; found {
		_ = json.Unmarshal(m, &message)
	}
	ok = true
	for _, key := range []string{"code", "err_code"} {
		raw, found := body[key]
		if !found || string(raw) == "null" {
			continue
		}
		var code string
		var number json.Number
		if json.Unmarshal(raw, &number) == nil {
			code = number.String()
		} else if json.Unmarshal(raw, &code) != nil || len(code) > 32 {
			ok = false
			continue
		}
		code = strings.TrimSpace(code)
		if f, err := strconv.ParseFloat(code, 64); err == nil && f == 0 {
			code = "0"
		}
		codes = append(codes, code)
	}
	return codes, message, ok
}

// outcome is what a reply says of the message.
type outcome int

const (
	taken   outcome = iota // a 2xx with no code but 0, or a 204 with nothing
	refused                // any answer but a 2xx, or a 2xx with the platform's error code
	held                   // a 2xx saying the platform holds it for review
	unclear                // a 2xx that does not say: an empty or unreadable body, a code that does not read, codes that disagree
)

// outcome reads a reply. A message the platform holds for review (304023 for a message the
// bot pushes, 304024 for a reply: an asynchronous call that succeeded, waiting for manual
// review, in its documentation, answered with a 2xx and an error body) may reach master
// once the review passes, and a 2xx that does not say whether it was taken may have been:
// neither is ever taken as failed, nor sent again by itself.
func (r reply) outcome() outcome {
	if r.status/100 != 2 {
		return refused
	}
	if r.status == http.StatusNoContent && len(bytes.TrimSpace(r.body)) == 0 { // taken, and nothing to say
		return taken
	}
	codes, _, ok := r.codes()
	if !ok {
		return unclear
	}
	zero, other := false, false
	for _, c := range codes {
		switch c {
		case "304023", "304024":
			return held
		case "0":
			zero = true
		default:
			other = true
		}
	}
	switch {
	case zero && other:
		return unclear
	case other:
		return refused
	}
	return taken
}

// reason describes a reply: its status and the platform's own code and message, never
// the reply itself, which can echo an id or a token. The code said is the first one that is
// not 0. The values are taken out, and the words cut, by Send.
func (r reply) reason() string {
	detail := "(no code or message in the reply)"
	codes, message, _ := r.codes()
	code := ""
	for _, c := range codes {
		if code == "" || code == "0" {
			code = c
		}
	}
	switch {
	case code != "" && message != "":
		detail = code + ": " + message
	case code != "" || message != "":
		detail = code + message
	}
	return fmt.Sprintf("HTTP %d %s", r.status, detail)
}

// reasonMost bounds a send's error, in characters.
const reasonMost = 300

// hide takes the values out of words, then makes them one line and cuts them: each value
// of four characters or more, in any case and URL-escaped as well, the longest first, so
// no part of one is left by the cut or by a shorter value inside a longer one. Then a part
// of one echoed cut short or masked: a word holding eight or more of a value's characters
// in a row, and a masked word (three or more of * or •) whose visible head is the head of
// a value or whose visible tail is its tail, two characters or more of it. A shorter
// piece, unmasked, is left: it cannot be told from the platform's own words. Invisible
// characters (zero-width, soft hyphens and the like) are dropped first, so a value broken
// up by them is still found; a mask is any run of one filler: an ellipsis, or three or
// more of *, •, #, ., -, _, x or X.
func hide(s string, values ...string) string {
	s = takeOut(s, values...)
	s = strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if (unicode.IsControl(r) && !unicode.IsSpace(r)) || invisible(r) {
			return ' '
		}
		return r
	}, s)), " ")
	if r := []rune(s); len(r) > reasonMost {
		s = string(r[:reasonMost]) + "…"
	}
	return s
}

// takeOut takes the values out of words, keeping their lines: each one as it is, in any
// case, URL-escaped and base64-encoded; then one disguised (spaced out, split by
// separators, combining marks or fillers, in fullwidth letters), where eight or more of
// its characters are left once the disguise is read through; then a word holding a part
// of one (partOf).
func takeOut(s string, values ...string) string {
	s = strings.Map(func(r rune) rune {
		if invisible(r) {
			return -1
		}
		return r
	}, s)
	var forms []string
	for _, v := range values {
		if len(v) >= 4 {
			forms = append(forms, v, url.PathEscape(v), url.QueryEscape(v),
				base64.StdEncoding.EncodeToString([]byte(v)), base64.URLEncoding.EncodeToString([]byte(v)),
				base64.RawStdEncoding.EncodeToString([]byte(v)), base64.RawURLEncoding.EncodeToString([]byte(v)))
		}
	}
	sort.Slice(forms, func(i, j int) bool { return len(forms[i]) > len(forms[j]) })
	for _, v := range forms {
		if !strings.Contains(strings.ToLower(s), strings.ToLower(v)) {
			continue
		}
		s = regexp.MustCompile(`(?i)`+regexp.QuoteMeta(v)).ReplaceAllLiteralString(s, "…")
	}
	s = disguised(s, values)
	return wordOfValue.ReplaceAllStringFunc(s, func(w string) string {
		if partOf(w, values) {
			return "…"
		}
		return w
	})
}

// disguised takes out a value written with its characters spread or dressed up: read
// through spaces, separators (~ · • - _ . and the like), combining marks and fillers, with
// fullwidth letters as their own, in any case. A value with fewer than eight characters so
// read is left to the other rules.
func disguised(s string, values []string) string {
	sk, at := skeleton(s)
	var spans [][2]int
	for _, v := range values {
		vk, _ := skeleton(v)
		if len(vk) < 8 {
			continue
		}
		for i := 0; i+len(vk) <= len(sk); i++ {
			if string(sk[i:i+len(vk)]) == string(vk) {
				spans = append(spans, [2]int{at[i][0], at[i+len(vk)-1][1]})
				i += len(vk) - 1
			}
		}
	}
	if len(spans) == 0 {
		return s
	}
	sort.Slice(spans, func(i, j int) bool { return spans[i][0] < spans[j][0] })
	var b strings.Builder
	end := 0
	for _, sp := range spans {
		if sp[0] < end { // inside one already taken out
			if sp[1] > end {
				end = sp[1]
			}
			continue
		}
		b.WriteString(s[end:sp[0]])
		b.WriteString("…")
		end = sp[1]
	}
	b.WriteString(s[end:])
	return b.String()
}

// skeleton reads s as a value is matched against it: fullwidth forms as their ASCII, in
// lower case, with spaces, separators, combining marks and fillers dropped. at[i] is the
// bytes of s the i-th rune read stands for.
func skeleton(s string) (sk []rune, at [][2]int) {
	for i, r := range s {
		w := utf8.RuneLen(r)
		if r >= 0xFF01 && r <= 0xFF5E {
			r -= 0xFEE0
		}
		if unicode.IsSpace(r) || unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Me, r) || invisible(r) || strings.ContainsRune(separators, r) {
			continue
		}
		sk = append(sk, unicode.ToLower(r))
		at = append(at, [2]int{i, i + w})
	}
	return sk, at
}

// separators are the characters a value's own characters can be spread with.
const separators = "~·•‧∙・-_.,:;|/\\'\"`*+=#"

// invisible says whether a character shows nothing: a format character (zero-width ones,
// a soft hyphen, a direction mark) or a filler that renders blank (the Hangul fillers,
// the blank Braille pattern).
func invisible(r rune) bool {
	switch r {
	case 0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800:
		return true
	}
	return unicode.Is(unicode.Cf, r)
}

// wordOfValue is a word of letters, digits and the marks a token, a secret or an id holds,
// masks included.
var wordOfValue = regexp.MustCompile(`[A-Za-z0-9_\-./+=~:%*•·#…]{4,}`)

// mask is a run of one filler character that stands where part of a value was.
var mask = regexp.MustCompile(`…+|\*{2,}|•+|·{2,}|~{2,}|#{3,}|\.{3,}|-{3,}|_{3,}|x{3,}|X{3,}`)

// partOf says whether a word is a part of one of the values: eight or more of its
// characters in a row, or a masked form of it.
func partOf(w string, values []string) bool {
	lw := strings.ToLower(w)
	head, tail, masked := lw, lw, false
	if at := mask.FindAllStringIndex(w, -1); at != nil {
		masked = true
		head, tail = strings.ToLower(w[:at[0][0]]), strings.ToLower(w[at[len(at)-1][1]:])
	}
	for _, v := range values {
		lv := strings.ToLower(v)
		if len(lv) >= 8 {
			for i := 0; i+8 <= len(lw); i++ {
				if strings.Contains(lv, lw[i:i+8]) {
					return true
				}
			}
		}
		if masked && len(lv) >= 4 && ((len(head) >= 2 && strings.HasPrefix(lv, head)) || (len(tail) >= 2 && strings.HasSuffix(lv, tail))) {
			return true
		}
	}
	return false
}

// accessToken answers a token: the one in memory while it has more than a minute left
// and was given for these values, else a new one.
func (q *QQ) accessToken(ctx context.Context, app, secret string, fresh bool) (string, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if !fresh && q.token != "" && q.forApp == app+"\x00"+secret && q.now().Add(time.Minute).Before(q.expires) {
		return q.token, nil
	}
	if q.token != "" {
		q.hold(q.token) // a late reply may still name it
	}
	q.token = ""
	r, _, err := q.post(ctx, q.tokenURL, nil, map[string]string{"appId": app, "clientSecret": secret})
	if err != nil {
		return "", err
	}
	var got struct {
		Token   string      `json:"access_token"`
		Expires json.Number `json:"expires_in"`
	}
	dec := json.NewDecoder(bytes.NewReader(r.body))
	dec.UseNumber()
	_ = dec.Decode(&got)
	if r.status != http.StatusOK || got.Token == "" {
		return "", errors.New("the platform gave no token: " + r.reason())
	}
	seconds, _ := got.Expires.Int64()
	q.token, q.forApp, q.expires = got.Token, app+"\x00"+secret, q.now().Add(time.Duration(seconds)*time.Second)
	return q.token, nil
}

// heldMost bounds how many values of this run the channel keeps to take out of words: a
// token is renewed every two hours or so, so these reach back weeks.
const heldMost = 256

// hold keeps a value of this run, to take out of words however long ago it was held.
// Called with q.mu held.
func (q *QQ) hold(v string) {
	if len(v) < 4 {
		return
	}
	for _, h := range q.held {
		if h == v {
			return
		}
	}
	q.held = append(q.held, v)
	if len(q.held) > heldMost {
		q.held = q.held[len(q.held)-heldMost:]
	}
}

// address answers where a message to the target goes: a group's messages for
// qqbot:group:<id>, a user's for qqbot:c2c:<id> or a bare id.
func (q *QQ) address(target string) string {
	id := strings.TrimPrefix(target, "qqbot:")
	if group, ok := strings.CutPrefix(id, "group:"); ok {
		return q.api + "/v2/groups/" + url.PathEscape(group) + "/messages"
	}
	return q.api + "/v2/users/" + url.PathEscape(strings.TrimPrefix(id, "c2c:")) + "/messages"
}

// TakeOut takes the channel's values out of words that leave the hub another way (the
// running log, where an agent could have typed one into a request): those of its settings
// as they are now, read again whenever the file's time or size changed, and every token
// and setting it held this run, in every form a send's reason is cleaned of. Lines are
// kept.
func (q *QQ) TakeOut(s string) string {
	as := ""
	if q.settings != "" {
		if st, err := os.Stat(filepath.Join(q.settings, SettingsFile)); err == nil {
			as = st.ModTime().String() + " " + strconv.FormatInt(st.Size(), 10)
		}
	}
	q.mu.Lock()
	stale := as != "" && as != q.readAs
	q.mu.Unlock()
	var set map[string]string
	if stale {
		set, _ = q.read()
	}
	q.mu.Lock()
	if stale {
		if set != nil {
			q.readAs = as
			app, secret, target := set[QQAppID], set[QQSecret], set[QQTarget]
			for _, v := range []string{secret, app, target, strings.TrimPrefix(strings.TrimPrefix(strings.TrimPrefix(target, "qqbot:"), "group:"), "c2c:"), app + ":" + secret} {
				q.hold(v)
			}
		}
	}
	values := append([]string{q.token}, q.held...)
	q.mu.Unlock()
	return takeOut(s, values...)
}

// Send sends one text. A token the platform refuses is renewed once.
func (q *QQ) Send(ctx context.Context, text string) error { return q.SendGated(ctx, text, nil) }

// SendGated sends one text, asking still, when given, just before the message leaves:
// when it answers false, nothing is sent and the error has a method HeldBack answering
// true. No value of the channel's (the secret, a token, the app id or the target) leaves in
// the text: an agent could have typed one into a name.
func (q *QQ) SendGated(ctx context.Context, text string, still func() bool) error {
	app, secret, target, problem := q.settingsNow()
	if problem != "" {
		return errors.New(problem)
	}
	// Whatever went wrong, the words that leave here hold none of the values.
	q.mu.Lock()
	for _, v := range []string{secret, app, target, strings.TrimPrefix(strings.TrimPrefix(strings.TrimPrefix(target, "qqbot:"), "group:"), "c2c:"), app + ":" + secret} {
		q.hold(v) // settings changed since are taken out as well
	}
	q.mu.Unlock()
	values := func() []string {
		q.mu.Lock()
		defer q.mu.Unlock()
		return append([]string{q.token}, q.held...)
	}
	clean := func(err error) error {
		return errors.New(hide(err.Error(), values()...))
	}
	var last reply
	for _, fresh := range []bool{false, true} {
		token, err := q.accessToken(ctx, app, secret, fresh)
		if err != nil {
			return clean(err)
		}
		if still != nil && !still() {
			return heldBack{errors.New("the away switch was turned off before the message left")}
		}
		out := takeOut(text, values()...)
		r, written, err := q.post(ctx, q.address(target), map[string]string{"Authorization": "QQBot " + token}, map[string]any{"content": out, "msg_type": 0})
		if err != nil && written { // the platform may have taken it: never sent again by itself
			return mayHaveArrived{clean(fmt.Errorf("%w: it may have the message", err))}
		}
		if err != nil {
			return clean(err)
		}
		last = r
		if r.status != http.StatusUnauthorized {
			break
		}
	}
	switch last.outcome() {
	case taken:
		return nil
	case held: // the platform has it, for a person to let through
		return heldForReview{clean(errors.New("the platform holds the message for review and may deliver it once the review passes: " + last.reason()))}
	case unclear: // a 2xx that does not say no
		return mayHaveArrived{clean(errors.New("the platform's answer does not say whether it took the message: " + last.reason()))}
	}
	return clean(errors.New("the platform did not take the message: " + last.reason()))
}
