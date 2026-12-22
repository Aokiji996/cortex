package core

// A paper's PDF is open for master's comments at any time. In every worktree, the PDF of each
// LaTeX document under openspec/ (as Builds defines a document) is a standing item: a row in state
// standing, which master opens and comments on whether or not it changed and whether or not any of
// its sources is in review. It waits for no one: it is not counted among what waits, is not in the
// inbox, is not told by Notify and does not hold back settled, and it takes no decision until an
// agent puts it in review as an item of its own. Master's comments on it are sent, read and woken
// like any; each comment on a region of a document's PDF is found in the document's sources at the
// Send, by SyncTeX where the hub has its data, else by the words under it.

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// paperDocument answers the LaTeX document a PDF of a worktree is the PDF of: the .tex of its stem
// beside it, when that holds \documentclass outside a comment in its first 1 MB; "" for none, and
// for any file of the main checkout.
func paperDocument(pl *place) string {
	if pl.side != "docs" || pl.wt == "" || !watchedPlace(pl) || path.Ext(pl.rel) != ".pdf" {
		return ""
	}
	tex := strings.TrimSuffix(pl.rel, ".pdf") + ".tex"
	content, _, err := pl.at(tex).read()
	if err != nil {
		return ""
	}
	if len(content) > maxDocumentRead {
		content = content[:maxDocumentRead]
	}
	if _, isDoc := uncommented(content); !isDoc {
		return ""
	}
	return tex
}

// ---- what a PDF says of itself ----

// pdfFact is what the hub reads of a PDF: how many pages it holds and the size of its first page
// in big points (72 to the inch); zero where it cannot be read.
type pdfFact struct {
	pages int
	w, h  float64
}

var (
	pdfFactsMu sync.Mutex
	pdfFacts   = map[string]pdfFact{} // the hash of a PDF -> what it says
)

var (
	pageRule     = regexp.MustCompile(`/Type\s*/Page\b`)
	mediaBoxRule = regexp.MustCompile(`/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]`)
	streamRule   = regexp.MustCompile(`>>\s*stream\r?\n`)
)

// pdfFactsOf reads how many pages a PDF holds and the size of its first page: from its objects as
// they stand, and from those packed in its object streams (pdfTeX packs its pages so). It is kept
// by the PDF's hash.
func pdfFactsOf(hash string, content []byte) pdfFact {
	pdfFactsMu.Lock()
	f, ok := pdfFacts[hash]
	pdfFactsMu.Unlock()
	if ok {
		return f
	}
	parts := [][]byte{content}
	inflated := 0
	for _, at := range streamRule.FindAllIndex(content, -1) {
		head := content[:at[0]]
		obj := bytes.LastIndex(head, []byte(" obj"))
		if obj < 0 {
			continue
		}
		dict := head[obj:]
		if !bytes.Contains(dict, []byte("/ObjStm")) || !bytes.Contains(dict, []byte("/FlateDecode")) {
			continue
		}
		r, err := zlib.NewReader(bytes.NewReader(content[at[1]:]))
		if err != nil {
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(r, 8<<20))
		r.Close()
		if inflated += len(body); inflated > 64<<20 {
			break
		}
		parts = append(parts, body)
	}
	for _, part := range parts {
		f.pages += len(pageRule.FindAllIndex(part, -1))
		if f.w == 0 {
			if m := mediaBoxRule.FindSubmatch(part); m != nil {
				var n [4]float64
				for i := range n {
					n[i], _ = strconv.ParseFloat(string(m[i+1]), 64)
				}
				if w, h := n[2]-n[0], n[3]-n[1]; w > 0 && h > 0 {
					f.w, f.h = w, h
				}
			}
		}
	}
	pdfFactsMu.Lock()
	if len(pdfFacts) > 256 {
		pdfFacts = map[string]pdfFact{}
	}
	pdfFacts[hash] = f
	pdfFactsMu.Unlock()
	return f
}

// paperOf answers what an item whose file is the PDF of a document says of it: the document, the
// PDF's pages and when it was written; nil for any other file.
func paperOf(pl *place, hash string, content []byte) *Paper {
	doc := paperDocument(pl)
	if doc == "" || content == nil {
		return nil
	}
	pp := &Paper{Document: doc, Pages: pdfFactsOf(hash, content).pages}
	if st, err := os.Stat(pl.abs()); err == nil {
		pp.Modified = st.ModTime().UTC().Format(storeTime)
	}
	return pp
}

