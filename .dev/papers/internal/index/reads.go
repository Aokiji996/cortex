package index

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"math/big"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// PaperRead is what the index reads of a paper's read, the file <citekey>.md of the reads folder
// (the library project's openspec/papers, as its main checkout has it: what master approved).
// Path is the file's name in that folder; Citekey the frontmatter's citekey.
type PaperRead struct {
	Path           string `json:"path"`
	Citekey        string `json:"citekey"`
	CoreComponents string `json:"core_components"`
	AIScore        int    `json:"ai_score"`
	CodeURL        string `json:"code_url"`
	ProjectURL     string `json:"project_url"`
	Contents       string `json:"contents"`
}

// PaperWatch is a paper's row of the venue watch record.
type PaperWatch struct {
	State   string          `json:"state"`
	Venue   string          `json:"venue"`
	Year    json.RawMessage `json:"year"`
	Source  string          `json:"source"`
	FoundAt string          `json:"found_at"`
	Gone    bool            `json:"gone"`
}

// LibraryPaper is a paper as the routes answer it: Zotero's fields, its read (the first by name
// when several name it), how many reads name it, its venue watch row, its note in the vault (null
// when it has none), and what master said of it, in that note or kept until there is one.
type LibraryPaper struct {
	Paper
	Read  *PaperRead  `json:"read"`
	Reads int         `json:"reads"`
	Watch *PaperWatch `json:"watch"`
	Note  *PaperNote  `json:"vault_note"`
	Own
}

// maxDoc is the largest read, anchor or watch record the index reads.
const maxDoc = 2 << 20

// watchFile is the venue watch record, in the upkeep folder.
const watchFile = "library/venue-watch.json"

// anchorFolder holds the anchors, in the upkeep folder.
const anchorFolder = "anchors"

type docFile struct {
	Path     string // in its folder, forward slashes
	Size     int64
	Modified string
}

type cachedRead struct {
	file docFile
	key  string
	read PaperRead // empty path when unreadable
}

type watchStamp struct {
	modified time.Time
	size     int64
}

type watchRecord struct {
	stamp   watchStamp
	rows    map[string]*PaperWatch
	problem string
}

// folderIndex is one look at the reads folder and the upkeep folder. Once published it is never
// changed.
type folderIndex struct {
	problem          string // the reads folder itself cannot be read
	upkeepProblem    string // the upkeep folder itself cannot be read
	files            map[string]cachedRead
	byKey            map[string][]PaperRead
	unkeyed          []string
	unreadablePaths  []string
	read, unreadable int
	watch            watchRecord
	anchors          []Anchor
	anchorProblems   []string
	notes            map[string]cachedNote // the upkeep folder's top-level .md files, by name
	noteOf           map[string][]string   // the names of the notes that name a paper, by its key
	upkeepShut       bool                  // the upkeep folder is there and cannot be read
}

// Only the leading frontmatter block names a read's paper: `item_key`, the paper's key in
// Zotero, and `citekey`, each a top-level, single-line scalar (rule paper-note). A note of the
// vault names its paper with `zotero_item_key`, which is no read's.
var (
	readKeyLine     = regexp.MustCompile(`(?m)^item_key:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#"'\[\]{}]+))[ \t]*(?:#[^\n]*)?$`)
	readCitekeyLine = regexp.MustCompile(`(?m)^citekey:[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#"'\[\]{}]+))[ \t]*(?:#[^\n]*)?$`)
)

func scalar(header string, line *regexp.Regexp) string {
	if m := line.FindStringSubmatch(header); m != nil && m[3] != "~" && !strings.EqualFold(m[3], "null") {
		return strings.Clone(m[1] + m[2] + m[3])
	}
	return ""
}

func splitRead(text string) (key, citekey, body string) {
	header, body, ok := frontmatter(text)
	if ok {
		key, citekey = scalar(header, readKeyLine), scalar(header, readCitekeyLine)
	}
	return key, citekey, body
}

func frontmatter(text string) (header, body string, ok bool) {
	text = strings.TrimPrefix(strings.ReplaceAll(text, "\r\n", "\n"), "\uFEFF")
	first, rest, ok := strings.Cut(text, "\n")
	if !ok || strings.TrimRight(first, " \t") != "---" {
		return "", text, false
	}
	for offset := 0; offset < len(rest); {
		line, _, _ := strings.Cut(rest[offset:], "\n")
		if end := strings.TrimRight(line, " \t"); end == "---" || end == "..." {
			return rest[:offset], rest[min(len(rest), offset+len(line)+1):], true
		}
		offset += len(line) + 1
	}
	return "", text, false
}

// readSections are the sections every read holds, in this order (rule paper-note).
var readSections = [...]string{"Core components", "Contents", "Paper state"}

