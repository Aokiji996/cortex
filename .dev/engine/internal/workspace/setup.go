package workspace

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"hub/internal/sys"
)

// Setup is what this machine gets, and what it does not.
type Setup struct {
	NoService bool // leave the background services alone
	NoVSCode  bool // leave VS Code alone
	Read      bool // also make the Python environment of the read harness, with uv
}

// Folders are the user's own: made empty, kept out of git.
var folders = []string{"00-brain", "01-projects", "03-present", "04-release", ".settings", ".data", ".ckpts", ".dev/var"}

// Setup makes this machine ready for the workspace. Every step looks first, leaves what is right,
// and can be run again at any time; nothing of another workspace or of the user's is replaced.
func (w *W) Setup(s Setup) error {
	if err := w.CanLink(); err != nil {
		return err
	}
	skill := w.path(".claude", "skills", "openspec")
	if isLink(skill) && !isDir(skill) {
		if err := w.mend(); err != nil {
			return err
		}
	}
	if taken(skill) && !isDir(skill) {
		return errors.New("git wrote this checkout's links as plain files: run git config core.symlinks true, then git checkout -- .claude, then this again")
	}
	if err := w.home(); err != nil {
		return err
	}
	for _, f := range folders {
		mode := os.FileMode(0o755)
		if f == ".settings" {
			mode = 0o700 // keys lie here
		}
		if err := os.MkdirAll(w.path(filepath.FromSlash(f)), mode); err != nil {
			return err
		}
	}
	w.say("ok", "the workspace's folders in %s", w.Root)
	if err := w.presetLink(); err != nil {
		return err
	}
	if err := w.Settle(); err != nil {
		return err
	}
	if err := w.configs(); err != nil {
		return err
	}
	if err := w.commands(); err != nil {
		return err
	}
	if s.Read {
		if err := w.python(); err != nil {
			return err
		}
	}
	if !s.NoVSCode {
		w.vscode()
	}
	if s.NoService {
		return nil
	}
	err := w.Manage("install")
	if errors.Is(err, errNoManager) {
		fmt.Fprintf(w.Err, "note     %v\n", err)
		return nil
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(w.Out, "\nCortex is ready: %s\n", Page())
	return nil
}

// home makes ~/.cortex, the link by which every skill and rule names the workspace: it is the same
// on every machine, wherever the workspace lies.
func (w *W) home() error {
	user, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	at := filepath.Join(user, ".cortex")
	switch {
	case taken(at) && real(at) == w.Root:
		w.say("ok", "%s", at)
	case isLink(at) && isGone(at): // where a workspace lay before it was moved
		if err := os.Remove(at); err != nil {
			return err
		}
		if err := symlink(w.Root, at); err != nil {
			return err
		}
		w.say("linked", "%s -> %s (it led to a folder that is gone)", at, w.Root)
	case taken(at):
		return fmt.Errorf("%s is there and leads to %s, not to this workspace: remove it first if this one is to take its place", at, real(at))
	default:
		if err := symlink(w.Root, at); err != nil {
			return err
		}
		w.say("linked", "%s -> %s", at, w.Root)
	}
	return nil
}

// server is one MCP server as mcp.local.json names it: an address, or a program.
type server struct {
	URL     string            `json:"url,omitempty"`
	Command string            `json:"command,omitempty"`
	Args    []string          `json:"args,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	Run     bool              `json:"run,omitempty"` // Cortex runs it itself, at URL (servers.go)
}

const localServers = "mcp.local.json"

// servers reads the user's own MCP servers from mcp.local.json. Where that file is not there yet
// and an earlier .mcp.json names servers, they are taken over into it.
func (w *W) servers() (map[string]server, error) {
	var f struct {
		Servers map[string]server `json:"servers"`
	}
	b, err := os.ReadFile(w.path(localServers))
	if err == nil {
		if err := json.Unmarshal(b, &f); err != nil {
			return nil, fmt.Errorf("%s does not read: %w", localServers, err)
		}
		delete(f.Servers, "hub")
		return f.Servers, nil
	}
	if !os.IsNotExist(err) {
		return nil, err
	}
	var old struct {
		Servers map[string]server `json:"mcpServers"`
	}
	b, err = os.ReadFile(w.path(".mcp.json"))
	if err != nil {
		return nil, nil
	}
	if err := json.Unmarshal(b, &old); err != nil {
		return nil, fmt.Errorf(".mcp.json does not read: %w", err)
	}
	delete(old.Servers, "hub")
	if len(old.Servers) == 0 {
		return nil, nil
	}
	f.Servers = old.Servers
	if err := os.WriteFile(w.path(localServers), pretty(f), 0o600); err != nil {
		return nil, err
	}
	w.say("written", "%s: the %d servers .mcp.json named beside the hub", localServers, len(f.Servers))
	return f.Servers, nil
}

func pretty(v any) []byte {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.SetIndent("", "  ")
	e.Encode(v)
	return b.Bytes()
}

// quote writes a TOML string: a JSON string is one.
func quote(s string) string { return strings.TrimSpace(string(pretty(s))) }

// configs writes how each CLI finds its MCP servers: the hub, with the CLI's own type, and the
// user's own servers. The files name this machine's paths, so git does not keep them; one that an
// earlier version of the workspace still tracks is left as it is. Antigravity reads no such file:
// its hub is named in the user's own settings (antigravity).
func (w *W) configs() error {
	own, err := w.servers()
	if err != nil {
		return err
	}
	names := []string{}
	for n := range own {
		names = append(names, n)
	}
	sort.Strings(names)
	hub := w.path(".dev", "bin", sys.Exe("hub"))
	as := func(client string) []string { return []string{"mcp", "--client", client} }

	claude := map[string]any{"hub": server{Command: hub, Args: as("cc")}}
	agy := map[string]any{"hub": server{Command: hub, Args: as("ag")}}
	var toml strings.Builder
	args := func(list []string) string {
		q := []string{}
		for _, a := range list {
			q = append(q, quote(a))
		}
		return "[" + strings.Join(q, ", ") + "]"
	}
	fmt.Fprintf(&toml, "# Written by cortex setup, which writes it again: your own servers go into %s.\n\n", localServers)
	fmt.Fprintf(&toml, "[mcp_servers.hub]\ncommand = %s\nargs = %s\n", quote(hub), args(as("cx")))
	toml.WriteString("# Codex hands an MCP server only a fixed set of variables and those named here.\n")
	toml.WriteString("env_vars = [\"HUB_URL\", \"ORCA_TERMINAL_HANDLE\"]\nstartup_timeout_sec = 60\n")
	for _, n := range names {
		s := own[n]
		s.Run = false // ours alone
		agy[n] = s
		fmt.Fprintf(&toml, "\n[mcp_servers.%s]\n", quote(n))
		if s.URL != "" {
			claude[n] = map[string]string{"type": "http", "url": s.URL}
			fmt.Fprintf(&toml, "url = %s\n", quote(s.URL))
		} else {
			claude[n] = s
			fmt.Fprintf(&toml, "command = %s\nargs = %s\n", quote(s.Command), args(s.Args))
			if len(s.Env) > 0 {
				keys := []string{}
				for k := range s.Env {
					keys = append(keys, k)
				}
				sort.Strings(keys)
				pairs := []string{}
				for _, k := range keys {
					pairs = append(pairs, quote(k)+" = "+quote(s.Env[k]))
				}
				fmt.Fprintf(&toml, "env = { %s }\n", strings.Join(pairs, ", "))
			}
		}
		toml.WriteString("startup_timeout_sec = 60\n")
	}
	for _, f := range []struct {
		path string
		text []byte
	}{
		{".mcp.json", pretty(map[string]any{"mcpServers": claude})},
		{".codex/config.toml", []byte(toml.String())},
		{".agents/mcp_config.json", pretty(map[string]any{"mcpServers": agy})},
	} {
		if _, err := git(w.Root, "ls-files", "--error-unmatch", f.path); err == nil {
			w.say("left", "%s: git tracks it here", f.path)
			continue
		}
		at := w.path(filepath.FromSlash(f.path))
		if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(at, f.text, 0o600); err != nil {
			return err
		}
		w.say("written", "%s (hub%s)", f.path, strings.Join(append([]string{""}, names...), ", "))
	}
	w.antigravity(hub, as("ag"))
	return nil
}

// antigravityCLI is Antigravity's command. It takes its MCP servers from the user's own settings
// alone and reads no file of a workspace, so the hub is named there, by the command itself.
var antigravityCLI = "agy"

// antigravity names this workspace's hub among Antigravity's servers. They are the user's, the same
// in every folder: the hub's tools take the project by name, so the entry serves wherever an agent
// starts. An entry that is right is left. One whose program is gone, where a workspace lay before,
// is written again. One that leads to another program that is there is the user's and is left.
// Antigravity is optional: what fails here is said, and setup goes on.
func (w *W) antigravity(hub string, args []string) {
	if antigravityCLI == "" {
		return
	}
	cli, err := exec.LookPath(antigravityCLI)
	if err != nil {
		return // no Antigravity on this machine
	}
	out, err := exec.Command(cli, "mcp", "list").Output()
	if err != nil {
		fmt.Fprintf(w.Err, "note     Antigravity's servers do not list (%s mcp list): %v\n", antigravityCLI, err)
		return
	}
	tail := " " + strings.Join(args, " ")
	want := strings.Join(strings.Fields(hub), " ") + tail
	// A row reads: name, type, status, then the command with its arguments.
	for _, line := range strings.Split(string(out), "\n") {
		row := strings.Fields(line)
		if len(row) < 4 || row[0] != "hub" {
			continue
		}
		have := strings.Join(row[3:], " ")
		if have == want {
			w.say("ok", "Antigravity's server hub")
			return
		}
		if at := strings.TrimSuffix(have, tail); taken(at) {
			w.say("left", "Antigravity's server hub: it leads to %s, not to this workspace (%s mcp remove hub, then this again, if this one is to take its place)", at, antigravityCLI)
			return
		}
	}
	add := append([]string{"mcp", "add", "hub", "--", hub}, args...)
	if out, err := exec.Command(cli, add...).CombinedOutput(); err != nil {
		fmt.Fprintf(w.Err, "note     Antigravity did not take the hub (%s mcp add): %s\n", antigravityCLI, strings.TrimSpace(string(out)))
		return
	}
	w.say("written", "Antigravity's server hub (%s mcp add)", antigravityCLI)
}

// commands puts cortex and openspec where the shell finds them. OpenSpec comes with the release,
// in .dev/bin/openspec-pkg, or from its submodule (.dev/vendor/sync.sh), and runs on Node.
func (w *W) commands() error {
	name := "openspec"
	if sys.Windows {
		name += ".cmd"
	}
	own, script := w.path(".dev", "bin", name), w.path(".dev", "bin", "openspec-pkg", "node_modules", "@fission-ai", "openspec", "bin", "openspec.js")
	if !taken(script) && isDir(w.path(".dev", "vendor", "openspec", "dist")) {
		script = w.path(".dev", "vendor", "openspec", "bin", "openspec.js")
	}
	if _, err := os.Stat(script); err == nil {
		node, err := exec.LookPath("node")
		if err != nil {
			return errors.New("Node.js is not there, and OpenSpec runs on it: install Node 22 or later (https://nodejs.org), then run this again")
		}
		text := fmt.Sprintf("#!/bin/sh\n# Written by cortex setup.\nexec '%s' '%s' \"$@\"\n", node, script)
		if sys.Windows {
			text = fmt.Sprintf("@\"%s\" \"%s\" %%*\r\n", node, script)
		}
		if err := os.WriteFile(own, []byte(text), 0o755); err != nil {
			return err
		}
		w.say("written", ".dev/bin/%s", name)
	}
	if sys.Windows {
		return nil // the installer puts .dev\bin on the user's PATH
	}
	user, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	bin := filepath.Join(user, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		return err
	}
	for _, c := range []string{"cortex", "openspec"} {
		target, at := w.path(".dev", "bin", c), filepath.Join(bin, c)
		found, _ := exec.LookPath(c)
		if to, err := os.Readlink(at); err == nil && isGone(at) && strings.HasSuffix(filepath.ToSlash(to), "/.dev/bin/"+c) {
			os.Remove(at) // it led to where the workspace lay before
		}
		switch {
		case !taken(target):
			fmt.Fprintf(w.Err, "missing  .dev/bin/%s\n", c)
		case leadsTo(at, target):
			w.say("ok", "%s", at)
		case taken(at) || found != "":
			fmt.Fprintf(w.Err, "left     the command %s of this machine is another one (%s); Cortex's own is %s\n", c, found, target)
		default:
			if err := symlink(target, at); err != nil {
				return err
			}
			w.say("linked", "%s -> %s", at, target)
		}
	}
	if !strings.Contains(string(filepath.ListSeparator)+os.Getenv("PATH")+string(filepath.ListSeparator), string(filepath.ListSeparator)+bin+string(filepath.ListSeparator)) {
		fmt.Fprintf(w.Err, "note     %s is not on your PATH: add it in your shell's profile\n", bin)
	}
	return nil
}

// vscode installs the review extension where VS Code's command line is found.
func (w *W) vscode() {
	vsix := w.path(".dev", "bin", "cortex-review.vsix")
	if _, err := os.Stat(vsix); err != nil {
		w.say("skipped", "VS Code: there is no built extension")
		return
	}
	code, err := exec.LookPath("code")
	if err != nil {
		code = "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
		if _, err := os.Stat(code); err != nil {
			w.say("skipped", "VS Code: its command `code` is not on PATH; the extension is %s", vsix)
			return
		}
	}
	if err := run(code, "--install-extension", vsix, "--force"); err != nil {
		fmt.Fprintf(w.Err, "left     VS Code: %v\n", err)
		return
	}
	w.say("ok", "the extension Cortex Review in VS Code")
}

// python makes the environment the read harness's scripts run in.
func (w *W) python() error {
	env := w.path(".uv", "envs", "read")
	if exec.Command(pythonIn(env), "-c", "").Run() != nil { // not there, or made where the workspace lay before
		if err := w.uv("venv", "--quiet", "--clear", "--python", "3.12", env); err != nil {
			return err
		}
	}
	if err := w.uv("pip", "install", "--quiet", "--python", env, "-r", w.path(".dev", "harness", "read", "requirements.txt")); err != nil {
		return err
	}
	// The skills name it by one path on every system, .uv/envs/read/bin/python. Windows keeps its
	// programs in Scripts, so bin leads there.
	if bin := filepath.Join(env, "bin"); runtime.GOOS == "windows" {
		if _, err := os.Lstat(bin); os.IsNotExist(err) {
			if err := os.Symlink("Scripts", bin); err != nil {
				return err
			}
		}
	}
	w.say("ok", "%s, the read harness's Python", env)
	return nil
}

// Check says how this machine stands: what Cortex needs, what it can use, and whether it runs. It
// answers false when something it needs is missing.
func (w *W) Check() bool {
	ok := true
	need := func(name, why string, args ...string) {
		p, err := exec.LookPath(name)
		if err != nil {
			fmt.Fprintf(w.Err, "missing  %s: %s\n", name, why)
			ok = false
			return
		}
		out, _ := exec.Command(p, args...).Output()
		w.say("ok", "%s", strings.TrimSpace(name+" "+strings.TrimPrefix(strings.TrimSpace(string(out)), name+" ")))
	}
	can := func(found bool, name, why string) {
		if found {
			w.say("ok", "%s", name)
		} else {
			w.say("optional", " %s is not there: %s", name, why)
		}
	}
	has := func(name string) bool { _, err := exec.LookPath(name); return err == nil }
	need("git", "Cortex keeps everything in git", "--version")
	need("node", "OpenSpec runs on it", "--version")
	can(orca() != "", "Orca", "agents are started and woken through it (https://onorca.dev)")
	for _, a := range [][2]string{{"claude", "Claude Code"}, {"codex", "Codex"}, {"agy", "Antigravity"}} {
		can(has(a[0]), a[1], "no agent of this type can work here")
	}
	can(has("latexmk"), "latexmk", "papers are not built")
	can(has("uv"), "uv", "the read harness's Python cannot be made")
	if err := w.CanLink(); err != nil {
		fmt.Fprintf(w.Err, "missing  %v\n", err)
		ok = false
	}
	if user, err := os.UserHomeDir(); err == nil && real(filepath.Join(user, ".cortex")) != w.Root {
		fmt.Fprintln(w.Err, "missing  ~/.cortex does not lead to this workspace: run cortex setup")
		ok = false
	}
	if err := w.Built(); err != nil {
		fmt.Fprintf(w.Err, "missing  %v\n", err)
		return false
	}
	if err := w.Answering(0); err != nil {
		fmt.Fprintf(w.Err, "missing  %v\n", err)
		return false
	}
	if servers, err := w.shared(); err != nil {
		fmt.Fprintf(w.Err, "missing  %v\n", err)
		ok = false
	} else if len(servers) > 0 && w.Shared("check", nil) != nil {
		ok = false
	}
	return w.openTo(askTailscale, 0) && ok
}
