package index

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"cortexpapers/internal/zotero"
)

const zoteroCollections = `[
{"key":"child","data":{"name":"depth","parentCollection":"cv"}},
{"key":"cv","data":{"name":"CV","parentCollection":false}},
{"key":"other","data":{"name":"other","parentCollection":"cv"}},
{"key":"refs","data":{"name":"refs","parentCollection":"other"}},
{"key":"keep","data":{"name":"other","parentCollection":false}}]`

const zoteroItems = `[
{"key":"a","data":{"itemType":"book","collections":["cv","child","child"]}},
{"key":"b","data":{"itemType":"book","collections":["child","refs"]}},
{"key":"c","data":{"itemType":"book","collections":["refs"]}},
{"key":"d","data":{"itemType":"book","collections":[]}},
{"key":"e","data":{"itemType":"note","collections":["cv"]}}]`

func TestZoteroSubtreeCounts(t *testing.T) {
	var collections []zotero.Collection
	var items []zotero.Item
	if err := json.Unmarshal([]byte(zoteroCollections), &collections); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(zoteroItems), &items); err != nil {
		t.Fatal(err)
	}
	idx := buildPapers(Config{Exclude: []string{"CV/other"}}, collections, items, nil, nil)
	if len(idx.Collections) != 3 || idx.Collections["keep"].Path != "other" || len(idx.Items) != 3 ||
		idx.Collections["cv"].Items != 1 || idx.Collections["cv"].Total != 2 || idx.Collections["child"].Items != 2 || idx.Collections["child"].Total != 2 ||
		!slices.Equal(idx.Items["b"].Collections, []string{"child"}) || !slices.Equal(idx.Items["a"].Collections, []string{"cv", "child"}) || idx.Items["d"].Collections == nil {
		t.Fatalf("index: %+v", idx)
	}
}

func TestZoteroFailedReadKeepsWholeIndex(t *testing.T) {
	var version atomic.Int64
	version.Store(1)
	var fail atomic.Bool
	var reads atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected method %s", r.Method)
		}
		w.Header().Set("Last-Modified-Version", strconv.FormatInt(version.Load(), 10))
		var data string
		switch r.URL.Path {
		case "/items/top":
			if r.URL.Query().Get("limit") == "1" {
				data = "[]"
				break
			}
			data = zoteroItems
			if version.Load() > 1 {
				data = "[]"
			}
		case "/collections":
			data = zoteroCollections
			reads.Add(1)
		case "/items":
			if fail.Load() {
				http.Error(w, "unavailable", 503)
				return
			}
			data = "[]"
		default:
			t.Errorf("unexpected Zotero path %s", r.URL.Path)
			http.NotFound(w, r)
			return
		}
		var rows []json.RawMessage
		if err := json.Unmarshal([]byte(data), &rows); err != nil {
			t.Error(err)
		}
		w.Header().Set("Total-Results", strconv.Itoa(len(rows)))
		_, _ = w.Write([]byte(data))
	}))
	defer srv.Close()
	cfg := Config{VarDir: t.TempDir(), API: srv.URL, Exclude: []string{"CV/other"}}
	e := testOpen(t, cfg)
	before := e.Refresh(t.Context())
	if before.State != "ok" || before.Version != 1 || before.Items != 3 {
		t.Fatal(before)
	}
	events, leave := e.Subscribe()
	defer leave()
	count := reads.Load()
	before = e.Refresh(t.Context())
	if before.State != "ok" || reads.Load() != count+1 {
		t.Fatalf("explicit refresh: %+v, reads %d", before, reads.Load())
	}
	select {
	case msg := <-events:
		t.Fatalf("unchanged read sent %+v", msg)
	default:
	}
	cache := filepath.Join(cfg.VarDir, "papers.json")
	oldBytes, err := os.ReadFile(cache)
	if err != nil {
		t.Fatal(err)
	}
	oldItems, _ := e.Items("", "")
	fail.Store(true)
	version.Store(2)
	stale := e.Refresh(t.Context())
	if stale.State != "stale" || stale.Version != 1 || stale.ReadAt != before.ReadAt || stale.Items != 3 {
		t.Fatal(stale)
	}
	newBytes, err := os.ReadFile(cache)
	newItems, _ := e.Items("", "")
	if err != nil || !bytes.Equal(oldBytes, newBytes) || !reflect.DeepEqual(oldItems, newItems) {
		t.Fatalf("partial read replaced saved index: %v", err)
	}
	select {
	case msg := <-events:
		if msg.Name != "papers.changed" || msg.Data.(State).State != "stale" {
			t.Fatal(msg)
		}
	default:
		t.Fatal("missing stale event")
	}
	fail.Store(false)
	if got := e.Refresh(t.Context()); got.Version != 2 || got.Items != 0 || got.State != "ok" {
		t.Fatal(got)
	}
}

