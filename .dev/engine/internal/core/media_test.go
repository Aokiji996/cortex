package core

import (
	"os"
	"path/filepath"
	"testing"
)

// Media answers a file of the media folder and nothing outside it: every path that leaves the
// folder of its name, by its words or through a link, is refused.
func TestMedia(t *testing.T) {
	f := newFx(t)
	repo := f.p.Repo
	rvWrite(t, filepath.Join(repo, "media", "depth", "clip.mp4"), "clip")
	rvWrite(t, filepath.Join(repo, "media", "depth", "runs", "plot.json"), "{}")
	rvWrite(t, filepath.Join(repo, "media", "other", "o.png"), "other")
	rvWrite(t, filepath.Join(repo, "secret.txt"), "secret")
	outside := filepath.Join(t.TempDir(), "outside")
	rvWrite(t, filepath.Join(outside, "depth", "clip.mp4"), "outside")
	link := func(target, name string) {
		t.Helper()
		if err := os.Symlink(target, name); err != nil {
			t.Fatal(err)
		}
	}
	link("clip.mp4", filepath.Join(repo, "media", "depth", "same.mp4"))
	link("../other/o.png", filepath.Join(repo, "media", "depth", "theirs.png"))
	link(filepath.Join(repo, "secret.txt"), filepath.Join(repo, "media", "depth", "secret.txt"))
	link(outside, filepath.Join(repo, "media", "linked"))

	real := func(p string) string {
		t.Helper()
		r, err := filepath.EvalSymlinks(p)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	got, err := f.e.Media("demo", "", "depth/clip.mp4")
	if err != nil || got.Path != real(filepath.Join(repo, "media", "depth", "clip.mp4")) || got.Type != "video/mp4" {
		t.Fatalf("the clip: %+v, %v", got, err)
	}
	if got, err := f.e.Media("demo", "", "depth/runs/plot.json"); err != nil || got.Type != "application/json" {
		t.Errorf("a file in a folder: %+v, %v", got, err)
	}
	if got, err := f.e.Media("demo", "", "depth/same.mp4"); err != nil || got.Path != real(filepath.Join(repo, "media", "depth", "clip.mp4")) {
		t.Errorf("a link inside the folder: %+v, %v", got, err)
	}
	for _, rel := range []string{"", "depth", "clip.mp4", "depth/runs", "depth/none.mp4", "depth/../../secret.txt", "../secret.txt", "/etc/hostname",
		"depth/secret.txt", "depth/theirs.png", "linked/depth/clip.mp4", "depth/.x/a.png", ".git/config", "depth//clip.mp4", "depth/clip.mp4\x00"} {
		if got, err := f.e.Media("demo", "", rel); err == nil {
			t.Errorf("Media(%q) answered %+v, want a refusal", rel, got)
		} else if s := dlvStatus(err); s != 404 && s != 400 {
			t.Errorf("Media(%q) is refused with %d (%v), want 404 or 400", rel, s, err)
		}
	}
	if _, err := f.e.Media("none", "", "depth/clip.mp4"); dlvStatus(err) != 404 {
		t.Errorf("a project that is not there: %v", err)
	}
	if _, err := f.e.Media("demo", "none", "depth/clip.mp4"); dlvStatus(err) != 404 {
		t.Errorf("a worktree that is not there: %v", err)
	}

	// The worktree looked at: without the folder the main checkout's stands in; the link to the
	// main checkout's folder is that folder; a link elsewhere is not followed; a folder of the
	// worktree's own is read.
	mainClip := real(filepath.Join(repo, "media", "depth", "clip.mp4"))
	wtMedia := filepath.Join(f.dir, "media")
	if got, err := f.e.Media("demo", f.wt, "depth/clip.mp4"); err != nil || got.Path != mainClip {
		t.Errorf("a worktree without the folder: %+v, %v", got, err)
	}
	link(filepath.Join(repo, "media"), wtMedia)
	if got, err := f.e.Media("demo", f.wt, "depth/clip.mp4"); err != nil || got.Path != mainClip {
		t.Errorf("a worktree linked to the main checkout's folder: %+v, %v", got, err)
	}
	os.Remove(wtMedia)
	link(outside, wtMedia)
	if got, err := f.e.Media("demo", f.wt, "depth/clip.mp4"); err != nil || got.Path != mainClip {
		t.Errorf("a worktree linked elsewhere: %+v, %v", got, err)
	}
	os.Remove(wtMedia)
	rvWrite(t, filepath.Join(wtMedia, "depth", "clip.mp4"), "the worktree's own")
	if got, err := f.e.Media("demo", f.wt, "depth/clip.mp4"); err != nil || got.Path != real(filepath.Join(wtMedia, "depth", "clip.mp4")) {
		t.Errorf("a worktree with a folder of its own: %+v, %v", got, err)
	}
}
