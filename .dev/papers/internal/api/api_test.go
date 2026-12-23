package api

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"cortexpapers/internal/events"
	"cortexpapers/internal/index"
)

// zoteroStandIn answers Zotero's local API with a small library: two collections (CV and its
// child Depth), and two papers, one with a PDF.
func zoteroStandIn(t *testing.T) (*httptest.Server, *atomic.Int64) {
	var version atomic.Int64
	version.Store(5)
	listings := map[string]string{
		"/api/users/0/collections": `[{"key":"CV000001","data":{"name":"CV","parentCollection":false}},
			{"key":"DEPTH001","data":{"name":"Depth","parentCollection":"CV000001"}}]`,
		"/api/users/0/items/top": `[{"key":"PRO00001","data":{"itemType":"preprint","title":"Depth Pro: Sharp Monocular Metric Depth","citationKey":"bochkovskii2025depth",
				"creators":[{"creatorType":"author","firstName":"Aleksei","lastName":"Bochkovskii"}],"date":"2025-04","archiveID":"arXiv:2410.02073",
				"url":"https://arxiv.org/abs/2410.02073","collections":["DEPTH001"],"dateAdded":"2025-05-01T10:00:00Z"}},
			{"key":"OLD00001","data":{"itemType":"journalArticle","title":"Stereo Matching","publicationTitle":"TPAMI","date":"2019",
				"creators":[{"creatorType":"author","name":"Lab"}],"collections":["CV000001"],"dateAdded":"2020-01-01T00:00:00Z"}}]`,
		"/api/users/0/items": `[{"key":"PDF00001","data":{"parentItem":"PRO00001","contentType":"application/pdf","linkMode":"imported_file","dateAdded":"2025-05-01T10:00:00Z"}}]`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Last-Modified-Version", strconv.FormatInt(version.Load(), 10))
		data, ok := listings[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		if r.URL.Query().Get("limit") == "1" {
			data = "[]"
		}
		var rows []json.RawMessage
		if err := json.Unmarshal([]byte(data), &rows); err != nil {
			t.Error(err)
		}
		w.Header().Set("Total-Results", strconv.Itoa(len(rows)))
		io.WriteString(w, data)
	}))
	t.Cleanup(srv.Close)
	return srv, &version
}

// read is the read of Depth Pro as the library project holds it, openspec/papers/<citekey>.md.
const read = `---
citekey: bochkovskii2025depth
item_key: PRO00001
attachment_key: PDF00001
pages: 12
---
# Depth Pro

## Core components

- depth head

## Contents

### Problem

Read.

## Paper state

%%
> status:: no read
> rate:: 0
> interesting_rate:: 0
> ai_score:: 8
> code_url:: https://github.com/apple/ml-depth-pro
> project_url:: https://example.org/depth-pro/
%%
`

type fixture struct {
	srv    *httptest.Server
	folder string // the reads folder
	upkeep string // the upkeep folder
	idx    *index.Index
}

// folders makes the reads folder and the upkeep folder as the workspace has them.
func folders(t *testing.T) (folder, upkeep string) {
	t.Helper()
	top := t.TempDir()
	folder, upkeep = filepath.Join(top, "01-projects", "library", "openspec", "papers"), filepath.Join(top, "00-brain", "02-papers")
	for _, d := range []string{folder, upkeep} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	return folder, upkeep
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	zot, _ := zoteroStandIn(t)
	folder, upkeep := folders(t)
	write(t, folder, "bochkovskii2025depth.md", read)
	write(t, upkeep, "library/venue-watch.json", `{"PRO00001":{"state":"published","venue":"ICLR","year":2025}}`)
	hub := &events.Hub{}
	idx, err := index.Open(index.Config{API: zot.URL + "/api/users/0", Exclude: []string{}, VarDir: t.TempDir(), Folder: folder, Upkeep: upkeep, Every: time.Hour, Emit: hub.Emit})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { idx.Close() })
	if s := idx.Refresh(t.Context()); s.State != "ok" {
		t.Fatal(s)
	}
	srv := httptest.NewServer((&Server{Index: idx, Events: hub, Version: "9.9.9", Ping: 50 * time.Millisecond}).Handler())
	t.Cleanup(srv.Close)
	return &fixture{srv, folder, upkeep, idx}
}

func write(t *testing.T, dir, rel, text string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
}

