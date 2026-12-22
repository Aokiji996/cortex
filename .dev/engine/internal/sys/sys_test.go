package sys

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOneLockAtATime(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lock")
	open := func() *os.File {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o644)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { f.Close() })
		return f
	}
	free, err := Lock(open())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Lock(open()); err == nil {
		t.Fatal("the lock was taken twice")
	}
	free()
	if _, err := Lock(open()); err != nil {
		t.Fatalf("the lock given back is not free: %v", err)
	}
}

func TestOpenOtherNames(t *testing.T) {
	path := filepath.Join(t.TempDir(), "a")
	if err := os.WriteFile(path, []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	names := func() bool {
		f, err := os.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		return OpenOtherNames(f)
	}
	if names() {
		t.Fatal("a file of one name has others")
	}
	if err := os.Link(path, path+"2"); err != nil {
		t.Skipf("no hard link here: %v", err)
	}
	if !names() {
		t.Fatal("a hard link is not seen")
	}
}
