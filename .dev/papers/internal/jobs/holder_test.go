package jobs

import (
	"testing"
)

// Who holds a job is the name that last took it. An asked job is taken by any agent of its
// project; a held one only with takeover, the coordinator's word that its holder is gone; the
// coordinator itself never holds one.
func TestAJobIsHeldByTheNameThatLastTookIt(t *testing.T) {
	f := newFixture(t)
	j := f.ask("gmail_check", `{}`)
	if j.Holder != nil || j.Agent != nil || j.State != "asked" {
		t.Fatalf("a job just asked: %+v", j)
	}
	// Until it is taken an agent only takes it.
	w := f.reader("j-1")
	_, err := f.work(j.ID, WorkInput{Agent: w})
	refused(t, err, "conflict", "take job 1 first with state running")
	if look := must[Work](t)(f.work(j.ID, WorkInput{Agent: f.coord})); look.State != "asked" || look.Next != wordsLeader {
		t.Fatalf("the coordinator's look at an asked job: %+v", look)
	}
	taken := f.run(j, w, "running")
	if *taken.Holder != w || *taken.Agent != w || taken.HeldAt == "" || taken.StartedAt != taken.HeldAt {
		t.Fatalf("the take: %+v", taken)
	}
	// The holder taking it again changes no holder; a second name is refused without the word.
	if again := f.run(j, w, "running"); *again.Holder != w || again.HeldAt != taken.HeldAt {
		t.Fatalf("the holder's second take: %+v", again)
	}
	other := f.reader("j-1b")
	_, err = f.work(j.ID, WorkInput{Agent: other, State: "running"})
	refused(t, err, "conflict", "held by library/j-1")
	_, err = f.work(j.ID, WorkInput{Agent: f.coord, State: "running", Takeover: true})
	refused(t, err, "conflict", "the coordinator does not run job 1")
	over := f.takeover(j, other)
	if *over.Holder != other || over.StartedAt != taken.StartedAt {
		t.Fatalf("the take-over: %+v", over)
	}
	_, err = f.work(j.ID, WorkInput{Agent: w, State: "done", Report: &Report{Text: "Mine."}})
	refused(t, err, "conflict", "held by library/j-1b")
	// No need says a holder is gone: the service asks no one who is there.
	if got := f.needs(); got.Count != 0 || len(got.Needs) != 0 {
		t.Fatalf("a held job raised a need: %+v", got)
	}
	// A takeover of a job no one holds is a plain take.
	fresh := f.ask("gmail_check", `{}`)
	if got := f.takeover(fresh, f.reader("j-2")); *got.Holder != "library/j-2" {
		t.Fatalf("a takeover of an asked job: %+v", got)
	}
}
