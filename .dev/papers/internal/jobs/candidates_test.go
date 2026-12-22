package jobs

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"cortexpapers/internal/candidates"
	"cortexpapers/internal/index"
)

type cRow = candidates.Row

func TestCandidateChunksLibraryAndLists(t *testing.T) {
	f := newFixture(t)
	f.lib.setState("ok")
	use := must[Work](t)
	j, w := f.candidateJob("search")
	low, high, year := 0.25, 0.9, 2025
	chunk := candidateInput(
		cRow{Title: "Depth from two frames", DOI: "https://doi.org/10.x/depth", Why: "Anchor", Sources: []string{"s1", "s1"}, Relevance: &low},
		cRow{Title: "Paper DEPTH"})
	chunk.Queries = []string{"depth", "stereo"}
	line := "Covered two queries"
	first := use(f.work(j.ID, WorkInput{Agent: w, Batch: chunk, Line: &line}))
	if first.Batch.ID == nil || first.Batch.Filed || first.Batch.FiledRows != 2 || first.Batch.InLibrary != 1 || first.Line != line {
		t.Fatalf("first chunk: %+v", first)
	}
	dup := cRow{Title: "Alternate title", DOI: "DOI: 10.X/DEPTH", Authors: []string{"Straße Lab"}, Why: "Mail", Year: &year, Venue: "Vision", Sources: []string{"s1", "s2"}, Relevance: &high}
	chunk = candidateInput(dup)
	chunk.Done, chunk.Queries = true, []string{"stereo", "flow"}
	final := use(f.work(j.ID, WorkInput{Agent: w, Batch: chunk})).Batch
	id := *first.Batch.ID
	if final.ID == nil || *final.ID != id || !final.Filed || final.Given != 3 || final.FiledRows != 2 ||
		final.Known != 0 || final.Merged != 1 || final.InLibrary != 1 {
		t.Fatalf("filed ack: %+v", final)
	}
	_, err := f.work(j.ID, WorkInput{Agent: w, Batch: chunk})
	refused(t, err, "conflict", "already filed")
	b := f.batch(id, candidates.Filter{Query: "STRASSE", State: "new"})
	if b.Library != "current" || b.Job != j.ID || b.Kind != "search" || !b.Filed || b.Partial || b.Counts != (candidates.Counts{Rows: 2, New: 1, InLibrary: 1}) ||
		!reflect.DeepEqual(b.Queries, []string{"depth", "stereo", "flow"}) || len(b.Candidates) != 1 {
		t.Fatalf("filtered detail: %+v", b)
	}
	c := b.Candidates[0]
	if c.Title != "Depth from two frames" || c.Why != "Anchor\nMail" || !reflect.DeepEqual(c.Sources, []string{"s1", "s2"}) ||
		c.Year == nil || *c.Year != year || c.Relevance == nil || *c.Relevance != high || c.Venue != "Vision" {
		t.Fatalf("merged candidate: %+v", c)
	}
	inLibrary := f.batch(id, candidates.Filter{State: "in_library"}).Candidates
	if len(inLibrary) != 1 || inLibrary[0].LibraryKey != "DEPTH" || inLibrary[0].Key != "" {
		t.Fatalf("the library key: %+v", inLibrary)
	}
	f.lib.setState("stale")
	b = f.batch(id, candidates.Filter{})
	if b.Library != "unknown" || b.Counts.New != 2 || b.Candidates[1].LibraryKey != "" {
		t.Fatalf("a stale library: %+v", b)
	}
	f.lib.setState("ok")
	f.lib.change(func(r *index.Read) {
		p := r.Items["FLOW"]
		p.DOI = "10.x/depth"
		r.Items["FLOW"] = p
	})
	all := must[candidates.List](t)(f.s.Candidates(t.Context(), "library", candidates.Filter{State: "in_library", Limit: 1, Before: inLibrary[0].ID}))
	if len(all.Candidates) != 1 || all.Candidates[0].Batch != id || all.Candidates[0].LibraryKey != "FLOW" {
		t.Fatalf("a later index and page: %+v", all)
	}
	updated := must[candidates.List](t)
	updated(f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{c.ID}, State: "dropped"}))
	b = f.batch(id, candidates.Filter{State: "dropped"})
	if len(b.Candidates) != 1 || b.Candidates[0].LibraryKey != "FLOW" {
		t.Fatalf("a dropped row keeps its library key: %+v", b)
	}
	if got := updated(f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{c.ID}, State: "new"})); got.Candidates[0].State != "in_library" {
		t.Fatalf("a restore shows the library as it is: %+v", got)
	}
}