var fence = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})")

// sections cuts a read's body at its `## ` headings outside fenced code: each heading's words
// with the text under it, in the file's order.
func sections(body string) (names, texts []string) {
	open, at := "", -1
	var b strings.Builder
	flush := func() {
		if at >= 0 {
			texts[at] = strings.TrimSpace(b.String())
		}
		b.Reset()
	}
	for line := range strings.SplitAfterSeq(body, "\n") {
		plain := strings.TrimRight(line, "\r\n")
		if m := fence.FindStringSubmatch(plain); m != nil {
			if open == "" {
				open = m[1]
			} else if strings.HasPrefix(m[1], open) && strings.TrimSpace(plain[len(m[0]):]) == "" {
				open = ""
			}
		} else if open == "" && strings.HasPrefix(plain, "## ") {
			flush()
			names, texts = append(names, strings.TrimSpace(plain[3:])), append(texts, "")
			at = len(names) - 1
			continue
		}
		b.WriteString(line)
	}
	flush()
	return names, texts
}

// parseRead reads a read's file: the paper it names, its core components, whether its Contents
// hold anything (filled or empty; bad when the three sections every read holds are not there
// once each and in their order), and the read's fields of its Paper state: ai_score, code_url and
// project_url, each link empty for None.
func parseRead(name, text string) (string, PaperRead) {
	key, citekey, body := splitRead(text)
	read := PaperRead{Path: name, Citekey: citekey, Contents: "bad"}
	names, texts := sections(strings.ReplaceAll(body, "\r\n", "\n"))
	section := func(want string) (string, bool) {
		found, text := 0, ""
		for i, n := range names {
			if n == want {
				found++
				text = texts[i]
			}
		}
		return text, found == 1
	}
	if components, ok := section(readSections[0]); ok {
		read.CoreComponents = strings.Clone(components)
	}
	next, ordered := 0, true
	for _, n := range names {
		if i := slices.Index(readSections[:], n); i >= 0 {
			ordered = ordered && i == next
			next++
		}
	}
	if contents, ok := section(readSections[1]); ok && ordered && next == len(readSections) {
		read.Contents = "empty"
		if contents != "" {
			read.Contents = "filled"
		}
	}
	// The Paper state is the vault template's block, `> ai_score:: 7` between two `%%` lines; a
	// read approved before it holds the two lines `- ai_score: 7`. Both are read. A block without
	// the line project_url has no project page.
	state, _ := section(readSections[2])
	for line := range strings.SplitSeq(state, "\n") {
		line = strings.TrimSpace(line)
		sep := "::"
		item, ok := strings.CutPrefix(line, "> ")
		if !ok {
			sep = ":"
			if item, ok = strings.CutPrefix(line, "- "); !ok {
				continue
			}
		}
		field, value, ok := strings.Cut(item, sep)
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		switch strings.TrimSpace(field) {
		case "ai_score":
			read.AIScore = readInteger(value)
		case "code_url":
			read.CodeURL = link(value)
		case "project_url":
			read.ProjectURL = link(value)
		}
	}
	return key, read
}

// link is a link field's value, empty for None.
func link(value string) string {
	if value == "None" {
		return ""
	}
	return strings.Clone(value)
}

func readInteger(s string) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		return 0
	}
	return n
}

func loadRead(root *os.Root, file docFile) cachedRead {
	result := cachedRead{file: file}
	if file.Size > maxDoc || root == nil {
		return result
	}
	f, err := openFile(root, file.Path)
	if err != nil {
		return result
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxDoc+1))
	if err == nil && len(b) <= maxDoc {
		result.key, result.read = parseRead(file.Path, string(b))
	}
	return result
}

// openFile opens a plain file of the folder for reading: never through a link at its last
// part, never one that would keep the read waiting (a pipe), and never one that is not plain.
func openFile(root *os.Root, rel string) (*os.File, error) {
	f, err := root.OpenFile(filepath.FromSlash(rel), os.O_RDONLY|openFlags, 0)
	if err != nil {
		return nil, err
	}
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		f.Close()
		return nil, fs.ErrInvalid
	}
	return f, nil
}

// openFolder pins a folder, including its identity, before any path beneath it is
// resolved: a link put in its place never widens what is read.
func openFolder(dir string) (*os.Root, error) {
	top, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return nil, err
	}
	defer top.Close()
	return pinSubdir(top, filepath.Base(dir))
}

func pinSubdir(top *os.Root, name string) (*os.Root, error) {
	expected, err := top.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !expected.IsDir() {
		return nil, fs.ErrInvalid
	}
	root, err := top.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	actual, err := root.Stat(".")
	if err != nil || !os.SameFile(expected, actual) {
		root.Close()
		return nil, fs.ErrInvalid
	}
	return root, nil
}

