package core

// Checks. An agent of another type than a worktree's holder checks what the holder made and,
// finding nothing to hold, says so with check, naming each file by the hash it read. A check
// stands while the file is still that and while its checker's type differs from the type of the
// holder now; a new check of the item takes its place. For an item of kind code, and for a file
// under openspec/experiments/, the holder's mark (review need: true) and its settle are refused
// unless a clean check of another type stands on the item as it is now. Master is never gated: an
// approval of a gated item with no check standing is recorded as unchecked.

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
)

// MaxChecks is the most items one check names.
const MaxChecks = 200

// settledRecords is the folder whose files are settled experiment records: gated like code.
const settledRecords = docsFolder + "/experiments/"

// gated says whether an item's mark and settle need a clean check: an item of kind code (a text
// file outside openspec/), and a file under openspec/experiments/.
func gated(pl *place) bool {
	return pl.side == "code" || (pl.side == "docs" && strings.HasPrefix(pl.rel, settledRecords))
}

// An outer thing has no hash: its check binds to where its marks stood. checks.hash keeps
// outerOpen and the item's mark (its time) when the check was made, a check made since it was
// last put in review; the mark that follows turns it into outerUsed and the new mark, so it still
// stands on the item in review.
const (
	outerOpen = "o:"
	outerUsed = "u:"
)

// CheckMark is who checked an item, by its type, and when.
type CheckMark struct {
	By string `json:"by"`
	At string `json:"at"`
}

// standingCheck answers the check that stands on the item as it is now; nil when none does. A
// file's check stands while its hash is the file's now; an outer thing's while no mark came after
// the one it was made for; either only while its checker's type is not holder, the type of the
// agent that holds the item's worktree now.
func (it *Item) standingCheck(holder string) *CheckMark {
	if it.checkHash == "" || it.checkBy == holder {
		return nil
	}
	stands := false
	if it.Kind == "outer" {
		stands = it.checkHash == outerOpen+it.marked || it.checkHash == outerUsed+it.marked
	} else {
		stands = it.Hash != "" && !it.Gone && it.checkHash == it.Hash
	}
	if !stands {
		return nil
	}
	return &CheckMark{By: it.checkBy, At: it.checkAt}
}

// CheckIn is one item of an agent's check: the item, as review takes it, the hash of the file the
// checker read (none for an outer thing), and its kind, needed for an outer thing only.
type CheckIn struct {
	Item string `json:"item"`
	Hash string `json:"hash"`
	Kind string `json:"kind"`
}

// CheckedItem is one item as check answers it.
type CheckedItem struct {
	Item  string    `json:"item"`
	Kind  string    `json:"kind"`
	Hash  string    `json:"hash,omitempty"`
	Check CheckMark `json:"check"`
}

// CheckResult is what check answers.
type CheckResult struct {
	Project  string        `json:"project"`
	Worktree string        `json:"worktree"`
	Items    []CheckedItem `json:"items"`
	Next     string        `json:"next"`
}

// aCheck is a check that passed its own checks, ready to be written.
type aCheck struct {
	pl   *place
	kind string
	hash string // as the store keeps it
	row  bool   // the item has a row: it is told on the stream
}