func TestCandidateImportsAndRediscoveryInEveryState(t *testing.T) {
	f := newFixture(t)
	f.lib.setState("ok")
	f.lib.change(func(r *index.Read) { r.Collections["CV"] = index.Collection{Key: "CV", Name: "Vision", Path: "Vision"} })
	rows := []cRow{{Title: "Drop this paper"}, {Title: "Import this paper", URL: "https://example.invalid/paper"}, {Title: "Keep this candidate"}, {Title: "Leave this import unfinished"}}
	b := f.file(rows...)
	original := f.batch(*b.ID, candidates.Filter{}).Candidates
	ids := []int64{original[0].ID, original[1].ID, original[2].ID, original[3].ID}
	update := must[candidates.List](t)
	_, err := f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{ids[0], 99999}, State: "dropped"})
	refused(t, err, "not_found", "99999")
	if c := f.batch(*b.ID, candidates.Filter{}).Candidates[0]; c.State != "new" {
		t.Fatalf("a refused patch changed a row: %+v", c)
	}
	update(f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: ids[:1], State: "dropped"}))
	_, err = f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: ids[:2], Collection: "CV"})
	refused(t, err, "conflict", fmt.Sprintf("%d is dropped", ids[0]))
	_, err = f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: ids[1:2], Collection: "WRONG"})
	refused(t, err, "invalid", "WRONG")
	importIDs := []int64{ids[1], ids[3]}
	job := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: importIDs, Collection: "CV"}))
	if job.Kind != "import" || string(job.Input) != toJSON(candidates.ImportJobInput{Candidates: importIDs, Collection: "CV"}) || job.Told != "" {
		t.Fatalf("the import job: %+v", job)
	}
	_, err = f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{ids[2], ids[3]}, State: "dropped"})
	refused(t, err, "conflict", fmt.Sprintf("%d is held by import %d", ids[3], job.ID))
	_, err = f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: importIDs, Collection: "CV"})
	for _, id := range importIDs {
		refused(t, err, "conflict", fmt.Sprintf("%d is held by import %d", id, job.ID))
	}
	_, err = f.s.SetCandidates(t.Context(), "other", candidates.StateInput{IDs: ids[:1], State: "new"})
	refused(t, err, "conflict", fmt.Sprintf("%d belongs to another project", ids[0]))
	if b := f.batch(*b.ID, candidates.Filter{}); b.Counts.Importing != 2 || b.Candidates[2].State != "new" {
		t.Fatalf("the import's hold, or an all-or-none refusal: %+v", b)
	}
	w := f.reader("importer")
	take := f.run(job, w, "running")
	if len(take.Candidates) != 2 || take.Candidates[0].ID != ids[1] || !reflect.DeepEqual(take.Candidates[0].Row, original[1].Row) {
		t.Fatalf("the script's input: %+v", take.Candidates)
	}
	use := must[Work](t)
	if look := use(f.work(job.ID, WorkInput{Agent: w})); !reflect.DeepEqual(look.Candidates, take.Candidates) {
		t.Fatalf("the script's input changed on a look: %+v", look)
	}
	selected := fmt.Sprint(ids[1])
	previewRows := []Row{{ID: selected, Text: "Import paper"}}
	for _, id := range []string{"a", "0" + selected, fmt.Sprint(ids[2])} {
		foreign := []Row{{ID: id, Text: "Wrong candidate"}}
		_, err := f.work(job.ID, WorkInput{Agent: w, State: "waiting", Preview: &foreign})
		refused(t, err, "invalid", "decimal ID of a candidate")
	}
	wait := use(f.work(job.ID, WorkInput{Agent: w, State: "waiting", Preview: &previewRows}))
	f.decide(job.ID, "approved", []string{selected}, wait.Stamp)
	results := []candidates.Imported{{Candidate: ids[1], Key: "ABCD1234"}}
	_, err = f.work(job.ID, WorkInput{Agent: f.coord, Imported: &results})
	refused(t, err, "conflict", "only the holder")
	bad := []candidates.Imported{{Candidate: ids[1], Key: "ABCD1234"}, {Candidate: ids[2], Key: "BADC1234"}}
	_, err = f.work(job.ID, WorkInput{Agent: w, Imported: &bad})
	refused(t, err, "conflict", "does not belong")
	bad = []candidates.Imported{{Candidate: ids[1], Key: "ABCD1234"}, {Candidate: ids[3], Key: "BADC1234"}}
	_, err = f.work(job.ID, WorkInput{Agent: w, Imported: &bad})
	refused(t, err, "conflict", fmt.Sprintf("candidate %d was not approved", ids[3]))
	if c := f.batch(*b.ID, candidates.Filter{}).Candidates[1]; c.Key != "" {
		t.Fatalf("a refused receipt changed the row: %+v", c)
	}
	bad = []candidates.Imported{{Candidate: ids[1], Key: "wrong"}}
	_, err = f.work(job.ID, WorkInput{Agent: w, Imported: &bad})
	refused(t, err, "invalid", "Zotero key")
	use(f.work(job.ID, WorkInput{Agent: w, Imported: &results}))
	use(f.work(job.ID, WorkInput{Agent: w, Imported: &results}))
	must[Job](t)(f.s.Stop(job.ID))
	_, err = f.work(job.ID, WorkInput{Agent: w, Imported: &results})
	refused(t, err, "conflict", wordsStop)
	after := f.batch(*b.ID, candidates.Filter{})
	if after.Candidates[1].State != "imported" || after.Candidates[1].Key != "ABCD1234" || after.Candidates[3].ImportJob != nil || after.Counts.Importing != 0 {
		t.Fatalf("the stop lost a receipt or kept the rest held: %+v", after)
	}
	_, err = f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: ids[1:2], State: "dropped"})
	refused(t, err, "conflict", fmt.Sprintf("%d is imported", ids[1]))
	for i := range rows {
		rows[i].Why, rows[i].Sources = "Found again", []string{"later"}
	}
	later := f.file(rows...)
	if later.ID == nil || later.Known != 4 || later.Given != 4 || later.FiledRows != 0 || !later.Filed {
		t.Fatalf("a run of known papers still files a batch: %+v", later)
	}
	for _, c := range f.batch(*b.ID, candidates.Filter{}).Candidates {
		if len(c.Also) != 1 || c.Also[0].Batch != *later.ID || c.Also[0].Why != "Found again" || !reflect.DeepEqual(c.Also[0].Sources, []string{"later"}) {
			t.Fatalf("the rediscovery was lost: %+v", c)
		}
	}
	list := must[candidates.Batches](t)
	if top := list(f.s.Batches(t.Context(), "library", 1, 0)); top.Batches[0].ID != *later.ID || top.Batches[0].Known != 4 {
		t.Fatalf("the batches: %+v", top)
	}
	if page := list(f.s.Batches(t.Context(), "library", 1, *later.ID)); page.Batches[0].ID != *b.ID {
		t.Fatalf("an earlier page: %+v", page)
	}
}