type answer struct {
	status int
	header http.Header
	body   []byte
}

func (f *fixture) do(t *testing.T, method, path string, body io.Reader, headers ...string) answer {
	t.Helper()
	req, err := http.NewRequest(method, f.srv.URL+path, body)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		if headers[i] == "Host" {
			req.Host = headers[i+1]
		} else {
			req.Header.Set(headers[i], headers[i+1])
		}
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return answer{resp.StatusCode, resp.Header, b}
}

func (a answer) decode(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(a.body, v); err != nil {
		t.Fatalf("%d %s: %v", a.status, a.body, err)
	}
}

func (a answer) refusal(t *testing.T, status int, code, words string) {
	t.Helper()
	var e struct {
		Error struct{ Code, Message string }
	}
	a.decode(t, &e)
	if a.status != status || e.Error.Code != code || !strings.Contains(e.Error.Message, words) {
		t.Fatalf("want %d %s %q, got %d %s", status, code, words, a.status, a.body)
	}
}

func TestTheGuards(t *testing.T) {
	f := newFixture(t)
	f.do(t, "GET", "/v1/papers", nil, "Host", "papers.example").refusal(t, 421, "invalid", "loopback address only")
	f.do(t, "GET", "/v1/papers", nil, "Host", "127.0.0.2.example:46601").refusal(t, 421, "invalid", "loopback")
	for _, origin := range []string{"http://evil.example", "https://127.0.0.1:46600", "null", "http://127.0.0.1.evil.example"} {
		f.do(t, "GET", "/v1/papers", nil, "Origin", origin).refusal(t, 403, "invalid", "pages of this machine only")
	}
	for _, origin := range []string{"http://127.0.0.1:46600", "http://localhost:46600", "http://[::1]:46600"} {
		if a := f.do(t, "GET", "/v1/papers", nil, "Origin", origin); a.status != 200 {
			t.Fatalf("%s: %d %s", origin, a.status, a.body)
		}
	}
	if a := f.do(t, "GET", "/v1/papers", nil, "Host", "localhost:46601"); a.status != 200 || a.header.Get(VersionHeader) != "9.9.9" {
		t.Fatalf("%d %v", a.status, a.header)
	}
	if a := f.do(t, "GET", "/v1/papers", nil, "Host", "papers.example"); a.header.Get(VersionHeader) != "9.9.9" {
		t.Fatal("a refusal names no version")
	}
	big := strings.NewReader("{" + strings.Repeat(" ", MaxBody) + "}")
	f.do(t, "POST", "/v1/papers/refresh", big, "Content-Type", "application/json").refusal(t, 413, "invalid", "at most 8 MiB")
	f.do(t, "POST", "/v1/papers/refresh", strings.NewReader(`{"force":true}`), "Content-Type", "application/json").refusal(t, 400, "invalid", `unknown field "force"`)
	f.do(t, "POST", "/v1/papers/refresh", strings.NewReader(`{}`), "Content-Type", "text/plain").refusal(t, 400, "invalid", "send application/json")
	f.do(t, "POST", "/v1/papers/refresh", strings.NewReader(`{} {}`), "Content-Type", "application/json").refusal(t, 400, "invalid", "exactly one JSON object")
	if a := f.do(t, "POST", "/v1/papers/refresh", strings.NewReader(`{}`), "Content-Type", "application/json"); a.status != 200 {
		t.Fatalf("an empty object: %d %s", a.status, a.body)
	}
}

func TestStrictBodyChunked(t *testing.T) {
	// A body sent without its length is bounded by the reader, not by the header.
	f := newFixture(t)
	pr, pw := io.Pipe()
	go func() {
		pw.Write([]byte("{"))
		for range MaxBody / 4096 {
			pw.Write([]byte(strings.Repeat(" ", 4096)))
		}
		pw.Write([]byte(" }"))
		pw.Close()
	}()
	f.do(t, "POST", "/v1/papers/refresh", pr, "Content-Type", "application/json").refusal(t, 413, "invalid", "at most 8 MiB")
}

