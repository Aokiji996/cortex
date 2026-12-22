package core

// Master's away switch, kept in the store, and Notify's state as the page reads it. Off, Notify
// sends nothing; turned on, everything that stands and was never told leaves at once. A new store
// starts with it off.

import "database/sql"

// Away is master's away switch: whether it is on, and since when it stands as it does ("" for a
// switch never turned).
type Away struct {
	Away  bool   `json:"away"`
	Since string `json:"since"`
}

// awayLocked reads the switch from the store.
func (e *Engine) awayLocked() Away {
	var a Away
	var on string
	e.db.QueryRow(`SELECT value FROM settings WHERE key = 'away'`).Scan(&on)
	e.db.QueryRow(`SELECT value FROM settings WHERE key = 'away_since'`).Scan(&a.Since)
	a.Away = on == "1"
	return a
}

// Away answers master's away switch.
func (e *Engine) Away() Away {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.awayLocked()
}

// isAway reads the switch for Notify, just before a message leaves; false once the hub closed.
func (e *Engine) isAway() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return !e.closed && e.awayLocked().Away
}

// followAway reads the switch for Notify before a message is made, and turns the notifier's own as
// the store has it, in one step under the hub's lock: no turn of master's comes between the
// read and the turn. False once the hub closed.
func (e *Engine) followAway() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	on := !e.closed && e.awayLocked().Away
	e.cfg.Notify.setAway(on)
	return on
}

// SetAway turns master's away switch. Turned on, what stands and was never told leaves at once;
// turned off, nothing leaves. Turning it the way it stands changes nothing.
func (e *Engine) SetAway(on bool) (Away, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	was := e.awayLocked()
	if was.Away == on {
		return was, nil
	}
	value := "0"
	if on {
		value = "1"
	}
	err := e.tx(func(tx *sql.Tx) error {
		for key, v := range map[string]string{"away": value, "away_since": now()} {
			if _, err := tx.Exec(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, key, v); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return was, err
	}
	a := e.awayLocked()
	e.cfg.Log("away %v", on)
	if e.cfg.Notify != nil {
		e.cfg.Notify.setAway(on)
	}
	e.emit("away.changed", a)
	e.emit("notify.changed", e.notifyStatusLocked())
	return a, nil
}

// NotifyStatus answers Notify's state: the switch, the channel and whether it is ready, the last
// result, and every failed or unsure message with its reason.
func (e *Engine) NotifyStatus() NotifyStatus {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.notifyStatusLocked()
}

func (e *Engine) notifyStatusLocked() NotifyStatus {
	st := NotifyStatus{State: "off", Failed: []Untold{}, Unsure: []Untold{}}
	if e.cfg.Notify != nil && e.cfg.Notify.Channel != nil {
		st = e.cfg.Notify.status()
	}
	a := e.awayLocked()
	st.Away, st.Since = a.Away, a.Since
	return st
}

// notifyChanged tells the stream that Notify's state moved: a message left, failed or may have
// arrived, or one that was listed is no longer.
func (e *Engine) notifyChanged() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return
	}
	e.emit("notify.changed", e.notifyStatusLocked())
}
