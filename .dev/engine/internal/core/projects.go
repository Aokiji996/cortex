package core

// Projects are found, never made. A project is a folder <workspace>/01-projects/<name> or
// <workspace>/03-present/<name> that is a git repository of its own (its .git is a folder), holds
// a folder openspec, and whose name fits the rule of a project's name. The hub reads both folders
// at its start, at every tick and when a project is named that it does not know. A name is one
// project: where both folders hold it, the one in 01-projects is the project. A project whose
// folder is gone, or no longer fits, stays in the store until master deletes it: nothing of it is
// watched meanwhile.

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"hub/internal/gitx"
)

// projectsFolders are the folders of the workspace that hold the projects: the research projects
// and the pieces of writing. Where both hold a name, the first one's is the project.
var projectsFolders = []string{"01-projects", "03-present"}

// docsFolder is the folder of a checkout that holds its documents.
const docsFolder = "openspec"

// projectFits says whether dir is a project's folder: a folder, no link, whose .git is a folder
// (a repository of its own, no linked worktree) and that holds a folder openspec.
func projectFits(dir string) bool {
	for _, d := range []string{dir, filepath.Join(dir, ".git"), filepath.Join(dir, docsFolder)} {
		if st, err := os.Lstat(d); err != nil || !st.IsDir() {
			return false
		}
	}
	return true
}

// scanLocked reads the workspace's projects folders: a project seen for the first time gets its
// row, and the stream is told of each project that came, went or came back.
func (e *Engine) scanLocked() {
	found := map[string]string{}
	for _, folder := range projectsFolders {
		top := filepath.Join(e.cfg.Workspace, folder)
		entries, err := os.ReadDir(top)
		if err != nil {
			continue
		}
		for _, en := range entries {
			dir := filepath.Join(top, en.Name())
			if !nameRule.MatchString(en.Name()) || !projectFits(dir) {
				continue
			}
			if first, taken := found[en.Name()]; taken {
				e.sayOnce("the folder %s is left out: %s has the name %s already", dir, first, en.Name())
				continue
			}
			found[en.Name()] = dir
		}
	}
	known := map[string]string{}
	rows, err := e.db.Query(`SELECT id, repo FROM projects`)
	if err != nil {
		return
	}
	for rows.Next() {
		var id, repo string
		rows.Scan(&id, &repo)
		known[id] = repo
	}
	rows.Close()
	for id, dir := range found {
		repo, ok := known[id]
		switch {
		case !ok:
			if _, err := e.db.Exec(`INSERT INTO projects (id, repo, created_at) VALUES (?, ?, ?)`, id, dir, now()); err != nil {
				e.cfg.Log("keep the project %s: %v", id, err)
				continue
			}
			known[id] = dir
		case repo != dir:
			// The workspace moved: the project is where its folder is now.
			if _, err := e.db.Exec(`UPDATE projects SET repo = ? WHERE id = ?`, dir, id); err != nil {
				continue
			}
			known[id] = dir
		}
	}
	for id := range known {
		_, is := found[id]
		was, seen := e.there[id]
		e.there[id] = is
		if seen && was == is {
			continue
		}
		if !is {
			// Nothing of a project that is gone is watched.
			delete(e.wts, id)
			delete(e.wtsAt, id)
			delete(e.wtTold, id)
			delete(e.looked, id)
		}
		if p, err := e.projectRow(id); err == nil && p != nil {
			e.withHeldLocked(p)
			e.emit("projects.changed", map[string]any{"project": p})
			if seen {
				e.emit("inbox.changed", map[string]any{"project": id})
			}
		}
	}
	for id := range e.there {
		if _, ok := known[id]; !ok {
			delete(e.there, id)
		}
	}
}

// projectRow reads a project's row and looks whether its folder is there; nil for no row.
func (e *Engine) projectRow(id string) (*Project, error) {
	var p Project
	err := e.db.QueryRow(`SELECT id, repo, priority, created_at FROM projects WHERE id = ?`, id).Scan(&p.ID, &p.Repo, &p.Priority, &p.At)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p.Docs = filepath.Join(p.Repo, docsFolder)
	p.There = nameRule.MatchString(p.ID) && projectFits(p.Repo)
	return &p, nil
}

// project answers a project, there or gone. One the store does not know is looked for in the
// workspace first; the refusal names the projects that are there.
func (e *Engine) project(id string) (*Project, error) {
	p, err := e.projectRow(id)
	if err == nil && p == nil && nameRule.MatchString(id) {
		e.scanLocked()
		p, err = e.projectRow(id)
	}
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, notFound("no project %q%s", id, e.namedProjectsLocked())
	}
	return p, nil
}

// projectThere answers a project whose folder is there: nothing of a project that is gone is
// watched, and no tool takes it.
func (e *Engine) projectThere(id string) (*Project, error) {
	p, err := e.project(id)
	if err != nil {
		return nil, err
	}
	if !p.There {
		return nil, notFound("project %q is gone: %s is no project's folder now%s", id, p.Repo, e.namedProjectsLocked())
	}
	return p, nil
}

// thereNamesLocked answers the names of the projects that are there.
func (e *Engine) thereNamesLocked() []string {
	ps, _ := e.projectsLocked()
	var names []string
	for _, p := range ps {
		if p.There {
			names = append(names, p.ID)
		}
	}
	return names
}

