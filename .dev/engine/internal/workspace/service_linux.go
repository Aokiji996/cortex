package workspace

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// On Linux the two programs are systemd user units.

func unitFile(name string) (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, ".config", "systemd", "user", name+".service"), err
}

// word writes one word of a unit's command line.
func word(s string) string {
	s = strings.ReplaceAll(s, "%", "%%")
	if strings.ContainsAny(s, " \t\"'\\") {
		return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
	}
	return s
}

func (w *W) unit(s Service) string {
	line := []string{":" + word(s.Bin)}
	for _, a := range s.Args {
		line = append(line, word(a))
	}
	after := "network.target"
	if s.After != "" {
		after += " " + s.After + ".service"
	}
	by, again := "cortex service install", "After a new build: cortex service restart"
	how := "on-failure"
	if s.Always {
		by, again, how = "cortex servers install", "After a change of its keys: cortex servers restart", "always"
	}
	own := ""
	for _, v := range s.variables() {
		own += "Environment=" + word(v) + "\n"
	}
	return fmt.Sprintf(`# Written by %s, which writes it again.
# %s

[Unit]
Description=%s
After=%s
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
WorkingDirectory=%s
Environment=PATH=/usr/local/bin:/usr/bin:/bin
%sExecStart=%s
Restart=%s
RestartSec=3
TimeoutStopSec=15

[Install]
WantedBy=default.target
`, by, again, s.About, after, strings.ReplaceAll(w.Root, "%", "%%"), own, strings.Join(line, " "), how)
}

func (w *W) show() error {
	for _, s := range append(w.Services(), w.always()...) {
		fmt.Fprintf(w.Out, "== %s.service\n%s\n", s.Name, w.unit(s))
	}
	return nil
}

func systemd() error {
	if run("systemctl", "--user", "show-environment") != nil {
		return errNoManager
	}
	return nil
}

// install writes the units, enables them and starts them. Without always, one that runs already as it
// is written is not started again.
func (w *W) install(list []Service, always bool) error {
	if err := systemd(); err != nil {
		return err
	}
	var again, same []Service
	for _, s := range list {
		file, err := unitFile(s.Name)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		text := []byte(w.unit(s))
		if old, err := os.ReadFile(file); always || err != nil || !bytes.Equal(old, text) {
			again = append(again, s)
		} else {
			same = append(same, s)
		}
		if err := os.WriteFile(file, text, 0o644); err != nil {
			return err
		}
	}
	if err := run("systemctl", "--user", "daemon-reload"); err != nil {
		return err
	}
	for _, s := range list {
		if err := run("systemctl", "--user", "enable", s.Name+".service"); err != nil {
			return err
		}
	}
	if err := w.control("restart", again); err != nil {
		return err
	}
	return w.control("start", same)
}

// placed says whether a service was installed.
func placed(s Service) bool {
	file, err := unitFile(s.Name)
	return err == nil && taken(file)
}

// drop takes services away.
func (w *W) drop(list []Service) error { return w.control("remove", list) }

func (w *W) control(what string, list []Service) error {
	if err := systemd(); err != nil {
		return err
	}
	for _, s := range list {
		if what == "remove" {
			file, err := unitFile(s.Name)
			if err != nil {
				return err
			}
			run("systemctl", "--user", "disable", "--now", s.Name+".service")
			if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
				return err
			}
			continue
		}
		if err := run("systemctl", "--user", what, s.Name+".service"); err != nil {
			return err
		}
	}
	if what == "remove" {
		return run("systemctl", "--user", "daemon-reload")
	}
	return nil
}
