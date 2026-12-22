package jobs

import (
	"context"
	"strings"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/fail"
)

// Batches answers a project's candidate runs, newest first.
func (s *Service) Batches(ctx context.Context, project string, limit int, before int64) (candidates.Batches, error) {
	if err := s.hubProject(ctx, project); err != nil {
		return candidates.Batches{}, err
	}
	return candidates.ListBatches(s.db, s.library(), project, limit, before)
}

// Batch answers one run with its candidates.
func (s *Service) Batch(id int64, filter candidates.Filter) (candidates.BatchDetail, error) {
	return candidates.BatchByID(s.db, s.library(), id, filter)
}

// Candidates answers a project's candidates, newest first.
func (s *Service) Candidates(ctx context.Context, project string, filter candidates.Filter) (candidates.List, error) {
	if err := s.hubProject(ctx, project); err != nil {
		return candidates.List{}, err
	}
	return candidates.ListProject(s.db, s.library(), project, filter)
}

// SetCandidates is master's drop or restore of candidates, all or none.
func (s *Service) SetCandidates(ctx context.Context, project string, in candidates.StateInput) (candidates.List, error) {
	if err := s.hubProject(ctx, project); err != nil {
		return candidates.List{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return candidates.List{}, err
	}
	defer tx.Rollback()
	out, changed, err := candidates.SetState(tx, s.library(), project, in, s.ts())
	if err != nil {
		return out, err
	}
	if err := tx.Commit(); err != nil {
		return out, err
	}
	s.candidatesChanged(project, changed...)
	return out, nil
}

// Import starts an import job for the ticked candidates, which it holds until it writes them or
// ends, and tells the project's coordinator.
func (s *Service) Import(ctx context.Context, project string, in candidates.ImportInput) (Job, error) {
	if strings.TrimSpace(in.Collection) == "" {
		return Job{}, fail.Invalid("collection must name a Zotero collection key")
	}
	if err := s.hubProject(ctx, project); err != nil {
		return Job{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	rows, err := candidates.Select(tx, project, in.IDs, true)
	if err != nil {
		return Job{}, err
	}
	read, state := s.cfg.Library.Library()
	if _, ok := candidates.FindCollection(read, state.State == "ok", in.Collection); !ok {
		return Job{}, fail.Invalid("unknown Zotero collection key %q", in.Collection)
	}
	j, err := insertJob(tx, project, "import", toJSON(candidates.ImportJobInput{Candidates: in.IDs, Collection: in.Collection}), "", s.now())
	if err != nil {
		return j, err
	}
	changed, err := candidates.Hold(tx, j.ID, rows, j.CreatedAt)
	if err == nil {
		err = s.tell(tx, &j, "asked")
	}
	return s.commit(tx, j, err, changed...)
}

func (s *Service) candidatesChanged(project string, batches ...int64) {
	if len(batches) == 0 {
		return
	}
	batch := &batches[0]
	for _, id := range batches[1:] {
		if id != *batch {
			batch = nil
			break
		}
	}
	s.emitCandidates(project, batch)
}

func (s *Service) emitCandidates(project string, batch *int64) {
	s.emitMu.Lock()
	defer s.emitMu.Unlock()
	s.emit("candidate.changed", struct {
		Project string `json:"project"`
		Batch   *int64 `json:"batch"`
	}{project, batch})
}