func TestPaperPDFSelection(t *testing.T) {
	attachment := func(key, mode, contentType, added string) zotero.Attachment {
		a := zotero.Attachment{Key: key}
		a.Data.ParentItem, a.Data.LinkMode, a.Data.ContentType, a.Data.DateAdded = "P", mode, contentType, added
		return a
	}
	const pdf = "application/pdf"
	const first = "2024-01-01T09:00:00Z"
	const later = "2024-01-01T09:00:00.001Z"
	a := attachment("Z0000001", "imported_url", pdf, first)
	b := attachment("B0000002", "linked_file", pdf, "2024-01-01T10:00:00+01:00")
	c := attachment("A0000003", "imported_file", pdf, later)
	for _, tc := range []struct {
		name string
		rows []zotero.Attachment
		want string
	}{
		{"imported file", []zotero.Attachment{c}, c.Key},
		{"imported URL", []zotero.Attachment{a}, a.Key},
		{"linked file", []zotero.Attachment{b}, b.Key},
		{"date then key", []zotero.Attachment{c, a, b}, b.Key},
		{"ignore ineligible children", []zotero.Attachment{
			attachment("A0000000", "linked_url", pdf, first),
			attachment("A0000001", "imported_file", "text/html", first),
			attachment("A0000002", "other", pdf, first),
			attachment("bad/key1", "imported_file", pdf, first),
			attachment("SHORT", "linked_file", pdf, first),
			c}, c.Key},
		{"none", nil, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			idx := buildPapers(Config{}, nil, []zotero.Item{{Key: "P"}}, tc.rows, nil)
			if got := idx.Items["P"].PDF; got != tc.want {
				t.Fatalf("PDF key %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPapersSavedIndexSettings(t *testing.T) {
	cfg := Config{VarDir: t.TempDir(), API: "http://localhost/api", Exclude: []string{"hidden"}}
	idx := buildPapers(cfg, nil, []zotero.Item{{Key: "P"}}, nil, nil)
	idx.ReadAt = time.Now().UTC().Format(timeLayout)
	if err := idx.save(cfg.VarDir); err != nil {
		t.Fatal(err)
	}
	var saved Read
	raw, err := os.ReadFile(filepath.Join(cfg.VarDir, "papers.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &saved); err != nil || !saved.usable(cfg) {
		t.Fatalf("saved index: %v, %s", err, raw)
	}
	other := cfg
	other.API += "/other"
	if saved.usable(other) {
		t.Fatal("accepted a saved index from a different API")
	}
	other = cfg
	other.Exclude = []string{"other"}
	if saved.usable(other) {
		t.Fatal("accepted a saved index with different exclusions")
	}
	p := saved.Items["P"]
	p.PDF = "bad/key1"
	saved.Items["P"] = p
	if saved.usable(cfg) {
		t.Fatal("accepted an invalid saved PDF key")
	}
}

func TestPapersRepairRows(t *testing.T) {
	var collections []zotero.Collection
	var items []zotero.Item
	if err := json.Unmarshal([]byte(zoteroCollections), &collections); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(zoteroItems), &items); err != nil {
		t.Fatal(err)
	}
	collection := func(key, name, parent string) zotero.Collection {
		c := zotero.Collection{Key: key}
		c.Data.Name, c.Data.ParentCollection = name, new(zotero.Parent(parent))
		return c
	}
	paper := func(key string, filed ...string) zotero.Item {
		p := zotero.Item{Key: key}
		p.Data.ItemType, p.Data.Collections = "book", filed
		return p
	}
	cfg := Config{Exclude: []string{"CV/other", "Hidden"}}
	base := buildPapers(cfg, collections, items, nil, nil)
	for _, tc := range []struct {
		name        string
		collections []zotero.Collection
		items       []zotero.Item
		attachments []zotero.Attachment
		wantProblem string
		paths       map[string]string
		unfiled     bool
	}{
		{name: "missing filing", items: []zotero.Item{paper("loose", "gone", "gone2"), paper("hidden", "gone", "refs")},
			wantProblem: "1 paper is filed in a collection Zotero does not list, and its unlisted filing is ignored", unfiled: true},
		{name: "missing parent", collections: []zotero.Collection{collection("orphan", "Orphan", "gone"), collection("leaf", "Leaf", "orphan"),
			collection("hidden", "Hidden", "gone"), collection("secret", "Secret", "hidden")},
			wantProblem: "2 collections lie under one Zotero does not list, and are shown at the top", paths: map[string]string{"orphan": "Orphan", "leaf": "Orphan/Leaf"}},
		{name: "parent ring", collections: []zotero.Collection{collection("z", "Z", "m"), collection("m", "M", "q"), collection("q", "Q", "z"), collection("a", "A", "q")},
			wantProblem: "1 ring of collection parents is opened at its smallest key", paths: map[string]string{"m": "M", "z": "M/Z", "q": "M/Z/Q", "a": "M/Z/Q/A"}},
		{name: "missing and duplicate keys", collections: []zotero.Collection{collection("cv", "Wrong", ""), collection("", "Empty", "")},
			items: []zotero.Item{paper("a"), paper("c"), paper("e"), paper("")}, attachments: []zotero.Attachment{{Key: "A"}, {Key: "A"}, {}},
			wantProblem: "8 rows with no key or a key already taken are left out"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			idx := buildPapers(cfg, append(slices.Clone(collections), tc.collections...), append(slices.Clone(items), tc.items...), tc.attachments, nil)
			if idx.Problem != tc.wantProblem || len(idx.Collections) != len(base.Collections)+len(tc.paths) {
				t.Fatalf("collections: %+v, problem: %q", idx.Collections, idx.Problem)
			}
			wantItems := maps.Clone(base.Items)
			if tc.unfiled {
				p, _ := paper("loose").Paper()
				p.Collections = []string{}
				wantItems[p.Key] = Paper{Paper: p}
			}
			if !reflect.DeepEqual(idx.Items, wantItems) {
				t.Fatalf("papers: %+v, want %+v", idx.Items, wantItems)
			}
			for k, c := range base.Collections {
				if got := idx.Collections[k]; got != c {
					t.Errorf("existing collection: %+v, want %+v", got, c)
				}
			}
			for k, path := range tc.paths {
				c := idx.Collections[k]
				if c.Path != path || (c.Parent == "") != (path == c.Name) {
					t.Errorf("collection %s: %+v, want path %s", k, c, path)
				}
			}
			idx.ReadAt = time.Now().UTC().Format(timeLayout)
			if !idx.usable(cfg) {
				t.Fatal("repaired index cannot be reloaded")
			}
		})
	}
}

type papersTransport func(*http.Request) (*http.Response, error)

func (f papersTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func papersResponse(version, total, status int, body string) *http.Response {
	w := httptest.NewRecorder()
	w.Header().Set("Last-Modified-Version", strconv.Itoa(version))
	w.Header().Set("Total-Results", strconv.Itoa(total))
	w.WriteHeader(status)
	_, _ = w.WriteString(body)
	return w.Result()
}

// papersTestEngine makes an index that reads Zotero through transport and has looked at
// nothing yet, with no timer: each test drives its looks itself.
func papersTestEngine(t *testing.T, transport papersTransport) *Index {
	t.Helper()
	cfg, h := withHub(Config{VarDir: t.TempDir(), Exclude: []string{}, API: "http://localhost/api", HTTP: &http.Client{Transport: transport}})
	e := register(newIndex(cfg), h)
	t.Cleanup(func() { e.Close() })
	return e
}

func readPapersTestFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestPapersOffTick(t *testing.T) {
	log := NewRunLog(t.TempDir())
	defer log.Close()
	cfg, h := withHub(Config{VarDir: t.TempDir(), Log: log.Log})
	e := register(newIndex(cfg), h)
	defer e.Close()
	e.openPapers()
	var requests atomic.Int64
	e.client = zotero.Client{Base: "http://localhost/api", HTTP: &http.Client{Transport: papersTransport(func(*http.Request) (*http.Response, error) {
		requests.Add(1)
		return papersResponse(1, 0, 200, "[]"), nil
	})}}
	before := e.State()
	if before.State != "off" || before.CheckedAt != "" || before.Problem != "the papers service reads no Zotero: start it with --zotero-api http://127.0.0.1:23119/api/users/0" {
		t.Fatal(before)
	}
	logPath := log.State().File
	logBefore := readPapersTestFile(t, logPath)
	events, leave := e.Subscribe()
	defer leave()
	e.tick()
	e.mu.Lock()
	look := e.look
	e.mu.Unlock()
	if look != nil {
		<-look.done
	}
	if got := e.State(); !reflect.DeepEqual(got, before) || requests.Load() != 0 || !e.lastLook.IsZero() {
		t.Fatalf("after tick: %+v, requests %d, last look %v", got, requests.Load(), e.lastLook)
	}
	if _, err := os.Stat(filepath.Join(e.cfg.VarDir, "papers.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("cache after disabled tick: %v", err)
	}
	if len(events) != 0 || !bytes.Equal(readPapersTestFile(t, logPath), logBefore) {
		t.Fatal("disabled tick produced an event or log line")
	}
}

func TestPapersCloseWaitsForLook(t *testing.T) {
	e := newIndex(Config{VarDir: t.TempDir()})
	asked, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	t.Cleanup(unblock)
	e.cfg.API = "http://localhost/api"
	e.client = zotero.Client{Base: e.cfg.API, HTTP: &http.Client{Transport: papersTransport(func(r *http.Request) (*http.Response, error) {
		close(asked)
		<-release
		return nil, r.Context().Err()
	})}}
	e.tick()
	<-asked
	closed := make(chan error, 1)
	go func() { closed <- e.Close() }()
	<-e.ctx.Done()
	select {
	case err := <-closed:
		t.Fatalf("Close returned while the look was held: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	unblock()
	if err := <-closed; err != nil {
		t.Fatal(err)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.look != nil {
		t.Fatal("Close returned with a look still active")
	}
}

// Each entry is a single page returned by the in-memory transport.
type papersPages map[string][]string

func (pages papersPages) respond(r *http.Request) (*http.Response, error) {
	rows := pages[r.URL.Path]
	return papersResponse(1, len(rows), 200, "["+strings.Join(rows, ",")+"]"), nil
}

func TestPapersRefreshUnreadableRows(t *testing.T) {
	const problem = "1 row could not be read and is left out"
	const goodPaper = `{"key":"good","data":{"title":"Good paper","collections":[]}}`
	const goodPDF = `{"key":"GOODPDF1","data":{"parentItem":"good","contentType":"application/pdf","linkMode":"imported_file"}}`
	for _, tc := range []struct {
		name, listing, row, problem string
	}{
		{"title", "/api/items/top", `{"key":"private","data":{"title":123,"collections":[]}}`, problem},
		{"date", "/api/items/top", `{"key":"private","data":{"date":123,"collections":[]}}`, problem},
		{"collections string", "/api/items/top", `{"key":"private","data":{"title":"Hidden paper","collections":"hidden"}}`, problem},
		{"collections object", "/api/items/top", `{"key":"private","data":{"collections":{}}}`, problem},
		{"collections null", "/api/items/top", `{"key":"private","data":{"collections":null}}`, problem},
		{"collections absent", "/api/items/top", `{"key":"private","data":{}}`, problem},
		{"standalone attachment without collections", "/api/items/top", `{"key":"private","data":{"itemType":"attachment"}}`, problem},
		{"null filing", "/api/items/top", `{"key":"private","data":{"collections":[null]}}`, problem},
		{"empty filing", "/api/items/top", `{"key":"private","data":{"collections":[""]}}`, problem},
		{"data null", "/api/items/top", `{"key":"private","data":null}`, problem},
		{"key absent", "/api/items/top", `{"data":{"collections":[]}}`, "1 row with no key or a key already taken is left out"},
		{"version", "/api/items/top", `{"key":"private","version":"1","data":{"collections":[]}}`, problem},
		{"meta", "/api/items/top", `{"key":"private","meta":[],"data":{"collections":[]}}`, problem},
		{"contentType", "/api/items", `{"key":"PRIVATE1","data":{"parentItem":"good","contentType":1}}`, problem},
		{"parentItem true", "/api/items", `{"key":"PRIVATE1","data":{"parentItem":true,"contentType":"application/pdf"}}`, problem},
		{"parentItem false", "/api/items", `{"key":"PRIVATE1","data":{"parentItem":false,"contentType":"application/pdf","linkMode":"imported_file"}}`, ""},
		{"parentItem absent", "/api/items", `{"key":"PRIVATE1","data":{"contentType":"application/pdf","linkMode":"imported_file"}}`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pages := papersPages{
				"/api/collections": {`{"key":"hidden","data":{"name":"00-project","parentCollection":false}}`},
				"/api/items/top":   {goodPaper},
				"/api/items":       {goodPDF},
			}
			pages[tc.listing] = append(pages[tc.listing], tc.row)
			e := papersTestEngine(t, pages.respond)
			e.cfg.Exclude = []string{"00-project"}
			log := NewRunLog(t.TempDir())
			defer log.Close()
			e.cfg.Log = log.Log
			s := e.Refresh(t.Context())
			want := tc.problem
			if want == problem {
				var row struct{ Key string }
				if err := json.Unmarshal([]byte(tc.row), &row); err != nil {
					t.Fatal(err)
				}
				want += fmt.Sprintf(": %q", row.Key)
			}
			if s.State != "ok" || s.Problem != want || s.Items != 1 || s.Collections != 0 {
				t.Fatal(s)
			}
			items, err := e.Items("", "")
			if err != nil || len(items) != 1 || items[0].Key != "good" || items[0].Title != "Good paper" || items[0].PDF != "GOODPDF1" {
				t.Fatalf("items %v, err %v", items, err)
			}
			if _, err := e.Paper("private"); err == nil {
				t.Fatal("unreadable paper was returned by key")
			}
			if items[0].Collections == nil || len(items[0].Collections) != 0 {
				t.Fatalf("unfiled paper collections: %#v", items[0].Collections)
			}
			var saved Read
			cache := readPapersTestFile(t, filepath.Join(e.cfg.VarDir, "papers.json"))
			index := *e.snapshotRead()
			index.omitted = ""
			if err := json.Unmarshal(cache, &saved); err != nil || !saved.usable(e.cfg) || !reflect.DeepEqual(saved, index) {
				t.Fatalf("saved read differs from the published index or cannot be used: %v", err)
			}
			written := readPapersTestFile(t, log.State().File)
			for _, secret := range []string{"private", "PRIVATE1", "Hidden paper"} {
				if bytes.Contains(written, []byte(secret)) || bytes.Contains(cache, []byte(secret)) {
					t.Fatalf("omitted row reached the log or saved index")
				}
			}
		})
	}
}

func TestPapersUnreadableRowsAcrossListings(t *testing.T) {
	const good = `{"key":"good","data":{"collections":[]}}`
	const bad = `{"key":"private","version":"wrong","data":{"collections":[]}}`
	pages := papersPages{
		"/api/items/top": {good, good, bad},
		"/api/items":     {`{"key":"GOODPDF1","data":{"parentItem":false,"contentType":"application/pdf","linkMode":"imported_file"}}`, bad},
	}
	e := papersTestEngine(t, pages.respond)
	s := e.Refresh(t.Context())
	const problem = `1 row with no key or a key already taken is left out; 2 rows could not be read and are left out: "private", "private"`
	if s.State != "ok" || s.Problem != problem {
		t.Fatal(s)
	}
	if p, err := e.Paper("good"); err != nil || p.PDF != "" {
		t.Fatalf("paper with no PDF child: %+v, err %v", p, err)
	}
	cachePath := filepath.Join(e.cfg.VarDir, "papers.json")
	before := readPapersTestFile(t, cachePath)
	for _, path := range []string{"/api/items/top", "/api/items"} {
		rows := pages[path]
		pages[path] = []string{bad}
		stale := e.Refresh(t.Context())
		want := "Zotero answered, but its library could not be read (GET " + path + ": could not read the listing): the library is shown as of " + s.ReadAt + "; " + problem
		if stale.State != "stale" || stale.Problem != want || stale.Items != 1 || !bytes.Equal(before, readPapersTestFile(t, cachePath)) {
			t.Fatalf("after an unreadable %s listing: %+v", path, stale)
		}
		pages[path] = rows
	}
}

func TestPapersUnreadableItemListingKeepsSavedRead(t *testing.T) {
	for _, tc := range []struct {
		name, page string
		total      int
	}{
		{"all missing collections", `[{"key":"other","data":{"itemType":"book"}},{"key":"note","data":{"itemType":"note"}}]`, 2},
		{"null page", "null", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page, total := `[{"key":"good","data":{"collections":[]}}]`, 1
			e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
				if r.URL.Path == "/api/items/top" && r.URL.Query().Has("start") {
					return papersResponse(1, total, 200, page), nil
				}
				return papersResponse(1, 0, 200, "[]"), nil
			})
			first := e.Refresh(t.Context())
			items, err := e.Items("", "")
			if first.State != "ok" || err != nil || len(items) != 1 || items[0].Key != "good" {
				t.Fatal(first, items, err)
			}
			cache := filepath.Join(e.cfg.VarDir, "papers.json")
			before := readPapersTestFile(t, cache)
			page, total = tc.page, tc.total
			stale := e.Refresh(t.Context())
			got, err := e.Items("", "")
			if stale.State != "stale" || stale.ReadAt != first.ReadAt || err != nil || !reflect.DeepEqual(items, got) ||
				!bytes.Equal(before, readPapersTestFile(t, cache)) {
				t.Fatalf("failed read changed the saved library: state %+v, papers %v, err %v", stale, got, err)
			}
		})
	}
}

func TestPapersUnreadableCollectionKeepsExcludedSubtreePrivate(t *testing.T) {
	const hidden = `{"key":"hidden","data":{"name":"00-project","parentCollection":false}}`
	for _, tc := range []struct {
		name, row string
		index     int
	}{
		{"parent null", `{"key":"hidden","data":{"name":"00-project","parentCollection":null}}`, 0},
		{"parent empty", `{"key":"hidden","data":{"name":"00-project","parentCollection":""}}`, 0},
		{"parent true", `{"key":"hidden","data":{"name":"00-project","parentCollection":true}}`, 0},
		{"parent absent", `{"key":"hidden","data":{"name":"00-project"}}`, 0},
		{"name number", `{"key":"hidden","data":{"name":123,"parentCollection":false}}`, 0},
		{"name null", `{"key":"hidden","data":{"name":null,"parentCollection":false}}`, 0},
		{"name absent", `{"key":"hidden","data":{"parentCollection":false}}`, 0},
		{"name empty", `{"key":"hidden","data":{"name":"","parentCollection":false}}`, 0},
		{"data null", `{"key":"hidden","data":null}`, 0},
		{"data absent", `{"key":"hidden"}`, 0},
		{"key null", `{"key":null,"data":{"name":"00-project","parentCollection":false}}`, 0},
		{"key absent", `{"data":{"name":"00-project","parentCollection":false}}`, 0},
		{"key empty", `{"key":"","data":{"name":"00-project","parentCollection":false}}`, 0},
		{"empty row", `{}`, 0},
		{"sub parent absent", `{"key":"sub","data":{"name":"private subtree"}}`, 1},
		{"sub parent null", `{"key":"sub","data":{"name":"private subtree","parentCollection":null}}`, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pages := papersPages{
				"/api/collections": {hidden, `{"key":"sub","data":{"name":"private subtree","parentCollection":"hidden"}}`,
					`{"key":"open","data":{"name":"open","parentCollection":false}}`},
				"/api/items/top": {`{"key":"secret","data":{"collections":["sub"]}}`, `{"key":"good","data":{"collections":["open"]}}`},
			}
			e := papersTestEngine(t, pages.respond)
			e.cfg.Exclude = []string{"00-project"}
			first := e.Refresh(t.Context())
			items, _ := e.Items("", "")
			collections := e.Collections()
			if first.State != "ok" || first.Problem != "" || len(items) != 1 || items[0].Key != "good" || len(collections) != 1 || collections[0].Key != "open" {
				t.Fatal(first, items, collections)
			}
			cachePath := filepath.Join(e.cfg.VarDir, "papers.json")
			before := readPapersTestFile(t, cachePath)
			pages["/api/collections"][tc.index] = tc.row
			stale := e.Refresh(t.Context())
			wantProblem := "Zotero answered, but its library could not be read (GET /api/collections: could not read the listing): the library is shown as of " + first.ReadAt
			if stale.State != "stale" || stale.Problem != wantProblem || stale.ReadAt != first.ReadAt || stale.Items != first.Items || stale.Collections != first.Collections {
				t.Fatal(stale)
			}
			if got, _ := e.Items("", ""); !reflect.DeepEqual(got, items) {
				t.Fatalf("papers changed: %v", got)
			}
			if got := e.Collections(); !reflect.DeepEqual(got, collections) {
				t.Fatalf("collections changed: %v", got)
			}
			if _, err := e.Paper("secret"); err == nil {
				t.Fatal("excluded paper was returned by key")
			}
			if _, err := e.Items("sub", ""); err == nil {
				t.Fatal("excluded sub-collection can be listed")
			}
			if !bytes.Equal(before, readPapersTestFile(t, cachePath)) {
				t.Fatal("failed read replaced the saved index")
			}
		})
	}
}

func TestPapersChecksEveryListingVersionAndRetriesOnce(t *testing.T) {
	for _, listing := range []string{"/api/collections", "/api/items/top", "/api/items", "second page"} {
		for _, moves := range []int{1, 2} {
			t.Run(fmt.Sprintf("%s/%d", listing, moves), func(t *testing.T) {
				version, probes := 1, 0
				var starts []string
				e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
					q, path := r.URL.Query(), r.URL.Path
					if q.Get("limit") == "1" {
						probes++
						return papersResponse(version, 0, 200, "[]"), nil
					}
					if path == "/api/collections" && q.Get("start") == "0" {
						starts = append(starts, strconv.Itoa(version))
					}
					if (path == listing || (listing == "second page" && path == "/api/collections" && q.Get("start") == "1")) && version <= moves {
						version++
					}
					if listing == "second page" && path == "/api/collections" {
						return papersResponse(version, 2, 200, fmt.Sprintf(`[{"key":"C%s","data":{"name":"collection","parentCollection":false}}]`, q.Get("start"))), nil
					}
					return papersResponse(version, 0, 200, "[]"), nil
				})
				state := e.Refresh(t.Context())
				if probes != 2 || !slices.Equal(starts, []string{"1", "2"}) {
					t.Fatalf("version probes: %d, whole reads: %v", probes, starts)
				}
				if moves == 1 {
					if state.State != "ok" || state.Version != 2 || state.Problem != "" {
						t.Fatal(state)
					}
				} else if state.State != "none" || state.Version != 0 || state.Problem != "Zotero answered, but its library could not be read (it changed while it was read): the library is empty until it answers" {
					t.Fatal(state)
				}
			})
		}
	}
}

func TestPapersFailureReasonsAndLog(t *testing.T) {
	fault := "no answer"
	e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
		switch fault {
		case "no answer":
			return nil, errors.New("unavailable")
		case "403":
			return papersResponse(1, 0, 403, "private body"), nil
		case "503":
			return papersResponse(1, 0, 503, "private body"), nil
		case "bad listing":
			if r.URL.Path == "/api/collections" {
				return papersResponse(1, 0, 200, "private body"), nil
			}
		}
		return papersResponse(1, 0, 200, "[]"), nil
	})
	log := NewRunLog(t.TempDir())
	defer log.Close()
	e.cfg.Log = log.Log
	events, leave := e.Subscribe()
	defer leave()
	const empty = "the library is empty until it answers"
	for _, tc := range []struct {
		fault, state, problem string
		lines, events         int
	}{
		{"no answer", "none", noZotero + empty, 1, 1},
		{"no answer", "none", noZotero + empty, 1, 0},
		{"no answer", "none", noZotero + empty, 1, 0},
		{"403", "none", noZotero + empty, 2, 0},
		{"503", "none", "Zotero answered, but its library could not be read (GET /api/items/top: HTTP 503): " + empty, 3, 1},
		{"bad listing", "none", "Zotero answered, but its library could not be read (GET /api/collections: could not read the listing): " + empty, 4, 1},
		{"", "ok", "", 5, 1},
	} {
		fault = tc.fault
		s := e.Refresh(t.Context())
		if s.State != tc.state || s.Problem != tc.problem || len(events) != tc.events {
			t.Fatalf("fault %q: %+v, events %d", fault, s, len(events))
		}
		if tc.events > 0 {
			if m := <-events; m.Name != "papers.changed" || !reflect.DeepEqual(m.Data, s) {
				t.Fatal(m)
			}
		}
		b, err := os.ReadFile(log.State().File)
		if err != nil || strings.Count(string(b), " papers problem=") != tc.lines || strings.Contains(string(b), "private body") {
			t.Fatalf("fault %q: log %s, err %v", fault, b, err)
		}
	}
}

