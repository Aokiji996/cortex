package candidates

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"cortexpapers/internal/fail"
	"cortexpapers/internal/index"
)

// Querier is a store or a transaction of it.
type Querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
}

// Row is a paper as a finder files it, and as an import script reads it.
type Row struct {
	Title     string   `json:"title"`
	Authors   []string `json:"authors"`
	Year      *int     `json:"year"`
	Venue     string   `json:"venue"`
	DOI       string   `json:"doi"`
	ArxivID   string   `json:"arxiv_id"`
	URL       string   `json:"url"`
	PDFURL    string   `json:"pdf_url"`
	Abstract  string   `json:"abstract"`
	Relevance *float64 `json:"relevance"`
	Why       string   `json:"why"`
	Sources   []string `json:"sources"`
}

// Finding is a later run's rediscovery of a candidate: its batch, when, why and where, and
// what it named differently.
type Finding struct {
	Batch   int64    `json:"batch"`
	At      string   `json:"at"`
	Why     string   `json:"why"`
	Sources []string `json:"sources"`
	Title   *string  `json:"title,omitempty"`
	DOI     *string  `json:"doi,omitempty"`
	ArxivID *string  `json:"arxiv_id,omitempty"`
}

// Variant is another identity a run's rows gave the same candidate.
type Variant struct {
	Title   string `json:"title"`
	DOI     string `json:"doi"`
	ArxivID string `json:"arxiv_id"`
}

func variantOf(r Row) Variant {
	arxiv := r.ArxivID
	if identify(Row{ArxivID: arxiv}).arxiv == "" {
		// An ID found in the URL or the DOI is shown, so that the variant stands on its own.
		if inferred := identify(r).arxiv; inferred != "" {
			arxiv = inferred
		}
	}
	return Variant{r.Title, r.DOI, arxiv}
}

func (v Variant) identity() identity {
	return identify(Row{Title: v.Title, DOI: v.DOI, ArxivID: v.ArxivID})
}

type Candidate struct {
	ID int64 `json:"id"`
	Row
	State      string    `json:"state"`
	Key        string    `json:"key"`
	LibraryKey string    `json:"library_key"`
	ImportJob  *int64    `json:"import_job"`
	Also       []Finding `json:"also"`
	Variants   []Variant `json:"variants"`

	project string
	batch   int64
	forms   [][3]string
}

type ProjectCandidate struct {
	Candidate
	Batch int64 `json:"batch"`
}

type Counts struct {
	Rows      int `json:"rows"`
	New       int `json:"new"`
	Dropped   int `json:"dropped"`
	Imported  int `json:"imported"`
	InLibrary int `json:"in_library"`
	Importing int `json:"importing"`
}

type Batch struct {
	ID      int64    `json:"id"`
	Job     int64    `json:"job"`
	Kind    string   `json:"kind"`
	At      string   `json:"at"`
	Filed   bool     `json:"filed"`
	Partial bool     `json:"partial"`
	Queries []string `json:"queries"`
	Counts  Counts   `json:"counts"`
	Given   int      `json:"given"`
	Known   int      `json:"known"`
	Merged  int      `json:"merged"`

	project string
}

type Batches struct {
	Library string  `json:"library"`
	Batches []Batch `json:"batches"`
}

type BatchDetail struct {
	Batch
	Library    string      `json:"library"`
	Candidates []Candidate `json:"candidates"`
}

type List struct {
	Library    string             `json:"library"`
	Candidates []ProjectCandidate `json:"candidates"`
}

type libraryMatch struct {
	key      string
	identity identity
}

// Library is Zotero's library as the candidates are matched against it: current while the
// index's last look read it, unknown otherwise.
type Library struct {
	read                    *index.Read
	byDOI, byArxiv, byTitle map[string][]libraryMatch
}

// NewLibrary indexes read for matching; with current false (or no read) nothing matches.
func NewLibrary(read *index.Read, current bool) Library {
	if !current || read == nil {
		return Library{}
	}
	l := Library{read, map[string][]libraryMatch{}, map[string][]libraryMatch{}, map[string][]libraryMatch{}}
	for key, p := range read.Items {
		arxiv := read.CandidateArxiv[key]
		if arxiv == "" {
			arxiv = p.Arxiv
		}
		n := identify(Row{DOI: p.DOI, ArxivID: arxiv, Title: p.Title, URL: p.URL})
		m := libraryMatch{key, n}
		if n.doi != "" {
			l.byDOI[n.doi] = append(l.byDOI[n.doi], m)
		}
		if n.arxiv != "" {
			l.byArxiv[n.arxiv] = append(l.byArxiv[n.arxiv], m)
		}
		if n.title != "" {
			l.byTitle[n.title] = append(l.byTitle[n.title], m)
		}
	}
	return l
}

