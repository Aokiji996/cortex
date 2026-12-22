package core

// The coordinator of a project. The coordinator is the one session master talks with; it starts
// agents and worktrees outside the hub. It names the Orca terminal it runs in for a project, and
// from then on one line told for that project is sent to that terminal through Orca's command
// line, as the wake is. The hub keeps the terminal and nothing of a line: a line that cannot be
// sent is refused, and its caller keeps it.

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Coordinator is the coordinator of a project: the Orca terminal it named ("" while none is
// named) and since when.
type Coordinator struct {
	Project  string `json:"project"`
	Terminal string `json:"terminal"`
	Since    string `json:"since"`
}

// LineSent is the answer to a line that reached the coordinator's terminal.
type LineSent struct {
	Project  string `json:"project"`
	Terminal string `json:"terminal"`
	Sent     bool   `json:"sent"`
}

// maxLine is how many characters one line to the coordinator holds at most.
const maxLine = 2000

func (e *Engine) coordinatorLocked(project string) (Coordinator, error) {
	c := Coordinator{Project: project}
	err := e.db.QueryRow(`SELECT terminal, since FROM coordinators WHERE project = ?`, project).Scan(&c.Terminal, &c.Since)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return c, err
	}
	return c, nil
}

// Coordinator answers the coordinator of a project that is there.
func (e *Engine) Coordinator(project string) (Coordinator, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return Coordinator{}, err
	}
	return e.coordinatorLocked(p.ID)
}

// SetCoordinator names the terminal of a project's coordinator, in place of the one named before;
// an empty terminal names none. Naming the terminal that is named already changes nothing.
func (e *Engine) SetCoordinator(project, terminal string) (Coordinator, error) {
	terminal = strings.TrimSpace(terminal)
	if utf8.RuneCountInString(terminal) > 200 || strings.IndexFunc(terminal, unicode.IsControl) >= 0 {
		return Coordinator{}, invalid("terminal is the Orca terminal's handle: one line of at most 200 characters")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	p, err := e.projectThere(project)
	if err != nil {
		return Coordinator{}, err
	}
	was, err := e.coordinatorLocked(p.ID)
	if err != nil || was.Terminal == terminal {
		return was, err
	}
	if terminal == "" {
		_, err = e.db.Exec(`DELETE FROM coordinators WHERE project = ?`, p.ID)
	} else {
		_, err = e.db.Exec(`INSERT INTO coordinators (project, terminal, since) VALUES (?, ?, ?)
			ON CONFLICT (project) DO UPDATE SET terminal = excluded.terminal, since = excluded.since`, p.ID, terminal, now())
	}
	if err != nil {
		return was, err
	}
	c, err := e.coordinatorLocked(p.ID)
	if err != nil {
		return c, err
	}
	if terminal == "" {
		e.cfg.Log("coordinator %s: none", p.ID)
	} else {
		e.cfg.Log("coordinator %s: terminal %s", p.ID, terminal)
	}
	e.emit("coordinator.changed", map[string]any{"project": p.ID})
	return c, nil
}

// TellCoordinator sends one line to the terminal of a project's coordinator, through Orca's
// command line, and answers once Orca took it. It is refused when no coordinator is named (409),
// when the hub wakes no one, or when Orca did not take the line (502): the hub keeps no line.
func (e *Engine) TellCoordinator(ctx context.Context, project, line string) (LineSent, error) {
	line = strings.TrimSpace(line)
	if line == "" || utf8.RuneCountInString(line) > maxLine || strings.IndexFunc(line, unicode.IsControl) >= 0 {
		return LineSent{}, invalid("line is one line of 1 to %d characters", maxLine)
	}
	e.mu.Lock()
	p, err := e.projectThere(project)
	var c Coordinator
	if err == nil {
		c, err = e.coordinatorLocked(p.ID)
	}
	stopping := false
	select {
	case <-e.stop:
		stopping = true
	default:
		e.waking.Add(1) // counted under the lock: Close waits for a line under way
	}
	e.mu.Unlock()
	if stopping {
		return LineSent{}, &Error{Status: http.StatusServiceUnavailable, Code: "unavailable", Message: "the hub is stopping: the line is not sent"}
	}
	defer e.waking.Done()
	if err != nil {
		return LineSent{}, err
	}
	if c.Terminal == "" {
		return LineSent{}, conflict("no coordinator is named for %s: the line is not sent", p.ID)
	}
	if e.cfg.Wake == nil {
		return LineSent{}, &Error{Status: http.StatusBadGateway, Code: "unavailable", Message: "the hub has no command to reach a terminal (--orca): the line is not sent"}
	}
	ctx, cancel := context.WithTimeout(ctx, wakeTimeout)
	defer cancel()
	done := make(chan struct{})
	go func() {
		select {
		case <-e.stop:
			cancel()
		case <-done:
		}
	}()
	err = e.cfg.Wake(ctx, Wake{Terminal: c.Terminal, Project: p.ID, Line: line})
	close(done)
	if err != nil {
		e.cfg.Log("line for the coordinator of %s (%s): %v", p.ID, c.Terminal, err)
		return LineSent{}, &Error{Status: http.StatusBadGateway, Code: "unavailable",
			Message: "the line did not reach the coordinator of " + p.ID + " at terminal " + c.Terminal + ": " + err.Error()}
	}
	e.cfg.Log("line for the coordinator of %s sent to %s", p.ID, c.Terminal)
	return LineSent{Project: p.ID, Terminal: c.Terminal, Sent: true}, nil
}
