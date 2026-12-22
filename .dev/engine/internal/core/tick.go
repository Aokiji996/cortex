package core

import (
	"bytes"
	"io"
	"path"
	"regexp"
	"sort"
	"strings"
)

// The hub's one write to the vault: the box of one task-list line of a markdown file, ticked or
// unticked on master's press, refused when the line is not the one master was shown. Only the
// box's character changes, written in place through one descriptor: the line endings, a
// byte-order mark, every other byte, the file's inode, mode and owner stay. It makes no commit, and
// nothing of the vault is an item: a tick touches no review.

// TickIn is master's press as the page sends it: the file, the line counted from 1, the line as
// the page showed it (without its line ending and without a leading byte-order mark), and whether
// the box is to be ticked.
type TickIn struct {
	Path    string  `json:"path"`
	Line    int     `json:"line"`
	Was     *string `json:"was"`
	Checked *bool   `json:"checked"`
}

// TickResult is the line as it is after the press.
type TickResult struct {
	Path string `json:"path"`
	Line int    `json:"line"`
	Text string `json:"text"`
}

// taskLine is a task-list item of markdown, its box's character as the first group.
var taskLine = regexp.MustCompile(`^\s*[-*+]\s+\[([ xX])\]`)

// tickBeforeWrite, when a test sets it, runs between the first read and the read just before the
// write: a test saves the file there.
var tickBeforeWrite func()

// tickMax is how much of a file a tick reads: a line past it is never ticked.
const tickMax = 1 << 20

// Tick ticks or unticks the box of one task-list line of a markdown file of the vault.
func (e *Engine) Tick(in TickIn) (*TickResult, error) {
	parts, err := vaultRoot(in.Path)
	if err != nil || len(parts) < 2 {
		return nil, notFound("no file %q in the vault", in.Path)
	}
	if ext := strings.ToLower(path.Ext(in.Path)); ext != ".md" && ext != ".markdown" {
		return nil, invalid("%s is no markdown file: only a task-list line of a .md file is ticked", in.Path)
	}
	if in.Line < 1 {
		return nil, invalid("line is counted from 1")
	}
	if in.Was == nil {
		return nil, invalid("was is required: the line as it was shown, without its line ending")
	}
	if in.Checked == nil {
		return nil, invalid("checked is required: true ticks the box, false unticks it")
	}
	if err := e.vaultThere(); err != nil {
		return nil, err
	}
	// One tick at a time, and never during a pass of the watch: one change is told once.
	e.vaultWalkMu.Lock()
	defer e.vaultWalkMu.Unlock()
	f, _, err := e.openVaultFile(parts, true)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	read := func() ([]byte, bool, error) {
		buf := make([]byte, tickMax+1)
		n, err := f.ReadAt(buf, 0)
		if err != nil && err != io.EOF {
			return nil, false, conflict("%s cannot be read: %v", in.Path, err)
		}
		data := buf[:n]
		if n > tickMax {
			return data[:bytes.LastIndexByte(data[:tickMax], '\n')+1], true, nil
		}
		return data, false, nil
	}
	data, large, err := read()
	if err != nil {
		return nil, err
	}
	raw, off, found := lineAt(data, in.Line)
	if !found && large {
		return nil, conflict("line %d of %s lies past the first 1 MiB: only a line there is ticked", in.Line, in.Path)
	}
	text, marked := lineText(raw, in.Line)
	if !found || text != *in.Was {
		return nil, e.staleTick(in, text, found)
	}
	m := taskLine.FindStringSubmatchIndex(text)
	if m == nil {
		return nil, invalid("line %d of %s is no task-list line", in.Line, in.Path)
	}
	at := off + marked + m[2]
	if (data[at] != ' ') == *in.Checked {
		return &TickResult{Path: in.Path, Line: in.Line, Text: text}, nil
	}
	box := byte(' ')
	if *in.Checked {
		box = 'x'
	}
	// The line is looked at again just before the write: a save meanwhile is never overwritten.
	if tickBeforeWrite != nil {
		tickBeforeWrite()
	}
	again, _, err := read()
	if err != nil {
		return nil, err
	}
	if raw2, off2, ok := lineAt(again, in.Line); !ok || off2 != off || raw2 != raw {
		t, _ := lineText(raw2, in.Line)
		return nil, e.staleTick(in, t, ok)
	}
	if _, err := f.WriteAt([]byte{box}, int64(at)); err != nil {
		return nil, conflict("%s cannot be written: %v", in.Path, err)
	}
	if err := f.Sync(); err != nil {
		return nil, conflict("%s cannot be written: %v", in.Path, err)
	}
	after, _, err := read()
	if err != nil {
		return nil, err
	}
	want := raw[:at-off] + string(box) + raw[at-off+1:]
	now, _, ok := lineAt(after, in.Line)
	e.vaultWrittenLocked(in.Path)
	if !ok || now != want {
		t, _ := lineText(now, in.Line)
		return nil, e.staleTick(in, t, ok)
	}
	t, _ := lineText(now, in.Line)
	return &TickResult{Path: in.Path, Line: in.Line, Text: t}, nil
}

