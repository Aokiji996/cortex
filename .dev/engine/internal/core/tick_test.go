package core

// Tests of the one write to the vault: the box of one task-list line, ticked or unticked on
// master's press, and refused when the line is not the one master was shown. Every top-level name
// starts with tk or TestTick.

import (
	"bytes"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func tkTick(e *Engine, path string, line int, was string, checked bool) (*TickResult, error) {
	return e.Tick(TickIn{Path: path, Line: line, Was: &was, Checked: &checked})
}

func tkRead(t *testing.T, p string) []byte {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// tkVaultEvents answers the roots of the vault.changed events there now.
func tkVaultEvents(evs <-chan Event) []string {
	var out []string
	for _, ev := range addDrain(evs) {
		if ev.Name == "vault.changed" {
			out = append(out, ev.Data.(map[string]any)["root"].(string))
		}
	}
	return out
}

const tkIndex = "# Transformers\n\n- [ ] [[01-attention]]\n- [x] [[02-heads]]\n  * [X] nested\n+ [ ] plus\nplain line\n"

func TestTickTicksAndUnticks(t *testing.T) {
	e, vault := vtOpen(t)
	p := vtWrite(t, vault, "04-learn/transformers/index.md", []byte(tkIndex))
	evs := addEvents(t, e)
	r, err := tkTick(e, "04-learn/transformers/index.md", 3, "- [ ] [[01-attention]]", true)
	if err != nil {
		t.Fatal(err)
	}
	if r.Path != "04-learn/transformers/index.md" || r.Line != 3 || r.Text != "- [x] [[01-attention]]" {
		t.Errorf("the tick answered %+v", r)
	}
	want := strings.Replace(tkIndex, "- [ ] [[01-attention]]", "- [x] [[01-attention]]", 1)
	if got := string(tkRead(t, p)); got != want {
		t.Fatalf("after the tick the file is\n%q\nwant\n%q", got, want)
	}
	if got := tkVaultEvents(evs); strings.Join(got, ",") != "04-learn" {
		t.Errorf("the tick told %v, want one 04-learn", got)
	}
	if _, err := tkTick(e, "04-learn/transformers/index.md", 4, "- [x] [[02-heads]]", false); err != nil {
		t.Fatal(err)
	}
	if _, err := tkTick(e, "04-learn/transformers/index.md", 5, "  * [X] nested", false); err != nil {
		t.Fatal(err)
	}
	if _, err := tkTick(e, "04-learn/transformers/index.md", 6, "+ [ ] plus", true); err != nil {
		t.Fatal(err)
	}
	want = "# Transformers\n\n- [x] [[01-attention]]\n- [ ] [[02-heads]]\n  * [ ] nested\n+ [x] plus\nplain line\n"
	if got := string(tkRead(t, p)); got != want {
		t.Fatalf("after four presses the file is\n%q\nwant\n%q", got, want)
	}
	// A box already as asked is not written, and nothing is told.
	addDrain(evs)
	before, _ := os.Stat(p)
	time.Sleep(20 * time.Millisecond)
	r, err = tkTick(e, "04-learn/transformers/index.md", 3, "- [x] [[01-attention]]", true)
	if err != nil || r.Text != "- [x] [[01-attention]]" {
		t.Fatalf("a box already ticked: %+v, %v", r, err)
	}
	after, _ := os.Stat(p)
	if !after.ModTime().Equal(before.ModTime()) {
		t.Errorf("a box already as asked was written")
	}
	if got := tkVaultEvents(evs); len(got) != 0 {
		t.Errorf("a box already as asked told %v", got)
	}
}

func TestTickRefusesAStaleLine(t *testing.T) {
	e, vault := vtOpen(t)
	p := vtWrite(t, vault, "04-learn/t/index.md", []byte(tkIndex))
	_, err := tkTick(e, "04-learn/t/index.md", 3, "- [ ] [[01-attention-old]]", true)
	addWantWords(t, "a line changed behind the page", err, http.StatusConflict, "04-learn/t/index.md changed since it was shown: it is read again")
	var ce *Error
	if !errors.As(err, &ce) || ce.Code != "stale" {
		t.Fatalf("the refusal's code is not stale: %v", err)
	}
	if d, ok := ce.Detail.(map[string]any); !ok || d["text"] != "- [ ] [[01-attention]]" || d["line"] != 3 || d["path"] != "04-learn/t/index.md" {
		t.Errorf("the stale refusal's detail: %+v", ce.Detail)
	}
	_, err = tkTick(e, "04-learn/t/index.md", 40, "- [ ] x", true)
	if !errors.As(err, &ce) || ce.Code != "stale" || ce.Detail.(map[string]any)["text"] != nil {
		t.Errorf("a line past the file's end: %v, %+v", err, ce)
	}
	if got := string(tkRead(t, p)); got != tkIndex {
		t.Errorf("a refused tick wrote: %q", got)
	}
}

func TestTickKeepsEveryOtherByte(t *testing.T) {
	e, vault := vtOpen(t)
	cases := []struct {
		name, content string
		line          int
		was           string
		want          string
	}{
		{"crlf", "# T\r\n- [ ] a\r\n- [ ] b\r\n", 3, "- [ ] b", "# T\r\n- [ ] a\r\n- [x] b\r\n"},
		{"bom", "\xef\xbb\xbf- [ ] first\nrest\n", 1, "- [ ] first", "\xef\xbb\xbf- [x] first\nrest\n"},
		{"lone final cr", "x\n- [ ] b\r", 2, "- [ ] b", "x\n- [x] b\r"},
		{"no final newline", "x\n- [ ] b", 2, "- [ ] b", "x\n- [x] b"},
		{"tab indent", "\t- [ ] t\n", 1, "\t- [ ] t", "\t- [x] t\n"},
	}
	for _, c := range cases {
		rel := "04-learn/" + strings.ReplaceAll(c.name, " ", "-") + "/index.md"
		p := vtWrite(t, vault, rel, []byte(c.content))
		os.Chmod(p, 0o640)
		before, _ := os.Stat(p)
		if _, err := tkTick(e, rel, c.line, c.was, true); err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if got := tkRead(t, p); !bytes.Equal(got, []byte(c.want)) {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
		after, _ := os.Stat(p)
		if after.Mode() != before.Mode() || !os.SameFile(before, after) {
			t.Errorf("%s: mode or inode changed: %v %v", c.name, before.Mode(), after.Mode())
		}
	}
}

func TestTickRefusals(t *testing.T) {
	e, vault := vtOpen(t)
	outside := t.TempDir()
	target := vtWrite(t, outside, "index.md", []byte("- [ ] a\n"))
	vtWrite(t, vault, "04-learn/t/index.md", []byte(tkIndex))
	vtWrite(t, vault, "04-learn/t/notes.txt", []byte("- [ ] a\n"))
	os.MkdirAll(filepath.Join(vault, "04-learn", "link"), 0o755)
	os.Symlink(target, filepath.Join(vault, "04-learn", "link", "index.md"))
	os.MkdirAll(filepath.Join(vault, "04-learn", "hard"), 0o755)
	os.Link(target, filepath.Join(vault, "04-learn", "hard", "index.md"))
	os.Symlink(outside, filepath.Join(vault, "04-learn", "dirlink"))
	ro := vtWrite(t, vault, "04-learn/ro/index.md", []byte("- [ ] a\n"))
	os.Chmod(ro, 0o444)
	for name, c := range map[string]struct {
		path   string
		line   int
		was    string
		status int
		words  string
	}{
		"a link":                 {"04-learn/link/index.md", 1, "- [ ] a", 409, "is a link"},
		"a folder that is links": {"04-learn/dirlink/index.md", 1, "- [ ] a", 409, "reached through a link"},
		"a hard link":            {"04-learn/hard/index.md", 1, "- [ ] a", 409, "has other names (a hard link)"},
		"a read-only file":       {"04-learn/ro/index.md", 1, "- [ ] a", 409, "is read-only"},
		"no task-list line":      {"04-learn/t/index.md", 7, "plain line", 400, "line 7 of 04-learn/t/index.md is no task-list line"},
		"a heading":              {"04-learn/t/index.md", 1, "# Transformers", 400, "is no task-list line"},
		"no markdown file":       {"04-learn/t/notes.txt", 1, "- [ ] a", 400, "is no markdown file"},
		"a file not there":       {"04-learn/none/index.md", 1, "- [ ] a", 404, "no file"},
		"a hidden part":          {"04-learn/.t/index.md", 1, "- [ ] a", 404, "no file"},
		"a top-level file":       {"index.md", 1, "- [ ] a", 404, "no file"},
		"line 0":                 {"04-learn/t/index.md", 0, "- [ ] a", 400, "counted from 1"},
	} {
		_, err := tkTick(e, c.path, c.line, c.was, true)
		addWantWords(t, name, err, c.status, c.words)
	}
	if got := string(tkRead(t, target)); got != "- [ ] a\n" {
		t.Errorf("the file behind a link was written: %q", got)
	}
	if got := string(tkRead(t, ro)); got != "- [ ] a\n" {
		t.Errorf("the read-only file was written: %q", got)
	}
	_, err := e.Tick(TickIn{Path: "04-learn/t/index.md", Line: 3, Checked: ptr(true)})
	addWantWords(t, "no was", err, http.StatusBadRequest, "was is required")
	_, err = e.Tick(TickIn{Path: "04-learn/t/index.md", Line: 3, Was: ptr("- [ ] [[01-attention]]")})
	addWantWords(t, "no checked", err, http.StatusBadRequest, "checked is required")
}

func TestTickOnlyInTheFirstMiB(t *testing.T) {
	e, vault := vtOpen(t)
	var b strings.Builder
	line := strings.Repeat("x", 99) + "\n"
	n := 0
	for b.Len() <= tickMax {
		b.WriteString(line)
		n++
	}
	b.WriteString("- [ ] late\n")
	vtWrite(t, vault, "04-learn/big/index.md", []byte(b.String()))
	_, err := tkTick(e, "04-learn/big/index.md", n+1, "- [ ] late", true)
	addWantWords(t, "a line past the first MiB", err, http.StatusConflict, "lies past the first 1 MiB")
}

func TestTickToldOnceWhileWatched(t *testing.T) {
	oldEvery := vaultEvery
	vaultEvery = 20 * time.Millisecond
	t.Cleanup(func() { vaultEvery = oldEvery }) // after the hub's own Close, registered below
	e, vault := vtOpen(t)
	vtWrite(t, vault, "04-learn/t/index.md", []byte(tkIndex))
	if _, err := e.VaultTree("04-learn"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.VaultTree("04-learn/t"); err != nil {
		t.Fatal(err)
	}
	evs := addEvents(t, e)
	time.Sleep(60 * time.Millisecond)
	if _, err := tkTick(e, "04-learn/t/index.md", 3, "- [ ] [[01-attention]]", true); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(tkVaultEvents(evs), ","); got != "04-learn,04-learn/t" {
		t.Fatalf("the tick told %s, want 04-learn and 04-learn/t once each", got)
	}
	time.Sleep(150 * time.Millisecond)
	if got := tkVaultEvents(evs); len(got) != 0 {
		t.Fatalf("the watch told the tick again: %v", got)
	}
}

// A save between the first read and the write is never overwritten: the line is read again just
// before the box is written, and a line changed meanwhile is refused as stale.
func TestTickRefusesASaveBeforeTheWrite(t *testing.T) {
	e, vault := vtOpen(t)
	p := vtWrite(t, vault, "04-learn/t/index.md", []byte(tkIndex))
	saved := strings.Replace(tkIndex, "- [ ] [[01-attention]]", "- [ ] [[01-attention]] saved meanwhile", 1)
	tickBeforeWrite = func() {
		if err := os.WriteFile(p, []byte(saved), 0o644); err != nil {
			t.Error(err)
		}
	}
	t.Cleanup(func() { tickBeforeWrite = nil })
	_, err := tkTick(e, "04-learn/t/index.md", 3, "- [ ] [[01-attention]]", true)
	addWantWords(t, "a save between the read and the write", err, http.StatusConflict, "changed since it was shown")
	var ce *Error
	if !errors.As(err, &ce) || ce.Code != "stale" {
		t.Fatalf("the refusal's code is not stale: %v", err)
	}
	if d, ok := ce.Detail.(map[string]any); !ok || d["text"] != "- [ ] [[01-attention]] saved meanwhile" {
		t.Errorf("the stale refusal's detail: %+v", ce.Detail)
	}
	if got := string(tkRead(t, p)); got != saved {
		t.Errorf("the save meanwhile was overwritten: %q", got)
	}
}
