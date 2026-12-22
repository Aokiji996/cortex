// Package systest is what the module's tests need of the system: only tests import it.
package systest

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"hub/internal/sys"
)

// RealTemp makes the tests' temporary folders lie at a path with no link in it and no short name:
// macOS keeps them behind the link /var, Windows may name them by a user's short name, and the
// hub answers every path as it really is. A package calls it before its tests start.
func RealTemp() {
	real, err := filepath.EvalSymlinks(os.TempDir())
	if err != nil {
		return
	}
	for _, name := range []string{"TMPDIR", "TMP", "TEMP"} {
		os.Setenv(name, real)
	}
}

// Script writes a stand-in program, a shell script, at path and answers what to run. On Windows
// that is a .cmd file beside it, which hands the script to Git's own sh; where there is no sh,
// the test is skipped.
func Script(t testing.TB, path, body string) string {
	t.Helper()
	if !sys.Windows {
		write(t, path, body)
		return path
	}
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh on PATH: the stand-in program cannot run")
	}
	write(t, path+".sh", body)
	write(t, path+".cmd", "@sh \"%~dpn0.sh\" %*\r\n")
	return path + ".cmd"
}

// InScript is a path as a shell script writes it.
func InScript(path string) string {
	return "'" + strings.ReplaceAll(filepath.ToSlash(path), "'", `'\''`) + "'"
}

func write(t testing.TB, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
}
