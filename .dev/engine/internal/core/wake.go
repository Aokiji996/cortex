package core

// The wake. When a Send, or an answer on its own, gives a holder something to read and that
// holder named a terminal, the hub tells that terminal through Orca's command line: one status
// message per holder, which says that master sent something for <project>/<worktree> and to call
// read. It carries none of master's words. It is tried once per Send and once more when what was
// sent stands unread after PickupAfter; a wake that fails is said in the log and changes nothing:
// what was sent waits in the store.

import (
	"bytes"
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"hub/internal/sys"
)

// Wake is one holder to wake: the terminal it named, its worktree and its agent id. With Line it
// is one line for a project's coordinator (coordinator.go): the line is the message's body.
type Wake struct {
	Terminal string
	Project  string
	Worktree string
	Agent    string
	Line     string
}

// Subject is the subject of the status message a wake sends.
func (w Wake) Subject() string {
	if w.Line != "" {
		return "hub: a line for the coordinator of " + w.Project
	}
	return "hub: master sent something for " + w.Project + "/" + w.Worktree
}

// Body is the body of the status message a wake sends.
func (w Wake) Body() string {
	if w.Line != "" {
		return w.Line
	}
	return "Call the hub's tool read with agent " + w.Agent + "."
}

// wakeTimeout is how long one wake may take.
const wakeTimeout = 10 * time.Second

// OrcaWake answers the wake that runs Orca's command line, the program at path:
//
//	<orca> orchestration send --to <terminal> --from <terminal> --type status --subject <subject> --body <body>
//
// The sender named is the terminal the wake goes to. Orca takes a message only from a terminal: a
// hub that runs as a service is in none, and without a sender Orca refuses the message
// (no_active_sender_terminal). The wake carries none of master's words and asks for no answer, so
// the holder's own terminal stands as its sender and no other session has to be alive for it.
// The program is run directly, with no shell, and ends with the wake's time at the latest.
func OrcaWake(path string) func(ctx context.Context, w Wake) error {
	return func(ctx context.Context, w Wake) error {
		cmd := exec.CommandContext(ctx, path, "orchestration", "send", "--to", w.Terminal, "--from", w.Terminal,
			"--type", "status", "--subject", w.Subject(), "--body", w.Body())
		var out bytes.Buffer
		cmd.Stdout, cmd.Stderr = &out, &out
		cmd.WaitDelay = time.Second
		sys.Quiet(cmd)
		if err := cmd.Run(); err != nil {
			said := strings.TrimSpace(out.String())
			if len(said) > 300 {
				said = said[:300]
			}
			if ctx.Err() != nil {
				return fmt.Errorf("it did not end in time: %s", said)
			}
			return fmt.Errorf("%v: %s", err, said)
		}
		return nil
	}
}

// WakeState says whether the wake has a command: "ready", or "off" for a hub that wakes no one.
func (e *Engine) WakeState() string {
	if e.cfg.Wake == nil {
		return "off"
	}
	return "ready"
}

// wake wakes each holder, never holding the caller: every wake runs by itself, outside the
// hub's lock, and ends after wakeTimeout at the latest. A wake that fails is said in the log.
func (e *Engine) wake(list []Wake) {
	if e.cfg.Wake == nil {
		return
	}
	select {
	case <-e.stop:
		return // the hub is stopping: what was sent waits in the store
	default:
	}
	for _, w := range list {
		e.waking.Add(1)
		go func() {
			defer e.waking.Done()
			ctx, cancel := context.WithTimeout(context.Background(), wakeTimeout)
			defer cancel()
			done := make(chan struct{})
			go func() {
				select {
				case <-e.stop:
					cancel()
				case <-done:
				}
			}()
			err := e.cfg.Wake(ctx, w)
			close(done)
			if err != nil {
				e.cfg.Log("wake %s (%s/%s): %v", w.Terminal, w.Project, w.Worktree, err)
			}
		}()
	}
}
