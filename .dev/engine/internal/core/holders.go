package core

// Holders. One agent holds a worktree: the agent that works in it. It takes the worktree with
// take, naming its working folder; taking a worktree that is held replaces its holder, and every
// later call with the old agent id is refused. Everything master sends about a worktree goes to
// its holder now; a new holder is told again everything that is still open.

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"
)

// Clients are the types of an agent: the CLI it runs in.
var Clients = map[string]bool{"cc": true, "cx": true, "ag": true}

// clientName refuses a type that is none of the three.
func clientName(client string) error {
	if !Clients[client] {
		return invalid("an agent's type is cc (Claude Code), cx (Codex) or ag (Antigravity), as the hub's MCP server was started with it (--client); %q is none", client)
	}
	return nil
}

// Holder is the agent that holds a worktree: its type, the Orca terminal it runs in (empty when it
// named none), which holder of the worktree it is, counted from 1, and since when.
type Holder struct {
	Client   string `json:"client"`
	Terminal string `json:"terminal"`
	Gen      int64  `json:"gen"`
	Since    string `json:"since"`
}

// agent is a holder as a call names it.
type agent struct {
	ID       string
	Project  string
	Worktree string
	Holder
}

// AgentID is how the holder of a worktree is named: <project>/<worktree>~<gen>.
func AgentID(project, worktree string, gen int64) string {
	return fmt.Sprintf("%s/%s~%d", project, worktree, gen)
}

// splitAgent reads an agent id.
func splitAgent(id string) (project, worktree string, gen int64, ok bool) {
	rest, g, found := cutLast(id, "~")
	if !found {
		return "", "", 0, false
	}
	gen, err := strconv.ParseInt(g, 10, 64)
	if err != nil || gen < 1 || strconv.FormatInt(gen, 10) != g {
		return "", "", 0, false
	}
	project, worktree, found = strings.Cut(rest, "/")
	if !found || !nameRule.MatchString(project) || !worktreeRule.MatchString(worktree) {
		return "", "", 0, false
	}
	return project, worktree, gen, true
}

// cutLast cuts s around the last sep.
func cutLast(s, sep string) (before, after string, found bool) {
	i := strings.LastIndex(s, sep)
	if i < 0 {
		return s, "", false
	}
	return s[:i], s[i+len(sep):], true
}

// holderLocked answers the holder of a worktree; nil when nobody holds it.
func (e *Engine) holderLocked(project, worktree string) (*Holder, error) {
	var h Holder
	err := e.db.QueryRow(`SELECT client, terminal, gen, since FROM holders WHERE project = ? AND worktree = ?`, project, worktree).
		Scan(&h.Client, &h.Terminal, &h.Gen, &h.Since)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &h, nil
}

