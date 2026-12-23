package index

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"cortexpapers/internal/zotero"
)

const testRead = `---
citekey: sample2026
item_key: 'ABC' # the paper's key in Zotero
attachment_key: PDFKEY12
pages: 14
---
# Sample

## Core components

  - depth
- motion

## Contents

## Paper state

%%
> status:: no read
> rate:: 0
> interesting_rate:: 0
> ai_score:: 7
> code_url:: None
> project_url:: None
%%
`

func TestReadFieldsAndSections(t *testing.T) {
	key, read := parseRead("sample2026.md", strings.ReplaceAll(testRead, "\n", "\r\n"))
	want := PaperRead{Path: "sample2026.md", Citekey: "sample2026", CoreComponents: "- depth\n- motion", Contents: "empty", AIScore: 7}
	if key != "ABC" || read != want {
		t.Fatalf("%q %#v", key, read)
	}
	// Each of the three sections every read holds must be there once, and in its order.
	for _, heading := range []string{"## Core components", "## Contents", "## Paper state"} {
		for _, replacement := range []string{"", heading + "\n\n" + heading} {
			_, r := parseRead("x", strings.Replace(testRead, heading, replacement, 1))
			if r.Contents != "bad" {
				t.Errorf("%q changed to %q: %+v", heading, replacement, r)
			}
		}
	}
	swapped := strings.NewReplacer("## Core components", "## Contents", "## Contents", "## Core components").Replace(testRead)
	if _, r := parseRead("x", swapped); r.Contents != "bad" {
		t.Fatal(r)
	}
	filled := strings.NewReplacer("## Contents\n", "## Contents\n\n### Problem\n\nwritten\n\n```mermaid\n## no heading\nflowchart LR\n```\n", ": None", ": https://example.org/code",
		"ai_score:: 7", "ai_score:: 999999999999999999999999").Replace(testRead)
	_, r := parseRead("x", filled+"\n## Math topics\n\n- Surface Splatting: disks blended in screen space.\n")
	if r.Contents != "filled" || r.AIScore != 0 || r.CodeURL != "https://example.org/code" || r.ProjectURL != "https://example.org/code" || r.CoreComponents != "- depth\n- motion" {
		t.Fatal(r)
	}
	// The project page's link is read beside the code's, and None is no link.
	paged := strings.Replace(testRead, "> project_url:: None", "> project_url:: https://example.org/page/", 1)
	if _, r := parseRead("x", paged); r.ProjectURL != "https://example.org/page/" || r.CodeURL != "" {
		t.Fatal(r)
	}
	// A block of the five lines of before has no project page.
	five := strings.Replace(testRead, "> project_url:: None\n", "", 1)
	if _, r := parseRead("x", five); five == testRead || r.ProjectURL != "" || r.AIScore != 7 || r.Contents != "empty" {
		t.Fatal(r)
	}
	// A read approved before the template's block holds the two lines of the old form.
	old := strings.Replace(testRead, "%%\n> status:: no read\n> rate:: 0\n> interesting_rate:: 0\n> ai_score:: 7\n> code_url:: None\n> project_url:: None\n%%\n",
		"- ai_score: 6\n- code_url: https://example.org/old\n", 1)
	if _, r := parseRead("x", old); old == testRead || r.AIScore != 6 || r.CodeURL != "https://example.org/old" || r.Contents != "empty" {
		t.Fatal(r)
	}
	// Master's fields of the block are no field of the read.
	masters := strings.NewReplacer("rate:: 0", "rate:: 9", "ai_score:: 7", "ai_score:: 3").Replace(testRead)
	if _, r := parseRead("x", masters); r.AIScore != 3 || r.CodeURL != "" {
		t.Fatal(r)
	}
	// Only the leading frontmatter names the paper, and only by item_key: a note's key is no read's.
	for _, text := range []string{"---\ntitle: first\n---\n" + testRead, "body\n" + testRead, "---\nitem_key: ABC\n", "---\nother:\n  item_key: ABC\n---\n",
		"---\nzotero_item_key: ABC\n---\n"} {
		if k, _ := parseRead("x", text); k != "" {
			t.Fatalf("key %q outside the first frontmatter, or by another name: %q", k, text)
		}
	}
}

