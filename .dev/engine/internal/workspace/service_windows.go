package workspace

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"hub/internal/sys"
)

// On Windows one program, cortexw.exe (this one, built without a console window), runs both in the
// background: the user's Run key starts it at sign-in, which needs no administrator.

const (
	runKey  = `Software\Microsoft\Windows\CurrentVersion\Run`
	runName = "Cortex"
)

func (w *W) background() []string {
	return []string{w.path(".dev", "bin", "cortexw.exe"), "run", "--log", "--root", w.Root}
}

func (w *W) commandLine() string {
	var out []string
	for _, a := range w.background() {
		out = append(out, syscall.EscapeArg(a))
	}
	return strings.Join(out, " ")
}

func (w *W) show() error {
	fmt.Fprintf(w.Out, "HKCU\\%s\n  %s = %s\n", runKey, runName, w.commandLine())
	return nil
}

// install has Windows start cortex run at sign-in, which runs all of them; it is started again when
// always says so, else only where it does not run.
func (w *W) install(_ []Service, always bool) error {
	if _, err := os.Stat(w.background()[0]); err != nil {
		return err
	}
	k, _, err := registry.CreateKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if err := k.SetStringValue(runName, w.commandLine()); err != nil {
		return err
	}
	return w.control(map[bool]string{true: "restart", false: "start"}[always], nil)
}

// placed: cortex run runs all of them.
func placed(Service) bool { return true }

// drop starts cortex run again: it runs what is still there.
func (w *W) drop([]Service) error { return w.control("restart", nil) }

// running says whether cortex run runs in this workspace: it holds its lock while it does.
func (w *W) running() bool {
	f, err := os.OpenFile(w.path(".dev", "var", "run.lock"), os.O_RDWR, 0)
	if err != nil {
		return false
	}
	defer f.Close()
	free, err := sys.Lock(f)
	if err != nil {
		return true
	}
	free()
	return false
}

func (w *W) control(what string, _ []Service) error {
	if what != "start" && w.running() {
		pid, err := os.ReadFile(w.path(".dev", "var", "run.pid"))
		if err != nil {
			return err
		}
		if err := run("taskkill", "/T", "/F", "/PID", strings.TrimSpace(string(pid))); err != nil {
			return err
		}
		for i := 0; w.running(); i++ {
			if i > 100 {
				return errors.New("the services did not stop")
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	switch what {
	case "remove":
		k, err := registry.OpenKey(registry.CURRENT_USER, runKey, registry.SET_VALUE)
		if err != nil {
			return err
		}
		defer k.Close()
		if err := k.DeleteValue(runName); err != nil && !errors.Is(err, registry.ErrNotExist) {
			return err
		}
	case "start", "restart":
		if w.running() {
			return nil
		}
		line := w.background()
		cmd := exec.Command(line[0], line[1:]...)
		cmd.Dir = w.Root
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP}
		if err := cmd.Start(); err != nil {
			return err
		}
		return cmd.Process.Release()
	}
	return nil
}
