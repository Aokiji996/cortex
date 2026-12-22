package core

// Notify tells master what needs master, while master is away. Master's away switch decides: off,
// nothing is sent and nothing is counted as told; turned on, everything that stands and was never
// told leaves at once. A question leaves within seconds (Soon), an item an agent put in review and
// what master sent that no one read after a minute (After).
// One message per project: what leaves takes along everything else of its project that waits to
// be told. What was told is kept in the store, so a restart tells nothing twice. A send that may
// have arrived is never sent again and is listed as unsure; one that failed is tried again, later
// and later, without holding back what arrives meanwhile. "Things done" is never sent.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Channel is one way of telling master. Notify picks the channel; this version has one.
type Channel interface {
	Name() string
	Send(ctx context.Context, text string) error
}

// Checker is a channel that can say, without sending, whether it has the settings it needs.
type Checker interface {
	// Missing is the name of the first setting that is not set, "" when none is missing.
	Missing() string
}

// Gated is a channel that asks, just before the message leaves, whether it still may (still), and
// sends nothing when not: its error then has a method HeldBack answering true.
type Gated interface {
	SendGated(ctx context.Context, text string, still func() bool) error
}

// What a send's error says became of the message, read through its methods without knowing the
// channel: MayHaveArrived (it was written and no answer said whether it was taken), HeldForReview
// (the platform holds it for a person to let through), HeldBack (it never left: the switch was
// turned off on its way). An error with none of them is a send that failed.
func mayHaveArrived(err error) bool {
	var m interface{ MayHaveArrived() bool }
	return errors.As(err, &m) && m.MayHaveArrived()
}

func heldForReview(err error) bool {
	var m interface{ HeldForReview() bool }
	return errors.As(err, &m) && m.HeldForReview()
}

func heldBack(err error) bool {
	var m interface{ HeldBack() bool }
	return errors.As(err, &m) && m.HeldBack()
}

// The defaults of what leaves within seconds and of a reason's length.
const (
	notifySoon = 5 * time.Second
	// MaxReason is the longest a failure's reason is kept, in characters.
	MaxReason = 300
	// maxBackoff is the longest a failed message waits for its next try.
	maxBackoff = 30 * time.Minute
)

// NotifyKinds are the kinds Notify tells, in the order a message names them.
var NotifyKinds = []string{"question", "review", "not_picked_up"}

// kindOf answers the kind of what a key names.
func kindOf(key string) string {
	switch {
	case strings.HasPrefix(key, "q:"):
		return "question"
	case strings.HasPrefix(key, "n:"):
		return "not_picked_up"
	}
	return "review"
}

// Try is the last message the channel was tried with since the hub started: when, and whether
// it was sent, failed, may have arrived (unsure) or is held by the platform (held).
type Try struct {
	At     string `json:"at"`
	Result string `json:"result"`
}

// Untold is one message that did not leave, or may not have arrived: its project, the kinds of
// what it named, since when master has not been told (Since, its first try, which stays as tries
// follow), when it was last tried (At), how often, and why, in words cleaned of keys. Again is
// when the hub tries a failed one again; Held says the platform holds it for review.
type Untold struct {
	ID      int64    `json:"id"`
	Project string   `json:"project"`
	Kinds   []string `json:"kinds"`
	Since   string   `json:"since"`
	At      string   `json:"at"`
	Tries   int      `json:"tries"`
	Reason  string   `json:"reason"`
	Again   string   `json:"again"`
	Held    bool     `json:"held"`
}

// NotifyStatus is Notify's state as GET /v1/notify answers it and notify.changed carries it: the
// switch, the channel and whether it is ready (Missing names the setting that is not set, never a
// value; Why says another reason, such as a hub that reads no settings folder; State is the
// same in one line, as health says it), the last result since the hub started, and every failed
// or unsure message.
type NotifyStatus struct {
	Away    bool     `json:"away"`
	Since   string   `json:"since"`
	Channel string   `json:"channel"`
	Ready   bool     `json:"ready"`
	Missing string   `json:"missing"`
	Why     string   `json:"why"`
	State   string   `json:"state"`
	Last    *Try     `json:"last"`
	Failed  []Untold `json:"failed"`
	Unsure  []Untold `json:"unsure"`
}

