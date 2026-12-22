package runlog

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestALineIsOneLine(t *testing.T) {
	var b bytes.Buffer
	l := New(&b)
	l.now = func() time.Time { return time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC) }
	l.Line("papers", "problem", "Zotero is off:\nsecond line", "state", "stale", "reason", "", "n", 3)
	want := `2026-12-08T09:00:00.000Z papers problem="Zotero is off:\nsecond line" state=stale reason="" n=3` + "\n"
	if b.String() != want {
		t.Fatalf("%q", b.String())
	}
	b.Reset()
	l.Line("what\nnext")
	if strings.Count(b.String(), "\n") != 1 {
		t.Fatalf("%q", b.String())
	}
	var none *Log
	none.Line("nothing") // no log: nothing written, no panic
	New(nil).Line("nothing")
}
