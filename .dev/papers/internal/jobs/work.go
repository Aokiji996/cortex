package jobs

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/fail"
	"cortexpapers/internal/strict"
)

// WorkInput is a call of POST /v1/papers/jobs/{id}/work: what an agent of the job's project
// does with it ("<project>/<name>", the name the coordinator gave it; the coordinator itself is
// "<project>/coordinator"). With nothing but agent it looks. Takeover, with state running, takes
// a running job from the agent that holds it: the coordinator's word that that agent is gone.
type WorkInput struct {
	Agent    string                 `json:"agent"`
	State    string                 `json:"state"`
	Takeover bool                   `json:"takeover"`
	Line     *string                `json:"line"`
	Preview  *[]Row                 `json:"preview"`
	Report   *Report                `json:"report"`
	Batch    *candidates.BatchInput `json:"batch"`
	Imported *[]candidates.Imported `json:"imported"`
}

// DecodeWork reads a work call's body, naming a field it does not take or a value of the wrong
// type in plain words.
func DecodeWork(body []byte) (WorkInput, error) {
	var in WorkInput
	return in, strict.Decode(body, &in, "job")
}

// Work is the job as it now is, with what the caller does next, master's standing decision
// where it has one to act on, a finder's run so far and an import's rows.
type Work struct {
	Job
	Decision   *Decision              `json:"decision,omitempty"`
	Batch      *candidates.BatchAck   `json:"batch,omitempty"`
	Candidates []candidates.ImportRow `json:"candidates,omitempty"`
	Next       string                 `json:"next"`
}

const (
	wordsEnd       = "Tell the coordinator what happened and end your turn."
	wordsLeaderEnd = "Nothing more is owed for this job: close its agent's terminal when it has ended its turn."
	wordsStop      = "Master stopped this job. Stop work, hand in one report of what was written (a report and no state), then tell the coordinator and end your turn."
	wordsRun       = "Send line for progress. Preview Zotero or vault changes with state waiting and wait for master's decision before writing. Finish with done or failed and a report of what happened."
	wordsStep      = "Take the job with state running. " + wordsRun
	wordsWait      = "Master decides on the preview in the Console. Tell the coordinator that the job waits, and end your turn: the coordinator tells you the decision."
	wordsApproved  = "Master approved the selected preview rows. Apply only those rows and report the result."
	wordsDropped   = "Master dropped the preview. Write nothing and end the job with your report."
	wordsCheck     = "The previous holder may have written some approved rows. Check what was already written before applying the remaining approved rows."
	wordsLeader    = "The hub sends you one line when master decides on this job or stops it."
)

func nextStep(j Job, d *Decision, holds bool) string {
	switch j.State {
	case "stopped":
		if holds && j.Report == nil {
			return wordsStop
		}
		return wordsEnd
	case "done", "failed":
		return wordsEnd
	case "waiting":
		return wordsWait
	case "running":
		if d != nil && d.Decision == "approved" {
			return wordsApproved
		}
		if d != nil && d.Decision == "dropped" {
			return wordsDropped
		}
		if holds {
			return wordsRun
		}
	}
	return wordsStep
}

