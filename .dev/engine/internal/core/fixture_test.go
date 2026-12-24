package core

// The fixture every test of this package builds on: a real workspace with real projects (a git
// repository with openspec/ inside, found by the hub's scan) and real linked worktrees that lie
// outside the project's folder, as Orca places them. The hub's own tick never fires in these
// tests (tickEvery is an hour): a test makes every look itself with fxLook.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"hub/internal/gitx"
	"hub/internal/sys"
	"hub/internal/sys/systest"
)

// The hub's own tick never fires, and a deleted file leaves review at the first look, unless a
// test opens its hub with a grace of its own (Config.MissingGrace).
func init() {
	systest.RealTemp()
	tickEvery = time.Hour
	missingGrace = 0
}

// ---- git and files ----

func rvGitEnv() []string {
	return append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "LC_ALL=C",
		"GIT_AUTHOR_NAME=test", "GIT_AUTHOR_EMAIL=test@example.invalid",
		"GIT_COMMITTER_NAME=test", "GIT_COMMITTER_EMAIL=test@example.invalid")
}

// rvGit runs git in dir and answers its trimmed output; a failure fails the test.
func rvGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := rvGitTry(dir, args...)
	if err != nil {
		t.Fatalf("git %v in %s: %v", args, dir, err)
	}
	return out
}

func rvGitTry(dir string, args ...string) (string, error) {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = rvGitEnv()
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("%v: %s", err, strings.TrimSpace(errb.String()))
	}
	return strings.TrimSpace(out.String()), nil
}

// fxCommit commits everything of a checkout with plumbing only (no hook, no signing), on top of
// its HEAD when it has one; it answers the commit.
func fxCommit(t *testing.T, dir string) string {
	t.Helper()
	rvGit(t, dir, "add", "-A")
	tree := rvGit(t, dir, "write-tree")
	args := []string{"commit-tree", tree, "-m", "work"}
	if parent, err := rvGitTry(dir, "rev-parse", "--verify", "-q", "HEAD^{commit}"); err == nil && parent != "" {
		args = append(args, "-p", parent)
	}
	c := rvGit(t, dir, args...)
	rvGit(t, dir, "update-ref", "HEAD", c)
	return c
}

func rvWrite(t *testing.T, path, content string) {
	t.Helper()
	rvWriteBytes(t, path, []byte(content))
}

func rvWriteBytes(t *testing.T, path string, b []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
}

// dlvWrite writes the file rel (forward slashes) inside dir.
func dlvWrite(t *testing.T, dir, rel, content string) {
	t.Helper()
	rvWrite(t, filepath.Join(dir, filepath.FromSlash(rel)), content)
}

// dlvHash answers the git blob hash of the file rel inside dir.
func dlvHash(t *testing.T, dir, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel)))
	if err != nil {
		t.Fatalf("hash %s: %v", rel, err)
	}
	return gitx.BlobHash(b)
}

// ---- the hub, projects and worktrees ----

// fxOpen opens a hub. A config that names no store or no workspace gets temporary ones: the
// workspace is <root>/ws, so that worktrees can lie beside it, outside every project's folder.
func fxOpen(t *testing.T, cfg Config) *Engine {
	t.Helper()
	if cfg.Workspace == "" {
		cfg.Workspace = filepath.Join(t.TempDir(), "ws")
	}
	if cfg.Var == "" {
		cfg.Var = filepath.Join(t.TempDir(), "var")
	}
	if err := os.MkdirAll(cfg.Workspace, 0o755); err != nil {
		t.Fatal(err)
	}
	e, err := Open(cfg)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { e.Close() })
	return e
}

// fxMakeProject builds a real project's folder in a workspace, as the workspace's own command
// does: <ws>/01-projects/<id>, a git repository with openspec/ inside and a first commit. It
// answers the folder. The hub finds it at its next scan (fxProject does both).
func fxMakeProject(t *testing.T, ws, id string) string {
	t.Helper()
	repo := filepath.Join(ws, "01-projects", id)
	rvWrite(t, filepath.Join(repo, "openspec", "project.md"), "# "+id+"\n")
	rvGit(t, repo, "init", "-q", "-b", "main")
	fxCommit(t, repo)
	return repo
}

// fxProject builds a project's folder in the hub's workspace and lets the scan find it.
func fxProject(t *testing.T, e *Engine, id string) *Project {
	t.Helper()
	fxMakeProject(t, e.Workspace(), id)
	return fxFind(t, e, id)
}

