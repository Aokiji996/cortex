package candidates

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"cortexpapers/internal/fail"
	"cortexpapers/internal/strict"
)

// BatchInput is one call of a finder's run: up to 500 rows, the queries it ran, and done when
// the run is whole.
type BatchInput struct {
	Queries    []string          `json:"queries"`
	Candidates []json.RawMessage `json:"candidates"`
	Done       bool              `json:"done"`
}

// BatchAck counts the run so far: rows given, rows filed, papers known from earlier runs,
// repeats merged within the run, and filed rows the library already holds.
type BatchAck struct {
	ID        *int64 `json:"id"`
	Filed     bool   `json:"filed"`
	Given     int    `json:"given"`
	FiledRows int    `json:"filed_rows"`
	Known     int    `json:"known"`
	InLibrary int    `json:"in_library"`
	Merged    int    `json:"merged"`
}

func decodeRows(in BatchInput) ([]Row, error) {
	if in.Candidates == nil {
		return nil, fail.Invalid("batch.candidates must be an array")
	}
	if len(in.Candidates) > 500 {
		return nil, fail.Invalid("batch.candidates takes at most 500 rows per call")
	}
	if len(in.Queries) > 2000 {
		return nil, fail.Invalid("batch.queries takes at most 2000 queries")
	}
	for i, query := range in.Queries {
		if len(query) > 1000 {
			return nil, fail.Invalid("batch.queries[%d] holds at most 1000 bytes", i)
		}
	}
	rows := make([]Row, len(in.Candidates))
	for i, raw := range in.Candidates {
		r := &rows[i]
		if err := strict.Decode(raw, r, fmt.Sprintf("batch.candidates[%d]", i)); err != nil {
			return nil, err
		}
		if strings.TrimSpace(r.Title) == "" {
			return nil, fail.Invalid("batch.candidates[%d].title needs nonblank text", i)
		}
		for _, field := range []struct {
			name, value string
			max         int
		}{
			{"title", r.Title, 1000}, {"abstract", r.Abstract, 16 << 10}, {"why", r.Why, 4 << 10},
			{"venue", r.Venue, 500}, {"url", r.URL, 2048}, {"pdf_url", r.PDFURL, 2048},
			{"doi", r.DOI, 500}, {"arxiv_id", r.ArxivID, 500},
		} {
			if len(field.value) > field.max {
				return nil, fail.Invalid("batch.candidates[%d].%s holds at most %d bytes", i, field.name, field.max)
			}
		}
		if r.Relevance != nil && (*r.Relevance < 0 || *r.Relevance > 1) {
			return nil, fail.Invalid("batch.candidates[%d].relevance must be a number from 0 to 1", i)
		}
		if r.Year != nil && (*r.Year < 1000 || *r.Year > 2100) {
			return nil, fail.Invalid("batch.candidates[%d].year must be null or an integer from 1000 to 2100", i)
		}
		for _, field := range []struct {
			name        string
			values      []string
			count, size int
		}{{"authors", r.Authors, 500, 300}, {"sources", r.Sources, 50, 500}} {
			if len(field.values) > field.count {
				return nil, fail.Invalid("batch.candidates[%d].%s takes at most %d entries", i, field.name, field.count)
			}
			for n, value := range field.values {
				if field.name == "authors" && strings.TrimSpace(value) == "" {
					return nil, fail.Invalid("batch.candidates[%d].authors[%d] needs nonblank text", i, n)
				}
				if len(value) > field.size {
					return nil, fail.Invalid("batch.candidates[%d].%s[%d] holds at most %d bytes", i, field.name, n, field.size)
				}
			}
		}
		r.Authors = nonNil(r.Authors)
		r.Sources = appendValues(nil, r.Sources)
	}
	return rows, nil
}

func appendValues(out, values []string) []string {
	seen := make(map[string]bool, len(out)+len(values))
	out = nonNil(out)
	for _, value := range out {
		seen[value] = true
	}
	for _, value := range values {
		if !seen[value] {
			out = append(out, value)
			seen[value] = true
		}
	}
	return out
}

