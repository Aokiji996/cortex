package main

// The media route: one file of a project's media folder, whole or in parts, and nothing from
// outside that folder. Every top-level name starts with med or TestMediaE2E.

import (
	"bufio"
	"bytes"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// medGet sends one request with the headers given, and reads the answer.
func medGet(t *testing.T, method, url string, headers ...string) httpResp {
	t.Helper()
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, url, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return httpResp{resp.StatusCode, b, resp.Header}
}

// medRaw sends a GET whose address goes out exactly as written, which no HTTP client's own
// cleaning touches, and answers the status and everything that came back.
func medRaw(t *testing.T, hub, path string) (int, string) {
	t.Helper()
	u, err := url.Parse(hub)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := net.Dial("tcp", u.Host)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := io.WriteString(conn, "GET "+path+" HTTP/1.1\r\nHost: "+u.Host+"\r\nConnection: close\r\n\r\n"); err != nil {
		t.Fatal(err)
	}
	all, _ := io.ReadAll(bufio.NewReader(conn))
	var status int
	if parts := strings.SplitN(string(all), " ", 3); len(parts) >= 2 {
		for _, c := range parts[1] {
			status = status*10 + int(c-'0')
		}
	}
	return status, string(all)
}

// medLink makes a symbolic link, the folders on its way first.
func medLink(t *testing.T, target, name string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, name); err != nil {
		t.Fatal(err)
	}
}