func TestCandidateBatchValidationAndTerminalFiling(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	ok := cRow{Title: "A valid paper"}
	line := "Do not save this."
	base := WorkInput{Agent: w, Line: &line}
	for _, tc := range []struct {
		input *candidates.BatchInput
		want  string
	}{
		{&candidates.BatchInput{}, "batch.candidates must be an array"},
		{&candidates.BatchInput{Candidates: make([]json.RawMessage, 501)}, "at most 500 rows"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{json.RawMessage(toJSON(ok)), json.RawMessage(`{"title":"Second","source":"typo"}`)}}, "batch.candidates[1] has unknown field \"source\""},
		{candidateInput(cRow{Title: " "}), "batch.candidates[0].title"},
		{candidateInput(cRow{Title: strings.Repeat("é", 501)}), "title holds at most 1000 bytes"},
		{candidateInput(cRow{Title: "A", Abstract: strings.Repeat("a", 16385)}), "abstract holds at most 16384"},
		{candidateInput(cRow{Title: "A", Why: strings.Repeat("a", 4097)}), "why holds at most 4096"},
		{candidateInput(cRow{Title: "A", Venue: strings.Repeat("a", 501)}), "venue holds at most 500"},
		{candidateInput(cRow{Title: "A", URL: strings.Repeat("a", 2049)}), "url holds at most 2048"},
		{candidateInput(cRow{Title: "A", PDFURL: strings.Repeat("a", 2049)}), "pdf_url holds at most 2048"},
		{candidateInput(cRow{Title: "A", DOI: strings.Repeat("a", 501)}), "doi holds at most 500"},
		{candidateInput(cRow{Title: "A", ArxivID: strings.Repeat("a", 501)}), "arxiv_id holds at most 500"},
		{candidateInput(cRow{Title: "A", Authors: make([]string, 501)}), "authors takes at most 500"},
		{candidateInput(cRow{Title: "A", Authors: []string{strings.Repeat("a", 301)}}), "authors[0] holds at most 300"},
		{candidateInput(cRow{Title: "A", Sources: make([]string, 51)}), "sources takes at most 50"},
		{candidateInput(cRow{Title: "A", Sources: []string{strings.Repeat("a", 501)}}), "sources[0] holds at most 500"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{json.RawMessage(`{"title":"A","authors":["An Author",null]}`)}}, "authors[1] must be text"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{json.RawMessage(`{"title":"A","year":2101}`)}}, "year must be null or an integer from 1000 to 2100"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{json.RawMessage(toJSON(ok)), json.RawMessage(`{"title":"B","year":"2020"}`)}}, "batch.candidates[1].year must be an integer or null"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{}, Queries: make([]string, 2001)}, "queries takes at most 2000"},
		{&candidates.BatchInput{Candidates: []json.RawMessage{}, Queries: []string{strings.Repeat("a", 1001)}}, "queries[0] holds at most 1000"},
	} {
		base.Batch = tc.input
		_, err := f.work(j.ID, base)
		refused(t, err, "invalid", tc.want)
	}
	base.Batch = candidateInput(ok)
	base.State = "done"
	_, err := f.work(j.ID, base)
	refused(t, err, "invalid", "a call of their own")
	base.State, base.Agent = "", f.coord
	_, err = f.work(j.ID, base)
	refused(t, err, "conflict", "only the holder")
	base.Agent = f.reader("non-holder")
	_, err = f.work(j.ID, base)
	refused(t, err, "conflict", "only the holder")
	if got := must[Job](t)(f.s.Job(j.ID)); got.Line != "" {
		t.Fatalf("a refusal wrote the line: %+v", got)
	}
	list := must[candidates.Batches](t)
	if got := list(f.s.Batches(t.Context(), "library", 100, 0)); len(got.Batches) != 0 {
		t.Fatalf("a refusal filed candidates: %+v", got)
	}
	empty := candidateInput()
	empty.Done = true
	work := must[Work](t)
	if got := work(f.work(j.ID, WorkInput{Agent: w, Batch: empty})).Batch; got == nil || *got != (candidates.BatchAck{Filed: true}) {
		t.Fatalf("an empty run: %+v", got)
	}
	if got := list(f.s.Batches(t.Context(), "library", 100, 0)); len(got.Batches) != 0 {
		t.Fatalf("an empty run was listed: %+v", got)
	}
	_, err = f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(ok)})
	refused(t, err, "conflict", "already filed")

	wrong, worker := f.candidateJob("sync")
	_, err = f.work(wrong.ID, WorkInput{Agent: worker, Batch: candidateInput(ok)})
	refused(t, err, "invalid", "do not file candidates")
	preview := []Row{{ID: "a", Text: "change"}}
	work(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &preview}))
	_, err = f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(ok)})
	refused(t, err, "conflict", "waits for master's decision on its preview: send the next batch after it")

	for _, state := range []string{"done", "failed", "stopped"} {
		j, w := f.candidateJob("search")
		ack := work(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "Find a " + state + " paper"})})).Batch
		if state == "stopped" {
			must[Job](t)(f.s.Stop(j.ID))
		} else {
			f.run(j, w, state)
		}
		if b := f.batch(*ack.ID, candidates.Filter{}); !b.Filed || b.Partial != (state != "done") || b.Counts.Rows != 1 {
			t.Fatalf("%s batch: %+v", state, b)
		}
	}
	// A project the hub does not have, or whose folder is gone, has no candidates to read or change.
	f.eng.Gone("other")
	for _, project := range []string{"gone", "other"} {
		_, err := f.s.Candidates(t.Context(), project, candidates.Filter{})
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.Batches(t.Context(), project, 10, 0)
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.SetCandidates(t.Context(), project, candidates.StateInput{IDs: []int64{1}, State: "dropped"})
		refused(t, err, "not_found", "no project "+project)
		_, err = f.s.Import(t.Context(), project, candidates.ImportInput{IDs: []int64{1}, Collection: "CV"})
		refused(t, err, "not_found", "no project "+project)
	}
}

func TestCandidateBatchSixHundredRows(t *testing.T) {
	f := newFixture(t)
	rows := make([]cRow, 600)
	for i := range rows {
		rows[i] = cRow{Title: fmt.Sprintf("Paper from query number %d", i), DOI: fmt.Sprintf("10.1000/test%d", i)}
	}
	f.file(rows[:100]...)
	j, w := f.candidateJob("gmail_check")
	work := must[Work](t)
	a, b := candidateInput(rows[:500]...), candidateInput(rows[500:]...)
	b.Done = true
	start := time.Now()
	work(f.work(j.ID, WorkInput{Agent: w, Batch: a}))
	got := work(f.work(j.ID, WorkInput{Agent: w, Batch: b})).Batch
	elapsed := time.Since(start)
	if elapsed >= 2*time.Second && !raceOn || got.Given != 600 || got.Known != 100 || got.FiledRows != 500 || !got.Filed {
		t.Fatalf("a large batch took %v and gave %+v", elapsed, got)
	}
	t.Logf("600 rows in %v", elapsed)
}

func TestCandidateFormsKeepMergedIdentifiersAndLibraryMatches(t *testing.T) {
	f := newFixture(t)
	f.lib.setState("ok")
	j, w := f.candidateJob("search")
	work := must[Work](t)
	first := candidateInput(cRow{Title: "First report on optics", DOI: "10.x/first", Sources: []string{"first"}})
	open := work(f.work(j.ID, WorkInput{Agent: w, Batch: first})).Batch
	before := f.batch(*open.ID, candidates.Filter{})
	if len(before.Candidates) != 1 {
		t.Fatal(before)
	}
	second := candidateInput(
		cRow{Title: "Second optics title", ArxivID: "2401.10000", Sources: []string{"second"}},
		cRow{Title: "Paper DEPTH", DOI: "10.x/first", ArxivID: "2401.10000", Sources: []string{"bridge"}},
		cRow{Title: "Second optics title", Sources: []string{"rediscovered"}},
	)
	second.Done = true
	ack := work(f.work(j.ID, WorkInput{Agent: w, Batch: second})).Batch
	if ack.FiledRows != 1 || ack.Merged != 3 || ack.InLibrary != 1 || ack.Given != 4 {
		t.Fatalf("connected observations did not join: %+v", ack)
	}
	got := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]
	if got.ID != before.Candidates[0].ID || got.Title != "First report on optics" || got.LibraryKey != "DEPTH" ||
		!reflect.DeepEqual(got.Sources, []string{"first", "second", "bridge", "rediscovered"}) {
		t.Fatalf("the merge lost the early row, the provenance or the library match: %+v", got)
	}
	again := f.file(cRow{Title: "Second optics title"})
	if again.FiledRows != 0 || again.Known != 1 {
		t.Fatalf("an earlier alias was not recognized: %+v", again)
	}
}

