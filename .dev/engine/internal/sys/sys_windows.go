//go:build windows

package sys

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows has neither flag. The callers look at a path before they open it and at the open file
// again, and a link there needs a right that a plain user does not have.
const (
	NoWait   = 0
	NoFollow = 0
)

// Inode is not told by a look at a file: its size and time stand alone.
func Inode(os.FileInfo) uint64 { return 0 }

// OtherNames cannot be told from a look at a file; OpenOtherNames tells it once the file is open.
func OtherNames(os.FileInfo) bool { return false }

// OpenOtherNames says whether an open file has more than one name: a hard link.
func OpenOtherNames(f *os.File) bool {
	var info windows.ByHandleFileInformation
	return windows.GetFileInformationByHandle(windows.Handle(f.Fd()), &info) == nil && info.NumberOfLinks > 1
}

// NoSuchPlace says whether a look failed for a folder on the way that is a file, or a loop of links.
func NoSuchPlace(err error) bool {
	return errors.Is(err, windows.ERROR_DIRECTORY) || errors.Is(err, windows.ERROR_CANT_RESOLVE_FILENAME) ||
		errors.Is(err, syscall.ENOTDIR)
}

// Refused says whether a connection was refused.
func Refused(err error) bool { return errors.Is(err, windows.WSAECONNREFUSED) }

// Runnable says whether a file is a program: here its ending says so.
func Runnable(path string, st os.FileInfo) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".exe", ".cmd", ".bat", ".com":
		return st.Mode().IsRegular()
	}
	return false
}

// Quiet keeps a program the hub starts from opening a console window of its own.
func Quiet(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_NO_WINDOW
}

// StopWhole makes a command's cancel stop every program it started, not itself alone.
func StopWhole(cmd *exec.Cmd) {
	Quiet(cmd)
	cmd.Cancel = func() error {
		kill := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(cmd.Process.Pid))
		Quiet(kill)
		if kill.Run() == nil {
			return nil
		}
		return cmd.Process.Kill()
	}
}

// Lock takes the lock of an open file for this program alone, and answers how it is given back.
func Lock(f *os.File) (func(), error) {
	at := new(windows.Overlapped)
	h := windows.Handle(f.Fd())
	if err := windows.LockFileEx(h, windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, at); err != nil {
		return nil, fmt.Errorf("the file is locked: %w", err)
	}
	return func() { windows.UnlockFileEx(h, 0, 1, 0, at) }, nil
}

var job = sync.OnceValue(func() windows.Handle {
	h, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(h, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(h)
		return 0
	}
	return h
})

// Tether ties a started program's life to this one's: it ends when this one does, however that is.
func Tether(cmd *exec.Cmd) {
	h := job()
	if h == 0 {
		return
	}
	p, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err != nil {
		return
	}
	defer windows.CloseHandle(p)
	windows.AssignProcessToJobObject(h, p)
}

// Stop ends a program: Windows sends it no signal to end by itself.
func Stop(cmd *exec.Cmd) { cmd.Process.Kill() }