func vaultFixture(t *testing.T, vault, rel, text string) string {
	t.Helper()
	p := filepath.Join(vault, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
	return p
}

// readsFolder makes the two folders the index reads: the reads folder, as the library project's
// openspec/papers, and the upkeep folder, as the vault's 02-papers.
func readsFolder(t *testing.T) (folder, upkeep string) {
	t.Helper()
	top := t.TempDir()
	folder, upkeep = filepath.Join(top, "library", "openspec", "papers"), filepath.Join(top, "00-brain", "02-papers")
	for _, d := range []string{folder, upkeep} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	return folder, upkeep
}

func TestReadsFolderPoll(t *testing.T) {
	folder, upkeep := readsFolder(t)
	a := vaultFixture(t, folder, "a.md", testRead)
	vaultFixture(t, folder, "z.md", testRead)
	vaultFixture(t, folder, "deeper/collection.md", testRead)
	vaultFixture(t, upkeep, "note.md", testRead) // the upkeep folder holds no read
	vaultFixture(t, folder, "big.md", testRead+strings.Repeat("x", maxDoc))
	for i := range 51 {
		vaultFixture(t, folder, fmt.Sprintf("report-%02d.md", i), "no key")
	}
	out := vaultFixture(t, t.TempDir(), "outside.md", testRead)
	if err := os.Symlink(out, filepath.Join(folder, "link.md")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(a, filepath.Join(folder, "inside.md")); err != nil {
		t.Fatal(err)
	}
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep, Every: time.Hour})
	// A saved Zotero row allows both entry points to be checked with Zotero offline.
	e.mu.Lock()
	e.read = buildPapers(e.cfg, nil, []zotero.Item{{Key: "ABC"}}, nil, nil)
	e.mu.Unlock()
	s := e.State()
	if s.Reads != 53 || s.Folder != folder || s.Upkeep != upkeep || len(s.Unkeyed) != 50 || s.Unkeyed[0] != "report-00.md" || s.Unkeyed[49] != "report-49.md" || !strings.Contains(s.Problem, "could not read: 1") {
		t.Fatal(s)
	}
	p, err := e.Paper("ABC")
	if err != nil || p.Reads != 2 || p.Read.Path != "a.md" || p.Read.Citekey != "sample2026" || p.Watch != nil {
		t.Fatalf("%+v, %v", p, err)
	}
	list, _ := e.Items("", "")
	if len(list) != 1 || *list[0].Read != *p.Read {
		t.Fatal(list)
	}

	events, leave := e.Subscribe()
	defer leave()
	// Same size and mtime: keep the cached parse. Changing only the mtime must reread it.
	info, err := os.Stat(a)
	if err != nil {
		t.Fatal(err)
	}
	vaultFixture(t, folder, "a.md", strings.Replace(testRead, ": 7", ": 9", 1))
	if err := os.Chtimes(a, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	e.pollFolders()
	p, _ = e.Paper("ABC")
	if p.Read.AIScore != 7 || len(events) != 0 {
		t.Fatalf("unchanged signature: %+v (%d events)", p.Read, len(events))
	}
	later := info.ModTime().Add(time.Second)
	if err := os.Chtimes(a, later, later); err != nil {
		t.Fatal(err)
	}
	e.pollFolders()
	p, _ = e.Paper("ABC")
	if p.Read.AIScore != 9 {
		t.Fatal(p.Read)
	}
	var types []string
	for len(events) > 0 {
		types = append(types, (<-events).Name)
	}
	if !slices.Equal(types, []string{"papers.changed"}) {
		t.Fatal(types)
	}
	if err := os.Rename(a, filepath.Join(folder, "zz.md")); err != nil {
		t.Fatal(err)
	}
	e.pollFolders()
	p, _ = e.Paper("ABC")
	if p.Reads != 2 || p.Read.Path != "z.md" {
		t.Fatal(p)
	}

	// The venue watch record lies in the upkeep folder; one in the reads folder is not read.
	vaultFixture(t, folder, watchFile, `{"ABC":{"venue":"in the wrong folder"}}`)
	e.pollFolders()
	if p, _ = e.Paper("ABC"); p.Watch != nil {
		t.Fatalf("a watch record in the reads folder was read: %+v", p.Watch)
	}
	record := vaultFixture(t, upkeep, watchFile, `{"ABC":{"state":"published","venue":"CVPR","year":2026,"source":"s2","found_at":"2026-11-01","gone":true,"private":"ignored"}}`)
	e.pollFolders()
	p, _ = e.Paper("ABC")
	if w := p.Watch; w == nil || w.State != "published" || w.Venue != "CVPR" || string(w.Year) != "2026" || w.Source != "s2" || w.FoundAt != "2026-11-01" || !w.Gone {
		t.Fatal(w)
	}
	for _, bad := range []string{"{", `null`, `[]`} {
		vaultFixture(t, upkeep, watchFile, bad)
		e.pollFolders()
		p, _ = e.Paper("ABC")
		if p.Watch == nil || p.Watch.Venue != "CVPR" || !strings.Contains(e.State().Problem, "last good read") {
			t.Fatal(p, e.State())
		}
	}
	if err := os.Remove(record); err != nil {
		t.Fatal(err)
	}
	e.pollFolders()
	p, _ = e.Paper("ABC")
	if p.Watch != nil || strings.Contains(e.State().Problem, "venue watch") {
		t.Fatal(p, e.State())
	}
}

// The reads folder is read only as itself: a link in its place, or one missing, is said in
// problem and reads nothing; so is the upkeep folder.
func TestReadsFolderLinkIsNotRead(t *testing.T) {
	top := t.TempDir()
	vaultFixture(t, top, "private/private.md", testRead)
	if err := os.Symlink("private", filepath.Join(top, "papers")); err != nil {
		t.Fatal(err)
	}
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: filepath.Join(top, "papers"), Every: time.Hour})
	if s := e.State(); s.Reads != 0 || !strings.Contains(s.Problem, "the reads folder "+filepath.Join(top, "papers")+" cannot be read") {
		t.Fatal(s)
	}
	gone := testOpen(t, Config{VarDir: t.TempDir(), Folder: filepath.Join(top, "none"), Upkeep: filepath.Join(top, "no-upkeep"), Every: time.Hour})
	if s := gone.State(); s.Reads != 0 || !strings.Contains(s.Problem, "the reads folder "+filepath.Join(top, "none")+" is not there") ||
		!strings.Contains(s.Problem, "the upkeep folder "+filepath.Join(top, "no-upkeep")+" is not there") {
		t.Fatal(s)
	}
	// A reads folder made later (the project's first merge) is read at the next look.
	vaultFixture(t, top, "none/a.md", testRead)
	gone.pollFolders()
	if s := gone.State(); s.Reads != 1 || strings.Contains(s.Problem, "the reads folder") {
		t.Fatal(s)
	}
	if _, err := Open(Config{Folder: "papers"}); err == nil {
		t.Fatal("a reads folder named by a relative path was taken")
	}
	if _, err := Open(Config{Upkeep: "02-papers"}); err == nil {
		t.Fatal("an upkeep folder named by a relative path was taken")
	}
}

