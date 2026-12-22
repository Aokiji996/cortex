package core

// Tests of pictures and every file under the openspec folder of a worktree: kind image, reviewed
// on the page with comments on a region; kind text for any other text file; doc serves any text,
// a PDF or a picture; agents read a region in words. Every top-level helper starts with pic.

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"
)

// picPNG is a small PNG's first bytes and a body.
var picPNG = append([]byte("\x89PNG\r\n\x1a\n"), 0, 0, 0, 13, 'I', 'H', 'D', 'R', 1, 2, 3)

// picMark is an agent's mark of a file under the worktree's openspec folder as a kind.
func picMark(f *fx, rel, kind string) (*ReviewResult, error) {
	return f.e.Mark(f.agent, ReviewIn{Item: f.doc(rel), Kind: kind, Need: wtYes()})
}

func TestImageItem(t *testing.T) {
	f := newFx(t)
	chart := f.doc("figures/chart.png")
	rvWriteBytes(t, filepath.Join(f.docs, "figures", "chart.png"), picPNG)
	if _, err := picMark(f, "figures/chart.png", "image"); err != nil {
		t.Fatalf("mark a picture as image: %v", err)
	}
	s, err := f.e.Serve(f.p.ID, chart, false, false)
	if err != nil || s.Type != "image/png" || s.Kind != "image" || string(s.Content) != string(picPNG) {
		t.Fatalf("the file of a picture: %+v, %v", s, err)
	}
	wtApprove(t, f, chart, s.Hash)
	b, err := f.e.Serve(f.p.ID, chart, false, true)
	if err != nil || b.Type != "image/png" || b.Base != "approved" || string(b.Content) != string(picPNG) {
		t.Errorf("base=1 of an approved picture: %+v, %v", b, err)
	}
	// Every other kind of picture whose first bytes say so.
	for name, content := range map[string][]byte{
		"a.jpg":  {0xff, 0xd8, 0xff, 0xe0, 1},
		"b.jpeg": {0xff, 0xd8, 0xff, 0xdb, 2},
		"c.gif":  []byte("GIF89a\x01\x00"),
		"d.webp": []byte("RIFF\x10\x00\x00\x00WEBPVP8 "),
	} {
		rvWriteBytes(t, filepath.Join(f.docs, "figures", name), content)
		if _, err := picMark(f, "figures/"+name, "image"); err != nil {
			t.Errorf("mark %s as image: %v", name, err)
		}
	}
}

func TestImageSignature(t *testing.T) {
	f := newFx(t)
	f.write("openspec/figures/a.png", "no picture\n")
	rvWriteBytes(t, filepath.Join(f.docs, "figures", "b.png"), picPNG)
	f.write("openspec/notes.txt", "text\n")
	rvWriteBytes(t, filepath.Join(f.docs, "model.pt"), []byte("\x00\x01"))
	// A file's kind is what its ending and its first bytes say: a kind that is not that one is
	// refused.
	_, err := picMark(f, "figures/a.png", "image")
	addWantWords(t, "a text named .png as image", err, http.StatusBadRequest, f.doc("figures/a.png")+" is reviewed as text", "its first bytes", "not as image")
	_, err = picMark(f, "figures/b.png", "markdown")
	addWantWords(t, "a picture as markdown", err, http.StatusBadRequest, f.doc("figures/b.png")+" is reviewed as image", "not as markdown")
	_, err = picMark(f, "notes.txt", "image")
	addWantWords(t, "a text file as image", err, http.StatusBadRequest, f.doc("notes.txt")+" is reviewed as text", "not as image")
	_, err = picMark(f, "model.pt", "text")
	addWantWords(t, "a binary file as text", err, http.StatusBadRequest, "binary file")
	if _, err := picMark(f, "notes.txt", "text"); err != nil {
		t.Errorf("a text file as text: %v", err)
	}
	// With no kind named, each is taken as what it is.
	if r, err := picMark(f, "figures/a.png", ""); err != nil || r.Kind != "text" {
		t.Errorf("a text named .png, no kind named: %+v, %v; want kind text", r, err)
	}
	if r, err := picMark(f, "figures/b.png", ""); err != nil || r.Kind != "image" {
		t.Errorf("a picture, no kind named: %+v, %v; want kind image", r, err)
	}
}

