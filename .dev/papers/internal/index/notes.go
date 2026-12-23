package index

import (
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"cortexpapers/internal/fail"
)

// A paper's note in the vault is a top-level .md file of the upkeep folder, made by Obsidian's
// Zotero plugin from the template. Its frontmatter names the paper (`zotero_item_key`), and its
// region `paper_state` holds the six lines `> <field>:: <value>` that Obsidian's status widget
// writes and reads. Three of them are master's own (Own). They are the truth: what a page shows is
// what the note says, and master's press on a page writes that one line of the note and nothing
// else. A note made before the template held project_url has the five others: its project page is
// None, and a press on it writes its one line as on any other.

// The fields of a note that are master's own, by the names their lines have.
const (
	FieldStatus   = "status"
	FieldRate     = "rate"
	FieldInterest = "interesting_rate"
)

// Fields are the fields a press may set, in the note's order.
var Fields = []string{FieldStatus, FieldRate, FieldInterest}

// stateFields are the lines of the template's block, each there once. The line fieldProject is
// there at most once: a note made before the template held it has none.
var stateFields = [...]string{FieldStatus, FieldRate, FieldInterest, "ai_score", "code_url"}

const fieldProject = "project_url"

// maxRate is the last star of the widget's row; 0 is no star.
const maxRate = 10

// Own is what master said of a paper: whether they read it, and their two rates of it.
type Own struct {
	// Status is no read, reading or finished (marks.go).
	Status   string `json:"status"`
	Rate     int    `json:"rate"`
	Interest int    `json:"interesting_rate"`
}

// unsaid is what the template gives a new note: master said nothing yet.
var unsaid = Own{Status: NoRead}

// get is a field as its line has it.
func (o Own) get(field string) string {
	switch field {
	case FieldRate:
		return strconv.Itoa(o.Rate)
	case FieldInterest:
		return strconv.Itoa(o.Interest)
	}
	return o.Status
}

// with is o with one field set to a value parseOwn took.
func (o Own) with(field, value string) Own {
	switch field {
	case FieldRate:
		o.Rate, _ = strconv.Atoi(value)
	case FieldInterest:
		o.Interest, _ = strconv.Atoi(value)
	default:
		o.Status = value
	}
	return o
}

// checkOwn refuses a field that is not master's and a value its line does not take.
func checkOwn(field, value string) error {
	switch field {
	case FieldStatus:
		if !slices.Contains(Statuses, value) {
			return fail.Invalid("status is one of: %s", strings.Join(Statuses, ", "))
		}
	case FieldRate, FieldInterest:
		if n, err := strconv.Atoi(value); err != nil || n < 0 || n > maxRate || strconv.Itoa(n) != value {
			return fail.Invalid("%s is a whole number from 0 to %d", field, maxRate)
		}
	default:
		return fail.Invalid("a press sets one of: %s", strings.Join(Fields, ", "))
	}
	return nil
}

// PaperNote is a paper's note in the vault: its name in the upkeep folder, why its lines are not
// read and not written, when they are not, and the project page's link of its block, empty for
// None and for a note without the line.
type PaperNote struct {
	Path       string `json:"path"`
	Problem    string `json:"problem"`
	ProjectURL string `json:"project_url"`
}

type cachedNote struct {
	file    docFile
	key     string // the paper it names; empty for a file that is no paper's note
	own     Own
	project string // the project page's link of the block, empty for None or no line
	problem string
	unread  bool // the file could not be read, so that whose note it is is not known
}

var (
	noteKeyLine = regexp.MustCompile(`(?m)^zotero_item_key:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#"'\[\]{}]+))[ \t]*(?:#[^\n]*)?$`)
	stateMarker = regexp.MustCompile(`(?m)^%% (begin|end) paper_state %%[ \t]*\r?$`)
	stateLine   = regexp.MustCompile(`(?m)^> ([a-z_]+)::[ \t]*([^\r\n]*)`)
	leadingInt  = regexp.MustCompile(`^\d+`)
)

