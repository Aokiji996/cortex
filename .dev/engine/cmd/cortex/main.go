//go:debug winsymlink=0

// Command cortex sets up a Cortex workspace on this machine and makes its projects. It is one
// program for Linux, macOS and Windows.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"hub/internal/workspace"
)

// version is set when a release is built.
var version = "dev"

const usage = `cortex setup [--no-service] [--no-vscode] [--read]   make this machine ready; run it again at any time
cortex check                                        say what is there, what is missing and whether it runs
cortex new <name> [--python <version>] [--no-vault] [--no-orca]
cortex new <name> --paper | --progress [--no-orca]  start a project
cortex link [<checkout>]                            link a project's checkout or worktree to the workspace
cortex unlink <folder>                              forget a worktree that is gone
cortex pack [<file>] [--no-data] [--list]           write the whole workspace into one file, for another device
cortex service install|start|stop|restart|remove|check|show
cortex servers [install|remove|restart|check] [<name>...]
                                                    the MCP servers Cortex runs once for every session
cortex run [--log]                                  run the hub, the papers service and those servers here, with no service
cortex phone [--width <px>] [--height <px>] [--sharp <1 to 3>] [--learn]
                                                    open the page in Orca in your phone's shape; the numbers are kept
cortex direct [<device> ...] [--port <n>] [--list]   let your own phone or tablet open the page over Tailscale, while it runs;
                                                    "always" in direct.local.json keeps it open
cortex orca <words>                                 run Orca's command line, wherever it lies here
cortex root                                         print the workspace's folder
cortex version

Every command takes --root <workspace>; without it, it is the workspace this program lies in.`

func main() { os.Exit(cli(os.Args[1:], os.Stdout, os.Stderr)) }

func cli(args []string, out, errw io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(errw, usage)
		return 2
	}
	name, args := args[0], args[1:]
	switch name {
	case "version", "--version":
		fmt.Fprintln(out, version)
		return 0
	case "help", "--help", "-h":
		fmt.Fprintln(out, usage)
		return 0
	}
	if name == "orca" {
		return workspace.Orca(args)
	}
	fs := flag.NewFlagSet("cortex "+name, flag.ContinueOnError)
	fs.SetOutput(errw)
	fs.Usage = func() { fmt.Fprintln(errw, usage) }
	root := fs.String("root", "", "")
	var act func(w *workspace.W, words []string) error
	most := 0
	switch name {
	case "setup":
		var s workspace.Setup
		fs.BoolVar(&s.NoService, "no-service", false, "")
		fs.BoolVar(&s.NoVSCode, "no-vscode", false, "")
		fs.BoolVar(&s.Read, "read", false, "")
		act = func(w *workspace.W, _ []string) error { return w.Setup(s) }
	case "check":
		act = func(w *workspace.W, _ []string) error {
			if !w.Check() {
				return errors.New("something is missing")
			}
			return nil
		}
	case "new":
		var p workspace.Project
		fs.BoolVar(&p.Paper, "paper", false, "")
		fs.BoolVar(&p.Progress, "progress", false, "")
		fs.StringVar(&p.Python, "python", "", "")
		fs.BoolVar(&p.NoVault, "no-vault", false, "")
		fs.BoolVar(&p.NoOrca, "no-orca", false, "")
		most = 1
		act = func(w *workspace.W, words []string) error {
			if len(words) == 0 {
				return errors.New("a new project needs a name")
			}
			p.Name = words[0]
			return w.New(p)
		}
	case "link":
		most = 1
		act = func(w *workspace.W, words []string) error {
			dir := "."
			if len(words) > 0 {
				dir = words[0]
			}
			ok, err := w.Link(dir)
			if err == nil && !ok {
				return errors.New("some of it was left as it is")
			}
			return err
		}
	case "unlink":
		most = 1
		act = func(w *workspace.W, words []string) error {
			if len(words) == 0 {
				return errors.New("name the folder of the worktree that is gone")
			}
			return w.Unlink(words[0])
		}
	case "pack":
		var p workspace.Pack
		fs.BoolVar(&p.List, "list", false, "")
		fs.BoolVar(&p.NoData, "no-data", false, "")
		most = 1
		act = func(w *workspace.W, words []string) error {
			if len(words) > 0 {
				p.File = words[0]
			}
			return w.Pack(p)
		}
	case "service":
		most = 1
		act = func(w *workspace.W, words []string) error {
			if len(words) == 0 {
				return errors.New("say what to do: install, start, stop, restart, remove, check or show")
			}
			return w.Manage(words[0])
		}
	case "servers":
		most = 9
		act = func(w *workspace.W, words []string) error {
			if len(words) == 0 {
				return w.Shared("", nil)
			}
			return w.Shared(words[0], words[1:])
		}
	case "phone":
		var p workspace.Phone
		fs.IntVar(&p.Width, "width", 0, "")
		fs.IntVar(&p.Height, "height", 0, "")
		fs.Float64Var(&p.Sharp, "sharp", 0, "")
		fs.BoolVar(&p.Learn, "learn", false, "")
		act = func(w *workspace.W, _ []string) error { return w.Phone(p) }
	case "direct":
		var d workspace.Direct
		fs.IntVar(&d.Port, "port", 0, "")
		fs.BoolVar(&d.List, "list", false, "")
		fs.BoolVar(&d.Kept, "kept", false, "") // how the service cortex-direct runs it
		most = 20
		act = func(w *workspace.W, words []string) error {
			d.Names = words
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			return w.Direct(ctx, d)
		}
	case "run":
		logs := fs.Bool("log", false, "")
		act = func(w *workspace.W, _ []string) error { return w.Run(context.Background(), *logs) }
	case "root":
		act = func(w *workspace.W, _ []string) error { fmt.Fprintln(out, w.Root); return nil }
	default:
		fmt.Fprintf(errw, "cortex: no command %q\n%s\n", name, usage)
		return 2
	}
	words, ok := parse(fs, args)
	if !ok {
		return 2
	}
	if len(words) > most {
		fmt.Fprintf(errw, "cortex %s: %q was not read\n", name, words[most])
		return 2
	}
	if *root == "" {
		*root = home()
	}
	w, err := workspace.Open(*root, out, errw)
	if err == nil {
		err = act(w, words)
	}
	if err != nil {
		fmt.Fprintf(errw, "cortex %s: %v\n", name, err)
		return 1
	}
	return 0
}

// parse reads the flags wherever they stand, before or after the words, and answers the words.
func parse(fs *flag.FlagSet, args []string) ([]string, bool) {
	var words []string
	for {
		if fs.Parse(args) != nil {
			return nil, false
		}
		if fs.NArg() == 0 {
			return words, true
		}
		words = append(words, fs.Arg(0))
		args = fs.Args()[1:]
	}
}

// home is the workspace this program lies in: <workspace>/.dev/bin/cortex.
func home() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	return filepath.Dir(filepath.Dir(filepath.Dir(exe)))
}
