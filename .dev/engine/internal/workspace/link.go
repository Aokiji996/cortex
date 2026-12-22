// Package workspace makes and links what lies in a Cortex workspace: projects, their checkouts,
// and what this machine needs to run Cortex. It is the same on Linux, macOS and Windows.
package workspace

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"hub/internal/sys"
)

// W is a workspace: its top folder, and where its commands say what they do.
type W struct {
	Root     string // the full path of the workspace, links resolved
	Out, Err io.Writer
}

// Open answers the workspace at root, which must hold .dev.
func Open(root string, out, errw io.Writer) (*W, error) {
	abs, err := filepath.Abs(root)
	if err == nil {
		abs, err = filepath.EvalSymlinks(abs)
	}
	if err != nil {
		return nil, fmt.Errorf("no workspace at %s: %w", root, err)
	}
	if st, err := os.Stat(filepath.Join(abs, ".dev")); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("%s is no Cortex workspace: it has no folder .dev", abs)
	}
	return &W{Root: abs, Out: out, Err: errw}, nil
}

func (w *W) path(parts ...string) string {
	return filepath.Join(append([]string{w.Root}, parts...)...)
}

// say writes one line: a word of what happened in a column of its own, then what it is about.
func (w *W) say(word, format string, a ...any) {
	fmt.Fprintf(w.Out, "%-8s %s\n", word, fmt.Sprintf(format, a...))
}

func (w *W) refuse(format string, a ...any) {
	fmt.Fprintf(w.Err, "REFUSED  %s\n", fmt.Sprintf(format, a...))
}

func git(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		if msg := strings.TrimSpace(errb.String()); msg != "" {
			return "", fmt.Errorf("git %s: %s", args[0], msg)
		}
		return "", fmt.Errorf("git %s: %w", args[0], err)
	}
	return strings.TrimRight(out.String(), "\r\n"), nil
}

func isDir(p string) bool { st, err := os.Stat(p); return err == nil && st.IsDir() }
func isLink(p string) bool {
	st, err := os.Lstat(p)
	return err == nil && st.Mode()&fs.ModeSymlink != 0
}
func taken(p string) bool { _, err := os.Lstat(p); return err == nil }

// real is a path with its links resolved, or the path itself where that cannot be done.
func real(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return filepath.Clean(p)
}

// leadsTo says whether link is a link to target.
func leadsTo(link, target string) bool {
	to, err := os.Readlink(link)
	return err == nil && filepath.Clean(to) == filepath.Clean(target)
}

// errLinks is said where Windows lets this user make no link. A junction would need no right, but
// git removes a worktree by going through its junctions, and would empty the folders they lead to.
var errLinks = errors.New("Windows lets you make no links: turn on Developer Mode (Settings, System, For developers), then run this again")

func symlink(target, link string) error {
	err := os.Symlink(target, link)
	if err != nil && sys.Windows {
		return errLinks
	}
	return err
}

// links are what a checkout gets as links to the workspace; a paper gets the first five alone.
var links = []string{"CLAUDE.md", "AGENTS.md", ".claude", ".codex", ".mcp.json", ".ckpts", ".data"}

const (
	runLinks = 5 // where the links of a research project alone begin
	copyMark = ".cortex-copy"
)

