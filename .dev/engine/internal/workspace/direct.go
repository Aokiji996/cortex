package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"hub/internal/sys"
)

// Direct lets devices of master's own, a phone or a tablet, open the page in their own browser over
// Tailscale. The hub answers this machine alone and has no password. So this listens on the machine's
// Tailscale address, on no other, and takes a connection from the devices master named and from no
// one else; what it takes it passes to the hub. Tailscale itself proves which device an address is.
// It runs until it is stopped, and then nothing listens. With "always" in the config a service of its own
// runs it, so that the page is open again after the computer restarts.
type Direct struct {
	Names []string // the devices let in, by their Tailscale names; none: those the config names
	Port  int      // where it listens; 0: as the config says
	List  bool     // only say which devices there are
	Kept  bool     // as that service runs it: open while the config says always, and waiting for what is not there yet
}

// localDirect is the config, for this machine: written by hand (direct.local.example.json shows it) or
// by naming the devices to the command. It is read again while the page is served.
const localDirect = "direct.local.json"

type direct struct {
	Port    int      `json:"port"`
	Always  bool     `json:"always"` // open whenever the computer runs, by a service of its own
	Devices []device `json:"devices"`
}

// directName is the service that runs it where the config says always.
const directName = "cortex-direct"

func (w *W) directService() Service {
	return Service{Name: directName, About: "Cortex page for your own devices (" + localDirect + ")", Bin: w.path(".dev", "bin", sys.Exe("cortex")),
		Args: []string{"direct", "--kept", "--root", w.Root}, After: "cortex-hub"}
}

// always is that service where the config says so, and else nothing.
func (w *W) always() []Service {
	if c, err := w.readDirect(); err == nil && c.Always {
		return []Service{w.directService()}
	}
	return nil
}

// settleDirect puts the service in place or takes it away, as the config says now, and says how the page stands.
func (w *W) settleDirect(anew bool) {
	s := w.directService()
	c, err := w.readDirect()
	switch {
	case err != nil:
	case sys.Windows: // cortex run read the config when it was started
	case c.Always:
		err = w.install([]Service{s}, anew)
	case placed(s):
		err = w.drop([]Service{s})
	}
	if err != nil {
		fmt.Fprintf(w.Err, "note     the page for your devices: %v\n", err)
	} else if c.Always {
		w.openTo(askTailscale, 20*time.Second)
	}
}

// device is one of master's. By hand its name is enough, as a plain word; the id is Tailscale's own,
// put beside the name when the device is first seen, so that no other device can take its place by its name.
type device struct {
	Name string `json:"name"`
	ID   string `json:"id,omitempty"`
}

func (d *device) UnmarshalJSON(b []byte) error {
	if json.Unmarshal(b, &d.Name) == nil {
		return nil
	}
	type plain device
	return strictly(b, (*plain)(d))
}

// strictly reads JSON and refuses a field it does not know, so that a misspelt one is seen.
func strictly(b []byte, into any) error {
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return d.Decode(into)
}

// tailnet is what Tailscale says of this machine and of the others.
type tailnet struct {
	BackendState string
	Self         node
	Peer         map[string]node
}

type node struct {
	ID           string
	DNSName      string
	OS           string
	TailscaleIPs []netip.Addr
	UserID       int64
	Online       bool
	Expired      bool
	KeyExpiry    *time.Time // when its sign-in ends; none where master turned that off
}

func (n node) name() string { s, _, _ := strings.Cut(n.DNSName, "."); return s }

// v4 is the node's address of the old kind, which every phone's browser takes in its address bar.
func (n node) v4() (netip.Addr, bool) {
	for _, a := range n.TailscaleIPs {
		if a.Is4() {
			return a, true
		}
	}
	return netip.Addr{}, false
}

// soon is how long before the end of a sign-in to Tailscale it is said.
const soon = 14 * 24 * time.Hour

func (n node) ending(now time.Time) bool {
	return !n.Expired && n.KeyExpiry != nil && n.KeyExpiry.Before(now.Add(soon))
}