// message is a row of the store's messages: one that failed, may have arrived or is held.
type message struct {
	id      int64
	project string
	keys    map[string]bool // what it named and still stands
	state   string          // failed | unsure | held
	tries   int
	reason  string
	since   string // its first try: since when master has not been told
	at      string // its last try
}

// Notifier gathers what is to be told, then tells master once per project.
type Notifier struct {
	After   time.Duration // how long an item to review and a Send not read gather
	Soon    time.Duration // how long a question gathers; never longer than After
	Channel Channel
	Log     func(format string, a ...any)

	// What the hub gives it at its start. Each may be nil for a notifier on its own: then the
	// switch is on, a message says counts, nothing is kept and nothing is told to the stream.
	inbox   func() map[string]string                               // key -> project of what stands to be told now
	away    func() bool                                            // the switch, read from the store
	follow  func() bool                                            // the same, and the notifier's own turned as it stands, in one step
	say     func(project string, keys []string) (string, []string) // the message, and the keys it names
	db      *sql.DB
	changed func() // Notify's state moved

	mu      sync.Mutex
	on      bool              // the switch as it was last turned
	pending map[string]pend   // arrived and not told
	told    map[string]string // key -> project
	msgs    []*message
	last    *Try
	timer   *time.Timer
	due     time.Time // when the armed timer fires
	firing  bool
	flush   bool               // the switch was turned on: everything that stands leaves at once
	halted  bool               // the hub is closing: nothing more is sent
	cancel  context.CancelFunc // gives up the send under way
	idle    chan struct{}      // closed when the send under way has ended
	gen     uint64
}

type pend struct {
	project string
	gen     uint64    // which arrival this is: a thing that left and came back is a new one
	hold    time.Time // from when it may start a message
}

// NewNotifier makes a notifier that gathers for after, and for a question for five seconds at
// most.
func NewNotifier(after time.Duration, ch Channel, log func(string, ...any)) *Notifier {
	if log == nil {
		log = func(string, ...any) {}
	}
	return &Notifier{After: after, Soon: notifySoon, Channel: ch, Log: log, on: true, pending: map[string]pend{}, told: map[string]string{}}
}

// State says whether Notify can send: "ready", "not ready: <NAME> not set" with the name of the
// first setting that is missing, or "not ready: <why>" for a channel that reads no settings at
// all. It never says a value.
func (n *Notifier) State() string {
	if c, ok := n.Channel.(interface{ Problem() string }); ok {
		if why := c.Problem(); why != "" {
			return "not ready: " + why
		}
	}
	if c, ok := n.Channel.(Checker); ok {
		if name := c.Missing(); name != "" {
			return "not ready: " + name + " not set"
		}
	}
	return "ready"
}

// delay is how long what a key names gathers before it may start a message.
func (n *Notifier) delay(key string) time.Duration {
	if kindOf(key) == "question" && n.Soon < n.After {
		return n.Soon
	}
	return n.After
}

// Added says a thing stands to be told. It leaves when its gathering ends, with everything else
// of its project that waits.
func (n *Notifier) Added(key, project string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if _, ok := n.told[key]; ok {
		return
	}
	p, ok := n.pending[key]
	if !ok {
		n.gen++
		p = pend{project, n.gen, time.Now().Add(n.delay(key))}
		n.pending[key] = p
	}
	n.armLocked(p.hold)
}

// armLocked makes the next look come at at the latest, unless a send is under way (the look
// after it sees what arrived meanwhile) or the switch is off (turning it on looks at once).
func (n *Notifier) armLocked(at time.Time) {
	if n.firing || !n.on || n.halted {
		return
	}
	if n.timer != nil {
		if !n.due.After(at) {
			return
		}
		n.timer.Stop()
	}
	n.due = at
	n.timer = time.AfterFunc(max(time.Until(at), 0), n.fire)
}

