package core

// Master's Send, master's approvals and the note an approval may carry. Nothing master gives
// reaches an agent until master's Send: an approval is recorded at once and held, and comments
// live in the page and VS Code until the Send that carries them.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"hub/internal/gitx"
)

// CommentIn is one comment of master's, as it is given: its kind, where it points and its words.
type CommentIn struct {
	Kind   string          `json:"kind"`
	Anchor json.RawMessage `json:"anchor"`
	Text   string          `json:"text"`
}

// CommentKinds are the kinds of a comment, each with the words an empty text is kept as.
var CommentKinds = map[string]string{"comment": "rejected", "explain": "Explain this passage", "approve": "Approve"}

// MaxRound is the most comments one round holds, and the most items one Send or one approval of
// many names.
const MaxRound = 200

// MaxNote is the longest note an approval takes, in characters.
const MaxNote = 2000

// RoundIn is master's round of comments on one item, as it is given: the item, the hash of the
// file as master was shown it, and the comments.
type RoundIn struct {
	Item     string      `json:"item"`
	Hash     string      `json:"hash"`
	Comments []CommentIn `json:"comments"`
}

// AnswerIn is master's answer to a question, as a Send carries it.
type AnswerIn struct {
	Question int64    `json:"question"`
	Options  []string `json:"options"`
	Text     string   `json:"text"`
}

// SendIn is master's Send as it is given: rounds of comments, answers, and, from VS Code, the
// worktree whose comments and approvals it carries alone.
type SendIn struct {
	Rounds   []RoundIn  `json:"rounds"`
	Answers  []AnswerIn `json:"answers"`
	Worktree string     `json:"worktree"`
}

// SendResult is what a Send answers: the items and questions it carried, and how many comments,
// approvals and answers.
type SendResult struct {
	Items     []Item     `json:"items"`
	Questions []Question `json:"questions"`
	Comments  int        `json:"comments"`
	Approvals int        `json:"approvals"`
	Answers   int        `json:"answers"`
}

// Comment is master's comment on an item, as a Send of that comment alone. An empty text is a
// quick reject.
func (e *Engine) Comment(project, item string, anchor json.RawMessage, text, hash string) (*Item, error) {
	return e.Comments(project, item, hash, []CommentIn{{Anchor: anchor, Text: text}})
}

// Comments is a round of master's comments on an item, each checked as a single comment is, sent
// as master's Send: the approvals of the project not yet sent go with it.
func (e *Engine) Comments(project, item, hash string, round []CommentIn) (*Item, error) {
	if n := len(round); n == 0 {
		// One item's round answers its own faults before the project is looked up, as it always has.
		return nil, invalid("a round of comments holds at least one comment")
	} else if n > MaxRound {
		return nil, invalid("a round of comments holds at most %d; this one holds %d", MaxRound, n)
	}
	_, items, err := e.send(project, SendIn{Rounds: []RoundIn{{Item: item, Hash: hash, Comments: round}}}, false)
	if err != nil {
		return nil, err
	}
	return &items[0], nil
}

// Rounds is master's feedback over several items at once, sent as master's Send: a round of
// comments for each, and every approval of the project not yet sent. A refusal names the item it
// is about ("src/loss.py: changed since it was shown").
func (e *Engine) Rounds(project string, rounds []RoundIn) ([]Item, error) {
	if len(rounds) == 0 {
		return nil, invalid("rounds holds at least one item's round of comments")
	}
	_, items, err := e.send(project, SendIn{Rounds: rounds}, true)
	return items, err
}

// Send is master's Send: the rounds of comments, the answers, and every approval of the project
// not yet sent (with Worktree, those of that worktree alone), written in one transaction or not
// at all. What it carries is unread by the holder of each worktree it is about until that
// holder's read.
func (e *Engine) Send(project string, in SendIn) (*SendResult, error) {
	r, _, err := e.send(project, in, true)
	return r, err
}

// checked is a round that passed its checks, ready to be written.
type checked struct {
	item, wt              string
	kinds, anchors, texts []string
	sources               []string // for a comment on a region of a document's PDF, where it lies in the sources
	hash                  string   // the hash master was shown: what master decided on
	evidence              string   // the kind of an evidence item the round makes; "" for none
}

// heldRow is an approval that waits for master's Send.
type heldRow struct {
	item, kind, base, note, decided string
}