// State is "current" or "unknown", as the lists answer it.
func (l Library) State() string {
	if l.read == nil {
		return "unknown"
	}
	return "current"
}

func (l Library) show(c Candidate) Candidate {
	if l.read == nil {
		return c
	}
	if _, found := l.read.Items[c.Key]; found {
		c.LibraryKey = c.Key
	} else {
		var best int
		for _, form := range c.forms {
			n := identity{form[0], form[1], form[2]}
			for _, matches := range [][]libraryMatch{l.byDOI[n.doi], l.byArxiv[n.arxiv], l.byTitle[n.title]} {
				for _, p := range matches {
					rank := n.match(p.identity)
					libraryIdentity := p.identity
					libraryIdentity.title = n.title
					if rank == 1 && slices.ContainsFunc(c.forms, func(form [3]string) bool {
						return libraryIdentity.shortTitleConflicts(identity{doi: form[0], arxiv: form[1]})
					}) {
						continue
					}
					if rank > best || rank > 0 && rank == best && p.key < c.LibraryKey {
						best, c.LibraryKey = rank, p.key
					}
				}
			}
		}
	}
	if c.State == "new" && c.LibraryKey != "" {
		c.State = "in_library"
	}
	return c
}

const columns = `id, project, batch, title, authors, year, venue, doi, arxiv_id, url, pdf_url, abstract, relevance, why, sources, state, key, import_job, also, variants,
	(SELECT json_group_array(json_array(n_doi,n_arxiv,n_title)) FROM candidate_forms WHERE candidate=candidates.id)`

func scan(row interface{ Scan(...any) error }) (Candidate, error) {
	var c Candidate
	var authors, sources, also, variants, forms string
	err := row.Scan(&c.ID, &c.project, &c.batch, &c.Title, &authors, &c.Year, &c.Venue, &c.DOI, &c.ArxivID, &c.URL,
		&c.PDFURL, &c.Abstract, &c.Relevance, &c.Why, &sources, &c.State, &c.Key, &c.ImportJob, &also, &variants, &forms)
	if err != nil {
		return c, err
	}
	for _, field := range []struct {
		json  string
		value any
	}{{authors, &c.Authors}, {sources, &c.Sources}, {also, &c.Also}, {variants, &c.Variants}, {forms, &c.forms}} {
		if err := json.Unmarshal([]byte(field.json), field.value); err != nil {
			return c, err
		}
	}
	return c, nil
}

