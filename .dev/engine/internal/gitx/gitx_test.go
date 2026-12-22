package gitx

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"hub/internal/sys"
)

// git runs git in dir for a fixture, with the environment the hub's own git runs in.
func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(env(dir), "GIT_AUTHOR_NAME=test", "GIT_AUTHOR_EMAIL=test@example.invalid",
		"GIT_COMMITTER_NAME=test", "GIT_COMMITTER_EMAIL=test@example.invalid")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
	return string(out)
}

// WorktreeList answers the main checkout first, then every linked worktree with its folder, the
// commit its HEAD names and its branch; one whose folder is gone is prunable, and a detached one
// has no branch.
func TestWorktreeList(t *testing.T) {
	root := t.TempDir()
	if real, err := filepath.EvalSymlinks(root); err == nil {
		root = real
	}
	repo := filepath.Join(root, "repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, repo, "init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(repo, "a.txt"), []byte("a\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, repo, "add", "a.txt")
	git(t, repo, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "first")
	head := Head(repo)
	if head == "" {
		t.Fatal("the fixture has no commit")
	}
	one, gone, loose := filepath.Join(root, "elsewhere", "one"), filepath.Join(root, "elsewhere", "gone"), filepath.Join(root, "loose")
	git(t, repo, "worktree", "add", "-q", "-b", "feature/one", one)
	git(t, repo, "worktree", "add", "-q", "-b", "gone", gone)
	git(t, repo, "worktree", "add", "-q", "--detach", loose)
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	list, err := WorktreeList(repo)
	if err != nil {
		t.Fatalf("WorktreeList: %v", err)
	}
	if len(list) != 4 || list[0].Path != repo || list[0].Branch != "main" {
		t.Fatalf("the list is %+v, want the main checkout first and three worktrees", list)
	}
	by := map[string]Worktree{}
	for _, w := range list[1:] {
		by[w.Path] = w
	}
	if w := by[one]; w.Head != head || w.Branch != "feature/one" || w.Prunable || w.Bare {
		t.Errorf("the worktree one is %+v, want HEAD %s on feature/one", w, head)
	}
	if w := by[gone]; !w.Prunable {
		t.Errorf("the worktree whose folder is gone is %+v, want it prunable", w)
	}
	if w := by[loose]; w.Branch != "" || w.Head != head {
		t.Errorf("the detached worktree is %+v, want no branch and HEAD %s", w, head)
	}
	// The same list from inside a linked worktree: git names the main checkout first there too.
	if again, err := WorktreeList(one); err != nil || len(again) != 4 || again[0].Path != repo {
		t.Errorf("the list from a linked worktree is %+v, %v", again, err)
	}
	if _, err := WorktreeList(t.TempDir()); err == nil {
		t.Error("a folder that is no repository answered a list")
	}
}

// Ignored answers, in one run, the paths git ignores: those that match the repository's ignore
// rules and are not tracked. A path beyond a symbolic link, or one that starts with a colon, is
// not asked and never fails the run.
func TestIgnored(t *testing.T) {
	dir := t.TempDir()
	git(t, dir, "init", "-q")
	write := func(rel, content string) {
		t.Helper()
		path := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(".gitignore", "*.tmp\nbuild/\n")
	write("sub/.gitignore", "local.txt\n")
	for _, rel := range []string{"a.tmp", "tracked.tmp", "real/a.md", "real/b.tmp", "build/out.txt", "sub/local.txt", "sub/kept.txt", ":odd.tmp"} {
		if sys.Windows && rel == ":odd.tmp" {
			continue // no such name there
		}
		write(rel, "x\n")
	}
	if err := os.WriteFile(filepath.Join(dir, ".git", "info", "exclude"), []byte("secret.txt\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	write("secret.txt", "x\n")
	if err := os.Symlink("real", filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("git", "-C", dir, "add", "-f", "tracked.tmp")
	cmd.Env = env(dir)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git add: %v %s", err, out)
	}
	paths := []string{"a.tmp", "tracked.tmp", "real/a.md", "real/b.tmp", "link/a.md", "link/b.tmp", "build/out.txt", "sub/local.txt",
		"sub/kept.txt", "nothere/x.tmp", "nothere.md", ":odd.tmp", "secret.txt", ""}
	got, err := Ignored(dir, paths)
	if err != nil {
		t.Fatalf("Ignored: %v", err)
	}
	want := map[string]bool{"a.tmp": true, "real/b.tmp": true, "build/out.txt": true, "sub/local.txt": true, "nothere/x.tmp": true, "secret.txt": true}
	for _, p := range paths {
		if got[p] != want[p] {
			t.Errorf("%q: ignored %v, want %v", p, got[p], want[p])
		}
	}
	if none, err := Ignored(dir, []string{"real/a.md", "sub/kept.txt"}); err != nil || len(none) != 0 {
		t.Errorf("paths none of which is ignored: %v, %v", none, err)
	}
	if none, err := Ignored(dir, nil); err != nil || len(none) != 0 {
		t.Errorf("no paths: %v, %v", none, err)
	}
	// A folder that is no git repository answers an error, never a guess.
	if _, err := Ignored(t.TempDir(), []string{"a.tmp"}); err == nil {
		t.Error("a folder that is no repository answered")
	}
}
