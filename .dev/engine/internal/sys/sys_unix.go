//go:build unix

package sys

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"syscall"
)

const (
	// NoWait keeps an open from waiting on a named pipe put in a file's place.
	NoWait = syscall.O_NONBLOCK
	// NoFollow keeps an open from following a link at the last part of a path.
	NoFollow = syscall.O_NOFOLLOW
)

// Inode is a file's number in its file system; 0 where the system does not say it.
func Inode(st os.FileInfo) uint64 {
	if s, ok := st.Sys().(*syscall.Stat_t); ok {
		return s.Ino
	}
	return 0
}

// OtherNames says whether a file has more than one name: a hard link.
func OtherNames(st os.FileInfo) bool {
	s, ok := st.Sys().(*syscall.Stat_t)
	return ok && s.Nlink > 1
}

// OpenOtherNames says the same of an open file.
func OpenOtherNames(f *os.File) bool {
	st, err := f.Stat()
	return err == nil && OtherNames(st)
}

// NoSuchPlace says whether a look failed for a folder on the way that is a file, or a loop of links.
func NoSuchPlace(err error) bool {
	return errors.Is(err, syscall.ENOTDIR) || errors.Is(err, syscall.ELOOP)
}

// Refused says whether a connection was refused.
func Refused(err error) bool { return errors.Is(err, syscall.ECONNREFUSED) }

// Runnable says whether a file is a program.
func Runnable(_ string, st os.FileInfo) bool {
	return st.Mode().IsRegular() && st.Mode().Perm()&0o111 != 0
}

// Quiet keeps a program the hub starts from opening a window: nothing to do here.
func Quiet(*exec.Cmd) {}

// StopWhole makes a command's cancel stop every program it started, not itself alone.
func StopWhole(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
}

// Lock takes the lock of an open file for this program alone, and answers how it is given back.
func Lock(f *os.File) (func(), error) {
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return nil, fmt.Errorf("the file is locked: %w", err)
	}
	return func() { syscall.Flock(int(f.Fd()), syscall.LOCK_UN) }, nil
}

// Tether ties a started program's life to this one's: nothing to do here, Stop reaches it.
func Tether(*exec.Cmd) {}

// Stop asks a program to end.
func Stop(cmd *exec.Cmd) { cmd.Process.Signal(syscall.SIGTERM) }