// fxFind looks at the workspace and answers a project the hub knows.
func fxFind(t *testing.T, e *Engine, id string) *Project {
	t.Helper()
	ps, err := e.Projects()
	if err != nil {
		t.Fatalf("Projects: %v", err)
	}
	for i := range ps {
		if ps[i].ID == id {
			return &ps[i]
		}
	}
	t.Fatalf("the scan found no project %s: %+v", id, ps)
	return nil
}

// fxWorktreeDir is where a worktree of a project lies in these tests: outside the project's
// folder and outside the workspace, as Orca places it.
func fxWorktreeDir(p *Project, name string) string {
	ws := filepath.Dir(filepath.Dir(p.Repo))
	return filepath.Join(filepath.Dir(ws), "orca", "workspaces", p.ID, name)
}

// fxWorktree makes a real linked git worktree of a project, on a branch of its own off the main
// checkout's HEAD, and answers its folder with links resolved.
func fxWorktree(t *testing.T, p *Project, name string) string {
	t.Helper()
	dir := fxWorktreeDir(p, name)
	if err := os.MkdirAll(filepath.Dir(dir), 0o755); err != nil {
		t.Fatal(err)
	}
	rvGit(t, p.Repo, "worktree", "add", "-q", "-b", "wt-"+name, dir)
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return real
}

// fxLook is one look of the hub's tick: the projects, the worktrees and their files.
func fxLook(e *Engine) { e.tickOnce(nil) }

// fx is one hub with one project and one worktree of it, and the agent that holds it.
type fx struct {
	t     *testing.T
	e     *Engine
	p     *Project
	wt    string // the worktree's name
	dir   string // the worktree's folder
	docs  string // its openspec folder
	agent string // the id of the worktree's holder, of type cc, which puts items in review
	// checker is another type than the holder's: its checks of what the holder made count.
	checker string
}

// newFx opens a hub and makes project demo with its worktree w1.
func newFx(t *testing.T) *fx {
	t.Helper()
	return fxOn(t, fxOpen(t, Config{}), "demo", "w1")
}

// fxOn makes a project with one worktree on a hub, and takes the worktree as an agent of
// type cc.
func fxOn(t *testing.T, e *Engine, project, worktree string) *fx {
	t.Helper()
	f := &fx{t: t, e: e, p: fxProject(t, e, project), wt: worktree}
	f.dir = fxWorktree(t, f.p, worktree)
	f.docs = filepath.Join(f.dir, "openspec")
	f.agents()
	return f
}

// agents takes the worktree as an agent of type cc; cx is the type that checks.
func (f *fx) agents() {
	f.t.Helper()
	f.agent, f.checker = f.take("cc").Agent, "cx"
}

// other makes another worktree of the fixture's project and takes it as an agent of type cc: the
// same hub and project, seen from that worktree.
func (f *fx) other(name string) *fx {
	f.t.Helper()
	g := *f
	g.wt, g.dir = name, fxWorktree(f.t, f.p, name)
	g.docs = filepath.Join(g.dir, "openspec")
	g.agents()
	return &g
}

// take takes the worktree as an agent of the type given, from the worktree's folder.
func (f *fx) take(client string) *TakeResult {
	f.t.Helper()
	r, err := f.e.Take(client, TakeIn{Dir: f.dir})
	if err != nil {
		f.t.Fatalf("take %s as %s: %v", f.wt, client, err)
	}
	return r
}

// read is the holder's read of what master sent.
func (f *fx) read() *ReadResult {
	f.t.Helper()
	r, err := f.e.Read(context.Background(), f.agent)
	if err != nil {
		f.t.Fatalf("read as %s: %v", f.agent, err)
	}
	return r
}

// state answers the worktree as the worktrees list has it.
func (f *fx) state() WorktreeState {
	f.t.Helper()
	list, err := f.e.Worktrees(f.p.ID)
	if err != nil {
		f.t.Fatalf("Worktrees: %v", err)
	}
	for _, w := range list {
		if w.Name == f.wt {
			return w
		}
	}
	f.t.Fatalf("the worktree %s is not listed: %+v", f.wt, list)
	return WorktreeState{}
}

// item names a file of the worktree as the hub keeps it: <worktree>:<path>.
func (f *fx) item(rel string) string { return f.wt + ":" + rel }

// doc names a file under the worktree's openspec folder: <worktree>:openspec/<path>.
func (f *fx) doc(rel string) string { return f.wt + ":openspec/" + rel }

