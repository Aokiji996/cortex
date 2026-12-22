package workspace

import (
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
	return fmt.Sprintf(`# Written by cortex service install, which writes it again.
# After a new build: cortex service restart

[Unit]
Description=%s
After=%s
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
WorkingDirectory=%s
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=%s
Restart=on-failure
RestartSec=3
TimeoutStopSec=15

[Install]
WantedBy=default.target
`, s.About, after, strings.ReplaceAll(w.Root, "%", "%%"), strings.Join(line, " "))
}

func (w *W) show() error {
	for _, s := range w.Services() {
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

func (w *W) install() error {
	if err := systemd(); err != nil {
		return err
	}
	for _, s := range w.Services() {
		file, err := unitFile(s.Name)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(file, []byte(w.unit(s)), 0o644); err != nil {
			return err
		}
	}
	if err := run("systemctl", "--user", "daemon-reload"); err != nil {
		return err
	}
	for _, s := range w.Services() {
		if err := run("systemctl", "--user", "enable", s.Name+".service"); err != nil {
			return err
		}
	}
	return w.control("restart")
}

func (w *W) control(what string) error {
	if err := systemd(); err != nil {
		return err
	}
	for _, s := range w.Services() {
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