func TestCandidateRediscoveriesKeepNewestTwenty(t *testing.T) {
	f := newFixture(t)
	row := cRow{Title: "A candidate with later findings"}
	first := f.file(row)
	var ids []int64
	for i := range 21 {
		row.Why = fmt.Sprintf("Run %d", i)
		ids = append(ids, *f.file(row).ID)
	}
	c := f.batch(*first.ID, candidates.Filter{}).Candidates[0]
	if len(c.Also) != 20 || c.Also[0].Batch != ids[1] || c.Also[19].Batch != ids[20] {
		t.Fatalf("rediscoveries kept: %+v", c.Also)
	}
}

func TestCandidateImportKeepsTheRowsOfAnOpenBatch(t *testing.T) {
	f := newFixture(t)
	finder, worker := f.candidateJob("search")
	work := must[Work](t)
	ack := work(f.work(finder.ID, WorkInput{Agent: worker, Batch: candidateInput(cRow{Title: "A stable import input"})})).Batch
	c := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]
	job := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{c.ID}, Collection: "CV"}))
	importer := f.reader("stable-importer")
	take := f.run(job, importer, "running")
	work(f.work(finder.ID, WorkInput{Agent: worker, Batch: candidateInput(cRow{Title: c.Title, Abstract: "Added later"})}))
	if got := f.batch(*ack.ID, candidates.Filter{}); got.Candidates[0].Abstract != "Added later" {
		t.Fatalf("the later chunk was not merged: %+v", got)
	}
	look := work(f.work(job.ID, WorkInput{Agent: importer}))
	if len(look.Candidates) != 1 || !reflect.DeepEqual(look.Candidates, take.Candidates) || look.Candidates[0].Abstract != "" {
		t.Fatalf("the import's rows changed after its plan could have been made: %+v", look.Candidates)
	}
	f.run(job, importer, "failed")
	if got := f.batch(*ack.ID, candidates.Filter{}); got.Candidates[0].ImportJob != nil {
		t.Fatalf("a failure kept the hold: %+v", got)
	}
}

func TestCandidateShortTitleRespectsAnIdentifierLearnedLater(t *testing.T) {
	f := newFixture(t)
	first := f.file(cRow{Title: "Flow"}, cRow{Title: "Flow", DOI: "10.x/one"})
	if first.FiledRows != 1 || first.Merged != 1 {
		t.Fatalf("the first identifier joins the short title in its own run: %+v", first)
	}
	next := f.file(cRow{Title: "Flow", DOI: "10.x/two"})
	if next.Known != 0 || next.FiledRows != 1 {
		t.Fatalf("a short title hid a conflicting DOI: %+v", next)
	}
}

func TestCandidateLaterChunkCanRecognizeADroppedPaper(t *testing.T) {
	f := newFixture(t)
	older := f.file(cRow{Title: "Original result on stereoscopy", DOI: "10.x/old"})
	c := f.batch(*older.ID, candidates.Filter{}).Candidates[0]
	must[candidates.List](t)(f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{c.ID}, State: "dropped"}))
	j, w := f.candidateJob("search")
	work := must[Work](t)
	first := work(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "Optics paper from arxiv", ArxivID: "2401.10000", Sources: []string{"first"}})})).Batch
	draft := f.batch(*first.ID, candidates.Filter{}).Candidates[0]
	in := candidateInput(cRow{Title: "Optics paper with DOI", DOI: "10.x/old", ArxivID: "2401.10000", Sources: []string{"second"}})
	in.Done = true
	ack := work(f.work(j.ID, WorkInput{Agent: w, Batch: in})).Batch
	if ack.FiledRows != 1 || ack.Known != 1 || ack.Merged != 0 || f.batch(*first.ID, candidates.Filter{}).Candidates[0].ID != draft.ID {
		t.Fatalf("late identifiers removed a candidate of an earlier call: %+v", ack)
	}
	got := f.batch(*older.ID, candidates.Filter{}).Candidates[0]
	if got.State != "dropped" || len(got.Also) != 1 || got.Also[0].ArxivID == nil || *got.Also[0].ArxivID != "2401.10000" ||
		!reflect.DeepEqual(got.Also[0].Sources, []string{"second"}) {
		t.Fatalf("the earlier row did not keep its decision and show the rediscovery: %+v", got)
	}
}