// Link puts a checkout, a project's folder or one of its worktrees, into the standard format: the
// links to the workspace, the copy of .agents, the run folders, Codex's trust in the folder, and
// the standard .gitignore where it has none. A paper, a project of 03-present, gets no run
// folders; a worktree of the progress pages also gets media, a link to the main checkout's media
// folder. It can be run again at any time and never replaces what is not its own; what stood in
// its way makes it answer false.
func (w *W) Link(checkout string) (bool, error) {
	dir, err := filepath.Abs(checkout)
	if err != nil {
		return false, err
	}
	if !isDir(dir) {
		return false, fmt.Errorf("%s is no folder", dir)
	}
	if real(dir) == w.Root {
		return false, fmt.Errorf("%s is the workspace itself, not a project", dir)
	}
	if top, err := git(dir, "rev-parse", "--show-toplevel"); err != nil || real(top) != real(dir) {
		return false, fmt.Errorf("%s is not the top folder of a git checkout", dir)
	}
	common, err := git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return false, err
	}
	// A worktree lies outside the workspace: where its main checkout lies says what it is.
	main := real(filepath.Dir(filepath.FromSlash(common)))
	present := strings.HasPrefix(main, w.path("03-present")+string(filepath.Separator))
	media := filepath.Join(main, "media")
	progress := present && isDir(filepath.Join(dir, "openspec", "progress")) && isDir(media) && !isLink(media)

	ok := true
	blocked := func(name string) {
		w.refuse("%s: something else is already there, left as it is", name)
		ok = false
	}
	if err := w.copyAgents(dir, blocked); err != nil {
		return false, err
	}
	names := links
	if present {
		names = links[:runLinks]
	}
	type link struct{ name, target string }
	want := []link{}
	for _, name := range names {
		if _, err := os.Stat(w.path(name)); err != nil {
			w.say("skipped", "%s: the workspace has none", name)
			continue
		}
		want = append(want, link{name, w.path(name)})
	}
	if progress && real(dir) != main {
		want = append(want, link{"media", media})
	}
	for _, l := range want {
		at := filepath.Join(dir, l.name)
		if in(w.Root, main) && w.stale(at, l.target) {
			if err := os.Remove(at); err != nil {
				return false, err
			}
		}
		switch {
		case leadsTo(at, l.target):
			w.say("ok", "%s", l.name)
		case taken(at):
			blocked(l.name)
		default:
			if err := symlink(l.target, at); err != nil {
				return false, err
			}
			w.say("linked", "%s -> %s", l.name, l.target)
		}
	}
	if !present {
		for _, run := range []string{"exps", "logs", "ckpts"} {
			if err := keepFolder(filepath.Join(dir, run)); err != nil {
				return false, err
			}
		}
		w.say("ok", "exps/ logs/ ckpts/")
	}
	if err := w.trust(dir); err != nil {
		return false, err
	}
	if ignore := filepath.Join(dir, ".gitignore"); !taken(ignore) {
		from, what := "gitignore", "the standard one"
		if progress {
			from, what = "gitignore-progress", "the standard one of the progress pages"
		} else if present {
			from, what = "gitignore-paper", "the standard one of a paper"
		}
		if err := copyFile(w.path(".dev", "project", from), ignore); err != nil {
			return false, err
		}
		w.say("written", ".gitignore (%s)", what)
	}
	return ok, nil
}

// copyAgents makes .agents a copy, not a link: Antigravity loads no skill through a link. The copy
// carries a mark, and a marked copy is brought up to date.
func (w *W) copyAgents(dir string, blocked func(string)) error {
	src, dst := w.path(".agents"), filepath.Join(dir, ".agents")
	if !isDir(src) {
		w.say("skipped", ".agents: the workspace has none")
		return nil
	}
	word, what := "copied", ".agents"
	switch {
	case leadsTo(dst, src): // a link of the earlier format
		if err := os.Remove(dst); err != nil {
			return err
		}
		what = ".agents (it was a link)"
	case isDir(dst) && !isLink(dst) && taken(filepath.Join(dst, copyMark)):
		word, what = "ok", ".agents (copy brought up to date)"
	case taken(dst):
		blocked(".agents")
		return nil
	}
	if err := mirror(src, dst); err != nil {
		return err
	}
	note := fmt.Sprintf("copy of %s; written by cortex link, changes here are lost at its next run\n", src)
	if err := os.WriteFile(filepath.Join(dst, copyMark), []byte(note), 0o644); err != nil {
		return err
	}
	w.say(word, "%s", what)
	return nil
}

