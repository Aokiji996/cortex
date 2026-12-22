package jobs

import (
	"database/sql"
	"encoding/json"
	"errors"

	"cortexpapers/internal/candidates"
)

// Decision is master's decision on a job: approved (with the ticked rows), dropped, or stopped.
// Acted says a holder changed the job after it: it is history then, save to a reader that takes
// the job over.
type Decision struct {
	ID       int64    `json:"id"`
	Decision string   `json:"decision"`
	Rows     []string `json:"rows"`
	Preview  []Row    `json:"preview"`
	Acted    bool     `json:"acted"`
	At       string   `json:"at"`
}

func latestDecision(q candidates.Querier, job int64) (*Decision, error) {
	var d Decision
	var ids, preview string
	err := q.QueryRow(`SELECT id, decision, rows, selected, acted, at FROM job_decisions WHERE job = ? ORDER BY id DESC LIMIT 1`, job).
		Scan(&d.ID, &d.Decision, &ids, &preview, &d.Acted, &d.At)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(ids), &d.Rows); err != nil {
		return nil, err
	}
	return &d, json.Unmarshal([]byte(preview), &d.Preview)
}

// noteSeen records that a work answer carried decision to agent.
func noteSeen(tx *sql.Tx, agent string, decision int64, at string) error {
	_, err := tx.Exec(`INSERT OR IGNORE INTO job_decision_seen (decision, agent, at) VALUES (?, ?, ?)`, decision, agent, at)
	return err
}

func seen(tx *sql.Tx, agent string, decision int64) (bool, error) {
	var ok bool
	err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM job_decision_seen WHERE decision = ? AND agent = ?)`, decision, agent).Scan(&ok)
	return ok, err
}

// approvedRows answers the preview rows master ticked in any approval of job.
func approvedRows(tx *sql.Tx, job int64) func() (map[string]bool, error) {
	return func() (map[string]bool, error) {
		rows, err := tx.Query(`SELECT DISTINCT selected.value FROM job_decisions d, json_each(d.rows) selected
			WHERE d.job=? AND d.decision='approved'`, job)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		approved := map[string]bool{}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return nil, err
			}
			approved[id] = true
		}
		return approved, rows.Err()
	}
}
