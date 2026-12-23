package workspace

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"hub/internal/sys"
)

// No test reaches the Antigravity of this machine: its servers are the user's own. A test that
// names the hub there puts a stand-in for the command in place (standIn).
func init() { antigravityCLI = "" }

// open makes an empty workspace, a git repository, with a home folder and a Codex config of its own.
func open(t *testing.T) (*W, *bytes.Buffer) {
	t.Helper()
	top := t.TempDir()
	root, home := filepath.Join(top, "ws"), filepath.Join(top, "home")
	for _, d := range []string{filepath.Join(root, ".dev", "bin"), filepath.Join(home, ".codex")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("CODEX_HOME", filepath.Join(home, ".codex"))
	var said bytes.Buffer
	w, err := Open(root, &said, &said)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := git(w.Root, "init", "-q"); err != nil {
		t.Fatal(err)
	}
	return w, &said
}

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestConfigsNameTheHubAndTheUsersOwnServers(t *testing.T) {
	w, _ := open(t)
	// An earlier .mcp.json: its servers are kept, its hub is not.
	write(t, w.path(".mcp.json"), `{"mcpServers":{"hub":{"command":"/old/hub"},"zotero":{"type":"http","url":"http://127.0.0.1:8943/mcp"}}}`)
	if err := w.configs(); err != nil {
		t.Fatal(err)
	}
	local := read(t, w.path(localServers))
	if !strings.Contains(local, "8943") || strings.Contains(local, "/old/hub") {
		t.Errorf("%s holds %s, want zotero alone", localServers, local)
	}
	hub := w.path(".dev", "bin", sys.Exe("hub"))
	for file, client := range map[string]string{".mcp.json": "cc", ".agents/mcp_config.json": "ag"} {
		var got struct {
			Servers map[string]server `json:"mcpServers"`
		}
		if err := json.Unmarshal([]byte(read(t, w.path(file))), &got); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		if h := got.Servers["hub"]; h.Command != hub || strings.Join(h.Args, " ") != "mcp --client "+client {
			t.Errorf("%s names the hub as %+v", file, h)
		}
		if got.Servers["zotero"].URL != "http://127.0.0.1:8943/mcp" {
			t.Errorf("%s lost the user's server: %+v", file, got.Servers)
		}
	}
	toml := read(t, w.path(".codex", "config.toml"))
	for _, line := range []string{"[mcp_servers.hub]", "command = " + quote(hub), `args = ["mcp", "--client", "cx"]`, `[mcp_servers."zotero"]`, `url = "http://127.0.0.1:8943/mcp"`} {
		if !strings.Contains(toml, line+"\n") {
			t.Errorf("Codex's config lacks the line %s:\n%s", line, toml)
		}
	}
	// Written again they are the same, from mcp.local.json alone.
	before := read(t, w.path(".mcp.json"))
	if err := w.configs(); err != nil {
		t.Fatal(err)
	}
	if read(t, w.path(".mcp.json")) != before {
		t.Error("a second run changed .mcp.json")
	}
}

// standIn puts a command named agy first on the path: it lists the rows given, and writes every
// other call's words into a file, whose path is returned.
func standIn(t *testing.T, rows string) string {
	t.Helper()
	if sys.Windows {
		t.Skip("the stand-in for agy is a shell script")
	}
	bin := t.TempDir()
	list, calls := filepath.Join(bin, "rows"), filepath.Join(bin, "calls")
	write(t, list, "NAME                 TYPE   STATUS   COMMAND/URL\n"+rows)
	write(t, calls, "")
	script := "#!/bin/sh\nif [ \"$1 $2\" = \"mcp list\" ]; then cat '" + list + "'; exit 0; fi\necho \"$@\" >> '" + calls + "'\n"
	if err := os.WriteFile(filepath.Join(bin, "agy"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	antigravityCLI = "agy"
	t.Cleanup(func() { antigravityCLI = "" })
	return calls
}

func TestConfigsNameTheHubAmongAntigravitysServers(t *testing.T) {
	w, said := open(t)
	hub := w.path(".dev", "bin", sys.Exe("hub"))
	other := filepath.Join(t.TempDir(), "hub")
	write(t, other, "")
	added := "mcp add hub -- " + hub + " mcp --client ag\n"
	for _, c := range []struct{ name, rows, calls, says string }{
		{"no hub yet", "zotero               stdio  enabled  /usr/bin/zotero-mcp\n", added, "written  Antigravity's server hub"},
		{"this workspace's hub", "hub                  stdio  enabled  " + hub + " mcp --client ag\n", "", "ok       Antigravity's server hub"},
		{"a hub that is gone", "hub                  stdio  enabled  /gone/.dev/bin/hub mcp --client ag\n", added, "written  Antigravity's server hub"},
		{"another hub that is there", "hub                  stdio  enabled  " + other + " mcp --client ag\n", "", "left     Antigravity's server hub: it leads to " + other},
	} {
		t.Run(c.name, func(t *testing.T) {
			calls := standIn(t, c.rows)
			said.Reset()
			if err := w.configs(); err != nil {
				t.Fatal(err)
			}
			if got := read(t, calls); got != c.calls {
				t.Errorf("agy was called with %q, want %q", got, c.calls)
			}
			if !strings.Contains(said.String(), c.says) {
				t.Errorf("setup said\n%s\nwant the line %q", said.String(), c.says)
			}
		})
	}
}

func TestConfigsLeaveATrackedFile(t *testing.T) {
	w, said := open(t)
	write(t, w.path(".mcp.json"), `{"mcpServers":{}}`)
	if _, err := git(w.Root, "add", ".mcp.json"); err != nil {
		t.Fatal(err)
	}
	if err := w.configs(); err != nil {
		t.Fatal(err)
	}
	if got := read(t, w.path(".mcp.json")); got != `{"mcpServers":{}}` {
		t.Errorf("a file git tracks was written over: %s", got)
	}
	if !strings.Contains(said.String(), "left     .mcp.json") {
		t.Errorf("nothing was said of it:\n%s", said)
	}
}

func TestTrustIsGivenOnceAndForgotten(t *testing.T) {
	w, _ := open(t)
	config, _ := codexConfig()
	const own = "model = \"x\"\n"
	write(t, config, own)
	gone, kept := filepath.Join(w.Root, "gone"), filepath.Join(w.Root, "kept")
	for _, dir := range []string{gone, kept, gone} {
		if err := w.trust(dir); err != nil {
			t.Fatal(err)
		}
	}
	if n := strings.Count(read(t, config), trustHeader(gone)); n != 1 {
		t.Fatalf("the folder is trusted %d times, want once", n)
	}
	if err := w.Unlink(gone); err != nil {
		t.Fatal(err)
	}
	if got, want := read(t, config), own+"\n"+trustHeader(kept)+"\n"+trusted+"\n"; got != want {
		t.Errorf("after unlink the config is\n%q\nwant\n%q", got, want)
	}
	// An entry with a key of the user's own stays whole.
	write(t, config, read(t, config)+"note = 1\n")
	before := read(t, config)
	if err := w.Unlink(kept); err != nil {
		t.Fatal(err)
	}
	if read(t, config) != before {
		t.Error("an entry that holds more than the trust was changed")
	}
	if err := w.Unlink(w.Root); err == nil {
		t.Error("a folder that is still there was forgotten")
	}
}

func TestHomeLinksOnceAndReplacesNothing(t *testing.T) {
	w, _ := open(t)
	if err := w.CanLink(); err != nil {
		t.Skip(err)
	}
	for range 2 {
		if err := w.home(); err != nil {
			t.Fatal(err)
		}
	}
	user, _ := os.UserHomeDir()
	at := filepath.Join(user, ".cortex")
	if real(at) != w.Root {
		t.Fatalf("~/.cortex leads to %s, want %s", real(at), w.Root)
	}
	os.Remove(at)
	write(t, filepath.Join(at, "mine"), "x")
	if err := w.home(); err == nil || !isDir(at) || isLink(at) {
		t.Errorf("a folder of the user's own at ~/.cortex was not left alone: %v", err)
	}
}

// Orca knows a project by its real path; the skills name it through the link ~/.cortex.
func TestOrcaIsGivenAPathAsItKnowsIt(t *testing.T) {
	w, _ := open(t)
	if err := w.CanLink(); err != nil {
		t.Skip(err)
	}
	if err := w.home(); err != nil {
		t.Fatal(err)
	}
	user, _ := os.UserHomeDir()
	link, sep := filepath.Join(user, ".cortex"), string(filepath.Separator)
	project := filepath.Join(w.Root, "01-projects", "depth")
	for _, c := range []struct{ given, want []string }{
		{[]string{"repo", "show", "--repo", "path:~/.cortex/01-projects/depth"}, []string{"repo", "show", "--repo", "path:" + project}},
		{[]string{"repo", "show", "--repo=path:~/.cortex/01-projects/depth", "--json"}, []string{"repo", "show", "--repo=path:" + project, "--json"}},
		{[]string{"agent", "launch", "--worktree", "path:" + filepath.Join(link, "01-projects", "depth")}, []string{"agent", "launch", "--worktree", "path:" + project}},
		{[]string{"repo", "add", "--path", filepath.Join(link, "01-projects", "depth")}, []string{"repo", "add", "--path", project}},
		{[]string{"repo", "show", "--repo", "path:" + link}, []string{"repo", "show", "--repo", "path:" + w.Root}},
	} {
		if got := forOrca(c.given); !slices.Equal(got, c.want) {
			t.Errorf("%q became %q, want %q", c.given, got, c.want)
		}
	}
	// what is no path through the link stays as it was given
	for _, same := range [][]string{
		{"repo", "show", "--repo", "path:" + project},
		{"repo", "show", "--repo", "name:depth"},
		{"worktree", "rm", "--worktree", "path:" + link + "-old" + sep + "x"},
		{"agent", "launch", "--prompt", "path:~/.cortex/01-projects/depth", "--json"},
		{"repo", "show", "--repo", "path:~/.cortex/01-projects/depth", "--environment", "desk"},
		{"orchestration", "check"},
	} {
		if got := forOrca(same); !slices.Equal(got, same) {
			t.Errorf("%q became %q", same, got)
		}
	}
}

func TestMirrorHoldsWhatItsSourceHolds(t *testing.T) {
	top := t.TempDir()
	src, dst := filepath.Join(top, "src"), filepath.Join(top, "dst")
	write(t, filepath.Join(src, "a", "SKILL.md"), "new\n")
	write(t, filepath.Join(dst, "a", "SKILL.md"), "old\n")
	write(t, filepath.Join(dst, "a", "extra.md"), "x")
	write(t, filepath.Join(dst, "dropped", "SKILL.md"), "x")
	write(t, filepath.Join(dst, copyMark), "mark")
	if err := mirror(src, dst); err != nil {
		t.Fatal(err)
	}
	if got := read(t, filepath.Join(dst, "a", "SKILL.md")); got != "new\n" {
		t.Errorf("the copy holds %q", got)
	}
	for path, want := range map[string]bool{"a/extra.md": false, "dropped": false, copyMark: true} {
		if taken(filepath.Join(dst, filepath.FromSlash(path))) != want {
			t.Errorf("%s is there: %v, want %v", path, !want, want)
		}
	}
}

// OpenSpec built in the workspace is started from where the workspace lies now.
func TestOpenspecIsWrittenForThisPlace(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	w, _ := open(t)
	name := map[bool]string{true: "openspec.cmd", false: "openspec"}[sys.Windows]
	write(t, w.path(".dev", "bin", name), "exec /old/place/.dev/vendor/openspec/bin/openspec.js\n")
	write(t, w.path(".dev", "vendor", "openspec", "bin", "openspec.js"), "")
	if err := w.commands(); err != nil {
		t.Fatal(err)
	}
	if got := read(t, w.path(".dev", "bin", name)); !strings.Contains(got, "/old/place") {
		t.Errorf("one that is not built was taken: %s", got)
	}
	if err := os.MkdirAll(w.path(".dev", "vendor", "openspec", "dist"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := w.commands(); err != nil {
		t.Fatal(err)
	}
	if got := read(t, w.path(".dev", "bin", name)); !strings.Contains(got, w.path(".dev", "vendor", "openspec", "bin", "openspec.js")) {
		t.Errorf("the command still starts another place's: %s", got)
	}
}
