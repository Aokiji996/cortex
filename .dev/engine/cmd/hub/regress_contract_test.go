package main

// Regression tests of the "contract" findings of the first review:
//   - n7: the compiled PDF of a latex item can be fetched beside its source, through the file
//     route with compiled=1, without the PDF being an item of its own.
//   - n22: ask refuses an option with no line of detail, and the tool's schema requires it.

import (
	"bytes"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// rgContractPDF is a small PDF: the compiled PDF beside a LaTeX source in these tests.
var rgContractPDF = []byte("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Length 4 >>\nstream\n\x00\x01\x02\x03\nendstream\nendobj\n%%EOF\n")

// TestRgContractLatexCompiledPDF (n7): paper/main.tex waits as latex; the page fetches
// paper/main.pdf beside it with compiled=1, and the PDF is no second inbox entry.
func TestRgContractLatexCompiledPDF(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rgc")

	tex := []byte("\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n")
	writeFile(t, f.doc("paper/main.pdf"), rgContractPDF)
	writeFile(t, f.doc("paper/main.tex"), tex)
	item := f.docItem("paper/main.tex")
	f.waits(t, item)
	file := func(item, more string) string { return "/v1/projects/rgc/file?item=" + url.QueryEscape(item) + more }

	// The source itself, as before.
	r := e.do(t, "GET", file(item, ""), nil)
	if r.status != 200 || !bytes.Equal(r.body, tex) || r.header.Get("X-Hub-Hash") != f.hash(t, "openspec/paper/main.tex") {
		t.Fatalf("GET the latex source: HTTP %d %q %v", r.status, r.body, r.header)
	}

	// The compiled PDF beside it, though it has no row of its own.
	wantHash := f.hash(t, "openspec/paper/main.pdf")
	for _, v := range []string{"1", "true"} {
		r = e.do(t, "GET", file(item, "&compiled="+v), nil)
		if r.status != 200 {
			t.Fatalf("GET the compiled PDF (compiled=%s): HTTP %d %s", v, r.status, r.body)
		}
		if !bytes.Equal(r.body, rgContractPDF) {
			t.Errorf("compiled=%s served %d bytes, want the PDF's %d bytes", v, len(r.body), len(rgContractPDF))
		}
		if ct := r.header.Get("Content-Type"); ct != "application/pdf" {
			t.Errorf("compiled=%s Content-Type %q, want application/pdf", v, ct)
		}
		if h := r.header.Get("X-Hub-Hash"); h != wantHash {
			t.Errorf("compiled=%s X-Hub-Hash %q, want the PDF's blob hash %q", v, h, wantHash)
		}
		if got := r.header.Get("X-Hub-Compiled"); got != "openspec/paper/main.pdf" {
			t.Errorf("compiled=%s X-Hub-Compiled %q, want the PDF's path from the worktree's top", v, got)
		}
		if r.header.Get("X-Content-Type-Options") != "nosniff" || r.header.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("compiled=%s is not served inert: %v", v, r.header)
		}
	}
	// HEAD answers the PDF's own hash without its bytes.
	if h := addGet(t, "HEAD", e.url+file(item, "&compiled=1")); h.status != 200 || len(h.body) != 0 || h.header.Get("X-Hub-Hash") != wantHash {
		t.Errorf("HEAD of the compiled PDF: HTTP %d, %d bytes, hash %q", h.status, len(h.body), h.header.Get("X-Hub-Hash"))
	}
	// Any other value of compiled is the source.
	if r := e.do(t, "GET", file(item, "&compiled=0"), nil); r.status != 200 || !bytes.Equal(r.body, tex) {
		t.Errorf("compiled=0: HTTP %d, %d bytes, want the source", r.status, len(r.body))
	}

	// The PDF is no second entry that waits: one item in the project waits, one in the inbox. A
	// PDF beside a .tex of the same name is built from it and never waits by itself: the PDF of a
	// document stands open for comments (state standing).
	onlyTheSource := func(when string) {
		t.Helper()
		var items []itemT
		for _, it := range e.items(t, "rgc") {
			if it.State != "standing" {
				items = append(items, it)
			}
		}
		if len(items) != 1 || items[0].Item != item || items[0].Kind != "latex" {
			t.Errorf("%s: the project lists %+v, want only %s as latex", when, items, item)
		}
		n := 0
		for _, en := range e.inbox(t) {
			if en.Item != nil && en.Item.Project == "rgc" {
				n++
				if en.Item.Item != item {
					t.Errorf("%s: the inbox holds %q, want only the latex item", when, en.Item.Item)
				}
			}
		}
		if n != 1 {
			t.Errorf("%s: the inbox holds %d entries of the project, want 1", when, n)
		}
	}
	onlyTheSource("at the first look")
	// The PDF alone, without compiled, is not in review: it stands open for comments, served as
	// the standing item it is.
	if r := e.do(t, "GET", file(f.docItem("paper/main.pdf"), ""), nil); r.status != 200 {
		t.Errorf("the PDF as a standing item: HTTP %d %s, want 200", r.status, r.body)
	}
	if it := e.item(t, "rgc", f.docItem("paper/main.pdf")); it == nil || it.State != "standing" {
		t.Errorf("the PDF of the document stands open: %+v", it)
	}

	t.Run("a recompiled PDF is served as it is now", func(t *testing.T) {
		next := append(append([]byte{}, rgContractPDF...), []byte("% recompiled\n")...)
		writeFile(t, f.doc("paper/main.pdf"), next)
		want := f.hash(t, "openspec/paper/main.pdf")
		r := e.do(t, "GET", file(item, "&compiled=1"), nil)
		if r.status != 200 || !bytes.Equal(r.body, next) || r.header.Get("X-Hub-Hash") != want {
			t.Errorf("after recompiling: HTTP %d, %d bytes, hash %q; want %d bytes, hash %q",
				r.status, len(r.body), r.header.Get("X-Hub-Hash"), len(next), want)
		}
	})

	t.Run("compiled is refused for an item that is not latex", func(t *testing.T) {
		writeFile(t, f.doc("notes/a.md"), []byte("alpha\n"))
		f.waits(t, f.docItem("notes/a.md"))
		if r := e.do(t, "GET", file(f.docItem("notes/a.md"), "&compiled=1"), nil); r.status != 400 {
			t.Errorf("compiled for a markdown item: HTTP %d %s, want 400", r.status, r.body)
		}
	})

	t.Run("no PDF compiled yet is not found, a non-PDF is refused", func(t *testing.T) {
		writeFile(t, f.doc("draft/b.tex"), []byte("\\section{B}\n"))
		b := f.docItem("draft/b.tex")
		f.waits(t, b)
		if r := e.do(t, "GET", file(b, "&compiled=1"), nil); r.status != 404 {
			t.Errorf("compiled with no PDF beside: HTTP %d %s, want 404", r.status, r.body)
		}
		writeFile(t, f.doc("draft/b.pdf"), []byte("not a pdf at all\n"))
		if r := e.do(t, "GET", file(b, "&compiled=1"), nil); r.status != 400 {
			t.Errorf("compiled with a .pdf that is no PDF: HTTP %d %s, want 400", r.status, r.body)
		}
	})

	t.Run("a compiled PDF that leads outside the folder is refused", func(t *testing.T) {
		outside := filepath.Join(t.TempDir(), "secret.pdf")
		writeFile(t, outside, rgContractPDF)
		writeFile(t, f.doc("leak/c.tex"), []byte("\\section{C}\n"))
		if err := os.Symlink(outside, f.doc("leak/c.pdf")); err != nil {
			t.Fatal(err)
		}
		c := f.docItem("leak/c.tex")
		f.waits(t, c)
		r := e.do(t, "GET", file(c, "&compiled=1"), nil)
		if r.status == 200 || bytes.Contains(r.body, rgContractPDF) {
			t.Errorf("a compiled PDF linked outside the docs folder was served: HTTP %d", r.status)
		}
	})

	// After every look made meanwhile, no PDF waits by itself: each lies beside a .tex of its name.
	// (draft/b.pdf is no PDF: its first bytes say it is text.)
	for _, it := range e.items(t, "rgc") {
		if (it.Kind == "pdf" || it.Item == f.docItem("paper/main.pdf")) && it.State != "standing" {
			t.Errorf("a PDF beside its source waits by itself: %+v", it)
		}
	}
}