// ---- the standing rows ----

// standingLocked keeps a standing row for the PDF of each document of a worktree that git lists
// (papers, as one look found them): one is made where the PDF has no row, and one whose PDF is no
// longer a document's, or gone, goes after the grace, with its comments. A row in any other state
// is the watch's: an agent put the PDF in review.
func (e *Engine) standingLocked(p *Project, wp *wplace, rows map[string]*Item, w *watchPass) {
	want := map[string]bool{}
	for _, rel := range wp.papers {
		want[rel] = true
		item := wp.wt + ":" + rel
		key := itemKey(p.ID, item)
		delete(e.missing, key)
		if n, err := e.rowCountLocked(p.ID, item); err != nil || n > 0 {
			continue
		}
		if _, err := e.db.Exec(`INSERT INTO reviews (project, item, worktree, kind, state, "by", at) VALUES (?, ?, ?, 'pdf', 'standing', '', ?)`, p.ID, item, wp.wt, now()); err != nil {
			e.cfg.Log("watch %s of %s: %v", item, p.ID, err)
			continue
		}
		w.told = append(w.told, item)
	}
	for item, row := range rows {
		if row.Worktree != wp.wt || row.State != "standing" || want[strings.TrimPrefix(item, wp.wt+":")] {
			continue
		}
		if e.graceLocked(itemKey(p.ID, item)) {
			delete(e.missing, itemKey(p.ID, item))
			e.removeRowLocked(p, row)
		}
	}
}

// standingRefusal is the words for a decision on a standing item.
func standingRefusal(item string) error {
	return invalid("%s is open for master's comments and waits for no decision: its holder puts it in review (review need: true) when master is to approve it", item)
}

// ---- where a comment on a PDF lies in its sources ----

// regionOf reads a comment's anchor as a region of a PDF: its page, its rectangle as fractions of
// the page from its upper left, and the words under it. ok is false for any other anchor.
func regionOf(anchor string) (page int, rect [4]float64, quote string, ok bool) {
	var a struct {
		Page  int       `json:"page"`
		Rect  []float64 `json:"rect"`
		Quote string    `json:"quote"`
	}
	if anchor == "" || json.Unmarshal([]byte(anchor), &a) != nil || a.Page < 1 || len(a.Rect) != 4 {
		return 0, rect, "", false
	}
	for i, v := range a.Rect {
		if v < 0 || v > 1 || v != v {
			return 0, rect, "", false
		}
		rect[i] = v
	}
	return a.Page, rect, a.Quote, true
}

// commentPaperLocked answers, for an item master comments on in a PDF, the document whose PDF it
// is and the hash of that PDF as it is now: a standing or reviewed PDF of a document, or a latex
// item, whose PDF is that of the document it belongs to. doc is "" for any other item.
func (e *Engine) commentPaperLocked(p *Project, it *Item, pl *place) (doc, pdf string) {
	switch it.Kind {
	case "pdf":
		if doc = paperDocument(pl); doc != "" {
			_, pdf, _ = pl.read()
		}
	case "latex":
		cpl := compiledPlace(pl)
		if d := paperDocument(cpl); d != "" {
			doc = d
			_, pdf, _ = cpl.read()
		}
	}
	return doc, pdf
}