// holdersLocked answers the holders of a project's worktrees, by worktree.
func (e *Engine) holdersLocked(project string) (map[string]*Holder, error) {
	rows, err := e.db.Query(`SELECT worktree, client, terminal, gen, since FROM holders WHERE project = ?`, project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*Holder{}
	for rows.Next() {
		var wt string
		var h Holder
		if err := rows.Scan(&wt, &h.Client, &h.Terminal, &h.Gen, &h.Since); err != nil {
			return nil, err
		}
		out[wt] = &h
	}
	return out, rows.Err()
}

// agentLocked answers the holder an agent id names, with its project. An id of a holder that was
// replaced is refused (409 replaced) in words that name the holder now: the old agent stops.
func (e *Engine) agentLocked(id string) (*agent, *Project, error) {
	project, worktree, gen, ok := splitAgent(id)
	if !ok {
		return nil, nil, invalid("an agent is named <project>/<worktree>~<n>, as take answered it; %q is not", id)
	}
	p, err := e.projectThere(project)
	if err != nil {
		return nil, nil, err
	}
	if _, err := e.worktreeLocked(p, worktree); err != nil {
		return nil, nil, err
	}
	h, err := e.holderLocked(project, worktree)
	if err != nil {
		return nil, nil, err
	}
	switch {
	case h == nil:
		return nil, nil, notFound("no agent %q: nobody holds %s/%s now; take it first (take)", id, project, worktree)
	case gen < h.Gen:
		return nil, nil, replaced("%s no longer holds %s/%s: %s holds it since %s. Stop working there and call no tool of the hub for it", id, project, worktree, h.Client, h.Since)
	case gen > h.Gen:
		return nil, nil, notFound("no agent %q: the holder of %s/%s is %s", id, project, worktree, AgentID(project, worktree, h.Gen))
	}
	return &agent{ID: id, Project: project, Worktree: worktree, Holder: *h}, p, nil
}

// Holds refuses a holder's call (read, review, ask, done) that comes from an agent of another type
// than the holder the id names: the type is the word of the hub's own MCP server, never the
// agent's. An id of a holder that was replaced is refused as every call with it is.
func (e *Engine) Holds(client, id string) error {
	if err := clientName(client); err != nil {
		return err
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	a, _, err := e.agentLocked(id)
	if err != nil {
		return err
	}
	if a.Client != client {
		return conflict("%s is held by an agent of type %s, and this call comes from %s: only the holder calls read, review, ask and done; take the worktree (take) if master moved it to you", id, a.Client, client)
	}
	return nil
}

// CheckClient refuses a type that is none of the three.
func CheckClient(client string) error { return clientName(client) }

// TakeIn is an agent's take as it is given: its working folder, the Orca terminal it runs in, and
// the id it already holds, if any.
type TakeIn struct {
	Dir      string `json:"dir"`
	Terminal string `json:"terminal"`
	Agent    string `json:"agent"`
}

// Replaced is the holder a take replaced.
type Replaced struct {
	Client string `json:"client"`
	Since  string `json:"since"`
}

// TakeResult is what take answers: the agent's id, its project and worktree, where they lie, who
// held the worktree before, and how many things wait to be read.
type TakeResult struct {
	Agent    string    `json:"agent"`
	Project  string    `json:"project"`
	Worktree string    `json:"worktree"`
	Path     string    `json:"path"`
	Repo     string    `json:"repo"`
	Replaced *Replaced `json:"replaced"`
	Unread   int       `json:"unread"`
	Next     string    `json:"next"`
}

// Take makes the caller, an agent of type client, the holder of the worktree its working folder
// lies in: the hub finds the project and the worktree by the folders git lists, links resolved.
// Taking again what the caller's own id holds changes nothing; any other take replaces the
// holder, and everything still open counts as unread again for the new one.
func (e *Engine) Take(client string, in TakeIn) (*TakeResult, error) {
	if err := clientName(client); err != nil {
		return nil, err
	}
	terminal := strings.TrimSpace(in.Terminal)
	if len(terminal) > 200 || strings.IndexFunc(terminal, unicode.IsControl) >= 0 {
		return nil, invalid("terminal is the Orca terminal's handle: one line of at most 200 characters")
	}
	if !filepath.IsAbs(in.Dir) {
		return nil, invalid("dir is the full path of your working folder; %q is not one", in.Dir)
	}
	dir, err := filepath.EvalSymlinks(in.Dir)
	if err != nil {
		return nil, notFound("no folder %s", in.Dir)
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return nil, notFound("%s is no folder", in.Dir)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.scanLocked()
	ps, err := e.projectsLocked()
	if err != nil {
		return nil, err
	}
	var p *Project
	var w *worktree
	var main *Project // the project whose main checkout holds dir
	// find looks for the innermost worktree that holds dir, among the worktrees list answers.
	find := func(list func(*Project) []worktree) {
		p, w = nil, nil
		for i := range ps {
			if !ps[i].There {
				continue
			}
			for _, cand := range list(&ps[i]) {
				if (dir == cand.Dir || within(dir, cand.Dir)) && (w == nil || len(cand.Dir) > len(w.Dir)) {
					c := cand
					p, w = &ps[i], &c
				}
			}
		}
	}
	// The project is the one whose worktrees, as the last look found them, hold the folder: git
	// is asked again about that project alone. Only a folder no known worktree holds (one made a
	// moment ago) makes the hub ask git about every project.
	find(e.worktreesLocked)
	if known := p; known != nil {
		find(func(q *Project) []worktree {
			if q.ID == known.ID {
				return e.refreshWorktreesLocked(q)
			}
			return nil
		})
	}
	if w == nil {
		find(e.refreshWorktreesLocked)
	}
	for i := range ps {
		if repo, err := filepath.EvalSymlinks(ps[i].Repo); ps[i].There && err == nil && (dir == repo || within(dir, repo)) {
			main = &ps[i]
		}
	}
	if w == nil {
		if main != nil {
			return nil, invalid("%s lies in the main checkout of %s, which holds what is merged and is held by no agent: work in a worktree of it and take that%s",
				in.Dir, main.ID, namedWorktrees(e.wts[main.ID]))
		}
		return nil, notFound("%s lies in no worktree of a project%s", in.Dir, e.namedProjectsLocked())
	}
	h, err := e.holderLocked(p.ID, w.Name)
	if err != nil {
		return nil, err
	}
	res := &TakeResult{Project: p.ID, Worktree: w.Name, Path: w.Dir, Repo: p.Repo}
	if h != nil && h.Client == client && in.Agent != "" && in.Agent == AgentID(p.ID, w.Name, h.Gen) {
		// The caller's own id holds it already: the holder stays as it is. Only the terminal it
		// names now, when it names another, is kept, so that the wake reaches it where it runs.
		res.Agent = in.Agent
		if terminal != "" && terminal != h.Terminal {
			if _, err := e.db.Exec(`UPDATE holders SET terminal = ? WHERE project = ? AND worktree = ?`, terminal, p.ID, w.Name); err != nil {
				return nil, err
			}
		}
	} else {
		// gen counts the worktree's holders from 1. A worktree that went and came back under its
		// name while the hub ran counts on, so that an id of before names no later holder.
		gen := e.goneGen[p.ID+"\x1f"+w.Name] + 1
		if h != nil {
			gen = h.Gen + 1
			res.Replaced = &Replaced{Client: h.Client, Since: h.Since}
		}
		err = e.tx(func(tx *sql.Tx) error {
			if _, err := tx.Exec(`INSERT INTO holders (project, worktree, client, terminal, gen, since) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT (project, worktree) DO UPDATE SET client = excluded.client, terminal = excluded.terminal, gen = excluded.gen, since = excluded.since`,
				p.ID, w.Name, client, terminal, gen, now()); err != nil {
				return err
			}
			// A new holder is told everything that is still open: every comment still on the
			// worktree's items and every approval sent whose note still waits count as unread
			// again; an answer not yet read is unread as it is.
			if _, err := tx.Exec(`UPDATE comments SET read = 0 WHERE project = ?1 AND read = 1
				AND item IN (SELECT item FROM reviews WHERE project = ?1 AND worktree = ?2)`, p.ID, w.Name); err != nil {
				return err
			}
			_, err := tx.Exec(`UPDATE reviews SET news = 1 WHERE project = ? AND worktree = ? AND state = 'approved' AND held = 0 AND note != '' AND note_done = 0`, p.ID, w.Name)
			return err
		})
		if err != nil {
			return nil, err
		}
		res.Agent = AgentID(p.ID, w.Name, gen)
		// The checks of the new holder's own type no longer stand: each item says so.
		e.tellWorktreeItemsLocked(p.ID, w.Name)
	}
	unread, err := e.unreadLocked(p.ID)
	if err != nil {
		return nil, err
	}
	res.Unread = unread[w.Name].N
	res.Next = "You hold " + p.ID + "/" + w.Name + ". Call read with this agent id for what master sent for it; items answers where every item stands. When the hub tells your terminal that master sent something, call read."
	e.worktreesChangedLocked(p.ID)
	return res, nil
}

// tellWorktreeItemsLocked tells the stream every item of a worktree again, as it is now.
func (e *Engine) tellWorktreeItemsLocked(project, worktree string) {
	items, _ := e.names(`SELECT item FROM reviews WHERE project = ? AND worktree = ? ORDER BY item`, project, worktree)
	for _, item := range items {
		e.tellItemLocked(project, item)
	}
	if len(items) > 0 {
		e.emit("inbox.changed", map[string]any{"project": project})
	}
}

// Unread is what master sent about a worktree and its holder has not read: how many things, and
// since when ("" when nothing is unread).
type Unread struct {
	N     int
	Since string
}

// unreadLocked counts, per worktree of a project, what master sent and its holder has not read:
// each comment not read, each approval sent and not read, each answer (an answer that was read is
// dropped with its question), and since when: the time of the oldest of them (a comment's Send,
// an approval, an answer), whoever held the worktree then.
func (e *Engine) unreadLocked(project string) (map[string]Unread, error) {
	out := map[string]Unread{}
	for _, q := range []string{
		`SELECT r.worktree, count(*), min(c.at) FROM comments c JOIN reviews r ON r.project = c.project AND r.item = c.item
			WHERE c.project = ? AND c.read = 0 GROUP BY r.worktree`,
		`SELECT worktree, count(*), min(at) FROM reviews WHERE project = ? AND news = 1 GROUP BY worktree`,
		`SELECT worktree, count(*), min(answered_at) FROM questions WHERE project = ? AND answer != '' GROUP BY worktree`,
	} {
		rows, err := e.db.Query(q, project)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var wt, since string
			var n int
			if err := rows.Scan(&wt, &n, &since); err != nil {
				rows.Close()
				return nil, err
			}
			u := out[wt]
			u.N += n
			if u.Since == "" || since < u.Since {
				u.Since = since
			}
			out[wt] = u
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// ownItem writes an item as an agent names it for a worktree, the hub's way: a path from the
// worktree's top (src/loss.py), or the whole name (add-head:src/loss.py). The whole name of an
// item of another worktree of the project is refused.
func (e *Engine) ownItemLocked(p *Project, worktree, item string) (string, error) {
	if rest, ok := strings.CutPrefix(item, worktree+":"); ok && strings.TrimSpace(rest) != "" {
		return item, nil
	}
	if other, _, found := strings.Cut(item, ":"); found && other != worktree && worktreeRule.MatchString(other) {
		for _, w := range e.worktreesLocked(p) {
			if w.Name == other {
				return "", invalid("%s is an item of the worktree %s, not of %s: name an item of %s, by its path from the worktree's top", item, other, worktree, worktree)
			}
		}
	}
	if strings.TrimSpace(item) == "" {
		return "", invalid("item is required: a path from the worktree's top (src/loss.py), or the whole name (%s:src/loss.py)", worktree)
	}
	return worktree + ":" + item, nil
}