// shown refuses a round or an approval of an item whose file is no longer what master was shown.
// A deletion is shown as "gone"; deletion says the item is one now (a file gone for less than the
// grace is not). named puts the item in front of the refusal, once, as a Send over several items
// says it.
func shown(pl *place, item, hash string, named, deletion bool) error {
	if pl.side == "outer" {
		return nil
	}
	moved := func() error {
		if named {
			return changed("%s: changed since it was shown: look at it again", item)
		}
		return changed("%s changed since it was shown: look at it again", pl.item)
	}
	if hash == goneHash && watchedPlace(pl) {
		if deletion {
			return nil
		}
		return moved()
	}
	if named && hash != "" {
		if _, cur, err := pl.read(); err != nil {
			if watchedPlace(pl) && fileGone(pl) {
				return moved()
			}
			return err
		} else if cur != hash {
			return moved()
		}
		return nil
	}
	if _, err := sameAsShown(pl, hash); err != nil {
		if hash != "" && watchedPlace(pl) && fileGone(pl) {
			return moved()
		}
		return err
	}
	return nil
}

// evidenceItemLocked answers the item master's comments on an evidence file make: a file of an
// evidence folder of a worktree, of a kind that is reviewed. nil for anything else.
func (e *Engine) evidenceItemLocked(p *Project, item string) (*Item, *place) {
	pl, err := e.placeLocked(p, item, false)
	if err != nil || !isEvidence(pl) {
		return nil, nil
	}
	content, _, err := pl.read()
	if err != nil {
		return nil, nil
	}
	kind := fileKind(pl.side == "docs", pl.rel, content)
	if kind == "" {
		return nil, nil
	}
	if n, _ := e.rowCountLocked(p.ID, pl.item); n > 0 {
		return nil, nil
	}
	return &Item{Project: p.ID, Item: pl.item, Worktree: pl.wt, Kind: kind, State: "evidence"}, pl
}

// rowCountLocked counts the rows of an item: 0 or 1.
func (e *Engine) rowCountLocked(project, item string) (int, error) {
	var n int
	err := e.db.QueryRow(`SELECT count(*) FROM reviews WHERE project = ? AND item = ?`, project, item).Scan(&n)
	return n, err
}

