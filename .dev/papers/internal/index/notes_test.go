package index

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"cortexpapers/internal/fail"
)

// noteText is a paper's note as the plugin makes it, cut to what matters here: a widget that
// speaks of the same fields, the persistent regions, highlights after them.
func noteText(key, status, rate, interest string) string {
	return "---\ncssclasses:\n  - \"wideTable\"\nzotero_item_key: \"" + key + "\"\n---\n# A paper\n" +
		"```dataviewjs\nconst re = /^>\\s*status::.*$/m; // > status:: is written by a press\n```\n" +
		"%% begin contents %%\nWhat it says, with ünïcode.  \n%% end contents %%\n\n" +
		"%% begin paper_state %%\n\n%%\n> status:: " + status + "\n> rate:: " + rate + "\n> interesting_rate:: " + interest +
		"\n> ai_score:: 8.6\n> code_url:: https://example.org/a\n%%\n\n%% end paper_state %%\n\n## Highlights\n> status is a word here\n"
}

// withProject is a note as the template makes it since it holds project_url: the line after
// code_url. noteText alone is a note of the five lines of before.
func withProject(note, url string) string {
	return strings.Replace(note, "> code_url:: https://example.org/a\n", "> code_url:: https://example.org/a\n> project_url:: "+url+"\n", 1)
}

type vault struct {
	t   *testing.T
	dir string
	x   *Index
	now time.Time
	at  time.Time // the last write's time: each is later than the one before, as master's are
}

// openVault opens an index over two papers and an upkeep folder of the test's own.
func openVault(t *testing.T) *vault {
	t.Helper()
	v := &vault{t: t, dir: filepath.Join(t.TempDir(), "02-papers"), now: time.Now(), at: time.Now().Add(-time.Second)}
	if err := os.Mkdir(v.dir, 0o700); err != nil {
		t.Fatal(err)
	}
	v.x = testOpen(t, Config{VarDir: t.TempDir(), Upkeep: v.dir, Now: func() time.Time { return v.now }})
	v.x.mu.Lock()
	v.x.read = &Read{Items: map[string]Paper{"AAAAAAAA": {Key: "AAAAAAAA"}, "BBBBBBBB": {Key: "BBBBBBBB"}}, Collections: map[string]Collection{}}
	v.x.mu.Unlock()
	return v
}

func (v *vault) write(name, text string) {
	v.t.Helper()
	if err := os.WriteFile(filepath.Join(v.dir, name), []byte(text), 0o640); err != nil {
		v.t.Fatal(err)
	}
	v.at = v.at.Add(10 * time.Millisecond)
	if err := os.Chtimes(filepath.Join(v.dir, name), v.at, v.at); err != nil {
		v.t.Fatal(err)
	}
}

// problem is what the state says of the notes; that the test reads no Zotero is no part of it.
func (v *vault) problem() string {
	var said []string
	for _, p := range strings.Split(v.x.State().Problem, "; ") {
		if !strings.Contains(p, "reads no Zotero") && p != "" {
			said = append(said, p)
		}
	}
	return strings.Join(said, "; ")
}

func (v *vault) text(name string) string {
	v.t.Helper()
	b, err := os.ReadFile(filepath.Join(v.dir, name))
	if err != nil {
		v.t.Fatal(err)
	}
	return string(b)
}

func (v *vault) paper(key string) LibraryPaper {
	v.t.Helper()
	p, err := v.x.Paper(key)
	if err != nil {
		v.t.Fatal(err)
	}
	return p
}

// alone fails when the folder holds anything beside the names given: a file left by a write.
func (v *vault) alone(names ...string) {
	v.t.Helper()
	entries, _ := os.ReadDir(v.dir)
	got := []string{}
	for _, e := range entries {
		got = append(got, e.Name())
	}
	if strings.Join(got, "|") != strings.Join(names, "|") {
		v.t.Fatalf("the folder holds %q", got)
	}
}

func refused(t *testing.T, err error, status int, words string) {
	t.Helper()
	var f *fail.Error
	if !errors.As(err, &f) || f.Status != status || !strings.Contains(f.Message, words) {
		t.Fatalf("want %d %q, got %v", status, words, err)
	}
}

