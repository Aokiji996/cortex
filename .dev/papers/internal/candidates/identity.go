// Package candidates keeps the papers a search or the mail check found, waiting for master to
// tick them: each run's batch, the candidates merged within a run and recognized across runs,
// their match in the Zotero library, master's drops and restores, and the rows an import job
// holds until it writes them. Its functions work inside the jobs' transactions.
package candidates

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

// These are the prefixes and identifiers recognized by import_candidates.py.
var doiPrefix = regexp.MustCompile(`(?i)^(?:doi:\s*|https?://(?:dx\.)?doi\.org/)`)
var arxivID = regexp.MustCompile(`(?i)(?:^|\barxiv[:./]\s*|arxiv\.org/(?:abs|pdf)/|[\s\p{Z}])([a-z.-]+/[0-9]{7}|[0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?\b`)

type identity struct {
	doi, arxiv, title string
}

func identify(r Row) identity {
	doi := strings.TrimSpace(r.DOI)
	if unescaped, err := url.PathUnescape(doi); err == nil {
		doi = unescaped
	}
	arxiv := ""
	if m := arxivID.FindStringSubmatch(strings.Join([]string{r.ArxivID, r.URL, r.DOI}, " ")); m != nil {
		arxiv = strings.ToLower(m[1])
	}
	return identity{fold(doiPrefix.ReplaceAllString(doi, "")), arxiv, normalTitle(r.Title)}
}

func normalTitle(title string) string {
	return strings.Join(strings.FieldsFunc(fold(title), func(ch rune) bool {
		return ch != '_' && !unicode.IsLetter(ch) && !unicode.IsNumber(ch)
	}), " ")
}

// covers reports whether keeping only a would retain every matching form in b.
func (a identity) covers(b identity) bool {
	return a.title == b.title && (b.doi == "" || a.doi == b.doi) && (b.arxiv == "" || a.arxiv == b.arxiv)
}

// Identifiers take precedence. A short title is insufficient when known
// identifiers of the same type contradict each other.
func (a identity) match(b identity) int {
	switch {
	case a.doi != "" && a.doi == b.doi:
		return 3
	case a.arxiv != "" && a.arxiv == b.arxiv:
		return 2
	case a.title != "" && a.title == b.title:
		if a.shortTitleConflicts(b) {
			return 0
		}
		return 1
	}
	return 0
}

func (a identity) shortTitleConflicts(b identity) bool {
	return strings.Count(a.title, " ") < 2 && a.conflictsWith(b)
}

func (a identity) conflictsWith(b identity) bool {
	return a.doi != "" && b.doi != "" && a.doi != b.doi || a.arxiv != "" && b.arxiv != "" && a.arxiv != b.arxiv
}

func fold(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r >= 0x13a0 && r <= 0x13f5: // Cherokee folds to uppercase.
			b.WriteRune(r)
		case r >= 0xab70 && r <= 0xabbf:
			b.WriteRune(r - 0x97d0)
		case r >= 0x13f8 && r <= 0x13fd:
			b.WriteRune(r - 8)
		default:
			if full, ok := casefold[r]; ok {
				b.WriteString(full)
			} else {
				b.WriteRune(unicode.ToLower(r))
			}
		}
	}
	return b.String()
}

