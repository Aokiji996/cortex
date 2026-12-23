package workspace

import (
	"archive/tar"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"hub/internal/sys"
)

// Pack is how a workspace goes to another device: one file with everything that cannot be made
// again. What belongs to the workspace and lies outside it, worktrees with work not committed, is
// taken in; what is built, downloaded or this machine's own is left out and named.
type Pack struct {
	File   string // where to write; without one, in the home folder
	List   bool   // only say what would go in and what would not
	NoData bool   // leave .data and .ckpts out
}

// packed is the folder a workspace's file has inside: the installer's own default name.
const packed = "cortex"

// movedDir holds what a pack brings beside the workspace's own files, until Settle has put it back.
const movedDir = ".dev/var/moved"

// outside is a worktree that lay outside the workspace when it was packed.
type outside struct {
	Main string `json:"main"`           // its main checkout, from the workspace's top; "." is the workspace itself
	Home string `json:"home,omitempty"` // where it lay, from the home folder
	Name string `json:"name"`           // its folder's name
	In   string `json:"in"`             // where the pack holds it, from the workspace's top
}

// moved is the note a pack carries of where it was made.
type moved struct {
	Root      string    `json:"root"`
	OS        string    `json:"os"`
	At        time.Time `json:"at"`
	Worktrees []outside `json:"worktrees"`
	Settled   bool      `json:"settled,omitempty"` // git's settings and the links are this system's
}

// madeAgain names the folders left out wherever they stand, and how they come back.
var madeAgain = map[string]string{
	"node_modules":  "npm ci or pnpm install in its folder",
	".venv":         "uv sync or uv venv in its folder",
	"__pycache__":   "",
	".pytest_cache": "",
	".ruff_cache":   "",
	".mypy_cache":   "",
}

type packer struct {
	w     *W
	p     Pack
	tar   *tar.Writer // nil when only listing
	files int
	bytes int64
	names []string          // files whose names Windows cannot hold
	left  map[string]string // what stays behind, from the workspace's top, and why
	notes []string
}

