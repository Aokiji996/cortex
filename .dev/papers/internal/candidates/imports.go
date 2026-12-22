package candidates

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
)

// StateInput is master's drop or restore of candidates.
type StateInput struct {
	IDs   []int64 `json:"ids"`
	State string  `json:"state"`
}

// ImportInput is master's import of candidates into a Zotero collection.
type ImportInput struct {
	IDs        []int64 `json:"ids"`
	Collection string  `json:"collection"`
}

// ImportJobInput is an import job's input.
type ImportJobInput struct {
	Candidates []int64 `json:"candidates"`
	Collection string  `json:"collection"`
}

// Collection is the Zotero collection an import writes into, as the index names it (empty
// name and path when the index does not know it).
type Collection struct {
	Key  string `json:"key"`
	Name string `json:"name"`
	Path string `json:"path"`
}

// ImportRow is a candidate as an import job holds it: the row as it was when master asked for
// the import, so that a retry plans the same writes.
type ImportRow struct {
	ID int64 `json:"id"`
	Row
}

// Imported is the receipt of one row an import wrote.
type Imported struct {
	Candidate int64  `json:"candidate"`
	Key       string `json:"key"`
}

// Select answers the candidates ids names in project, all or none: an imported one, one held by
// an import, one of another project, and for an import a dropped one, are refused by name.
func Select(tx *sql.Tx, project string, ids []int64, importing bool) ([]Candidate, error) {
	if len(ids) == 0 {
		return nil, fail.Invalid("ids must name at least one candidate")
	}
	if importing && len(ids) > 500 {
		return nil, fail.Invalid("an import takes at most 500 candidate ids")
	}
	if !importing && len(ids) > 2000 {
		return nil, fail.Invalid("a candidate update takes at most 2000 candidate ids")
	}
	seen := map[int64]bool{}
	rows := make([]Candidate, 0, len(ids))
	var refused []string
	for _, id := range ids {
		if seen[id] {
			return nil, fail.Invalid("candidate id %d was listed twice", id)
		}
		seen[id] = true
		c, err := byID(tx, id)
		if err != nil {
			return nil, err
		}
		switch {
		case c.project != project:
			refused = append(refused, fmt.Sprintf("%d belongs to another project", id))
		case c.State == "imported":
			refused = append(refused, fmt.Sprintf("%d is imported", id))
		case c.ImportJob != nil:
			refused = append(refused, fmt.Sprintf("%d is held by import %d", id, *c.ImportJob))
		case importing && c.State == "dropped":
			refused = append(refused, fmt.Sprintf("%d is dropped", id))
		}
		rows = append(rows, c)
	}
	if len(refused) > 0 {
		return nil, fail.Conflict("cannot change candidates: %s", strings.Join(refused, ", "))
	}
	return rows, nil
}

// SetState drops or restores candidates of project, all or none, and answers them with the
// batches it changed.
func SetState(tx *sql.Tx, l Library, project string, in StateInput, at string) (List, []int64, error) {
	if in.State != "new" && in.State != "dropped" {
		return List{}, nil, fail.Invalid("candidate state must be new or dropped")
	}
	rows, err := Select(tx, project, in.IDs, false)
	if err != nil {
		return List{}, nil, err
	}
	var changed []int64
	for i, c := range rows {
		if c.State != in.State {
			if _, err := tx.Exec("UPDATE candidates SET state=?, updated_at=? WHERE id=?", in.State, at, c.ID); err != nil {
				return List{}, nil, err
			}
			changed = append(changed, c.batch)
			c.State = in.State
		}
		rows[i] = l.show(c)
	}
	return list(l, rows), changed, nil
}

// FindCollection names a collection key by the index's last read. A key it does not know is
// refused only while the library is current: otherwise it cannot be told.
func FindCollection(read *index.Read, current bool, key string) (Collection, bool) {
	c := Collection{Key: key}
	if read != nil {
		if item, ok := read.Collections[key]; ok {
			c.Name, c.Path = item.Name, item.Path
			return c, true
		}
	}
	return c, !current
}