// send writes a Send. named says that refusals name the item they are about (a Send over several
// items); without it one item's refusals read as they always have. It answers the Send's result
// and, in the order sent, the items its rounds commented on.
func (e *Engine) send(project string, in SendIn, named bool) (*SendResult, []Item, error) {
	if len(in.Rounds) > MaxRound {
		return nil, nil, invalid("rounds holds at most %d items; this one holds %d", MaxRound, len(in.Rounds))
	}
	if len(in.Answers) > MaxRound {
		return nil, nil, invalid("answers holds at most %d; this one holds %d", MaxRound, len(in.Answers))
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return nil, nil, err
	}
	if in.Worktree != "" {
		if _, err := e.worktreeLocked(p, in.Worktree); err != nil {
			return nil, nil, err
		}
	}
	// who prefixes a refusal with the item it is about, when several items are sent.
	who := func(item string, err error) error {
		var ie *Error
		if !named || !errors.As(err, &ie) || strings.HasPrefix(ie.Message, item+" ") || strings.HasPrefix(ie.Message, item+":") {
			return err
		}
		return &Error{Status: ie.Status, Code: ie.Code, Message: item + ": " + ie.Message}
	}
	all := make([]checked, len(in.Rounds))
	seen := map[string]bool{}
	for r, rd := range in.Rounds {
		round := rd.Comments
		if len(round) == 0 {
			return nil, nil, who(rd.Item, invalid("a round of comments holds at least one comment"))
		}
		if len(round) > MaxRound {
			return nil, nil, who(rd.Item, invalid("a round of comments holds at most %d; this one holds %d", MaxRound, len(round)))
		}
		it, pl, err := e.findRow(p, rd.Item, "")
		evidence := ""
		var spl *place // a source of a paper not in review, whose round goes to the paper's PDF
		if err != nil {
			// Master's comments on evidence make its item, in state evidence.
			if it, pl = e.evidenceItemLocked(p, rd.Item); it != nil {
				evidence = it.Kind
			} else {
				// Master's comments on a passage of a paper's source that is not in review go to the
				// paper's PDF, beside its own comments (*A comment on a paper's source*).
				var perr error
				if it, pl, _, spl, perr = e.paperOfSourceLocked(p, rd.Item); perr != nil {
					return nil, nil, who(rd.Item, perr)
				} else if it == nil {
					return nil, nil, who(rd.Item, err)
				}
			}
		}
		named1 := it.Item // what the round is on: the item, or the source taken to its paper
		if spl != nil {
			named1 = spl.item
		}
		if seen[named1] {
			return nil, nil, who(rd.Item, invalid("named twice: send all of an item's comments in one round"))
		}
		seen[named1] = true
		if in.Worktree != "" && it.Worktree != in.Worktree {
			return nil, nil, who(named1, invalid("is no item of worktree %s: a Send of one worktree carries that worktree's comments alone", in.Worktree))
		}
		if spl != nil {
			// The source is what master was shown: its hash is checked as any passage's.
			if err := shown(spl, spl.item, rd.Hash, named, false); err != nil {
				return nil, nil, who(spl.item, err)
			}
		} else if err := shown(pl, it.Item, rd.Hash, named, e.deletionLocked(p, pl, it)); err != nil {
			return nil, nil, who(it.Item, err)
		}
		c := checked{item: it.Item, wt: it.Worktree, kinds: make([]string, len(round)), anchors: make([]string, len(round)), texts: make([]string, len(round)),
			sources: make([]string, len(round)), hash: rd.Hash, evidence: evidence}
		// A comment on a region of a document's PDF is found in the document's sources: on the PDF
		// master was shown, or, beside a LaTeX source, on the PDF there now.
		doc, pdf := "", ""
		if it.Kind == "pdf" || it.Kind == "latex" {
			doc, pdf = e.commentPaperLocked(p, it, pl)
			if it.Kind == "pdf" && spl == nil {
				pdf = rd.Hash
			}
		}
		if spl != nil {
			// master decided while the PDF was as it is now
			c.hash = pdf
		}
		if pl.side == "outer" {
			c.hash = ""
		}
		for i, cm := range round {
			which := ""
			if len(round) > 1 {
				which = fmt.Sprintf("comment %d: ", i+1)
			}
			kind := strings.TrimSpace(cm.Kind)
			if kind == "" {
				kind = "comment"
			}
			empty, ok := CommentKinds[kind]
			if !ok {
				return nil, nil, who(it.Item, invalid("%skind is comment, explain or approve", which))
			}
			a := strings.TrimSpace(string(cm.Anchor))
			if a == "null" {
				a = ""
			}
			if a != "" {
				var obj map[string]any
				if json.Unmarshal([]byte(a), &obj) != nil {
					return nil, nil, who(it.Item, invalid("%sanchor is a JSON object", which))
				}
				if it.Kind == "outer" {
					return nil, nil, who(it.Item, invalid("%sa comment on an outer thing is on the whole thing: no anchor", which))
				}
			} else if kind != "comment" {
				return nil, nil, who(it.Item, invalid("%san %s is on a passage: give its anchor", which, kind))
			}
			// An anchor that names a file of the paper's sources: on a document's PDF only, its place
			// said by master. A round on a source names its file in each anchor.
			var src *Source
			var serr error
			switch {
			case spl != nil && a == "":
				serr = invalid("a comment on a source that is not in review is on a passage of it: give its lines (a comment on the whole paper is on its PDF, %s)", it.Item)
			case spl != nil:
				a, serr = withFile(a, spl.rel)
			}
			if serr == nil && doc != "" && it.Kind == "pdf" {
				src, serr = sourceCommentLocked(pl, doc, a)
			} else if serr == nil {
				if sp, perr := readSourcePassage(a); perr != nil || sp.named {
					serr = invalid("anchor.file names a source of a paper: only a comment on a paper's PDF names one")
				}
			}
			if serr != nil {
				on := it.Item
				if spl != nil {
					on = spl.item
				}
				var ie *Error
				if errors.As(serr, &ie) {
					serr = &Error{Status: ie.Status, Code: ie.Code, Message: which + ie.Message}
				}
				return nil, nil, who(on, serr)
			}
			c.kinds[i], c.anchors[i], c.texts[i] = kind, a, strings.TrimSpace(cm.Text)
			switch {
			case src != nil:
				c.sources[i] = sourceJSON(src)
			case doc != "":
				c.sources[i] = sourceJSON(e.sourceLocked(p, pl, doc, a, pdf))
			}
			if c.texts[i] == "" {
				c.texts[i] = empty
			}
		}
		all[r] = c
	}
	// The answers: questions of this project, not answered, each once, each fitting its question.
	answers := make([]string, len(in.Answers))
	asked := map[int64]bool{}
	for i, an := range in.Answers {
		q, err := e.questionLocked(an.Question)
		if err != nil {
			return nil, nil, err
		}
		if q.Project != p.ID {
			return nil, nil, notFound("question %d is of %s, not %s", q.ID, q.Project, p.ID)
		}
		if asked[q.ID] {
			return nil, nil, invalid("question %d: named twice: send one answer to a question", q.ID)
		}
		asked[q.ID] = true
		if in.Worktree != "" && q.Worktree != in.Worktree {
			return nil, nil, invalid("question %d: was asked from worktree %s, not %s: a Send of one worktree carries that worktree's answers alone", q.ID, q.Worktree, in.Worktree)
		}
		if q.Answer != nil {
			return nil, nil, conflict("question %d: answered already", q.ID)
		}
		ans, err := checkAnswer(q, an.Options, an.Text)
		if err != nil {
			var ie *Error
			if errors.As(err, &ie) && !strings.HasPrefix(ie.Message, fmt.Sprintf("question %d ", q.ID)) {
				return nil, nil, &Error{Status: ie.Status, Code: ie.Code, Message: fmt.Sprintf("question %d: %s", q.ID, ie.Message)}
			}
			return nil, nil, err
		}
		b, _ := json.Marshal(ans)
		answers[i] = string(b)
	}
	// The approvals it carries: every one of the project held, or with a worktree those of it.
	where, args := `WHERE project = ? AND held = 1`, []any{p.ID}
	if in.Worktree != "" {
		where, args = where+` AND worktree = ?`, append(args, in.Worktree)
	}
	held, err := e.heldLocked(where, args...)
	if err != nil {
		return nil, nil, err
	}
	if len(all) == 0 && len(answers) == 0 && len(held) == 0 {
		if in.Worktree != "" {
			return nil, nil, invalid("nothing of worktree %s waits to be sent in %s", in.Worktree, p.ID)
		}
		return nil, nil, invalid("nothing waits to be sent in %s", p.ID)
	}
	// What follows an approval before the Send replaces it: a file that is no longer what master
	// approved (and holds no note) is put in review again, and the approval is never told. A file
	// that cannot be read now stays held: the sweep takes it when it stays gone.
	var release, replace []string
	for _, h := range held {
		if Kinds[h.kind] == "outer" || h.note != "" {
			release = append(release, h.item)
			continue
		}
		pl, err := e.resolveLocked(p, h.item, h.kind)
		if err != nil {
			continue
		}
		if h.base == "" && h.decided == goneHash {
			// An approved deletion: told while the file stays gone.
			if fileGone(pl) {
				release = append(release, h.item)
			} else {
				replace = append(replace, h.item)
			}
			continue
		}
		_, cur, err := pl.read()
		if err != nil {
			continue
		}
		if cur == h.base {
			release = append(release, h.item)
		} else {
			replace = append(replace, h.item)
		}
	}
	at := now()
	nComments := 0
	err = e.tx(func(tx *sql.Tx) error {
		for _, c := range all {
			if c.evidence != "" {
				if _, err := tx.Exec(`INSERT INTO reviews (project, item, worktree, kind, state, "by", at) VALUES (?, ?, ?, ?, 'evidence', '', ?)`, p.ID, c.item, c.wt, c.evidence, at); err != nil {
					return err
				}
			}
			for i := range c.anchors {
				if _, err := tx.Exec(`INSERT INTO comments (project, item, kind, anchor, text, at, source) VALUES (?, ?, ?, ?, ?, ?, ?)`, p.ID, c.item, c.kinds[i], c.anchors[i], c.texts[i], at, c.sources[i]); err != nil {
					return err
				}
				nComments++
			}
			// An approved item stays approved and holds the comments: they are no note. Evidence
			// stays evidence, and a standing PDF stands: they wait for no one.
			if _, err := tx.Exec(`UPDATE reviews SET state = 'commented', news = 0, at = ?, decided = ?, last = 'commented' WHERE project = ? AND item = ? AND state NOT IN ('approved', 'evidence', 'standing')`,
				at, c.hash, p.ID, c.item); err != nil {
				return err
			}
		}
		for i, an := range in.Answers {
			if _, err := tx.Exec(`UPDATE questions SET answer = ?, answered_at = ? WHERE id = ? AND answer = ''`, answers[i], at, an.Question); err != nil {
				return err
			}
		}
		for _, item := range release {
			if _, err := tx.Exec(`UPDATE reviews SET held = 0, news = 1 WHERE project = ? AND item = ?`, p.ID, item); err != nil {
				return err
			}
		}
		for _, item := range replace {
			// The approval is replaced by what followed it: master decided on the bytes approved,
			// or, commented in this Send, on the bytes shown.
			state, decided, last := "needs_review", "", "approved"
			for _, c := range all {
				if c.item == item {
					state, decided, last = "commented", c.hash, "commented"
				}
			}
			if _, err := tx.Exec(`UPDATE reviews SET state = ?, held = 0, news = 0, note = '', note_done = 0, at = ?, last = ?, marked = '',
				decided = CASE WHEN ? = 'commented' THEN ? ELSE decided END WHERE project = ? AND item = ?`,
				state, at, last, last, decided, p.ID, item); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	// Each item and question is told to the stream; the inbox is told once.
	order := []string{}
	listed := map[string]bool{}
	for _, c := range all {
		// rounds on a paper's PDF and on its sources are one item
		if !listed[c.item] {
			order, listed[c.item] = append(order, c.item), true
		}
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(itemKey(p.ID, c.item))
		}
	}
	for _, item := range append(append([]string{}, release...), replace...) {
		if !listed[item] {
			order, listed[item] = append(order, item), true
		}
	}
	for _, item := range order {
		e.tellItemLocked(p.ID, item)
	}
	res := &SendResult{Items: []Item{}, Questions: []Question{}, Comments: nComments, Approvals: len(release), Answers: len(in.Answers)}
	for _, an := range in.Answers {
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(questionKey(an.Question))
		}
		if q, err := e.questionLocked(an.Question); err == nil {
			res.Questions = append(res.Questions, *q)
			e.emit("questions.changed", map[string]any{"question": q})
		}
	}
	// The worktrees this Send gave something to read: those of its comments, of the approvals it
	// carried and of the questions it answered.
	var given []string
	for _, c := range all {
		given = append(given, c.wt)
	}
	for _, item := range release {
		wt, _, _ := strings.Cut(item, ":")
		given = append(given, wt)
	}
	for _, q := range res.Questions {
		given = append(given, q.Worktree)
	}
	e.wake(e.sentLocked(p.ID, given))
	e.emit("inbox.changed", map[string]any{"project": p.ID})
	if len(held) > 0 {
		e.heldChangedLocked(p.ID)
	}
	e.worktreesChangedLocked(p.ID)
	byItem := map[string]Item{}
	for _, item := range order {
		it, err := e.itemLocked(p, item)
		if err != nil {
			return nil, nil, err
		}
		res.Items = append(res.Items, *it)
		byItem[item] = *it
	}
	// the items the rounds commented on, in the order sent: a source's round answers its paper's PDF
	rounds := make([]Item, len(all))
	for i, c := range all {
		rounds[i] = byItem[c.item]
	}
	return res, rounds, nil
}

// heldLocked reads the approvals that wait for master's Send.
func (e *Engine) heldLocked(where string, args ...any) ([]heldRow, error) {
	rows, err := e.db.Query(`SELECT item, kind, base, note, decided FROM reviews `+where+` ORDER BY at, item`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []heldRow
	for rows.Next() {
		var h heldRow
		if err := rows.Scan(&h.item, &h.kind, &h.base, &h.note, &h.decided); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// heldChangedLocked tells the stream that a project's count of approvals waiting for Send changed.
func (e *Engine) heldChangedLocked(project string) {
	p, err := e.project(project)
	if err != nil {
		return
	}
	e.withHeldLocked(p)
	e.emit("projects.changed", map[string]any{"project": p})
}

// withHeldLocked fills in how many of a project's approvals wait for master's Send.
func (e *Engine) withHeldLocked(p *Project) {
	e.db.QueryRow(`SELECT count(*) FROM reviews WHERE project = ? AND held = 1`, p.ID).Scan(&p.Held)
}

// ---- approvals ----

// ApproveIn is one of master's approvals, as it is given: the item, the hash of the file as master
// was shown it, for a latex item the hash of the PDF shown beside it, and master's note, if any.
type ApproveIn struct {
	Item     string  `json:"item"`
	Hash     string  `json:"hash"`
	Compiled string  `json:"compiled"`
	Note     *string `json:"note"`
}

// Approve is master's approval from the inbox or VS Code: ApproveShown without a compiled PDF named.
func (e *Engine) Approve(project, item, hash string) (*Item, error) {
	return e.ApproveShown(project, item, hash, "")
}

// ApproveShown is master's approval of what master was shown, with no note. compiled, for a latex
// item, is the hash of the PDF master was shown beside it, or "none" when none stood there; ""
// when master approved without being shown it.
func (e *Engine) ApproveShown(project, item, hash, compiled string) (*Item, error) {
	return e.ApproveOne(project, ApproveIn{Item: item, Hash: hash, Compiled: compiled})
}

// ApproveOne is master's approval of one item, with a note or without. It is recorded at once:
// the item is approved and leaves the inbox; the approval waits for master's Send (held). For a
// file, the exact bytes master was shown become the item's base, kept in git without a commit. A
// latex item keeps the PDF beside it when it is the one master was shown (or, approved without
// being shown, when it is no older than the source), and otherwise the PDF kept at the approval
// before. An approval clears the comments the item held from earlier Sends.
func (e *Engine) ApproveOne(project string, in ApproveIn) (*Item, error) {
	items, err := e.approve(project, []ApproveIn{in}, false)
	if err != nil {
		return nil, err
	}
	return &items[0], nil
}

// ApproveMany approves every item named, at most MaxRound and each once, in one transaction, all
// or nothing: a refusal names its item. It answers the items in the order sent.
func (e *Engine) ApproveMany(project string, list []ApproveIn) ([]Item, error) {
	if len(list) == 0 {
		return nil, invalid("items holds at least one item: {items: [{item, hash, compiled?, note?}, …]}")
	}
	if len(list) > MaxRound {
		return nil, invalid("items holds at most %d; this one holds %d", MaxRound, len(list))
	}
	return e.approve(project, list, true)
}

// approval is an approval that passed its checks, ready to be written.
type approval struct {
	it       *Item
	pl       *place
	content  []byte
	note     string
	same     bool   // the approval the item holds already: nothing is written or told
	base     string // the blob kept as base
	compiled string // the PDF kept beside a latex item
	deletion bool   // master approves that the file is gone
	// unchecked says no clean check stood on what master approved.
	unchecked bool
}

func (e *Engine) approve(project string, list []ApproveIn, named bool) ([]Item, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return nil, err
	}
	who := func(item string, err error) error {
		var ie *Error
		if !named || !errors.As(err, &ie) || strings.HasPrefix(ie.Message, item+" ") || strings.HasPrefix(ie.Message, item+":") {
			return err
		}
		return &Error{Status: ie.Status, Code: ie.Code, Message: item + ": " + ie.Message}
	}
	all := make([]*approval, len(list))
	seen := map[string]bool{}
	for i, in := range list {
		it, pl, err := e.findRow(p, in.Item, "")
		if err != nil {
			if ev, _ := e.evidenceItemLocked(p, in.Item); ev != nil {
				return nil, who(ev.Item, evidenceRefusal(ev.Item))
			}
			return nil, who(in.Item, err)
		}
		if it.State == "evidence" || isEvidence(pl) {
			return nil, who(it.Item, evidenceRefusal(it.Item))
		}
		if it.State == "standing" {
			return nil, who(it.Item, standingRefusal(it.Item))
		}
		if seen[it.Item] {
			return nil, who(it.Item, invalid("named twice: approve an item once"))
		}
		seen[it.Item] = true
		if in.Compiled != "" && it.Kind != "latex" {
			return nil, who(it.Item, invalid("compiled is the hash of the PDF shown beside a latex item; %s is %s", it.Item, it.Kind))
		}
		a := &approval{it: it, pl: pl}
		if in.Note != nil {
			a.note = strings.TrimSpace(*in.Note)
			if a.note == "" || utf8.RuneCountInString(a.note) > MaxNote || strings.ContainsRune(a.note, 0) {
				return nil, who(it.Item, invalid("a note is 1 to %d characters, on one item", MaxNote))
			}
		}
		if in.Hash == goneHash && watchedPlace(pl) {
			// The approval of a deletion: the file stays gone.
			if err := shown(pl, it.Item, in.Hash, named, e.deletionLocked(p, pl, it)); err != nil {
				return nil, who(it.Item, err)
			}
			if in.Compiled != "" {
				return nil, who(it.Item, invalid("compiled goes with the approval of a file; %s is deleted", it.Item))
			}
			a.deletion = true
		} else if named && pl.side != "outer" && in.Hash != "" {
			content, cur, err := pl.read()
			if err != nil {
				return nil, who(it.Item, firstErr(shown(pl, it.Item, in.Hash, named, e.deletionLocked(p, pl, it)), err))
			}
			if cur != in.Hash {
				return nil, changed("%s: changed since it was shown: look at it again", it.Item)
			}
			a.content = content
		} else if a.content, err = sameAsShown(pl, in.Hash); err != nil {
			return nil, who(it.Item, firstErr(shown(pl, it.Item, in.Hash, named, e.deletionLocked(p, pl, it)), err))
		}
		if pl.side != "outer" {
			if err := checkRepo(pl); err != nil {
				return nil, who(it.Item, err)
			}
		}
		all[i] = a
	}
	// The bases are kept in git; whatever goes wrong drops what this approval kept.
	undo := func() {
		for _, a := range all {
			if a.base != "" && a.base != a.it.Base {
				e.dropBaseLocked(p, a.base)
			}
			if a.compiled != "" && a.compiled != a.it.Compiled {
				e.dropBaseLocked(p, a.compiled)
			}
		}
	}
	for i, a := range all {
		if a.pl.side != "outer" && !a.deletion {
			base, err := gitx.Keep(a.pl.store, a.content)
			if err != nil {
				undo()
				return nil, who(a.it.Item, invalid("%s could not be kept: %v", a.pl.item, err))
			}
			a.base = base
			if base != list[i].Hash {
				undo()
				return nil, who(a.it.Item, invalid("%s: the repository does not hash as SHA-1 git does, so its base cannot be bound to what master saw", a.pl.item))
			}
		}
		if a.it.State == "approved" && a.it.Base == a.base && a.it.Note == a.note && (!a.deletion || a.it.decided == goneHash) {
			// Approved already, as it stands now: a second approval (a double click, the page and VS
			// Code both) is the same one, and is not told again; it still clears comments of earlier
			// Sends below.
			var n int
			e.db.QueryRow(`SELECT count(*) FROM comments WHERE project = ? AND item = ?`, p.ID, a.it.Item).Scan(&n)
			a.same = n == 0
		}
		if a.same {
			a.compiled = a.it.Compiled
			continue
		}
		if a.deletion {
			continue // a deletion keeps no PDF
		}
		// The LaTeX PDF (B): an approval that keeps no new PDF leaves the one kept before.
		if a.compiled = e.keepCompiledLocked(p, a.pl, a.it, list[i].Compiled); a.compiled == "" {
			a.compiled = a.it.Compiled
		}
	}
	// Master is never gated: an approval with no check standing on what master approved is
	// recorded as unchecked.
	for _, a := range all {
		if !a.same {
			a.unchecked = e.approvedUncheckedLocked(p.ID, a.it, a.pl, a.base, a.deletion)
		}
	}
	at := now()
	err = e.tx(func(tx *sql.Tx) error {
		for _, a := range all {
			if a.same {
				continue
			}
			decided := a.base
			if a.deletion {
				decided = goneHash
			}
			if _, err := tx.Exec(`UPDATE reviews SET state = 'approved', held = 1, news = 0, base = ?, compiled = ?, note = ?, note_done = 0, at = ?, decided = ?, last = 'approved', unchecked = ? WHERE project = ? AND item = ?`,
				a.base, a.compiled, a.note, at, decided, a.unchecked, p.ID, a.it.Item); err != nil {
				return err
			}
			// What master approved answers the comments of earlier Sends.
			if _, err := tx.Exec(`DELETE FROM comments WHERE project = ? AND item = ?`, p.ID, a.it.Item); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		undo()
		return nil, err
	}
	touched := false
	for _, a := range all {
		if a.same {
			continue
		}
		touched = true
		if a.it.Base != a.base {
			e.dropBaseLocked(p, a.it.Base)
		}
		if a.it.Compiled != a.compiled {
			e.dropBaseLocked(p, a.it.Compiled)
		}
		if e.cfg.Notify != nil {
			e.cfg.Notify.Removed(itemKey(p.ID, a.it.Item))
		}
		e.tellItemLocked(p.ID, a.it.Item)
	}
	if touched {
		e.emit("inbox.changed", map[string]any{"project": p.ID})
		e.heldChangedLocked(p.ID)
		e.worktreesChangedLocked(p.ID)
	}
	out := make([]Item, len(all))
	for i, a := range all {
		it, err := e.itemLocked(p, a.it.Item)
		if err != nil {
			return nil, err
		}
		out[i] = *it
	}
	return out, nil
}

// ---- the note ----

// ReviewIn is an agent's review call as it is given.
type ReviewIn struct {
	Item   string `json:"item"`
	Kind   string `json:"kind"`
	Need   *bool  `json:"need"`
	Open   string `json:"open"`
	Settle bool   `json:"settle"`
}

// Mark is the agent's review call: need puts the item in review or takes it out; settle says the
// change master's note asked for is made.
func (e *Engine) Mark(agentID string, in ReviewIn) (*ReviewResult, error) {
	if in.Settle {
		if in.Need != nil {
			return nil, invalid("settle goes without need: settle: true says the change master's note asked for is made; need: true puts the item in review for master to see a change")
		}
		return e.Settle(agentID, in.Item, in.Kind)
	}
	if in.Need == nil {
		return nil, invalid("need is required: true puts the item in review, false takes it out")
	}
	return e.Review(agentID, in.Item, in.Kind, *in.Need, in.Open)
}

// Settle says that the change master's note on the item's approval asked for is made: the file as
// it is now becomes its base, with no new review, and the note is done. The item stays approved
// and nothing is told again.
func (e *Engine) Settle(agentID, item, kind string) (*ReviewResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	a, p, err := e.agentLocked(agentID)
	if err != nil {
		return nil, err
	}
	if item, err = e.ownItemLocked(p, a.Worktree, item); err != nil {
		return nil, err
	}
	it, pl, err := e.findRow(p, item, kind)
	if err != nil {
		return nil, err
	}
	if it.State != "approved" || it.Note == "" {
		return nil, conflict("master's approval of %s holds no note: put it in review (need: true) for master to see the change", it.Item)
	}
	if it.Held {
		return nil, conflict("master's approval of %s waits for master's Send", it.Item)
	}
	if it.NoteDone {
		return nil, conflict("%s: the note was settled already", it.Item)
	}
	base := it.Base
	if pl.side != "outer" {
		content, hash, err := pl.read()
		if err != nil {
			return nil, err
		}
		if hash == it.Base {
			return nil, invalid("%s is as master approved it: nothing to settle", it.Item)
		}
		// The note's change, which master does not see again, needs a clean check on the new bytes
		// where the item is gated.
		if err := e.gateLocked(p, a, pl, hash, "settle it"); err != nil {
			return nil, err
		}
		if err := checkKind(pl, it.Kind, content); err != nil {
			return nil, err
		}
		if err := checkRepo(pl); err != nil {
			return nil, err
		}
		if base, err = gitx.Keep(pl.store, content); err != nil {
			return nil, invalid("%s could not be kept: %v", pl.item, err)
		}
		if base != hash {
			e.dropBaseLocked(p, base)
			return nil, invalid("%s: the repository does not hash as SHA-1 git does, so its base cannot be bound to its file", pl.item)
		}
	}
	if _, err := e.db.Exec(`UPDATE reviews SET base = ?, note_done = 1 WHERE project = ? AND item = ?`, base, p.ID, it.Item); err != nil {
		if base != it.Base {
			e.dropBaseLocked(p, base)
		}
		return nil, err
	}
	if base != it.Base {
		e.dropBaseLocked(p, it.Base)
	}
	e.tellItemLocked(p.ID, it.Item)
	e.worktreesChangedLocked(p.ID)
	return &ReviewResult{Item: it.Item, Kind: it.Kind, State: "approved", Settled: true}, nil
}

// firstErr answers the first of its errors that is not nil.
func firstErr(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}