// mirror makes dst hold what src holds and nothing else but the mark.
func mirror(src, dst string) error {
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return err
	}
	have, err := os.ReadDir(dst)
	if err != nil {
		return err
	}
	for _, d := range have {
		if d.Name() == copyMark {
			continue
		}
		if st, err := os.Lstat(filepath.Join(src, d.Name())); err != nil || st.Mode().Type() != d.Type() {
			if err := os.RemoveAll(filepath.Join(dst, d.Name())); err != nil {
				return err
			}
		}
	}
	list, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, d := range list {
		from, to := filepath.Join(src, d.Name()), filepath.Join(dst, d.Name())
		switch {
		case d.IsDir():
			err = mirror(from, to)
		case d.Type()&fs.ModeSymlink != 0:
			target, rerr := os.Readlink(from)
			if rerr != nil {
				return rerr
			}
			if !leadsTo(to, target) {
				os.Remove(to)
				err = symlink(target, to)
			}
		default:
			err = copyFile(from, to)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// copyFile writes a file as another one is, unless it is that already.
func copyFile(from, to string) error {
	b, err := os.ReadFile(from)
	if err != nil {
		return err
	}
	st, err := os.Stat(from)
	if err != nil {
		return err
	}
	if old, err := os.ReadFile(to); err == nil && bytes.Equal(old, b) {
		return os.Chmod(to, st.Mode().Perm())
	}
	if err := os.WriteFile(to, b, st.Mode().Perm()); err != nil {
		return err
	}
	return os.Chmod(to, st.Mode().Perm())
}

// keepFolder makes a folder that git keeps while it is empty.
func keepFolder(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	keep := filepath.Join(dir, ".gitkeep")
	if taken(keep) {
		return nil
	}
	return os.WriteFile(keep, nil, 0o644)
}

func codexConfig() (string, error) {
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		user, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		home = filepath.Join(user, ".codex")
	}
	return filepath.Join(home, "config.toml"), nil
}

// trustHeader is the entry of a folder in Codex's config. A Windows path is written as a literal
// string, since a backslash in a basic one begins an escape.
func trustHeader(dir string) string {
	if strings.Contains(dir, `\`) {
		return `[projects.'` + dir + `']`
	}
	return `[projects."` + dir + `"]`
}

const trusted = `trust_level = "trusted"`

// trust adds a folder to those Codex trusts: it reads a project's own config, and so the MCP
// servers there, only in a trusted folder. An entry that is there, trusted or not, stays.
func (w *W) trust(dir string) error {
	config, err := codexConfig()
	if err != nil {
		return err
	}
	b, err := os.ReadFile(config)
	if err != nil {
		w.say("skipped", "Codex trust: %s is not there", config)
		return nil
	}
	for _, line := range lines(b) {
		if line == trustHeader(dir) {
			w.say("ok", "Codex trust")
			return nil
		}
	}
	f, err := os.OpenFile(config, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(f, "\n%s\n%s\n", trustHeader(dir), trusted)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		w.say("trusted", "%s in %s", dir, config)
	}
	return err
}

func lines(b []byte) []string {
	return strings.Split(strings.ReplaceAll(strings.TrimSuffix(string(b), "\n"), "\r\n", "\n"), "\n")
}

// Unlink forgets a checkout that is gone: the trust Link gave its folder in Codex's config.
// Nothing else outlives a removed worktree. It is refused while the folder is there.
func (w *W) Unlink(dir string) error {
	if !filepath.IsAbs(dir) {
		return fmt.Errorf("%s: a full path is needed", dir)
	}
	if _, err := os.Stat(dir); err == nil {
		return fmt.Errorf("%s is still there: remove the worktree first", dir)
	}
	config, err := codexConfig()
	if err != nil {
		return err
	}
	b, err := os.ReadFile(config)
	if err != nil {
		w.say("skipped", "Codex trust: %s is not there", config)
		return nil
	}
	list, at := lines(b), -1
	for i, line := range list {
		if line == trustHeader(dir) {
			at = i
		}
	}
	if at < 0 {
		w.say("ok", "no Codex trust for %s", dir)
		return nil
	}
	// The entry goes only where it holds the trust alone: any other key under it is the user's.
	end := at + 2
	if at+1 >= len(list) || list[at+1] != trusted || (end < len(list) && list[end] != "" && !strings.HasPrefix(list[end], "[")) {
		fmt.Fprintf(w.Err, "left     Codex trust for %s: its entry holds more than the trust, so it stays\n", dir)
		return nil
	}
	if at > 0 && list[at-1] == "" {
		at--
	}
	list = append(list[:at:at], list[end:]...)
	text := strings.Join(list, "\n")
	if text != "" {
		text += "\n"
	}
	if err := os.WriteFile(config, []byte(text), 0o600); err != nil {
		return err
	}
	w.say("forgot", "Codex trust for %s", dir)
	return nil
}