// signIn tells the page on a device which sign-ins end soon, this computer's and the device's own:
// "computer=2027-06-20T18:43:17Z device=2027-06-21T08:00:00Z".
func (t tailnet) signIn(from netip.Addr, now time.Time) string {
	var ends []string
	if t.Self.ending(now) {
		ends = append(ends, "computer="+t.Self.KeyExpiry.Format(time.RFC3339))
	}
	for _, n := range t.others() {
		if n.ending(now) && slices.Contains(n.TailscaleIPs, from) {
			ends = append(ends, "device="+n.KeyExpiry.Format(time.RFC3339))
		}
	}
	return strings.Join(ends, " ")
}

// others are the devices of the same Tailscale user, by name.
func (t tailnet) others() []node {
	var list []node
	for _, n := range t.Peer {
		if n.UserID == t.Self.UserID && n.ID != "" {
			list = append(list, n)
		}
	}
	slices.SortFunc(list, func(a, b node) int { return strings.Compare(a.name(), b.name()) })
	return list
}

// tailscaleAt is where Tailscale's command lies when it is not on the PATH.
func tailscaleAt(system string, env func(string) string) []string {
	switch system {
	case "darwin": // the App Store's build has its command inside the app alone
		return []string{"/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"}
	case "windows":
		return []string{env("ProgramFiles") + `\Tailscale\tailscale.exe`}
	}
	return []string{"/usr/bin/tailscale", "/usr/local/bin/tailscale"}
}

func askTailscale() (t tailnet, err error) {
	cli, err := exec.LookPath("tailscale")
	for _, p := range tailscaleAt(runtime.GOOS, os.Getenv) {
		if err == nil {
			break
		}
		if _, err = os.Stat(p); err == nil {
			cli = p
		}
	}
	if err != nil {
		return t, errors.New("Tailscale is not on this computer: https://tailscale.com/download")
	}
	ctx, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	c := exec.CommandContext(ctx, cli, "status", "--json")
	c.Env = append(os.Environ(), "TAILSCALE_BE_CLI=1") // the app of macOS is its command too: it must not open its window
	b, err := c.Output()
	if err != nil {
		return t, fmt.Errorf("tailscale status: %w", err)
	}
	return t, json.Unmarshal(b, &t)
}

// Direct serves the page to master's devices until ctx ends.
func (w *W) Direct(ctx context.Context, d Direct) error {
	if d.Kept {
		w.keepOpen(ctx, askTailscale, time.Minute)
		return nil
	}
	return w.direct(ctx, d, askTailscale, time.Minute)
}

// keepOpen is what the service runs until ctx ends: the page is open while the config says always and closed
// while it does not. Tailscale and the hub may come after it when the computer starts, so what stands in
// the way is said once and tried again, sooner when the config changes.
func (w *W) keepOpen(ctx context.Context, ask func() (tailnet, error), every time.Duration) {
	told, pause := "", every/20
	for ctx.Err() == nil {
		seen, _ := os.ReadFile(w.path(localDirect))
		why := fmt.Sprintf("closed   %s does not say always", localDirect)
		if c, err := w.readDirect(); err != nil {
			why = err.Error()
		} else if c.Always {
			from := time.Now()
			err := w.direct(ctx, Direct{Kept: true}, ask, every)
			if time.Since(from) > every {
				pause = every / 20
			}
			if err == nil { // it was open, and the config or the computer's address is another now
				told = ""
				continue
			}
			why = err.Error()
		}
		if why != told {
			fmt.Fprintln(w.Err, why)
		}
		told = why
		for from := time.Now(); time.Since(from) < pause; {
			select {
			case <-ctx.Done():
				return
			case <-time.After(every / 20):
			}
			if now, _ := os.ReadFile(w.path(localDirect)); !bytes.Equal(now, seen) {
				pause = 0
			}
		}
		pause = min(max(2*pause, every/20), every/2)
	}
}