// listFiles lists the plain files of one folder of the root, by name: no hidden name, no link,
// no folder.
func listFiles(root *os.Root, dir string) []docFile {
	if root == nil {
		return nil
	}
	entries, err := fs.ReadDir(root.FS(), dir)
	if err != nil {
		return nil
	}
	var files []docFile
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".") || !e.Type().IsRegular() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		rel := e.Name()
		if dir != "." {
			rel = dir + "/" + rel
		}
		files = append(files, docFile{rel, info.Size(), info.ModTime().UTC().Format(time.RFC3339Nano)})
	}
	return files
}

func readWatch(root *os.Root, rootErr error, old watchRecord) watchRecord {
	return readWatchUsing(root, rootErr, old, func(root *os.Root) (io.ReadCloser, error) {
		return openFile(root, watchFile)
	})
}

// The size can change between Lstat and Open. Bound the read independently.
func readWatchUsing(root *os.Root, rootErr error, old watchRecord, open func(*os.Root) (io.ReadCloser, error)) watchRecord {
	var info fs.FileInfo
	err := rootErr
	if err == nil && root == nil {
		err = fs.ErrNotExist
	}
	if err == nil {
		info, err = root.Lstat(watchFile)
	}
	if errors.Is(err, fs.ErrNotExist) {
		return watchRecord{}
	}
	failed := func(stamp watchStamp, reason string) watchRecord {
		old.stamp = stamp
		old.problem = "the venue watch record cannot be read" + reason
		if old.rows != nil {
			old.problem += ", showing its last good read"
		}
		return old
	}
	if err != nil || !info.Mode().IsRegular() {
		return failed(watchStamp{}, "")
	}
	stamp := watchStamp{info.ModTime(), info.Size()}
	if stamp == old.stamp {
		return old
	}
	const overLimit = ": exceeds the 2 MiB limit"
	if info.Size() > maxDoc {
		return failed(stamp, overLimit)
	}
	f, err := open(root)
	if err != nil {
		return failed(watchStamp{}, "")
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxDoc+1))
	if err != nil {
		return failed(watchStamp{}, "")
	}
	if len(data) > maxDoc {
		return failed(stamp, overLimit)
	}
	var raw map[string]json.RawMessage
	if json.Unmarshal(data, &raw) != nil || raw == nil {
		return failed(stamp, "")
	}
	record := watchRecord{stamp: stamp, rows: make(map[string]*PaperWatch, len(raw))}
	var skipped []string
	for key, data := range raw {
		var row *PaperWatch
		if json.Unmarshal(data, &row) != nil || row == nil || !validWatchYear(row.Year) {
			skipped = append(skipped, key)
			continue
		}
		record.rows[key] = row
	}
	if len(skipped) > 0 {
		slices.Sort(skipped)
		noun := "rows"
		if len(skipped) == 1 {
			noun = "row"
		}
		record.problem = fmt.Sprintf("the venue watch record has %d %s the service could not read: %s", len(skipped), noun, strings.Join(skipped[:min(5, len(skipped))], ", "))
	}
	return record
}

// The script may leave the year unset or supply it as a number or text.
func validWatchYear(year json.RawMessage) bool {
	if len(year) == 0 || string(year) == "null" || year[0] == '"' {
		return true
	}
	n, ok := new(big.Rat).SetString(string(year))
	return ok && n.IsInt() && n.Num().IsInt64()
}

// scanFolders reads the reads folder (its top-level .md files) and the upkeep folder (the papers'
// notes, the venue watch record and the anchors). A read or a note whose name, size and time did
// not change is not read again. upkeep "" reads no notes, no watch record and no anchors.
func scanFolders(folder, upkeep string, old folderIndex) folderIndex {
	next := folderIndex{files: make(map[string]cachedRead), byKey: make(map[string][]PaperRead),
		notes: make(map[string]cachedNote), noteOf: make(map[string][]string)}
	if folder != "" {
		if root, err := openFolder(folder); err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				next.problem = "the reads folder " + folder + " is not there"
			} else {
				next.problem = "the reads folder " + folder + " cannot be read"
			}
		} else {
			next.indexReads(root, listFiles(root, "."), old.files)
			root.Close()
		}
	}
	if upkeep == "" {
		return next
	}
	root, err := openFolder(upkeep)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			next.upkeepProblem = "the upkeep folder " + upkeep + " is not there"
		} else {
			next.upkeepProblem = "the upkeep folder " + upkeep + " cannot be read"
			next.upkeepShut = true
		}
		next.watch = readWatch(nil, err, old.watch)
		return next
	}
	defer root.Close()
	next.indexNotes(root, listFiles(root, "."), old.notes)
	next.watch = readWatch(root, nil, old.watch)
	if st, err := root.Lstat(anchorFolder); err == nil && st.IsDir() {
		next.indexAnchors(root, listFiles(root, anchorFolder))
	}
	return next
}