// Work is an agent's call on a job. An agent the coordinator started for it takes it, says its
// progress, sends a preview and waits for master's decision, files a finder's candidates or an
// import's receipts, and ends it with a report, or, stopped, hands in the one report of what it
// wrote. The coordinator of the project looks at it, may end it as failed, and gives the stop
// report in its holder's place.
//
// Who holds a job is the name that last took it: the service asks no one whether an agent is
// still there. An asked job is taken by any agent of its project. A running job is its
// holder's; another agent takes it only with takeover, which is the coordinator's word, given
// in the task it starts that agent with, that the holder is gone.
func (s *Service) Work(ctx context.Context, id int64, in WorkInput) (Work, error) {
	switch in.State {
	case "", "running", "waiting", "done", "failed":
	default:
		return Work{}, fail.Invalid("job state must be running, waiting, done or failed")
	}
	project, name, err := splitAgent(in.Agent)
	if err != nil {
		return Work{}, err
	}
	if in.Takeover && in.State != "running" {
		return Work{}, fail.Invalid("takeover goes with state running: it takes a running job from its holder")
	}
	leader := name == Coordinator

	tx, err := s.db.Begin()
	if err != nil {
		return Work{}, err
	}
	defer tx.Rollback()
	j, err := jobByID(tx, id)
	if err != nil {
		return Work{}, err
	}
	if project != j.Project {
		return Work{}, fail.Conflict("job %d belongs to project %s: only its agents work on it", j.ID, j.Project)
	}
	var holderName string
	if j.Holder != nil {
		holderName = *j.Holder
	}
	holds := j.Holder != nil && *j.Holder == in.Agent
	out := Work{Job: j, Next: nextStep(j, nil, holds)}
	canTake := j.State == "asked" || j.State == "running" && (j.Holder == nil || in.Takeover)
	candidateWork := in.Batch != nil || in.Imported != nil
	if !leader && !holds && canTake && (in.State != "running" || candidateWork) {
		return out, fail.Conflict("take job %d first with state running", j.ID)
	}
	if candidateWork {
		if holds && j.State == "stopped" {
			return out, fail.Conflict("job %d is stopped. %s", j.ID, out.Next)
		}
		return s.candidateWork(tx, out, in, holds)
	}
	look := in.State == "" && in.Line == nil && in.Preview == nil && in.Report == nil
	stopReport := j.State == "stopped" && in.State == "" && in.Line == nil && in.Preview == nil && in.Report != nil
	ended := j.State == "done" || j.State == "failed" || j.State == "stopped"
	if ended && holds && look {
		if j.Kind == "import" {
			out.Candidates, err = candidates.ImportRows(tx, j.ID)
		}
		return out, err
	}
	if ended {
		refusal := out.Next
		if leader {
			out.Next = "The job's report is in this answer. " + wordsLeaderEnd
			refusal = "Look at the job for its report. " + wordsLeaderEnd
			if j.Report == nil {
				out.Next = "The job has no report yet. " + wordsLeaderEnd
				if j.State == "stopped" && j.Holder == nil {
					out.Next = "No agent took this job. No stop report is needed. " + wordsLeaderEnd
				} else if j.State == "stopped" {
					out.Next = fmt.Sprintf("The job has no report yet. Ask %s for the stop report; when that agent is gone, give it yourself: a report and no state.", holderName)
				}
				refusal = out.Next
			}
			if look {
				return out, nil
			}
		}
		if j.State != "stopped" || !(holds || leader && stopReport) {
			return out, fail.Conflict("job %d is %s. %s", j.ID, j.State, refusal)
		}
		if !stopReport {
			if in.Report != nil {
				return out, fail.Invalid("a stopped job takes only a report of what was written")
			}
			return out, fail.Conflict("job %d is stopped. %s", j.ID, refusal)
		}
		if j.Report != nil {
			return out, fail.Conflict("job %d already has its stop report. %s", j.ID, refusal)
		}
		if leader && j.Holder == nil {
			return out, fail.Conflict("job %d is stopped. %s", j.ID, refusal)
		}
	}
	if leader && !look && !stopReport && in.State != "failed" {
		return out, fail.Conflict("the coordinator does not run job %d: start an agent for it, j-%d, that takes it", j.ID, j.ID)
	}
	if !leader && !holds && !canTake {
		if holderName != "" && j.State == "running" {
			return out, fail.Conflict("job %d is held by %s. Tell the coordinator that the job is held and end your turn; only when the coordinator says that agent is gone, take it with takeover.", j.ID, holderName)
		}
		if holderName != "" {
			return out, fail.Conflict("job %d is held by %s. Tell the coordinator that the job is held and end your turn.", j.ID, holderName)
		}
		return out, fail.Conflict("take job %d first with state running", j.ID)
	}

	ending := in.State == "done" || in.State == "failed"
	if ending && (in.Report == nil || strings.TrimSpace(in.Report.Text) == "") {
		return out, fail.Invalid("%s needs a report with non-empty report.text", in.State)
	}
	if stopReport && strings.TrimSpace(in.Report.Text) == "" {
		return out, fail.Invalid("a stop report needs non-empty report.text")
	}
	if in.Line != nil && len(*in.Line) > maxLine {
		return out, fail.Invalid("line holds at most %d bytes", maxLine)
	}
	if in.Report != nil {
		if !ending && j.State != "stopped" {
			return out, fail.Invalid("report belongs to a done, failed or stopped job")
		}
		in.Report.Links, in.Report.Failed = append([]Link{}, in.Report.Links...), nonNil(in.Report.Failed)
		if len(toJSON(in.Report)) > maxReport {
			return out, fail.Invalid("report holds at most %d bytes of JSON", maxReport)
		}
	}
	if (in.State == "waiting") != (in.Preview != nil) {
		return out, fail.Invalid("waiting needs a preview, and preview belongs to waiting")
	}
	if in.Preview != nil {
		if err := checkRows(*in.Preview); err != nil {
			return out, err
		}
		if j.Kind == "import" {
			var input candidates.ImportJobInput
			if err := json.Unmarshal(j.Input, &input); err != nil {
				return out, err
			}
			ids := make([]string, len(*in.Preview))
			for i, r := range *in.Preview {
				ids[i] = r.ID
			}
			if err := candidates.CheckImportPreview(j.ID, input, ids); err != nil {
				return out, err
			}
		}
	}
	if j.State == "waiting" && !leader && in.State != "" {
		return out, fail.Conflict("job %d is waiting for master's preview decision", j.ID)
	}
	dec, err := latestDecision(tx, j.ID)
	if err != nil {
		return out, err
	}
	at := s.ts()
	resuming := in.State == "running" && (!holds || j.waitingWorker)
	if j.State == "running" && dec != nil && in.State == "waiting" {
		if !dec.Acted {
			heard, err := seen(tx, in.Agent, dec.ID)
			if err != nil {
				return out, err
			}
			if !heard {
				out.Decision = dec
				out.Next = fmt.Sprintf("Master approved your last preview in decision %d. If the coordinator already gave you this decision and you carried it out, send the preview again as it is. Otherwise, apply only the approved rows first, then send the preview again.", dec.ID)
				if dec.Decision == "dropped" {
					out.Next = wordsDropped
				}
				if err := noteSeen(tx, in.Agent, dec.ID, at); err != nil {
					return out, err
				}
				if err := tx.Commit(); err != nil {
					return out, err
				}
				return out, &fail.Error{Status: 409, Code: "conflict", Message: out.Next, Decision: dec}
			}
		}
		if dec.Decision == "dropped" {
			return out, fail.Conflict("master dropped the preview of job %d: end the job with your report", j.ID)
		}
	}
	if j.State == "running" && dec != nil && (!dec.Acted || resuming) {
		out.Decision = dec
	}
	if leader {
		out.Next = wordsLeader
	} else {
		out.Next = nextStep(j, out.Decision, holds)
	}
	if look {
		if holds && j.Kind == "import" {
			if out.Candidates, err = candidates.ImportRows(tx, j.ID); err != nil {
				return out, err
			}
		}
		if holds && out.Decision != nil {
			if err := noteSeen(tx, in.Agent, out.Decision.ID, at); err != nil {
				return out, err
			}
			if err := tx.Commit(); err != nil {
				return out, err
			}
		}
		return out, nil
	}
	if holds && j.State == "running" && !resuming && dec != nil && !dec.Acted {
		// This call may be the first to see a decision that raced a progress line: later calls
		// must not show it again.
		if _, err := tx.Exec(`UPDATE job_decisions SET acted = 1 WHERE id = ?`, dec.ID); err != nil {
			return out, err
		}
	}

	agent := in.Agent
	j.Agent = &agent
	if holds && j.State == "running" {
		j.waitingWorker = false
	}
	if in.Line != nil {
		j.Line = *in.Line
	}
	switch in.State {
	case "running":
		j.State = "running"
		j.waitingWorker = false
		if !holds {
			j.Holder, j.HeldAt = &agent, at
		}
		if j.StartedAt == "" {
			j.StartedAt = at
		}
		out.Next = nextStep(j, out.Decision, true)
		if resuming && out.Decision != nil && out.Decision.Decision == "approved" {
			out.Next = wordsCheck
		}
		if j.Kind == "import" {
			if out.Candidates, err = candidates.ImportRows(tx, j.ID); err != nil {
				return out, err
			}
		}
	case "waiting":
		j.State, j.Preview, j.previewN, j.previewedAt = "waiting", append([]Row{}, (*in.Preview)...), j.previewN+1, at
		out.Decision = nil
		out.Next = wordsWait
	case "done", "failed":
		j.State, j.EndedAt = in.State, at
		out.Decision = nil
		if leader {
			out.Next = "The job's report is in this answer. " + wordsLeaderEnd
		} else {
			out.Next = wordsEnd
		}
	}
	if in.Report != nil {
		j.Report = in.Report
		if j.State == "stopped" {
			out.Next = wordsEnd
			if leader {
				out.Next = "The stop report is in this answer. " + wordsLeaderEnd
			}
		}
	}
	if out.Decision != nil {
		if err := noteSeen(tx, in.Agent, out.Decision.ID, at); err != nil {
			return out, err
		}
	}
	j, err = saveWork(tx, j, at)
	out.Job, err = s.commit(tx, j, err)
	return out, err
}