// off says why Tailscale is no way to this computer now.
func (t tailnet) off() error {
	if t.BackendState != "Running" {
		return fmt.Errorf("Tailscale is not on (%s): run tailscale up", t.BackendState)
	}
	if _, ok := t.Self.v4(); !ok {
		return errors.New("Tailscale gave this machine no address")
	}
	return nil
}

// listens says whether something takes connections at an address.
func listens(at string) bool {
	c, err := net.DialTimeout("tcp4", at, 2*time.Second)
	if err == nil {
		c.Close()
	}
	return err == nil
}

func (w *W) direct(ctx context.Context, d Direct, ask func() (tailnet, error), every time.Duration) error {
	t, err := ask()
	if err != nil {
		return err
	}
	if err := t.off(); err != nil {
		return err
	}
	if d.List {
		return w.listDirect(t)
	}
	c, err := w.namedDirect(d, t)
	if err != nil {
		return err
	}
	own, _ := t.Self.v4()
	hub := &url.URL{Scheme: "http", Host: "127.0.0.1:" + strconv.Itoa(Port())}
	if err := answers(w.Services()[0].Look); err != nil {
		return err
	}
	at := net.JoinHostPort(own.String(), strconv.Itoa(c.Port))
	l, err := net.Listen("tcp4", at)
	if err != nil && c.Always && !d.Kept && listens(at) {
		w.say("open", "http://%s, to %s: %s keeps it open, and follows %s within seconds", at, c.names(t), directName, localDirect)
		return nil
	}
	if err != nil {
		return err
	}
	door := &door{Listener: l, say: func(a netip.Addr) {
		if a == own {
			fmt.Fprintf(w.Err, "refused  this computer: open the address in the browser of the phone or tablet itself; a tab in Orca is on this computer\n")
			return
		}
		fmt.Fprintf(w.Err, "refused  %s: no device you let in\n", a)
	}}
	in := map[string]string{} // the devices let in now, by id
	told := ""                // what stood in the way, said once
	var last atomic.Pointer[tailnet]
	let := func(c direct, t tailnet) {
		last.Store(&t)
		door.let(c.addresses(t))
		now := map[string]string{}
		for _, n := range t.others() {
			if c.has(n) && !n.Expired {
				now[n.ID] = n.name()
			}
		}
		for _, id := range slices.Sorted(maps.Keys(now)) {
			if in[id] == "" {
				w.say("let in", "%s", now[id])
			}
		}
		for _, id := range slices.Sorted(maps.Keys(in)) {
			if now[id] == "" {
				w.say("shut out", "%s", in[id])
			}
		}
		in = now
	}
	warn := func(s string) {
		if s != told && s != "" {
			fmt.Fprintln(w.Err, s)
		}
		told = s
	}
	let(c, t)
	warn(c.notes(t))
	until := "It is served until this command ends"
	if d.Kept {
		until = `It stays open while "always" is true`
	}
	fmt.Fprintf(w.Out, "Open http://%s there, with Tailscale on. %s; %s is read again when you change it.\n", at, until, localDirect)

	ends := func(from netip.Addr) string { return last.Load().signIn(from, time.Now()) }
	srv := &http.Server{Handler: passTo(hub, at, ends), ReadHeaderTimeout: 10 * time.Second, ErrorLog: log.New(w.Err, "", 0)}
	ended := make(chan error, 1)
	go func() { ended <- srv.Serve(door) }()
	shut := func() { srv.Close(); <-ended }
	seen, _ := os.ReadFile(w.path(localDirect))
	asked := time.Now()
	look := time.NewTicker(every / 20)
	defer look.Stop()
	for {
		select {
		case <-ctx.Done():
			shut()
			return nil
		case err := <-ended:
			return err
		case <-look.C:
			file, _ := os.ReadFile(w.path(localDirect))
			if bytes.Equal(file, seen) && time.Since(asked) < every {
				continue
			}
			asked = time.Now()
			if now, err := w.readDirect(); d.Kept && err == nil && !now.Always {
				shut()
				return nil
			}
			// a device gone from Tailscale, or Tailscale off: its address may be another's by now
			t, err := ask()
			if err != nil || t.BackendState != "Running" {
				let(direct{}, tailnet{})
				if d.Kept {
					shut()
					return errors.New("Tailscale is not on: the page opens again when it is")
				}
				warn("Tailscale is not on: nobody is let in until it is")
				continue
			}
			c, err := w.keptDirect(t)
			seen, _ = os.ReadFile(w.path(localDirect))
			if err != nil {
				let(direct{}, t)
				warn(fmt.Sprintf("%v: nobody is let in until it is put right", err))
				continue
			}
			if now, _ := t.Self.v4(); d.Kept && at != net.JoinHostPort(now.String(), strconv.Itoa(c.Port)) {
				shut()
				return nil
			}
			let(c, t)
			why := c.notes(t)
			if _, port, _ := net.SplitHostPort(at); port != strconv.Itoa(c.Port) {
				why = strings.TrimSpace(fmt.Sprintf("%s\nthe port %d counts from the next start", why, c.Port))
			}
			warn(why)
		}
	}
}