func (next *folderIndex) indexReads(root *os.Root, files []docFile, previous map[string]cachedRead) {
	for _, file := range files {
		if path.Dir(file.Path) != "." || path.Ext(file.Path) != ".md" {
			continue
		}
		row := previous[file.Path]
		if row.file != file || row.read.Path == "" {
			row = loadRead(root, file)
		}
		next.files[file.Path] = row
		if row.read.Path == "" {
			next.unreadable++
			if len(next.unreadablePaths) < 20 {
				next.unreadablePaths = append(next.unreadablePaths, file.Path)
			}
			continue
		}
		next.read++
		if row.key != "" {
			next.byKey[row.key] = append(next.byKey[row.key], row.read)
		} else if len(next.unkeyed) < 50 {
			next.unkeyed = append(next.unkeyed, file.Path)
		}
	}
}

// pollFolders reads the two folders and publishes what they hold; papers.changed when a read, a
// note, the watch record or the anchors changed (not on the first look, before anyone listens). written
// names the notes the service itself wrote just now: they are read again whatever their size and
// time say, for two of the status words are as long as each other.
func (x *Index) pollFolders(written ...string) {
	x.pollMu.Lock()
	defer x.pollMu.Unlock()
	if (x.cfg.Folder == "" && x.cfg.Upkeep == "") || x.ctx.Err() != nil {
		return
	}
	x.mu.Lock()
	old := x.docs
	x.mu.Unlock()
	known := old
	if len(written) > 0 {
		known.notes = maps.Clone(old.notes)
		for _, name := range written {
			delete(known.notes, name)
		}
	}
	next := scanFolders(x.cfg.Folder, x.cfg.Upkeep, known)

	x.mu.Lock()
	defer x.mu.Unlock()
	if x.ctx.Err() != nil {
		return
	}
	x.docs = next
	if !x.polled {
		x.polled = true
		return
	}
	if !maps.Equal(next.files, old.files) || !maps.Equal(next.notes, old.notes) || next.watch.stamp != old.watch.stamp || next.watch.problem != old.watch.problem ||
		!slices.Equal(next.anchors, old.anchors) || !slices.Equal(next.anchorProblems, old.anchorProblems) ||
		next.problem != old.problem || next.upkeepProblem != old.upkeepProblem {
		x.emit("papers.changed", x.stateLocked())
	}
}

func (v folderIndex) state(s State) State {
	s.Unkeyed = append([]string{}, v.unkeyed...)
	s.Reads = v.read
	problems := []string{}
	if s.Problem != "" {
		problems = append(problems, s.Problem)
	}
	for _, p := range []string{v.problem, v.upkeepProblem} {
		if p != "" {
			problems = append(problems, p)
		}
	}
	if v.unreadable != 0 {
		names := strings.Join(v.unreadablePaths, ", ")
		if more := v.unreadable - len(v.unreadablePaths); more > 0 {
			names += fmt.Sprintf(", and %d more", more)
		}
		problems = append(problems, fmt.Sprintf("reads the service could not read: %d (%s)", v.unreadable, names))
	}
	if v.watch.problem != "" {
		problems = append(problems, v.watch.problem)
	}
	if words := v.noteProblems(); words != "" {
		problems = append(problems, words)
	}
	if len(v.anchorProblems) != 0 {
		names := strings.Join(v.anchorProblems[:min(20, len(v.anchorProblems))], ", ")
		if more := len(v.anchorProblems) - 20; more > 0 {
			names += fmt.Sprintf(", and %d more", more)
		}
		problems = append(problems, "paper anchors without a readable, distinct name: "+names)
	}
	s.Problem = strings.Join(problems, "; ")
	return s
}

func (v folderIndex) paper(p Paper, marks map[string]Mark) LibraryPaper {
	reads := v.byKey[p.Key]
	note, said := v.note(p.Key)
	row := LibraryPaper{Paper: p.clone(), Reads: len(reads), Note: note, Own: unsaid}
	if note != nil {
		row.Own = said.own
	}
	// a mark stands where the note says nothing yet: until carryMarks wrote it there
	if m, ok := marks[p.Key]; ok {
		for _, field := range Fields {
			if row.Own.get(field) == unsaid.get(field) {
				row.Own = row.Own.with(field, m.own().get(field))
			}
		}
	}
	if len(reads) > 0 {
		r := reads[0]
		row.Read = &r
	}
	if watch := v.watch.rows[p.Key]; watch != nil {
		w := *watch
		w.Year = slices.Clone(w.Year)
		row.Watch = &w
	}
	return row
}