func TestCandidateRediscoveryCannotTeachHiddenForms(t *testing.T) {
	for _, filedFirst := range []bool{true, false} {
		t.Run(fmt.Sprintf("filed_first=%t", filedFirst), func(t *testing.T) {
			f := newFixture(t)
			work := must[Work](t)
			old := cRow{Title: "Tide Gauge Records of the North Quay", DOI: "10.9999/old.5"}
			fresh := cRow{Title: "Neural Buoyancy Fields for Drifting Sensors", DOI: "10.9999/fresh.2"}
			wrong := cRow{Title: "Tide-Gauge Records of the North Quay", DOI: fresh.DOI}
			b := f.file(old)
			oldID := f.batch(*b.ID, candidates.Filter{}).Candidates[0].ID
			must[candidates.List](t)(f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{oldID}, State: "dropped"}))
			if filedFirst {
				j, w := f.candidateJob("gmail_check")
				first := work(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(fresh)})).Batch
				firstID := f.batch(*first.ID, candidates.Filter{}).Candidates[0].ID
				end := candidateInput(wrong)
				end.Done = true
				second := work(f.work(j.ID, WorkInput{Agent: w, Batch: end})).Batch
				if second.FiledRows != first.FiledRows || second.Known != 0 || second.Merged != 1 {
					t.Fatalf("the DOI must win without removing a shown row: first %+v, second %+v", first, second)
				}
				got := f.batch(*first.ID, candidates.Filter{Query: "north quay"}).Candidates
				if len(got) != 1 || got[0].ID != firstID || got[0].State != "new" ||
					!slices.Equal(got[0].Variants, []candidates.Variant{{Title: wrong.Title, DOI: wrong.DOI}}) {
					t.Fatalf("the variant must be shown and found on the new row: %+v", got)
				}
				again := f.file(fresh)
				got = f.batch(*first.ID, candidates.Filter{}).Candidates
				if again.Known != 1 || again.FiledRows != 0 || len(got[0].Also) != 1 || got[0].Also[0].Batch != *again.ID {
					t.Fatalf("the new row should get the rediscovery: %+v, %+v", again, got)
				}
				if old := f.batch(*b.ID, candidates.Filter{}).Candidates[0]; old.State != "dropped" || len(old.Also) != 0 {
					t.Fatalf("the dropped row changed: %+v", old)
				}
				return
			}
			if known := f.file(wrong); known.Known != 1 || known.FiledRows != 0 {
				t.Fatalf("the long title should recognize the dropped row: %+v", known)
			}
			got := f.batch(*b.ID, candidates.Filter{}).Candidates[0]
			if got.State != "dropped" || len(got.Also) != 1 || got.Also[0].Title != nil || got.Also[0].DOI == nil || *got.Also[0].DOI != fresh.DOI {
				t.Fatalf("the dropped row should show the differing DOI: %+v", got)
			}
			matches := f.batch(*b.ID, candidates.Filter{Query: "tide-gauge"}).Candidates
			if len(matches) != 1 || matches[0].ID != oldID {
				t.Fatalf("q did not find the title by its normal form: %+v", matches)
			}
			if filed := f.file(fresh); filed.Known != 0 || filed.FiledRows != 1 {
				t.Fatalf("an unfiled rediscovery must not hide a different paper: %+v", filed)
			}
			renamed := cRow{Title: strings.ToUpper(old.Title), DOI: "10.9999/published"}
			if a := f.file(renamed); a.Known != 1 || a.FiledRows != 0 {
				t.Fatalf("the original title should still recognize a new DOI: %+v", a)
			}
			got = f.batch(*b.ID, candidates.Filter{}).Candidates[0]
			if got.Also[1].DOI == nil || *got.Also[1].DOI != renamed.DOI {
				t.Fatalf("the rediscovered DOI was hidden: %+v", got.Also)
			}
		})
	}
}

func TestCandidateChainOrders(t *testing.T) {
	rows := map[byte]cRow{
		'A': {Title: "Kelp Canopy Mapping from Kites", DOI: "10.9999/chain.1", Sources: []string{"A"}},
		'B': {Title: "Canopy Mapping of Kelp with Kites", DOI: "10.9999/chain.1", Sources: []string{"B"}},
		'C': {Title: "Canopy Mapping of Kelp with Kites", Sources: []string{"C"}},
	}
	for _, tc := range []struct {
		order        string
		oneCall      byte
		threeCalls   string
		threeBatches string
	}{
		{"ABC", 'A', "A", "AC"},
		{"ACB", 'A', "AC", "AC"},
		{"CAB", 'A', "CA", "CA"},
		{"CBA", 'C', "C", "CA"},
		{"BCA", 'B', "B", "B"},
		{"BAC", 'B', "B", "B"},
	} {
		t.Run(tc.order, func(t *testing.T) {
			f := newFixture(t)
			work := must[Work](t)
			given := []cRow{rows[tc.order[0]], rows[tc.order[1]], rows[tc.order[2]]}
			one := f.file(given...)
			stored := f.batch(*one.ID, candidates.Filter{}).Candidates
			if one.FiledRows != 1 || one.Merged != 2 || len(stored) != 1 || stored[0].Title != rows[tc.oneCall].Title {
				t.Fatalf("a chain in one call: %+v, %+v", one, stored)
			}
			for i := range given {
				given[i].Title += " revisited"
				if given[i].DOI != "" {
					given[i].DOI += ".revisited"
				}
			}
			j, w := f.candidateJob("gmail_check")
			var previous int
			var batch int64
			for i, row := range given {
				in := candidateInput(row)
				in.Done = i == len(given)-1
				ack := work(f.work(j.ID, WorkInput{Agent: w, Batch: in})).Batch
				if ack.FiledRows < previous {
					t.Fatalf("shown rows went down at call %d: %+v", i+1, ack)
				}
				previous, batch = ack.FiledRows, *ack.ID
			}
			var got string
			for _, c := range f.batch(batch, candidates.Filter{}).Candidates {
				got += c.Sources[0]
			}
			if got != tc.threeCalls {
				t.Fatalf("three calls of one run: got %s, want %s", got, tc.threeCalls)
			}
			got = ""
			for _, ch := range []byte(tc.order) {
				row := rows[ch]
				row.Title += " in another run"
				if row.DOI != "" {
					row.DOI += ".run"
				}
				ack := f.file(row)
				for _, c := range f.batch(*ack.ID, candidates.Filter{}).Candidates {
					got += c.Sources[0]
				}
			}
			if got != tc.threeBatches {
				t.Fatalf("three runs: got %s, want %s", got, tc.threeBatches)
			}
		})
	}
}

func TestCandidateStartAndTickSettleEndedJobs(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	ack := must[Work](t)(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(
		cRow{Title: "An open batch awaiting filing", DOI: "10.9999/file"},
		cRow{Title: "Another title of this paper", DOI: "10.9999/file"},
	)})).Batch
	id := f.batch(*ack.ID, candidates.Filter{}).Candidates[0].ID
	imp := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{id}, Collection: "PAPERS"}))
	// A store written by a service stopped between ending these jobs and settling their work.
	if _, err := f.s.db.Exec("UPDATE jobs SET state=CASE WHEN id=? THEN 'stopped' ELSE 'done' END, ended_at=? WHERE id IN (?,?)", j.ID, f.s.ts(), j.ID, imp.ID); err != nil {
		t.Fatal(err)
	}
	// A form no shown field gives must go at the start.
	if _, err := f.s.db.Exec("INSERT INTO candidate_forms VALUES (?, 'library', '10.9999/hidden', '', '')", id); err != nil {
		t.Fatal(err)
	}
	f.s.Close()
	f.open()
	if got := f.batch(*ack.ID, candidates.Filter{}); !got.Filed || !got.Partial || got.Candidates[0].ImportJob != nil {
		t.Fatalf("the start left candidate work open: %+v", got)
	}
	if known := f.file(cRow{Title: "A different paper entirely", DOI: "10.9999/hidden"}); known.FiledRows != 1 {
		t.Fatalf("the start kept a hidden form: %+v", known)
	}
	if known := f.file(cRow{Title: "Another title of this paper"}); known.Known != 1 || known.FiledRows != 0 {
		t.Fatalf("the start lost a shown variant: %+v", known)
	}
	j, w = f.candidateJob("search")
	ack = must[Work](t)(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "A second batch kept by a tick"})})).Batch
	id = f.batch(*ack.ID, candidates.Filter{}).Candidates[0].ID
	imp = must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{id}, Collection: "PAPERS"}))
	if _, err := f.s.db.Exec("UPDATE jobs SET state='done', ended_at=? WHERE id IN (?,?)", f.s.ts(), j.ID, imp.ID); err != nil {
		t.Fatal(err)
	}
	f.s.Tick(t.Context())
	if got := f.batch(*ack.ID, candidates.Filter{}); !got.Filed || got.Partial || got.Candidates[0].ImportJob != nil {
		t.Fatalf("the tick left candidate work open: %+v", got)
	}
}

