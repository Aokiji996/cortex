package workspace

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"hub/internal/sys"
)

// Project is a new project as it is asked for.
type Project struct {
	Name     string
	Paper    bool   // a paper in 03-present
	Progress bool   // the project of the progress pages, in 03-present; the hub reads the one named "progress"
	Python   string // also make a conda environment .conda/envs/<name> with this Python
	NoVault  bool   // make no link in the vault
	NoOrca   bool   // do not register the project in Orca
}

var nameRule = regexp.MustCompile(`^[a-z][a-z0-9_-]*$`)

// Attributes is the .gitattributes a new project starts with: its text files have the same bytes on
// every system. Git for Windows would write them with CRLF, and an approval is for exact bytes.
const Attributes = "* text=auto eol=lf\n"

// openspec is the workspace's OpenSpec, or else the machine's own.
func (w *W) openspec() (string, error) {
	name := "openspec"
	if sys.Windows {
		name += ".cmd"
	}
	own := w.path(".dev", "bin", name)
	if st, err := os.Stat(own); err == nil && sys.Runnable(own, st) {
		return own, nil
	}
	if p, err := exec.LookPath("openspec"); err == nil {
		return p, nil
	}
	return "", errors.New("no openspec: run cortex setup first; a project cannot start without it")
}

func runIn(dir, program string, args ...string) error {
	cmd := exec.Command(program, args...)
	cmd.Dir = dir
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%s %s: %w\n%s", filepath.Base(program), args[0], err, strings.TrimSpace(string(out)))
	}
	return nil
}

// New starts a project in the standard format: a repository of its own with its first commit, the
// links to the workspace, and OpenSpec with the preset of its kind. Everything is checked before
// anything is made.
func (w *W) New(p Project) error {
	kind, folder := "project", "01-projects"
	switch {
	case p.Paper && p.Progress:
		return errors.New("--progress does not go with --paper: they are two different projects")
	case p.Paper:
		kind, folder = "paper", "03-present"
	case p.Progress:
		kind, folder = "progress", "03-present"
	}
	research := kind == "project"
	if p.Python != "" && !research {
		return fmt.Errorf("--python does not go with --%s: it has no conda environment", kind)
	}
	if !nameRule.MatchString(p.Name) {
		return fmt.Errorf("%q is not a project name: small letters, digits, \"-\" and \"_\", a letter first", p.Name)
	}
	dir := w.path(folder, p.Name)
	vault := w.path("00-brain", "01-project", p.Name)
	env := w.path(".conda", "envs", p.Name)
	conda := w.path(".conda", "bin", "conda")
	if sys.Windows {
		conda = w.path(".conda", "Scripts", "conda.exe")
	}
	free := []string{w.path("01-projects", p.Name), w.path("03-present", p.Name)}
	if research && !p.NoVault {
		free = append(free, vault)
	}
	if p.Python != "" {
		if _, err := os.Stat(conda); err != nil {
			return fmt.Errorf("%s is not there, so --python cannot be done", conda)
		}
		free = append(free, env)
	}
	for _, at := range free {
		if taken(at) {
			return fmt.Errorf("%s is already there", at)
		}
	}
	openspec, err := w.openspec()
	if err != nil {
		return err
	}
	if err := w.CanLink(); err != nil {
		return err
	}

	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if _, err := git(dir, "init", "-q"); err != nil {
		return err
	}
	readme := "# " + p.Name + "\n"
	if !research {
		b, err := os.ReadFile(w.path(".dev", "project", "readme-"+kind+".md"))
		if err != nil {
			return err
		}
		readme = strings.ReplaceAll(string(b), "{{name}}", p.Name)
	}
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte(readme), 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(dir, ".gitattributes"), []byte(Attributes), 0o644); err != nil {
		return err
	}
	if p.Progress {
		// Link knows the progress pages by openspec/progress, which is made only after it.
		if err := copyFile(w.path(".dev", "project", "gitignore-progress"), filepath.Join(dir, ".gitignore")); err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Join(dir, "media"), 0o755); err != nil {
			return err
		}
	}
	w.say("made", "%s", dir)
	if _, err := w.Link(dir); err != nil {
		return err
	}

	// Stock OpenSpec, and nothing for the CLIs: their OpenSpec skills are the workspace's.
	if err := runIn(dir, openspec, "init", "--tools", "none", "--no-animation", "."); err != nil {
		return err
	}
	w.say("made", "openspec/ (stock OpenSpec)")
	preset := map[string]string{"project": "research", "paper": "paper"}[kind]
	if preset != "" {
		if err := runIn(dir, openspec, "preset", "add", preset, w.path(".dev", "preset")); err != nil {
			return err
		}
		// OpenSpec wrote this machine's path.
		if err := w.presetLink(); err != nil {
			return err
		}
		if _, err := w.preset(dir, true); err != nil {
			return err
		}
	}
	areas := map[string][]string{
		"project":  {"specs/method", "specs/code", "related", "ideas", "experiments"},
		"paper":    {"paper"},
		"progress": {"progress"},
	}[kind]
	for _, area := range areas {
		if err := keepFolder(filepath.Join(dir, "openspec", filepath.FromSlash(area))); err != nil {
			return err
		}
	}
	made := "openspec/: " + strings.Join(areas, ", ")
	if preset != "" {
		made += "; preset " + preset
	}
	w.say("made", "%s", made)
	if research && !p.NoVault {
		if err := os.MkdirAll(filepath.Dir(vault), 0o755); err != nil {
			return err
		}
		if err := symlink(filepath.Join(dir, "openspec"), vault); err != nil {
			return err
		}
		w.say("linked", "%s -> %s", vault, filepath.Join(dir, "openspec"))
	}
	if _, err := git(dir, "add", "-A"); err != nil {
		return err
	}
	if _, err := git(dir, "commit", "-q", "-m", "Start "+p.Name+" in the Cortex "+kind+" format"); err != nil {
		return err
	}
	head, _ := git(dir, "log", "-1", "--format=%h %s")
	w.say("commit", "%s", head)

	if p.Python != "" {
		if err := runIn(dir, conda, "create", "-y", "-q", "-p", env, "python="+p.Python); err != nil {
			return err
		}
		w.say("made", "%s (Python %s)", env, p.Python)
	}
	if !p.NoOrca {
		if cli := orca(); cli != "" && runIn(dir, cli, "repo", "add", "--path", dir, "--json") == nil {
			w.say("orca", "registered as the project %s", p.Name)
		} else {
			fmt.Fprintf(w.Err, "orca     NOT registered: Orca did not answer; add the folder %s in Orca\n", dir)
		}
	}
	fmt.Fprintf(w.Out, "\nThe %s %s is ready: %s\n", map[string]string{"project": "project", "paper": "paper", "progress": "project of the progress pages"}[kind], p.Name, dir)
	switch kind {
	case "paper":
		fmt.Fprintf(w.Out, "Copy the LaTeX template into %s by hand, and commit it.\n", filepath.Join(dir, "openspec", "paper"))
	case "progress":
		fmt.Fprintln(w.Out, "A page is openspec/progress/<project>/<yy-mm-dd>.md; its media are media/<project>/.")
	}
	fmt.Fprintln(w.Out, "A worktree of it gets its links with: cortex link <worktree>")
	return nil
}