// Full Unicode case-fold mappings that differ from simple lowercase,
// excluding the Cherokee ranges handled above. Source: Unicode CaseFolding.txt (13.0.0).
var casefold = map[rune]string{
	0xb5:   "\u03bc",
	0xdf:   "\u0073\u0073",
	0x130:  "\u0069\u0307",
	0x149:  "\u02bc\u006e",
	0x17f:  "\u0073",
	0x1f0:  "\u006a\u030c",
	0x345:  "\u03b9",
	0x390:  "\u03b9\u0308\u0301",
	0x3b0:  "\u03c5\u0308\u0301",
	0x3c2:  "\u03c3",
	0x3d0:  "\u03b2",
	0x3d1:  "\u03b8",
	0x3d5:  "\u03c6",
	0x3d6:  "\u03c0",
	0x3f0:  "\u03ba",
	0x3f1:  "\u03c1",
	0x3f5:  "\u03b5",
	0x587:  "\u0565\u0582",
	0x1c80: "\u0432",
	0x1c81: "\u0434",
	0x1c82: "\u043e",
	0x1c83: "\u0441",
	0x1c84: "\u0442",
	0x1c85: "\u0442",
	0x1c86: "\u044a",
	0x1c87: "\u0463",
	0x1c88: "\ua64b",
	0x1e96: "\u0068\u0331",
	0x1e97: "\u0074\u0308",
	0x1e98: "\u0077\u030a",
	0x1e99: "\u0079\u030a",
	0x1e9a: "\u0061\u02be",
	0x1e9b: "\u1e61",
	0x1e9e: "\u0073\u0073",
	0x1f50: "\u03c5\u0313",
	0x1f52: "\u03c5\u0313\u0300",
	0x1f54: "\u03c5\u0313\u0301",
	0x1f56: "\u03c5\u0313\u0342",
	0x1f80: "\u1f00\u03b9",
	0x1f81: "\u1f01\u03b9",
	0x1f82: "\u1f02\u03b9",
	0x1f83: "\u1f03\u03b9",
	0x1f84: "\u1f04\u03b9",
	0x1f85: "\u1f05\u03b9",
	0x1f86: "\u1f06\u03b9",
	0x1f87: "\u1f07\u03b9",
	0x1f88: "\u1f00\u03b9",
	0x1f89: "\u1f01\u03b9",
	0x1f8a: "\u1f02\u03b9",
	0x1f8b: "\u1f03\u03b9",
	0x1f8c: "\u1f04\u03b9",
	0x1f8d: "\u1f05\u03b9",
	0x1f8e: "\u1f06\u03b9",
	0x1f8f: "\u1f07\u03b9",
	0x1f90: "\u1f20\u03b9",
	0x1f91: "\u1f21\u03b9",
	0x1f92: "\u1f22\u03b9",
	0x1f93: "\u1f23\u03b9",
	0x1f94: "\u1f24\u03b9",
	0x1f95: "\u1f25\u03b9",
	0x1f96: "\u1f26\u03b9",
	0x1f97: "\u1f27\u03b9",
	0x1f98: "\u1f20\u03b9",
	0x1f99: "\u1f21\u03b9",
	0x1f9a: "\u1f22\u03b9",
	0x1f9b: "\u1f23\u03b9",
	0x1f9c: "\u1f24\u03b9",
	0x1f9d: "\u1f25\u03b9",
	0x1f9e: "\u1f26\u03b9",
	0x1f9f: "\u1f27\u03b9",
	0x1fa0: "\u1f60\u03b9",
	0x1fa1: "\u1f61\u03b9",
	0x1fa2: "\u1f62\u03b9",
	0x1fa3: "\u1f63\u03b9",
	0x1fa4: "\u1f64\u03b9",
	0x1fa5: "\u1f65\u03b9",
	0x1fa6: "\u1f66\u03b9",
	0x1fa7: "\u1f67\u03b9",
	0x1fa8: "\u1f60\u03b9",
	0x1fa9: "\u1f61\u03b9",
	0x1faa: "\u1f62\u03b9",
	0x1fab: "\u1f63\u03b9",
	0x1fac: "\u1f64\u03b9",
	0x1fad: "\u1f65\u03b9",
	0x1fae: "\u1f66\u03b9",
	0x1faf: "\u1f67\u03b9",
	0x1fb2: "\u1f70\u03b9",
	0x1fb3: "\u03b1\u03b9",
	0x1fb4: "\u03ac\u03b9",
	0x1fb6: "\u03b1\u0342",
	0x1fb7: "\u03b1\u0342\u03b9",
	0x1fbc: "\u03b1\u03b9",
	0x1fbe: "\u03b9",
	0x1fc2: "\u1f74\u03b9",
	0x1fc3: "\u03b7\u03b9",
	0x1fc4: "\u03ae\u03b9",
	0x1fc6: "\u03b7\u0342",
	0x1fc7: "\u03b7\u0342\u03b9",
	0x1fcc: "\u03b7\u03b9",
	0x1fd2: "\u03b9\u0308\u0300",
	0x1fd3: "\u03b9\u0308\u0301",
	0x1fd6: "\u03b9\u0342",
	0x1fd7: "\u03b9\u0308\u0342",
	0x1fe2: "\u03c5\u0308\u0300",
	0x1fe3: "\u03c5\u0308\u0301",
	0x1fe4: "\u03c1\u0313",
	0x1fe6: "\u03c5\u0342",
	0x1fe7: "\u03c5\u0308\u0342",
	0x1ff2: "\u1f7c\u03b9",
	0x1ff3: "\u03c9\u03b9",
	0x1ff4: "\u03ce\u03b9",
	0x1ff6: "\u03c9\u0342",
	0x1ff7: "\u03c9\u0342\u03b9",
	0x1ffc: "\u03c9\u03b9",
	0xfb00: "\u0066\u0066",
	0xfb01: "\u0066\u0069",
	0xfb02: "\u0066\u006c",
	0xfb03: "\u0066\u0066\u0069",
	0xfb04: "\u0066\u0066\u006c",
	0xfb05: "\u0073\u0074",
	0xfb06: "\u0073\u0074",
	0xfb13: "\u0574\u0576",
	0xfb14: "\u0574\u0565",
	0xfb15: "\u0574\u056b",
	0xfb16: "\u057e\u0576",
	0xfb17: "\u0574\u056d",
}
