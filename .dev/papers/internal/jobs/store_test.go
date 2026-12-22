package jobs

import (
	"database/sql"
	_ "embed"
	"path/filepath"
	"strings"
	"testing"
)

//go:embed testdata/old_schema.sql
var oldSchema string

// A store the earlier service wrote (jobs that repeated, a chain of them, requests it had not
// sent, a holder that was not there for a decision) is opened as it lies: every job and decision
// is kept, no job repeats, and each request not yet sent becomes the line of the same change.
func TestAStoreOfTheEarlierServiceIsOpened(t *testing.T) {
	f := newFixture(t)
	f.s.Close()
	f.cfg.VarDir = t.TempDir()
	path := filepath.Join(f.cfg.VarDir, "papers.db")
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{oldSchema,
		`INSERT INTO jobs (id, project, kind, input, state, repeat_days, next_at, since, parent, told, agent, holder, held_at, started_at, ended_at, report, created_at, updated_at) VALUES
			(1, 'library', 'gmail_check', '{}', 'done', 7, '', '2026-01-01T09:00:00.000Z', NULL, '2026-01-01T09:00:00.000Z', 'library/j-1', 'library/j-1', '2026-01-01T09:00:01.000Z', '2026-01-01T09:00:01.000Z', '2026-01-01T09:05:00.000Z', '{"text":"Twelve mails read.","links":[],"failed":[]}', '2026-01-01T09:00:00.000Z', '2026-01-01T09:05:00.000Z'),
			(2, 'library', 'gmail_check', '{}', 'asked', 7, '2026-01-15T09:00:00.000Z', '2026-01-01T09:00:01.000Z', 1, '', NULL, NULL, '', '', '', NULL, '2026-01-08T09:00:00.000Z', '2026-01-08T09:00:00.000Z'),
			(3, 'library', 'sync', '{"collections":true}', 'running', 0, '', '', NULL, '2026-01-09T09:00:00.000Z', 'library/j-3', 'library/j-3', '2026-01-09T09:00:01.000Z', '2026-01-09T09:00:01.000Z', '', NULL, '2026-01-09T09:00:00.000Z', '2026-01-09T09:10:00.000Z')`,
		`UPDATE jobs SET waiting_worker = 1, preview = '[{"id":"a","text":"A page"}]', preview_n = 1 WHERE id = 3`,
		`INSERT INTO job_decisions (job, decision, rows, selected, at) VALUES (3, 'approved', '["a"]', '[{"id":"a","text":"A page"}]', '2026-01-09T09:10:00.000Z')`,
		`INSERT INTO outbox (project, key, title, renew, at) VALUES
			('library', 'job:2', 'Check Gmail subscriptions', 1, '2026-01-08T09:00:00.000Z'),
			('library', 'job:3', 'Sync the library: collection pages · preview approved, 1 row', 1, '2026-01-09T09:10:00.000Z')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()

	f.open()
	jobs := f.list()
	if len(jobs) != 3 || jobs[0].ID != 3 || jobs[2].Report == nil || jobs[2].Report.Text != "Twelve mails read." || jobs[1].State != "asked" || jobs[1].Told != "" {
		t.Fatalf("the jobs of the earlier store: %+v", jobs)
	}
	var repeats, version, due int
	if err := f.s.db.QueryRow(`SELECT (SELECT COUNT(*) FROM jobs WHERE repeat_days <> 0 OR next_at <> ''), (SELECT COUNT(*) FROM sqlite_master WHERE name = 'jobs_due')`).Scan(&repeats, &due); err != nil {
		t.Fatal(err)
	}
	if err := f.s.db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if repeats != 0 || due != 0 || version != storeVersion {
		t.Fatalf("repeats left %d, the index of due jobs %d, version %d", repeats, due, version)
	}
	// No tick makes a successor of the chain any more.
	f.s.Tick(t.Context())
	if got := f.list(); len(got) != 3 {
		t.Fatalf("a repeat was made: %+v", got)
	}
	f.flush()
	want := "library Console job 2 · Check Gmail subscriptions,library Console job 3 · Sync the library: collection pages · preview approved, 1 row"
	if got := strings.Join(f.eng.Lines(), ","); got != want {
		t.Fatalf("the requests the earlier service had not sent:\n%s\nwant\n%s", got, want)
	}
	// Work goes on where it stood: the holder takes its job again and gets the decision it missed.
	resumed := f.run(jobs[0], "library/j-3", "running")
	if resumed.Decision == nil || resumed.Decision.Decision != "approved" || resumed.Next != wordsCheck {
		t.Fatalf("the holder of the earlier store's running job: %+v", resumed)
	}
	next := f.ask("gmail_check", `{}`)
	if next.ID != 4 {
		t.Fatalf("a new job in the earlier store: %+v", next)
	}
	f.run(jobs[1], "library/j-2", "running")
	f.run(jobs[1], "library/j-2", "done")

	// Opened again it is this service's store: nothing is brought up twice.
	f.s.Close()
	f.open()
	if got := f.list(); len(got) != 4 || got[2].State != "done" {
		t.Fatalf("the store opened a second time: %+v", got)
	}
	if rows, _ := (outbox{f.s.db}).List(); len(rows) != 1 || rows[0].Line != "Console job 4 · Check Gmail subscriptions · asked" {
		t.Fatalf("the lines after a second opening: %+v", rows)
	}
}

// A store a newer service wrote is not opened.
func TestAStoreOfANewerServiceIsRefused(t *testing.T) {
	f := newFixture(t)
	if _, err := f.s.db.Exec(`PRAGMA user_version = 99`); err != nil {
		t.Fatal(err)
	}
	f.s.Close()
	if _, err := Open(f.cfg); err == nil || !strings.Contains(err.Error(), "written by a newer service (version 99)") {
		t.Fatalf("a newer store: %v", err)
	}
}