// write writes a file of the worktree, by its path from the worktree's top.
func (f *fx) write(rel, content string) {
	f.t.Helper()
	dlvWrite(f.t, f.dir, rel, content)
}

// hash answers the git blob hash of a file of the worktree.
func (f *fx) hash(rel string) string {
	f.t.Helper()
	return dlvHash(f.t, f.dir, rel)
}

// check records a clean check of a file of the worktree as it is now, by an agent of another
// type than its holder's.
func (f *fx) check(rel string) {
	f.t.Helper()
	if _, err := f.e.Check(f.checker, f.p.ID, f.wt, []CheckIn{{Item: f.item(rel), Hash: f.hash(rel)}}); err != nil {
		f.t.Fatalf("check %s: %v", rel, err)
	}
}

// mark puts a file of the worktree in review as it is now, after the clean check a gated file
// (code, or a file under openspec/experiments/) needs.
func (f *fx) mark(rel string) {
	f.t.Helper()
	if !strings.HasPrefix(rel, "openspec/") || strings.HasPrefix(rel, "openspec/experiments/") {
		f.check(rel)
	}
	if _, err := f.e.Review(f.agent, f.item(rel), "", true, ""); err != nil {
		f.t.Fatalf("put %s in review: %v", rel, err)
	}
}

// look is one look of the hub's tick.
func (f *fx) look() { fxLook(f.e) }

// get answers an item of the project as items lists it; nil when it is not in review.
func (f *fx) get(item string) *Item {
	f.t.Helper()
	items, err := f.e.Items(f.p.ID, "", "")
	if err != nil {
		f.t.Fatalf("Items: %v", err)
	}
	for i := range items {
		if items[i].Item == item {
			return &items[i]
		}
	}
	return nil
}

// names answers the items of the project in review, by name.
func (f *fx) names() []string {
	f.t.Helper()
	items, err := f.e.Items(f.p.ID, "", "")
	if err != nil {
		f.t.Fatalf("Items: %v", err)
	}
	out := []string{}
	for _, it := range items {
		out = append(out, it.Item)
	}
	return out
}

// ---- refusals ----

// dlvStatus answers the HTTP status of a refusal; 0 for no refusal of the hub's own kind.
func dlvStatus(err error) int {
	var ce *Error
	if errors.As(err, &ce) {
		return ce.Status
	}
	return 0
}

func dlvWantStatus(t *testing.T, what string, err error, status int) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: accepted, want a refusal with status %d", what, status)
	}
	if got := dlvStatus(err); got != status {
		t.Fatalf("%s: refused with status %d (%v), want %d", what, got, err, status)
	}
}

// addWantWords wants a refusal of a status whose words hold every one of words.
func addWantWords(t *testing.T, what string, err error, status int, words ...string) {
	t.Helper()
	dlvWantStatus(t, what, err, status)
	for _, w := range words {
		if !strings.Contains(err.Error(), w) {
			t.Errorf("%s: the refusal %q does not say %q", what, err.Error(), w)
		}
	}
}

// slow is a time of a test as the system needs it: programs start slowly on Windows, and on the
// Macs with an Intel processor that GitHub lends.
func slow(d time.Duration) time.Duration {
	if sys.Windows || runtime.GOOS == "darwin" && runtime.GOARCH == "amd64" {
		return 8 * d
	}
	return d
}

func dlvEventually(t *testing.T, what string, within time.Duration, cond func() bool) {
	t.Helper()
	within = slow(within)
	deadline := time.Now().Add(within)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("not within %v: %s", within, what)
}

func dlvOptions(labels ...string) []Option {
	out := make([]Option, len(labels))
	for i, l := range labels {
		out[i] = Option{Label: l, Detail: "detail of " + l}
	}
	return out
}

// ---- the stream ----

// addEvents subscribes to the hub's events before anything of a test happens.
func addEvents(t *testing.T, e *Engine) <-chan Event {
	t.Helper()
	c, done := e.Subscribe()
	t.Cleanup(done)
	return c
}

// addDrain answers the events that are there now, without waiting.
func addDrain(c <-chan Event) []Event {
	var out []Event
	for {
		select {
		case ev, ok := <-c:
			if !ok {
				return out
			}
			out = append(out, ev)
		default:
			return out
		}
	}
}