// Hold gives the selected candidates to import job and keeps their rows as they are now, in
// the order master gave them; it answers the batches it changed.
func Hold(tx *sql.Tx, job int64, rows []Candidate, at string) ([]int64, error) {
	var changed []int64
	for i, c := range rows {
		if _, err := tx.Exec("UPDATE candidates SET import_job=?, updated_at=? WHERE id=?", job, at, c.ID); err != nil {
			return nil, err
		}
		if _, err := tx.Exec("INSERT INTO candidate_import_rows (job, candidate, place, row) VALUES (?,?,?,?)",
			job, c.ID, i, toJSON(c.Row)); err != nil {
			return nil, err
		}
		changed = append(changed, c.batch)
	}
	return changed, nil
}

// ImportRows answers the rows import job holds, in master's order: the JSON array for
// import_candidates.py --candidates.
func ImportRows(q Querier, job int64) ([]ImportRow, error) {
	stored, err := q.Query("SELECT candidate, row FROM candidate_import_rows WHERE job=? ORDER BY place", job)
	if err != nil {
		return nil, err
	}
	defer stored.Close()
	rows := []ImportRow{}
	for stored.Next() {
		var c ImportRow
		var row string
		if err := stored.Scan(&c.ID, &row); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(row), &c.Row); err != nil {
			return nil, err
		}
		rows = append(rows, c)
	}
	return rows, stored.Err()
}

var importedKey = regexp.MustCompile(`^[A-Z0-9]{8}$`)

// ReceiptWords tell an import's reader when to report what it wrote.
const ReceiptWords = "Report each written row with imported as soon as it is written. A row approved in an earlier preview of this job can still be reported after a later one."

// CheckImportPreview holds an import's preview to its candidates: each row's id is the decimal
// id of one of them.
func CheckImportPreview(job int64, input ImportJobInput, ids []string) error {
	for i, rowID := range ids {
		id, err := strconv.ParseInt(rowID, 10, 64)
		if err != nil || rowID != strconv.FormatInt(id, 10) || !slices.Contains(input.Candidates, id) {
			return fail.Invalid("preview[%d].id %q must be the decimal ID of a candidate in import job %d", i, rowID, job)
		}
	}
	return nil
}

// ReportImported records the receipts of rows import job wrote, all or none. approved answers
// the preview row ids master ticked in any approval of the job. It answers the batches changed.
func ReportImported(tx *sql.Tx, job int64, input ImportJobInput, results []Imported, approved func() (map[string]bool, error), at string) ([]int64, error) {
	if len(results) == 0 || len(results) > 500 {
		return nil, fail.Invalid("imported takes from 1 to 500 candidate results")
	}
	seen := map[int64]bool{}
	var ticked map[string]bool
	var changed []int64
	for _, result := range results {
		if seen[result.Candidate] {
			return nil, fail.Invalid("imported lists candidate %d twice", result.Candidate)
		}
		seen[result.Candidate] = true
		if !importedKey.MatchString(result.Key) {
			return nil, fail.Invalid("imported candidate %d needs an eight-character Zotero key of uppercase letters or digits", result.Candidate)
		}
		if !slices.Contains(input.Candidates, result.Candidate) {
			return nil, fail.Conflict("candidate %d does not belong to import job %d", result.Candidate, job)
		}
		c, err := byID(tx, result.Candidate)
		if err != nil {
			return nil, err
		}
		if c.State == "imported" {
			if c.Key == result.Key {
				continue
			}
			return nil, fail.Conflict("candidate %d was already reported with Zotero key %s, but this call gave %s", c.ID, c.Key, result.Key)
		}
		if ticked == nil {
			if ticked, err = approved(); err != nil {
				return nil, err
			}
		}
		if !ticked[strconv.FormatInt(result.Candidate, 10)] {
			return nil, fail.Conflict("candidate %d was not approved in any preview of import job %d. %s", c.ID, job, ReceiptWords)
		}
		if c.ImportJob == nil || *c.ImportJob != job || c.State != "new" {
			return nil, fail.Conflict("candidate %d is no longer held by import job %d", c.ID, job)
		}
		if _, err := tx.Exec("UPDATE candidates SET state='imported', key=?, import_job=NULL, updated_at=? WHERE id=?",
			result.Key, at, c.ID); err != nil {
			return nil, err
		}
		changed = append(changed, c.batch)
	}
	return changed, nil
}