func TestCandidateVariantCapAlsoCapsMatchingForms(t *testing.T) {
	f := newFixture(t)
	var observations []cRow
	for i := 0; i < 22; i++ {
		observations = append(observations, cRow{Title: fmt.Sprintf("A fictitious finding number %d", i), DOI: "10.9999/combined"})
	}
	ack := f.file(observations...)
	cs := f.batch(*ack.ID, candidates.Filter{}).Candidates
	if len(cs) != 1 || len(cs[0].Variants) != 20 {
		t.Fatalf("the variant cap was not kept: %+v", cs)
	}
	if again := f.file(cRow{Title: observations[21].Title}); again.Known != 0 || again.FiledRows != 1 {
		t.Fatalf("a variant not shown still matched: %+v", again)
	}
}

func TestCandidatePatchReasonsAndEvents(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	work := must[Work](t)
	first := work(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "First open candidate"})})).Batch
	id := f.batch(*first.ID, candidates.Filter{}).Candidates[0].ID
	imp := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{id}, Collection: "CV"}))
	_, err := f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: make([]int64, 2001), State: "dropped"})
	refused(t, err, "invalid", "at most 2000")
	_, err = f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{id}, State: "dropped"})
	refused(t, err, "conflict", fmt.Sprintf("%d is held by import %d", id, imp.ID))
	_, err = f.s.SetCandidates(t.Context(), "library", candidates.StateInput{IDs: []int64{id}, State: "imported"})
	refused(t, err, "invalid", "new or dropped")
	ch, leave := f.hub.Subscribe()
	defer leave()
	j2, w2 := f.candidateJob("search")
	second := work(f.work(j2.ID, WorkInput{Agent: w2, Batch: candidateInput(cRow{Title: "Second open candidate"})})).Batch
	must[Job](t)(f.s.Stop(imp.ID))
	var got []string
	for _, ev := range drain(ch) {
		if ev.Name == "candidate.changed" {
			got = append(got, toJSON(ev.Data))
		}
	}
	want := []string{fmt.Sprintf(`{"project":"library","batch":%d}`, *second.ID), fmt.Sprintf(`{"project":"library","batch":%d}`, *first.ID)}
	if !slices.Equal(got, want) {
		t.Fatalf("candidate events %q, want %q", got, want)
	}
}

func TestLibraryChangedTellsEachProjectWithCandidates(t *testing.T) {
	f := newFixture(t)
	f.file(cRow{Title: "A fictitious library entry"})
	j := must[Job](t)(f.s.Ask(t.Context(), "other", Input{Kind: "gmail_check", Input: json.RawMessage(`{}`)}))
	w := "other/j-1"
	must[Work](t)(f.work(j.ID, WorkInput{Agent: w, State: "running"}))
	must[Work](t)(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "A fictitious second entry"})}))
	ch, leave := f.hub.Subscribe()
	defer leave()
	f.s.LibraryChanged()
	var projects []string
	for _, ev := range drain(ch) {
		var changed struct {
			Project string
			Batch   *int64
		}
		if ev.Name != "candidate.changed" || json.Unmarshal([]byte(toJSON(ev.Data)), &changed) != nil || changed.Batch != nil {
			t.Fatalf("expected one change of a whole project: %+v", ev)
		}
		projects = append(projects, changed.Project)
	}
	if !slices.Equal(projects, []string{"library", "other"}) {
		t.Fatalf("the library change told %v", projects)
	}
}

func TestCandidateImportReceiptsAcrossApprovals(t *testing.T) {
	f := newFixture(t)
	batch := f.file(
		cRow{Title: "Fictitious Estuary Survey One"},
		cRow{Title: "Fictitious Estuary Survey Two"},
		cRow{Title: "Fictitious Estuary Survey Three"},
		cRow{Title: "Fictitious Estuary Survey Four"},
		cRow{Title: "Fictitious Estuary Survey Five"},
	)
	var ids []int64
	for _, c := range f.batch(*batch.ID, candidates.Filter{}).Candidates {
		ids = append(ids, c.ID)
	}
	job := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: ids, Collection: "CV"}))
	worker := f.reader("importer")
	f.run(job, worker, "running")
	work := must[Work](t)
	preview := func(indices ...int) Work {
		t.Helper()
		var rows []Row
		for _, i := range indices {
			rows = append(rows, Row{ID: fmt.Sprint(ids[i]), Text: "Write the paper"})
		}
		return work(f.work(job.ID, WorkInput{Agent: worker, State: "waiting", Preview: &rows}))
	}
	first := preview(0, 1, 4)
	f.decide(job.ID, "approved", []string{fmt.Sprint(ids[0]), fmt.Sprint(ids[1]), fmt.Sprint(ids[4])}, first.Stamp)
	result := func(i int) candidates.Imported {
		return candidates.Imported{Candidate: ids[i], Key: fmt.Sprintf("FAKE%04d", i+1)}
	}
	receipt := func(results ...candidates.Imported) (Work, error) {
		t.Helper()
		return f.work(job.ID, WorkInput{Agent: worker, Imported: &results})
	}
	work(receipt(result(0)))
	second := preview(2, 3)
	f.decide(job.ID, "approved", []string{fmt.Sprint(ids[2])}, second.Stamp)
	_, err := receipt(result(3))
	refused(t, err, "conflict", fmt.Sprintf("candidate %d was not approved", ids[3]))
	_, err = receipt(result(1), result(2), result(3))
	refused(t, err, "conflict", fmt.Sprintf("candidate %d was not approved", ids[3]))
	refused(t, err, "conflict", candidates.ReceiptWords)
	cs := f.batch(*batch.ID, candidates.Filter{}).Candidates
	for _, i := range []int{1, 2, 3} {
		if c := cs[i]; c.State != "new" || c.Key != "" || c.ImportJob == nil || *c.ImportJob != job.ID {
			t.Fatalf("the mixed refusal changed candidate %d: %+v", c.ID, c)
		}
	}
	work(receipt(result(1)))
	work(receipt(result(0)))
	_, err = receipt(candidates.Imported{Candidate: ids[0], Key: "OTHERKEY"})
	refused(t, err, "conflict", "FAKE0001")
	refused(t, err, "conflict", "OTHERKEY")
	if standing := must[*Decision](t)(latestDecision(f.s.db, job.ID)); standing.Acted {
		t.Fatalf("earlier receipts used up the standing approval: %+v", standing)
	}
	// The coordinator found the importer gone and started another with the word to take over.
	worker = f.reader("recovery")
	_, err = f.work(job.ID, WorkInput{Agent: worker, State: "running"})
	refused(t, err, "conflict", "held by library/importer")
	f.takeover(job, worker)
	work(receipt(result(2)))
	third := preview(3)
	f.decide(job.ID, "dropped", []string{}, third.Stamp)
	work(receipt(result(4)))
	work(receipt(result(0)))
	cs = f.batch(*batch.ID, candidates.Filter{}).Candidates
	for _, i := range []int{0, 1, 2, 4} {
		if c := cs[i]; c.State != "imported" || c.Key != result(i).Key || c.ImportJob != nil {
			t.Fatalf("a receipt did not settle candidate %d: %+v", c.ID, c)
		}
	}
	if cs[3].State != "new" {
		t.Fatalf("an unticked candidate changed: %+v", cs[3])
	}
}