// namedProjectsLocked ends a refusal with the projects that are there.
func (e *Engine) namedProjectsLocked() string {
	names := e.thereNamesLocked()
	if len(names) == 0 {
		return ", and there are no projects yet"
	}
	return "; the projects are: " + strings.Join(names, ", ")
}

func (e *Engine) names(query string, args ...any) ([]string, error) {
	rows, err := e.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		names = append(names, n)
	}
	return names, rows.Err()
}

// projectsLocked reads every project, higher priority first, then by name, each with how many of
// its approvals wait for master's Send.
func (e *Engine) projectsLocked() ([]Project, error) {
	rows, err := e.db.Query(`SELECT id, repo, priority, created_at,
		(SELECT count(*) FROM reviews r WHERE r.project = projects.id AND r.held = 1) FROM projects ORDER BY priority DESC, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Project{}
	for rows.Next() {
		var p Project
		if err := rows.Scan(&p.ID, &p.Repo, &p.Priority, &p.At, &p.Held); err != nil {
			return nil, err
		}
		p.Docs = filepath.Join(p.Repo, docsFolder)
		p.There = nameRule.MatchString(p.ID) && projectFits(p.Repo)
		out = append(out, p)
	}
	return out, rows.Err()
}

// Projects lists every project the store knows, after a look at the workspace.
func (e *Engine) Projects() ([]Project, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.scanLocked()
	return e.projectsLocked()
}

// DeleteProject forgets a project that is gone: its row, its holders and everything else the hub
// holds of it. It is refused while the folder is there. The folder and its history are never
// touched; the hub's own refs in it are removed when it can still be reached.
func (e *Engine) DeleteProject(id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.scanLocked()
	p, err := e.project(id)
	if err != nil {
		return err
	}
	if p.There {
		return conflict("project %q is there (%s): only a project whose folder is gone is forgotten", id, p.Repo)
	}
	err = e.tx(func(tx *sql.Tx) error {
		for _, q := range []string{`DELETE FROM projects WHERE id = ?`, `DELETE FROM holders WHERE project = ?`,
			`DELETE FROM reviews WHERE project = ?`, `DELETE FROM comments WHERE project = ?`, `DELETE FROM questions WHERE project = ?`,
			`DELETE FROM checks WHERE project = ?`, `DELETE FROM notices WHERE project = ?`,
			`DELETE FROM told WHERE project = ?`, `DELETE FROM messages WHERE project = ?`, `DELETE FROM built WHERE project = ?`,
			`DELETE FROM coordinators WHERE project = ?`} {
			if _, err := tx.Exec(q, id); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := gitx.DropAll(p.Repo); err != nil {
		e.cfg.Log("delete %s: refs left in %s: %v", id, filepath.Base(p.Repo), err)
	}
	for k := range e.missing {
		if strings.HasPrefix(k, "i:"+id+"\x1f") || strings.HasPrefix(k, "w:"+id+"\x1f") {
			delete(e.missing, k)
		}
	}
	for k := range e.seen {
		if strings.HasPrefix(k, "i:"+id+"\x1f") {
			delete(e.seen, k)
		}
	}
	for k := range e.deleted {
		if strings.HasPrefix(k, "i:"+id+"\x1f") {
			delete(e.deleted, k)
		}
	}
	for k := range e.bases {
		if strings.HasPrefix(k, id+"\x1f") {
			delete(e.bases, k)
		}
	}
	delete(e.looked, id)
	delete(e.there, id)
	delete(e.wts, id)
	delete(e.wtsAt, id)
	delete(e.wtTold, id)
	if b := e.builder; b != nil {
		b.mu.Lock()
		delete(b.known, id)
		b.mu.Unlock()
	}
	if e.cfg.Notify != nil {
		e.cfg.Notify.forgetProject(id)
	}
	e.emit("projects.changed", map[string]any{"deleted": id})
	e.emit("inbox.changed", map[string]any{"project": id})
	e.emit("notices.changed", map[string]any{"project": id})
	return nil
}

// ReadPriority reads master's priority from a request's body {priority}: a whole number, and
// nothing else beside it.
func ReadPriority(raw []byte) (int64, error) {
	var body map[string]json.RawMessage
	if err := json.Unmarshal(raw, &body); err != nil || body == nil {
		return 0, invalid("send {priority}, priority a whole number")
	}
	for k := range body {
		if k != "priority" {
			return 0, invalid("send {priority} alone; %q is not taken", k)
		}
	}
	v, ok := body["priority"]
	if !ok {
		return 0, invalid("send {priority}, priority a whole number")
	}
	bad := invalid("priority is a whole number")
	d := json.NewDecoder(bytes.NewReader(v))
	d.UseNumber()
	var got any
	if err := d.Decode(&got); err != nil {
		return 0, bad
	}
	n, ok := got.(json.Number)
	if !ok || strings.ContainsAny(string(n), ".eE") {
		return 0, bad
	}
	p, err := n.Int64()
	if err != nil {
		return 0, bad
	}
	return p, nil
}

// SetProjectPriority is master's priority of a project.
func (e *Engine) SetProjectPriority(id string, priority int64) (*Project, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.project(id)
	if err != nil {
		return nil, err
	}
	if _, err := e.db.Exec(`UPDATE projects SET priority = ? WHERE id = ?`, priority, id); err != nil {
		return nil, err
	}
	p.Priority = priority
	e.withHeldLocked(p)
	e.emit("projects.changed", map[string]any{"project": p})
	e.emit("inbox.changed", map[string]any{"project": id})
	return p, nil
}
