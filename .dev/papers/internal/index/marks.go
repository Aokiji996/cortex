package index

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"cortexpapers/internal/fail"
)

// What master says of a paper stands in the paper's note in the vault (notes.go). A paper with no
// note keeps it here, as a mark, until its note is there: the mark is then written into the note,
// once, and the note is the truth from then on. The words are those of a note's `status` line.
// Nothing here sets a mark by itself: only master's press on the page does.
const (
	NoRead   = "no read"
	Reading  = "reading"
	Finished = "finished"
)

// Statuses are the marks a paper may have, in their order.
var Statuses = []string{NoRead, Reading, Finished}

// Mark is what master said of one paper that has no note, and when. A paper master said nothing
// of has none.
type Mark struct {
	Status   string `json:"status"`
	Rate     int    `json:"rate,omitempty"`
	Interest int    `json:"interesting_rate,omitempty"`
	At       string `json:"at"`
}

func (m Mark) own() Own { return Own{m.Status, m.Rate, m.Interest} }

const marksFile = "marks.json"

// loadMarks reads the marks kept in dir. A file that is there and cannot be read is an error: it
// is then never written over.
func loadMarks(dir string) (map[string]Mark, error) {
	marks := map[string]Mark{}
	data, err := os.ReadFile(filepath.Join(dir, marksFile))
	if errors.Is(err, os.ErrNotExist) {
		return marks, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &marks); err != nil {
		return nil, err
	}
	for key, m := range marks {
		if !slices.Contains(Statuses, m.Status) {
			return nil, fmt.Errorf("the paper %s has the status %q", key, m.Status)
		}
		if min(m.Rate, m.Interest) < 0 || max(m.Rate, m.Interest) > maxRate {
			return nil, fmt.Errorf("the paper %s has a rate outside 0 to %d", key, maxRate)
		}
	}
	return marks, nil
}

func saveMarks(dir string, marks map[string]Mark) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(marks, "", " ")
	if err != nil {
		return err
	}
	next := filepath.Join(dir, marksFile+".new")
	if err := os.WriteFile(next, append(data, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(next, filepath.Join(dir, marksFile))
}

// openMarks reads the kept marks once, before anything is served.
func (x *Index) openMarks() {
	marks, err := loadMarks(x.cfg.VarDir)
	if err != nil {
		x.marksProblem = "the reading marks (" + filepath.Join(x.cfg.VarDir, marksFile) + ") could not be read, and none is set until they can: " + err.Error()
		marks = map[string]Mark{}
	}
	x.marks = marks
}

// keep keeps what master said of a paper that has no note, and tells every page. The caller
// holds markMu.
func (x *Index) keep(key string, own Own) error {
	if x.marksProblem != "" {
		return fail.Unavailable("%s", x.marksProblem)
	}
	x.mu.Lock()
	next := maps.Clone(x.marks)
	x.mu.Unlock()
	if own == unsaid {
		delete(next, key)
	} else {
		next[key] = Mark{Status: own.Status, Rate: own.Rate, Interest: own.Interest, At: x.ts()}
	}
	if err := saveMarks(x.cfg.VarDir, next); err != nil {
		return fmt.Errorf("the mark could not be kept: %w", err)
	}
	x.mu.Lock()
	x.marks = next // a new map: a reader of the old one keeps it whole
	x.emit("papers.changed", x.stateLocked())
	x.mu.Unlock()
	return nil
}

// Set takes master's press on a paper of the library, one of its Fields, and answers the paper
// with it. It is written into the paper's note, and kept as a mark while the paper has none. The
// notes are looked at first, so that a note made or changed a moment ago is known. was, when
// given, is what the page showed: a press on something else is refused, and nothing is written.
func (x *Index) Set(key, field, value string, was *string) (LibraryPaper, error) {
	if err := checkOwn(field, value); err != nil {
		return LibraryPaper{}, err
	}
	x.markMu.Lock() // one press at a time, so that none is written over by an older copy
	defer x.markMu.Unlock()
	x.pollFolders()
	p, err := x.Paper(key)
	if err != nil {
		return LibraryPaper{}, err
	}
	if now := p.Own.get(field); was != nil && *was != now {
		return LibraryPaper{}, fail.Changed("its %s is %s now, not the %s the page showed: nothing was written", field, now, *was)
	}
	_, docs, marks := x.snapshot()
	if docs.upkeepShut {
		return LibraryPaper{}, fail.Unavailable("%s, so whether the paper has a note is not known: nothing was written", docs.upkeepProblem)
	}
	kept, marked := marks[key]
	if p.Note == nil {
		if p.Own.get(field) != value {
			if err := x.keep(key, p.Own.with(field, value)); err != nil {
				return LibraryPaper{}, err
			}
		}
		return x.Paper(key)
	}
	if p.Note.Problem != "" {
		return LibraryPaper{}, fail.Conflict("the note %s %s: nothing was written", p.Note.Path, p.Note.Problem)
	}
	_, note := docs.note(key)
	if err := writeNote(x.cfg.Upkeep, p.Note.Path, key, field, note.own.get(field), value); err != nil {
		return LibraryPaper{}, err
	}
	// a mark that still waited for the note gives way to the press, in this field
	if marked && kept.own().get(field) != unsaid.get(field) {
		if err := x.keep(key, kept.own().with(field, unsaid.get(field))); err != nil {
			return LibraryPaper{}, err
		}
	}
	x.pollFolders(p.Note.Path)
	return x.Paper(key)
}

// carryMarks writes the marks of papers that got a note since into those notes, and lets them go:
// once, for a line the note still has as the template gave it. What master already said in the
// note stands. A mark that cannot be written stays, and the state says why.
func (x *Index) carryMarks() {
	x.markMu.Lock()
	defer x.markMu.Unlock()
	_, docs, marks := x.snapshot()
	problems := []string{}
	for _, key := range slices.Sorted(maps.Keys(marks)) {
		note, row := docs.note(key)
		if note == nil || note.Problem != "" || !row.file.rested(x.cfg.Now()) || x.ctx.Err() != nil {
			continue
		}
		own, wrote := marks[key].own(), false
		for _, field := range Fields {
			if own.get(field) == unsaid.get(field) {
				continue
			}
			if row.own.get(field) == unsaid.get(field) {
				if err := writeNote(x.cfg.Upkeep, note.Path, key, field, unsaid.get(field), own.get(field)); err != nil {
					problems = append(problems, err.Error())
					continue
				}
				wrote = true
			}
			own = own.with(field, unsaid.get(field))
		}
		if own != marks[key].own() {
			if wrote {
				x.pollFolders(note.Path) // the note as it is now, before the mark it came from is gone
			}
			if err := x.keep(key, own); err != nil {
				problems = append(problems, err.Error())
			}
		}
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if words := strings.Join(problems, "; "); words != x.carryProblem {
		x.carryProblem = words
		x.emit("papers.changed", x.stateLocked())
	}
}
