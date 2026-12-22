package candidates

import (
	"slices"
	"testing"
)

func TestNormalForms(t *testing.T) {
	for _, tc := range []struct {
		row  Row
		want identity
	}{
		{Row{Title: "  An  ARXIV_Paper! 42² ", DOI: " DOI: 10.1000/AbC%2Fpart+"}, identity{"10.1000/abc/part+", "", "an arxiv_paper 42²"}},
		{Row{Title: "Straße—Σ ς İ", DOI: "HTTPS://DX.DOI.ORG/10.48550/ARXIV.2401.01234v3"}, identity{"10.48550/arxiv.2401.01234v3", "2401.01234", "strasse σ σ i"}},
		{Row{ArxivID: "cs.CV/0701234v9"}, identity{"", "cs.cv/0701234", ""}},
		{Row{URL: "https://arxiv.org/pdf/math.GT/0309136v2.pdf"}, identity{"", "math.gt/0309136", ""}},
		{Row{URL: "https://arxiv.org/abs/2401.1234v1", DOI: "https://doi.org/10.X/X"}, identity{"10.x/x", "2401.1234", ""}},
	} {
		if got := identify(tc.row); got != tc.want {
			t.Errorf("%+v: got %+v, want %+v", tc.row, got, tc.want)
		}
	}
	if (identity{"10.x/a", "", "depth"}).match(identity{"10.x/b", "", "depth"}) != 0 ||
		(identity{"", "", "depth"}).match(identity{"10.x/b", "", "depth"}) == 0 ||
		(identity{"10.x/a", "", "a bigger title"}).match(identity{"10.x/b", "", "a bigger title"}) == 0 {
		t.Fatal("short titles must respect conflicting identifiers")
	}
}

func TestVariantCombinesCompatibleIdentifiersInEveryOrder(t *testing.T) {
	const title = "An Alternate Title For The Survey"
	const doi = "10.9999/test.1"
	const arxiv = "2504.00001"
	base := Row{Title: "First Title For The Survey", DOI: doi, ArxivID: arxiv}
	finds := []Row{{Title: title, DOI: doi}, {Title: title, ArxivID: arxiv}, {Title: title, DOI: doi, ArxivID: arxiv}}
	union := Variant{Title: title, DOI: doi, ArxivID: arxiv}
	for _, order := range [][3]int{{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}} {
		c := Candidate{Row: base}
		for i, index := range order {
			merge(&c, finds[index], nil)
			if i > 0 && len(c.Variants) != 1 {
				t.Fatalf("order %v step %d split one title: %+v", order, i+1, c.Variants)
			}
		}
		if !slices.Equal(c.Variants, []Variant{union}) {
			t.Fatalf("order %v did not keep the union: %+v", order, c.Variants)
		}
		collision := Variant{Title: title, DOI: "10.9999/test.2", ArxivID: arxiv}
		merge(&c, Row{Title: collision.Title, DOI: collision.DOI, ArxivID: collision.ArxivID}, nil)
		if !slices.Equal(c.Variants, []Variant{union, collision}) {
			t.Fatalf("order %v merged contradictory variants: %+v", order, c.Variants)
		}
	}
}

func TestCheckImportPreview(t *testing.T) {
	in := ImportJobInput{Candidates: []int64{4, 17}, Collection: "CV"}
	if err := CheckImportPreview(9, in, []string{"17", "4"}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"a", "017", "5", " 4"} {
		if err := CheckImportPreview(9, in, []string{bad}); err == nil {
			t.Errorf("took %q", bad)
		}
	}
}