func checkRows(rows []Row) error {
	if len(rows) == 0 {
		return fail.Invalid("preview needs at least one row. With nothing to write, finish the job with a report")
	}
	if len(rows) > maxRows {
		return fail.Invalid("preview has more than %d rows", maxRows)
	}
	seen := make(map[string]bool, len(rows))
	for i, r := range rows {
		if strings.TrimSpace(r.ID) == "" || strings.TrimSpace(r.Text) == "" {
			return fail.Invalid("preview row %d needs id and text", i+1)
		}
		if len(r.Text) > maxRowText {
			return fail.Invalid("preview row %d text holds at most %d bytes", i+1, maxRowText)
		}
		if len(r.Link) > maxRowLink {
			return fail.Invalid("preview row %d link holds at most %d bytes", i+1, maxRowLink)
		}
		if seen[r.ID] {
			return fail.Invalid("preview row id %q is repeated", r.ID)
		}
		seen[r.ID] = true
	}
	if len(toJSON(rows)) > maxPreview {
		return fail.Invalid("preview holds at most %d bytes of JSON", maxPreview)
	}
	return nil
}

// candidateWork files a finder's rows or an import's receipts: the holder alone, while the job
// runs (an import's receipts also while a later preview waits).
func (s *Service) candidateWork(tx *sql.Tx, out Work, in WorkInput, holder bool) (Work, error) {
	j := out.Job
	waiting := j.State == "waiting"
	if !holder || (j.State != "running" && !(waiting && (in.Batch != nil || j.Kind == "import"))) {
		return out, fail.Conflict("only the holder of a running job may file a batch or report imported candidates")
	}
	if waiting && in.Batch != nil {
		return out, fail.Conflict("job %d waits for master's decision on its preview: send the next batch after it", j.ID)
	}
	if in.State != "" || in.Preview != nil || in.Report != nil || in.Batch != nil && in.Imported != nil {
		return out, fail.Invalid("batch and imported each take a call of their own, with optional line")
	}
	if in.Line != nil {
		if len(*in.Line) > maxLine {
			return out, fail.Invalid("line holds at most %d bytes", maxLine)
		}
		j.Line = *in.Line
	}
	at := s.ts()
	var changed []int64
	var err error
	if in.Batch != nil {
		k, _ := kindOf(j.Kind)
		if !k.Finds {
			return out, fail.Invalid("jobs of kind %q do not file candidates", j.Kind)
		}
		var ack candidates.BatchAck
		ack, changed, err = candidates.AddBatch(tx, s.library(), j.ID, j.Project, *in.Batch, at)
		if err != nil {
			return out, err
		}
		out.Batch = &ack
		out.Next = "Send more candidate rows, or done: true in batch to file the run."
		if ack.Filed {
			out.Next = "The candidate run is recorded. You can advance its window and finish the job with a report."
		}
	} else {
		if j.Kind != "import" {
			return out, fail.Invalid("only an import job takes imported candidates")
		}
		var input candidates.ImportJobInput
		if err := json.Unmarshal(j.Input, &input); err != nil {
			return out, err
		}
		changed, err = candidates.ReportImported(tx, j.ID, input, *in.Imported, approvedRows(tx, j.ID), at)
		if err != nil {
			return out, err
		}
		decision, err := latestDecision(tx, j.ID)
		if err != nil {
			return out, err
		}
		// A receipt of an earlier approval must not use up a new decision.
		if decision != nil && decision.Decision == "approved" && !decision.Acted &&
			slices.ContainsFunc(*in.Imported, func(result candidates.Imported) bool {
				return slices.Contains(decision.Rows, strconv.FormatInt(result.Candidate, 10))
			}) {
			if _, err := tx.Exec("UPDATE job_decisions SET acted=1 WHERE id=?", decision.ID); err != nil {
				return out, err
			}
		}
		if j.State == "running" {
			out.Next = "Report more imported candidates as they are written, then finish the job with a report."
		}
	}
	agent := in.Agent
	j.Agent = &agent
	j, err = saveWork(tx, j, at)
	out.Job, err = s.commit(tx, j, err, changed...)
	return out, err
}
