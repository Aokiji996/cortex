// Package runlog writes the service's running log: one line per thing worth knowing later,
// "<time> <what> key=value …", to the writer it is given (the unit's journal by default).
package runlog

import (
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Log struct {
	mu  sync.Mutex
	w   io.Writer
	now func() time.Time
}

// New writes to w; a nil w keeps no log.
func New(w io.Writer) *Log { return &Log{w: w, now: time.Now} }

// Line writes one line. A value with a space, a quote or a control character is quoted, and a
// line ending never splits a line in two.
func (l *Log) Line(what string, kv ...any) {
	if l == nil || l.w == nil {
		return
	}
	var b strings.Builder
	b.WriteString(oneLine(what))
	for i := 0; i+1 < len(kv); i += 2 {
		b.WriteString(" " + oneLine(fmt.Sprint(kv[i])) + "=" + value(fmt.Sprint(kv[i+1])))
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	fmt.Fprintf(l.w, "%s %s\n", l.now().Format("2006-01-02T15:04:05.000Z07:00"), b.String())
}

func value(s string) string {
	if s == "" || strings.ContainsFunc(s, func(r rune) bool { return r <= ' ' || r == '"' || r == 0x7f }) {
		return strconv.Quote(s)
	}
	return s
}

func oneLine(s string) string {
	return strings.Map(func(r rune) rune {
		if r < ' ' || r == 0x7f {
			return ' '
		}
		return r
	}, s)
}
