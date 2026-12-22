// Package sys holds the few things the hub and the command cortex do differently on Linux, macOS
// and Windows. Everything else in this module is the same code on the three.
package sys

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// Windows says whether this program runs on Windows.
const Windows = runtime.GOOS == "windows"

// Exe is a program's file name on this system: hub, or hub.exe on Windows.
func Exe(name string) string {
	if Windows {
		return name + ".exe"
	}
	return name
}

// OtherNamesAt says whether the file at path, looked at as st, has more than one name: a hard link.
func OtherNamesAt(path string, st os.FileInfo) bool {
	if !Windows {
		return OtherNames(st)
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	return OpenOtherNames(f)
}

// Orca answers where Orca's command line lies on this machine, the first of its places that
// holds a program; where none does, the place it is expected at, "" without a home folder. The
// bare name is never looked up on Linux's PATH: there "orca" is a screen reader.
func Orca() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	places := orcaPlaces(home)
	for _, p := range places {
		if st, err := os.Stat(p); err == nil && Runnable(p, st) {
			return p
		}
	}
	if runtime.GOOS != "linux" {
		if p, err := exec.LookPath("orca"); err == nil {
			// orca.cmd refuses what cmd.exe would mangle; the program beside it does not.
			if exe := strings.TrimSuffix(p, filepath.Ext(p)) + ".exe"; Windows && filepath.Ext(p) != ".exe" {
				if st, err := os.Stat(exe); err == nil && st.Mode().IsRegular() {
					return exe
				}
			}
			return p
		}
	}
	return places[0]
}

func orcaPlaces(home string) []string {
	switch runtime.GOOS {
	case "darwin":
		return []string{"/usr/local/bin/orca", filepath.Join(home, ".local", "bin", "orca"),
			"/Applications/Orca.app/Contents/Resources/bin/orca"}
	case "windows":
		local := os.Getenv("LOCALAPPDATA")
		if local == "" {
			local = filepath.Join(home, "AppData", "Local")
		}
		return []string{filepath.Join(local, "Programs", "Orca", "resources", "bin", "orca.exe")}
	}
	return []string{filepath.Join(home, ".config", "orca", "linux-orca-cli-shim", "orca"),
		filepath.Join(home, ".local", "bin", "orca-ide")}
}