func TestTheIndexRoutes(t *testing.T) {
	f := newFixture(t)
	var s index.State
	f.do(t, "GET", "/v1/papers", nil).decode(t, &s)
	if s.State != "ok" || s.Folder != f.folder || s.Upkeep != f.upkeep || s.Items != 2 || s.Collections != 2 || s.Reads != 1 || s.Version != 5 {
		t.Fatalf("%+v", s)
	}
	var collections []index.Collection
	f.do(t, "GET", "/v1/papers/collections", nil).decode(t, &collections)
	if len(collections) != 2 || collections[0].Path != "CV" || collections[0].Total != 2 || collections[1].Path != "CV/Depth" || collections[1].Items != 1 {
		t.Fatalf("%+v", collections)
	}
	var items []index.LibraryPaper
	f.do(t, "GET", "/v1/papers/items", nil).decode(t, &items)
	if len(items) != 2 || items[0].Key != "PRO00001" || items[1].Key != "OLD00001" {
		t.Fatalf("newest added first: %+v", items)
	}
	items = nil
	f.do(t, "GET", "/v1/papers/items?collection=CV000001&q=bochkov", nil).decode(t, &items)
	if len(items) != 1 || items[0].Key != "PRO00001" {
		t.Fatalf("a collection holds its descendants' papers, q an author: %+v", items)
	}
	items = nil
	f.do(t, "GET", "/v1/papers/items?collection=DEPTH001&q=tpami", nil).decode(t, &items)
	if len(items) != 0 {
		t.Fatalf("%+v", items)
	}
	f.do(t, "GET", "/v1/papers/items?collection=GONE0001", nil).refusal(t, 404, "not_found", "no collection GONE0001")
	var p index.LibraryPaper
	f.do(t, "GET", "/v1/papers/items/PRO00001", nil).decode(t, &p)
	if p.PDF != "PDF00001" || p.Arxiv != "2410.02073" || p.Reads != 1 || p.Read == nil || p.Read.Path != "bochkovskii2025depth.md" ||
		p.Read.Citekey != "bochkovskii2025depth" || p.Read.AIScore != 8 || p.Read.Contents != "filled" || p.Read.CodeURL != "https://github.com/apple/ml-depth-pro" ||
		p.Read.ProjectURL != "https://example.org/depth-pro/" || p.Read.CoreComponents != "- depth head" || p.Watch == nil || p.Watch.Venue != "ICLR" {
		t.Fatalf("%+v %+v %+v", p, p.Read, p.Watch)
	}
	// The answer names the read as the page reads it: read, reads, and no field of a vault note.
	var raw map[string]json.RawMessage
	f.do(t, "GET", "/v1/papers/items/PRO00001", nil).decode(t, &raw)
	for _, gone := range []string{"note", "notes"} {
		if _, ok := raw[gone]; ok {
			t.Fatalf("the paper still answers %q: %s", gone, raw[gone])
		}
	}
	if string(raw["reads"]) != "1" || !strings.Contains(string(raw["read"]), `"citekey":"bochkovskii2025depth"`) ||
		!strings.Contains(string(raw["read"]), `"code_url":"https://github.com/apple/ml-depth-pro","project_url":"https://example.org/depth-pro/"`) {
		t.Fatalf("the paper's read: %s %s", raw["reads"], raw["read"])
	}
	f.do(t, "GET", "/v1/papers/items/NOPE0001", nil).refusal(t, 404, "not_found", "no paper NOPE0001")
	// Master's mark: every paper has one, the page sets it, and nothing but the three words is taken.
	if string(raw["status"]) != `"no read"` {
		t.Fatalf("a paper master said nothing of: %s", raw["status"])
	}
	var marked index.LibraryPaper
	f.do(t, "POST", "/v1/papers/items/PRO00001/status", strings.NewReader(`{"status":"finished"}`), "Content-Type", "application/json").decode(t, &marked)
	if marked.Status != "finished" || marked.Key != "PRO00001" || marked.Read == nil {
		t.Fatalf("%+v", marked)
	}
	f.do(t, "POST", "/v1/papers/items/PRO00001/status", strings.NewReader(`{"status":"read"}`), "Content-Type", "application/json").refusal(t, 400, "invalid", "status is one of: no read, reading, finished")
	f.do(t, "POST", "/v1/papers/items/NOPE0001/status", strings.NewReader(`{"status":"reading"}`), "Content-Type", "application/json").refusal(t, 404, "not_found", "no paper NOPE0001")
	// With its note in the vault, the note says it, and a press writes the note's own line.
	if string(raw["vault_note"]) != "null" || string(raw["rate"]) != "0" || string(raw["interesting_rate"]) != "0" {
		t.Fatalf("a paper with no note: %s %s %s", raw["vault_note"], raw["rate"], raw["interesting_rate"])
	}
	note := "---\nzotero_item_key: \"PRO00001\"\n---\n%% begin paper_state %%\n\n%%\n> status:: reading\n> rate:: 0\n> interesting_rate:: 0\n> ai_score:: 0\n> code_url:: None\n> project_url:: https://example.org/note-page/\n%%\n\n%% end paper_state %%\n"
	write(t, f.upkeep, "[ICLR - 2025]Depth Pro.md", note)
	press := func(body string) answer {
		return f.do(t, "POST", "/v1/papers/items/PRO00001/status", strings.NewReader(body), "Content-Type", "application/json")
	}
	press(`{"rate":9,"was":"0"}`).decode(t, &marked)
	if marked.Rate != 9 || marked.Status != "reading" || marked.Note == nil || marked.Note.Path != "[ICLR - 2025]Depth Pro.md" ||
		marked.Note.ProjectURL != "https://example.org/note-page/" {
		t.Fatalf("%+v %+v", marked.Own, marked.Note)
	}
	press(`{"interesting_rate":7}`).decode(t, &marked)
	press(`{"status":"no read","was":"finished"}`).refusal(t, 409, "changed", "its status is reading now")
	press(`{"rate":11}`).refusal(t, 400, "invalid", "rate is a whole number from 0 to 10")
	for _, body := range []string{`{}`, `{"was":"0"}`, `{"status":"reading","rate":1}`} {
		press(body).refusal(t, 400, "invalid", "a press sets one of: status, rate, interesting_rate")
	}
	press(`{"ai_score":9}`).refusal(t, 400, "invalid", "ai_score")
	if got, _ := os.ReadFile(filepath.Join(f.upkeep, "[ICLR - 2025]Depth Pro.md")); string(got) != strings.NewReplacer("> rate:: 0", "> rate:: 9", "interesting_rate:: 0", "interesting_rate:: 7").Replace(note) {
		t.Fatalf("the note is now:\n%s", got)
	}
	var after index.State
	f.do(t, "POST", "/v1/papers/refresh", nil).decode(t, &after)
	if after.State != "ok" || after.CheckedAt == "" {
		t.Fatalf("%+v", after)
	}
	a := f.do(t, "POST", "/v1/papers/items", nil)
	a.refusal(t, 405, "invalid", "POST is not taken here: GET")
	if a.header.Get("Allow") != "GET" {
		t.Fatal(a.header)
	}
	f.do(t, "GET", "/v1/papers/nothing", nil).refusal(t, 404, "not_found", "no route GET /v1/papers/nothing")
	f.do(t, "GET", "/v1/projects", nil).refusal(t, 404, "not_found", "no route")
	if a := f.do(t, "HEAD", "/v1/papers", nil); a.status != 200 || len(a.body) != 0 {
		t.Fatalf("HEAD: %d %q", a.status, a.body)
	}
}

func TestTheStream(t *testing.T) {
	f := newFixture(t)
	req, _ := http.NewRequestWithContext(t.Context(), "GET", f.srv.URL+"/v1/papers/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatal(resp.Status, resp.Header)
	}
	lines := make(chan string, 64)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	next := func(prefix string) string {
		t.Helper()
		deadline := time.After(5 * time.Second)
		for {
			select {
			case l, ok := <-lines:
				if !ok {
					t.Fatalf("the stream ended before %q", prefix)
				}
				if strings.HasPrefix(l, prefix) {
					return l
				}
			case <-deadline:
				t.Fatalf("no %q within 5 s", prefix)
			}
		}
	}
	next("event: hello")
	if l := next("data: "); l != `data: {"version":"9.9.9"}` {
		t.Fatal(l)
	}
	next(": ping")
	write(t, f.folder, "second.md", "---\nitem_key: OLD00001\n---\n")
	f.do(t, "POST", "/v1/papers/refresh", nil)
	next("event: papers.changed")
	var s index.State
	if err := json.Unmarshal([]byte(strings.TrimPrefix(next("data: "), "data: ")), &s); err != nil || s.Reads != 2 {
		t.Fatalf("%+v %v", s, err)
	}
}
