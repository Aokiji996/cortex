// Package gitx runs the few git commands the hub needs. The hub reads git and never changes it:
// it lists worktrees and files, hashes files, keeps approved content as blobs under refs of its
// own, and diffs blobs. It makes no repository, no worktree, no branch and no commit.
package gitx

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"hub/internal/sys"
)

// RefPrefix is where the hub keeps the blobs master approved.
const RefPrefix = "refs/hub/approved/"

// run runs git in dir and answers its standard output, trimmed of the final newline.
func run(dir string, stdin []byte, args ...string) (string, error) {
	out, err := runRaw(dir, stdin, args...)
	if err != nil {
		return "", err
	}
	return strings.TrimRight(string(out), "\n"), nil
}

// runRaw runs git in dir and answers its standard output as it is, byte for byte.
func runRaw(dir string, stdin []byte, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// No hook and no fsmonitor of the repository ever runs inside the hub.
	base := []string{"-C", dir, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"}
	cmd := exec.CommandContext(ctx, "git", append(base, args...)...)
	cmd.Env = env(dir)
	sys.Quiet(cmd)
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(errb.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("git %s: %s", args[0], msg)
	}
	return out.Bytes(), nil
}

// env is the environment git runs in: nothing inherited points it at another repository, and it
// never looks above dir's parent, so a folder that lost its .git never falls back to an enclosing
// repository (the workspace itself is one).
func env(dir string) []string {
	var out []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		switch k {
		case "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
			"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM":
			continue
		}
		out = append(out, kv)
	}
	return append(out, "GIT_TERMINAL_PROMPT=0", "LC_ALL=C", "GIT_CEILING_DIRECTORIES="+filepath.Dir(filepath.Clean(dir)))
}

// BlobHash is the git blob hash of content, as hash-object --no-filters answers it in a SHA-1
// repository.
func BlobHash(content []byte) string {
	h := sha1.New()
	fmt.Fprintf(h, "blob %d\x00", len(content))
	h.Write(content)
	return hex.EncodeToString(h.Sum(nil))
}

// IsOwnRepo says whether dir is the top of a git repository or worktree of its own, not a
// folder inside another repository.
func IsOwnRepo(dir string) bool {
	top, err := run(dir, nil, "rev-parse", "--show-toplevel")
	if err != nil {
		return false
	}
	a, err1 := filepath.EvalSymlinks(top)
	b, err2 := filepath.EvalSymlinks(dir)
	return err1 == nil && err2 == nil && a == b
}

// CommonDir answers the repository's own git folder, shared by all its worktrees, with links
// resolved: two folders with one common dir share their refs.
func CommonDir(dir string) (string, error) {
	out, err := run(dir, nil, "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return "", err
	}
	if real, err := filepath.EvalSymlinks(out); err == nil {
		out = real
	}
	return out, nil
}

// Keep writes content, exactly as given, into the object store of the repository at dir and
// keeps it alive under RefPrefix+<blob>. It answers the blob.
func Keep(dir string, content []byte) (string, error) {
	blob, err := run(dir, content, "hash-object", "-w", "--no-filters", "--stdin")
	if err != nil {
		return "", err
	}
	if _, err := run(dir, nil, "update-ref", RefPrefix+blob, blob); err != nil {
		return "", err
	}
	return blob, nil
}

// Blob answers the content of a blob the hub keeps in the repository at dir, byte for byte,
// read through its ref under RefPrefix: a blob the hub does not keep is not answered.
func Blob(dir, blob string) ([]byte, error) {
	if len(blob) < 40 || strings.Trim(blob, "0123456789abcdef") != "" {
		return nil, fmt.Errorf("%q is no blob", blob)
	}
	return runRaw(dir, nil, "cat-file", "blob", RefPrefix+blob)
}

// Drop deletes the hub's ref of one blob. A ref that is not there is no error.
func Drop(dir, blob string) error {
	if blob == "" {
		return nil
	}
	_, err := run(dir, nil, "update-ref", "-d", RefPrefix+blob)
	return err
}

