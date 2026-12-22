package jobs

import (
	"context"
	"fmt"
	"time"
)

// Need is a job row of the page's inbox: job_waiting (a preview waits for master's decision),
// job_failed (for seven days, or until a newer job of its kind ends done), job_untold (a line
// of it has waited for the project's coordinator for more than a quarter of a minute: no
// coordinator is named, or the hub or Orca did not take the line). Ident names the need, so
// that the page knows one it already showed; since is when it arose.
type Need struct {
	Kind    string `json:"kind"`
	Project string `json:"project"`
	Ident   string `json:"ident"`
	Job     int64  `json:"job"`
	Title   string `json:"title"`
	Since   string `json:"since"`
}

type Needs struct {
	Needs []Need `json:"needs"`
	Count int    `json:"count"`
}

// untoldAfter is how long a line may wait for the coordinator before its job is a need: a line
// is sent at once, so one that still waits then has no one to take it.
const untoldAfter = 15 * time.Second

// Needs answers GET /v1/papers/projects/{p}/needs.
func (s *Service) Needs(ctx context.Context, project string) (Needs, error) {
	if err := s.hubProject(ctx, project); err != nil {
		return Needs{}, err
	}
	out := Needs{Needs: []Need{}}
	add := func(kind, ident, since string, j Job) {
		out.Needs = append(out.Needs, Need{kind, project, ident, j.ID, s.title(j), since})
	}
	waiting, err := queryJobs(s.db, `project = ? AND state = 'waiting' ORDER BY id`, project)
	if err != nil {
		return out, err
	}
	for _, j := range waiting {
		add("job_waiting", fmt.Sprintf("job:%d:%d", j.ID, j.previewN), j.previewedAt, j)
	}
	failed, err := queryJobs(s.db, `project = ?1 AND state = 'failed' AND ended_at > ?2 AND NOT EXISTS (
			SELECT 1 FROM jobs newer WHERE newer.project = jobs.project AND newer.id > jobs.id
				AND newer.state = 'done' AND newer.kind = jobs.kind) ORDER BY id`,
		project, s.now().Add(-7*24*time.Hour).Format(timeLayout))
	if err != nil {
		return out, err
	}
	for _, j := range failed {
		add("job_failed", fmt.Sprintf("job:%d", j.ID), j.EndedAt, j)
	}
	rows, err := s.db.Query(`SELECT MIN(id), key, MIN(at) FROM outbox WHERE project = ?1 AND at < ?2 GROUP BY key ORDER BY MIN(id)`,
		project, s.now().Add(-untoldAfter).Format(timeLayout))
	if err != nil {
		return out, err
	}
	type untold struct {
		line  int64
		job   int64
		since string
	}
	var waits []untold
	for rows.Next() {
		var u untold
		var key string
		if err := rows.Scan(&u.line, &key, &u.since); err != nil {
			rows.Close()
			return out, err
		}
		if u.job = jobOfKey(key); u.job != 0 {
			waits = append(waits, u)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	for _, u := range waits {
		j, err := jobByID(s.db, u.job)
		if err != nil {
			continue // a line of a job the store no longer holds
		}
		add("job_untold", fmt.Sprintf("job:%d:line:%d", j.ID, u.line), u.since, j)
	}
	out.Count = len(out.Needs)
	return out, nil
}
