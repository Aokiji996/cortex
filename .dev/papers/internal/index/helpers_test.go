package index

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"cortexpapers/internal/events"
	"cortexpapers/internal/runlog"
)

// hubs holds the event hub of each index a test made, so that a test listens as the API does.
var hubs sync.Map

// withHub gives cfg a hub of its own; register ties it to the index made from cfg.
func withHub(cfg Config) (Config, *events.Hub) {
	h := &events.Hub{}
	cfg.Emit = h.Emit
	return cfg, h
}

func register(x *Index, h *events.Hub) *Index {
	hubs.Store(x, h)
	return x
}

// Subscribe listens to what the index emits, as GET /v1/papers/stream does.
func (x *Index) Subscribe() (<-chan events.Event, func()) {
	h, ok := hubs.Load(x)
	if !ok {
		panic("an index of a test made without withHub")
	}
	return h.(*events.Hub).Subscribe()
}

// testOpen opens an index with a hub, closed when the test ends.
func testOpen(t *testing.T, cfg Config) *Index {
	t.Helper()
	cfg, h := withHub(cfg)
	x, err := Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { x.Close() })
	return register(x, h)
}

// testLog is a running log written to a file of the test's own.
type testLog struct {
	*runlog.Log
	file string
	f    *os.File
}

func NewRunLog(dir string) *testLog {
	file := filepath.Join(dir, "papers.log")
	f, err := os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		panic(err)
	}
	return &testLog{runlog.New(f), file, f}
}

func (l *testLog) State() struct{ File string } { return struct{ File string }{l.file} }

func (l *testLog) Close() error { return l.f.Close() }

func (x *Index) snapshotRead() *Read {
	idx, _ := x.Library()
	return idx
}