// rearmLocked arms the next look for the earliest thing that waits.
func (n *Notifier) rearmLocked() {
	var first time.Time
	for _, p := range n.pending {
		if first.IsZero() || p.hold.Before(first) {
			first = p.hold
		}
	}
	if !first.IsZero() {
		n.armLocked(first)
	}
}

// Removed says a thing no longer stands: told or not, it is forgotten, so that coming back is
// new. A message that named nothing else that stands is no longer listed.
func (n *Notifier) Removed(key string) {
	n.mu.Lock()
	delete(n.pending, key)
	if _, ok := n.told[key]; ok {
		delete(n.told, key)
		if n.db != nil {
			n.db.Exec(`DELETE FROM told WHERE key = ?`, key)
		}
	}
	moved := n.unnameLocked(func(k string) bool { return k == key })
	n.mu.Unlock()
	if moved {
		n.tell()
	}
}

// unnameLocked takes the keys gone holds out of the listed messages and drops each message that
// names nothing any more; it says whether one was dropped.
func (n *Notifier) unnameLocked(gone func(key string) bool) bool {
	moved := false
	kept := n.msgs[:0]
	for _, m := range n.msgs {
		for k := range m.keys {
			if gone(k) {
				delete(m.keys, k)
			}
		}
		if len(m.keys) > 0 {
			kept = append(kept, m)
			continue
		}
		moved = true
		if n.db != nil {
			n.db.Exec(`DELETE FROM messages WHERE id = ?`, m.id)
		}
	}
	n.msgs = kept
	return moved
}

// forgetProject forgets everything of a project: its store rows went with the project.
func (n *Notifier) forgetProject(project string) {
	n.mu.Lock()
	for k, p := range n.pending {
		if p.project == project {
			delete(n.pending, k)
		}
	}
	for k, p := range n.told {
		if p == project {
			delete(n.told, k)
		}
	}
	moved := false
	kept := n.msgs[:0]
	for _, m := range n.msgs {
		if m.project == project {
			moved = true
			continue
		}
		kept = append(kept, m)
	}
	n.msgs = kept
	n.mu.Unlock()
	if moved {
		n.tell()
	}
}

// setAway turns the notifier's switch as the hub's was turned. Turned on, everything that
// stands and was never told leaves at once.
func (n *Notifier) setAway(on bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.on == on {
		return
	}
	n.on = on
	if !on {
		return
	}
	if len(n.pending) > 0 {
		n.flush = true
		n.armLocked(time.Now())
	}
}

// halt stops the armed look and gives up the send under way: the hub is closing. It waits a
// moment for that send to end, so that what it came to is kept in the store.
func (n *Notifier) halt() {
	n.mu.Lock()
	if n.timer != nil {
		n.timer.Stop()
		n.timer = nil
	}
	n.halted = true
	if n.cancel != nil {
		n.cancel()
	}
	idle := n.idle
	n.mu.Unlock()
	if idle != nil {
		select {
		case <-idle:
		case <-time.After(3 * time.Second):
		}
	}
}

// tell says, outside every lock, that Notify's state moved.
func (n *Notifier) tell() {
	if n.changed != nil {
		go n.changed()
	}
}

// backoff is how long a message that failed tries times waits for its next try: twice as long
// each time, from After (a failing channel never spins: from 50 ms at least), half an hour at most.
func (n *Notifier) backoff(tries int) time.Duration {
	wait := max(n.After, 50*time.Millisecond)
	for i := 0; i < tries && wait < maxBackoff; i++ {
		wait *= 2
	}
	return min(wait, maxBackoff)
}

// failedLocked answers the listed failed message of a project, nil for none.
func (n *Notifier) failedLocked(project string) *message {
	for _, m := range n.msgs {
		if m.project == project && m.state == "failed" {
			return m
		}
	}
	return nil
}