// Check records a clean check, by an agent of type client, of each item's file as the hash given,
// together or not at all. It is refused from the type of the worktree's holder, and for a
// worktree nobody holds.
func (e *Engine) Check(client, project, worktree string, list []CheckIn) (*CheckResult, error) {
	if err := clientName(client); err != nil {
		return nil, err
	}
	if len(list) == 0 || len(list) > MaxChecks {
		return nil, invalid("check names 1 to %d items, each {item, hash, kind?}", MaxChecks)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if project == "" {
		return nil, invalid("name the project and the worktree you checked%s", e.namedProjectsLocked())
	}
	p, err := e.projectThere(project)
	if err != nil {
		return nil, err
	}
	if worktree == "" {
		return nil, invalid("name the worktree you checked%s", namedWorktrees(e.refreshWorktreesLocked(p)))
	}
	if _, err := e.worktreeLocked(p, worktree); err != nil {
		return nil, err
	}
	h, err := e.holderLocked(p.ID, worktree)
	if err != nil {
		return nil, err
	}
	if h == nil {
		return nil, conflict("nobody holds %s: a check is of what a worktree's holder made", worktree)
	}
	if h.Client == client {
		return nil, conflict("%s holds %s: a check counts only from another type", client, worktree)
	}
	list = append([]CheckIn(nil), list...)
	for i := range list {
		if list[i].Item, err = e.ownItemLocked(p, worktree, list[i].Item); err != nil {
			return nil, err
		}
	}
	named := func(item string, err error) error {
		var ie *Error
		if !errors.As(err, &ie) || strings.HasPrefix(ie.Message, item+" ") || strings.HasPrefix(ie.Message, item+":") {
			return err
		}
		return &Error{Status: ie.Status, Code: ie.Code, Message: item + ": " + ie.Message, Detail: ie.Detail}
	}
	all := make([]aCheck, len(list))
	seen := map[string]bool{}
	for i, in := range list {
		var row *Item
		var pl *place
		row, pl, err = e.findRow(p, in.Item, in.Kind)
		if err != nil {
			var nf *Error
			if !errors.As(err, &nf) || nf.Status != http.StatusNotFound {
				return nil, named(in.Item, err)
			}
			row = nil
			if in.Kind != "" && in.Kind != "outer" {
				pl, err = e.resolveLocked(p, in.Item, in.Kind)
			} else {
				pl, err = e.placeLocked(p, in.Item, in.Kind == "outer")
			}
			if err != nil {
				return nil, named(in.Item, err)
			}
		} else if in.Kind != "" && Kinds[in.Kind] != Kinds[row.Kind] {
			return nil, notFound("%s is not in review as %s in %s (it is in review as %s)", in.Item, in.Kind, p.ID, row.Kind)
		}
		kind := in.Kind
		if row != nil {
			kind = row.Kind
		}
		if kind == "" {
			kind = pl.side // told below, once the file is read
		}
		if seen[pl.item] {
			return nil, invalid("%s: named twice: check an item once", pl.item)
		}
		seen[pl.item] = true
		if (row != nil && row.State == "evidence") || (pl.side != "outer" && isEvidence(pl)) {
			return nil, evidenceRefusal(pl.item)
		}
		if why := e.leftOutPlace(pl); why != "" {
			return nil, leftOutRefusal(pl.item, why)
		}
		c := aCheck{pl: pl, kind: kind, row: row != nil}
		if pl.side == "outer" {
			if in.Hash != "" {
				return nil, invalid("%s: an outer thing's check takes no hash", pl.item)
			}
			gen := ""
			if row != nil {
				gen = row.marked
			}
			c.hash = outerOpen + gen
		} else {
			if in.Hash == "" {
				return nil, invalid("%s: give the hash of the file you read (git hash-object)", pl.item)
			}
			content, cur, err := pl.read()
			if err != nil {
				return nil, named(pl.item, err)
			}
			if cur != in.Hash {
				return nil, changed("%s: changed since you read it: read it again, then check it", pl.item)
			}
			if row == nil {
				if c.kind, err = kindOfFile(pl, content); err != nil {
					return nil, err
				}
			}
			c.hash = cur
		}
		all[i] = c
	}
	at := now()
	err = e.tx(func(tx *sql.Tx) error {
		for _, c := range all {
			if _, err := tx.Exec(`INSERT INTO checks (project, item, hash, "by", at) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT (project, item) DO UPDATE SET hash = excluded.hash, "by" = excluded."by", at = excluded.at`,
				p.ID, c.pl.item, c.hash, client, at); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	res := &CheckResult{Project: p.ID, Worktree: worktree, Items: make([]CheckedItem, len(all)),
		Next: "Checked. A check stands while each file is still the hash you read; a file that changes needs a new check."}
	told := false
	for i, c := range all {
		hash := c.hash
		if c.pl.side == "outer" {
			hash = ""
		}
		res.Items[i] = CheckedItem{Item: c.pl.item, Kind: c.kind, Hash: hash, Check: CheckMark{By: client, At: at}}
		if c.row {
			e.tellItemLocked(p.ID, c.pl.item)
			told = true
		}
	}
	if told {
		e.emit("inbox.changed", map[string]any{"project": p.ID})
	}
	return res, nil
}

// checkRowLocked answers an item's newest check as the store keeps it: its hash and its checker;
// empty when it has none.
func (e *Engine) checkRowLocked(project, item string) (hash, by string) {
	e.db.QueryRow(`SELECT hash, "by" FROM checks WHERE project = ? AND item = ?`, project, item).Scan(&hash, &by)
	return hash, by
}

// gateLocked refuses a holder's mark or settle of a gated item on which no clean check of another
// type stands as it is now: a check of hash. how says what the holder does once a check stands.
func (e *Engine) gateLocked(p *Project, a *agent, pl *place, hash, how string) error {
	if !gated(pl) {
		return nil
	}
	got, by := e.checkRowLocked(p.ID, pl.item)
	if got == hash && by != "" && by != a.Client {
		return nil
	}
	if got == hash && by == a.Client {
		return &Error{Status: http.StatusConflict, Code: "unchecked",
			Message: pl.item + ": the check on it is of your own type (" + by + "): a check counts only from another type"}
	}
	return &Error{Status: http.StatusConflict, Code: "unchecked",
		Message: pl.item + ": no clean check of another type stands on it as it is now: an agent of another type than " + a.Client + " checks it (check), then " + how}
}

// useOuterCheck turns a check of an outer thing made since its last mark into one that stands on
// it as now marked. gen is its mark before, now its mark after. It does nothing where no such
// check is.
func useOuterCheck(tx *sql.Tx, project, item, gen, now string) error {
	_, err := tx.Exec(`UPDATE checks SET hash = ? WHERE project = ? AND item = ? AND hash = ?`, outerUsed+now, project, item, outerOpen+gen)
	return err
}

// approvedUncheckedLocked says whether master's approval of a gated item, of a file of hash, finds
// no clean check standing on what master approved: none of that hash, or one of the type of the
// worktree's holder now. An item that is not gated is never unchecked, and neither is a deletion:
// no checker reads a file that is gone.
func (e *Engine) approvedUncheckedLocked(project string, it *Item, pl *place, hash string, deletion bool) bool {
	if deletion || !gated(pl) {
		return false
	}
	got, by := e.checkRowLocked(project, it.Item)
	if got == "" || got != hash {
		return true
	}
	h, _ := e.holderLocked(project, pl.wt)
	return h != nil && h.Client == by
}