// staleTick is the refusal of a line that is not the one master was shown, with the line as it
// is now (none when the file has no such line).
func (e *Engine) staleTick(in TickIn, now string, found bool) error {
	detail := map[string]any{"path": in.Path, "line": in.Line, "text": nil}
	if found {
		detail["text"] = now
	}
	return &Error{Status: 409, Code: "stale", Message: in.Path + " changed since it was shown: it is read again", Detail: detail}
}

// vaultWrittenLocked tells the stream that a file of the vault was written: vault.changed for its
// top folder and for every watched folder that holds it, whose listings are noted as they are now
// so that the watch does not tell the same change again. The caller holds vaultWalkMu.
func (e *Engine) vaultWrittenLocked(rel string) {
	roots := map[string]bool{strings.SplitN(rel, "/", 2)[0]: true}
	e.vaultMu.Lock()
	var watched []string
	for root := range e.vaultWatched {
		if root == "" || strings.HasPrefix(rel, root+"/") {
			watched = append(watched, root)
			roots[root] = true
		}
	}
	e.vaultMu.Unlock()
	for _, root := range watched {
		parts, _ := vaultRoot(root)
		if t, err := e.walkVault(root, parts); err == nil {
			e.vaultMu.Lock()
			if w, ok := e.vaultWatched[root]; ok {
				w.sig = t.sig()
			}
			e.vaultMu.Unlock()
		}
	}
	list := make([]string, 0, len(roots))
	for root := range roots {
		list = append(list, root)
	}
	sort.Strings(list)
	e.mu.Lock()
	for _, root := range list {
		e.emit("vault.changed", map[string]any{"root": root})
	}
	e.mu.Unlock()
}

// lineAt answers line n (from 1) of content without its \n, and where it starts; false when the
// content has no such line.
func lineAt(content []byte, n int) (string, int, bool) {
	off := 0
	for i := 1; i < n; i++ {
		end := bytes.IndexByte(content[off:], '\n')
		if end < 0 {
			return "", 0, false
		}
		off += end + 1
	}
	if off == len(content) {
		return "", 0, false
	}
	text, _, _ := bytes.Cut(content[off:], []byte{'\n'})
	return string(text), off, true
}

// bom is the byte-order mark of UTF-8.
const bom = "\xef\xbb\xbf"

// lineText answers a line as the page shows it, without a final \r and, on the first line,
// without a byte-order mark, and how many bytes of the mark it left out.
func lineText(raw string, n int) (string, int) {
	line := strings.TrimSuffix(raw, "\r")
	if n == 1 && strings.HasPrefix(line, bom) {
		return line[len(bom):], len(bom)
	}
	return line, 0
}