// listDirect says which devices there are, and which of them the config lets in.
func (w *W) listDirect(t tailnet) error {
	c, err := w.keptDirect(t)
	if err != nil {
		return err
	}
	if len(t.others()) == 0 {
		return errors.New("no other device of yours is on Tailscale: install it there and sign in as the same user as here")
	}
	for _, n := range t.others() {
		state, let := "away", ""
		if n.Expired {
			state = "sign in again on it"
		} else if n.Online {
			state = "online"
		}
		if c.has(n) {
			let = "let in"
		}
		fmt.Fprintf(w.Out, "%-40s %-8s %-7s %s\n", n.name(), n.OS, let, state)
	}
	if s := c.notes(t); s != "" {
		fmt.Fprintln(w.Out, s)
	}
	return nil
}

// openTo says whether the page is open to master's devices, to which and for how long, and answers false when the
// config says always and it is not open. It waits for that at most for the time given.
func (w *W) openTo(ask func() (tailnet, error), wait time.Duration) bool {
	c, err := w.readDirect()
	if err != nil {
		fmt.Fprintf(w.Err, "missing  %v\n", err)
		return false
	}
	if !c.Always && len(c.Devices) == 0 { // not used
		return true
	}
	for end := time.Now().Add(wait); ; time.Sleep(300 * time.Millisecond) {
		t, err := ask()
		if err == nil {
			err = t.off()
		}
		if err == nil {
			own, _ := t.Self.v4()
			at := net.JoinHostPort(own.String(), strconv.Itoa(c.Port))
			if listens(at) {
				long := "until cortex direct ends"
				if c.Always && placed(w.directService()) {
					long = "also after the computer restarts"
				}
				w.say("ok", "the page is open at http://%s to %s, %s", at, c.names(t), long)
				if s := c.notes(t); s != "" {
					w.say("note", "%s", strings.ReplaceAll(s, "\n", "\n         "))
				}
				return true
			}
			err = fmt.Errorf("nothing listens at %s: cortex service install puts %s in place", at, directName)
			if len(c.Devices) == 0 {
				err = fmt.Errorf("%s names no device: cortex direct --list names yours", localDirect)
			}
		}
		if !c.Always {
			w.say("closed", "the page for your phone and tablet: cortex direct opens it")
			return true
		}
		if time.Now().After(end) {
			fmt.Fprintf(w.Err, "missing  the page is not open to your devices: %v\n", err)
			return false
		}
	}
}

// namedDirect is the config as the command was started: the devices and the port named to it are
// written there, in the place of those from before.
func (w *W) namedDirect(d Direct, t tailnet) (direct, error) {
	c, err := w.keptDirect(t)
	if err != nil {
		return c, err
	}
	if d.Port != 0 {
		c.Port = d.Port
	}
	if err := c.sound(); err != nil {
		return c, err
	}
	if len(d.Names) > 0 {
		c.Devices = nil
		for _, name := range d.Names {
			if !slices.ContainsFunc(c.Devices, func(x device) bool { return strings.EqualFold(x.Name, name) }) {
				c.Devices = append(c.Devices, device{Name: name})
			}
		}
		c.know(t)
		if slices.ContainsFunc(c.Devices, func(x device) bool { return x.ID == "" }) {
			return c, errors.New(c.missing(t))
		}
	}
	if len(c.Devices) == 0 {
		return c, fmt.Errorf("name the devices to let in, here or in %s: cortex direct --list names yours", localDirect)
	}
	if d.Port == 0 && len(d.Names) == 0 {
		return c, nil
	}
	return c, w.keepDirect(c)
}