func TestFolderPollWithoutZotero(t *testing.T) {
	folder, _ := readsFolder(t)
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Every: 10 * time.Millisecond})
	events, leave := e.Subscribe()
	defer leave()
	vaultFixture(t, folder, "new.md", testRead)
	timeout := time.After(3 * time.Second)
	for {
		select {
		case msg := <-events:
			if msg.Name == "papers.changed" {
				state := msg.Data.(State)
				if state.Reads == 1 && state.State == "off" && state.CheckedAt == "" {
					return
				}
			}
		case <-timeout:
			t.Fatal("a read added on disk was not published with Zotero off", e.State())
		}
	}
}

func TestWatchSizeLimit(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	data := `{"ABC":{"venue":"at limit"}}`
	data += strings.Repeat(" ", maxDoc-len(data))
	vaultFixture(t, dir, watchFile, data)
	good := readWatch(root, nil, watchRecord{})
	if row := good.rows["ABC"]; good.problem != "" || row == nil || row.Venue != "at limit" {
		t.Fatal(good)
	}
	vaultFixture(t, dir, watchFile, data+" ")
	large := readWatch(root, nil, good)
	if large.rows["ABC"] != good.rows["ABC"] || !strings.Contains(large.problem, "2 MiB") || !strings.Contains(large.problem, "last good read") {
		t.Fatal(large)
	}
}

