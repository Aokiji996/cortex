package workspace

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
)

func TestServersAreMarkedAndTheRestOfTheFileStays(t *testing.T) {
	w, _ := open(t)
	write(t, w.path(localServers), `{"note":"mine","servers":{"own":{"url":"https://a.example/mcp","headers":{"X":"1"}},"zotero":{"url":"http://127.0.0.1:9001/mcp"}}}`)
	if list, err := w.shared(); err != nil || len(list) != 0 {
		t.Fatalf("a server that is only named is run: %v %v", list, err)
	}
	if err := w.mark("zotero", "http://127.0.0.1:9001/mcp"); err != nil {
		t.Fatal(err)
	}
	list, err := w.shared()
	if err != nil || len(list) != 1 {
		t.Fatalf("Cortex runs %v (%v), want zotero alone", list, err)
	}
	if s := list[0]; s.Name != "cortex-mcp-zotero" || s.Bin != pythonIn(w.environmentOf("zotero")) || !strings.HasSuffix(strings.Join(s.Args, " "), "--host 127.0.0.1 --port 9001") {
		t.Errorf("it is run as %+v", s)
	}
	if err := w.configs(); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{".mcp.json", ".codex/config.toml", ".agents/mcp_config.json"} {
		if got := read(t, w.path(f)); !strings.Contains(got, "http://127.0.0.1:9001/mcp") || strings.Contains(got, "run") {
			t.Errorf("%s names it wrongly:\n%s", f, got)
		}
	}
	if err := w.mark("zotero", ""); err != nil {
		t.Fatal(err)
	}
	var file map[string]any
	if err := json.Unmarshal([]byte(read(t, w.path(localServers))), &file); err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(file); got != "map[note:mine servers:map[own:map[headers:map[X:1] url:https://a.example/mcp]]]" {
		t.Errorf("the file holds %s", got)
	}
}

func TestServersThatCannotBeRunAreSaid(t *testing.T) {
	w, _ := open(t)
	for _, c := range [][2]string{
		{`{"other":{"url":"http://127.0.0.1:9001/mcp","run":true}}`, "no way to run"},
		{`{"zotero":{"url":"http://0.0.0.0:9001/mcp","run":true}}`, "no address"},
		{`{"zotero":{"command":"zotero-mcp","run":true}}`, "no address"},
	} {
		write(t, w.path(localServers), `{"servers":`+c[0]+`}`)
		if _, err := w.shared(); err == nil || !strings.Contains(err.Error(), c[1]) {
			t.Errorf("%s: %v, want %q", c[0], err, c[1])
		}
	}
	if err := w.Shared("install", []string{"nothing"}); err == nil {
		t.Error("a server Cortex does not know was installed")
	}
}

// Every server of the catalogue stands in the lists its packages come from.
func TestCatalogueHasItsPackages(t *testing.T) {
	const dir = "../../../servers/"
	packages := read(t, dir+"package.json")
	for _, s := range catalogue {
		if s.node != "" {
			parts := strings.SplitN(s.node, "/", 3)
			if !strings.Contains(packages, `"`+parts[0]+"/"+parts[1]+`"`) {
				t.Errorf("package.json does not name %s", s.name)
			}
		} else if read(t, dir+s.name+".txt") == "" {
			t.Errorf("%s has no list", s.name)
		}
	}
}

func TestPackagesAreMadeOnce(t *testing.T) {
	w, _ := open(t)
	list := w.path(".dev", "servers", "zotero.txt")
	write(t, list, "a==1\n")
	want, err := sum([]string{w.Root}, list)
	if err != nil {
		t.Fatal(err)
	}
	env := w.environmentOf("zotero")
	write(t, w.path(".uv", "envs", "mcp-zotero", made), want+"\n")
	if !standing(env, want) {
		t.Error("what was made from this list is made again")
	}
	write(t, list, "a==2\n")
	if again, _ := sum([]string{w.Root}, list); standing(env, again) {
		t.Error("a changed list changes nothing")
	}
	if moved, _ := sum([]string{"/elsewhere"}, list); standing(env, moved) {
		t.Error("an environment of another place is taken")
	}
}

// server answers as an MCP server does, in a stream or not, and asks who calls or does not.
func mcpServer(t *testing.T, stream, guard bool) string {
	s := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if guard && !strings.HasPrefix(r.Host, "127.0.0.1:") {
			rw.WriteHeader(http.StatusMisdirectedRequest)
			return
		}
		if guard && r.Header.Get("Origin") != "" {
			rw.WriteHeader(http.StatusForbidden)
			return
		}
		b, _ := io.ReadAll(r.Body)
		var m struct {
			ID     int
			Method string
			Params struct{ Cursor string }
		}
		json.Unmarshal(b, &m)
		result := `{"protocolVersion":"2025-06-18"}`
		switch {
		case r.Method == "DELETE":
			return
		case m.Method == "initialize":
			rw.Header().Set("Mcp-Session-Id", "s1")
		case r.Header.Get("Mcp-Session-Id") != "s1":
			rw.WriteHeader(http.StatusBadRequest)
			return
		case m.Method == "notifications/initialized":
			rw.WriteHeader(http.StatusAccepted)
			return
		case m.Params.Cursor == "":
			result = `{"tools":[{},{}],"nextCursor":"more"}`
		default:
			result = `{"tools":[{}]}`
		}
		reply := fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"result":%s}`, m.ID, result)
		if !stream {
			rw.Header().Set("Content-Type", "application/json")
			io.WriteString(rw, reply)
			return
		}
		rw.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprintf(rw, ": hello\r\n\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}\r\n\r\nevent: message\r\ndata: %s\r\n\r\n", reply)
		rw.(http.Flusher).Flush()
		<-r.Context().Done() // the stream stays open: the reply is taken from it all the same
	}))
	t.Cleanup(func() { s.CloseClientConnections(); s.Close() })
	return s.URL + "/mcp"
}

func TestTalkCountsTheTools(t *testing.T) {
	for _, stream := range []bool{false, true} {
		at := mcpServer(t, stream, true)
		if n, err := talk(at); err != nil || n != 3 {
			t.Errorf("stream %v: %d tools, %v, want 3", stream, n, err)
		}
		if err := refuses(at); err != nil {
			t.Errorf("stream %v: %v", stream, err)
		}
	}
	if err := refuses(mcpServer(t, false, false)); err == nil {
		t.Error("a server that lets every page in passes")
	}
	plain := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) { io.WriteString(rw, "hello") }))
	defer plain.Close()
	if _, err := talk(plain.URL + "/mcp"); err == nil {
		t.Error("a page passes as an MCP server")
	}
}

func TestNodeServersAreGuarded(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	w, _ := open(t)
	for _, s := range catalogue {
		v, err := w.service(s, "http://127.0.0.1:9002/mcp")
		if err != nil {
			t.Fatal(err)
		}
		line := strings.Join(v.Args, " ")
		if s.node != "" && (v.Env["CORTEX_MCP_PORT"] != "9002" || !strings.HasPrefix(line, "--require ") || !strings.Contains(line, "loopback.cjs")) {
			t.Errorf("%s runs without its guard: %v %v", s.name, v.Env, v.Args)
		}
		if !strings.Contains(line, "9002") {
			t.Errorf("%s does not listen where it is said to: %s", s.name, line)
		}
	}
}