func TestMediaE2E(t *testing.T) {
	t.Parallel()
	e := startEngine(t, engineOpts{})
	f := newFixture(t, e, "med")
	base := e.url + "/v1/projects/med/media/"

	clip := bytes.Repeat([]byte("0123456789"), 100) // 1000 bytes, each tens place telling where it is
	writeFile(t, filepath.Join(f.repo, "media", "depth", "clip.mp4"), clip)
	writeFile(t, filepath.Join(f.repo, "media", "depth", "runs", "a b.json"), []byte(`{"data":[]}`))
	writeFile(t, filepath.Join(f.repo, "media", "depth", "widget.html"), []byte("<p>widget</p>"))
	writeFile(t, filepath.Join(f.repo, "media", "depth", "scene.sog"), []byte("sog"))
	writeFile(t, filepath.Join(f.repo, "media", "depth", ".hidden", "x.png"), []byte("x"))
	writeFile(t, filepath.Join(f.repo, "media", "other", "o.png"), []byte("other"))
	writeFile(t, filepath.Join(f.repo, "secret.txt"), []byte("secret"))
	outside := filepath.Join(e.root, "outside")
	writeFile(t, filepath.Join(outside, "o.txt"), []byte("outside"))
	// Links inside a name's folder: one that stays in it, one to another name's file, one out of
	// the media folder, one to a folder outside; and a name that is itself a link out.
	medLink(t, "clip.mp4", filepath.Join(f.repo, "media", "depth", "same.mp4"))
	medLink(t, "../other/o.png", filepath.Join(f.repo, "media", "depth", "theirs.png"))
	medLink(t, filepath.Join(f.repo, "secret.txt"), filepath.Join(f.repo, "media", "depth", "secret.txt"))
	medLink(t, outside, filepath.Join(f.repo, "media", "depth", "out"))
	medLink(t, outside, filepath.Join(f.repo, "media", "linked"))

	t.Run("a file whole", func(t *testing.T) {
		r := medGet(t, "GET", base+"depth/clip.mp4")
		h := r.header
		if r.status != 200 || !bytes.Equal(r.body, clip) || h.Get("Content-Type") != "video/mp4" || h.Get("Accept-Ranges") != "bytes" ||
			h.Get("Content-Length") != "1000" || h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Content-Security-Policy") != "sandbox" ||
			h.Get("Cache-Control") != "no-cache" {
			t.Errorf("the clip whole: HTTP %d, %d bytes, %v", r.status, len(r.body), h)
		}
		if r := medGet(t, "HEAD", base+"depth/clip.mp4"); r.status != 200 || len(r.body) != 0 || r.header.Get("Content-Length") != "1000" {
			t.Errorf("HEAD of the clip: HTTP %d, %d bytes, %v", r.status, len(r.body), r.header)
		}
		// A name with a space, as a browser writes it; a type the hub does not know is plain bytes.
		if r := medGet(t, "GET", base+"depth/runs/a%20b.json"); r.status != 200 || string(r.body) != `{"data":[]}` || r.header.Get("Content-Type") != "application/json" {
			t.Errorf("a name with a space: HTTP %d %q %v", r.status, r.body, r.header)
		}
		if r := medGet(t, "GET", base+"depth/scene.sog"); r.status != 200 || r.header.Get("Content-Type") != "application/octet-stream" {
			t.Errorf("a scene: HTTP %d %v", r.status, r.header)
		}
		// A link that stays inside the name's folder is the file it names.
		if r := medGet(t, "GET", base+"depth/same.mp4"); r.status != 200 || !bytes.Equal(r.body, clip) {
			t.Errorf("a link inside the folder: HTTP %d, %d bytes", r.status, len(r.body))
		}
	})

	t.Run("a part of a file", func(t *testing.T) {
		r := medGet(t, "GET", base+"depth/clip.mp4", "Range", "bytes=100-109")
		if r.status != 206 || string(r.body) != "0123456789" || r.header.Get("Content-Range") != "bytes 100-109/1000" || r.header.Get("Content-Length") != "10" {
			t.Errorf("bytes 100-109: HTTP %d %q %v", r.status, r.body, r.header)
		}
		if r := medGet(t, "GET", base+"depth/clip.mp4", "Range", "bytes=995-"); r.status != 206 || string(r.body) != "56789" || r.header.Get("Content-Range") != "bytes 995-999/1000" {
			t.Errorf("the last bytes: HTTP %d %q %v", r.status, r.body, r.header)
		}
		if r := medGet(t, "GET", base+"depth/clip.mp4", "Range", "bytes=-3"); r.status != 206 || string(r.body) != "789" {
			t.Errorf("the last three bytes: HTTP %d %q", r.status, r.body)
		}
		if r := medGet(t, "GET", base+"depth/clip.mp4", "Range", "bytes=2000-"); r.status != 416 {
			t.Errorf("a part past the end: HTTP %d, want 416", r.status)
		}
		// A file that did not change since the browser read it is not sent again.
		whole := medGet(t, "GET", base+"depth/clip.mp4")
		if r := medGet(t, "GET", base+"depth/clip.mp4", "If-Modified-Since", whole.header.Get("Last-Modified")); r.status != 304 {
			t.Errorf("a file not changed since: HTTP %d, want 304", r.status)
		}
	})

	t.Run("a page among the media", func(t *testing.T) {
		r := medGet(t, "GET", base+"depth/widget.html")
		policy := r.header.Get("Content-Security-Policy")
		if r.status != 200 || r.header.Get("Content-Type") != "text/html; charset=utf-8" || !strings.HasPrefix(policy, "sandbox allow-scripts; default-src 'unsafe-inline' data: blob: "+e.url+";") ||
			!strings.HasSuffix(policy, "frame-ancestors "+e.url) || r.header.Get("X-Frame-Options") != "" {
			t.Errorf("a page: HTTP %d %v", r.status, r.header)
		}
	})

	t.Run("nothing from outside the folder", func(t *testing.T) {
		for _, c := range []struct{ what, path string }{
			{"a path up", "depth/../../secret.txt"},
			{"a path up, escaped", "depth/%2e%2e/%2e%2e/secret.txt"},
			{"a path up with an escaped slash", "depth%2f..%2f..%2fsecret.txt"},
			{"a path up to the top", "../secret.txt"},
			{"a full path", "/etc/hostname"},
			{"a full path, escaped", "%2fetc%2fhostname"},
			{"a backslash path", `depth\..\..\secret.txt`},
			{"a link out of the media folder", "depth/secret.txt"},
			{"a link to another name's file", "depth/theirs.png"},
			{"a file under a link to a folder outside", "depth/out/o.txt"},
			{"a name that is a link out", "linked/o.txt"},
			{"a hidden folder", "depth/.hidden/x.png"},
			{"a folder", "depth/runs"},
			{"a name alone", "depth"},
			{"a file at the media folder's top", "clip.mp4"},
			{"a file that is not there", "depth/none.mp4"},
			{"nothing", ""},
		} {
			for _, method := range []string{"GET", "HEAD"} {
				r := medGet(t, method, base+c.path)
				if r.status != 404 && r.status != 400 {
					t.Errorf("%s (%s %s): HTTP %d %q, want a refusal", c.what, method, c.path, r.status, r.body)
				}
				if got := string(r.body); got == "secret" || got == "outside" || got == "other" || got == "x" {
					t.Errorf("%s (%s %s) sent a file from outside: %q", c.what, method, c.path, r.body)
				}
			}
		}
		// An address with .. in it is sent on to its cleaned form, which names a file of the folder or
		// none: another name's file is a media file like any other.
		if r := medGet(t, "GET", base+"depth/../other/o.png"); r.status != 200 || string(r.body) != "other" {
			t.Errorf("another name's file through ..: HTTP %d %q", r.status, r.body)
		}
		// The address as it is written, which no client cleaned on its way.
		for _, raw := range []string{"/v1/projects/med/media/depth/../../secret.txt", "/v1/projects/med/media/depth/..%2f..%2fsecret.txt", "/v1/projects/med/media//etc/hostname"} {
			if status, body := medRaw(t, e.url, raw); status == 200 || strings.Contains(body, "\r\n\r\nsecret") {
				t.Errorf("the raw address %s: HTTP %d %q", raw, status, body)
			}
		}
		rtRefused(t, "a project that is not there", e.do(t, "GET", "/v1/projects/none/media/depth/clip.mp4", nil), 404, "not_found")
		rtRefused(t, "a worktree that is not there", e.do(t, "GET", "/v1/projects/med/media/depth/clip.mp4?worktree=none", nil), 404, "not_found")
		if r := e.do(t, "POST", "/v1/projects/med/media/depth/clip.mp4", nil); r.status != 404 && r.status != 405 {
			t.Errorf("POST to a media file: HTTP %d", r.status)
		}
	})

	t.Run("the worktree looked at", func(t *testing.T) {
		at := base + "depth/clip.mp4?worktree=" + f.wt
		// No media folder in the worktree: the main checkout's stands in.
		if r := medGet(t, "GET", at); r.status != 200 || !bytes.Equal(r.body, clip) {
			t.Errorf("a worktree without the folder: HTTP %d, %d bytes", r.status, len(r.body))
		}
		// The link the workspace's link step makes: the main checkout's folder.
		medLink(t, filepath.Join(f.repo, "media"), filepath.Join(f.dir, "media"))
		if r := medGet(t, "GET", at, "Range", "bytes=0-4"); r.status != 206 || string(r.body) != "01234" {
			t.Errorf("a worktree linked to the main checkout's folder: HTTP %d %q", r.status, r.body)
		}
		// A link to anywhere else is not followed: the main checkout's folder is read.
		if err := os.Remove(filepath.Join(f.dir, "media")); err != nil {
			t.Fatal(err)
		}
		writeFile(t, filepath.Join(outside, "depth", "clip.mp4"), []byte("outside"))
		medLink(t, outside, filepath.Join(f.dir, "media"))
		if r := medGet(t, "GET", at); r.status != 200 || !bytes.Equal(r.body, clip) {
			t.Errorf("a worktree linked elsewhere: HTTP %d %q", r.status, r.body)
		}
		// A folder of the worktree's own is read.
		if err := os.Remove(filepath.Join(f.dir, "media")); err != nil {
			t.Fatal(err)
		}
		writeFile(t, filepath.Join(f.dir, "media", "depth", "clip.mp4"), []byte("the worktree's own"))
		if r := medGet(t, "GET", at); r.status != 200 || string(r.body) != "the worktree's own" {
			t.Errorf("a worktree with a folder of its own: HTTP %d %q", r.status, r.body)
		}
		if r := medGet(t, "GET", base+"depth/clip.mp4"); r.status != 200 || !bytes.Equal(r.body, clip) {
			t.Errorf("the main checkout beside it: HTTP %d, %d bytes", r.status, len(r.body))
		}
	})
}
