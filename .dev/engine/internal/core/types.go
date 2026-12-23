package core

import (
	"encoding/json"
	"fmt"
	"net/http"
)

// Error is a refusal with the HTTP status and code it is answered with. Detail, where a refusal has
// one, is what the caller needs to show it again (a tick refused as stale: the line as it is now).
type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	Detail  any    `json:"detail,omitempty"`
}

func (e *Error) Error() string { return e.Message }

func invalid(format string, a ...any) *Error {
	return &Error{Status: http.StatusBadRequest, Code: "invalid", Message: fmt.Sprintf(format, a...)}
}
func notFound(format string, a ...any) *Error {
	return &Error{Status: http.StatusNotFound, Code: "not_found", Message: fmt.Sprintf(format, a...)}
}
func conflict(format string, a ...any) *Error {
	return &Error{Status: http.StatusConflict, Code: "conflict", Message: fmt.Sprintf(format, a...)}
}
func replaced(format string, a ...any) *Error {
	return &Error{Status: http.StatusConflict, Code: "replaced", Message: fmt.Sprintf(format, a...)}
}
func changed(format string, a ...any) *Error {
	return &Error{Status: http.StatusConflict, Code: "changed", Message: fmt.Sprintf(format, a...)}
}

// Project is a project: its folder (one git repository with openspec inside), where its merged
// docs lie (Docs, the main checkout's openspec folder), whether the folder is there now, and
// master's priority, higher standing higher. Held is how many of its approvals wait for master's
// Send.
type Project struct {
	ID       string `json:"id"`
	Repo     string `json:"repo"`
	Docs     string `json:"docs"`
	There    bool   `json:"there"`
	Priority int64  `json:"priority"`
	At       string `json:"created_at"`
	Held     int    `json:"held"`
}

// Comment is one of master's comments on an item. Kind is comment, explain (master asks for the
// passage to be explained) or approve (master approves that passage alone).
type Comment struct {
	ID     int64           `json:"id"`
	Kind   string          `json:"kind"`
	Anchor json.RawMessage `json:"anchor,omitempty"`
	Text   string          `json:"text"`
	At     string          `json:"at"`
	// Read says the worktree's holder has read the comment.
	Read bool `json:"read"`
	// Where says a region of a picture or a PDF in words, with its numbers, for an agent; for a
	// comment on a paper's PDF that names a passage of one of its sources, that file and its lines.
	Where string `json:"where,omitempty"`
	// Source is, for a comment on a region of a LaTeX document's PDF, the place the hub found for
	// it in the document's sources when it was sent; for a comment on a passage of a source, that
	// place as master gave it (by master); nil for any other comment.
	Source *Source `json:"source,omitempty"`
}

// Source is where a comment on a LaTeX document's PDF lies in the document's sources: the file
// (its path from the worktree's top) and its lines, counted from 1, both included, and how it was
// found: by synctex (SyncTeX's map of the PDF), by words (the words under the region looked for
// in the sources), or by master (master commented on that passage of the source itself). Where no place was found, File is empty and Unresolved says why; the comment's
// page, region and words still stand in its anchor and where.
type Source struct {
	File       string `json:"file,omitempty"`
	Lines      []int  `json:"lines,omitempty"`
	By         string `json:"by,omitempty"`
	Unresolved string `json:"unresolved,omitempty"`
	// PDF is the hash of the PDF master commented on, kept in the store while the place waits for
	// the SyncTeX data of that PDF; no answer carries it.
	PDF string `json:"-"`
}

// Paper is what an item says when its file is the PDF of a LaTeX document of its worktree: the
// document (its path from the worktree's top), how many pages the PDF holds (0 where that cannot
// be read from it) and when the PDF was last written.
type Paper struct {
	Document string `json:"document"`
	Pages    int    `json:"pages"`
	Modified string `json:"modified_at"`
}

// Item is something in review: a file of a worktree (<worktree>:<path>) or an outer thing
// (<worktree>:<name>), with master's open comments on it.
type Item struct {
	Project string `json:"project"`
	Item    string `json:"item"`
	Kind    string `json:"kind"`
	State   string `json:"state"`
	// By is the type of the holder that last put the item in review; empty when no agent did.
	By string `json:"by"`
	// Worktree is the worktree the item belongs to: the part of its name before the colon.
	Worktree string    `json:"worktree"`
	Base     string    `json:"base"`
	Open     string    `json:"open,omitempty"`
	At       string    `json:"at"`
	Hash     string    `json:"hash,omitempty"`
	Comments []Comment `json:"comments"`
	// Held is set by master's approval until master's Send carries it.
	Held bool `json:"held"`
	// Note is master's note on the approval: a small change that needs no new review. NoteDone
	// says the agent made it (review settle). A note stands while it is set and not done.
	Note     string `json:"note"`
	NoteDone bool   `json:"note_done"`
	// Marked says an agent put the item in review as its file is now. Gone says its file was
	// deleted: it waits as a deletion, its hash "gone". Last is
	// master's decision before the item came back (approved, commented, or "" for none). Baseline
	// says the file stands in what it is compared with: a row says "new" when it does not.
	Marked   bool   `json:"marked"`
	Gone     bool   `json:"gone"`
	Last     string `json:"last"`
	Baseline bool   `json:"baseline"`
	// Check is the clean check, by an agent of another type than the worktree's holder, that stands
	// on the item as it is now: the type that checked it and when; null when none stands. Unchecked
	// says master approved a gated item while none stood on what master approved.
	Check     *CheckMark `json:"check"`
	Unchecked bool       `json:"unchecked"`
	// checkHash and checkBy are the item's newest check as the store keeps it, read with its row;
	// holder is the type of the agent that holds the item's worktree now, empty for none.
	checkHash, checkBy, checkAt, holder string
	// News is set by master's Send while the worktree's holder has not read the approval.
	News bool `json:"-"`
	// marked and decided are the hashes the store keeps: of the file when an agent last put it in
	// review, and the one master last decided on ("gone" for a deletion).
	marked, decided string
	// Compiled is, for a latex item, the blob of the PDF beside it as master approved it: no
	// answer carries it, and agents never see it.
	Compiled string `json:"-"`
	// Paper is set when the item's file is the PDF of a LaTeX document of its worktree: such a PDF
	// is open for master's comments at any time (state standing) until an agent puts it in review.
	Paper *Paper `json:"paper,omitempty"`
}

// Option is one option of a question.
type Option struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Detail string `json:"detail,omitempty"`
}

// Answer is master's answer to a question.
type Answer struct {
	Options []string `json:"options"`
	Labels  []string `json:"labels"`
	Text    string   `json:"text"`
}

// Question is an agent's question to master.
type Question struct {
	ID         int64    `json:"id"`
	Project    string   `json:"project"`
	By         string   `json:"by"`
	Worktree   string   `json:"worktree"`
	Question   string   `json:"question"`
	Context    string   `json:"context,omitempty"`
	Options    []Option `json:"options"`
	Choose     string   `json:"choose"`
	Least      int      `json:"least"`
	Most       int      `json:"most"`
	Answer     *Answer  `json:"answer"`
	At         string   `json:"at"`
	AnsweredAt string   `json:"answered_at,omitempty"`
}

// InboxEntry is one thing that waits for master: an item in review, a question or a notice.
type InboxEntry struct {
	Type     string    `json:"type"` // item | question | notice
	At       string    `json:"at"`
	Item     *Item     `json:"item,omitempty"`
	Question *Question `json:"question,omitempty"`
	Notice   *Notice   `json:"notice,omitempty"`
}

// Event is one message of the stream.
type Event struct {
	Name string
	Data any
}
