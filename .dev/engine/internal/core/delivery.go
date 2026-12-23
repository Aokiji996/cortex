package core

// What master sent reaches the holder. Everything master sends about a worktree (comments on its
// items, approvals of its items, answers to the questions asked from it) goes to the agent that
// holds the worktree now, and is kept in the store until that holder's read: a comment until
// comments.read, an approval until reviews.news is cleared, an answer until its question is
// dropped. A restart loses none, and a worktree nobody holds keeps it for the one that takes it.

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

// ReadComments is an item with the comments of master's its holder has not read: the item, its
// kind and state, the git blob of the content master last approved (base), and each comment with
// its kind, its anchor and, for a region, where.
type ReadComments struct {
	Item     string    `json:"item"`
	Kind     string    `json:"kind"`
	State    string    `json:"state"`
	Base     string    `json:"base"`
	Comments []Comment `json:"comments"`
}

// ReadApproval is an item master approved and sent, with master's note where one stands.
type ReadApproval struct {
	Item string `json:"item"`
	Kind string `json:"kind"`
	Note string `json:"note,omitempty"`
	At   string `json:"at"`
}

// ReadResult is what read answers: what master sent for the worktree and its holder had not read,
// and whether the worktree is settled.
type ReadResult struct {
	Agent    string         `json:"agent"`
	Project  string         `json:"project"`
	Worktree string         `json:"worktree"`
	Comments []ReadComments `json:"comments"`
	Approved []ReadApproval `json:"approved"`
	Answers  []Question     `json:"answers"`
	Settled  bool           `json:"settled"`
	Next     string         `json:"next"`
}