// addItemEvents answers the items.changed events among evs, as the stream would write them.
func addItemEvents(t *testing.T, evs []Event) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, ev := range evs {
		if ev.Name != "items.changed" {
			continue
		}
		b, err := json.Marshal(ev.Data)
		if err != nil {
			t.Fatalf("an items.changed event does not write as JSON: %v", err)
		}
		var m map[string]any
		if err := json.Unmarshal(b, &m); err != nil {
			t.Fatal(err)
		}
		out = append(out, m)
	}
	return out
}

// fxNamed says whether an event of a name is among evs.
func fxNamed(evs []Event, name string) bool {
	for _, ev := range evs {
		if ev.Name == name {
			return true
		}
	}
	return false
}

// ---- notify ----

// dlvChannel is a channel that keeps what it was asked to send.
type dlvChannel struct {
	mu    sync.Mutex
	fail  int      // how many of the next sends fail
	calls []string // every send, failed or not
	sent  []string // the sends that went through
}

func (c *dlvChannel) Name() string { return "fake" }

func (c *dlvChannel) Send(_ context.Context, text string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.calls = append(c.calls, text)
	if c.fail > 0 {
		c.fail--
		return errors.New("channel down")
	}
	c.sent = append(c.sent, text)
	return nil
}

func (c *dlvChannel) snapshot() (calls, sent []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.calls...), append([]string(nil), c.sent...)
}

// dlvAfter is how long a message waits for others. Git takes some ten times as long to start on
// Windows, and what a test does before the message fires has to fit in.
var dlvAfter = slow(200 * time.Millisecond)

func dlvNotifier(ch Channel) *Notifier { return NewNotifier(dlvAfter, ch, nil) }

// ---- what most tests ask of a fixture ----

// approve is master's approval of a file of the worktree as it is now, with a note or without. It
// waits for master's Send.
func (f *fx) approve(rel string, note ...string) *Item {
	f.t.Helper()
	in := ApproveIn{Item: f.item(rel), Hash: f.hash(rel)}
	if len(note) > 0 {
		in.Note = &note[0]
	}
	it, err := f.e.ApproveOne(f.p.ID, in)
	if err != nil {
		f.t.Fatalf("approve %s: %v", rel, err)
	}
	return it
}

// round is a round of one comment on a file of the worktree as it is now.
func (f *fx) round(rel, text string) RoundIn {
	f.t.Helper()
	return RoundIn{Item: f.item(rel), Hash: f.hash(rel), Comments: []CommentIn{{Text: text}}}
}

// send is master's Send.
func (f *fx) send(in SendIn) *SendResult {
	f.t.Helper()
	r, err := f.e.Send(f.p.ID, in)
	if err != nil {
		f.t.Fatalf("Send: %v", err)
	}
	return r
}

// sendHeld is master's Send of the approvals that wait for it, when any wait.
func (f *fx) sendHeld() {
	f.t.Helper()
	if rvCount(f.t, f.e, `SELECT count(*) FROM reviews WHERE project = ? AND held = 1`, f.p.ID) > 0 {
		f.send(SendIn{})
	}
}

// commit commits everything of the worktree on its branch, as an agent does.
func (f *fx) commit() string {
	f.t.Helper()
	return fxCommit(f.t, f.dir)
}

// merge makes the main checkout hold what the worktree's branch holds: the worktree's files are
// then what they are compared with (the baseline).
func (f *fx) merge() {
	f.t.Helper()
	c := f.commit()
	rvGit(f.t, f.p.Repo, "reset", "-q", "--hard", c)
}

// inInbox says whether an item of the project waits in the inbox.
func (f *fx) inInbox(item string) bool {
	f.t.Helper()
	in, err := f.e.Inbox()
	if err != nil {
		f.t.Fatal(err)
	}
	for _, en := range in {
		if en.Item != nil && en.Item.Project == f.p.ID && en.Item.Item == item {
			return true
		}
	}
	return false
}

// refs lists the blobs the hub keeps in the project's repository (refs/hub/approved/), sorted.
func (f *fx) refs() []string {
	f.t.Helper()
	return rvRefs(f.t, f.p.Repo)
}

// fxGrace sets how long a file must stay gone before the hub acts on it.
func fxGrace(e *Engine, d time.Duration) {
	e.mu.Lock()
	e.cfg.MissingGrace = d
	e.mu.Unlock()
}

// wtYes and wtNo are need: true and need: false of a review call.
func wtYes() *bool { yes := true; return &yes }
func wtNo() *bool  { no := false; return &no }

// rvHash is git's own blob hash of a file, as the hub must show it.
func rvHash(t *testing.T, path string) string {
	t.Helper()
	return rvGit(t, filepath.Dir(path), "hash-object", "--no-filters", "--", filepath.Base(path))
}

