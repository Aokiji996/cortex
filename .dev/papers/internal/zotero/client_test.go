package zotero

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type responseFunc func(*http.Request) *http.Response

func (f responseFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r), nil }

func TestListingReadsEveryPageOrNone(t *testing.T) {
	for _, fault := range []string{"", "status", "short", "malformed", "version", "total"} {
		t.Run("fault="+fault, func(t *testing.T) {
			var starts []string
			c := Client{Base: "http://localhost/api/users/0", HTTP: &http.Client{Transport: responseFunc(func(r *http.Request) *http.Response {
				t.Helper()
				if len(starts) == 2 {
					t.Fatal("requested a third page")
				}
				q := r.URL.Query()
				if r.Method != "GET" || r.URL.Path != "/api/users/0/items" || q.Get("itemType") != "attachment" || q.Get("limit") != "100" {
					t.Fatal(r)
				}
				deadline, ok := r.Context().Deadline()
				if !ok || time.Until(deadline) > 10*time.Second {
					t.Fatal("missing per-request timeout")
				}
				start := q.Get("start")
				starts = append(starts, start)
				w := httptest.NewRecorder()
				w.Header().Set("Total-Results", "3")
				w.Header().Set("Last-Modified-Version", "17")
				body := `[{"key":"A"},{"key":"B"}]`
				switch start {
				case "0":
				case "2":
					body = `[{"key":"C"}]`
					switch fault {
					case "status":
						w.WriteHeader(503)
						body = "private response"
					case "short":
						body = "[]"
					case "malformed":
						body = "private response"
					case "version":
						w.Header().Set("Last-Modified-Version", "18")
					case "total":
						w.Header().Set("Total-Results", "2")
					}
				default:
					t.Fatalf("unexpected start %s", start)
				}
				_, _ = io.WriteString(w, body)
				return w.Result()
			})}}
			rows, v, _, err := c.Attachments(t.Context())
			if !slices.Equal(starts, []string{"0", "2"}) {
				t.Fatal(starts)
			}
			if fault == "" {
				if err != nil || v != 17 || len(rows) != 3 || rows[2].Key != "C" {
					t.Fatalf("rows %v version %d err %v", rows, v, err)
				}
			} else if err == nil || rows != nil || !strings.Contains(err.Error(), "/items") || strings.Contains(err.Error(), "private response") {
				t.Fatalf("partial listing or unexpected error: rows %v err %v", rows, err)
			}
		})
	}
}

func TestTopItemsPagesWithUnreadableRows(t *testing.T) {
	const bad = `{"key":"private","version":"wrong","data":{"collections":[]}}`
	const a = `{"key":"A","data":{"collections":[]}}`
	const b = `{"key":"B","data":{"collections":[]}}`
	const c = `{"key":"C","data":{"collections":[]}}`
	for _, tc := range []struct {
		name string
		rows [3]string
		want []string
	}{
		{"first", [3]string{bad, b, c}, []string{"B", "C"}},
		{"second", [3]string{a, bad, c}, []string{"A", "C"}},
		{"last", [3]string{a, b, bad}, []string{"A", "B"}},
		{"unreadable first page", [3]string{bad, bad, c}, []string{"C"}},
		{"all unreadable", [3]string{bad, "null", bad}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var starts []string
			client := Client{Base: "http://localhost/api", HTTP: &http.Client{Transport: responseFunc(func(r *http.Request) *http.Response {
				if len(starts) == 2 {
					t.Fatal("requested a third page")
				}
				start := r.URL.Query().Get("start")
				starts = append(starts, start)
				w := httptest.NewRecorder()
				w.Header().Set("Total-Results", "3")
				w.Header().Set("Last-Modified-Version", "17")
				switch start {
				case "0":
					_, _ = w.WriteString("[" + strings.Join(tc.rows[:2], ",") + "]")
				case "2":
					_, _ = w.WriteString("[" + tc.rows[2] + "]")
				default:
					t.Fatalf("unexpected start %s", start)
				}
				return w.Result()
			})}}
			rows, version, skipped, err := client.TopItems(t.Context())
			if !slices.Equal(starts, []string{"0", "2"}) {
				t.Fatal(starts)
			}
			if tc.want == nil {
				if rows != nil || err == nil || err.Error() != "GET /api/items/top: could not read the listing" {
					t.Fatalf("rows %v, err %v", rows, err)
				}
				return
			}
			var keys []string
			for _, row := range rows {
				keys = append(keys, row.Key)
			}
			if err != nil || version != 17 || len(skipped) != 3-len(tc.want) || slices.ContainsFunc(skipped, func(key string) bool { return key != "private" }) || !slices.Equal(keys, tc.want) {
				t.Fatalf("keys %v, version %d, skipped %v, err %v", keys, version, skipped, err)
			}
		})
	}
}

func TestCollectionsRejectsMissingParent(t *testing.T) {
	reads := 0
	client := Client{Base: "http://localhost/api", HTTP: &http.Client{Transport: responseFunc(func(r *http.Request) *http.Response {
		reads++
		if reads > 1 {
			t.Fatal("requested another page after the unreadable collection")
		}
		w := httptest.NewRecorder()
		w.Header().Set("Total-Results", "2")
		w.Header().Set("Last-Modified-Version", "17")
		_, _ = w.WriteString(`[{"key":"A","data":{"name":"A","parentCollection":false}},{"key":"B","data":{"name":"B"}}]`)
		return w.Result()
	})}}
	rows, _, err := client.Collections(t.Context())
	if rows != nil || err == nil || err.Error() != "GET /api/collections: could not read the listing" {
		t.Fatalf("rows %v, err %v", rows, err)
	}
}

func TestTopItemsPageBounds(t *testing.T) {
	for _, tc := range []struct {
		name, total, page string
		wantError         bool
	}{
		{"long page", "1", `[{"key":"A","data":{"collections":[]}},{"key":"B","data":{"collections":[]}}]`, true},
		{"null page", "0", "null", true},
		{"empty list", "0", "[]", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reads := 0
			client := Client{Base: "http://localhost/api", HTTP: &http.Client{Transport: responseFunc(func(r *http.Request) *http.Response {
				reads++
				if reads > 2 {
					t.Fatal("requested a third page")
				}
				w := httptest.NewRecorder()
				w.Header().Set("Total-Results", tc.total)
				w.Header().Set("Last-Modified-Version", "17")
				_, _ = w.WriteString(tc.page)
				return w.Result()
			})}}
			rows, version, skipped, err := client.TopItems(t.Context())
			if reads != 1 {
				t.Fatalf("requested %d pages, want 1", reads)
			}
			if tc.wantError {
				if err == nil || rows != nil {
					t.Fatalf("invalid page returned rows %v, err %v", rows, err)
				}
			} else if err != nil || rows == nil || len(rows) != 0 || len(skipped) != 0 || version != 17 {
				t.Fatalf("empty page returned rows %#v, version %d, skipped %v, err %v", rows, version, skipped, err)
			}
		})
	}
}

func TestRedirectStaysAtTheFirstStandIn(t *testing.T) {
	var reached atomic.Bool
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached.Store(true)
		w.Header().Set("Last-Modified-Version", "3")
	}))
	defer target.Close()
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer source.Close()
	_, err := (Client{Base: source.URL + "/api"}).Version(t.Context())
	if err == nil || err.Error() != "GET /api/items/top: HTTP 302" || reached.Load() {
		t.Fatalf("redirect result: %v, target reached: %v", err, reached.Load())
	}
}