func mergeRows(first, next Row) Row {
	for _, field := range []struct {
		first *string
		next  string
	}{
		{&first.Venue, next.Venue}, {&first.DOI, next.DOI}, {&first.ArxivID, next.ArxivID},
		{&first.URL, next.URL}, {&first.PDFURL, next.PDFURL}, {&first.Abstract, next.Abstract},
	} {
		if strings.TrimSpace(*field.first) == "" {
			*field.first = field.next
		}
	}
	if len(first.Authors) == 0 {
		first.Authors = next.Authors
	}
	if first.Year == nil {
		first.Year = next.Year
	}
	if next.Relevance != nil && (first.Relevance == nil || *next.Relevance > *first.Relevance) {
		first.Relevance = next.Relevance
	}
	if first.Why == "" {
		first.Why = next.Why
	} else if next.Why != "" && !strings.Contains("\n"+first.Why+"\n", "\n"+next.Why+"\n") {
		first.Why += "\n" + next.Why
	}
	first.Sources = appendValues(first.Sources, next.Sources)
	return first
}

func write(q *sql.Tx, c Candidate, at string) (int64, error) {
	r := c.Row
	n := identify(r)
	if c.Variants == nil {
		c.Variants = []Variant{}
	}
	fields := []any{r.Title, toJSON(r.Authors), r.Year, r.Venue, r.DOI, r.ArxivID, r.URL, r.PDFURL, r.Abstract, r.Relevance, r.Why, toJSON(r.Sources), n.doi, n.arxiv, n.title, toJSON(c.Variants), at}
	if c.ID == 0 {
		err := q.QueryRow(`INSERT INTO candidates (title, authors, year, venue, doi, arxiv_id, url, pdf_url, abstract, relevance, why, sources,
			n_doi, n_arxiv, n_title, variants, updated_at, project, batch, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
			append(fields, c.project, c.batch, at)...).Scan(&c.ID)
		return c.ID, err
	}
	_, err := q.Exec(`UPDATE candidates SET title=?, authors=?, year=?, venue=?, doi=?, arxiv_id=?, url=?, pdf_url=?, abstract=?, relevance=?, why=?, sources=?,
		n_doi=?, n_arxiv=?, n_title=?, variants=?, updated_at=? WHERE id=?`, append(fields, c.ID)...)
	return c.ID, err
}

func rememberForm(q *sql.Tx, id int64, project string, n identity) error {
	_, err := q.Exec("INSERT OR IGNORE INTO candidate_forms (candidate, project, n_doi, n_arxiv, n_title) VALUES (?,?,?,?,?)",
		id, project, n.doi, n.arxiv, n.title)
	return err
}

func indexVariants(tx *sql.Tx, id int64, project string, variants []Variant) error {
	for _, variant := range variants {
		if err := rememberForm(tx, id, project, variant.identity()); err != nil {
			return err
		}
	}
	return nil
}

// RebuildForms builds the matching forms again from what each candidate shows: its own fields
// and its variants, never a rediscovery. The service does it at every start.
func RebuildForms(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("DELETE FROM candidate_forms"); err != nil {
		return err
	}
	if _, err := tx.Exec(`INSERT INTO candidate_forms (candidate, project, n_doi, n_arxiv, n_title)
		SELECT id, project, n_doi, n_arxiv, n_title FROM candidates`); err != nil {
		return err
	}
	rows, err := tx.Query("SELECT id, project, variants FROM candidates WHERE variants <> '[]'")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var project, raw string
		var variants []Variant
		if err := rows.Scan(&id, &project, &raw); err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(raw), &variants); err != nil {
			return err
		}
		if err := indexVariants(tx, id, project, variants); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return tx.Commit()
}

func find(q Querier, project string, batch int64, n identity) (int64, []int64, error) {
	rows, err := q.Query(`SELECT f.candidate, c.batch, f.n_doi, f.n_arxiv, f.n_title,
		?5 AND EXISTS (SELECT 1 FROM candidate_forms prior WHERE prior.candidate=f.candidate AND
			((?2 <> '' AND prior.n_doi <> '' AND prior.n_doi <> ?2) OR
			 (?3 <> '' AND prior.n_arxiv <> '' AND prior.n_arxiv <> ?3)))
		FROM candidate_forms f JOIN candidates c ON c.id = f.candidate WHERE f.project=?1 AND
		((?2 <> '' AND f.n_doi=?2) OR (?3 <> '' AND f.n_arxiv=?3) OR (?4 <> '' AND f.n_title=?4)) ORDER BY f.candidate`,
		project, n.doi, n.arxiv, n.title, strings.Count(n.title, " ") < 2)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	var best int64
	var sameBatch []int64
	bestRank := 0
	for rows.Next() {
		var id, foundBatch int64
		var observed identity
		var contradicts bool
		if err := rows.Scan(&id, &foundBatch, &observed.doi, &observed.arxiv, &observed.title, &contradicts); err != nil {
			return 0, nil, err
		}
		rank := n.match(observed)
		// A title-only observation must not mask the candidate's other identifiers.
		if rank == 0 || rank == 1 && contradicts {
			continue
		}
		rank *= 2
		if foundBatch == batch {
			rank++
			if len(sameBatch) == 0 || sameBatch[len(sameBatch)-1] != id {
				sameBatch = append(sameBatch, id)
			}
		}
		if rank > bestRank {
			best, bestRank = id, rank
		}
	}
	return best, sameBatch, rows.Err()
}

func merge(c *Candidate, observation Row, variants []Variant) {
	prior := variantOf(c.Row)
	c.Row = mergeRows(c.Row, observation)
	current := identify(c.Row)
	kept := make([]Variant, 0, len(c.Variants))
	for _, group := range [][]Variant{c.Variants, {prior, variantOf(observation)}, variants} {
		for _, v := range group {
			if !current.covers(v.identity()) {
				kept = keepVariant(kept, v)
			}
		}
	}
	c.Variants = kept
}

func keepVariant(kept []Variant, v Variant) []Variant {
	n := v.identity()
	first := -1
	var firstDOI, firstArxiv string
	for i, prior := range kept {
		old := prior.identity()
		if old.covers(n) || n.covers(old) || (prior.Title == v.Title && !old.conflictsWith(n)) {
			if first == -1 {
				first = i
			}
			if firstDOI == "" && old.doi != "" {
				firstDOI = prior.DOI
				n.doi = old.doi
			}
			if firstArxiv == "" && old.arxiv != "" {
				firstArxiv = prior.ArxivID
				n.arxiv = old.arxiv
			}
		}
	}
	if first == -1 {
		if len(kept) < 20 {
			return append(kept, v)
		}
		return kept
	}
	// Fill in newly supplied forms while keeping the first spelling.
	v.Title = kept[first].Title
	if firstDOI != "" {
		v.DOI = firstDOI
	}
	if firstArxiv != "" {
		v.ArxivID = firstArxiv
	}
	kept[first] = v
	rest := slices.DeleteFunc(kept[first+1:], func(other Variant) bool { return n.covers(other.identity()) })
	return kept[:first+1+len(rest)]
}

func save(tx *sql.Tx, c Candidate, at string) (int64, error) {
	id, err := write(tx, c, at)
	if err != nil {
		return 0, err
	}
	if c.ID != 0 {
		if _, err := tx.Exec("DELETE FROM candidate_forms WHERE candidate=?", id); err != nil {
			return 0, err
		}
	}
	if err := rememberForm(tx, id, c.project, identify(c.Row)); err != nil {
		return 0, err
	}
	return id, indexVariants(tx, id, c.project, c.Variants)
}

// Only candidates inserted in this transaction can be combined and deleted.
// A candidate visible after an earlier call, including any with decisions or
// import references, keeps its ID.
func joinBatch(tx *sql.Tx, c *Candidate, ids []int64, inserted map[int64]bool, n identity) (int, error) {
	if len(ids) < 2 || c.State != "new" || c.ImportJob != nil || len(c.Also) != 0 {
		return 0, nil
	}
	if !inserted[c.ID] {
		var selected bool
		if err := tx.QueryRow("SELECT EXISTS (SELECT 1 FROM candidate_import_rows WHERE candidate=?)", c.ID).Scan(&selected); err != nil || selected {
			return 0, err
		}
	}
	joined := 0
	for _, id := range ids {
		if id == c.ID || !inserted[id] {
			continue
		}
		part, err := byID(tx, id)
		if err != nil {
			return 0, err
		}
		identity := identify(c.Row)
		identity.title = n.title
		if identity.shortTitleConflicts(identify(part.Row)) {
			continue
		}
		merge(c, part.Row, part.Variants)
		if _, err := tx.Exec("DELETE FROM candidates WHERE id=?", id); err != nil {
			return 0, err
		}
		delete(inserted, id)
		joined++
	}
	return joined, nil
}

func addFinding(q *sql.Tx, c Candidate, batch int64, r Row, at string) error {
	current, found := identify(c.Row), variantOf(r)
	n := found.identity()
	finding := Finding{Batch: batch, At: at, Why: r.Why, Sources: r.Sources}
	var difference identity
	if n.title != current.title {
		finding.Title = &found.Title
		difference.title = n.title
	}
	if n.doi != "" && n.doi != current.doi {
		finding.DOI = &found.DOI
		difference.doi = n.doi
	}
	if n.arxiv != "" && n.arxiv != current.arxiv {
		finding.ArxivID = &found.ArxivID
		difference.arxiv = n.arxiv
	}
	for i, prior := range c.Also {
		if prior.Batch == batch && findingIdentity(prior) == difference {
			merged := mergeRows(Row{Why: prior.Why, Sources: prior.Sources}, r)
			finding.Why, finding.Sources = merged.Why, merged.Sources
			if finding.Title != nil && prior.Title != nil {
				finding.Title = prior.Title
			}
			if finding.DOI != nil {
				finding.DOI = prior.DOI
			}
			if finding.ArxivID != nil {
				finding.ArxivID = prior.ArxivID
			}
			c.Also = slices.Delete(c.Also, i, i+1)
			break
		}
	}
	c.Also = append(c.Also, finding)
	c.Also = c.Also[max(0, len(c.Also)-20):]
	_, err := q.Exec("UPDATE candidates SET also=?, updated_at=? WHERE id=?", toJSON(c.Also), at, c.ID)
	return err
}

func findingIdentity(f Finding) identity {
	var v Variant
	if f.Title != nil {
		v.Title = *f.Title
	}
	if f.DOI != nil {
		v.DOI = *f.DOI
	}
	if f.ArxivID != nil {
		v.ArxivID = *f.ArxivID
	}
	n := v.identity()
	if f.ArxivID == nil {
		n.arxiv = ""
	}
	return n
}

// AddBatch files one call of job's run, in the job call's transaction, and answers the batches
// it changed. knownRows groups the rediscoveries of an open run without changing the
// bibliographic fields of earlier candidates.
func AddBatch(tx *sql.Tx, l Library, job int64, project string, in BatchInput, at string) (BatchAck, []int64, error) {
	var ack BatchAck
	var id int64
	var queriesJSON, knownJSON, filedAt string
	err := tx.QueryRow(`SELECT id, queries, known_rows, filed_at, given, known, merged FROM candidate_batches WHERE job=?`, job).
		Scan(&id, &queriesJSON, &knownJSON, &filedAt, &ack.Given, &ack.Known, &ack.Merged)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ack, nil, err
	}
	if filedAt != "" {
		return ack, nil, fail.Conflict("job %d already filed its candidate batch", job)
	}
	rows, err := decodeRows(in)
	if err != nil {
		return ack, nil, err
	}
	if id == 0 {
		err = tx.QueryRow(`INSERT INTO candidate_batches (project, job, opened_at) VALUES (?,?,?) RETURNING id, queries, known_rows`,
			project, job, at).Scan(&id, &queriesJSON, &knownJSON)
		if err != nil {
			return ack, nil, err
		}
	}
	var queries []string
	if err := json.Unmarshal([]byte(queriesJSON), &queries); err != nil {
		return ack, nil, err
	}
	queries = appendValues(queries, in.Queries)
	if len(queries) > 2000 {
		return ack, nil, fail.Invalid("batch.queries takes at most 2000 queries")
	}
	knownRows := map[int64]struct{}{}
	if err := json.Unmarshal([]byte(knownJSON), &knownRows); err != nil {
		return ack, nil, err
	}
	changed := []int64{id}
	inserted := make(map[int64]bool)
	for _, r := range rows {
		n := identify(r)
		found, sameBatch, err := find(tx, project, id, n)
		if err != nil {
			return ack, nil, err
		}
		if found == 0 {
			newID, err := save(tx, Candidate{Row: r, project: project, batch: id}, at)
			if err != nil {
				return ack, nil, err
			}
			inserted[newID] = true
			continue
		}
		c, err := byID(tx, found)
		if err != nil {
			return ack, nil, err
		}
		if c.batch == id {
			joined, err := joinBatch(tx, &c, sameBatch, inserted, n)
			if err != nil {
				return ack, nil, err
			}
			ack.Merged += 1 + joined
			merge(&c, r, nil)
			if _, err := save(tx, c, at); err != nil {
				return ack, nil, err
			}
			continue
		}
		if _, ok := knownRows[c.ID]; ok {
			ack.Merged++
		} else {
			ack.Known++
		}
		knownRows[c.ID] = struct{}{}
		if err := addFinding(tx, c, id, r, at); err != nil {
			return ack, nil, err
		}
		changed = append(changed, c.batch)
	}
	ack.Given += len(rows)
	ack.Filed = in.Done
	if in.Done {
		filedAt = at
		knownRows = nil
	}
	if _, err := tx.Exec("UPDATE candidate_batches SET queries=?, known_rows=?, filed_at=?, given=?, known=?, merged=? WHERE id=?",
		toJSON(queries), toJSON(knownRows), filedAt, ack.Given, ack.Known, ack.Merged, id); err != nil {
		return ack, nil, err
	}
	if ack.Given == 0 {
		return ack, nil, nil
	}
	ack.ID = &id
	cs, err := listRows(tx, l, Filter{}, "batch = ?", id)
	if err != nil {
		return ack, nil, err
	}
	ack.FiledRows = len(cs)
	for _, c := range cs {
		if c.LibraryKey != "" {
			ack.InLibrary++
		}
	}
	return ack, changed, nil
}

// FinishWork files the open run of a job that ended (partial unless it ended done) and frees
// the candidates its import still held; it answers the batches it changed.
func FinishWork(tx *sql.Tx, job int64, done bool, at string) ([]int64, error) {
	var id int64
	err := tx.QueryRow(`UPDATE candidate_batches SET filed_at=?, partial=?, known_rows='{}'
		WHERE job=? AND filed_at='' RETURNING id * (given > 0)`, at, !done, job).Scan(&id)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	var batches []int64
	if id != 0 {
		batches = append(batches, id)
	}
	rows, err := tx.Query("UPDATE candidates SET import_job=NULL, updated_at=? WHERE import_job=? RETURNING batch", at, job)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var batch int64
		if err := rows.Scan(&batch); err != nil {
			return nil, err
		}
		batches = append(batches, batch)
	}
	return batches, rows.Err()
}