// sourceLocked answers where a comment's region on the PDF (of hash pdf) of the document doc of a
// worktree lies in the document's sources: by SyncTeX, where the hub holds its data for that very
// PDF, else by the words under the region. root is any place of the worktree. nil for an anchor
// that is no region of a page.
func (e *Engine) sourceLocked(p *Project, root *place, doc, anchor, pdf string) *Source {
	page, rect, quote, ok := regionOf(anchor)
	if !ok {
		return nil
	}
	why := "SyncTeX is off on this hub"
	if b := e.builder; b != nil && b.synctex != "" {
		key := buildKey{p.ID, root.wt, doc}
		out, mapped, making := e.mappedLocked(key, pdf)
		switch {
		case pdf != "" && mapped == pdf:
			file, lines, w := synctexPlace(b.synctex, out, doc, root, page, rect)
			if file != "" {
				// The words under the region narrow the lines SyncTeX gave, where they stand near.
				if a, z, found := findQuoteIn(root.at(file), quote, lines); found {
					lines = []int{a, z}
				}
				return &Source{File: file, Lines: lines, By: "synctex"}
			}
			why = w
		case making:
			return &Source{Unresolved: "its place in the sources is being found: the SyncTeX data of this PDF is being made", PDF: pdf}
		default:
			why = "the PDF you commented on is not the build of its sources as they are"
		}
	}
	if quote != "" {
		if file, lines := findQuoteInDocument(root, doc, quote); file != "" {
			return &Source{File: file, Lines: lines, By: "words"}
		}
		return &Source{Unresolved: why + ", and the words under the region were not found in the sources"}
	}
	return &Source{Unresolved: why + ", and no words lie under the region"}
}

// synctexPlace asks SyncTeX where points of a region of a page were typeset from: the file (from
// the worktree's top) and the lines; or, where it finds none, why.
func synctexPlace(program, out, doc string, root *place, page int, rect [4]float64) (string, []int, string) {
	stem := strings.TrimSuffix(path.Base(doc), path.Ext(doc))
	built := filepath.Join(out, stem+".pdf")
	content, err := readHead(built, MaxFile)
	if err != nil {
		return "", nil, "the hub's build of this PDF is not at hand"
	}
	f := pdfFactsOf("build:"+built+":"+strconv.Itoa(len(content))+":"+modOf(built), content)
	if f.w == 0 {
		return "", nil, "the size of the PDF's pages could not be read"
	}
	x, y, w, h := rect[0]*f.w, rect[1]*f.h, rect[2]*f.w, rect[3]*f.h
	points := [][2]float64{{x + w/2, y + h/2}}
	if h > 0 {
		in := h / 2
		if in > 3 {
			in = 3
		}
		points = append(points, [2]float64{x + w/2, y + in}, [2]float64{x + w/2, y + h - in}, [2]float64{x + 1, y + in}, [2]float64{x + w - 1, y + h - in})
	}
	top, err := filepath.EvalSymlinks(root.dir)
	if err != nil {
		top = root.dir
	}
	byFile := map[string][]int{}
	first := ""
	sources := map[string][]string{}
	for _, pt := range points {
		for _, hit := range synctexEdit(program, out, built, page, pt[0], pt[1]) {
			rel := hitRel(hit.input, top, root.dir)
			if rel == "" || hit.line < 1 || frameLine(root, rel, hit.line, sources) {
				continue
			}
			if first == "" {
				first = rel
			}
			byFile[rel] = append(byFile[rel], hit.line)
		}
	}
	if first == "" {
		return "", nil, "no line of the sources is typeset at that place (a figure, a float or a margin)"
	}
	lines := byFile[first]
	sort.Ints(lines)
	return first, []int{lines[0], lines[len(lines)-1]}, ""
}

// frameLine says a line of a source typesets nothing of its own: blank, a comment, or the
// \begin{document} or \end{document} SyncTeX names for a place where no line is typeset (the
// margin under the last line of the last page). sources holds the files read, by path.
func frameLine(root *place, rel string, line int, sources map[string][]string) bool {
	lines, ok := sources[rel]
	if !ok {
		if b, err := readHead(filepath.Join(root.dir, filepath.FromSlash(rel)), MaxFile); err == nil {
			text, _ := uncommented(b)
			lines = strings.Split(text, "\n")
		}
		sources[rel] = lines
	}
	if line > len(lines) {
		return false
	}
	t := strings.Join(strings.Fields(lines[line-1]), "")
	return t == "" || t == `\begin{document}` || t == `\end{document}`
}

// modOf answers when a file was last written, as a word.
func modOf(abs string) string {
	if st, err := os.Stat(abs); err == nil {
		return strconv.FormatInt(st.ModTime().UnixNano(), 10)
	}
	return ""
}

// synctexHit is one answer of synctex edit: the input file and its line.
type synctexHit struct {
	input string
	line  int
}