func TestTheNoteIsTheTruth(t *testing.T) {
	v := openVault(t)
	v.write("[arXiv - 2026]A paper.md", noteText("AAAAAAAA", "reading", "7", "10"))
	v.write("paper list.md", "no frontmatter, no paper\n")
	v.x.pollFolders()
	p := v.paper("AAAAAAAA")
	if p.Own != (Own{Reading, 7, 10}) || p.Note == nil || *p.Note != (PaperNote{Path: "[arXiv - 2026]A paper.md"}) {
		t.Fatalf("%+v %+v", p.Own, p.Note)
	}
	if b := v.paper("BBBBBBBB"); b.Note != nil || b.Own != unsaid {
		t.Fatalf("a paper with no note: %+v %+v", b.Own, b.Note)
	}
	if s := v.problem(); s != "" {
		t.Fatal(s)
	}
	// what master says in Obsidian reaches every page
	events, stop := v.x.Subscribe()
	defer stop()
	v.write("[arXiv - 2026]A paper.md", noteText("AAAAAAAA", "finished", "7", "10"))
	v.x.pollFolders()
	if e := <-events; e.Name != "papers.changed" || v.paper("AAAAAAAA").Status != Finished {
		t.Fatalf("%s, %s", e.Name, v.paper("AAAAAAAA").Status)
	}
}

// A press changes its own line and no other byte, whatever the note's line ends, mode and mark
// of its encoding are.
func TestAPressWritesOneLine(t *testing.T) {
	for name, form := range map[string]func(string) string{
		"as the plugin writes it": func(s string) string { return s },
		"with CRLF":               func(s string) string { return strings.ReplaceAll(s, "\n", "\r\n") },
		"with a byte order mark":  func(s string) string { return "\uFEFF" + s },
	} {
		t.Run(name, func(t *testing.T) {
			v := openVault(t)
			v.write("A.md", form(noteText("AAAAAAAA", "no read", "0", "0")))
			events, stop := v.x.Subscribe()
			defer stop()
			was := NoRead
			p, err := v.x.Set("AAAAAAAA", FieldStatus, Reading, &was)
			if err != nil || p.Status != Reading {
				t.Fatalf("%+v, %v", p, err)
			}
			if e := <-events; e.Name != "papers.changed" {
				t.Fatal(e.Name)
			}
			if v.text("A.md") != form(noteText("AAAAAAAA", "reading", "0", "0")) {
				t.Fatalf("the note is now:\n%s", v.text("A.md"))
			}
			for _, press := range [][2]string{{FieldRate, "9"}, {FieldInterest, "10"}, {FieldStatus, NoRead}} {
				if _, err := v.x.Set("AAAAAAAA", press[0], press[1], nil); err != nil {
					t.Fatal(err)
				}
			}
			if v.text("A.md") != form(noteText("AAAAAAAA", "no read", "9", "10")) {
				t.Fatalf("the note is now:\n%s", v.text("A.md"))
			}
			if st, _ := os.Stat(filepath.Join(v.dir, "A.md")); runtime.GOOS != "windows" && st.Mode().Perm() != 0o640 {
				t.Fatalf("its mode is %v", st.Mode())
			}
			v.alone("A.md")
			if _, err := os.Stat(filepath.Join(v.x.cfg.VarDir, marksFile)); err == nil {
				t.Fatal("a paper with a note has a mark beside it")
			}
		})
	}
}

// A note's block of six lines and one of the five lines of before are both read and both
// pressed: a press writes its one line, and drops, adds or moves none.
func TestAPressKeepsTheBlockOfFiveAndOfSixLines(t *testing.T) {
	for name, c := range map[string]struct {
		form func(string) string
		page string
	}{
		"six lines, with a page": {func(s string) string { return withProject(s, "https://example.org/p/") }, "https://example.org/p/"},
		"six lines, None":        {func(s string) string { return withProject(s, "None") }, ""},
		"six lines, with CRLF": {func(s string) string {
			return strings.ReplaceAll(withProject(s, "https://example.org/p/"), "\n", "\r\n")
		}, "https://example.org/p/"},
		"five lines": {func(s string) string { return s }, ""},
	} {
		t.Run(name, func(t *testing.T) {
			v := openVault(t)
			v.write("A.md", c.form(noteText("AAAAAAAA", "no read", "0", "0")))
			v.x.pollFolders()
			if p := v.paper("AAAAAAAA"); p.Note == nil || *p.Note != (PaperNote{Path: "A.md", ProjectURL: c.page}) || v.problem() != "" {
				t.Fatalf("%+v %q", p.Note, v.problem())
			}
			was := NoRead
			if _, err := v.x.Set("AAAAAAAA", FieldStatus, Reading, &was); err != nil {
				t.Fatal(err)
			}
			for _, press := range [][2]string{{FieldRate, "9"}, {FieldInterest, "4"}} {
				if _, err := v.x.Set("AAAAAAAA", press[0], press[1], nil); err != nil {
					t.Fatal(err)
				}
			}
			if v.text("A.md") != c.form(noteText("AAAAAAAA", "reading", "9", "4")) {
				t.Fatalf("the note is now:\n%s", v.text("A.md"))
			}
			if p := v.paper("AAAAAAAA"); p.Own != (Own{Reading, 9, 4}) || p.Note.ProjectURL != c.page {
				t.Fatalf("%+v %+v", p.Own, p.Note)
			}
		})
	}
	// The line twice is a block of another form, as any line twice is.
	v := openVault(t)
	v.write("A.md", withProject(withProject(noteText("AAAAAAAA", "no read", "0", "0"), "None"), "None"))
	v.x.pollFolders()
	if s := v.problem(); !strings.Contains(s, "has the line project_url twice") {
		t.Fatal(s)
	}
}