func TestPapersRefreshAtSameVersion(t *testing.T) {
	filings := "[]"
	pdfKey := "FIRSTPDF"
	e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/api/items/top":
			return papersResponse(1, 1, 200, `[{"key":"P","data":{"itemType":"book","collections":`+filings+`}}]`), nil
		case "/api/items":
			return papersResponse(1, 1, 200, `[{"key":"`+pdfKey+`","data":{"parentItem":"P","linkMode":"imported_file","contentType":"application/pdf"}}]`), nil
		}
		return papersResponse(1, 0, 200, "[]"), nil
	})
	now := time.Now()
	e.cfg.Now = func() time.Time { now = now.Add(time.Second); return now }
	first := e.Refresh(t.Context())
	if first.State != "ok" || first.Items != 1 || first.Problem != "" {
		t.Fatal(first)
	}
	events, leave := e.Subscribe()
	defer leave()
	check := func(wantEvent bool) State {
		t.Helper()
		s := e.Refresh(t.Context())
		if s.State != "ok" || s.Version != first.Version || s.ReadAt == first.ReadAt {
			t.Fatal(s)
		}
		select {
		case m := <-events:
			if !wantEvent || m.Name != "papers.changed" || !reflect.DeepEqual(m.Data, s) {
				t.Fatal(m)
			}
		default:
			if wantEvent {
				t.Fatal("missing papers.changed")
			}
		}
		return s
	}
	check(false)
	pdfKey = "NEXTPDF1"
	check(true)
	p, err := e.Paper("P")
	if err != nil || p.PDF != pdfKey {
		t.Fatalf("paper: %+v, %v", p, err)
	}
	check(false)
	// Dropping an unlisted filing changes only the read's warning.
	filings = `["gone"]`
	if s := check(true); !strings.HasPrefix(s.Problem, "1 paper is filed") {
		t.Fatal(s)
	}
	check(false)
}