// noteLines finds the lines of a note's block: each field's whole line, without its line end, as
// a place in text. A block that does not have the template's form is an error, in words that
// follow the note's name.
func noteLines(text []byte) (map[string][2]int, map[string]string, error) {
	marks := stateMarker.FindAllSubmatchIndex(text, -1)
	if len(marks) != 2 || string(text[marks[0][2]:marks[0][3]]) != "begin" || string(text[marks[1][2]:marks[1][3]]) != "end" {
		return nil, nil, errors.New("does not hold the template's region paper_state once")
	}
	from, to := marks[0][1], marks[1][0]
	places, values := map[string][2]int{}, map[string]string{}
	for _, m := range stateLine.FindAllSubmatchIndex(text[from:to], -1) {
		field := string(text[from+m[2] : from+m[3]])
		if _, twice := places[field]; twice {
			return nil, nil, fmt.Errorf("has the line %s twice in its region paper_state", field)
		}
		places[field] = [2]int{from + m[0], from + m[1]}
		values[field] = strings.TrimSpace(string(text[from+m[4] : from+m[5]]))
	}
	for _, field := range stateFields {
		if _, ok := places[field]; !ok {
			return nil, nil, fmt.Errorf("has no %s line in its region paper_state", field)
		}
	}
	return places, values, nil
}

// parseNote reads whose note a file is, what master said in it and its project page.
func parseNote(text []byte) (key string, own Own, project string, err error) {
	header, _, ok := frontmatter(string(text))
	if ok {
		key = scalar(header, noteKeyLine)
	}
	if key == "" {
		return "", unsaid, "", nil
	}
	_, values, err := noteLines(text)
	if err != nil {
		return key, unsaid, "", err
	}
	project = link(values[fieldProject])
	own = unsaid
	// a rate is read as the widget reads it: the whole number it starts with, else none
	own.Rate, own.Interest = stars(values[FieldRate]), stars(values[FieldInterest])
	if s := values[FieldStatus]; slices.Contains(Statuses, s) {
		own.Status = s
	} else if s != "" {
		err = fmt.Errorf("has the status %q, which is none of: %s", s, strings.Join(Statuses, ", "))
	}
	return key, own, project, err
}

func stars(value string) int {
	n, err := strconv.Atoi(leadingInt.FindString(value))
	if err != nil {
		return 0
	}
	return min(n, maxRate)
}

// indexNotes reads the notes among the upkeep folder's top-level files. A note whose name, size
// and time did not change is not read again.
func (next *folderIndex) indexNotes(root *os.Root, files []docFile, previous map[string]cachedNote) {
	for _, file := range files {
		if path.Ext(file.Path) != ".md" {
			continue
		}
		row := previous[file.Path]
		if row.file != file || row.unread {
			row = cachedNote{file: file}
			if text, _, err := readNote(root, file.Path); err != nil {
				row.unread = true
			} else {
				var bad error
				if row.key, row.own, row.project, bad = parseNote(text); bad != nil {
					row.problem = bad.Error()
				}
			}
		}
		next.notes[file.Path] = row
		if row.key != "" {
			next.noteOf[row.key] = append(next.noteOf[row.key], file.Path)
		}
	}
}

// readNote reads a whole note, and the mode of its file.
func readNote(root *os.Root, name string) ([]byte, os.FileMode, error) {
	f, err := openFile(root, name)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	text, err := io.ReadAll(io.LimitReader(f, maxDoc+1))
	if err != nil {
		return nil, 0, err
	}
	if len(text) > maxDoc {
		return nil, 0, fmt.Errorf("it is over %d MiB", maxDoc>>20)
	}
	return text, st.Mode().Perm(), nil
}

// note is a paper's note, what master said in it, and whether it can be written: a paper that two
// notes name, or whose note does not have the template's block, has a problem in its place.
func (v folderIndex) note(key string) (*PaperNote, cachedNote) {
	names := v.noteOf[key]
	if len(names) == 0 {
		return nil, cachedNote{}
	}
	row := v.notes[names[0]]
	if len(names) > 1 {
		row.own = unsaid
		row.problem = fmt.Sprintf("is one of %d notes that name this paper (%s)", len(names), strings.Join(names, ", "))
	}
	return &PaperNote{Path: names[0], Problem: row.problem, ProjectURL: row.project}, row
}

