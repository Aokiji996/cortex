package main

// End-to-end tests of the vault and the papers forward through the real program: --vault and
// health, a folder listed, a file served, the tick, a change on disk told on the stream, and
// --papers passing requests to a stand-in service. Every top-level name starts with vte or
// TestVaultE2E.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// vteWait answers the first event of a name whose data holds every word, within the time.
func vteWait(events <-chan addEvent, name string, within time.Duration, words ...string) (addEvent, bool) {
	deadline := time.After(within)
	for {
		select {
		case ev, ok := <-events:
			if !ok {
				return addEvent{}, false
			}
			if ev.name != name {
				continue
			}
			all := true
			for _, w := range words {
				all = all && strings.Contains(ev.data, w)
			}
			if all {
				return ev, true
			}
		case <-deadline:
			return addEvent{}, false
		}
	}
}

func vteVault(t *testing.T) string {
	t.Helper()
	vault := filepath.Join(t.TempDir(), "00-brain")
	writeFile(t, filepath.Join(vault, "05-math", "topics.md"), []byte("# Topics\n"))
	writeFile(t, filepath.Join(vault, "05-math", "3D Gaussian Splatting.md"), []byte("# 3DGS\n"))
	writeFile(t, filepath.Join(vault, "04-learn", "transformers", "index.md"), []byte("# T\r\n- [ ] [[01-attention]]\r\n"))
	writeFile(t, filepath.Join(vault, "04-learn", "transformers", "fig.png"), []byte("\x89PNG\r\n\x1a\n"))
	return vault
}

func TestVaultE2ETreeDocTick(t *testing.T) {
	vault := vteVault(t)
	e := startEngine(t, engineOpts{vault: vault})
	var health struct {
		Vault string `json:"vault"`
	}
	e.do(t, "GET", "/v1/health", nil).decode(t, &health)
	if health.Vault != vault {
		t.Fatalf("health answered vault %q, want %q", health.Vault, vault)
	}
	var tree struct {
		Root   string `json:"root"`
		Vault  string `json:"vault"`
		Exists bool   `json:"exists"`
		Files  []struct {
			Path string `json:"path"`
		} `json:"files"`
	}
	e.do(t, "GET", "/v1/vault/tree?root=05-math", nil).decode(t, &tree)
	if tree.Root != "05-math" || tree.Vault != "00-brain" || !tree.Exists || len(tree.Files) != 2 || tree.Files[0].Path != "05-math/3D Gaussian Splatting.md" {
		t.Fatalf("the math folder: %+v", tree)
	}
	if r := e.do(t, "GET", "/v1/vault/tree?root=..", nil); r.status != 400 {
		t.Errorf("tree of ..: HTTP %d", r.status)
	}

	r := e.do(t, "GET", "/v1/vault/doc?path=05-math/topics.md", nil)
	if r.status != 200 || string(r.body) != "# Topics\n" {
		t.Fatalf("doc: HTTP %d %s", r.status, r.body)
	}
	for k, v := range map[string]string{"Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff",
		"Content-Security-Policy": "sandbox", "Cache-Control": "no-store", "X-Hub-Hash": mustGit(t, filepath.Join(vault, "05-math"), "hash-object", "--no-filters", "topics.md")} {
		if got := r.header.Get(k); got != v {
			t.Errorf("doc's %s is %q, want %q", k, got, v)
		}
	}
	r = e.do(t, "GET", "/v1/vault/doc?path=04-learn/transformers/fig.png", nil)
	if r.status != 200 || r.header.Get("Content-Type") != "image/png" {
		t.Errorf("a picture: HTTP %d %s", r.status, r.header.Get("Content-Type"))
	}
	req, _ := http.NewRequest("HEAD", e.url+"/v1/vault/doc?path=05-math/topics.md", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 || len(b) != 0 || resp.Header.Get("X-Hub-Hash") == "" {
		t.Errorf("HEAD doc: HTTP %d, %d bytes, hash %q", resp.StatusCode, len(b), resp.Header.Get("X-Hub-Hash"))
	}
	if r := e.do(t, "GET", "/v1/vault/doc?path=05-math/.hidden.md", nil); r.status != 404 {
		t.Errorf("a hidden doc: HTTP %d", r.status)
	}

	// The tick: one box, the stale refusal with the line as it is now, JSON only.
	events := addStream(t, e)
	r = e.do(t, "POST", "/v1/vault/tick", map[string]any{"path": "04-learn/transformers/index.md", "line": 2, "was": "- [ ] [[01-attention]]", "checked": true})
	if r.status != 200 || !strings.Contains(string(r.body), `"text":"- [x] [[01-attention]]"`) {
		t.Fatalf("tick: HTTP %d %s", r.status, r.body)
	}
	if got, _ := os.ReadFile(filepath.Join(vault, "04-learn", "transformers", "index.md")); string(got) != "# T\r\n- [x] [[01-attention]]\r\n" {
		t.Errorf("after the tick the file is %q", got)
	}
	if _, ok := vteWait(events, "vault.changed", 3*time.Second, `"root":"04-learn"`); !ok {
		t.Errorf("the tick told no vault.changed")
	}
	r = e.do(t, "POST", "/v1/vault/tick", map[string]any{"path": "04-learn/transformers/index.md", "line": 2, "was": "- [ ] [[01-attention]]", "checked": false})
	var refusal struct {
		Error struct {
			Code    string         `json:"code"`
			Message string         `json:"message"`
			Detail  map[string]any `json:"detail"`
		} `json:"error"`
	}
	r.decode(t, &refusal)
	if r.status != 409 || refusal.Error.Code != "stale" || refusal.Error.Detail["text"] != "- [x] [[01-attention]]" {
		t.Errorf("a stale tick: HTTP %d %s", r.status, r.body)
	}
	req, _ = http.NewRequest("POST", e.url+"/v1/vault/tick", strings.NewReader(`{"path":"04-learn/transformers/index.md","line":2,"was":"- [x] [[01-attention]]","checked":false}`))
	req.Header.Set("Content-Type", "text/plain")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Errorf("a tick not sent as JSON: HTTP %d", resp.StatusCode)
	}
}