func TestPapersBeforeAndAfterFirstLook(t *testing.T) {
	for _, saved := range []bool{false, true} {
		t.Run(fmt.Sprintf("saved=%t", saved), func(t *testing.T) {
			release := make(chan struct{})
			e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
				<-release
				return papersResponse(1, 0, 403, ""), nil
			})
			state, ending := "none", "the library is empty until it answers"
			if saved {
				var row zotero.Item
				row.Key, row.Data.Collections = "P", []string{"missing"}
				idx := buildPapers(e.cfg, nil, []zotero.Item{row, {}}, nil, nil)
				idx.ReadAt, idx.Version = e.ts(), 1
				if err := idx.save(e.cfg.VarDir); err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(idx.Problem, "; 1 row with no key or a key already taken is left out") {
					t.Fatal(idx.Problem)
				}
				state, ending = "stale", "the library is shown as of "+idx.ReadAt+"; "+idx.Problem
			}
			e.openPapers()
			before := e.State()
			e.mu.Lock()
			done := e.look.done
			e.mu.Unlock()
			close(release)
			<-done
			if before.State != state || before.CheckedAt != "" || before.Problem != "Zotero was not looked at yet since the service started: "+ending {
				t.Fatal(before)
			}
			after := e.State()
			if after.State != state || after.CheckedAt == "" || after.Problem != noZotero+ending || (saved && after.Items != 1) {
				t.Fatal(after)
			}
		})
	}
}

