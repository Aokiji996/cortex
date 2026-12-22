package jobs

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/fail"
)

const (
	maxRows    = 2000
	maxReport  = 256 << 10
	maxLine    = 4096
	maxPreview = 256 << 10
	maxRowText = 2000
	maxRowLink = 2048
	columns    = "id, project, kind, input, state, line, preview, preview_n, previewed_at, report, told, agent, holder, waiting_worker, held_at, started_at, ended_at, created_at, updated_at"
)

// Job is one of the Console's tasks. Agent is the last agent that changed it through work, or
// the one that made it, Holder the one that last took it (both "<project>/<name>", null before
// there is one). Told is when a line of it last reached the project's coordinator through the
// hub; "" while a line of it waits to be taken, and for a job the coordinator's side made.
type Job struct {
	ID        int64           `json:"id"`
	Project   string          `json:"project"`
	Kind      string          `json:"kind"`
	Input     json.RawMessage `json:"input"`
	State     string          `json:"state"`
	Line      string          `json:"line"`
	Preview   []Row           `json:"preview"`
	Stamp     string          `json:"stamp"`
	Report    *Report         `json:"report"`
	Told      string          `json:"told"`
	Agent     *string         `json:"agent"`
	Holder    *string         `json:"holder"`
	HeldAt    string          `json:"held_at"`
	StartedAt string          `json:"started_at"`
	EndedAt   string          `json:"ended_at"`
	CreatedAt string          `json:"created_at"`
	UpdatedAt string          `json:"updated_at"`

	previewN      int
	previewedAt   string
	waitingWorker bool
}

// Row is one row of a preview: what a job would write, for master to tick.
type Row struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Link string `json:"link,omitempty"`
}

type Link struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// Report is what a job's reader says it did, once, when the job ends or is stopped.
type Report struct {
	Text   string   `json:"text"`
	Links  []Link   `json:"links"`
	Failed []string `json:"failed"`
}

// Input is the start of a job: master's in the Console, or, with Agent, the coordinator's side's
// (the coordinator, or an agent it started), which makes a job master asked for in its session.
type Input struct {
	Kind  string          `json:"kind"`
	Input json.RawMessage `json:"input"`
	Agent string          `json:"agent"`
}

// PreviewInput is master's decision on a waiting preview, bound to its stamp.
type PreviewInput struct {
	Decision string   `json:"decision"`
	Rows     []string `json:"rows"`
	Stamp    string   `json:"stamp"`
}

func scanJob(row interface{ Scan(...any) error }) (Job, error) {
	var j Job
	var input, preview string
	var report, agent, holder sql.NullString
	if err := row.Scan(&j.ID, &j.Project, &j.Kind, &input, &j.State, &j.Line, &preview, &j.previewN, &j.previewedAt,
		&report, &j.Told, &agent, &holder,
		&j.waitingWorker, &j.HeldAt, &j.StartedAt, &j.EndedAt, &j.CreatedAt, &j.UpdatedAt); err != nil {
		return j, err
	}
	j.Input = json.RawMessage(input)
	if agent.Valid {
		j.Agent = &agent.String
	}
	if holder.Valid {
		j.Holder = &holder.String
	}
	if err := json.Unmarshal([]byte(preview), &j.Preview); err != nil {
		return j, err
	}
	if report.Valid {
		if err := json.Unmarshal([]byte(report.String), &j.Report); err != nil {
			return j, err
		}
	}
	if j.State == "waiting" {
		j.Stamp = stamp(j)
	}
	return j, nil
}

// stamp is the SHA-256 of the job, its preview's revision and its rows: master's decision is
// bound to the preview master saw.
func stamp(j Job) string {
	return sha(toJSON(struct {
		ID   int64
		N    int
		Rows []Row
	}{j.ID, j.previewN, j.Preview}))
}