func TestRegionWhere(t *testing.T) {
	f := newFx(t)
	rvWriteBytes(t, filepath.Join(f.docs, "figures", "chart.png"), picPNG)
	rvWriteBytes(t, filepath.Join(f.docs, "paper.pdf"), rvPDF(false))
	f.write("openspec/main.tex", "\\section{A}\n")
	const chart, paper, tex = "openspec/figures/chart.png", "openspec/paper.pdf", "openspec/main.tex"
	f.mark(chart)
	f.mark(paper)
	f.mark(tex)
	region := json.RawMessage(`{"rect": [0.05, 0.1, 0.2, 0.15], "size": [1600, 900]}`)
	point := json.RawMessage(`{"rect": [0.5, 0.5, 0, 0], "size": [1600, 900]}`)
	page := json.RawMessage(`{"page": 3, "rect": [0.6, 0.7, 0.3, 0.2], "quote": "loss"}`)
	passage := json.RawMessage(`{"lines": [1, 1], "quote": "A"}`)
	f.send(SendIn{Rounds: []RoundIn{
		{Item: f.item(chart), Hash: f.hash(chart), Comments: []CommentIn{{Anchor: region, Text: "This bar."}, {Anchor: point, Text: "Here."}}},
		{Item: f.item(paper), Hash: f.hash(paper), Comments: []CommentIn{{Anchor: page, Text: "Smaller."}}},
		{Item: f.item(tex), Hash: f.hash(tex), Comments: []CommentIn{{Anchor: page, Text: "In the PDF."}, {Anchor: passage, Text: "In the source."}}},
	}})
	// The same words wherever a comment is answered: what items answers the holder, what read
	// brings it, and the items the page lists.
	want := map[string]string{
		f.item(chart) + " This bar.":    "on " + f.item(chart) + ", the region at the upper left, 20% × 15% (from 5% across and 10% down; the picture is 1600 × 900 px: 320 × 135 px from 80, 90)",
		f.item(chart) + " Here.":        "on " + f.item(chart) + ", the point at the centre (50% across and 50% down; the picture is 1600 × 900 px: at 800, 450)",
		f.item(paper) + " Smaller.":     "on page 3 of " + f.item(paper) + ", the region at the lower right, 30% × 20% (from 60% across and 70% down)",
		f.item(tex) + " In the PDF.":    "on page 3 of " + f.doc("main.pdf") + ", the region at the lower right, 30% × 20% (from 60% across and 70% down)",
		f.item(tex) + " In the source.": "",
	}
	said := func(source string, where map[string]string) {
		t.Helper()
		if len(where) != len(want) {
			t.Errorf("%s answers %d comments, want %d: %v", source, len(where), len(want), where)
		}
		for key, w := range want {
			if got, ok := where[key]; !ok || got != w {
				t.Errorf("%s, %s: where %q, want %q", source, key, got, w)
			}
		}
	}
	stand := func(in StandIn) map[string]string {
		t.Helper()
		st, err := f.e.Stand(in)
		if err != nil {
			t.Fatalf("items %+v: %v", in, err)
		}
		where := map[string]string{}
		for _, it := range st.Items {
			for _, c := range it.Comments {
				where[it.Item+" "+c.Text] = c.Where
			}
		}
		return where
	}
	said("items, before the read", stand(StandIn{Agent: f.agent}))
	r := f.read()
	where := map[string]string{}
	for _, rc := range r.Comments {
		for _, c := range rc.Comments {
			where[rc.Item+" "+c.Text] = c.Where
			if len(c.Anchor) == 0 {
				t.Errorf("read brings the comment %q on %s with no anchor", c.Text, rc.Item)
			}
		}
	}
	said("read", where)
	said("items, after the read", stand(StandIn{Agent: f.agent}))
	where = map[string]string{}
	for _, rel := range []string{chart, paper, tex} {
		it := f.get(f.item(rel))
		if it == nil {
			t.Fatalf("%s is not in review after the Send", rel)
		}
		for _, c := range it.Comments {
			where[it.Item+" "+c.Text] = c.Where
		}
	}
	said("the page's items", where)
	// items of one kind answers the same words: to the holder, and on the page.
	if got := stand(StandIn{Agent: f.agent, Kind: "image"}); len(got) != 2 || got[f.item(chart)+" This bar."] != want[f.item(chart)+" This bar."] || got[f.item(chart)+" Here."] != want[f.item(chart)+" Here."] {
		t.Errorf("items of kind image, to the holder: %v", got)
	}
	items, err := f.e.Items(f.p.ID, "image", "")
	if err != nil || len(items) != 1 || items[0].Comments[0].Where == "" {
		t.Errorf("items of kind image: %+v, %v", items, err)
	}
}

func TestDocServesAnyText(t *testing.T) {
	f := newFx(t)
	f.write("openspec/data/table.csv", "a,b\n")
	f.write("openspec/Makefile", "all:\n")
	rvWriteBytes(t, filepath.Join(f.docs, "model.pt"), []byte("\x00\x01"))
	rvWriteBytes(t, filepath.Join(f.docs, "figures", "chart.png"), picPNG)
	for path, kind := range map[string]string{"data/table.csv": "text", "Makefile": "text", "figures/chart.png": "image"} {
		s, err := f.e.Doc(f.p.ID, f.wt, path)
		if err != nil || s.Kind != kind {
			t.Errorf("Doc(%s): %+v, %v; want kind %s", path, s, err, kind)
		}
		if kind == "image" && s.Type != "image/png" {
			t.Errorf("Doc(%s) is sent as %q", path, s.Type)
		}
	}
	_, err := f.e.Doc(f.p.ID, f.wt, "model.pt")
	addWantWords(t, "Doc of a binary file", err, http.StatusBadRequest, "binary")
}
