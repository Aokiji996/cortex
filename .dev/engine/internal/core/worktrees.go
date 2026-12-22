package core

// Worktrees. A project's lines of work are the linked worktrees of its repository, as git
// worktree list names them, wherever their folders lie. The main checkout is none of them: it
// holds what is merged. The hub reads git and never changes it.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"hub/internal/gitx"
)

var worktreeRule = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

// worktree is one linked worktree of a project as a look found it: its name (the last part of
// its folder's path), its folder with links resolved, the folder as git names it, and where its
// HEAD stands.
type worktree struct {
	Name   string
	Dir    string
	Path   string
	Head   string
	Branch string
}

// sayOnce writes a line to the log the first time it is said.
func (e *Engine) sayOnce(format string, a ...any) {
	line := fmt.Sprintf(format, a...)
	e.saidMu.Lock()
	said := e.said[line]
	e.said[line] = true
	e.saidMu.Unlock()
	if !said {
		e.cfg.Log("%s", line)
	}
}

// listWorktrees reads a project's worktrees from git, by name: every linked worktree whose
// folder is there and that really belongs to the project's repository. The main checkout, a
// bare entry, one git would prune, one whose folder is gone and one whose folder became a link
// are no worktrees. One whose name
// does not fit, or whose name another that comes first by path already has, is left out and said
// once in the log. It takes no lock: it reads git and the folders only.
func (e *Engine) listWorktrees(p *Project) ([]worktree, error) {
	list, err := gitx.WorktreeList(p.Repo)
	if err != nil {
		return nil, err
	}
	realRepo, err := filepath.EvalSymlinks(p.Repo)
	if err != nil {
		return nil, err
	}
	common, err := gitx.CommonDir(p.Repo)
	if err != nil {
		return nil, err
	}
	if len(list) > 0 {
		list = list[1:] // the main checkout is no worktree here
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].Path < list[j].Path })
	out := []worktree{}
	taken := map[string]string{}
	for _, w := range list {
		if w.Bare || w.Prunable {
			continue // a worktree that is gone
		}
		real, err := filepath.EvalSymlinks(w.Path)
		if err != nil || real == realRepo {
			continue
		}
		if st, err := os.Lstat(filepath.Clean(w.Path)); err != nil {
			continue
		} else if !st.IsDir() {
			// One folder is one worktree: a link in a worktree's place leads to another folder.
			e.sayOnce("worktree %s of %s is left out: its folder is a link, or no folder", w.Path, p.ID)
			continue
		}
		name := filepath.Base(filepath.Clean(w.Path))
		if !worktreeRule.MatchString(name) {
			e.sayOnce("worktree %s of %s is left out: its name is not 1 to 128 of A-Z a-z 0-9 . _ -, starting with a letter or a digit", w.Path, p.ID)
			continue
		}
		if first, ok := taken[name]; ok {
			e.sayOnce("worktree %s of %s is left out: %s has its name already", w.Path, p.ID, first)
			continue
		}
		// It really is a worktree of this repository: its own top, sharing the project's git folder.
		if c, err := gitx.CommonDir(real); err != nil || c != common || !gitx.IsOwnRepo(real) {
			e.sayOnce("worktree %s of %s is left out: its folder is no worktree of the project's repository", w.Path, p.ID)
			continue
		}
		taken[name] = w.Path
		out = append(out, worktree{Name: name, Dir: real, Path: w.Path, Head: w.Head, Branch: w.Branch})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// wtFresh is how long a name git did not list is refused without asking git again: a caller that
// goes on naming a worktree that is gone does not make the hub list them each time, and a
// worktree made a moment ago is found at its first naming.
const wtFresh = 500 * time.Millisecond

// keepWorktreesLocked keeps a listing as the project's worktrees now.
func (e *Engine) keepWorktreesLocked(project string, list []worktree) {
	e.wts[project], e.wtsAt[project] = list, time.Now()
}

// worktreesChangedLocked tells the stream (worktrees.changed) when anything of a project's
// worktrees' entries is no longer what the stream was last told: a worktree came or went, its
// holder changed, or its counts, what its holder has not read or whether it is settled changed.
func (e *Engine) worktreesChangedLocked(project string) {
	p, err := e.projectRow(project)
	if err != nil || p == nil || !p.There {
		return
	}
	states, err := e.worktreeStatesLocked(p, e.worktreesLocked(p))
	if err != nil {
		return
	}
	b, _ := json.Marshal(states)
	if old, told := e.wtTold[project]; told && old == string(b) {
		return
	} else if !told && len(states) == 0 {
		e.wtTold[project] = string(b)
		return
	}
	e.wtTold[project] = string(b)
	e.emit("worktrees.changed", map[string]any{"project": project})
}

// refreshWorktreesLocked reads a project's worktrees from git now. A listing that fails keeps the
// one before.
func (e *Engine) refreshWorktreesLocked(p *Project) []worktree {
	if !p.There {
		return nil
	}
	list, err := e.listWorktrees(p)
	if err != nil {
		e.sayOnce("list the worktrees of %s: %v", p.ID, err)
		return e.wts[p.ID]
	}
	e.keepWorktreesLocked(p.ID, list)
	e.worktreesChangedLocked(p.ID)
	return list
}

// worktreesLocked answers a project's worktrees as the last look found them, looking now when
// none was made.
func (e *Engine) worktreesLocked(p *Project) []worktree {
	if _, ok := e.wtsAt[p.ID]; !ok {
		return e.refreshWorktreesLocked(p)
	}
	return e.wts[p.ID]
}

// worktreeLocked answers one worktree of a project by its name. A name the last look does not
// hold, or one whose folder is no folder any more, is looked for in git again; the refusal names
// the project's worktrees.
func (e *Engine) worktreeLocked(p *Project, name string) (*worktree, error) {
	if !worktreeRule.MatchString(name) {
		return nil, invalid("%q is no worktree's name%s", name, namedWorktrees(e.worktreesLocked(p)))
	}
	find := func(list []worktree) *worktree {
		for i := range list {
			if list[i].Name == name {
				return &list[i]
			}
		}
		return nil
	}
	if w := find(e.worktreesLocked(p)); w != nil {
		if st, err := os.Lstat(w.Dir); err == nil && st.IsDir() {
			return w, nil
		}
		if w := find(e.refreshWorktreesLocked(p)); w != nil {
			return w, nil
		}
	} else if key := p.ID + "\x1f" + name; time.Since(e.wtMissed[key]) >= wtFresh {
		if w := find(e.refreshWorktreesLocked(p)); w != nil {
			return w, nil
		}
		for k, at := range e.wtMissed {
			if time.Since(at) >= wtFresh {
				delete(e.wtMissed, k)
			}
		}
		e.wtMissed[key] = time.Now()
	}
	return nil, notFound("no worktree %q in %s%s", name, p.ID, namedWorktrees(e.wts[p.ID]))
}

// namedWorktrees ends a refusal with a project's worktrees.
func namedWorktrees(list []worktree) string {
	if len(list) == 0 {
		return "; it has no worktrees"
	}
	names := make([]string, len(list))
	for i, w := range list {
		names[i] = w.Name
	}
	return "; its worktrees are: " + strings.Join(names, ", ")
}

// WorktreeState is a worktree of a project as the worktrees request and items answer it: where
// it lies, its branch and the commit its HEAD names, the agent that holds it (null for none), the
// names of its OpenSpec changes (every <name> with a file in review under
// openspec/changes/<name>/), how many of its items wait for master (waits), hold master's
// comments (commented) and are approved, how many approvals wait for master's Send (held), how
// many things master sent and its holder has not read (unread) and since when ("" when none), and
// whether it is settled: it has items, every one approved and sent, none holding comments, none
// whose note waits.
type WorktreeState struct {
	Name        string   `json:"name"`
	Path        string   `json:"path"`
	Branch      string   `json:"branch"`
	Head        string   `json:"head"`
	Holder      *Holder  `json:"holder"`
	Openspec    []string `json:"openspec"`
	Waits       int      `json:"waits"`
	Commented   int      `json:"commented"`
	Approved    int      `json:"approved"`
	Held        int      `json:"held"`
	Unread      int      `json:"unread"`
	UnreadSince string   `json:"unread_since"`
	Settled     bool     `json:"settled"`
}

// WorktreePage is one worktree with what it holds: the worktree as the list gives it, its items as
// items lists them, its questions not yet dropped (those not answered, and those whose answer its
// holder has not read) and its notices that stand.
type WorktreePage struct {
	Project   string        `json:"project"`
	Worktree  WorktreeState `json:"worktree"`
	Items     []Item        `json:"items"`
	Questions []Question    `json:"questions"`
	Notices   []Notice      `json:"notices"`
}

// changeOf answers the OpenSpec change a path of a worktree belongs to: <name> for a file under
// openspec/changes/<name>/; "" for any other, and for what lies under the archive.
func changeOf(rel string) string {
	parts := strings.Split(rel, "/")
	if len(parts) < 4 || parts[0] != docsFolder || parts[1] != "changes" || parts[2] == "archive" {
		return ""
	}
	return parts[2]
}

// worktreeStatesLocked answers a project's worktrees, by name, each with its counts.
func (e *Engine) worktreeStatesLocked(p *Project, list []worktree) ([]WorktreeState, error) {
	type count struct {
		items, open int
		changes     map[string]bool
	}
	holders, err := e.holdersLocked(p.ID)
	if err != nil {
		return nil, err
	}
	unread, err := e.unreadLocked(p.ID)
	if err != nil {
		return nil, err
	}
	out := make([]WorktreeState, len(list))
	counts := map[string]*count{}
	at := map[string]int{}
	for i, w := range list {
		out[i] = WorktreeState{Name: w.Name, Path: w.Dir, Branch: w.Branch, Head: w.Head, Holder: holders[w.Name], Openspec: []string{},
			Unread: unread[w.Name].N, UnreadSince: unread[w.Name].Since}
		counts[w.Name], at[w.Name] = &count{changes: map[string]bool{}}, i
	}
	rows, err := e.db.Query(`SELECT r.worktree, r.item, r.kind, r.state, r.held, r.note, r.note_done,
		(SELECT count(*) FROM comments c WHERE c.project = r.project AND c.item = r.item)
		FROM reviews r WHERE r.project = ? ORDER BY r.item`, p.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var wt, item, kind, state, note string
		var held, done bool
		var comments int
		if err := rows.Scan(&wt, &item, &kind, &state, &held, &note, &done, &comments); err != nil {
			return nil, err
		}
		c := counts[wt]
		if c == nil {
			continue // its worktree is gone: its rows go with it
		}
		s := &out[at[wt]]
		if state == "standing" {
			// A document's PDF, open for comments, waits for no one; but master's comments on it
			// hold the worktree back from settled until its holder deals with them, as any
			// item's do: a merge that removed the worktree would lose them.
			if comments > 0 {
				c.open++
			}
			continue
		}
		if kind != "outer" {
			if change := changeOf(strings.TrimPrefix(item, wt+":")); change != "" {
				c.changes[change] = true
			}
		}
		if state == "evidence" && comments == 0 {
			continue
		}
		c.items++
		switch state {
		case "needs_review":
			s.Waits++
		case "commented":
			s.Commented++
		case "approved":
			s.Approved++
		}
		if held {
			s.Held++
		}
		if state != "approved" || held || comments > 0 || (note != "" && !done) {
			c.open++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		c := counts[out[i].Name]
		for change := range c.changes {
			out[i].Openspec = append(out[i].Openspec, change)
		}
		sort.Strings(out[i].Openspec)
		out[i].Settled = c.items > 0 && c.open == 0
	}
	return out, nil
}

// Worktrees answers a project's worktrees as git lists them now, by name.
func (e *Engine) Worktrees(project string) ([]WorktreeState, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.project(project)
	if err != nil {
		return nil, err
	}
	return e.worktreeStatesLocked(p, e.refreshWorktreesLocked(p))
}

// Worktree answers one worktree of a project with its items, its questions not yet dropped and
// its notices that stand.
func (e *Engine) Worktree(project, name string) (*WorktreePage, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return nil, err
	}
	list := e.refreshWorktreesLocked(p)
	if _, err := e.worktreeLocked(p, name); err != nil {
		return nil, err
	}
	e.sweepLocked(p.ID, true)
	states, err := e.worktreeStatesLocked(p, list)
	if err != nil {
		return nil, err
	}
	page := &WorktreePage{Project: p.ID}
	for _, s := range states {
		if s.Name == name {
			page.Worktree = s
		}
	}
	if page.Items, err = e.itemsLocked(true, `WHERE project = ? AND worktree = ?`, p.ID, name); err != nil {
		return nil, err
	}
	if page.Questions, err = e.questionsLocked(`WHERE project = ? AND worktree = ?`, p.ID, name); err != nil {
		return nil, err
	}
	// A done notice stands until master knows it; one of what was not picked up once it stands,
	// until it is settled.
	page.Notices, err = e.noticesLocked(`WHERE project = ? AND worktree = ? AND settled = '' AND known = '' AND (kind != 'not_picked_up' OR text != '')`, p.ID, name)
	if err != nil {
		return nil, err
	}
	return page, nil
}

// settledLocked answers the settled worktrees of a project.
func (e *Engine) settledLocked(p *Project) []WorktreeState {
	all, err := e.worktreeStatesLocked(p, e.worktreesLocked(p))
	if err != nil {
		return nil
	}
	out := []WorktreeState{}
	for _, w := range all {
		if w.Settled {
			out = append(out, w)
		}
	}
	return out
}