func TestPapersRefusesOneListingFromAnotherVersion(t *testing.T) {
	for _, path := range []string{"/api/collections", "/api/items/top", "/api/items"} {
		t.Run(path, func(t *testing.T) {
			e := papersTestEngine(t, func(r *http.Request) (*http.Response, error) {
				version := 2
				if r.URL.Path == path {
					version = 1
				}
				return papersResponse(version, 0, 200, "[]"), nil
			})
			idx, err := e.readPapers(t.Context(), e.client, 2)
			if idx != nil || !errors.Is(err, zotero.ErrVersionChanged) {
				t.Fatalf("accepted a stale %s listing: index %+v, error %v", path, idx, err)
			}
		})
	}
}

func TestPapersCloseWhileLooking(t *testing.T) {
	log := NewRunLog(t.TempDir())
	defer log.Close()
	cfg, h := withHub(Config{VarDir: t.TempDir(), Log: log.Log})
	e := register(newIndex(cfg), h)
	e.openPapers()
	if got := e.State().Excluded; !slices.Equal(got, []string{"00-project", "00-test", "00-waitlist"}) {
		t.Errorf("default exclusions: %v", got)
	}
	e.cfg.API = "http://localhost/api"
	waiting := make(chan struct{})
	var hold atomic.Bool
	e.client = zotero.Client{Base: e.cfg.API, HTTP: &http.Client{Transport: papersTransport(func(r *http.Request) (*http.Response, error) {
		if hold.Load() {
			close(waiting)
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		return papersResponse(1, 0, 200, "[]"), nil
	})}}
	before := e.Refresh(t.Context())
	if before.State != "ok" {
		t.Fatal(before)
	}
	read := func(path string) []byte {
		t.Helper()
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	cachePath := filepath.Join(e.cfg.VarDir, "papers.json")
	logPath := log.State().File
	cacheBefore, logBefore := read(cachePath), read(logPath)
	events, leave := e.Subscribe()
	defer leave()
	hold.Store(true)
	done := make(chan State, 1)
	go func() { done <- e.Refresh(t.Context()) }()
	<-waiting
	if err := e.Close(); err != nil {
		t.Fatal(err)
	}
	if after := <-done; !reflect.DeepEqual(after, before) {
		t.Fatalf("shutdown changed the papers state from %+v to %+v", before, after)
	}
	if len(events) != 0 || !bytes.Equal(read(logPath), logBefore) || !bytes.Equal(read(cachePath), cacheBefore) {
		t.Fatalf("shutdown published a change: events %d, log %s, cache %s", len(events), read(logPath), read(cachePath))
	}
}

func TestPapersProblemLimitsNamedOmissions(t *testing.T) {
	top := []string{`{"key":"GOOD","data":{"collections":[]}}`}
	for i := 1; i <= 12; i++ {
		top = append(top, fmt.Sprintf(`{"key":"MADEUP%02d","data":{"collections":null}}`, i))
	}
	e := papersTestEngine(t, papersPages{"/api/items/top": top}.respond)
	state := e.Refresh(t.Context())
	if state.State != "ok" || state.Items != 1 || !strings.Contains(state.Problem, `"MADEUP10" and 2 more`) ||
		strings.Contains(state.Problem, "MADEUP11") || strings.Contains(state.Problem, "MADEUP12") {
		t.Fatalf("unreadable row limit: %+v", state)
	}
}
