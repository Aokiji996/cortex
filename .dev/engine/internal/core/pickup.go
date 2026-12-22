package core

// Sent, not picked up: what master sent about a worktree (a Send's comments and approvals, an
// answer) that the worktree's holder has not read within PickupAfter. A Send notes, for each
// worktree it gave something to read, a notice of the kind not_picked_up that does not stand yet
// (its text is empty); the tick makes it stand once the time has passed and something is still
// unread, with why in its text: no agent holds the worktree, or its holder has not read it. The
// holder is woken once more then. One notice stands per worktree: what a later Send carries waits
// its own time, wakes the holder once more, and ends in the one that stands. Notify tells a
// standing one after its minute; the inbox never lists one. The holder's read settles it, and so does the tick when nothing of master's is left
// to read there (the item was put in review again, the approval replaced). A new holder taking
// the worktree does not settle it. The notices are kept in the store: a restart loses none.

import (
	"fmt"
	"time"
)

// pickupKey names a not-picked-up notice for Notify.
func pickupKey(id int64) string { return fmt.Sprintf("n:%d", id) }

// The two reasons a not-picked-up notice stands with.
const (
	whyNoHolder = "no agent holds the worktree"
	whyNotRead  = "its holder has not read it"
)

// sentLocked notes what master just sent to worktrees of a project: each of them that now has
// something of master's to read gets a notice that waits for its holder's read, unless one waits
// already. One that stands does not count: what a later Send carries gets its own time, so its
// holder is woken once more for it too. It answers the holders to wake: those of the worktrees
// that have something to read and named a terminal.
func (e *Engine) sentLocked(project string, worktrees []string) []Wake {
	unread, err := e.unreadLocked(project)
	if err != nil {
		e.cfg.Log("what master sent for %s is not noted as waiting to be read: %v", project, err)
		return nil
	}
	holders, err := e.holdersLocked(project)
	if err != nil {
		e.cfg.Log("the holders of %s are not read: %v", project, err)
	}
	var wakes []Wake
	seen := map[string]bool{}
	for _, wt := range worktrees {
		if seen[wt] || unread[wt].N == 0 {
			continue
		}
		seen[wt] = true
		h := holders[wt]
		by := ""
		if h != nil {
			by = h.Client
		}
		if _, err := e.db.Exec(`INSERT INTO notices (project, worktree, kind, agent, at) SELECT ?1, ?2, 'not_picked_up', ?3, ?4
			WHERE NOT EXISTS (SELECT 1 FROM notices WHERE project = ?1 AND worktree = ?2 AND kind = 'not_picked_up' AND settled = '' AND text = '')`,
			project, wt, by, now()); err != nil {
			e.cfg.Log("what master sent for %s/%s is not noted as waiting to be read: %v", project, wt, err)
		}
		if h != nil && h.Terminal != "" {
			wakes = append(wakes, Wake{Terminal: h.Terminal, Project: project, Worktree: wt, Agent: AgentID(project, wt, h.Gen)})
		}
	}
	return wakes
}

// notePickupLocked is the start's look at what master sent: a worktree that has something of
// master's to read and no notice of it (the hub stopped between a Send and its note) gets one
// that waits from now on. No one is woken for it.
func (e *Engine) notePickupLocked() {
	projects, err := e.names(`SELECT id FROM projects ORDER BY id`)
	if err != nil {
		return
	}
	for _, project := range projects {
		unread, err := e.unreadLocked(project)
		if err != nil {
			continue
		}
		for wt, u := range unread {
			if u.N == 0 {
				continue
			}
			if _, err := e.db.Exec(`INSERT INTO notices (project, worktree, kind, at) SELECT ?1, ?2, 'not_picked_up', ?3
				WHERE NOT EXISTS (SELECT 1 FROM notices WHERE project = ?1 AND worktree = ?2 AND kind = 'not_picked_up' AND settled = '')`,
				project, wt, now()); err != nil {
				e.cfg.Log("what master sent for %s/%s is not noted as waiting to be read: %v", project, wt, err)
			}
		}
	}
}

