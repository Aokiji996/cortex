package zotero

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestPaperFields(t *testing.T) {
	const fixture = `{"key":"P","version":8,"meta":{"parsedDate":"2024-09"},
		"data":{"itemType":"conferencePaper","citationKey":"depth24","title":"Depth",
		"creators":[{"creatorType":"editor","name":"Editor"},{"creatorType":"author","firstName":"Amy","lastName":"Li"},{"creatorType":"author","name":"Depth Lab"}],
		"date":"Spring 2022","publicationTitle":"Journal","proceedingsTitle":"Proceedings","conferenceName":"Conference","archiveID":"Archive",
		"extra":"arXiv:2409.09868v2","DOI":"10.48550/arXiv.hep-th/9901001v4","url":"https://arxiv.org/pdf/math.AG/0301023v1.pdf",
		"collections":["CV"],"dateAdded":"2024-01-02T00:00:00Z","dateModified":"2025-03-04T00:00:00Z"}}`
	var r Item
	if err := json.Unmarshal([]byte(fixture), &r); err != nil {
		t.Fatal(err)
	}
	p, ok := r.Paper()
	if !ok || p.Key != "P" || p.Version != 8 || p.Title != "Depth" || p.Type != "conferencePaper" || p.Citekey != "depth24" ||
		!slices.Equal(p.Authors, []string{"Amy Li", "Depth Lab"}) || p.Year != "2024" || p.Date != "Spring 2022" || p.Venue != "Journal" || p.Arxiv != "2409.09868" ||
		p.DOI != r.Data.DOI || p.URL != r.Data.URL || p.Added != r.Data.DateAdded || p.Modified != r.Data.DateModified || !slices.Equal(p.Collections, []string{"CV"}) {
		t.Fatalf("mapped paper: %+v", p)
	}
	r.Meta.ParsedDate = "undated"
	r.Data.Extra, r.Data.PublicationTitle = "", ""
	r.Data.Creators = []Creator{{CreatorType: "editor", LastName: "Yu"}, {CreatorType: "translator", Name: "Lab"}}
	p, _ = r.Paper()
	if p.Year != "2022" || p.Venue != "Proceedings" || p.Arxiv != "hep-th/9901001" || !slices.Equal(p.Authors, []string{"Yu", "Lab"}) {
		t.Fatal(p)
	}
	r.Data.DOI, r.Data.ProceedingsTitle = "", ""
	p, _ = r.Paper()
	if p.Venue != "Conference" || p.Arxiv != "math.AG/0301023" {
		t.Fatal(p)
	}
	r.Data.URL = "https://arxiv.org/abs/2402.1245v3"
	r.Data.ConferenceName = ""
	p, _ = r.Paper()
	if p.Venue != "Archive" || p.Arxiv != "2402.1245" {
		t.Fatal(p)
	}
	r.Data.ArchiveID, r.Data.URL, r.Data.Date = "", "", ""
	p, _ = r.Paper()
	if p.Venue != "" || p.Year != "" || p.Arxiv != "" {
		t.Fatal(p)
	}
	for _, typ := range []string{"note", "annotation", "attachment"} {
		r.Data.ItemType = typ
		if _, ok := r.Paper(); ok {
			t.Errorf("%s counted as a paper", typ)
		}
	}
}

func TestLocalAPI(t *testing.T) {
	for _, base := range []string{"http://example.com", "file://localhost/path", "http://127.0.0.2/api", "http://localhost@outside.invalid", "//localhost/api"} {
		if LocalAPI(base) {
			t.Errorf("accepted %s", base)
		}
	}
	for _, base := range []string{"http://localhost:3/api", "http://127.0.0.1/api", "http://[::1]:3/api"} {
		if !LocalAPI(base) {
			t.Errorf("refused %s", base)
		}
	}
}
