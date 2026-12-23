package core

// A comment on a passage of a paper's source. Master comments on the sources of a paper as on its
// PDF, at any time: a passage of a .tex or .bib file of the document's folder (and below) that is
// not in review is kept with the paper, on the document's PDF item, beside the PDF's comments. Its
// anchor names the file: {file, lines, quote, prefix?, suffix?, nth?}, the file a path from the
// worktree's top. Its source is that place, said by master ({file, lines, by: "master"}): nothing
// is looked for by SyncTeX or by words.
//
// Such a comment comes two ways. A round that names the source itself (an item that is not in
// review, with the source's hash) is taken to the PDF of the document it belongs to, found as a
// latex item's compiled PDF is: the hash checked is the source's, as for any passage. A round on
// the PDF may carry the anchor directly; its hash is then the PDF's, as for any of its comments.

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// commentEndings are the endings of a paper's sources a comment may name.
var commentEndings = []string{".tex", ".bib"}

// isSourceFile says whether a path ends as a source a comment may name: .tex or .bib.
func isSourceFile(rel string) bool {
	for _, end := range commentEndings {
		if strings.EqualFold(path.Ext(rel), end) {
			return true
		}
	}
	return false
}

// paperSourceWhy says why file (a path from the worktree's top) is no source of the document doc
// that a comment may name; "" when it is one: a .tex or .bib file of the document's folder or a
// folder below it, written plainly, reached through no link, there as a plain file.
func paperSourceWhy(root *place, doc, file string) string {
	folder := path.Dir(doc)
	if file == "" {
		return "names no file"
	}
	if strings.ContainsAny(file, "\\\x00\r\n") || strings.HasPrefix(file, "/") || filepath.IsAbs(file) {
		return "is no path from the worktree's top"
	}
	for _, part := range strings.Split(file, "/") {
		switch {
		case part == "" || part == "." || part == "..":
			return "is no plain path from the worktree's top (no empty, . or .. part)"
		case strings.HasPrefix(part, "."):
			return "is hidden by a dot: no source"
		}
	}
	if !strings.HasPrefix(file, folder+"/") {
		return fmt.Sprintf("lies outside %s/, the folder of %s: a paper's sources lie in its main file's folder", folder, doc)
	}
	if !isSourceFile(file) {
		there := func(tex string) bool {
			st, err := os.Lstat(filepath.Join(root.dir, filepath.FromSlash(tex)))
			return err == nil && st.Mode().IsRegular()
		}
		if tex := buildOf(file, there); tex != "" {
			return "is a build file of " + path.Base(tex) + ", not a source: a comment names a .tex or .bib file"
		}
		return "is no .tex or .bib file: a comment names a source of the paper"
	}
	at := root.dir
	parts := strings.Split(file, "/")
	for i, part := range parts {
		at = filepath.Join(at, part)
		st, err := os.Lstat(at)
		if err != nil {
			return "is not there"
		}
		if st.Mode()&os.ModeSymlink != 0 {
			return "is reached through a link: a source is a plain file of the paper's folder"
		}
		if i < len(parts)-1 && !st.IsDir() {
			return "is not there"
		}
		if i == len(parts)-1 && !st.Mode().IsRegular() {
			return "is no plain file"
		}
	}
	return ""
}

// sourcePassage is a comment's anchor read as a passage of a source: the file it names, its lines
// and its words. named is false for an anchor that names no file.
type sourcePassage struct {
	file  string
	lines [2]int
	named bool
}

// readSourcePassage reads an anchor (a JSON object, as given) as a passage of a source; an anchor
// with no file is none (named false). An anchor that names a file but is no passage is refused in
// words.
func readSourcePassage(anchor string) (sourcePassage, error) {
	var a map[string]json.RawMessage
	if anchor == "" || json.Unmarshal([]byte(anchor), &a) != nil {
		return sourcePassage{}, nil
	}
	raw, ok := a["file"]
	if !ok {
		return sourcePassage{}, nil
	}
	sp := sourcePassage{named: true}
	if json.Unmarshal(raw, &sp.file) != nil {
		return sp, invalid("anchor.file is the path of a source from the worktree's top, a string")
	}
	if _, region := a["page"]; region {
		return sp, invalid("an anchor names a page of the PDF or a file of its sources, not both")
	}
	if _, region := a["rect"]; region {
		return sp, invalid("an anchor that names a file is a passage of it: lines and words, no rect")
	}
	var lines []float64
	if json.Unmarshal(a["lines"], &lines) != nil || len(lines) != 2 {
		return sp, invalid("a passage of %s gives its lines: [first, last], counted from 1", sp.file)
	}
	for i, v := range lines {
		if v != float64(int(v)) || v < 1 {
			return sp, invalid("a passage of %s gives its lines as whole numbers from 1", sp.file)
		}
		sp.lines[i] = int(v)
	}
	if sp.lines[0] > sp.lines[1] {
		return sp, invalid("a passage of %s gives its first line before its last", sp.file)
	}
	for _, k := range []string{"quote", "prefix", "suffix"} {
		if v, ok := a[k]; ok {
			var s string
			if json.Unmarshal(v, &s) != nil {
				return sp, invalid("anchor.%s is the words of the passage, a string", k)
			}
		}
	}
	return sp, nil
}