// rvRefs lists the blobs under refs/hub/approved/ in a repository, sorted.
func rvRefs(t *testing.T, dir string) []string {
	t.Helper()
	out := rvGit(t, dir, "for-each-ref", "--format=%(refname)", "refs/hub/")
	var blobs []string
	for _, ref := range strings.Fields(out) {
		if !strings.HasPrefix(ref, "refs/hub/approved/") {
			t.Errorf("unexpected hub ref %s in %s", ref, dir)
			continue
		}
		blobs = append(blobs, strings.TrimPrefix(ref, "refs/hub/approved/"))
	}
	sort.Strings(blobs)
	return blobs
}

// rvAllRefs lists every ref under refs/hub/ (any shape).
func rvAllRefs(t *testing.T, dir string) []string {
	t.Helper()
	return strings.Fields(rvGit(t, dir, "for-each-ref", "--format=%(refname)", "refs/hub/"))
}

// rvCount counts rows of a table of the store.
func rvCount(t *testing.T, e *Engine, query string, args ...any) int {
	t.Helper()
	var n int
	if err := e.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("count %q: %v", query, err)
	}
	return n
}

// rvRefusal checks that err is a hub refusal with the given status (and code, if not "").
func rvRefusal(t *testing.T, what string, err error, status int, code string) {
	t.Helper()
	if err == nil {
		t.Errorf("%s: want refusal %d %s, got no error", what, status, code)
		return
	}
	var ce *Error
	if !errors.As(err, &ce) {
		t.Errorf("%s: want *core.Error %d %s, got %T %v", what, status, code, err, err)
		return
	}
	if ce.Status != status || (code != "" && ce.Code != code) {
		t.Errorf("%s: want %d %s, got %d %s (%s)", what, status, code, ce.Status, ce.Code, ce.Message)
	}
}

// rvAnyRefusal checks that err is a 4xx hub refusal.
func rvAnyRefusal(t *testing.T, what string, err error) {
	t.Helper()
	if err == nil {
		t.Errorf("%s: want a refusal, got no error", what)
		return
	}
	var ce *Error
	if !errors.As(err, &ce) {
		t.Errorf("%s: want *core.Error, got %T %v", what, err, err)
		return
	}
	if ce.Status < 400 || ce.Status > 499 {
		t.Errorf("%s: want a 4xx refusal, got %d %s (%s)", what, ce.Status, ce.Code, ce.Message)
	}
}

// rvPDF builds a small but well-formed one-page PDF; withBinary puts NUL bytes in a stream, as
// compressed streams of real PDFs do.
func rvPDF(withBinary bool) []byte {
	var b bytes.Buffer
	b.WriteString("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
	stream := "BT /F1 12 Tf 20 100 Td (hi) Tj ET"
	if withBinary {
		stream = "\x00\x01\x02\x00\xff\x00 binary stream \x00"
	}
	objs := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream),
	}
	offs := make([]int, len(objs))
	for i, o := range objs {
		offs[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(objs)+1)
	for _, off := range offs {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objs)+1, xref)
	return b.Bytes()
}

// cmpPDF is a well-formed PDF whose bytes differ by word.
func cmpPDF(word string) []byte {
	return append(rvPDF(false), []byte("% "+word+"\n")...)
}

// fxPNG is the first bytes of a PNG picture, enough for the hub to take it as one.
func fxPNG(word string) []byte {
	return append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"), []byte(word)...)
}

// ntLog keeps every line the hub and Notify log.
type ntLog struct {
	mu    sync.Mutex
	lines []string
}

func (l *ntLog) logf(format string, a ...any) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.lines = append(l.lines, fmt.Sprintf(format, a...))
}

func (l *ntLog) all() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Join(l.lines, "\n")
}

// count answers how many lines hold every one of words.
func (l *ntLog) count(words ...string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	n := 0
	for _, line := range l.lines {
		all := true
		for _, w := range words {
			all = all && strings.Contains(line, w)
		}
		if all {
			n++
		}
	}
	return n
}

// fxNotices answers the done notices the inbox lists.
func fxNotices(t *testing.T, e *Engine) []Notice {
	t.Helper()
	in, err := e.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	var out []Notice
	for _, en := range in {
		if en.Type == "notice" {
			if en.Notice == nil {
				t.Fatalf("a notice entry with no notice: %+v", en)
			}
			out = append(out, *en.Notice)
		}
	}
	return out
}