// noteProblems says which notes are not read, for the state.
func (v folderIndex) noteProblems() string {
	var bad []string
	for name, row := range v.notes {
		if row.unread {
			bad = append(bad, name+" cannot be read")
		} else if row.key != "" {
			if _, seen := v.note(row.key); seen.problem != "" {
				bad = append(bad, name+" "+seen.problem)
			}
		}
	}
	if len(bad) == 0 {
		return ""
	}
	slices.Sort(bad)
	words := strings.Join(bad[:min(5, len(bad))], "; ")
	if more := len(bad) - 5; more > 0 {
		words += fmt.Sprintf("; and %d more", more)
	}
	return "notes of the vault whose status is not read: " + words
}

// noteTries is how often a note that changes under the write is read again.
const noteTries = 3

// writeNote sets one line of a paper's note, and leaves every other byte as it is. The note is
// read again for it: it must still name the paper, have the template's block and say `seen`, what
// it said when it was looked at. The new text takes the note's place in one step, and only while
// the note is still the text that was read.
func writeNote(folder, name, key, field, seen, value string) error {
	root, err := openFolder(folder)
	if err != nil {
		return fail.Unavailable("the vault's folder %s cannot be opened: nothing was written", folder)
	}
	defer root.Close()
	for range noteTries {
		text, mode, err := readNote(root, name)
		if errors.Is(err, os.ErrNotExist) {
			return fail.Changed("the note %s is gone from the vault: nothing was written", name)
		} else if err != nil {
			return fail.Unavailable("the note %s cannot be read, and nothing was written: %v", name, err)
		}
		named, own, _, err := parseNote(text)
		if err != nil {
			return fail.Conflict("the note %s %v: nothing was written", name, err)
		}
		if named != key {
			return fail.Changed("the note %s is another paper's now: nothing was written", name)
		}
		if now := own.get(field); now != seen {
			return fail.Changed("the note %s says %s %s now: nothing was written", name, field, now)
		}
		places, _, err := noteLines(text)
		if err != nil {
			return fail.Conflict("the note %s %v: nothing was written", name, err)
		}
		at := places[field]
		next := slices.Concat(text[:at[0]], []byte("> "+field+":: "+value), text[at[1]:])
		if bytes.Equal(next, text) {
			return nil
		}
		done, err := replaceNote(root, name, mode, text, next)
		if err != nil {
			return fail.Unavailable("the note %s could not be written, and stands as it was: %v", name, err)
		}
		if done {
			return nil
		}
	}
	return fail.Changed("the note %s is being changed by another program: nothing was written, press again", name)
}

// replaceNote puts text in a note's place by a rename, and answers false, with nothing changed,
// when the note is no longer the text `was`. The new file stands beside the note under a hidden
// name first, which Obsidian passes over.
func replaceNote(root *os.Root, name string, mode os.FileMode, was, text []byte) (bool, error) {
	part := ".cortex-" + strings.ToLower(rand.Text()) + ".new"
	f, err := root.OpenFile(part, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return false, err
	}
	placed := false
	defer func() {
		if !placed {
			root.Remove(part)
		}
	}()
	_, err = f.Write(text)
	err = errors.Join(err, f.Chmod(mode), f.Sync())
	if err = errors.Join(err, f.Close()); err != nil {
		return false, err
	}
	now, _, err := readNote(root, name)
	if errors.Is(err, os.ErrNotExist) || err == nil && !bytes.Equal(now, was) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := root.Rename(part, filepath.FromSlash(name)); err != nil {
		return false, err
	}
	placed = true
	return true, nil
}

// noteRest is how long a note stands unchanged before a kept mark is written into it: the plugin
// that makes a note, and the merge that fills it, are done with it by then.
const noteRest = 30 * time.Second

// rested says whether a file was last changed noteRest ago; a time to come is a clock's mistake.
func (f docFile) rested(now time.Time) bool {
	at, err := time.Parse(time.RFC3339Nano, f.Modified)
	age := now.Sub(at)
	return err == nil && (age >= noteRest || age < 0)
}
