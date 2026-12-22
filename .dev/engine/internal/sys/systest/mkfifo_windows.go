//go:build windows

package systest

import "errors"

// Mkfifo makes no pipe: Windows keeps its named pipes outside every folder.
func Mkfifo(string) error { return errors.New("no named pipes in folders on Windows") }