func TestVaultE2EChangeOnDiskTold(t *testing.T) {
	vault := vteVault(t)
	e := startEngine(t, engineOpts{vault: vault})
	events := addStream(t, e)
	if r := e.do(t, "GET", "/v1/vault/tree?root=05-math", nil); r.status != 200 {
		t.Fatalf("tree: HTTP %d", r.status)
	}
	writeFile(t, filepath.Join(vault, "05-math", "new chapter.md"), []byte("# New\n"))
	if _, ok := vteWait(events, "vault.changed", 6*time.Second, `"root":"05-math"`); !ok {
		t.Fatalf("a new chapter was not told within 6 s")
	}
	if ev, ok := vteWait(events, "vault.changed", 6*time.Second); ok {
		t.Errorf("one change was told twice: %+v", ev)
	}
}

func TestVaultE2EPapersForwarded(t *testing.T) {
	svc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Papers-State", "fresh")
		json.NewEncoder(w).Encode(map[string]any{"path": r.URL.Path, "query": r.URL.RawQuery, "body": string(body)})
	}))
	defer svc.Close()
	e := startEngine(t, engineOpts{papers: svc.URL})
	req, _ := http.NewRequest("POST", e.url+"/v1/papers/items?q=x", bytes.NewReader([]byte(`{"a":1}`)))
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var got map[string]string
	json.NewDecoder(resp.Body).Decode(&got)
	if resp.StatusCode != 200 || resp.Header.Get("X-Papers-State") != "fresh" || got["path"] != "/v1/papers/items" || got["query"] != "q=x" || got["body"] != `{"a":1}` {
		t.Fatalf("the forward: HTTP %d %v %v", resp.StatusCode, resp.Header, got)
	}
	off := startEngine(t, engineOpts{})
	if r := off.do(t, "GET", "/v1/papers/items", nil); r.status != 404 || !strings.Contains(string(r.body), "the papers service is off") {
		t.Errorf("--papers \"\": HTTP %d %s", r.status, r.body)
	}
}
