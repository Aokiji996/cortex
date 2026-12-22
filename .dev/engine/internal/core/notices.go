package core

// Notices: what needs master besides items and questions. Here the kind done, things done, said by
// a worktree's holder that has finished what it was asked, taken only while nothing of its
// worktree waits for master. It stands in the inbox until master presses "I know". Notify does
// not send it.

import (
	"database/sql"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// MaxDoneText is the longest a holder's words of things done are, in characters.
const MaxDoneText = 1000

// Notice is one notice of a worktree. Kind is done (things done: Agent is the type of the holder
// that said it, Text its words) or not_picked_up (what master sent and the holder has not read:
// Agent is the holder's type, empty when nobody holds the worktree, Text why). Known is when
// master pressed "I know"; Settled when it no longer stands.
type Notice struct {
	ID       int64  `json:"id"`
	Project  string `json:"project"`
	Worktree string `json:"worktree"`
	Kind     string `json:"kind"`
	Agent    string `json:"agent"`
	Text     string `json:"text"`
	At       string `json:"at"`
	Settled  string `json:"settled,omitempty"`
	Known    string `json:"known,omitempty"`
}

func (e *Engine) noticesLocked(where string, args ...any) ([]Notice, error) {
	rows, err := e.db.Query(`SELECT id, project, worktree, kind, agent, text, at, settled, known FROM notices `+where+` ORDER BY id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Notice{}
	for rows.Next() {
		var n Notice
		if err := rows.Scan(&n.ID, &n.Project, &n.Worktree, &n.Kind, &n.Agent, &n.Text, &n.At, &n.Settled, &n.Known); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (e *Engine) noticeLocked(id int64) (*Notice, error) {
	ns, err := e.noticesLocked(`WHERE id = ?`, id)
	if err != nil {
		return nil, err
	}
	if len(ns) == 0 {
		return nil, notFound("no notice %d", id)
	}
	return &ns[0], nil
}

// doneText checks a holder's words of things done: one or two lines, 1 to MaxDoneText characters,
// with no control character but the line break.
func doneText(text string) (string, error) {
	text = strings.TrimSpace(strings.ReplaceAll(text, "\r\n", "\n"))
	bad := text == "" || !utf8.ValidString(text) || utf8.RuneCountInString(text) > MaxDoneText || strings.Count(text, "\n") > 1
	for _, r := range text {
		if r != '\n' && unicode.IsControl(r) {
			bad = true
		}
	}
	if bad {
		return "", invalid("text says what was done in one or two lines, 1 to %d characters", MaxDoneText)
	}
	return text, nil
}

// Done is a holder's word that it has finished what it was asked, with one or two lines of what
// was done. It is refused while anything of its worktree waits for master: an item in review,
// marked or not, or a question not answered. A notice "things done" then enters the inbox, in
// place of one of that worktree, and stays until master presses "I know". Notify does not send it.
func (e *Engine) Done(agentID, text string) (*Notice, error) {
	text, err := doneText(text)
	if err != nil {
		return nil, err
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	a, _, err := e.agentLocked(agentID)
	if err != nil {
		return nil, err
	}
	e.sweepLocked(a.Project, true)
	var items, questions int
	if err := e.db.QueryRow(`SELECT count(*) FROM reviews WHERE project = ? AND worktree = ? AND state = 'needs_review'`, a.Project, a.Worktree).Scan(&items); err != nil {
		return nil, err
	}
	if err := e.db.QueryRow(`SELECT count(*) FROM questions WHERE project = ? AND worktree = ? AND answer = ''`, a.Project, a.Worktree).Scan(&questions); err != nil {
		return nil, err
	}
	if items > 0 || questions > 0 {
		var waits []string
		if items > 0 {
			waits = append(waits, plural(items, "item", "items")+" in review")
		}
		if questions > 0 {
			waits = append(waits, plural(questions, "question", "questions")+" not answered")
		}
		return nil, conflict("things are not done while %s/%s waits for master: %s", a.Project, a.Worktree, strings.Join(waits, ", "))
	}
	var id int64
	err = e.tx(func(tx *sql.Tx) error {
		// One standing per worktree: this one takes the place of one master has not known yet, and
		// of those master knew.
		if _, err := tx.Exec(`DELETE FROM notices WHERE project = ? AND worktree = ? AND kind = 'done'`, a.Project, a.Worktree); err != nil {
			return err
		}
		res, err := tx.Exec(`INSERT INTO notices (project, worktree, kind, agent, text, at) VALUES (?, ?, 'done', ?, ?, ?)`, a.Project, a.Worktree, a.Client, text, now())
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return nil, err
	}
	n, err := e.noticeLocked(id)
	if err != nil {
		return nil, err
	}
	e.emit("notices.changed", map[string]any{"project": a.Project})
	e.emit("inbox.changed", map[string]any{"project": a.Project})
	return n, nil
}

// Known is master's "I know" on a notice: it leaves the inbox. A notice master knew already is
// answered as it is.
func (e *Engine) Known(id int64) (*Notice, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	n, err := e.noticeLocked(id)
	if err != nil {
		return nil, err
	}
	if n.Kind != "done" {
		return nil, invalid("notice %d is no notice of things done: what master sent and was not read is settled by its holder's read", id)
	}
	if n.Known != "" {
		return n, nil
	}
	if _, err := e.db.Exec(`UPDATE notices SET known = ? WHERE id = ? AND known = ''`, now(), id); err != nil {
		return nil, err
	}
	if n, err = e.noticeLocked(id); err != nil {
		return nil, err
	}
	e.emit("notices.changed", map[string]any{"project": n.Project})
	e.emit("inbox.changed", map[string]any{"project": n.Project})
	return n, nil
}

// ParseNoticeID reads a notice's id as a request names it; not found for anything else.
func ParseNoticeID(s string) (int64, error) {
	var id int64
	if _, err := fmt.Sscanf(s, "%d", &id); err != nil || fmt.Sprint(id) != s || id <= 0 {
		return 0, notFound("no notice %s", s)
	}
	return id, nil
}

// plural says n of a thing.
func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}