// synctexEdit runs synctex edit for one point of a page, given in big points from the page's upper
// left, and answers what it found.
func synctexEdit(program, out, pdf string, page int, x, y float64) []synctexHit {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	at := strconv.Itoa(page) + ":" + strconv.FormatFloat(x, 'f', 2, 64) + ":" + strconv.FormatFloat(y, 'f', 2, 64) + ":" + pdf
	raw, err := exec.CommandContext(ctx, program, "edit", "-o", at, "-d", out).Output()
	if err != nil {
		return nil
	}
	var hits []synctexHit
	var cur synctexHit
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimRight(line, "\r")
		switch {
		case strings.HasPrefix(line, "Input:"):
			cur = synctexHit{input: strings.TrimPrefix(line, "Input:")}
		case strings.HasPrefix(line, "Line:") && cur.input != "":
			cur.line, _ = strconv.Atoi(strings.TrimPrefix(line, "Line:"))
			hits = append(hits, cur)
			cur = synctexHit{}
		}
	}
	return hits
}

// hitRel answers the path from the worktree's top of a file SyncTeX names; "" for one outside the
// worktree, or hidden by a dot.
func hitRel(input, top, dir string) string {
	input = filepath.Clean(input)
	for _, d := range []string{top, dir} {
		if within(input, d) {
			rel, _ := filepath.Rel(d, input)
			rel = filepath.ToSlash(rel)
			if hiddenPath(rel) {
				return ""
			}
			return rel
		}
	}
	return ""
}

// ---- the words under a region, looked for in the sources ----

var (
	wordRule    = regexp.MustCompile(`[\p{L}\p{N}]+`)
	hyphenRule  = regexp.MustCompile(`(\p{L})-\s+(\p{L})`)
	commandRule = regexp.MustCompile(`\\[A-Za-z@]+\*?`)
	ligatures   = strings.NewReplacer("ﬁ", "fi", "ﬂ", "fl", "ﬀ", "ff", "ﬃ", "ffi", "ﬄ", "ffl", "ﬅ", "st", "ﬆ", "st")
)

// quoteWords answers the words of a quote from a PDF, a word broken at a line's end joined again.
func quoteWords(quote string) []string {
	quote = hyphenRule.ReplaceAllString(ligatures.Replace(quote), "$1$2")
	return wordRule.FindAllString(strings.ToLower(quote), -1)
}

// sourceWord is a word of a source and the line it stands on.
type sourceWord struct {
	word string
	line int
}

// sourceWords answers the words of a LaTeX source with their lines: its comments and the names of
// its commands left out.
func sourceWords(content []byte) []sourceWord {
	var out []sourceWord
	for i, line := range strings.Split(string(content), "\n") {
		for j := 0; j < len(line); j++ {
			if line[j] == '%' && (j == 0 || line[j-1] != '\\') {
				line = line[:j]
				break
			}
		}
		line = commandRule.ReplaceAllString(line, " ")
		for _, w := range wordRule.FindAllString(strings.ToLower(line), -1) {
			out = append(out, sourceWord{w, i + 1})
		}
	}
	return out
}

// findQuote finds a quote's words in a source's words: where a run of three of them (all of them,
// for a quote of fewer) first stands, and where the last such run ends after it, as lines. Of
// several places the one nearest the lines near (when given) is taken.
func findQuote(words []sourceWord, q []string, near []int) (int, int, bool) {
	n := 3
	if len(q) < n {
		n = len(q)
	}
	if n == 0 || len(words) < n {
		return 0, 0, false
	}
	runAt := func(i, from int) []int {
		var at []int
		for k := from; k+n <= len(words); k++ {
			match := true
			for m := 0; m < n; m++ {
				if words[k+m].word != q[i+m] {
					match = false
					break
				}
			}
			if match {
				at = append(at, k)
			}
		}
		return at
	}
	start := -1
	for i := 0; i+n <= len(q) && start < 0; i++ {
		at := runAt(i, 0)
		if len(at) == 0 {
			continue
		}
		start = at[0]
		if len(near) == 2 {
			best := -1
			for _, k := range at {
				d := distance(words[k].line, near)
				if best < 0 || d < best {
					best, start = d, k
				}
			}
		}
	}
	if start < 0 {
		return 0, 0, false
	}
	end := start + n - 1
	for i := len(q) - n; i >= 0; i-- {
		found := false
		for _, k := range runAt(i, start) {
			if k > start+4*len(q)+8 {
				break
			}
			end, found = k+n-1, true
		}
		if found {
			break
		}
	}
	a, z := words[start].line, words[end].line
	if len(near) == 2 && distance(a, near) > 30 {
		return 0, 0, false
	}
	return a, z, true
}