// A press on what the note no longer says writes nothing, and the page is told what it says.
func TestAPressOnAnOldPageIsRefused(t *testing.T) {
	v := openVault(t)
	v.write("A.md", noteText("AAAAAAAA", "no read", "0", "0"))
	v.x.pollFolders()
	events, stop := v.x.Subscribe()
	defer stop()
	v.write("A.md", noteText("AAAAAAAA", "finished", "0", "0")) // master, in Obsidian
	was := NoRead
	_, err := v.x.Set("AAAAAAAA", FieldStatus, Reading, &was)
	refused(t, err, 409, "its status is finished now, not the no read the page showed")
	if e := <-events; e.Name != "papers.changed" || v.paper("AAAAAAAA").Status != Finished {
		t.Fatal("the page is not told")
	}
	if v.text("A.md") != noteText("AAAAAAAA", "finished", "0", "0") {
		t.Fatal("the note was written")
	}
}

// A note that is not as the template makes it is said and never written.
func TestANoteOfAnotherFormIsLeftAlone(t *testing.T) {
	good := noteText("AAAAAAAA", "no read", "0", "0")
	for name, c := range map[string]struct{ text, words string }{
		"no region":         {strings.ReplaceAll(good, "paper_state", "other"), "does not hold the template's region paper_state once"},
		"two regions":       {good + "%% begin paper_state %%\n%% end paper_state %%\n", "does not hold the template's region paper_state once"},
		"a region not shut": {strings.Replace(good, "%% end paper_state %%", "", 1), "does not hold the template's region paper_state once"},
		"no status line":    {strings.Replace(good, "> status:: no read\n", "", 1), "has no status line"},
		"no score line":     {strings.Replace(good, "> ai_score:: 8.6\n", "", 1), "has no ai_score line"},
		"a line twice":      {strings.Replace(good, "> rate:: 0\n", "> rate:: 0\n> status:: reading\n", 1), "has the line status twice"},
		"a word of its own": {noteText("AAAAAAAA", "skimmed", "0", "0"), `has the status "skimmed", which is none of`},
	} {
		t.Run(name, func(t *testing.T) {
			v := openVault(t)
			v.write("A.md", c.text)
			_, err := v.x.Set("AAAAAAAA", FieldStatus, Reading, nil)
			refused(t, err, 409, c.words)
			if v.text("A.md") != c.text {
				t.Fatal("the note was written")
			}
			if p := v.paper("AAAAAAAA"); p.Status != NoRead || p.Note == nil || !strings.Contains(p.Note.Problem, c.words) {
				t.Fatalf("%+v %+v", p.Own, p.Note)
			}
			if s := v.x.State(); !strings.Contains(s.Problem, "A.md "+c.words) {
				t.Fatalf("the state says %q", s.Problem)
			}
			v.alone("A.md")
		})
	}
}

func TestTwoNotesOfOnePaperAreLeftAlone(t *testing.T) {
	v := openVault(t)
	v.write("A.md", noteText("AAAAAAAA", "reading", "0", "0"))
	v.write("B.md", noteText("AAAAAAAA", "finished", "0", "0"))
	_, err := v.x.Set("AAAAAAAA", FieldStatus, Reading, nil)
	refused(t, err, 409, "is one of 2 notes that name this paper (A.md, B.md)")
	if v.text("A.md") != noteText("AAAAAAAA", "reading", "0", "0") || v.text("B.md") != noteText("AAAAAAAA", "finished", "0", "0") {
		t.Fatal("a note was written")
	}
}