// readDirect reads the config as it is.
func (w *W) readDirect() (direct, error) {
	c := direct{Port: 46700}
	b, err := os.ReadFile(w.path(localDirect))
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err == nil {
		err = strictly(b, &c)
	}
	if err == nil {
		err = c.sound()
	}
	if err != nil {
		return c, fmt.Errorf("%s does not read: %w", localDirect, err)
	}
	return c, nil
}

// keptDirect reads the config, and puts Tailscale's id beside a name that has none yet.
func (w *W) keptDirect(t tailnet) (direct, error) {
	b, _ := os.ReadFile(w.path(localDirect))
	c, err := w.readDirect()
	if err != nil || !c.know(t) {
		return c, err
	}
	if now, err := os.ReadFile(w.path(localDirect)); err != nil || !bytes.Equal(now, b) {
		return c, nil // written again just now: the next look reads it
	}
	return c, w.keepDirect(c)
}

func (w *W) keepDirect(c direct) error {
	tmp := w.path(localDirect + ".new")
	if err := os.WriteFile(tmp, pretty(c), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, w.path(localDirect))
}

func (c direct) sound() error {
	if c.Port < 1024 || c.Port > 65535 {
		return fmt.Errorf("the port is 1024 to 65535, not %d", c.Port)
	}
	if slices.ContainsFunc(c.Devices, func(x device) bool { return x.Name == "" }) {
		return errors.New("a device has no name")
	}
	return nil
}

// know puts the id beside each name that has none, and says whether it found one.
func (c direct) know(t tailnet) (found bool) {
	for i, x := range c.Devices {
		if x.ID != "" {
			continue
		}
		for _, n := range t.others() {
			if strings.EqualFold(n.name(), x.Name) {
				c.Devices[i], found = device{n.name(), n.ID}, true
			}
		}
	}
	return found
}

func (c direct) has(n node) bool {
	return slices.ContainsFunc(c.Devices, func(x device) bool { return x.ID != "" && x.ID == n.ID })
}

// missing says why a device of the config cannot come in.
func (c direct) missing(t tailnet) string {
	var why []string
	for _, x := range c.Devices {
		if i := slices.IndexFunc(t.others(), func(n node) bool { return x.ID == n.ID }); i >= 0 {
			if t.others()[i].Expired {
				why = append(why, fmt.Sprintf("the sign-in of %s ran out: sign in to Tailscale again on it", x.Name))
			}
			continue
		}
		if slices.ContainsFunc(t.others(), func(n node) bool { return strings.EqualFold(n.name(), x.Name) }) {
			why = append(why, fmt.Sprintf("%s is another device now, or was signed in anew: take its id out of %s to let it in", x.Name, localDirect))
			continue
		}
		why = append(why, fmt.Sprintf("no device of yours on Tailscale is named %q: cortex direct --list names them", x.Name))
	}
	return strings.Join(why, "\n")
}

// notes are what master should know of the devices: why one cannot come in, and which sign-in ends soon.
func (c direct) notes(t tailnet) string {
	var list []string
	if s := c.missing(t); s != "" {
		list = append(list, s)
	}
	now := time.Now()
	if t.Self.ending(now) {
		list = append(list, fmt.Sprintf("the sign-in of this computer to Tailscale ends on %s: sign in again on it before, or no device gets in", t.Self.KeyExpiry.Local().Format("2 January 2006")))
	}
	for _, n := range t.others() {
		if c.has(n) && n.ending(now) {
			list = append(list, fmt.Sprintf("the sign-in of %s to Tailscale ends on %s: sign in again on it before, or it no longer gets in", n.name(), n.KeyExpiry.Local().Format("2 January 2006")))
		}
	}
	return strings.Join(list, "\n")
}

