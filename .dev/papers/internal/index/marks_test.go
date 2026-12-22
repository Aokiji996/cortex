package index

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// marked opens an index over a library of two papers, with no Zotero behind it.
func marked(t *testing.T, dir string) *Index {
	t.Helper()
	x := testOpen(t, Config{VarDir: dir})
	x.mu.Lock()
	x.read = &Read{Items: map[string]Paper{"AAAAAAAA": {Key: "AAAAAAAA"}, "BBBBBBBB": {Key: "BBBBBBBB"}}, Collections: map[string]Collection{}}
	x.mu.Unlock()
	return x
}

func status(t *testing.T, x *Index, key string) string {
	t.Helper()
	p, err := x.Paper(key)
	if err != nil {
		t.Fatal(err)
	}
	return p.Status
}

func TestAMarkIsKept(t *testing.T) {
	dir := t.TempDir()
	x := marked(t, dir)
	if s := status(t, x, "AAAAAAAA"); s != NoRead {
		t.Fatalf("a paper master said nothing of is %q", s)
	}
	events, stop := x.Subscribe()
	defer stop()
	p, err := x.Set("AAAAAAAA", FieldStatus, Reading, nil)
	if err != nil || p.Status != Reading {
		t.Fatalf("marked: %+v, %v", p, err)
	}
	if e := <-events; e.Name != "papers.changed" {
		t.Fatalf("the page is told by %q", e.Name)
	}
	if _, err := x.Set("BBBBBBBB", FieldStatus, Finished, nil); err != nil {
		t.Fatal(err)
	}
	// a service that starts again has the marks; a paper set back to not read has none
	y := marked(t, dir)
	if a, b := status(t, y, "AAAAAAAA"), status(t, y, "BBBBBBBB"); a != Reading || b != Finished {
		t.Fatalf("after a restart: %q, %q", a, b)
	}
	if _, err := y.Set("AAAAAAAA", FieldStatus, NoRead, nil); err != nil {
		t.Fatal(err)
	}
	items, err := marked(t, dir).Items("", "")
	if err != nil || len(items) != 2 || items[0].Status != NoRead || items[1].Status != Finished {
		t.Fatalf("the list after all: %+v, %v", items, err)
	}
	if data, _ := os.ReadFile(filepath.Join(dir, marksFile)); strings.Contains(string(data), "AAAAAAAA") {
		t.Fatalf("a mark taken back is still kept: %s", data)
	}
}

func TestAMarkIsRefused(t *testing.T) {
	x := marked(t, t.TempDir())
	if _, err := x.Set("AAAAAAAA", FieldStatus, "read", nil); err == nil || err.Error() != "status is one of: no read, reading, finished" {
		t.Fatalf("an unknown status: %v", err)
	}
	if _, err := x.Set("CCCCCCCC", FieldStatus, Reading, nil); err == nil || !strings.Contains(err.Error(), "no paper CCCCCCCC") {
		t.Fatalf("an unknown paper: %v", err)
	}
}

// Marks that cannot be read are master's all the same: they are said, and never written over.
func TestBrokenMarksAreLeftAlone(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, marksFile)
	if err := os.WriteFile(file, []byte(`{"AAAAAAAA":`), 0o600); err != nil {
		t.Fatal(err)
	}
	x := marked(t, dir)
	if p := x.State().Problem; !strings.Contains(p, "the reading marks") {
		t.Fatalf("the state says %q", p)
	}
	if _, err := x.Set("AAAAAAAA", FieldStatus, Reading, nil); err == nil {
		t.Fatal("a mark was taken over a file that could not be read")
	}
	if data, _ := os.ReadFile(file); string(data) != `{"AAAAAAAA":` {
		t.Fatalf("the file was written over: %s", data)
	}
}