func TestImportHolderCanRecordAnEarlierWriteWhileWaiting(t *testing.T) {
	f := newFixture(t)
	ack := f.file(cRow{Title: "First estuary survey"}, cRow{Title: "Second estuary survey"})
	rows := f.batch(*ack.ID, candidates.Filter{}).Candidates
	j := must[Job](t)(f.s.Import(t.Context(), "library", candidates.ImportInput{IDs: []int64{rows[0].ID, rows[1].ID}, Collection: "CV"}))
	w := f.reader("importer")
	f.run(j, w, "running")
	work := must[Work](t)
	first := []Row{{ID: fmt.Sprint(rows[0].ID), Text: "Write the first row"}}
	pv := work(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &first}))
	f.decide(j.ID, "approved", []string{first[0].ID}, pv.Stamp)
	work(f.work(j.ID, WorkInput{Agent: w}))
	second := []Row{{ID: fmt.Sprint(rows[1].ID), Text: "Write the next row"}}
	pv = work(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &second}))
	result := []candidates.Imported{{Candidate: rows[0].ID, Key: "FAKE0001"}}
	in := WorkInput{Agent: w, Imported: &result, Batch: candidateInput(cRow{Title: "An unrelated candidate"})}
	_, err := f.work(j.ID, in)
	refused(t, err, "conflict", fmt.Sprintf("job %d waits for master's decision on its preview: send the next batch after it", j.ID))
	if after := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]; after.State != "new" || after.Key != "" || after.ImportJob == nil || *after.ImportJob != j.ID {
		t.Fatalf("the refused mixed call kept a receipt: %+v", after)
	}
	in.Batch = nil
	got := work(f.work(j.ID, in))
	if got.State != "waiting" || got.Stamp != pv.Stamp || !slices.Equal(got.Preview, second) || got.Next != wordsWait {
		t.Fatalf("the receipt changed the preview or its words: %+v", got)
	}
	if after := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]; after.State != "imported" || after.Key != result[0].Key || after.ImportJob != nil {
		t.Fatalf("the waiting job did not keep its receipt: %+v", after)
	}
	f.decide(j.ID, "approved", []string{second[0].ID}, pv.Stamp)
}

func TestFinderBatchRefusalNamesTheWaitingPreview(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	preview := []Row{{ID: "factor", Text: "Check this source"}}
	must[Work](t)(f.work(j.ID, WorkInput{Agent: w, State: "waiting", Preview: &preview}))
	input := WorkInput{Agent: w, Batch: candidateInput(cRow{Title: "A coastal buoy survey"})}
	_, err := f.work(j.ID, input)
	refused(t, err, "conflict", fmt.Sprintf("job %d waits for master's decision on its preview: send the next batch after it", j.ID))
	input.Agent = f.coord
	_, err = f.work(j.ID, input)
	refused(t, err, "conflict", "only the holder of a running job")
	input.Agent, input.Batch = w, nil
	input.Imported = &[]candidates.Imported{{Candidate: 1, Key: "FAKE0001"}}
	_, err = f.work(j.ID, input)
	refused(t, err, "conflict", "only the holder of a running job")
}

func TestCandidateSearchUsesNormalTitleWordsBeforePaging(t *testing.T) {
	f := newFixture(t)
	b := f.file(cRow{Title: "Tide Gauge Records of the North Quay"}, cRow{Title: "An Unrelated Estuary Survey"}, cRow{Title: "Ships Along North Quay"})
	query := candidates.Filter{Query: "north quay!"}
	matches := f.batch(*b.ID, query)
	if matches.Counts.Rows != 3 || len(matches.Candidates) != 2 || matches.Candidates[0].Title != "Tide Gauge Records of the North Quay" {
		t.Fatalf("a batch's search or its whole counts: %+v", matches)
	}
	list := must[candidates.List](t)
	query.Limit = 1
	page := list(f.s.Candidates(t.Context(), "library", query)).Candidates
	if len(page) != 1 || page[0].Title != "Ships Along North Quay" {
		t.Fatalf("first page: %+v", page)
	}
	query.Before = page[0].ID
	page = list(f.s.Candidates(t.Context(), "library", query)).Candidates
	if len(page) != 1 || page[0].ID != matches.Candidates[0].ID {
		t.Fatalf("second page: %+v", page)
	}
	for _, tc := range []struct {
		query string
		count int
	}{{"tide-gauge", 1}, {"!!!", 0}, {"Estuary", 1}} {
		if got := f.batch(*b.ID, candidates.Filter{Query: tc.query}); len(got.Candidates) != tc.count {
			t.Fatalf("search %q: %+v", tc.query, got.Candidates)
		}
	}
	_, err := f.s.Batch(*b.ID, candidates.Filter{State: "kept"})
	refused(t, err, "invalid", "unknown candidate state")
	_, err = f.s.Batch(999, candidates.Filter{})
	refused(t, err, "not_found", "no candidate batch 999")
}

