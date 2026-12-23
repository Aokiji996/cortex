package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// Phone is the phone the page is looked at on in Orca's app: the room Orca has for a page there, in
// the phone's px, and how sharp its picture shall be. A zero is one that was not said.
//
// Orca shows a phone a picture of a tab of this computer. In the app's view "Desktop site" the tab
// keeps the size it has here, and while anything moves the picture has one pixel for each px of the
// tab. So the tab gets the phone's shape with more px than the phone, and the page, asked in its
// address (?phone=<width>), fills it with a phone's layout, enlarged. The tab has to fit into Orca's
// browser area on this computer: a larger one reaches the phone out of proportion.
type Phone struct {
	Width  int     `json:"width"`
	Height int     `json:"height"`
	Sharp  float64 `json:"sharp"` // the most times the phone's px, across and down
	Learn  bool    `json:"-"`     // read width and height from the phone itself
}

// localPhone keeps the phone's numbers for this machine, in the workspace's folder.
const localPhone = "phone.local.json"

// aPhone stands in until a phone's own numbers are given or learned.
var aPhone = Phone{Width: 390, Height: 664, Sharp: 2.5}

// orcaCall runs one command of Orca's and answers its result.
type orcaCall func(words ...string) (json.RawMessage, error)

// desk is what Phone needs of this computer; a test stands in for it.
type desk struct {
	orca  orcaCall
	sleep func(time.Duration)
	tries int // how often the phone is looked for, every lookEvery
}

const lookEvery = 700 * time.Millisecond

// Phone opens the page in Orca in the phone's shape, or gives the tab it opened before that shape again.
func (w *W) Phone(ask Phone) error {
	cli := orca()
	if cli == "" {
		return errors.New("Orca's command line is not on this machine: install Orca (https://onorca.dev), and its command in Orca's settings")
	}
	return w.phone(ask, desk{sleep: time.Sleep, tries: 260, orca: func(words ...string) (json.RawMessage, error) {
		ctx, stop := context.WithTimeout(context.Background(), 30*time.Second)
		defer stop()
		out, err := exec.CommandContext(ctx, cli, append(words, "--json")...).Output()
		return orcaResult(words, out, err)
	}})
}

