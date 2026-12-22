package jobs

import (
	"database/sql"
	"fmt"

	"cortexpapers/internal/runlog"
)

// storeVersion is the store's shape, kept in papers.db's user_version. 0 is a store this service
// has not opened yet: a new file, or one the earlier service wrote, which repeated jobs and told
// a project's read leader by requests.
const storeVersion = 2

// openStore makes the tables of a new store, or brings a store of the earlier service up to this
// one, in one transaction: its repeats are ended (no job repeats any more; the four columns that
// held them stay where they are and are never read), and each request it had not sent yet
// becomes the line that tells the coordinator of the same change. A store of this service is
// left as it is.
func openStore(db *sql.DB, log *runlog.Log) error {
	var version int
	if err := db.QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		return err
	}
	if version > storeVersion {
		return fmt.Errorf("the store was written by a newer service (version %d): this one reads up to %d", version, storeVersion)
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var earlier bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM pragma_table_info('jobs') WHERE name = 'repeat_days')`).Scan(&earlier); err != nil {
		return err
	}
	if _, err := tx.Exec(schema); err != nil {
		return err
	}
	if version < storeVersion && earlier {
		res, err := tx.Exec(`UPDATE jobs SET repeat_days = 0, next_at = '' WHERE repeat_days <> 0 OR next_at <> ''`)
		if err != nil {
			return err
		}
		repeats, _ := res.RowsAffected()
		if _, err := tx.Exec(`DROP INDEX IF EXISTS jobs_due`); err != nil {
			return err
		}
		res, err = tx.Exec(`UPDATE outbox SET title = 'Console job ' || substr(key, 5) || ' · ' || title WHERE key LIKE 'job:%'`)
		if err != nil {
			return err
		}
		lines, _ := res.RowsAffected()
		log.Line("store", "from", "the earlier service", "repeats_ended", repeats, "requests_kept_as_lines", lines)
	}
	if _, err := tx.Exec(fmt.Sprintf(`PRAGMA user_version = %d`, storeVersion)); err != nil {
		return err
	}
	return tx.Commit()
}
