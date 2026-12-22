package index

import (
	"regexp"
	"strings"
)

// ArxivID is the arXiv identifier the import script recognizes: after "arXiv:" or "arxiv.",
// in an arxiv.org address, or standing alone; group 1 is the identifier without its version.
// The candidates match papers with it, so the index and they never disagree.
var ArxivID = regexp.MustCompile(`(?i)(?:^|\barxiv[:./]\s*|arxiv\.org/(?:abs|pdf)/|[\s\p{Z}])([a-z.-]+/[0-9]{7}|[0-9]{4}\.[0-9]{4,5})(?:v[0-9]+)?\b`)

// ArxivIn answers the first arXiv identifier in the given fields, read as one text in their
// order, lower case; "" when there is none.
func ArxivIn(fields ...string) string {
	if m := ArxivID.FindStringSubmatch(strings.Join(fields, " ")); m != nil {
		return strings.ToLower(m[1])
	}
	return ""
}
