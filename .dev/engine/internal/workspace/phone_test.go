package workspace

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// anOrca stands in for Orca: its tabs, the browser area of this computer, and a phone that looks at a tab.
type anOrca struct {
	area  extent
	tabs  []*aTab
	made  int
	said  []string // each command that changes something
	slept int
	phone func(o *anOrca, t *aTab) extent // what the phone makes of a tab now; nil while none looks
}

type aTab struct {
	id, url string
	pin     extent
	drawn   bool
}

func (o *anOrca) tab(words []string) *aTab {
	for i, x := range words {
		if x == "--page" {
			for _, t := range o.tabs {
				if t.id == words[i+1] {
					return t
				}
			}
		}
	}
	return nil
}

func (o *anOrca) call(words ...string) (json.RawMessage, error) {
	get := func(name string) string {
		for i, x := range words {
			if x == name {
				return words[i+1]
			}
		}
		return ""
	}
	t := o.tab(words)
	if name := words[0]; name != "eval" && name != "screenshot" && words[1] != "list" {
		o.said = append(o.said, strings.Join(words, " "))
	}
	answer := func(v any) (json.RawMessage, error) { b, err := json.Marshal(v); return b, err }
	switch words[0] + " " + words[1] {
	case "tab create":
		o.made++
		t = &aTab{id: fmt.Sprintf("t%d", o.made), url: get("--url")}
		o.tabs = append(o.tabs, t)
		return answer(map[string]string{"browserPageId": t.id})
	case "tab list":
		list := []map[string]string{}
		for _, t := range o.tabs {
			list = append(list, map[string]string{"browserPageId": t.id, "url": t.url})
		}
		return answer(map[string]any{"tabs": list})
	}
	if t == nil {
		return nil, errors.New("no such tab")
	}
	switch words[0] {
	case "tab":
		if words[1] == "close" {
			for i, x := range o.tabs {
				if x == t {
					o.tabs = append(o.tabs[:i], o.tabs[i+1:]...)
				}
			}
		}
	case "goto":
		t.url = get("--url")
	case "screenshot":
		t.drawn = true
	case "viewport":
		fmt.Sscan(get("--width")+" "+get("--height")+" "+get("--scale"), &t.pin.w, &t.pin.h, &t.pin.d)
	case "eval":
		s := t.pin
		if s == (extent{}) && t.drawn {
			s = o.area
		}
		if o.phone != nil {
			s = o.phone(o, t)
		}
		return answer(map[string]string{"result": fmt.Sprintf("[%d,%d,%v]", s.w, s.h, s.d)})
	}
	return answer(map[string]any{})
}

func (o *anOrca) desk() desk {
	return desk{orca: o.call, sleep: func(time.Duration) { o.slept++ }, tries: 20}
}

// withHub has a hub answer at this workspace's port.
func withHub(t *testing.T) string {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(s.Close)
	u, _ := url.Parse(s.URL)
	t.Setenv("CORTEX_PORT", u.Port())
	return s.URL
}

func TestPhoneOpensAndKeeps(t *testing.T) {
	w, said := open(t)
	at := withHub(t)
	o := &anOrca{area: extent{1237, 959, 1}}
	must(t, w.phone(Phone{Width: 380, Height: 674}, o.desk()))
	if len(o.tabs) != 1 || o.tabs[0].url != at+"/?phone=380" || o.tabs[0].pin != (extent{540, 957, 1}) {
		t.Fatalf("one tab in the phone's shape, inside the browser area: %+v", *o.tabs[0])
	}
	b, err := os.ReadFile(w.path(localPhone))
	must(t, err)
	var kept Phone
	must(t, json.Unmarshal(b, &kept))
	if kept != (Phone{Width: 380, Height: 674, Sharp: 2.5}) {
		t.Fatalf("kept %+v", kept)
	}
	if !strings.Contains(said.String(), "1.42 times") || !strings.Contains(said.String(), "window larger") {
		t.Fatalf("it says how sharp it came out and why no sharper:\n%s", said)
	}

	// again, in a larger window: the same tab, the numbers kept, the place in the page too
	o.tabs[0].url += "#/p/depth"
	o.area, o.said = extent{1600, 1800, 1}, nil
	must(t, w.phone(Phone{}, o.desk()))
	if len(o.tabs) != 1 || o.tabs[0].pin != (extent{950, 1685, 1}) || o.tabs[0].url != at+"/?phone=380#/p/depth" {
		t.Fatalf("the tab opened before is given the new size and stays where it is: %+v", *o.tabs[0])
	}
	for _, x := range o.said {
		if strings.HasPrefix(x, "goto") {
			t.Fatalf("it is not loaded anew: %q", x)
		}
	}
	// another phone: the tab goes to the new width and keeps its place
	must(t, w.phone(Phone{Width: 412, Sharp: 1.5}, o.desk()))
	if o.tabs[0].url != at+"/?phone=412#/p/depth" || o.tabs[0].pin != (extent{618, 1011, 1}) {
		t.Fatalf("another width: %+v", *o.tabs[0])
	}
}