// orca is Orca's command line: the one Orca names in its own terminals, or where it lies.
func orca() string {
	p := os.Getenv("ORCA_CLI_COMMAND")
	if p == "" {
		p = sys.Orca()
	}
	if st, err := os.Stat(p); err != nil || !sys.Runnable(p, st) {
		return ""
	}
	return p
}

// Orca runs Orca's command line with the words given, in this terminal, and answers how it ended.
func Orca(args []string) int {
	cli := orca()
	if cli == "" {
		fmt.Fprintln(os.Stderr, "cortex orca: Orca's command line is not on this machine: install Orca (https://onorca.dev), and its command in Orca's settings")
		return 127
	}
	cmd := exec.Command(cli, forOrca(args)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	err := cmd.Run()
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit):
		return exit.ExitCode()
	case err != nil:
		fmt.Fprintln(os.Stderr, "cortex orca:", err)
		return 126
	}
	return 0
}

// forOrca is the words given with each path as Orca knows it. Orca knows a project by its real path alone, while the
// skills name the workspace as ~/.cortex, a link to it, and a shell leaves the ~ of path:~/… as it stands. Words for
// another machine's Orca are left alone: their paths are that machine's.
func forOrca(args []string) []string {
	user, err := os.UserHomeDir()
	if err != nil {
		return args
	}
	link := filepath.Join(user, ".cortex")
	onDisk := func(p string) string {
		if rest, ok := strings.CutPrefix(p, "~/"); ok {
			p = filepath.Join(user, filepath.FromSlash(rest))
		}
		if rest, ok := strings.CutPrefix(p, link); ok && (rest == "" || os.IsPathSeparator(rest[0])) {
			p = real(link) + rest
		}
		return p
	}
	out := slices.Clone(args)
	flag := ""
	for i, word := range out {
		name, value, joined := strings.Cut(word, "=")
		if !joined || !strings.HasPrefix(name, "--") {
			name, value, joined = flag, word, false
		}
		flag = word
		switch name {
		case "--environment", "--on":
			return args
		case "--repo", "--worktree", "--parent-worktree":
			p, ok := strings.CutPrefix(value, "path:")
			if !ok {
				continue
			}
			value = "path:" + onDisk(p)
		case "--path":
			value = onDisk(value)
		default:
			continue
		}
		if joined {
			value = name + "=" + value
		}
		out[i] = value
	}
	return out
}

// CanLink says whether this user can make links in the workspace, by making one.
func (w *W) CanLink() error {
	dir, err := os.MkdirTemp(w.path(".dev"), ".link-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	return symlink(dir, filepath.Join(dir, "link"))
}