// sourceCommentLocked checks a comment's anchor on the PDF of the document doc (a document of the
// worktree of root) that names a file of its sources, and answers its source, as master gave it.
// nil, nil for an anchor that names no file.
func sourceCommentLocked(root *place, doc, anchor string) (*Source, error) {
	sp, err := readSourcePassage(anchor)
	if err != nil || !sp.named {
		return nil, err
	}
	if why := paperSourceWhy(root, doc, sp.file); why != "" {
		return nil, invalid("anchor.file %s %s", sp.file, why)
	}
	content, _, err := root.at(sp.file).read()
	if err != nil {
		return nil, invalid("anchor.file %s cannot be read: %v", sp.file, err)
	}
	if binary(content) {
		return nil, invalid("anchor.file %s is no text", sp.file)
	}
	n := strings.Count(string(content), "\n")
	if len(content) > 0 && content[len(content)-1] != '\n' {
		n++
	}
	if sp.lines[1] > n {
		return nil, invalid("lines %d–%d are not in %s, which holds %d lines", sp.lines[0], sp.lines[1], sp.file, n)
	}
	return &Source{File: sp.file, Lines: []int{sp.lines[0], sp.lines[1]}, By: "master"}, nil
}

// withFile answers an anchor (a JSON object) with the file it is a passage of; an anchor that
// names a file already is refused when it names another.
func withFile(anchor, file string) (string, error) {
	var a map[string]json.RawMessage
	if json.Unmarshal([]byte(anchor), &a) != nil {
		return "", invalid("anchor is a JSON object")
	}
	if raw, ok := a["file"]; ok {
		var named string
		if json.Unmarshal(raw, &named) != nil || named != file {
			return "", invalid("anchor.file names another file than %s, which the round is on", file)
		}
		return anchor, nil
	}
	a["file"], _ = json.Marshal(file)
	out, err := json.Marshal(a)
	return string(out), err
}

// paperOfSourceLocked answers, for an item that is no row of review, the PDF item its comments go
// to when it is a source of a paper: a .tex or .bib file of a worktree, of the document whose PDF
// is found as a latex item's compiled PDF is (compiledPlace), that PDF being an item (standing, or
// put in review). It answers the PDF's row and place, the document and the source's place; nil
// when the item is no such source. A source the paper cannot take is refused in words.
func (e *Engine) paperOfSourceLocked(p *Project, item string) (*Item, *place, string, *place, error) {
	spl, err := e.placeLocked(p, item, false)
	if err != nil || spl.side != "docs" || !watchedPlace(spl) || !isSourceFile(spl.rel) {
		return nil, nil, "", nil, nil
	}
	cpl := compiledPlace(spl)
	doc := paperDocument(cpl)
	if doc == "" {
		return nil, nil, "", nil, nil
	}
	row, err := e.row(p.ID, cpl.item)
	if err != nil || row == nil || row.Kind != "pdf" {
		return nil, nil, "", nil, err
	}
	pl, err := e.resolveLocked(p, row.Item, row.Kind)
	if err != nil {
		return nil, nil, "", nil, err
	}
	if why := paperSourceWhy(spl, doc, spl.rel); why != "" {
		return nil, nil, "", nil, invalid("%s %s", spl.item, why)
	}
	return row, pl, doc, spl, nil
}

// sourceWhere says a comment's passage of a source in words, for an agent: "in
// openspec/paper/sections/02-method.tex, lines 14–16". "" for any other anchor.
func sourceWhere(anchor json.RawMessage) string {
	sp, err := readSourcePassage(string(anchor))
	if err != nil || !sp.named || sp.file == "" {
		return ""
	}
	if sp.lines[0] == sp.lines[1] {
		return fmt.Sprintf("in %s, line %d", sp.file, sp.lines[0])
	}
	return fmt.Sprintf("in %s, lines %d–%d", sp.file, sp.lines[0], sp.lines[1])
}
