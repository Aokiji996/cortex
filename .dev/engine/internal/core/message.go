package core

// What a message of Notify says: plain text, at most MaxMessage characters, one line per thing
// that waits (the items to review share one), each starting with the project, in this order:
// questions with their own words and options, the items to review, what master sent that was not
// read. Whole things are named while they fit; then the last line says how many more follow, and
// only what is named is told. Every name and quoted word is one line, without control or invisible
// characters, and cleaned of keys. No message holds an address of the hub, a command or a
// file's content.

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"hub/internal/scrub"
)

// MaxMessage is the longest a message is, in characters.
const MaxMessage = 700

// The longest a question's words, an option's label and a name are in a message, in characters.
const (
	maxSaidQuestion = 300
	maxSaidLabel    = 60
	maxSaidName     = 160
)

// said is the one way a name, or words of master's or an agent's, enter a message: control and
// invisible characters dropped, made one line, cleaned of keys, then cut, so that no part of a key
// is left by the cut, nothing forges a line of its own and nothing reads other than it is.
func said(s string, most int) string {
	s = strings.Map(func(r rune) rune {
		if (unicode.IsControl(r) && !unicode.IsSpace(r)) || showsNothing(r) {
			return -1
		}
		return r
	}, strings.ToValidUTF8(s, "?"))
	return clip(scrub.Line(strings.Join(strings.Fields(s), " ")), most)
}

// showsNothing says whether a character shows nothing: a format character (zero-width ones, a
// direction override, the byte-order mark) or a filler that renders blank.
func showsNothing(r rune) bool {
	switch r {
	case 0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800:
		return true
	}
	return unicode.Is(unicode.Cf, r)
}

// clip cuts s to most characters, the last one an ellipsis when it was cut.
func clip(s string, most int) string {
	if utf8.RuneCountInString(s) <= most {
		return s
	}
	r := []rune(s)
	return string(r[:max(most-1, 0)]) + "…"
}

// clock says a moment of the store as master's own clock reads it.
func clock(at string) string {
	t, err := time.Parse(storeTime, at)
	if err != nil {
		return at
	}
	return t.Local().Format("15:04")
}

// waits is one thing a message names: its key, and its own line (text), or for an item to review
// its name, which shares the review line.
type waits struct {
	key, text, name string
}

// say builds a project's message for the things keys name that still stand, and answers the keys
// it names. Nothing to say answers "".
func (e *Engine) say(project string, keys []string) (string, []string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return "", nil
	}
	return e.sayLocked(project, keys)
}

func (e *Engine) sayLocked(project string, keys []string) (string, []string) {
	ids := map[string][]int64{}
	var items []string
	for _, k := range keys {
		kind := kindOf(k)
		if kind == "review" {
			if item, ok := strings.CutPrefix(k, itemKey(project, "")); ok {
				items = append(items, item)
			}
			continue
		}
		if id, err := strconv.ParseInt(k[2:], 10, 64); err == nil {
			ids[kind] = append(ids[kind], id)
		}
	}
	for _, list := range ids {
		sort.Slice(list, func(i, j int) bool { return list[i] < list[j] })
	}
	var things []waits
	for _, id := range ids["question"] {
		q, err := e.questionLocked(id)
		if err != nil || q.Project != project || q.Answer != nil {
			continue
		}
		var opts []string
		for _, o := range q.Options {
			opts = append(opts, o.Key+" "+said(o.Label, maxSaidLabel))
		}
		things = append(things, waits{key: questionKey(id), text: fmt.Sprintf("%s asks: %s %s", said(q.By, maxSaidName), said(q.Question, maxSaidQuestion), strings.Join(opts, " · "))})
	}
	notice := func(id int64, kind string) *Notice {
		n, err := e.noticeLocked(id)
		if err != nil || n.Project != project || n.Kind != kind || n.Settled != "" {
			return nil
		}
		return n
	}
	// The items to review, the one that waits longest first.
	if len(items) > 0 {
		type row struct{ item, at string }
		var rows []row
		for _, item := range items {
			var at, state string
			if e.db.QueryRow(`SELECT at, state FROM reviews WHERE project = ? AND item = ?`, project, item).Scan(&at, &state) == nil && state == "needs_review" {
				rows = append(rows, row{item, at})
			}
		}
		sort.Slice(rows, func(i, j int) bool {
			if rows[i].at != rows[j].at {
				return rows[i].at < rows[j].at
			}
			return rows[i].item < rows[j].item
		})
		for _, r := range rows {
			things = append(things, waits{key: itemKey(project, r.item), name: said(r.item, maxSaidName)})
		}
	}
	for _, id := range ids["not_picked_up"] {
		if n := notice(id, "not_picked_up"); n != nil && n.Text != "" {
			things = append(things, waits{key: pickupKey(id), text: fmt.Sprintf("what you sent for %s at %s is not read: %s",
				said(n.Worktree, maxSaidName), clock(n.At), said(n.Text, maxSaidName))})
		}
	}
	return compose(said(project, maxSaidName), things)
}

// compose puts the things into one message of at most MaxMessage characters and answers the keys
// of those it names.
func compose(project string, things []waits) (string, []string) {
	if len(things) == 0 {
		return "", nil
	}
	head := project + " · "
	var lines, named []string
	review := false // the last line lists items to review
	size := func(ls []string) int { return utf8.RuneCountInString(strings.Join(ls, "\n")) }
	for i, th := range things {
		next := append([]string{}, lines...)
		switch {
		case th.name != "" && review:
			next[len(next)-1] += ", " + th.name
		case th.name != "":
			next = append(next, head+"to review: "+th.name)
		default:
			next = append(next, head+th.text)
		}
		// Room is kept for the words that say how many more follow, while more do.
		tail := 0
		if left := len(things) - i - 1; left > 0 {
			tail = utf8.RuneCountInString(more(left))
		}
		if size(next)+tail > MaxMessage {
			if len(named) > 0 {
				break
			}
			// The first thing is always named, cut to what fits.
			next[0] = clip(next[0], MaxMessage-tail)
		}
		lines, named, review = next, append(named, th.key), th.name != ""
	}
	if left := len(things) - len(named); left > 0 {
		lines[len(lines)-1] += more(left)
	}
	return strings.Join(lines, "\n"), named
}

// more says how many more things follow in a later message.
func more(n int) string {
	if n == 1 {
		return " · 1 more follows"
	}
	return fmt.Sprintf(" · %d more follow", n)
}
