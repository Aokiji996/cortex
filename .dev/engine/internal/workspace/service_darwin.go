package workspace

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// On macOS the two programs are LaunchAgents of the user.

func label(s Service) string { return "dev.cortex." + s.Name }

func agentFile(s Service) (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", label(s)+".plist"), err
}

func domain() string { return fmt.Sprintf("gui/%d", os.Getuid()) }

func (w *W) plist(s Service) string {
	str := func(v string) string {
		var b bytes.Buffer
		xml.EscapeText(&b, []byte(v))
		return "<string>" + b.String() + "</string>"
	}
	args := []string{str(s.Bin)}
	for _, a := range s.Args {
		args = append(args, str(a))
	}
	own, alive := "", "<dict><key>SuccessfulExit</key><false/></dict>"
	for _, v := range s.variables() {
		k, v, _ := strings.Cut(v, "=")
		own += "<key>" + k + "</key>" + str(v)
	}
	if s.Always {
		alive = "<true/>"
	}
	log := str(w.path(".dev", "var", "log", s.Name+".log"))
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by cortex service install, which writes it again. -->
<plist version="1.0">
<dict>
	<key>Label</key>` + str(label(s)) + `
	<key>ProgramArguments</key>
	<array>
		` + strings.Join(args, "\n\t\t") + `
	</array>
	<key>WorkingDirectory</key>` + str(w.Root) + `
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/Library/TeX/texbin:/usr/bin:/bin</string>` + own + `</dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key>` + alive + `
	<key>ThrottleInterval</key><integer>3</integer>
	<key>StandardOutPath</key>` + log + `
	<key>StandardErrorPath</key>` + log + `
</dict>
</plist>
`
}

func (w *W) show() error {
	for _, s := range append(w.Services(), w.always()...) {
		fmt.Fprintln(w.Out, w.plist(s))
	}
	return nil
}

// install writes the agents and starts them. Without always, one that runs already as it is written is
// not started again.
func (w *W) install(list []Service, always bool) error {
	if err := os.MkdirAll(w.path(".dev", "var", "log"), 0o755); err != nil {
		return err
	}
	var again, same []Service
	for _, s := range list {
		file, err := agentFile(s)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		text := []byte(w.plist(s))
		if old, err := os.ReadFile(file); always || err != nil || !bytes.Equal(old, text) {
			again = append(again, s)
		} else {
			same = append(same, s)
		}
		if err := os.WriteFile(file, text, 0o644); err != nil {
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
	file, err := agentFile(s)
	return err == nil && taken(file)
}

// drop takes services away.
func (w *W) drop(list []Service) error { return w.control("remove", list) }

func loaded(s Service) bool { return run("launchctl", "print", domain()+"/"+label(s)) == nil }

func unload(s Service) {
	run("launchctl", "bootout", domain()+"/"+label(s))
	// bootout answers before the program has ended, and bootstrap refuses until it has.
	for i := 0; i < 100 && loaded(s); i++ {
		time.Sleep(100 * time.Millisecond)
	}
}

func (w *W) control(what string, list []Service) error {
	for _, s := range list {
		file, err := agentFile(s)
		if err != nil {
			return err
		}
		switch what {
		case "stop", "remove":
			unload(s)
			if what == "remove" {
				if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
					return err
				}
			}
			continue
		case "restart":
			unload(s)
		case "start":
			if loaded(s) {
				continue
			}
		}
		if err := run("launchctl", "bootstrap", domain(), file); err != nil {
			return err
		}
	}
	return nil
}