func jobByID(q candidates.Querier, id int64) (Job, error) {
	j, err := scanJob(q.QueryRow("SELECT "+columns+" FROM jobs WHERE id = ?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return j, fail.NotFound("no job %d", id)
	}
	return j, err
}

// Job answers GET /v1/papers/jobs/{id}.
func (s *Service) Job(id int64) (Job, error) { return jobByID(s.db, id) }

func queryJobs(q candidates.Querier, where string, args ...any) ([]Job, error) {
	rows, err := q.Query("SELECT "+columns+" FROM jobs WHERE "+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Job{}
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

// Jobs answers a project's jobs, newest first; state narrows them to one state, or with
// "open" to those asked, running or waiting.
func (s *Service) Jobs(ctx context.Context, project, state string) ([]Job, error) {
	switch state {
	case "", "asked", "running", "waiting", "done", "failed", "stopped", "open":
	default:
		return nil, fail.Invalid("unknown job state %q", state)
	}
	if err := s.hubProject(ctx, project); err != nil {
		return nil, err
	}
	if state == "open" {
		return queryJobs(s.db, "project = ? AND state IN ('asked', 'running', 'waiting') ORDER BY id DESC", project)
	}
	return queryJobs(s.db, "project = ?1 AND (?2 = '' OR state = ?2) ORDER BY id DESC", project, state)
}

// agentName is how an agent is named after its project: lower case letters, digits, and inside
// it dots, hyphens and underscores, at most 64 characters.
var agentName = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

// Coordinator is the name the coordinator of a project calls under: "<project>/coordinator".
const Coordinator = "coordinator"

// splitAgent reads an agent's id, "<project>/<name>".
func splitAgent(id string) (project, name string, err error) {
	project, name, ok := strings.Cut(id, "/")
	if !ok || project == "" || !agentName.MatchString(name) {
		return "", "", fail.Invalid("agent is <project>/<name>: the project, then the name the coordinator gave you, such as library/j-12 (the coordinator itself is <project>/%s)", Coordinator)
	}
	return project, name, nil
}

// Ask starts a job. Master's, from the Console: the project's coordinator is told of it by one
// line. With in.Agent it is the coordinator's side that makes it, for a task master asked for in
// the coordinator's session: no line is told, since its caller is the one a line would tell.
func (s *Service) Ask(ctx context.Context, project string, in Input) (Job, error) {
	k, ok := kindOf(in.Kind)
	if !ok {
		return Job{}, fail.Invalid("unknown job kind %q", in.Kind)
	}
	if !k.FromCard {
		return Job{}, fail.Invalid("an import is started from the candidates")
	}
	if in.Agent != "" {
		p, _, err := splitAgent(in.Agent)
		if err != nil {
			return Job{}, err
		}
		if p != project {
			return Job{}, fail.Conflict("agent %s is of another project than %s", in.Agent, project)
		}
	}
	input, err := s.input(k, in.Input)
	if err != nil {
		return Job{}, err
	}
	if err := s.hubProject(ctx, project); err != nil {
		return Job{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	j, err := insertJob(tx, project, k.Kind, input, in.Agent, s.now())
	if err == nil && in.Agent == "" {
		err = s.tell(tx, &j, "asked")
	}
	return s.commit(tx, j, err)
}

func insertJob(tx *sql.Tx, project, kind, input, agent string, now time.Time) (Job, error) {
	var by any
	if agent != "" {
		by = agent
	}
	return scanJob(tx.QueryRow(`INSERT INTO jobs (project, kind, input, state, agent, created_at, updated_at)
		VALUES (?1, ?2, ?3, 'asked', ?4, ?5, ?5) RETURNING `+columns,
		project, kind, input, by, now.UTC().Format(timeLayout)))
}

// Decide records master's decision on a waiting preview: only the ticked rows stay, the job
// runs on, and the project's coordinator is told.
func (s *Service) Decide(ctx context.Context, id int64, in PreviewInput) (Job, error) {
	if in.Decision != "approved" && in.Decision != "dropped" {
		return Job{}, fail.Invalid("a job preview decision is approved or dropped")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	j, err := jobByID(tx, id)
	if err != nil {
		return j, err
	}
	if j.State != "waiting" || j.Stamp != in.Stamp {
		return j, fail.Changed("the preview of job %d changed since you saw it: look at the job again", id)
	}
	if in.Decision == "approved" && len(in.Rows) == 0 {
		return j, fail.Invalid("approval needs at least one row. To write nothing, use decision 'dropped'")
	}
	if in.Decision == "dropped" && len(in.Rows) != 0 {
		return j, fail.Invalid("dropping a preview takes no rows")
	}
	wanted := make(map[string]bool, len(in.Rows))
	for _, rowID := range in.Rows {
		if wanted[rowID] {
			return j, fail.Invalid("preview row %q was selected twice", rowID)
		}
		wanted[rowID] = true
	}
	kept := []Row{}
	for _, r := range j.Preview {
		if wanted[r.ID] {
			kept = append(kept, r)
			delete(wanted, r.ID)
		}
	}
	if len(wanted) > 0 {
		return j, fail.Invalid("rows must name IDs in the job's current preview")
	}
	j.State, j.Preview, j.Stamp = "running", kept, ""
	at := s.ts()
	if err := recordDecision(tx, j.ID, in.Decision, kept, at); err != nil {
		return j, err
	}
	what := "preview dropped"
	if in.Decision == "approved" {
		what = fmt.Sprintf("preview approved, %d %s", len(kept), plural(len(kept), "row", "rows"))
	}
	if err := s.tell(tx, &j, what); err != nil {
		return j, err
	}
	j, err = saveWork(tx, j, at)
	return s.commit(tx, j, err)
}

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

func recordDecision(tx *sql.Tx, job int64, decision string, rows []Row, at string) error {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	_, err := tx.Exec(`INSERT INTO job_decisions (job, decision, rows, selected, at) VALUES (?, ?, ?, ?, ?)`, job, decision,
		toJSON(ids), toJSON(append([]Row{}, rows...)), at)
	return err
}

// Stop stops an asked, running or waiting job and tells the project's coordinator.
func (s *Service) Stop(id int64) (Job, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	j, err := jobByID(tx, id)
	if err != nil {
		return j, err
	}
	switch j.State {
	case "asked", "running", "waiting":
	default:
		return j, fail.Conflict("job %d is %s and cannot be stopped", j.ID, j.State)
	}
	at := s.ts()
	j.State, j.EndedAt = "stopped", at
	if err := recordDecision(tx, j.ID, "stopped", nil, at); err != nil {
		return j, err
	}
	if err := s.tell(tx, &j, "stopped"); err != nil {
		return j, err
	}
	j, err = saveWork(tx, j, at)
	return s.commit(tx, j, err)
}

func saveWork(tx *sql.Tx, j Job, at string) (Job, error) {
	var report any
	if j.Report != nil {
		report = toJSON(j.Report)
	}
	return scanJob(tx.QueryRow(`UPDATE jobs SET state = ?, line = ?, preview = ?, preview_n = ?, previewed_at = ?, report = ?,
		holder = ?, agent = ?, held_at = ?, started_at = ?, ended_at = ?, updated_at = ?, waiting_worker = ?, told = ?
		WHERE id = ? RETURNING `+columns, j.State, j.Line, toJSON(j.Preview), j.previewN, j.previewedAt, report,
		j.Holder, j.Agent, j.HeldAt, j.StartedAt, j.EndedAt, at, j.waitingWorker, j.Told, j.ID))
}

// line is the one line that tells the coordinator of a job: "Console job <id> · <the kind's
// title>: <first words of its input> · <what happened>".
func (s *Service) line(j Job, what string) string {
	return fmt.Sprintf("Console job %d · %s · %s", j.ID, s.title(j), what)
}

// tell keeps one line for the project's coordinator, in tx: it is sent through the hub once tx
// is committed, and again later while the hub does not take it. what says what happened: asked,
// a decision on its preview, stopped. Until the line is taken the job is not told.
func (s *Service) tell(tx *sql.Tx, j *Job, what string) error {
	if _, err := addLine(tx, j.Project, jobKey(j.ID), s.line(*j, what), s.ts()); err != nil {
		return err
	}
	j.Told = ""
	_, err := tx.Exec(`UPDATE jobs SET told = '' WHERE id = ?`, j.ID)
	return err
}

// commit ends a change of j: the candidate work of an ended job is settled, and the changes are
// told on the stream and to the coordinator.
func (s *Service) commit(tx *sql.Tx, j Job, err error, batches ...int64) (Job, error) {
	if err != nil {
		return j, err
	}
	if j.EndedAt != "" {
		ended, err := candidates.FinishWork(tx, j.ID, j.State == "done", s.ts())
		if err != nil {
			return j, err
		}
		batches = append(batches, ended...)
	}
	if err := tx.Commit(); err != nil {
		return j, err
	}
	s.changed(j.ID)
	s.candidatesChanged(j.Project, batches...)
	s.teller.Wake()
	return j, nil
}

func (s *Service) changed(ids ...int64) {
	if len(ids) == 0 {
		return
	}
	s.emitMu.Lock()
	defer s.emitMu.Unlock()
	for _, id := range ids {
		if j, err := jobByID(s.db, id); err == nil {
			s.emit("job.changed", j)
		}
	}
}

func (j Job) String() string { return fmt.Sprintf("%d (%s, %s)", j.ID, j.Kind, j.State) }

// Look is the coordinator's look at a project: its open jobs, newest first, and the lines that
// waited for a coordinator, oldest first.
type Look struct {
	Jobs  []Job    `json:"jobs"`
	Lines []string `json:"lines"`
}

// LookIn is the coordinator's look as it is given.
type LookIn struct {
	Agent string `json:"agent"`
}

// Look answers the coordinator of a project its open jobs and every line that waited for it,
// and takes those lines as told: the coordinator has them now, so the hub is not asked to carry
// them again. Only the coordinator ("<project>/coordinator") looks so.
func (s *Service) Look(ctx context.Context, project string, in LookIn) (Look, error) {
	p, name, err := splitAgent(in.Agent)
	if err != nil {
		return Look{}, err
	}
	if p != project || name != Coordinator {
		return Look{}, fail.Conflict("only the coordinator of %s (%s/%s) takes the lines that wait for it", project, project, Coordinator)
	}
	if err := s.hubProject(ctx, project); err != nil {
		return Look{}, err
	}
	taken, err := s.teller.Drain(project)
	if err != nil {
		return Look{}, err
	}
	out := Look{Lines: []string{}}
	seen := map[int64]bool{}
	for _, t := range taken {
		out.Lines = append(out.Lines, t.Line)
		if id := jobOfKey(t.Key); id != 0 && !seen[id] {
			seen[id] = true
			s.told(t)
		}
	}
	out.Jobs, err = queryJobs(s.db, "project = ? AND state IN ('asked', 'running', 'waiting') ORDER BY id DESC", project)
	return out, err
}