func TestPhoneLeavesOtherTabs(t *testing.T) {
	w, _ := open(t)
	at := withHub(t)
	mine := []*aTab{{id: "a", url: at + "/#/inbox"}, {id: "b", url: "https://example.org/?phone=380"}, {id: "c", url: "http://127.0.0.1:1/?phone=380"}}
	o := &anOrca{area: extent{1000, 1000, 1}, tabs: append([]*aTab{}, mine...)}
	must(t, w.phone(Phone{}, o.desk()))
	if len(o.tabs) != 4 {
		t.Fatalf("a tab of its own, and the empty one it measured with closed: %d tabs", len(o.tabs))
	}
	for _, x := range mine {
		if x.pin != (extent{}) {
			t.Fatalf("%s was given a size", x.url)
		}
	}
}

func TestPhoneLearns(t *testing.T) {
	w, said := open(t)
	withHub(t)
	n := 0
	o := &anOrca{area: extent{1237, 959, 1}}
	look := func(o *anOrca, tab *aTab) extent {
		if !strings.Contains(tab.url, "phone=") {
			return o.area
		}
		switch n++; {
		case n < 4:
			return tab.pin
		case n == 4:
			return extent{380, 500, 1.85} // the app still opening
		case n < 8:
			return extent{380, 674, 1.85}
		}
		return tab.pin
	}
	o.phone = look
	must(t, w.phone(Phone{Learn: true}, o.desk()))
	if p := o.tabs[0].pin; p != (extent{540, 957, 1}) || !strings.HasSuffix(o.tabs[0].url, "?phone=380") {
		t.Fatalf("the size that stands is learned: %+v", *o.tabs[0])
	}
	if !strings.Contains(said.String(), "380 x 674") {
		t.Fatal(said)
	}
	before, err := os.ReadFile(w.path(localPhone))
	must(t, err)

	// a phone that never shows it, and one taller than the browser area: nothing is changed
	o.phone = nil
	if err := w.phone(Phone{Learn: true}, o.desk()); err == nil || !strings.Contains(err.Error(), "not seen") {
		t.Fatalf("not seen: %v", err)
	}
	n = 0
	o.phone = func(o *anOrca, tab *aTab) extent {
		if s := look(o, tab); s != (extent{380, 674, 1.85}) {
			return s
		}
		return extent{380, 959, 1.85}
	}
	if err := w.phone(Phone{Learn: true}, o.desk()); err == nil || !strings.Contains(err.Error(), "taller") {
		t.Fatalf("taller than the area: %v", err)
	}
	after, err := os.ReadFile(w.path(localPhone))
	must(t, err)
	if string(after) != string(before) {
		t.Fatalf("kept anew: %s", after)
	}
}

func TestPhoneRefuses(t *testing.T) {
	w, _ := open(t)
	withHub(t)
	o := &anOrca{area: extent{1237, 959, 1}}
	for _, p := range []Phone{{Width: 100}, {Width: 279}, {Width: 600}, {Width: 900}, {Height: 100}, {Sharp: 9}, {Sharp: .5}, {Width: -380}} {
		if err := w.phone(p, o.desk()); err == nil {
			t.Fatalf("%+v was taken", p)
		}
	}
	if len(o.said) != 0 {
		t.Fatalf("Orca was asked for something: %v", o.said)
	}
	write(t, w.path(localPhone), `{"width": "wide"}`)
	if err := w.phone(Phone{}, o.desk()); err == nil || !strings.Contains(err.Error(), localPhone) {
		t.Fatalf("a file that does not read is named: %v", err)
	}
	must(t, os.Remove(w.path(localPhone)))
	o.area = extent{0, 0, 1}
	if err := w.phone(Phone{}, o.desk()); err == nil || len(o.tabs) != 0 {
		t.Fatalf("no area, no tab left behind: %v, %d tabs", err, len(o.tabs))
	}
	t.Setenv("CORTEX_PORT", "1")
	if err := w.phone(Phone{}, o.desk()); err == nil || !strings.Contains(err.Error(), "hub does not answer") {
		t.Fatalf("no hub: %v", err)
	}
}

// TestPhoneWidths: a phone's window is the page's compact size, which ends at 600 px (.dev/ui/src/layout.ts, ASKED_MOST).
func TestPhoneWidths(t *testing.T) {
	for width, ok := range map[int]bool{279: false, 280: true, 599: true, 600: false} {
		err := (Phone{Width: width, Height: 664, Sharp: 2}).check()
		if (err == nil) != ok {
			t.Errorf("%d px: %v", width, err)
		}
	}
}

func TestOrcaResult(t *testing.T) {
	words := []string{"tab", "create", "--url", "x"}
	if r, err := orcaResult(words, []byte(`{"ok":true,"result":{"a":1}}`), nil); err != nil || string(r) != `{"a":1}` {
		t.Fatal(string(r), err)
	}
	if _, err := orcaResult(words, []byte(`{"ok":false,"error":{"message":"no window"}}`), errors.New("exit status 1")); err == nil || err.Error() != "Orca's tab create: no window" {
		t.Fatal(err)
	}
	if _, err := orcaResult(words, nil, errors.New("exit status 1")); err == nil || !strings.Contains(err.Error(), "exit status 1") {
		t.Fatal(err)
	}
}
