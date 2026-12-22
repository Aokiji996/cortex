package engine

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"cortexpapers/internal/runlog"
)

// Pending is a line kept until the hub took it for the project's coordinator. Key names what the
// line is about ("job:<id>").
type Pending struct {
	ID      int64  `json:"id"`
	Project string `json:"project"`
	Key     string `json:"key"`
	Line    string `json:"line"`
}

// Outbox keeps the lines the hub has not taken yet, in the order they were told. The service's
// store keeps them across a restart; MemoryOutbox keeps them while the service runs.
type Outbox interface {
	Add(project, key, line string) (Pending, error)
	List() ([]Pending, error) // oldest first
	Remove(id int64) error
}

// MemoryOutbox is an Outbox held in memory.
type MemoryOutbox struct {
	mu   sync.Mutex
	next int64
	rows []Pending
}

func (m *MemoryOutbox) Add(project, key, line string) (Pending, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.next++
	p := Pending{m.next, project, key, line}
	m.rows = append(m.rows, p)
	return p, nil
}

func (m *MemoryOutbox) List() ([]Pending, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.rows), nil
}

func (m *MemoryOutbox) Remove(id int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rows = slices.DeleteFunc(m.rows, func(p Pending) bool { return p.ID == id })
	return nil
}

// DefaultEvery is how soon a line the hub did not take is sent again; each further failure
// doubles the wait, up to MaxEvery.
const DefaultEvery = 10 * time.Second

// MaxEvery is the longest wait between two tries of a line the hub does not take.
const MaxEvery = 5 * time.Minute

// Teller tells the project's coordinator the service's lines through the hub: at once, and,
// while the hub does not take them (no coordinator is named, the hub or Orca does not answer),
// again later, always in the order they were told.
type Teller struct {
	Client Client
	Box    Outbox
	Every  time.Duration
	Log    *runlog.Log
	// Told is called for each line the hub took, after it left the outbox.
	Told func(Pending)

	mu   sync.Mutex // one flush at a time
	kick chan struct{}
	once sync.Once
	said string // the last reason a line waits, as the log has it
}

func (t *Teller) init() {
	t.once.Do(func() {
		t.kick = make(chan struct{}, 1)
		if t.Box == nil {
			t.Box = &MemoryOutbox{}
		}
		if t.Every <= 0 {
			t.Every = DefaultEvery
		}
	})
}

// Tell keeps a line for project and wakes Run to send it, after every line told before it.
func (t *Teller) Tell(project, key, line string) error {
	t.init()
	if _, err := t.Box.Add(project, key, line); err != nil {
		return err
	}
	t.Wake()
	return nil
}

// Wake makes Run send what waits now: the service calls it when it kept lines itself, in the
// transaction of the change they tell of.
func (t *Teller) Wake() {
	t.init()
	select {
	case t.kick <- struct{}{}:
	default:
	}
}

// Run sends what waits until ctx ends: when a line is told, and again after Every while a line
// waits; each try that fails doubles the wait, up to MaxEvery, and a line told or taken sets it
// back.
func (t *Teller) Run(ctx context.Context) {
	t.init()
	wait := t.Every
	for {
		if _, err := t.Flush(ctx); err != nil {
			wait = min(wait*2, max(MaxEvery, t.Every))
		} else {
			wait = t.Every
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-t.kick:
			timer.Stop()
			wait = t.Every
		case <-timer.C:
		}
	}
}

// Drain takes every waiting line of a project out of the outbox, oldest first, without sending
// it: its caller hands them to the coordinator itself. No flush runs meanwhile.
func (t *Teller) Drain(project string) ([]Pending, error) {
	t.init()
	t.mu.Lock()
	defer t.mu.Unlock()
	rows, err := t.Box.List()
	if err != nil {
		return nil, err
	}
	var out []Pending
	for _, p := range rows {
		if p.Project != project {
			continue
		}
		if err := t.Box.Remove(p.ID); err != nil {
			return out, err
		}
		out = append(out, p)
	}
	return out, nil
}

// Flush sends each waiting line, oldest first. It stops at the first one the hub does not take
// now (no coordinator is named, no answer, or a 5xx), so that none overtakes it; it answers how
// many were taken and why it stopped. A line the hub refuses for good (the project is gone) is
// let go, with a line in the log. Why a line waits is said in the log once, until it changes.
func (t *Teller) Flush(ctx context.Context) (int, error) {
	t.init()
	t.mu.Lock()
	defer t.mu.Unlock()
	rows, err := t.Box.List()
	if err != nil {
		return 0, err
	}
	sent := 0
	for _, p := range rows {
		if ctx.Err() != nil {
			return sent, ctx.Err()
		}
		err := t.Client.Tell(ctx, p.Project, p.Line)
		var refused *Refused
		switch {
		case err == nil:
			sent++
			t.said = ""
		case errors.As(err, &refused) && refused.Lasting():
			t.Log.Line("lines", "problem", "the hub refused a line: it is let go", "project", p.Project, "key", p.Key, "why", refused.Message)
		default:
			why := err.Error()
			if errors.As(err, &refused) {
				why = refused.Message
			}
			if why != t.said {
				t.said = why
				t.Log.Line("lines", "problem", "a line waits for the coordinator", "project", p.Project, "key", p.Key, "why", why)
			}
			return sent, err
		}
		if err := t.Box.Remove(p.ID); err != nil {
			return sent, err
		}
		if err == nil && t.Told != nil {
			t.Told(p)
		}
	}
	return sent, nil
}