type rgContractQuestion struct {
	ID       int64  `json:"id"`
	By       string `json:"by"`
	Worktree string `json:"worktree"`
	Options  []struct {
		Key    string `json:"key"`
		Label  string `json:"label"`
		Detail string `json:"detail"`
	} `json:"options"`
}

// TestRgContractAskNeedsDetail (n22): ask with options [{label:Yes},{label:No}] is refused, in
// words, and nothing is stored or shown to master.
func TestRgContractAskNeedsDetail(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "rgq")
	f.hold(t)

	questions := func() int {
		n := 0
		for _, en := range e.inbox(t) {
			if en.Type == "question" && en.Question != nil && en.Question.Project == "rgq" {
				n++
			}
		}
		return n
	}

	bad := []struct {
		name  string
		args  map[string]any
		words string
	}{
		{"no detail on any option", map[string]any{"agent": f.agent, "question": "Go on?",
			"options": []map[string]any{{"label": "Yes"}, {"label": "No"}}}, "option 1 (Yes) has no detail"},
		{"no detail on one option", map[string]any{"agent": f.agent, "question": "Go on?",
			"options": []map[string]any{{"label": "Yes", "detail": "the run starts now"}, {"label": "No"}}}, "option 2 (No) has no detail"},
		{"a detail of blanks", map[string]any{"agent": f.agent, "question": "Go on?",
			"options": []map[string]any{{"label": "Yes", "detail": "the run starts now"}, {"label": "No", "detail": "  \t "}}}, "option 2 (No) has no detail"},
		{"choose several without detail", map[string]any{"agent": f.agent, "question": "Which sets?", "choose": "several",
			"options": []map[string]any{{"label": "Replica", "detail": "small"}, {"label": "ScanNet"}, {"label": "Matterport", "detail": "large"}}}, "option 2 (ScanNet) has no detail"},
	}
	for _, b := range bad {
		out := f.mcp.call(t, "ask", b.args)
		if !out.IsErr || !strings.Contains(out.Text, b.words) {
			t.Errorf("%s: ask was not refused in words (%q): %+v", b.name, b.words, out)
		}
	}
	// The options that do not fit choose are refused in words too.
	for name, c := range map[string]struct {
		args  map[string]any
		words string
	}{
		"one option": {map[string]any{"agent": f.agent, "question": "Go on?",
			"options": []map[string]any{{"label": "Yes", "detail": "now"}}}, "two to four options"},
		"five options of one": {map[string]any{"agent": f.agent, "question": "Go on?", "options": []map[string]any{
			{"label": "a", "detail": "1"}, {"label": "b", "detail": "2"}, {"label": "c", "detail": "3"}, {"label": "d", "detail": "4"}, {"label": "e", "detail": "5"}}}, "two to four options"},
		"least above most": {map[string]any{"agent": f.agent, "question": "Which?", "choose": "several", "least": 2, "most": 1,
			"options": []map[string]any{{"label": "a", "detail": "1"}, {"label": "b", "detail": "2"}}}, "least"},
		"a choose that is none": {map[string]any{"agent": f.agent, "question": "Which?", "choose": "any",
			"options": []map[string]any{{"label": "a", "detail": "1"}, {"label": "b", "detail": "2"}}}, "choose is one or several"},
	} {
		if out := f.mcp.call(t, "ask", c.args); !out.IsErr || !strings.Contains(out.Text, c.words) {
			t.Errorf("%s: ask was not refused in words (%q): %+v", name, c.words, out)
		}
	}
	// The hub's own route refuses it too, as the hub's MCP server relays the call.
	r := e.relay(t, "ask", true, map[string]any{"client": "cc", "args": map[string]any{"agent": f.agent, "question": "Go on?",
		"options": []map[string]any{{"label": "Yes"}, {"label": "No"}}}})
	if r.status != 400 || r.errCode() != "invalid" {
		t.Errorf("POST /v1/mcp/ask without detail: HTTP %d %s, want 400", r.status, r.body)
	}
	if n := questions(); n != 0 {
		t.Fatalf("%d refused questions are shown to master", n)
	}
	var page struct {
		Questions []json.RawMessage `json:"questions"`
	}
	e.do(t, "GET", "/v1/projects/rgq/worktrees/w1", nil).decode(t, &page)
	if len(page.Questions) != 0 {
		t.Fatalf("refused questions are stored: %s", page.Questions)
	}

	// With a line of detail on each option, the question is stored with it.
	var q rgContractQuestion
	f.mcp.ok(t, "ask", map[string]any{"agent": f.agent, "question": "Go on?",
		"options": []map[string]any{{"label": "Yes", "detail": " the run starts now "}, {"label": "No", "detail": "it waits a day"}}}).decode(t, &q)
	if q.ID == 0 || len(q.Options) != 2 || q.Options[0].Detail != "the run starts now" || q.Options[1].Detail != "it waits a day" ||
		q.Options[0].Key != "A" || q.Options[1].Key != "B" || q.By != "cc" || q.Worktree != "w1" {
		t.Errorf("ask with detail answered %+v", q)
	}
	if n := questions(); n != 1 {
		t.Errorf("%d questions in the inbox, want 1", n)
	}

	// tools/list requires detail on each option.
	res, err := f.mcp.request("tools/list", map[string]any{}, 10*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	var list struct {
		Tools []struct {
			Name        string `json:"name"`
			InputSchema struct {
				Required   []string `json:"required"`
				Properties struct {
					Options struct {
						Items struct {
							Required []string `json:"required"`
						} `json:"items"`
					} `json:"options"`
				} `json:"properties"`
			} `json:"inputSchema"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(res, &list); err != nil {
		t.Fatalf("tools/list does not read: %v", err)
	}
	found := false
	for _, tl := range list.Tools {
		if tl.Name != "ask" {
			continue
		}
		found = true
		req := map[string]bool{}
		for _, k := range tl.InputSchema.Properties.Options.Items.Required {
			req[k] = true
		}
		if !req["label"] || !req["detail"] {
			t.Errorf("ask's option schema requires %v, want label and detail", tl.InputSchema.Properties.Options.Items.Required)
		}
		if got := strings.Join(tl.InputSchema.Required, " "); got != "agent question options" {
			t.Errorf("ask requires %q, want agent, question and options", got)
		}
	}
	if !found {
		t.Errorf("tools/list has no ask tool")
	}
}
