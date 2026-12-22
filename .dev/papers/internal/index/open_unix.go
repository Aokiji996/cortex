//go:build unix

package index

import "syscall"

// openFlags keep a read from following a link at the last part of a path or from waiting on a
// pipe put in a file's place.
const openFlags = syscall.O_NONBLOCK | syscall.O_NOFOLLOW
