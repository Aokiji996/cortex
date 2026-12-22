package index

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestJobAnchorsAreNoReads(t *testing.T) {
	folder, upkeep := readsFolder(t)
	for name, body := range map[string]string{
		"anchors/depth.md": `---
name: " depth "
description: " Depth and stereo  "
item_key: DEPTH
---
`,
		"anchors/nameless.md":     "---\ndescription: Missing name\n---\n",
		"anchors/folded.md":       "\ufeff---\r\nname: folded\r\ndescription: >\r\n  Depth and\r\n  optical flow\r\n\r\n  A separate paragraph\r\n...\r\n",
		"anchors/literal.md":      "---\nname: literal\ndescription: |\n  First line\n  Second line\n---\n",
		"anchors/list.md":         "---\nname: [a, b]\n---\n",
		"anchors/map.md":          "---\nname:\n  thing: words\n---\n",
		"anchors/twice.md":        "---\nname: depth\n---\n",
		"anchors/ARCHITECTURE.md": "# Anchor documentation\n",
		"anchors/.hidden.md":      "---\nname: hidden\n---\n",
	} {
		vaultFixture(t, upkeep, name, body)
	}
	// Anchors in the reads folder are not read: the upkeep folder holds them.
	vaultFixture(t, folder, "anchors/elsewhere.md", "---\nname: elsewhere\n---\n")
	vaultFixture(t, folder, "read.md", "---\nitem_key: DEPTH\n---\n")
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep, Every: time.Hour})
	e.mu.Lock()
	e.read = buildPapers(e.cfg, nil, nil, nil, nil)
	e.read.Items["DEPTH"] = func() Paper { p := Paper{}; p.Key = "DEPTH"; return p }()
	e.mu.Unlock()
	anchors := e.Anchors()
	if !reflect.DeepEqual(anchors, []Anchor{
		{"depth", "Depth and stereo"}, {"folded", "Depth and optical flow\nA separate paragraph"}, {"literal", "First line\nSecond line"},
	}) {
		t.Fatalf("wrong anchor options: %+v", anchors)
	}
	s := e.State()
	if !strings.Contains(s.Problem, "anchors/nameless.md") || !strings.Contains(s.Problem, "anchors/list.md") ||
		!strings.Contains(s.Problem, "anchors/map.md") || !strings.Contains(s.Problem, "anchors/twice.md") ||
		strings.Contains(s.Problem, "ARCHITECTURE") || s.Reads != 1 {
		t.Fatalf("anchors were incorrectly counted or reported: %+v", s)
	}
	paper, err := e.Paper("DEPTH")
	if err != nil || paper.Reads != 1 || paper.Read.Path != "read.md" {
		t.Fatalf("an anchor entered the reads: %+v %v", paper, err)
	}
}

func TestRefreshPapersReadsNewJobAnchors(t *testing.T) {
	folder, upkeep := readsFolder(t)
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep, Every: time.Hour})
	vaultFixture(t, upkeep, "anchors/flow.md", "---\nname: flow\ndescription: Optical flow\n---\n")
	if got := e.Anchors(); len(got) != 0 {
		t.Fatalf("anchor was already indexed before refresh: %+v", got)
	}
	e.Refresh(t.Context())
	if got := e.Anchors(); !reflect.DeepEqual(got, []Anchor{{"flow", "Optical flow"}}) {
		t.Fatalf("new anchors after refresh: %+v", got)
	}
}

func TestAnchorName(t *testing.T) {
	for _, name := range []string{"", " depth", "a/b", `a\b`, ".", "..", "a\x00b", "line\nbreak"} {
		if AnchorName(name) {
			t.Errorf("took %q", name)
		}
	}
	for _, name := range []string{"depth", "research-interests", "Depth and flow"} {
		if !AnchorName(name) {
			t.Errorf("refused %q", name)
		}
	}
}
