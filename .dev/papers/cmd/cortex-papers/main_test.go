package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestTheCommandLine(t *testing.T) {
	var out, errs bytes.Buffer
	if code := run(t.Context(), []string{"version"}, &out, &errs); code != 0 || strings.TrimSpace(out.String()) != version {
		t.Fatalf("version: %d %q %q", code, out.String(), errs.String())
	}
	for _, args := range [][]string{
		nil,
		{"start"},
		{"version", "now"},
		{"serve", "--addr", "0.0.0.0:46601"},
		{"serve", "--addr", "192.168.1.2:46601"},
		{"serve", "--every", "0s"},
		{"serve", "--engine", "http://example.com:46600"},
		{"serve", "--vault", "/tmp/vault"},
		{"serve", "--no-such-flag"},
		{"serve", "left-over"},
	} {
		errs.Reset()
		if code := run(t.Context(), args, &out, &errs); code != 2 || errs.Len() == 0 {
			t.Errorf("%q: %d %q", args, code, errs.String())
		}
	}
	errs.Reset()
	if code := run(t.Context(), []string{"serve", "--addr", "127.0.0.1:0", "--var", t.TempDir(), "--zotero-api", "http://example.com/api"}, &out, &errs); code != 2 || !strings.Contains(errs.String(), "this machine only") {
		t.Fatalf("a Zotero of another machine: %d %q", code, errs.String())
	}
}

// The service serves its index on a free port, reads the reads folder and the upkeep folder it
// is given, answers through its guards, and stops when asked.
func TestServe(t *testing.T) {
	zot := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Last-Modified-Version", "3")
		w.Header().Set("Total-Results", "0")
		io.WriteString(w, "[]")
	}))
	defer zot.Close()
	top := t.TempDir()
	folder, upkeep := filepath.Join(top, "library", "openspec", "papers"), filepath.Join(top, "02-papers")
	for _, d := range []string{folder, upkeep} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(folder, "a.md"), []byte("---\ncitekey: a2026\nitem_key: A\n---\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	varDir := filepath.Join(t.TempDir(), "papers")
	pr, pw := io.Pipe()
	ctx, stop := context.WithCancel(t.Context())
	ended := make(chan int, 1)
	go func() {
		ended <- run(ctx, []string{"serve", "--addr", "127.0.0.1:0", "--var", varDir, "--zotero-api", zot.URL + "/api/users/0",
			"--papers-dir", folder, "--upkeep-dir", upkeep, "--engine", "http://127.0.0.1:1"}, io.Discard, pw)
		pw.Close()
	}()
	lines := bufio.NewScanner(pr)
	address := regexp.MustCompile(`serve addr=(http://127\.0\.0\.1:\d+) `)
	var base string
	for lines.Scan() {
		if m := address.FindStringSubmatch(lines.Text()); m != nil {
			base = m[1]
			break
		}
	}
	if base == "" {
		t.Fatal("no address said")
	}
	go io.Copy(io.Discard, pr)

	var s struct {
		State, Folder, Upkeep string
		Reads                 int
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		resp, err := http.Get(base + "/v1/papers")
		if err != nil {
			t.Fatal(err)
		}
		json.NewDecoder(resp.Body).Decode(&s)
		resp.Body.Close()
		if resp.Header.Get("X-Papers-Version") != version {
			t.Fatal(resp.Header)
		}
		if s.State == "ok" || time.Now().After(deadline) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if s.State != "ok" || s.Folder != folder || s.Upkeep != upkeep || s.Reads != 1 {
		t.Fatalf("%+v", s)
	}
	if _, err := os.Stat(filepath.Join(varDir, "papers.json")); err != nil {
		t.Fatalf("the whole read is not kept: %v", err)
	}
	if _, err := os.Stat(filepath.Join(varDir, "papers.db")); err != nil {
		t.Fatalf("the jobs' store is not made: %v", err)
	}
	var kinds []struct{ Kind string }
	if resp, err := http.Get(base + "/v1/papers/job-kinds"); err != nil || json.NewDecoder(resp.Body).Decode(&kinds) != nil || len(kinds) != 8 {
		t.Fatalf("the job kinds: %v %+v", err, kinds)
	}
	req, _ := http.NewRequest("GET", base+"/v1/papers", nil)
	req.Host = "papers.example"
	if resp, err := http.DefaultClient.Do(req); err != nil || resp.StatusCode != 421 {
		t.Fatalf("a foreign Host: %v %v", resp, err)
	}
	stream, err := http.Get(base + "/v1/papers/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	stop()
	select {
	case code := <-ended:
		if code != 0 {
			t.Fatalf("ended with %d", code)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("did not stop with an open stream")
	}
}