// Read answers everything master sent for the agent's worktree that its holder has not read, and
// marks all of it read, together or not at all: comments, approvals sent, and answers, whose
// questions are dropped. A caller that went away before its turn came (ctx done) changes nothing.
func (e *Engine) Read(ctx context.Context, id string) (*ReadResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	a, p, err := e.agentLocked(id)
	if err != nil {
		return nil, err
	}
	items, err := e.itemsLocked(false, `WHERE project = ? AND worktree = ? AND (news = 1 OR EXISTS
		(SELECT 1 FROM comments c WHERE c.project = reviews.project AND c.item = reviews.item AND c.read = 0))`, a.Project, a.Worktree)
	if err != nil {
		return nil, err
	}
	answers, err := e.questionsLocked(`WHERE project = ? AND worktree = ? AND answer != ''`, a.Project, a.Worktree)
	if err != nil {
		return nil, err
	}
	res := &ReadResult{Agent: id, Project: a.Project, Worktree: a.Worktree, Comments: []ReadComments{}, Approved: []ReadApproval{}, Answers: answers}
	var comments []int64
	var news []string
	for _, it := range items {
		rc := ReadComments{Item: it.Item, Kind: it.Kind, State: it.State, Base: it.Base, Comments: []Comment{}}
		for _, c := range it.Comments {
			if !c.Read {
				comments = append(comments, c.ID)
				c.Read = true
				rc.Comments = append(rc.Comments, c)
			}
		}
		if len(rc.Comments) > 0 {
			res.Comments = append(res.Comments, rc)
		}
		if it.News {
			news = append(news, it.Item)
			ap := ReadApproval{Item: it.Item, Kind: it.Kind, At: it.At}
			if noteStands(&it) {
				ap.Note = it.Note
			}
			res.Approved = append(res.Approved, ap)
		}
	}
	// What this read ends is ended together or not at all: a store error on the way leaves every
	// comment, every approval and every answer as it was, to be read again.
	err = e.tx(func(tx *sql.Tx) error {
		for _, cid := range comments {
			if _, err := tx.Exec(`UPDATE comments SET read = 1 WHERE id = ?`, cid); err != nil {
				return err
			}
		}
		for _, item := range news {
			if _, err := tx.Exec(`UPDATE reviews SET news = 0 WHERE project = ? AND item = ?`, a.Project, item); err != nil {
				return err
			}
		}
		for _, q := range answers {
			if _, err := tx.Exec(`DELETE FROM questions WHERE id = ?`, q.ID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	e.pickedUpLocked(a.Project, a.Worktree)
	if len(answers) > 0 {
		e.emit("questions.changed", map[string]any{"project": a.Project})
	}
	for _, rc := range res.Comments {
		e.tellItemLocked(a.Project, rc.Item)
	}
	e.worktreesChangedLocked(a.Project)
	for _, w := range e.settledLocked(p) {
		res.Settled = res.Settled || w.Name == a.Worktree
	}
	res.Next = "Nothing waits for you."
	if len(res.Comments)+len(res.Approved)+len(res.Answers) > 0 {
		res.Next = "An item with comments: work from them, then put it in review again (review need: true), which drops its comments; a comment of kind explain asks you to explain that passage, one of kind approve approves that passage alone. An item that master approved and that also holds comments got them with or after the approval: work them in and put it in review again, for master to see the change. An approved item with a note: master asks for that small change with no new review: make it, then call review with settle: true. items lists every comment that still stands, read or not."
		for _, rc := range res.Comments {
			if rc.State == "standing" {
				res.Next += " A comment on a paper's PDF (state standing) can come at any time: its source names the file and lines it lies in (or says why none was found; then its where and the words of its anchor stand); a comment master made on a passage of a source itself names that file in its anchor (source by master). Work it into that section; a comment that changes what the paper claims goes into the proposal or the spec it touches first, and you tell master so. Once the PDF is built again, take the PDF out (review need: false): its comments are dealt with, and it stays open for master's comments."
				break
			}
		}
	}
	if res.Settled {
		res.Next += " The worktree is settled: every item of it is approved and sent, none holds comments and no note waits. Tell the coordinator: it is merged without another word of master's."
	}
	return res, nil
}

// States are the states of an item in review.
var States = map[string]bool{"needs_review": true, "commented": true, "approved": true, "evidence": true, "standing": true}

// StandIn is the items call as it is given: a project (and a worktree, or all), or the caller's
// agent id in their place; a kind and a state, or all.
type StandIn struct {
	Agent    string `json:"agent"`
	Project  string `json:"project"`
	Worktree string `json:"worktree"`
	Kind     string `json:"kind"`
	State    string `json:"state"`
}

// StandResult is what items answers: the items, the project's worktrees as the worktrees request
// answers them, and the builds of the LaTeX documents of the worktree asked for, or of every
// worktree and the main checkout.
type StandResult struct {
	Project   string          `json:"project"`
	Items     []Item          `json:"items"`
	Worktrees []WorktreeState `json:"worktrees"`
	Builds    []Build         `json:"builds"`
}

// Stand answers where the items in review of a project stand, of one worktree, kind or state, or
// all: what an agent that takes up the work reads to see what master approved, what waits and
// what holds comments. It is open to any agent and marks nothing read.
func (e *Engine) Stand(in StandIn) (*StandResult, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	project, worktree := in.Project, in.Worktree
	if in.Agent != "" {
		a, _, err := e.agentLocked(in.Agent)
		if err != nil {
			return nil, err
		}
		if project == "" {
			project = a.Project
			if worktree == "" {
				worktree = a.Worktree
			}
		}
	}
	if project == "" {
		return nil, invalid("name a project, or give your agent id%s", e.namedProjectsLocked())
	}
	p, err := e.projectThere(project)
	if err != nil {
		return nil, err
	}
	where, args := `WHERE project = ?`, []any{p.ID}
	switch {
	case in.Kind == "docs":
		where += ` AND kind IN ` + sideKinds["docs"]
	case in.Kind != "":
		if _, ok := Kinds[in.Kind]; !ok {
			return nil, invalid("kind is docs, markdown, latex, pdf, image, text, code or outer; %q is none", in.Kind)
		}
		where, args = where+` AND kind = ?`, append(args, in.Kind)
	}
	if in.State != "" {
		if !States[in.State] {
			return nil, invalid("state is needs_review, commented, approved, evidence or standing; %q is none", in.State)
		}
		where, args = where+` AND state = ?`, append(args, in.State)
	}
	list := e.refreshWorktreesLocked(p)
	if worktree != "" {
		if _, err := e.worktreeLocked(p, worktree); err != nil {
			return nil, err
		}
		where, args = where+` AND worktree = ?`, append(args, worktree)
	}
	e.sweepLocked(p.ID, true)
	items, err := e.itemsLocked(true, where, args...)
	if err != nil {
		return nil, err
	}
	worktrees, err := e.worktreeStatesLocked(p, list)
	if err != nil {
		return nil, err
	}
	return &StandResult{Project: p.ID, Items: items, Worktrees: worktrees, Builds: e.buildsLocked(p.ID, worktree, worktree == "")}, nil
}

// ---- questions ----

// AskInput is an agent's question.
type AskInput struct {
	Question string   `json:"question"`
	Context  string   `json:"context"`
	Options  []Option `json:"options"`
	Choose   string   `json:"choose"`
	Least    int      `json:"least"`
	Most     int      `json:"most"`
}

// Ask puts a holder's question to master: it is asked from the holder's worktree, and its answer
// goes to whoever holds that worktree then.
func (e *Engine) Ask(id string, in AskInput) (*Question, error) {
	in.Question = strings.TrimSpace(in.Question)
	if in.Question == "" {
		return nil, invalid("question is required")
	}
	if in.Choose == "" {
		in.Choose = "one"
	}
	n := len(in.Options)
	switch in.Choose {
	case "one":
		if n < 2 || n > 4 {
			return nil, invalid("a question with choose one has two to four options that exclude each other; it has %d", n)
		}
		if in.Least != 0 || in.Most != 0 {
			return nil, invalid("least and most are for choose several only")
		}
	case "several":
		if n < 2 || n > 8 {
			return nil, invalid("a question with choose several has two to eight options; it has %d (more belongs in a doc)", n)
		}
		if in.Least < 0 || in.Most < 0 || (in.Most > 0 && in.Least > in.Most) || in.Most > n || in.Least > n {
			return nil, invalid("least and most are 0 (not said) or 0 <= least <= most <= %d", n)
		}
	default:
		return nil, invalid("choose is one or several")
	}
	keys := "ABCDEFGH"
	for i := range in.Options {
		in.Options[i].Key = string(keys[i])
		in.Options[i].Label = strings.TrimSpace(in.Options[i].Label)
		in.Options[i].Detail = strings.TrimSpace(in.Options[i].Detail)
		if in.Options[i].Label == "" {
			return nil, invalid("option %d has no label", i+1)
		}
		if in.Options[i].Detail == "" {
			return nil, invalid("option %d (%s) has no detail: say in a line what choosing it means, with an example", i+1, in.Options[i].Label)
		}
	}
	opts, _ := json.Marshal(in.Options)
	e.mu.Lock()
	defer e.mu.Unlock()
	a, _, err := e.agentLocked(id)
	if err != nil {
		return nil, err
	}
	res, err := e.db.Exec(`INSERT INTO questions (project, worktree, "by", question, context, options, choose, least, most, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		a.Project, a.Worktree, a.Client, in.Question, strings.TrimSpace(in.Context), string(opts), in.Choose, in.Least, in.Most, now())
	if err != nil {
		return nil, err
	}
	qid, _ := res.LastInsertId()
	if e.cfg.Notify != nil {
		e.cfg.Notify.Added(questionKey(qid), a.Project)
	}
	q, err := e.questionLocked(qid)
	if err != nil {
		return nil, err
	}
	e.emit("questions.changed", map[string]any{"question": q})
	e.emit("inbox.changed", map[string]any{"project": a.Project})
	return q, nil
}

// AnswerQuestion is master's answer: chosen keys, own words, or both. It goes at once, as a Send
// of that answer alone, since an agent waits on it.
func (e *Engine) AnswerQuestion(qid int64, options []string, text string) (*Question, error) {
	if len(options) == 0 && strings.TrimSpace(text) == "" {
		return nil, invalid("an answer chooses options, says words, or both; this one does neither")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	q, err := e.questionLocked(qid)
	if err != nil {
		return nil, err
	}
	if q.Answer != nil {
		return nil, conflict("question %d was answered already", qid)
	}
	ans, err := checkAnswer(q, options, text)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(ans)
	if _, err := e.db.Exec(`UPDATE questions SET answer = ?, answered_at = ? WHERE id = ?`, string(b), now(), qid); err != nil {
		return nil, err
	}
	if e.cfg.Notify != nil {
		e.cfg.Notify.Removed(questionKey(qid))
	}
	q, err = e.questionLocked(qid)
	if err != nil {
		return nil, err
	}
	e.wake(e.sentLocked(q.Project, []string{q.Worktree}))
	e.emit("questions.changed", map[string]any{"question": q})
	e.emit("inbox.changed", map[string]any{"project": q.Project})
	e.worktreesChangedLocked(q.Project)
	return q, nil
}

// checkAnswer checks master's answer against its question and answers it as it is kept: the
// chosen keys in the question's own order, their labels, and the words.
func checkAnswer(q *Question, options []string, text string) (*Answer, error) {
	qid := q.ID
	text = strings.TrimSpace(text)
	if len(options) == 0 && text == "" {
		return nil, invalid("an answer chooses options, says words, or both; this one does neither")
	}
	labels := map[string]string{}
	for _, o := range q.Options {
		labels[o.Key] = o.Label
	}
	seen := map[string]bool{}
	ans := Answer{Options: []string{}, Labels: []string{}, Text: text}
	for _, o := range q.Options { // keep the question's own order
		for _, k := range options {
			if k == o.Key && !seen[k] {
				seen[k] = true
				ans.Options = append(ans.Options, k)
				ans.Labels = append(ans.Labels, o.Label)
			}
		}
	}
	for _, k := range options {
		if _, ok := labels[k]; !ok {
			return nil, invalid("question %d has no option %q", qid, k)
		}
	}
	if len(seen) != len(options) {
		return nil, invalid("an option is chosen once")
	}
	if q.Choose == "one" && len(options) > 1 {
		return nil, invalid("question %d takes one option", qid)
	}
	if q.Choose == "several" && len(options) > 0 {
		most := q.Most
		if most == 0 {
			most = len(q.Options)
		}
		if len(options) < q.Least || len(options) > most {
			return nil, invalid("question %d takes %d to %d options", qid, q.Least, most)
		}
	}
	return &ans, nil
}

func (e *Engine) questionLocked(qid int64) (*Question, error) {
	qs, err := e.questionsLocked(`WHERE id = ?`, qid)
	if err != nil {
		return nil, err
	}
	if len(qs) == 0 {
		return nil, notFound("no question %d", qid)
	}
	return &qs[0], nil
}

func (e *Engine) questionsLocked(where string, args ...any) ([]Question, error) {
	rows, err := e.db.Query(`SELECT id, project, "by", worktree, question, context, options, choose, least, most, answer, at, answered_at FROM questions `+where+` ORDER BY id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Question{}
	for rows.Next() {
		var q Question
		var opts, ans string
		if err := rows.Scan(&q.ID, &q.Project, &q.By, &q.Worktree, &q.Question, &q.Context, &opts, &q.Choose, &q.Least, &q.Most, &ans, &q.At, &q.AnsweredAt); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(opts), &q.Options)
		if ans != "" {
			q.Answer = &Answer{}
			json.Unmarshal([]byte(ans), q.Answer)
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func questionKey(id int64) string { return fmt.Sprintf("q:%d", id) }