func byID(q Querier, id int64) (Candidate, error) {
	c, err := scan(q.QueryRow("SELECT "+columns+" FROM candidates WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return c, fail.NotFound("no candidate %d", id)
	}
	return c, err
}

func scanBatch(row interface{ Scan(...any) error }) (Batch, error) {
	var b Batch
	var queries string
	if err := row.Scan(&b.ID, &b.Job, &b.Kind, &b.At, &b.Filed, &b.Partial, &queries, &b.Given, &b.Known, &b.Merged, &b.project); err != nil {
		return b, err
	}
	return b, json.Unmarshal([]byte(queries), &b.Queries)
}

const batchSelect = `SELECT b.id, b.job, j.kind, b.opened_at, b.filed_at <> '', b.partial, b.queries, b.given, b.known, b.merged, b.project
	FROM candidate_batches b JOIN jobs j ON j.id = b.job WHERE b.given > 0 AND `

func listRows(q Querier, l Library, filter Filter, where string, args ...any) ([]Candidate, error) {
	rows, err := q.Query("SELECT "+columns+" FROM candidates WHERE "+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Candidate{}
	matches := filter.matcher()
	for rows.Next() {
		c, err := scan(rows)
		if err != nil {
			return nil, err
		}
		c = l.show(c)
		if !matches(c) {
			continue
		}
		out = append(out, c)
		if filter.Limit > 0 && len(out) == filter.Limit {
			break
		}
	}
	return out, rows.Err()
}

func count(rows []Candidate) Counts {
	counts := Counts{Rows: len(rows)}
	for _, c := range rows {
		switch c.State {
		case "new":
			counts.New++
		case "dropped":
			counts.Dropped++
		case "imported":
			counts.Imported++
		case "in_library":
			counts.InLibrary++
		}
		if c.ImportJob != nil {
			counts.Importing++
		}
	}
	return counts
}

// Filter narrows a list: q matches titles (variants and rediscoveries too), authors or venue,
// state one of the four shown states; Limit and Before page it.
type Filter struct {
	Query, State string
	Limit        int
	Before       int64
}

func (f Filter) check() error {
	switch f.State {
	case "", "new", "dropped", "imported", "in_library":
		return nil
	default:
		return fail.Invalid("unknown candidate state %q", f.State)
	}
}

func (f Filter) matcher() func(Candidate) bool {
	search := fold(strings.TrimSpace(f.Query))
	normal := normalTitle(f.Query)
	matches := func(text string) bool { return strings.Contains(fold(text), search) }
	titleMatches := func(title string) bool {
		return matches(title) || normal != "" && strings.Contains(normalTitle(title), normal)
	}
	return func(c Candidate) bool {
		if f.State != "" && c.State != f.State {
			return false
		}
		return search == "" || titleMatches(c.Title) || matches(strings.Join(c.Authors, " ")) || matches(c.Venue) ||
			slices.ContainsFunc(c.Variants, func(v Variant) bool { return titleMatches(v.Title) }) ||
			slices.ContainsFunc(c.Also, func(f Finding) bool { return f.Title != nil && titleMatches(*f.Title) })
	}
}

// ListBatches answers a project's runs, newest first, each with its counts.
func ListBatches(q Querier, l Library, project string, limit int, before int64) (Batches, error) {
	out := Batches{l.State(), []Batch{}}
	rows, err := q.Query(batchSelect+`b.project = ?1 AND (?2 = 0 OR b.id < ?2) ORDER BY b.id DESC LIMIT ?3`, project, before, limit)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		b, err := scanBatch(rows)
		if err != nil {
			return out, err
		}
		out.Batches = append(out.Batches, b)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows.Close()
	for i := range out.Batches {
		b := &out.Batches[i]
		cs, err := listRows(q, l, Filter{}, "batch = ?", b.ID)
		if err != nil {
			return out, err
		}
		b.Counts = count(cs)
	}
	return out, nil
}

// BatchProject answers the project of a run shown in the lists.
func BatchProject(q Querier, id int64) (string, error) {
	b, err := scanBatch(q.QueryRow(batchSelect+"b.id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return "", fail.NotFound("no candidate batch %d", id)
	}
	return b.project, err
}

// BatchByID answers one run with its candidates in the order they were filed; the counts
// cover the whole run, the candidates only those the filter keeps.
func BatchByID(q Querier, l Library, id int64, filter Filter) (BatchDetail, error) {
	var out BatchDetail
	if err := filter.check(); err != nil {
		return out, err
	}
	b, err := scanBatch(q.QueryRow(batchSelect+"b.id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return out, fail.NotFound("no candidate batch %d", id)
	}
	if err != nil {
		return out, err
	}
	out = BatchDetail{Batch: b, Library: l.State(), Candidates: []Candidate{}}
	rows, err := listRows(q, l, Filter{}, "batch = ? ORDER BY id", id)
	if err != nil {
		return out, err
	}
	out.Counts = count(rows)
	matches := filter.matcher()
	for _, c := range rows {
		if matches(c) {
			out.Candidates = append(out.Candidates, c)
		}
	}
	return out, nil
}

// ListProject answers a project's candidates, newest first, each with its batch.
func ListProject(q Querier, l Library, project string, filter Filter) (List, error) {
	if err := filter.check(); err != nil {
		return List{}, err
	}
	rows, err := listRows(q, l, filter, "project = ?1 AND (?2 = 0 OR id < ?2) ORDER BY id DESC", project, filter.Before)
	if err != nil {
		return List{}, err
	}
	return list(l, rows), nil
}

func list(l Library, rows []Candidate) List {
	out := List{l.State(), make([]ProjectCandidate, 0, len(rows))}
	for _, c := range rows {
		out.Candidates = append(out.Candidates, ProjectCandidate{c, c.batch})
	}
	return out
}

// Projects answers the projects that hold candidates, by name.
func Projects(q Querier) ([]string, error) {
	rows, err := q.Query(`SELECT DISTINCT project FROM candidates ORDER BY project`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var projects []string
	for rows.Next() {
		var project string
		if err := rows.Scan(&project); err != nil {
			return nil, err
		}
		projects = append(projects, project)
	}
	return projects, rows.Err()
}

func toJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}