// DropAll deletes every ref the hub keeps in the repository at dir.
func DropAll(dir string) error {
	if !IsOwnRepo(dir) {
		return nil
	}
	out, err := run(dir, nil, "for-each-ref", "--format=%(refname)", "refs/hub/")
	if err != nil {
		return err
	}
	for _, ref := range strings.Fields(out) {
		if _, err := run(dir, nil, "update-ref", "-d", ref); err != nil {
			return err
		}
	}
	return nil
}

// Refs lists the blobs the hub keeps in the repository at dir.
func Refs(dir string) ([]string, error) {
	out, err := run(dir, nil, "for-each-ref", "--format=%(refname)", "refs/hub/")
	if err != nil {
		return nil, err
	}
	var blobs []string
	for _, ref := range strings.Fields(out) {
		blobs = append(blobs, strings.TrimPrefix(ref, RefPrefix))
	}
	return blobs, nil
}

// Diff answers the diff from blob base to content, labelled with the item's path. An empty base
// diffs from nothing, so the whole file reads as added.
func Diff(dir, base string, content []byte, label string) (string, error) {
	if base == "" {
		empty, err := run(dir, []byte{}, "hash-object", "-w", "--stdin")
		if err != nil {
			return "", err
		}
		base = empty
	}
	now, err := run(dir, content, "hash-object", "-w", "--no-filters", "--stdin")
	if err != nil {
		return "", err
	}
	label = strings.TrimLeft(label, "-")
	out, err := run(dir, nil, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=approved/", "--dst-prefix=now/", base, now)
	if err != nil {
		return "", err
	}
	if out != "" {
		// git names blobs by their hashes; name them by the item instead.
		out = strings.NewReplacer("approved/"+base, "approved/"+label, "now/"+now, "now/"+label).Replace(out) + "\n"
	}
	return out, nil
}

// Head answers the commit HEAD names in dir; "" when it names none.
func Head(dir string) string {
	out, err := run(dir, nil, "rev-parse", "--verify", "-q", "HEAD^{commit}")
	if err != nil {
		return ""
	}
	return out
}

// MergeBase answers the best common commit of a and b in the repository at dir; "" when they
// have none, or either is "".
func MergeBase(dir, a, b string) string {
	if a == "" || b == "" {
		return ""
	}
	out, err := run(dir, nil, "merge-base", a, b)
	if err != nil {
		return ""
	}
	return out
}

// Files answers the blob of every plain file of a commit or tree, by its path, forward slashes,
// from the top. Links and submodules are left out. An empty treeish answers no file.
func Files(dir, treeish string) (map[string]string, error) {
	out := map[string]string{}
	if treeish == "" {
		return out, nil
	}
	raw, err := runRaw(dir, nil, "ls-tree", "-r", "-z", "--full-tree", treeish)
	if err != nil {
		return nil, err
	}
	for _, line := range bytes.Split(raw, []byte{0}) {
		meta, name, ok := bytes.Cut(line, []byte{'\t'})
		if !ok {
			continue
		}
		f := strings.Fields(string(meta))
		if len(f) != 3 || f[1] != "blob" || (f[0] != "100644" && f[0] != "100755") {
			continue
		}
		out[string(name)] = f[2]
	}
	return out, nil
}

// Listed answers the files of the working tree at dir that git tracks or would track: the index's
// and the untracked ones, without what a .gitignore of the tree ignores. No core.excludesFile and
// no .git/info/exclude is read.
func Listed(dir string) ([]string, error) {
	raw, err := runRaw(dir, nil, "-c", "core.excludesFile=/dev/null", "ls-files", "-z", "--cached", "--others", "--exclude-per-directory=.gitignore")
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []string
	for _, name := range bytes.Split(raw, []byte{0}) {
		if len(name) == 0 || seen[string(name)] {
			continue
		}
		seen[string(name)] = true
		out = append(out, string(name))
	}
	return out, nil
}

// Worktree is one worktree of a repository as git lists it: its folder, the commit its HEAD
// names ("" for none) and its branch ("" when HEAD is detached). Bare says the entry is a bare
// repository; Prunable that git would prune it (its folder is gone).
type Worktree struct {
	Path     string
	Head     string
	Branch   string
	Bare     bool
	Prunable bool
}

// WorktreeList answers the worktrees git knows of the repository at dir, as git worktree list
// names them: the main checkout first, then every linked worktree.
func WorktreeList(dir string) ([]Worktree, error) {
	out, err := run(dir, nil, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	var list []Worktree
	var cur *Worktree
	for _, line := range strings.Split(out, "\n") {
		key, value, _ := strings.Cut(line, " ")
		switch key {
		case "worktree":
			list = append(list, Worktree{Path: filepath.FromSlash(value)})
			cur = &list[len(list)-1]
		case "HEAD":
			if cur != nil && strings.Trim(value, "0") != "" {
				cur.Head = value
			}
		case "branch":
			if cur != nil {
				cur.Branch = strings.TrimPrefix(value, "refs/heads/")
			}
		case "bare":
			if cur != nil {
				cur.Bare = true
			}
		case "prunable":
			if cur != nil {
				cur.Prunable = true
			}
		}
	}
	return list, nil
}

// Object answers the content of any blob of the repository at dir, byte for byte.
func Object(dir, blob string) ([]byte, error) {
	if len(blob) < 40 || strings.Trim(blob, "0123456789abcdef") != "" {
		return nil, fmt.Errorf("%q is no blob", blob)
	}
	return runRaw(dir, nil, "cat-file", "blob", blob)
}

// Ignored answers which of the paths (inside dir, forward slashes) git ignores in the repository
// at dir, in one run: a path that matches the repository's ignore rules (.gitignore files,
// info/exclude) and that git does not track. A path that lies beyond a symbolic link, or starts
// with a colon, is not asked and is not ignored. The user's own ignore file is not read.
func Ignored(dir string, paths []string) (map[string]bool, error) {
	out := map[string]bool{}
	linked := map[string]bool{} // a folder inside dir -> a symbolic link is on its way
	var beyond func(folder string) bool
	beyond = func(folder string) bool {
		if folder == "." || folder == "" {
			return false
		}
		if v, ok := linked[folder]; ok {
			return v
		}
		v := beyond(filepath.ToSlash(filepath.Dir(filepath.FromSlash(folder))))
		if !v {
			if st, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(folder))); err == nil && st.Mode()&os.ModeSymlink != 0 {
				v = true
			}
		}
		linked[folder] = v
		return v
	}
	var stdin bytes.Buffer
	for _, p := range paths {
		// A path that starts with a colon would be read as pathspec magic: it is not asked.
		if p == "" || p[0] == ':' || strings.ContainsRune(p, 0) || beyond(filepath.ToSlash(filepath.Dir(filepath.FromSlash(p)))) {
			continue
		}
		stdin.WriteString(p)
		stdin.WriteByte(0)
	}
	if stdin.Len() == 0 {
		return out, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", "-C", dir, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
		"-c", "core.excludesFile=/dev/null", "check-ignore", "-z", "--stdin")
	cmd.Env = env(dir)
	sys.Quiet(cmd)
	cmd.Stdin = &stdin
	var raw, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &raw, &errb
	if err := cmd.Run(); err != nil {
		// 1 says that none of them is ignored.
		if ee, ok := err.(*exec.ExitError); ok && ee.ExitCode() == 1 {
			return out, nil
		}
		msg := strings.TrimSpace(errb.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("git check-ignore: %s", msg)
	}
	for _, name := range bytes.Split(raw.Bytes(), []byte{0}) {
		if len(name) > 0 {
			out[string(name)] = true
		}
	}
	return out, nil
}