// The writer reads the note again: what changed since the look is not written over, and what
// changed elsewhere in the note is kept.
func TestTheWriterReadsTheNoteAgain(t *testing.T) {
	v := openVault(t)
	v.write("A.md", noteText("AAAAAAAA", "finished", "0", "0"))
	refused(t, writeNote(v.dir, "A.md", "AAAAAAAA", FieldStatus, NoRead, Reading), 409, "says status finished now")
	refused(t, writeNote(v.dir, "A.md", "BBBBBBBB", FieldStatus, Finished, Reading), 409, "is another paper's now")
	refused(t, writeNote(v.dir, "gone.md", "AAAAAAAA", FieldStatus, NoRead, Reading), 409, "is gone")
	more := noteText("AAAAAAAA", "finished", "3", "0") + "a line master wrote a moment ago\n"
	v.write("A.md", more)
	if err := writeNote(v.dir, "A.md", "AAAAAAAA", FieldStatus, Finished, Reading); err != nil {
		t.Fatal(err)
	}
	if v.text("A.md") != strings.Replace(more, "> status:: finished", "> status:: reading", 1) {
		t.Fatalf("the note is now:\n%s", v.text("A.md"))
	}
	v.alone("A.md")
}

// A file that is not the one that was read is not replaced, and nothing is left beside it.
func TestANoteThatChangedIsNotReplaced(t *testing.T) {
	v := openVault(t)
	v.write("A.md", "one")
	root, err := openFolder(v.dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	was, mode, err := readNote(root, "A.md")
	if err != nil {
		t.Fatal(err)
	}
	v.write("A.md", "two") // as long as it was
	if done, err := replaceNote(root, "A.md", mode, was, []byte("new")); done || err != nil {
		t.Fatalf("%v, %v", done, err)
	}
	if v.text("A.md") != "two" {
		t.Fatal(v.text("A.md"))
	}
	if err := os.Remove(filepath.Join(v.dir, "A.md")); err != nil {
		t.Fatal(err)
	}
	if done, err := replaceNote(root, "A.md", mode, was, []byte("new")); done || err != nil {
		t.Fatalf("a note that is gone came back: %v, %v", done, err)
	}
	v.alone()
}

// A paper with no note keeps its mark here until its note is there; the mark is then written into
// the note once, and the note is the truth.
func TestAMarkMovesIntoTheNoteOnce(t *testing.T) {
	v := openVault(t)
	for _, press := range [][2]string{{FieldStatus, Reading}, {FieldRate, "8"}} {
		if _, err := v.x.Set("AAAAAAAA", press[0], press[1], nil); err != nil {
			t.Fatal(err)
		}
	}
	v.write("A.md", noteText("AAAAAAAA", "no read", "0", "0"))
	look := func() { v.x.pollFolders(); v.x.carryMarks() }
	look()
	if v.text("A.md") != noteText("AAAAAAAA", "no read", "0", "0") {
		t.Fatal("a note was written while it was being made")
	}
	if p := v.paper("AAAAAAAA"); p.Own != (Own{Reading, 8, 0}) || p.Note == nil {
		t.Fatalf("while the note is new: %+v", p.Own)
	}
	v.now = v.now.Add(noteRest + time.Second)
	look()
	if v.text("A.md") != noteText("AAAAAAAA", "reading", "8", "0") {
		t.Fatalf("the note is now:\n%s", v.text("A.md"))
	}
	if marks, err := loadMarks(v.x.cfg.VarDir); err != nil || len(marks) != 0 {
		t.Fatalf("the mark is still kept: %v, %v", marks, err)
	}
	// set back in Obsidian: nothing brings the mark in again
	v.write("A.md", noteText("AAAAAAAA", "no read", "0", "0"))
	v.now = v.now.Add(time.Hour)
	look()
	if p := v.paper("AAAAAAAA"); p.Own != unsaid || v.text("A.md") != noteText("AAAAAAAA", "no read", "0", "0") {
		t.Fatalf("%+v", p.Own)
	}
	v.alone("A.md")
}

// What master said in the note stands over an older mark, and a press before the mark was moved
// is the last word.
func TestTheNoteStandsOverAMark(t *testing.T) {
	v := openVault(t)
	v.x.Set("AAAAAAAA", FieldStatus, Reading, nil)
	v.x.Set("AAAAAAAA", FieldRate, "8", nil)
	v.x.Set("BBBBBBBB", FieldStatus, Finished, nil)
	v.write("A.md", noteText("AAAAAAAA", "finished", "0", "0"))
	v.write("B.md", noteText("BBBBBBBB", "no read", "0", "0"))
	if p, err := v.x.Set("BBBBBBBB", FieldStatus, NoRead, nil); err != nil || p.Status != NoRead {
		t.Fatalf("%+v, %v", p.Own, err)
	}
	v.now = v.now.Add(time.Hour)
	v.x.pollFolders()
	v.x.carryMarks()
	if v.text("A.md") != noteText("AAAAAAAA", "finished", "8", "0") || v.text("B.md") != noteText("BBBBBBBB", "no read", "0", "0") {
		t.Fatalf("the notes are now:\n%s\n%s", v.text("A.md"), v.text("B.md"))
	}
	if marks, _ := loadMarks(v.x.cfg.VarDir); len(marks) != 0 {
		t.Fatalf("still kept: %v", marks)
	}
}

func TestAMarkThatCannotMoveIsSaid(t *testing.T) {
	if os.Getuid() <= 0 {
		t.Skip("root writes everywhere, and Windows closes no folder by its mode")
	}
	v := openVault(t)
	v.x.Set("AAAAAAAA", FieldStatus, Reading, nil)
	v.write("A.md", noteText("AAAAAAAA", "no read", "0", "0"))
	v.now = v.now.Add(time.Hour)
	os.Chmod(v.dir, 0o500)
	defer os.Chmod(v.dir, 0o700)
	v.x.pollFolders()
	v.x.carryMarks()
	if s := v.x.State(); !strings.Contains(s.Problem, "the note A.md could not be written, and stands as it was") {
		t.Fatalf("the state says %q", s.Problem)
	}
	_, err := v.x.Set("AAAAAAAA", FieldStatus, Finished, nil)
	refused(t, err, 503, "could not be written")
	if p := v.paper("AAAAAAAA"); p.Status != Reading {
		t.Fatalf("the mark is lost: %+v", p.Own)
	}
	os.Chmod(v.dir, 0o700)
	v.x.carryMarks()
	if s := v.problem(); s != "" || v.text("A.md") != noteText("AAAAAAAA", "reading", "0", "0") {
		t.Fatalf("after it could be written: %q", s)
	}
}

// With the folder there and shut, whether a paper has a note is not known: no press is taken.
func TestAShutVaultTakesNoPress(t *testing.T) {
	if os.Getuid() <= 0 {
		t.Skip("root reads everything, and Windows closes no folder by its mode")
	}
	v := openVault(t)
	v.write("A.md", noteText("AAAAAAAA", "reading", "0", "0"))
	os.Chmod(v.dir, 0)
	defer os.Chmod(v.dir, 0o700)
	_, err := v.x.Set("AAAAAAAA", FieldStatus, Finished, nil)
	refused(t, err, 503, "whether the paper has a note is not known")
}

func TestWhatAPressMaySet(t *testing.T) {
	v := openVault(t)
	for _, bad := range [][2]string{{FieldStatus, "read"}, {FieldStatus, "reading\n> rate:: 10"}, {FieldRate, "11"}, {FieldRate, "-1"}, {FieldInterest, "07"}, {"ai_score", "9"}, {"code_url", "x"}, {"project_url", "https://example.org/p"}} {
		if _, err := v.x.Set("AAAAAAAA", bad[0], bad[1], nil); err == nil {
			t.Fatalf("%q was taken", bad)
		} else {
			refused(t, err, 400, "")
		}
	}
	// a rate is read as the widget reads it
	for value, want := range map[string]int{"7": 7, "7.5": 7, "": 0, "None": 0, "99": 10} {
		if _, own, _, err := parseNote([]byte(noteText("AAAAAAAA", "", value, "0"))); err != nil || own.Rate != want || own.Status != NoRead {
			t.Fatalf("%q is read as %+v, %v", value, own, err)
		}
	}
}

// Every note at once: many presses, one after another in each note, lose none.
func TestPressesAtOnce(t *testing.T) {
	v := openVault(t)
	v.write("A.md", noteText("AAAAAAAA", "no read", "0", "0"))
	done := make(chan error, 20)
	for i := range 10 {
		go func() { _, err := v.x.Set("AAAAAAAA", FieldRate, fmt.Sprint(i+1), nil); done <- err }()
		go func() { _, err := v.x.Set("AAAAAAAA", FieldInterest, "5", nil); done <- err }()
	}
	for range 20 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	p := v.paper("AAAAAAAA")
	if p.Rate == 0 || p.Interest != 5 || v.text("A.md") != noteText("AAAAAAAA", "no read", fmt.Sprint(p.Rate), "5") {
		t.Fatalf("%+v\n%s", p.Own, v.text("A.md"))
	}
	v.alone("A.md")
}