// names are those of the devices let in, for a line of words.
func (c direct) names(t tailnet) string {
	var list []string
	for _, n := range t.others() {
		if !n.Expired && c.has(n) {
			list = append(list, n.name())
		}
	}
	if len(list) == 0 {
		return "no device"
	}
	return strings.Join(list, ", ")
}

// addresses are those the devices let in have now.
func (c direct) addresses(t tailnet) []netip.Addr {
	var list []netip.Addr
	for _, n := range t.others() {
		if !n.Expired && c.has(n) {
			list = append(list, n.TailscaleIPs...)
		}
	}
	return list
}

// door is a listener that hands on a connection of a device let in and closes any other unread. A device
// no longer let in loses the connections it has.
type door struct {
	net.Listener
	say func(netip.Addr)

	mu   sync.Mutex
	in   []netip.Addr
	open map[*through]netip.Addr
	told map[netip.Addr]bool
}

// through is a connection handed on; closed, the door forgets it.
type through struct {
	net.Conn
	door *door
}

func (c *through) Close() error {
	c.door.mu.Lock()
	delete(c.door.open, c)
	c.door.mu.Unlock()
	return c.Conn.Close()
}

func (d *door) let(in []netip.Addr) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.in = in
	for c, a := range d.open {
		if !slices.Contains(in, a) {
			c.Conn.Close()
		}
	}
}

func (d *door) Accept() (net.Conn, error) {
	for {
		c, err := d.Listener.Accept()
		if err != nil {
			return nil, err
		}
		from, err := netip.ParseAddrPort(c.RemoteAddr().String())
		a := from.Addr().Unmap()
		d.mu.Lock()
		ok := err == nil && slices.Contains(d.in, a)
		var kept *through
		if ok {
			if d.open == nil {
				d.open = map[*through]netip.Addr{}
			}
			kept = &through{c, d}
			d.open[kept] = a
		}
		tell := !ok && !d.told[a] && len(d.told) < 100
		if tell {
			if d.told == nil {
				d.told = map[netip.Addr]bool{}
			}
			d.told[a] = true
		}
		d.mu.Unlock()
		if ok {
			return kept, nil
		}
		c.Close()
		if tell {
			d.say(a)
		}
	}
}

// passTo hands a request on to the hub. The device's browser also shows pages of others, and none of
// them may reach the hub through it: the Host must be the address served here, so no name of another
// page can be made to point at it, and an Origin, when sent, too. The header an agent's tool call
// takes is left out, so the hub refuses such a call. With the hub's health the page is told which
// sign-ins end soon.
func passTo(hub *url.URL, at string, ends func(netip.Addr) string) http.Handler {
	here, there := "http://"+at, hub.Scheme+"://"+hub.Host
	pass := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(hub)
			r.Out.Host = hub.Host
			if r.Out.Header.Get("Origin") != "" {
				r.Out.Header.Set("Origin", there)
			}
			r.Out.Header.Del("X-Hub-Client")
		},
		ModifyResponse: func(r *http.Response) error { // a framed file names the address it may be shown at
			for i, v := range r.Header["Content-Security-Policy"] {
				r.Header["Content-Security-Policy"][i] = strings.ReplaceAll(v, there, here)
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "the hub does not answer on the computer", http.StatusBadGateway)
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != at {
			http.Error(w, "open "+here, http.StatusMisdirectedRequest)
			return
		}
		if o := r.Header.Values("Origin"); len(o) > 1 || len(o) == 1 && o[0] != here {
			http.Error(w, "this address answers its own page only", http.StatusForbidden)
			return
		}
		if from, err := netip.ParseAddrPort(r.RemoteAddr); err == nil && r.URL.Path == "/v1/health" {
			if s := ends(from.Addr().Unmap()); s != "" {
				w.Header().Set("X-Cortex-Sign-In", s)
			}
		}
		pass.ServeHTTP(w, r)
	})
}