// orcaResult reads what a command of Orca's printed.
func orcaResult(words []string, out []byte, err error) (json.RawMessage, error) {
	var a struct {
		OK     bool            `json:"ok"`
		Result json.RawMessage `json:"result"`
		Error  struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	name := strings.Join(words[:min(2, len(words))], " ")
	if json.Unmarshal(out, &a) != nil {
		if err != nil {
			return nil, fmt.Errorf("Orca's %s: %w", name, err)
		}
		return nil, fmt.Errorf("Orca's %s did not answer as expected", name)
	}
	if !a.OK {
		return nil, fmt.Errorf("Orca's %s: %s", name, a.Error.Message)
	}
	return a.Result, nil
}

// keptPhone reads the phone's numbers, with those said now over them.
func (w *W) keptPhone(ask Phone) (p Phone, was Phone, err error) {
	p = aPhone
	b, err := os.ReadFile(w.path(localPhone))
	switch {
	case err == nil:
		if err := json.Unmarshal(b, &p); err != nil {
			return p, was, fmt.Errorf("%s does not read: %w", localPhone, err)
		}
		was = p
	case !errors.Is(err, os.ErrNotExist):
		return p, was, err
	}
	if ask.Width != 0 {
		p.Width = ask.Width
	}
	if ask.Height != 0 {
		p.Height = ask.Height
	}
	if ask.Sharp != 0 {
		p.Sharp = ask.Sharp
	}
	return p, was, p.check()
}

// check refuses numbers that are no phone's.
func (p Phone) check() error {
	switch {
	case p.Width < 280 || p.Width > 640:
		return fmt.Errorf("a phone's width is 280 to 640 px, not %d", p.Width)
	case p.Height < 400 || p.Height > 1400:
		return fmt.Errorf("a phone's height is 400 to 1400 px, not %d", p.Height)
	case !(p.Sharp >= 1 && p.Sharp <= 3):
		return fmt.Errorf("sharp is 1 to 3 times the phone's px, not %v", p.Sharp)
	}
	return nil
}

// extent is a tab's: its px and its density.
type extent struct {
	w, h int
	d    float64
}

// fit is the largest size of the phone's shape that is no sharper than asked and lies inside the
// browser area of this computer, and how many times the phone's px it is.
func (p Phone) fit(area extent) (extent, float64) {
	k := min(p.Sharp, float64(area.w)/float64(p.Width), float64(area.h)/float64(p.Height))
	k = math.Floor(k*100+1e-9) / 100
	return extent{int(math.Round(float64(p.Width) * k)), int(math.Round(float64(p.Height) * k)), 1}, k
}

func (w *W) phone(ask Phone, d desk) error {
	p, was, err := w.keptPhone(ask)
	if err != nil {
		return err
	}
	if err := answers(w.Services()[0].Look); err != nil {
		return err
	}
	area, err := w.area(d)
	if err != nil {
		return err
	}
	id, to, k, err := w.shape(d, p, area)
	if err != nil {
		return err
	}
	if ask.Learn {
		fmt.Fprintln(w.Out, "On the phone, in Orca: open this tab, then More, and turn \"Desktop site\" off. Leave the page on the screen.")
		seen, err := d.learn(id, to)
		if err != nil {
			return err
		}
		if seen.h >= area.h {
			return fmt.Errorf("the phone is taller than Orca's browser area on this computer (%d px): make Orca's window taller and learn it again", area.h)
		}
		p.Width, p.Height = seen.w, seen.h
		if err := p.check(); err != nil {
			return err
		}
		fmt.Fprintf(w.Out, "Seen: %d x %d. Now turn \"Desktop site\" on again.\n", p.Width, p.Height)
		if err := d.back(id, to); err != nil {
			return err
		}
		if _, to, k, err = w.shape(d, p, area); err != nil {
			return err
		}
	}
	if p != was {
		if err := os.WriteFile(w.path(localPhone), pretty(p), 0o644); err != nil {
			return err
		}
		w.say("kept", "%s: %d x %d, sharp %v", localPhone, p.Width, p.Height, p.Sharp)
	}
	w.say("opened", "%s in Orca: %d x %d, %v times the phone's px", p.address(""), to.w, to.h, k)
	if k < p.Sharp {
		w.say("note", "no more than %v fits into Orca's browser area here, %d x %d px; you asked for %v: make Orca's window larger and run cortex phone again", k, area.w, area.h, p.Sharp)
	}
	if !ask.Learn {
		fmt.Fprintln(w.Out, "On the phone, in Orca: open this tab, then More, and turn \"Desktop site\" on.")
	}
	return nil
}

// answers says whether the hub runs.
func answers(look string) error {
	c := http.Client{Timeout: 3 * time.Second}
	r, err := c.Get(look)
	if err != nil {
		return errors.New("the hub does not answer: start it with cortex service start")
	}
	r.Body.Close()
	return nil
}

// address is the page's for this phone; at is the place in the page, from its #.
func (p Phone) address(at string) string {
	return fmt.Sprintf("http://127.0.0.1:%d/?phone=%d%s", Port(), p.Width, at)
}

func (w *W) here() string { return "path:" + w.Root }

// area is the room Orca's browser has for a tab on this computer, read from an empty tab behind the
// others, which is closed again.
func (w *W) area(d desk) (extent, error) {
	id, err := w.newTab(d, "about:blank")
	if err != nil {
		return extent{}, err
	}
	defer d.orca("tab", "close", "--page", id)
	for i := 0; i < 8; i++ {
		d.sleep(300 * time.Millisecond)
		d.orca("screenshot", "--page", id) // has the tab drawn: before that it knows no size
		if s, err := d.look(id, "innerWidth,innerHeight"); err == nil && s.w > 0 && s.h > 0 {
			if s.w < 200 || s.h < 300 {
				return s, fmt.Errorf("Orca's browser area is only %d x %d px: make Orca's window larger", s.w, s.h)
			}
			return s, nil
		}
	}
	return extent{}, errors.New("Orca did not say how large its browser area is: is its window open?")
}

func (w *W) newTab(d desk, at string, more ...string) (string, error) {
	r, err := d.orca(append([]string{"tab", "create", "--url", at, "--worktree", w.here()}, more...)...)
	if err != nil {
		return "", err
	}
	var t struct {
		ID string `json:"browserPageId"`
	}
	if json.Unmarshal(r, &t) != nil || t.ID == "" {
		return "", errors.New("Orca made a tab and did not name it")
	}
	return t.ID, nil
}

// shape finds the tab opened for a phone before, or opens one, and gives it the phone's shape.
func (w *W) shape(d desk, p Phone, area extent) (id string, to extent, k float64, err error) {
	r, err := d.orca("tab", "list", "--worktree", w.here())
	if err != nil {
		return "", to, 0, err
	}
	var list struct {
		Tabs []struct {
			ID  string `json:"browserPageId"`
			URL string `json:"url"`
		} `json:"tabs"`
	}
	if err := json.Unmarshal(r, &list); err != nil {
		return "", to, 0, err
	}
	for _, t := range list.Tabs {
		u, err := url.Parse(t.URL)
		if err != nil || u.Scheme != "http" || u.Host != "127.0.0.1:"+strconv.Itoa(Port()) || !u.Query().Has("phone") {
			continue
		}
		id = t.ID
		if u.Query().Get("phone") != strconv.Itoa(p.Width) {
			_, at, _ := strings.Cut(t.URL, "#")
			if at != "" {
				at = "#" + at
			}
			if _, err := d.orca("goto", "--url", p.address(at), "--page", id); err != nil {
				return "", to, 0, err
			}
		}
		if _, err := d.orca("tab", "switch", "--page", id, "--focus"); err != nil {
			return "", to, 0, err
		}
		break
	}
	if id == "" {
		if id, err = w.newTab(d, p.address(""), "--focus"); err != nil {
			return "", to, 0, err
		}
	}
	to, k = p.fit(area)
	_, err = d.orca("viewport", "--width", strconv.Itoa(to.w), "--height", strconv.Itoa(to.h), "--scale", "1", "--mobile", "--page", id)
	return id, to, k, err
}

// look reads two lengths of a tab and its density.
func (d desk) look(id, what string) (extent, error) {
	r, err := d.orca("eval", "--expression", "JSON.stringify(["+what+",devicePixelRatio])", "--page", id)
	if err != nil {
		return extent{}, err
	}
	var said struct {
		Result string `json:"result"`
	}
	var n []float64
	if err := json.Unmarshal(r, &said); err != nil {
		return extent{}, err
	}
	if err := json.Unmarshal([]byte(said.Result), &n); err != nil || len(n) != 3 {
		return extent{}, errors.New("the tab did not say its size")
	}
	return extent{int(math.Round(n[0])), int(math.Round(n[1])), n[2]}, nil
}

const screen = "screen.width,screen.height"

// learn waits until the phone shows the tab in its own size, which it gives the tab while "Desktop
// site" is off, and answers that size once it stands.
func (d desk) learn(id string, ours extent) (extent, error) {
	var last extent
	for i := 0; i < d.tries; i++ {
		if s, err := d.look(id, screen); err == nil {
			if s != ours && s == last {
				return s, nil
			}
			last = s
		}
		d.sleep(lookEvery)
	}
	return extent{}, errors.New("the phone's own size was not seen, and its numbers stay as they were. Run cortex phone --learn again with the page on the phone's screen")
}

// back waits until the tab has the size given here again, which it gets once "Desktop site" is on.
func (d desk) back(id string, ours extent) error {
	for i := 0; i < d.tries; i++ {
		if s, err := d.look(id, screen); err == nil && s == ours {
			return nil
		}
		d.sleep(lookEvery)
	}
	return errors.New("\"Desktop site\" stayed off, and the phone's numbers stay as they were. Run cortex phone --learn again")
}