// distance is how many lines a line lies from a span of lines.
func distance(line int, span []int) int {
	switch {
	case line < span[0]:
		return span[0] - line
	case line > span[1]:
		return line - span[1]
	}
	return 0
}

// findQuoteIn looks for a quote's words in one source, near lines.
func findQuoteIn(pl *place, quote string, near []int) (int, int, bool) {
	q := quoteWords(quote)
	if len(q) == 0 {
		return 0, 0, false
	}
	content, _, err := pl.read()
	if err != nil || binary(content) {
		return 0, 0, false
	}
	return findQuote(sourceWords(content), q, near)
}

// findQuoteInDocument looks for a quote's words in the .tex sources of a document's folder and
// below, the document itself first: the file and its lines; "" where they are not found.
func findQuoteInDocument(root *place, doc, quote string) (string, []int) {
	q := quoteWords(quote)
	if len(q) == 0 {
		return "", nil
	}
	files := []string{doc}
	n := 0
	var walk func(rel string, depth int)
	walk = func(rel string, depth int) {
		entries, err := os.ReadDir(filepath.Join(root.dir, filepath.FromSlash(rel)))
		if err != nil {
			return
		}
		for _, en := range entries {
			name := en.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			at := rel + "/" + name
			if en.IsDir() {
				if depth < maxSourceDepth {
					walk(at, depth+1)
				}
				continue
			}
			if en.Type().IsRegular() && strings.EqualFold(path.Ext(name), ".tex") && at != doc {
				if n++; n > 200 {
					return
				}
				files = append(files, at)
			}
		}
	}
	walk(path.Dir(doc), 0)
	for _, f := range files {
		content, _, err := root.at(f).read()
		if err != nil || binary(content) {
			continue
		}
		if a, z, ok := findQuote(sourceWords(content), q, nil); ok {
			return f, []int{a, z}
		}
	}
	return "", nil
}

// ---- kept with the comment ----

// sourceJSON is a source as the store keeps it, with the PDF it waits on.
func sourceJSON(s *Source) string {
	if s == nil {
		return ""
	}
	raw, _ := json.Marshal(struct {
		*Source
		PDF string `json:"pdf,omitempty"`
	}{s, s.PDF})
	return string(raw)
}

// readSource reads a source as the store keeps it; nil for none.
func readSource(raw string) *Source {
	if raw == "" {
		return nil
	}
	var kept struct {
		Source
		PDF string `json:"pdf"`
	}
	if json.Unmarshal([]byte(raw), &kept) != nil {
		return nil
	}
	s := kept.Source
	s.PDF = kept.PDF
	return &s
}

// settleSourcesLocked finds again the place of each comment of an item whose place waited for the
// SyncTeX data of the PDF master commented on: found once the data is made, or, once it will not
// be, by the words under it. What it finds is kept.
func (e *Engine) settleSourcesLocked(it *Item) {
	var p *Project
	var root *place
	doc := ""
	for i := range it.Comments {
		c := &it.Comments[i]
		if c.Source == nil || c.Source.PDF == "" {
			continue
		}
		if root == nil {
			var err error
			if p, err = e.project(it.Project); err != nil || !p.There {
				return
			}
			pl, err := e.resolveLocked(p, it.Item, it.Kind)
			if err != nil {
				return
			}
			if doc, _ = e.commentPaperLocked(p, it, pl); doc == "" {
				return
			}
			root = pl
		}
		s := e.sourceLocked(p, root, doc, string(c.Anchor), c.Source.PDF)
		if s == nil || s.PDF != "" {
			continue // still waiting
		}
		if _, err := e.db.Exec(`UPDATE comments SET source = ? WHERE id = ?`, sourceJSON(s), c.ID); err != nil {
			continue
		}
		c.Source = s
	}
}