// pickupLocked is the tick's look at what master sent: a notice whose worktree has nothing of
// master's left to read is settled; one that waited for PickupAfter stands from now on, Notify is
// told, and the holder is to be woken once more. It answers those to wake.
func (e *Engine) pickupLocked(t time.Time) []Wake {
	rows, err := e.db.Query(`SELECT id, project, worktree, agent, text, at FROM notices WHERE kind = 'not_picked_up' AND settled = '' ORDER BY id`)
	if err != nil {
		return nil
	}
	type row struct {
		id                                 int64
		project, worktree, agent, text, at string
	}
	var list []row
	for rows.Next() {
		var r row
		if rows.Scan(&r.id, &r.project, &r.worktree, &r.agent, &r.text, &r.at) == nil {
			list = append(list, r)
		}
	}
	rows.Close()
	touched := map[string]bool{}
	unread := map[string]map[string]Unread{}
	standing := map[string]bool{} // project and worktree -> a notice of it stands
	for _, r := range list {
		if r.text != "" {
			standing[r.project+"\x1f"+r.worktree] = true
		}
	}
	var wakes []Wake
	for _, r := range list {
		u, ok := unread[r.project]
		if !ok {
			if u, err = e.unreadLocked(r.project); err != nil {
				continue
			}
			unread[r.project] = u
		}
		if u[r.worktree].N == 0 {
			e.settlePickupLocked(r.id, r.project, r.text != "", touched)
			continue
		}
		if r.text == "" {
			at, err := time.Parse(storeTime, r.at)
			if err != nil || t.Sub(at) < e.cfg.PickupAfter {
				continue
			}
		}
		h, err := e.holderLocked(r.project, r.worktree)
		if err != nil {
			continue
		}
		key := r.project + "\x1f" + r.worktree
		if r.text == "" && standing[key] {
			// What a later Send carried stands unread too. Its worktree's notice stands already,
			// and master is told of a worktree once: this one ends, and the holder is woken once
			// more for it.
			if _, err := e.db.Exec(`UPDATE notices SET settled = ? WHERE id = ?`, now(), r.id); err != nil {
				continue
			}
			if h != nil && h.Terminal != "" {
				wakes = append(wakes, Wake{Terminal: h.Terminal, Project: r.project, Worktree: r.worktree, Agent: AgentID(r.project, r.worktree, h.Gen)})
			}
			continue
		}
		why, by := whyNoHolder, ""
		if h != nil {
			why, by = whyNotRead, h.Client
		}
		if why == r.text && by == r.agent {
			continue
		}
		if _, err := e.db.Exec(`UPDATE notices SET text = ?, agent = ? WHERE id = ?`, why, by, r.id); err != nil {
			continue
		}
		touched[r.project] = true
		if r.text == "" {
			standing[key] = true
			if e.cfg.Notify != nil {
				e.cfg.Notify.Added(pickupKey(r.id), r.project)
			}
			if h != nil && h.Terminal != "" {
				wakes = append(wakes, Wake{Terminal: h.Terminal, Project: r.project, Worktree: r.worktree, Agent: AgentID(r.project, r.worktree, h.Gen)})
			}
		}
	}
	for p := range touched {
		e.emit("notices.changed", map[string]any{"project": p})
	}
	return wakes
}

// settlePickupLocked settles one not-picked-up notice; one that stood is told to Notify and noted
// in touched for the stream.
func (e *Engine) settlePickupLocked(id int64, project string, stood bool, touched map[string]bool) {
	if _, err := e.db.Exec(`UPDATE notices SET settled = ? WHERE id = ?`, now(), id); err != nil || !stood {
		return
	}
	touched[project] = true
	if e.cfg.Notify != nil {
		e.cfg.Notify.Removed(pickupKey(id))
	}
}

// pickedUpLocked is a holder's read: what master sent about its worktree is picked up.
func (e *Engine) pickedUpLocked(project, worktree string) {
	rows, err := e.db.Query(`SELECT id, text FROM notices WHERE project = ? AND worktree = ? AND kind = 'not_picked_up' AND settled = ''`, project, worktree)
	if err != nil {
		return
	}
	type row struct {
		id   int64
		text string
	}
	var list []row
	for rows.Next() {
		var r row
		if rows.Scan(&r.id, &r.text) == nil {
			list = append(list, r)
		}
	}
	rows.Close()
	touched := map[string]bool{}
	for _, r := range list {
		e.settlePickupLocked(r.id, project, r.text != "", touched)
	}
	for p := range touched {
		e.emit("notices.changed", map[string]any{"project": p})
	}
}

// pickupTick looks at what master sent that was not read, while the hub runs.
func (e *Engine) pickupTick() {
	defer close(e.pickupEnd)
	every := max(min(e.cfg.PickupAfter/4, time.Second), 10*time.Millisecond)
	t := time.NewTicker(every)
	defer t.Stop()
	pruned := time.Now()
	for {
		select {
		case <-e.stop:
			return
		case <-t.C:
			e.mu.Lock()
			now := time.Now()
			wakes := e.pickupLocked(now)
			if now.Sub(pruned) > 10*time.Minute {
				// A settled notice is read by nothing: it goes after an hour.
				pruned = now
				e.db.Exec(`DELETE FROM notices WHERE kind = 'not_picked_up' AND settled != '' AND settled < ?`,
					now.Add(-time.Hour).UTC().Format(storeTime))
			}
			e.mu.Unlock()
			e.wake(wakes)
		}
	}
}