func TestCandidateVariantsUseNormalForms(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	work := must[Work](t)
	submit := func(row cRow) candidates.Candidate {
		t.Helper()
		a := work(f.work(j.ID, WorkInput{Agent: w, Batch: candidateInput(row)})).Batch
		if a.FiledRows != 1 {
			t.Fatalf("a variant changed the filed row count: %+v", a)
		}
		return f.batch(*a.ID, candidates.Filter{}).Candidates[0]
	}
	const title = "Fill Probe Paper On Estuaries"
	const alternate = "Another Title For The Same DOI"
	const doi = "10.9999/f.1"
	const arxiv = "2504.00001"
	submit(cRow{Title: title})
	if c := submit(cRow{Title: "Fill probe paper on estuaries", DOI: doi}); c.DOI != doi || len(c.Variants) != 0 {
		t.Fatalf("filling the DOI left a variant: %+v", c)
	}
	c := submit(cRow{Title: alternate, DOI: doi, ArxivID: arxiv})
	if !slices.Equal(c.Variants, []candidates.Variant{{Title: alternate, DOI: doi, ArxivID: arxiv}}) {
		t.Fatalf("only the real title variant should remain: %+v", c.Variants)
	}
	c = submit(cRow{Title: "ANOTHER TITLE FOR THE SAME DOI", DOI: "doi:10.9999/F.1", ArxivID: arxiv + "v3"})
	if !slices.Equal(c.Variants, []candidates.Variant{{Title: alternate, DOI: doi, ArxivID: arxiv}}) {
		t.Fatalf("an equal spelling took a variant's place: %+v", c.Variants)
	}
	rows, err := f.s.db.Query("SELECT n_doi, n_arxiv, n_title FROM candidate_forms WHERE candidate=? ORDER BY n_title", c.ID)
	if err != nil {
		t.Fatal(err)
	}
	var forms [][3]string
	for rows.Next() {
		var n [3]string
		if err := rows.Scan(&n[0], &n[1], &n[2]); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		forms = append(forms, n)
	}
	rows.Close()
	want := [][3]string{{doi, arxiv, "another title for the same doi"}, {doi, arxiv, "fill probe paper on estuaries"}}
	if !slices.Equal(forms, want) {
		t.Fatalf("candidate_forms holds %+v, want %+v", forms, want)
	}
	for _, row := range []cRow{{Title: "DOI lookup", DOI: doi}, {Title: "Arxiv lookup", ArxivID: arxiv}, {Title: alternate}} {
		if got := f.file(row); got.Known != 1 || got.FiledRows != 0 {
			t.Fatalf("cleaning the shown variants lost a matching form for %+v: %+v", row, got)
		}
	}
	if c := submit(cRow{Title: title, DOI: "10.9999/f.2", ArxivID: arxiv}); len(c.Variants) != 2 || c.Variants[1].DOI != "10.9999/f.2" {
		t.Fatalf("a different DOI was hidden: %+v", c.Variants)
	}
	var many []cRow
	for i := range 25 {
		many = append(many, cRow{Title: fmt.Sprintf("Cap Probe Variant Title Number %d", i), DOI: "10.9999/cap.1"})
	}
	batch := f.file(many...)
	if c := f.batch(*batch.ID, candidates.Filter{}).Candidates[0]; len(c.Variants) != 20 || c.Variants[19].Title != many[20].Title {
		t.Fatalf("the first 20 real variants did not keep their places: %+v", c.Variants)
	}
}

func TestCandidateFindingsShowFirstRealDifferences(t *testing.T) {
	f := newFixture(t)
	const title = "A Fictitious Coastal Wind Survey"
	const doi = "10.9999/coast.1"
	const arxiv = "2504.01234"
	canonical := f.file(cRow{Title: title, DOI: doi, ArxivID: arxiv})
	ack := f.file(
		cRow{Title: "A fictitious coastal wind survey", DOI: "DOI:10.9999/COAST.1", ArxivID: arxiv + "v3", Why: "First"},
		cRow{Title: title, Why: "Second"},
		cRow{Title: "A Separate Name For The Survey", DOI: doi, ArxivID: "2504.02468v1", Why: "Third"},
		cRow{Title: "A separate name for the survey", DOI: doi, ArxivID: "2504.02468v2", Why: "Fourth"},
	)
	b := f.batch(*canonical.ID, candidates.Filter{Query: "separate name"})
	if ack.Known != 1 || ack.Merged != 3 || len(b.Candidates) != 1 {
		t.Fatalf("rediscovery counts: %+v, %+v", ack, b)
	}
	got := b.Candidates[0].Also
	if len(got) != 2 || got[0].Title != nil || got[0].DOI != nil || got[0].ArxivID != nil || got[0].Why != "First\nSecond" ||
		got[1].Title == nil || *got[1].Title != "A Separate Name For The Survey" ||
		got[1].DOI != nil || got[1].ArxivID == nil || *got[1].ArxivID != "2504.02468v1" || got[1].Why != "Third\nFourth" {
		t.Fatalf("the rediscoveries did not keep only their first real differences: %+v", got)
	}
}

func TestCandidateStartKeepsStoredVariants(t *testing.T) {
	f := newFixture(t)
	ack := f.file(cRow{Title: "An Old Estuary Paper", DOI: "10.9999/legacy"})
	id := f.batch(*ack.ID, candidates.Filter{}).Candidates[0].ID
	stored := []candidates.Variant{{Title: "an old estuary paper"}, {Title: "An Old Estuary Paper"}}
	if _, err := f.s.db.Exec("UPDATE candidates SET variants=? WHERE id=?", toJSON(stored), id); err != nil {
		t.Fatal(err)
	}
	f.s.Close()
	f.open()
	if c := f.batch(*ack.ID, candidates.Filter{}).Candidates[0]; !slices.Equal(c.Variants, stored) {
		t.Fatalf("the start rewrote stored variants: %+v", c.Variants)
	}
}

func TestCandidateBatchFieldTypeWords(t *testing.T) {
	f := newFixture(t)
	j, w := f.candidateJob("search")
	for _, tc := range []struct{ batch, words string }{
		{`[]`, "batch must be an object"},
		{`{"candidates":{}}`, "batch.candidates must be an array"},
		{`{"queries":"x","candidates":[]}`, "batch.queries must be an array"},
		{`{"queries":[1],"candidates":[]}`, "batch.queries[0] must be text"},
		{`{"done":"yes","candidates":[]}`, "batch.done must be a boolean"},
		{`{"candidates":[{"title":"First"},{"title":"Second","authors":[1]}]}`, "batch.candidates[1].authors[0] must be text"},
		{`{"candidates":[{"title":"First"},{"title":"Second","sources":["a",1]}]}`, "batch.candidates[1].sources[1] must be text"},
	} {
		in, err := DecodeWork([]byte(fmt.Sprintf(`{"agent":%q,"batch":%s}`, w, tc.batch)))
		if err == nil {
			_, err = f.work(j.ID, in)
		}
		refused(t, err, "invalid", tc.words)
	}
}