// Pack writes the workspace into one file, or says what would go in.
func (w *W) Pack(p Pack) error {
	user, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	k := &packer{w: w, p: p, left: map[string]string{}}
	if taken(w.path(zoteroStore)) {
		if _, err := look(zoteroOpen); err == nil && !p.List {
			return errors.New("Zotero is open, and its library lies in this workspace: close it, so that its database goes along whole, then run this again")
		} else if err == nil {
			k.notes = append(k.notes, "Zotero is open: close it before you pack, so that its database goes along whole")
		}
	}
	var done func() error
	if !p.List {
		if k.p.File == "" {
			k.p.File = filepath.Join(user, "cortex-"+time.Now().Format("2006-01-02")+".tar.gz")
		}
		if k.p.File, err = filepath.Abs(k.p.File); err != nil {
			return err
		}
		if in(w.Root, filepath.Join(real(filepath.Dir(k.p.File)), filepath.Base(k.p.File))) {
			return errors.New("the file cannot lie in the workspace it packs: name a place outside it, such as another disk")
		}
		if taken(k.p.File) {
			return fmt.Errorf("%s is already there", k.p.File)
		}
		part := k.p.File + ".part"
		// It holds the keys of .settings: only its owner reads it.
		f, err := os.OpenFile(part, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		defer os.Remove(part)
		defer f.Close()
		zip, _ := gzip.NewWriterLevel(f, gzip.BestSpeed)
		k.tar = tar.NewWriter(zip)
		done = func() error {
			for _, step := range []func() error{k.tar.Close, zip.Close, f.Sync, f.Close} {
				if err := step(); err != nil {
					return err
				}
			}
			return os.Rename(part, k.p.File)
		}
	}
	extra, err := os.MkdirTemp("", "cortex-pack-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(extra)

	if err := k.folder(w.Root, "."); err != nil {
		return err
	}
	note := moved{Root: w.Root, OS: runtime.GOOS, At: time.Now().UTC().Truncate(time.Second)}
	if note.Worktrees, err = k.worktrees(real(user)); err != nil {
		return err
	}
	k.describe(extra, user)
	if err := os.WriteFile(filepath.Join(extra, "moved.json"), pretty(note), 0o600); err != nil {
		return err
	}
	if err := k.folder(extra, movedDir); err != nil {
		return err
	}
	if done != nil {
		if err := done(); err != nil {
			return err
		}
	}
	k.report()
	return nil
}

// Zotero's library where it is kept in the workspace, and where an open Zotero answers.
const zoteroStore = ".zotero/zotero.sqlite"

var zoteroOpen = "http://127.0.0.1:23119/connector/ping"

// in says whether p is root or lies in it.
func in(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// skip says why a path of the workspace stays behind; "" when it goes along.
func (k *packer) skip(rel string, d fs.DirEntry) (why string, out bool) {
	switch rel {
	case ".conda":
		return "conda and its environments: made again from the lists in " + movedDir + "/conda", true
	case ".dev/var/engine.json", ".dev/var/lock", ".dev/var/run.lock", ".dev/var/run.pid":
		return "", true
	case movedDir:
		return "", true // the note of an earlier move
	case ".data", ".ckpts":
		if k.p.NoData {
			return "left out by --no-data: copy it yourself", true
		}
	}
	if path.Dir(rel) == ".uv" && rel != ".uv/env" {
		return "uv, its Pythons and environments: cortex setup --read makes the read harness's again, the others stand in the lists in " + movedDir + "/uv", true
	}
	// OpenSpec runs from its node_modules there.
	if strings.HasPrefix(rel, ".dev/bin/") || strings.HasPrefix(rel, ".dev/vendor/") {
		return "", false
	}
	if why, ok := madeAgain[d.Name()]; ok && d.IsDir() {
		return why, true
	}
	return "", false
}

// folder takes a folder of this disk along as rel, a path from the workspace's top.
func (k *packer) folder(dir, rel string) error {
	list, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	// In a git folder the objects go last: a commit made meanwhile then brings an object too many,
	// never a branch whose commit is missing.
	names := map[string]bool{}
	for _, d := range list {
		names[d.Name()] = true
	}
	if names["objects"] && names["refs"] {
		sort.SliceStable(list, func(i, j int) bool { return list[i].Name() != "objects" && list[j].Name() == "objects" })
	}
	if rel != "." {
		if st, err := os.Stat(dir); err != nil {
			return err
		} else if err := k.head(&tar.Header{Typeflag: tar.TypeDir, Name: rel + "/", Mode: int64(st.Mode().Perm()), ModTime: st.ModTime()}); err != nil {
			return err
		}
	}
	for _, d := range list {
		from, to := filepath.Join(dir, d.Name()), path.Join(rel, d.Name())
		if why, out := k.skip(to, d); out {
			if why != "" {
				k.left[to] = why
			}
			continue
		}
		if strings.ContainsAny(d.Name(), `<>:"|?*\`) || strings.HasSuffix(d.Name(), ".") || strings.HasSuffix(d.Name(), " ") {
			k.names = append(k.names, to)
		}
		switch {
		case d.IsDir():
			err = k.folder(from, to)
		case d.Type()&fs.ModeSymlink != 0:
			err = k.link(from, to)
		case !d.Type().IsRegular():
			continue // a socket or a pipe is no data
		case path.Ext(to) == ".db" && (path.Dir(to) == ".dev/var" || path.Dir(to) == ".dev/var/papers"):
			err = k.store(from, to)
		case (strings.HasSuffix(to, ".db-wal") || strings.HasSuffix(to, ".db-shm")) && (path.Dir(to) == ".dev/var" || path.Dir(to) == ".dev/var/papers"):
			continue // the store is copied whole
		default:
			err = k.file(from, to)
		}
		if errors.Is(err, fs.ErrNotExist) && !strings.Contains(to, "/objects/") {
			k.notes = append(k.notes, to+" went away while it was packed")
			err = nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func (k *packer) head(h *tar.Header) error {
	if k.tar == nil {
		return nil
	}
	h.Name, h.Format = path.Join(packed, h.Name)+map[bool]string{true: "/"}[h.Typeflag == tar.TypeDir], tar.FormatPAX
	h.ModTime = h.ModTime.Truncate(time.Second)
	return k.tar.WriteHeader(h)
}

func (k *packer) link(from, to string) error {
	target, err := os.Readlink(from)
	if err != nil {
		return err
	}
	at := target
	if !filepath.IsAbs(at) {
		at = filepath.Join(filepath.Dir(from), at)
	}
	// A link out of the workspace goes along as a link; what it leads to does not.
	if _, err := os.Stat(from); err == nil && !in(k.w.Root, real(at)) && !strings.HasPrefix(to, movedDir+"/") {
		k.left[to] = "a link to " + target + ", outside the workspace: copy what lies there yourself"
	}
	st, err := os.Lstat(from)
	if err != nil {
		return err
	}
	k.files++
	return k.head(&tar.Header{Typeflag: tar.TypeSymlink, Name: to, Linkname: filepath.ToSlash(target), Mode: 0o777, ModTime: st.ModTime()})
}

func (k *packer) file(from, to string) error {
	f, err := os.Open(from)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	k.files++
	k.bytes += st.Size()
	if k.tar == nil {
		return nil
	}
	if err := k.head(&tar.Header{Typeflag: tar.TypeReg, Name: to, Size: st.Size(), Mode: int64(st.Mode().Perm()), ModTime: st.ModTime()}); err != nil {
		return err
	}
	n, err := io.Copy(k.tar, io.LimitReader(f, st.Size()))
	if err == nil && n < st.Size() {
		return fmt.Errorf("%s was cut shorter while it was packed: run this again", to)
	}
	return err
}

// store takes a database of a running service along: a whole copy of one moment, not its files.
func (k *packer) store(from, to string) error {
	if k.tar == nil {
		return k.file(from, to)
	}
	dir, err := os.MkdirTemp("", "cortex-store-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	whole := filepath.Join(dir, "whole.db")
	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(from)+"?_pragma=busy_timeout(10000)")
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err := db.Exec(`VACUUM INTO ?`, whole); err != nil {
		return fmt.Errorf("%s: %w", to, err)
	}
	return k.file(whole, to)
}

// repos are the main checkouts of the workspace: its own, and those of its projects.
func (w *W) repos() []string {
	found := []string{}
	if isDir(w.path(".git")) {
		found = append(found, w.Root)
	}
	for _, folder := range []string{"01-projects", "03-present"} {
		list, _ := os.ReadDir(w.path(folder))
		for _, d := range list {
			if dir := w.path(folder, d.Name()); d.IsDir() && isDir(filepath.Join(dir, ".git")) {
				found = append(found, dir)
			}
		}
	}
	return found
}

// linked are the folders of a repository's worktrees that are there.
func linked(repo string) []string {
	out, err := git(repo, "worktree", "list", "--porcelain")
	if err != nil {
		return nil
	}
	found := []string{}
	for _, line := range lines([]byte(out)) {
		if at, ok := strings.CutPrefix(line, "worktree "); ok {
			if at = filepath.FromSlash(at); isDir(at) && real(at) != real(repo) {
				found = append(found, at)
			}
		}
	}
	return found
}

// worktrees takes those along that lie outside the workspace, as Orca makes them: what an agent
// wrote there and did not commit stands nowhere else.
func (k *packer) worktrees(user string) ([]outside, error) {
	found := []outside{}
	for _, repo := range k.w.repos() {
		main, err := filepath.Rel(k.w.Root, repo)
		if err != nil {
			return nil, err
		}
		for _, at := range linked(repo) {
			if in(k.w.Root, real(at)) {
				continue
			}
			o := outside{Main: filepath.ToSlash(main), Name: filepath.Base(at), In: fmt.Sprintf("%s/worktrees/%d", movedDir, len(found)+1)}
			if in(user, real(at)) {
				rel, _ := filepath.Rel(user, real(at))
				o.Home = filepath.ToSlash(rel)
			}
			if err := k.folder(at, o.In); err != nil {
				return nil, err
			}
			found = append(found, o)
			k.notes = append(k.notes, fmt.Sprintf("the worktree %s of %s lies outside the workspace and goes along", at, o.Main))
		}
	}
	return found, nil
}

// describe writes down what cannot move but can be made again: the packages of each environment,
// and the services of the user's own that name this workspace.
func (k *packer) describe(extra, user string) {
	keep := func(rel string, text []byte) {
		at := filepath.Join(extra, filepath.FromSlash(rel))
		if os.MkdirAll(filepath.Dir(at), 0o700) == nil {
			os.WriteFile(at, text, 0o600)
		}
	}
	each := func(dir string, program string, args func(env string) []string, to string) {
		list, _ := os.ReadDir(dir)
		for _, d := range list {
			if !d.IsDir() || k.tar == nil || taken(filepath.Join(dir, d.Name(), made)) { // cortex setup makes its servers' again
				continue
			}
			out, err := exec.Command(program, args(filepath.Join(dir, d.Name()))...).Output()
			if err != nil {
				k.notes = append(k.notes, fmt.Sprintf("the packages of %s could not be listed: %v", filepath.Join(dir, d.Name()), err))
				continue
			}
			keep(fmt.Sprintf(to, d.Name()), out)
		}
	}
	// Cortex's own MCP servers are made and started again by cortex setup. Another one at an address
	// of this machine is started by something else.
	var own map[string]server
	ours := append(k.w.Services(), k.w.directService())
	if taken(k.w.path(localServers)) { // else servers would write it
		own, _ = k.w.servers()
		servers, _ := k.w.shared()
		ours = append(ours, servers...)
	}
	if len(own) > 0 {
		here := []string{}
		for name, s := range own {
			if u, err := url.Parse(s.URL); err == nil && !s.Run && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost" || u.Hostname() == "::1") {
				here = append(here, name)
			}
		}
		if sort.Strings(here); len(here) > 0 {
			k.notes = append(k.notes, fmt.Sprintf("the MCP servers %s run on this machine outside Cortex: they must run on the new device too, or leave %s", strings.Join(here, ", "), localServers))
		}
	}
	conda := k.w.path(".conda", "bin", "conda")
	if sys.Windows {
		conda = k.w.path(".conda", "Scripts", "conda.exe")
	}
	if taken(conda) {
		each(k.w.path(".conda", "envs"), conda, func(env string) []string { return []string{"env", "export", "--no-builds", "-p", env} }, "conda/%s.yml")
	}
	uv := k.w.path(".uv", "bin", sys.Exe("uv"))
	if !taken(uv) {
		uv = "uv"
	}
	each(k.w.path(".uv", "envs"), uv, func(env string) []string { return []string{"pip", "freeze", "--python", env} }, "uv/%s.txt")
	units, _ := filepath.Glob(filepath.Join(user, ".config", "systemd", "user", "*.service"))
	for _, u := range units {
		b, err := os.ReadFile(u)
		own := false
		for _, s := range ours {
			own = own || filepath.Base(u) == s.Name+".service"
		}
		if err == nil && !own && strings.Contains(string(b), k.w.Root+"/") {
			keep("services/"+filepath.Base(u), b)
			k.notes = append(k.notes, "your own service "+filepath.Base(u)+" goes along as a file in "+movedDir+"/services; cortex setup does not start it")
		}
	}
}

func size(n int64) string {
	switch {
	case n >= 1<<30:
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	case n >= 1<<20:
		return fmt.Sprintf("%.0f MB", float64(n)/(1<<20))
	}
	return fmt.Sprintf("%.0f kB", float64(n)/(1<<10))
}

func (k *packer) report() {
	w := k.w
	for _, n := range k.notes {
		w.say("note", "%s", n)
	}
	if n := len(k.names); n > 0 {
		w.say("note", "%d names that Windows cannot hold, such as %s: rename them first if the new device runs Windows", n, k.names[0])
	}
	// One line for each reason: there may be hundreds of node_modules.
	by := map[string][]string{}
	for rel, why := range k.left {
		by[why] = append(by[why], rel)
	}
	whys := []string{}
	for why := range by {
		whys = append(whys, why)
	}
	sort.Strings(whys)
	for _, why := range whys {
		rels := by[why]
		sort.Strings(rels)
		if len(rels) > 3 {
			rels = append(rels[:3:3], fmt.Sprintf("and %d more", len(rels)-3))
		}
		w.say("left", "%s: %s", strings.Join(rels, ", "), why)
	}
	w.say("left", "what other programs keep of their own: the logins and past sessions of Claude Code, Codex and Antigravity, Orca's settings%s", map[bool]string{false: ", Zotero's library"}[taken(w.path(zoteroStore))])
	if k.p.List {
		w.say("would", "pack %d files, %s", k.files, size(k.bytes))
		return
	}
	st, err := os.Stat(k.p.File)
	if err != nil {
		return
	}
	w.say("packed", "%s: %d files, %s (%s in the file)", k.p.File, k.files, size(k.bytes), size(st.Size()))
	fmt.Fprintf(w.Out, `
It holds your keys (.settings, mcp.local.json): keep it as you keep them, and give it to nobody.
On the new device, in your home folder:

  tar -xzf %s
  %s/.dev/bin/cortex setup

Where that device runs another system than this one (%s), run the README's install line instead of
the second: it fetches the programs for that system first, then does the same.
`, filepath.Base(k.p.File), packed, runtime.GOOS+"-"+runtime.GOARCH)
}

// Settle puts right what names the place where the workspace lay before it was moved or copied, or
// another machine: the worktrees and git's record of them, the links of each checkout and of the
// vault, and the preset's path. Where nothing was moved it changes nothing and says nothing.
func (w *W) Settle() error {
	note, err := w.unpack()
	if err != nil {
		return err
	}
	if note != nil && !note.Settled {
		if err := w.adapt(note.OS); err != nil {
			return err
		}
		if taken(w.path(zoteroStore)) {
			w.say("note", "Zotero's library came along: in Zotero choose Settings, Advanced, Files and Folders, Data Directory Location, Custom: %s", w.path(".zotero"))
		}
		note.Settled = true
		if err := os.WriteFile(w.path(filepath.FromSlash(movedDir), "moved.json"), pretty(note), 0o600); err != nil {
			return err
		}
	}
	for _, repo := range w.repos() {
		if err := w.repair(repo); err != nil {
			return err
		}
		if repo == w.Root {
			continue
		}
		for _, dir := range append([]string{repo}, linked(repo)...) {
			if dir != repo && !of(repo, dir) {
				continue // another workspace's, of which this one is a copy
			}
			if w.strange(dir) {
				w.say("moved", "%s: its links lead to where the workspace lay before", dir)
				if _, err := w.Link(dir); err != nil {
					return err
				}
			}
			changed, err := w.preset(dir, false)
			if err != nil {
				return err
			}
			if changed {
				w.say("changed", "%s: the preset by a path that holds on every machine; commit it", filepath.Join(dir, "openspec", "config.yaml"))
			}
		}
	}
	list, _ := os.ReadDir(w.path("00-brain", "01-project"))
	for _, d := range list {
		at, docs := w.path("00-brain", "01-project", d.Name()), w.path("01-projects", d.Name(), "openspec")
		to, err := os.Readlink(at)
		if err != nil || !isDir(docs) || leadsTo(at, docs) || !strings.HasSuffix(filepath.ToSlash(to), "/01-projects/"+d.Name()+"/openspec") {
			continue
		}
		if err := os.Remove(at); err != nil {
			return err
		}
		if err := symlink(docs, at); err != nil {
			return err
		}
		w.say("linked", "%s -> %s", at, docs)
	}
	if note != nil && note.Root != w.Root {
		if b, err := os.ReadFile(w.path(localServers)); err == nil && strings.Contains(string(b), note.Root) {
			fmt.Fprintf(w.Err, "note     %s names %s, where the workspace lay before: change it by hand\n", localServers, note.Root)
		}
	}
	return nil
}

// adapt makes what came from another system this one's: what git noted of the disk when each
// repository was made there, and the links.
func (w *W) adapt(from string) error {
	if from != runtime.GOOS {
		yes := map[bool]string{true: "true", false: "false"}
		for _, repo := range w.repos() {
			for key, value := range map[string]string{
				"core.fileMode":          yes[!sys.Windows],
				"core.ignoreCase":        yes[sys.Windows || runtime.GOOS == "darwin"],
				"core.precomposeUnicode": yes[runtime.GOOS == "darwin"],
				"core.symlinks":          "true",
			} {
				if _, err := git(repo, "config", key, value); err != nil {
					return err
				}
			}
		}
		w.say("moved", "git's settings of each repository, from %s to %s", from, runtime.GOOS)
	}
	return w.mend()
}

// mend makes links to folders work that Windows took for links to files: there a link is of one
// kind or the other, and tar makes it before the folder it leads to is there. A link may lead to
// another of them, so it looks again until nothing changes, ten times at most.
func (w *W) mend() error {
	mended := sys.Windows
	for pass := 0; mended && pass < 10; pass++ {
		mended = false
		err := filepath.WalkDir(w.Root, func(at string, d fs.DirEntry, err error) error {
			if err != nil || d.Type()&fs.ModeSymlink == 0 {
				return nil
			}
			to, err := os.Readlink(at)
			if err != nil {
				return nil
			}
			target := to
			if !filepath.IsAbs(target) {
				target = filepath.Join(filepath.Dir(at), to)
			}
			if _, err := os.ReadDir(at); err == nil || !isDir(target) {
				return nil
			}
			if err := os.Remove(at); err != nil {
				return err
			}
			mended = true
			return symlink(to, at)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// repair makes a repository and its worktrees find each other again after it was moved, or they
// were. Git's own repair writes into the repository a worktree names, which after a copy on one
// machine is the old one; so the two files that name each other are written here.
func (w *W) repair(repo string) error {
	at := linked(repo)
	for _, pattern := range []string{
		filepath.Join(repo, ".worktrees", "*", ".git"),
		filepath.Join(repo, ".claude", "worktrees", "*", ".git"),
		w.path(".worktrees", filepath.Base(repo), "*", ".git"),
	} {
		files, _ := filepath.Glob(pattern)
		for _, f := range files {
			at = append(at, filepath.Dir(f))
		}
	}
	for _, dir := range at {
		joined, err := w.join(repo, dir)
		if err != nil {
			return err
		}
		if joined {
			w.say("moved", "%s: a worktree of %s again", dir, repo)
		}
	}
	return nil
}

// record is the folder in which a worktree's repository keeps what it knows of it, as the
// worktree's file .git names it; "" when dir is no worktree.
func record(dir string) string {
	b, err := os.ReadFile(filepath.Join(dir, ".git"))
	if err != nil {
		return ""
	}
	at := filepath.FromSlash(strings.TrimSpace(strings.TrimPrefix(string(b), "gitdir:")))
	if !filepath.IsAbs(at) {
		at = filepath.Join(dir, at)
	}
	if filepath.Base(filepath.Dir(at)) != "worktrees" {
		return ""
	}
	return at
}

// names says whether a record leads back to the worktree in dir.
func names(record, dir string) bool {
	b, err := os.ReadFile(filepath.Join(record, "gitdir"))
	if err != nil {
		return false
	}
	at := filepath.FromSlash(strings.TrimSpace(string(b)))
	if !filepath.IsAbs(at) {
		at = filepath.Join(record, at)
	}
	return real(at) == real(filepath.Join(dir, ".git"))
}

// of says whether dir is a worktree of repo, and both know it.
func of(repo, dir string) bool {
	at := record(dir)
	return at != "" && real(filepath.Dir(filepath.Dir(at))) == real(filepath.Join(repo, ".git")) && names(at, dir)
}

// join makes dir a worktree of repo again, where it was one before one of them was moved. One that
// belongs to a repository that is still there is left to it, unless dir came with the workspace.
func (w *W) join(repo, dir string) (bool, error) {
	at := record(dir)
	if at == "" || of(repo, dir) || (!isGone(at) && (names(at, dir) || !in(w.Root, real(dir)))) {
		return false, nil
	}
	own := filepath.Join(repo, ".git", "worktrees", filepath.Base(at))
	if !isDir(own) {
		return false, nil
	}
	if err := os.WriteFile(filepath.Join(own, "gitdir"), []byte(filepath.ToSlash(filepath.Join(dir, ".git"))+"\n"), 0o644); err != nil {
		return false, err
	}
	return true, os.WriteFile(filepath.Join(dir, ".git"), []byte("gitdir: "+filepath.ToSlash(own)+"\n"), 0o644)
}

func isGone(p string) bool { _, err := os.Stat(p); return errors.Is(err, fs.ErrNotExist) }

// strange says whether a checkout has a link that led to the workspace at another place.
func (w *W) strange(dir string) bool {
	for _, name := range links {
		if w.stale(filepath.Join(dir, name), w.path(name)) {
			return true
		}
	}
	return false
}

// stale says whether at is a link that Link made to the workspace at another place: it names the
// same thing in a folder that is gone, or that is another workspace.
func (w *W) stale(at, target string) bool {
	to, err := os.Readlink(at)
	if err != nil || leadsTo(at, target) || filepath.Base(filepath.FromSlash(to)) != filepath.Base(target) {
		return false
	}
	return isGone(at) || isDir(filepath.Join(filepath.Dir(to), ".dev", "engine")) || isDir(filepath.Join(filepath.Dir(to), ".dev", "project"))
}

// presetPath is how a project names the workspace's OpenSpec presets: through the link .claude that
// every checkout has, so that the file is the same wherever the workspace lies.
const presetPath = "../.claude/preset"

// presetLink makes .claude/preset where a workspace of an earlier version has none.
func (w *W) presetLink() error {
	if at := w.path(".claude", "preset"); !taken(at) && isDir(w.path(".claude")) {
		return symlink(filepath.Join("..", ".dev", "preset"), at)
	}
	return nil
}

// preset makes a checkout's OpenSpec config name the presets by presetPath, always or only when the
// path it names is not this workspace's.
func (w *W) preset(dir string, always bool) (bool, error) {
	config := filepath.Join(dir, "openspec", "config.yaml")
	b, err := os.ReadFile(config)
	if err != nil {
		return false, nil
	}
	list, changed := strings.SplitAfter(string(b), "\n"), false
	for i, line := range list {
		key, value, ok := strings.Cut(line, "path:")
		value = strings.Trim(strings.TrimSpace(value), `"'`)
		if !ok || strings.Trim(key, " -\t") != "" || !strings.HasSuffix(strings.ReplaceAll(value, `\`, "/"), "/.dev/preset") {
			continue
		}
		if !always && filepath.IsAbs(filepath.FromSlash(value)) && isDir(value) && real(value) == real(w.path(".dev", "preset")) {
			continue
		}
		list[i], changed = key+"path: "+presetPath+line[len(strings.TrimRight(line, "\r\n")):], true
	}
	if !changed {
		return false, nil
	}
	return true, os.WriteFile(config, []byte(strings.Join(list, "")), 0o644)
}

// unpack puts the worktrees a pack brought back to where they lay from the home folder, or into
// .worktrees, and answers the pack's note; nil when the workspace came in no pack.
func (w *W) unpack() (*moved, error) {
	file := w.path(filepath.FromSlash(movedDir), "moved.json")
	b, err := os.ReadFile(file)
	if err != nil {
		return nil, nil
	}
	var note moved
	if err := json.Unmarshal(b, &note); err != nil {
		return nil, fmt.Errorf("%s does not read: %w", file, err)
	}
	user, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	still := []outside{}
	for _, o := range note.Worktrees {
		from, repo := w.path(filepath.FromSlash(o.In)), w.path(filepath.FromSlash(o.Main))
		if !filepath.IsLocal(filepath.FromSlash(o.In)) || !filepath.IsLocal(filepath.FromSlash(o.Main)) || !isDir(from) {
			continue
		}
		to := w.path(".worktrees", filepath.Base(repo), filepath.Base(o.Name))
		if o.Home != "" && filepath.IsLocal(filepath.FromSlash(o.Home)) {
			to = filepath.Join(user, filepath.FromSlash(o.Home))
		}
		if taken(to) {
			fmt.Fprintf(w.Err, "left     %s: something else is already there; the worktree waits in %s\n", to, from)
			still = append(still, o)
			continue
		}
		if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
			return nil, err
		}
		if err := os.Rename(from, to); err != nil {
			fmt.Fprintf(w.Err, "left     %v; the worktree waits in %s\n", err, from)
			still = append(still, o)
			continue
		}
		if joined, err := w.join(repo, to); err != nil {
			return nil, err
		} else if !joined && !of(repo, to) {
			fmt.Fprintf(w.Err, "left     %s: %s does not know it as its worktree\n", to, repo)
			continue
		}
		w.say("moved", "the worktree %s", to)
	}
	os.Remove(w.path(filepath.FromSlash(movedDir), "worktrees")) // only when it is empty
	if len(still) != len(note.Worktrees) {
		note.Worktrees = still
		if err := os.WriteFile(file, pretty(note), 0o600); err != nil {
			return nil, err
		}
	}
	for _, kind := range []struct{ folder, how string }{
		{"conda", "make each again: conda env create -p .conda/envs/<name> -f <file>"},
		{"uv", "make each again: uv venv .uv/envs/<name>, then uv pip install --python .uv/envs/<name> -r <file>"},
		{"services", "your own services: put each back by hand, with this machine's paths"},
	} {
		if dir := w.path(filepath.FromSlash(movedDir), kind.folder); isDir(dir) {
			w.say("note", "%s: %s; then delete that folder", dir, kind.how)
		}
	}
	return &note, nil
}