func TestWatchSkipsOnlyBadRows(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	const rows = `"n":{"year":2026},"s":{"year":"in press"},"z":{"year":null},"badgone":{"gone":"yes"},"badstate":{"state":3},"whole":{"year":2026.0},"badyear":{"year":2026.5}`
	for _, tc := range []struct{ extra, want string }{
		{"", "3 rows the service could not read: badgone, badstate, badyear"},
		{`,"other":null,"x":{"year":{}},"zz":[]`, "6 rows the service could not read: badgone, badstate, badyear, other, x"},
	} {
		vaultFixture(t, dir, watchFile, "{"+rows+tc.extra+"}")
		w := readWatch(root, nil, watchRecord{})
		if len(w.rows) != 4 || w.problem != "the venue watch record has "+tc.want {
			t.Fatal(w)
		}
		for key, year := range map[string]string{"whole": "2026.0", "n": "2026", "s": `"in press"`, "z": "null"} {
			if row := w.rows[key]; row == nil || string(row.Year) != year {
				t.Fatalf("%s: %+v", key, row)
			}
		}
	}
}

func TestUnreadableReadRetriedOnNextPoll(t *testing.T) {
	if os.Geteuid() <= 0 {
		t.Skip("root can read a mode-000 file, and Windows has no such mode")
	}
	folder, _ := readsFolder(t)
	const rel = "a.md"
	file := vaultFixture(t, folder, rel, testRead)
	st, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(file, 0); err != nil {
		t.Fatal(err)
	}
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Every: time.Hour})
	if s := e.State(); s.Reads != 0 || !strings.Contains(s.Problem, "could not read: 1 ("+rel+")") {
		t.Fatal(s)
	}
	if err := os.Chmod(file, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, st.ModTime(), st.ModTime()); err != nil {
		t.Fatal(err)
	}
	e.pollFolders()
	if s := e.State(); s.Reads != 1 || strings.Contains(s.Problem, "could not read") || len(e.docs.byKey["ABC"]) != 1 {
		t.Fatal(s)
	}
}

func TestFoldersSkipHiddenPaths(t *testing.T) {
	folder, upkeep := readsFolder(t)
	for _, rel := range []string{".obsidian/x.md", ".hidden.md"} {
		vaultFixture(t, folder, rel, testRead)
	}
	vaultFixture(t, upkeep, "anchors/.hidden.md", "---\nname: hidden\n---\n")
	e := testOpen(t, Config{VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep})
	if s := e.State(); s.Reads != 0 || len(s.Unkeyed) != 0 || s.Problem != "the papers service reads no Zotero: start it with --zotero-api http://127.0.0.1:23119/api/users/0" {
		t.Fatal(s)
	}
	if a := e.Anchors(); len(a) != 0 {
		t.Fatal(a)
	}
}

func TestRepeatedCoreComponents(t *testing.T) {
	text := strings.Replace(testRead, "## Core components", "## Core components\n\n- second\n\n## Core components", 1)
	_, r := parseRead("a.md", text)
	if r.CoreComponents != "" || r.Contents != "bad" {
		t.Fatal(r)
	}
}

func TestUnreadableReadPathsAreBounded(t *testing.T) {
	index := folderIndex{files: map[string]cachedRead{}}
	var files []docFile
	var names []string
	for i := range 21 {
		name := fmt.Sprintf("%02d.md", i)
		names = append(names, name)
		files = append(files, docFile{Path: name, Size: maxDoc + 1})
	}
	index.indexReads(nil, files, nil)
	want := "reads the service could not read: 21 (" + strings.Join(names[:20], ", ") + ", and 1 more)"
	if got := index.state(State{}).Problem; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestWatchGrowsAfterStat(t *testing.T) {
	dir := t.TempDir()
	vaultFixture(t, dir, watchFile, "{}")
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	f, err := os.OpenFile(filepath.Join(dir, watchFile), os.O_RDWR, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	got := readWatchUsing(root, nil, watchRecord{}, func(*os.Root) (io.ReadCloser, error) {
		if err := f.Truncate(2 * maxDoc); err != nil {
			t.Fatal(err)
		}
		return io.NopCloser(f), nil
	})
	n, err := f.Seek(0, io.SeekCurrent)
	if err != nil || n != maxDoc+1 || !strings.Contains(got.problem, "2 MiB") {
		t.Fatalf("read %d bytes, problem %q: %v", n, got.problem, err)
	}
}