// fire sends one message for each project that has something whose gathering ended, with
// everything of that project that waits and still stands.
func (n *Notifier) fire() {
	n.mu.Lock()
	n.timer = nil
	if n.firing || n.halted {
		n.mu.Unlock()
		return
	}
	n.firing = true
	idle := make(chan struct{})
	n.idle = idle
	flush := n.flush
	n.flush = false
	now := time.Now()
	dueSet := map[string]bool{}
	for _, p := range n.pending {
		if flush || !p.hold.After(now) {
			dueSet[p.project] = true
		}
	}
	n.mu.Unlock()
	moved := false
	defer func() {
		n.mu.Lock()
		n.firing = false
		n.idle = nil
		n.rearmLocked()
		n.mu.Unlock()
		close(idle)
		if moved {
			n.tell()
		}
	}()
	if n.inbox == nil || len(dueSet) == 0 {
		return
	}
	projects := make([]string, 0, len(dueSet))
	for p := range dueSet {
		projects = append(projects, p)
	}
	sort.Strings(projects)
	for _, p := range projects {
		// The switch is read again before each message: one turned off meanwhile sends nothing,
		// and nothing is counted as told.
		if n.follow != nil && !n.follow() {
			return
		}
		// What stands is read again just before each message: what left is not named, and a
		// project deleted meanwhile gets none.
		n.mu.Lock()
		snap := map[string]uint64{}
		for k, pd := range n.pending {
			if pd.project == p {
				snap[k] = pd.gen
			}
		}
		n.mu.Unlock()
		current := n.inbox()
		var keys []string
		n.mu.Lock()
		for k, gen := range snap {
			if current[k] == p {
				keys = append(keys, k)
			} else if cur, ok := n.pending[k]; ok && cur.gen == gen {
				delete(n.pending, k)
			}
		}
		n.mu.Unlock()
		if len(keys) == 0 {
			continue
		}
		sort.Strings(keys)
		text, named := Message(p, keys), keys
		if n.say != nil {
			text, named = n.say(p, keys)
		}
		if text == "" || len(named) == 0 {
			// Nothing of it can be said any more: it left between the two looks.
			n.mu.Lock()
			for _, k := range keys {
				if cur, ok := n.pending[k]; ok && cur.gen == snap[k] {
					delete(n.pending, k)
				}
			}
			n.mu.Unlock()
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		n.mu.Lock()
		if n.halted {
			n.mu.Unlock()
			cancel()
			return
		}
		n.cancel = cancel
		n.mu.Unlock()
		var err error
		if g, ok := n.Channel.(Gated); ok && n.away != nil {
			// Asked again just before the message leaves: the switch still on, and something of
			// what it names still standing (its project was not deleted meanwhile).
			err = g.SendGated(ctx, text, func() bool { return n.away() && n.stands(p, named) })
		} else {
			err = n.Channel.Send(ctx, text)
		}
		cancel()
		n.mu.Lock()
		n.cancel = nil
		n.mu.Unlock()
		if err != nil && heldBack(err) {
			// It never left: everything is as it was before this send.
			if n.follow != nil && !n.follow() {
				n.Log("notify %s: not sent, the away switch was turned off before it left", p)
				return
			}
			n.Log("notify %s: not sent, what it named left before it did", p)
			continue
		}
		moved = true
		n.record(p, keys, named, snap, err)
	}
}

// stands says whether something of what keys name still stands for the project.
func (n *Notifier) stands(project string, keys []string) bool {
	if n.inbox == nil {
		return true
	}
	current := n.inbox()
	for _, k := range keys {
		if current[k] == project {
			return true
		}
	}
	return false
}

// record notes how a send went. Sent, or one that may have arrived: what it named is told, and
// never sent again. Failed: everything of the project waits for the next try.
func (n *Notifier) record(project string, keys, named []string, snap map[string]uint64, err error) {
	at := now()
	result, reason := "sent", ""
	switch {
	case err == nil:
	case heldForReview(err):
		result, reason = "held", cleanReason(err.Error())
	case mayHaveArrived(err):
		result, reason = "unsure", cleanReason(err.Error())
	default:
		result, reason = "failed", cleanReason(err.Error())
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.last = &Try{At: at, Result: result}
	// Only what is still the same arrival counts: a thing that left during the send is forgotten,
	// and comes back as new.
	same := func(k string) bool {
		cur, ok := n.pending[k]
		return ok && cur.gen == snap[k]
	}
	failed := n.failedLocked(project)
	if result == "failed" {
		tries := 1
		if failed != nil {
			tries = failed.tries + 1
		}
		live := map[string]bool{}
		hold := time.Now().Add(n.backoff(tries))
		for _, k := range keys {
			if same(k) {
				live[k] = true
				p := n.pending[k]
				p.hold = hold
				n.pending[k] = p
			}
		}
		n.Log("notify %s: %s not sent (try %d), tried again later: %s", project, n.Channel.Name(), tries, reason)
		if len(live) == 0 {
			return // everything it named left during the send
		}
		if failed == nil {
			failed = &message{project: project, state: "failed", since: at}
			n.msgs = append(n.msgs, failed)
		}
		failed.keys, failed.tries, failed.reason, failed.at = live, tries, reason, at
		n.keepLocked(failed)
		return
	}
	// It left, or may have: the failed message of the project is no longer one.
	since := at
	if failed != nil {
		since = failed.since
		n.dropLocked(failed)
	}
	live := map[string]bool{}
	for _, k := range named {
		if same(k) {
			delete(n.pending, k)
			n.told[k] = project
			live[k] = true
			if n.db != nil {
				n.db.Exec(`INSERT OR REPLACE INTO told (key, project, at) VALUES (?, ?, ?)`, k, project, at)
			}
		}
	}
	// What it did not name follows in a message of its own.
	hold := time.Now()
	for _, k := range keys {
		if cur, ok := n.pending[k]; ok && cur.gen == snap[k] {
			cur.hold = hold.Add(n.delay(k))
			n.pending[k] = cur
		}
	}
	if result == "sent" {
		n.Log("notify %s: sent through %s", project, n.Channel.Name())
		return
	}
	n.Log("notify %s: %s through %s, never sent again: %s", project, result, n.Channel.Name(), reason)
	if len(live) == 0 {
		return
	}
	m := &message{project: project, keys: live, state: result, tries: 1, reason: reason, since: since, at: at}
	n.msgs = append(n.msgs, m)
	n.keepLocked(m)
}

// keepLocked writes a listed message to the store.
func (n *Notifier) keepLocked(m *message) {
	if n.db == nil {
		return
	}
	keys := make([]string, 0, len(m.keys))
	for k := range m.keys {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	raw, _ := json.Marshal(keys)
	if m.id != 0 {
		n.db.Exec(`UPDATE messages SET keys = ?, state = ?, tries = ?, reason = ?, at = ? WHERE id = ?`, string(raw), m.state, m.tries, m.reason, m.at, m.id)
		return
	}
	if res, err := n.db.Exec(`INSERT INTO messages (project, keys, state, tries, reason, since, at) VALUES (?, ?, ?, ?, ?, ?, ?)`, m.project, string(raw), m.state, m.tries, m.reason, m.since, m.at); err == nil {
		m.id, _ = res.LastInsertId()
	}
}

// dropLocked takes a message off the list and out of the store.
func (n *Notifier) dropLocked(m *message) {
	for i, x := range n.msgs {
		if x == m {
			n.msgs = append(n.msgs[:i], n.msgs[i+1:]...)
			break
		}
	}
	if n.db != nil && m.id != 0 {
		n.db.Exec(`DELETE FROM messages WHERE id = ?`, m.id)
	}
}

// load reads what the store keeps of Notify and brings it in line with what stands now: what was
// told and left while the hub was down is forgotten (it comes back as new), and a listed
// message that names nothing that stands is dropped.
func (n *Notifier) load(db *sql.DB, on bool, current map[string]string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.db, n.on = db, on
	var gone []string
	if rows, err := db.Query(`SELECT key, project FROM told`); err == nil {
		for rows.Next() {
			var k, p string
			rows.Scan(&k, &p)
			if current[k] == p {
				n.told[k] = p
			} else {
				gone = append(gone, k)
			}
		}
		rows.Close()
	}
	for _, k := range gone {
		db.Exec(`DELETE FROM told WHERE key = ?`, k)
	}
	var stale []int64
	if rows, err := db.Query(`SELECT id, project, keys, state, tries, reason, since, at FROM messages ORDER BY id`); err == nil {
		for rows.Next() {
			m := &message{keys: map[string]bool{}}
			var raw string
			rows.Scan(&m.id, &m.project, &raw, &m.state, &m.tries, &m.reason, &m.since, &m.at)
			var keys []string
			json.Unmarshal([]byte(raw), &keys)
			for _, k := range keys {
				if current[k] == m.project {
					m.keys[k] = true
				}
			}
			if len(m.keys) == 0 {
				stale = append(stale, m.id)
				continue
			}
			n.msgs = append(n.msgs, m)
		}
		rows.Close()
	}
	for _, id := range stale {
		db.Exec(`DELETE FROM messages WHERE id = ?`, id)
	}
}

// status answers the channel's part of Notify's state: the hub adds the switch.
func (n *Notifier) status() NotifyStatus {
	st := NotifyStatus{Failed: []Untold{}, Unsure: []Untold{}}
	if n.Channel != nil {
		st.Channel = n.Channel.Name()
	}
	st.State = n.State()
	st.Ready = st.State == "ready"
	if c, ok := n.Channel.(Checker); ok {
		st.Missing = c.Missing()
	}
	if c, ok := n.Channel.(interface{ Problem() string }); ok {
		st.Why = c.Problem()
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.last != nil {
		last := *n.last
		st.Last = &last
	}
	for _, m := range n.msgs {
		u := Untold{ID: m.id, Project: m.project, Kinds: kindsOf(m.keys), Since: m.since, At: m.at, Tries: m.tries, Reason: m.reason, Held: m.state == "held"}
		if m.state != "failed" {
			st.Unsure = append(st.Unsure, u)
			continue
		}
		if n.on {
			var again time.Time
			for k, p := range n.pending {
				if m.keys[k] && (again.IsZero() || p.hold.Before(again)) {
					again = p.hold
				}
			}
			if !again.IsZero() {
				u.Again = again.UTC().Format(storeTime)
			}
		}
		st.Failed = append(st.Failed, u)
	}
	return st
}

// kindsOf answers the kind of each thing keys name, one per thing, in the order a message names
// them: two questions and an item are question, question, review.
func kindsOf(keys map[string]bool) []string {
	count := map[string]int{}
	for k := range keys {
		count[kindOf(k)]++
	}
	out := []string{}
	for _, kind := range NotifyKinds {
		for i := 0; i < count[kind]; i++ {
			out = append(out, kind)
		}
	}
	return out
}

// cleanReason makes a send's error one line of at most MaxReason characters. The channel took its
// own values out already.
func cleanReason(s string) string {
	return oneLine(s, MaxReason)
}

// oneLine makes s one line: control and format characters become spaces, runs of white space one
// space, and it is cut to max characters.
func oneLine(s string, max int) string {
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "?")
	}
	var b strings.Builder
	space := false
	n := 0
	for _, r := range s {
		if unicode.IsSpace(r) || unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			space = true
			continue
		}
		if space && b.Len() > 0 {
			if n++; n > max {
				break
			}
			b.WriteByte(' ')
		}
		space = false
		if n++; n > max {
			break
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Message is what a message says when the hub cannot name what waits: how many of each kind.
func Message(project string, keys []string) string {
	count := map[string]int{}
	for _, k := range keys {
		count[kindOf(k)]++
	}
	var parts []string
	say := func(kind, one, many string) {
		switch n := count[kind]; {
		case n == 1:
			parts = append(parts, "1 "+one)
		case n > 1:
			parts = append(parts, fmt.Sprintf("%d %s", n, many))
		}
	}
	say("review", "item needs review", "items need review")
	say("question", "question", "questions")
	say("not_picked_up", "Send not read", "Sends not read")
	return project + ": " + strings.Join(parts, ", ")
}
