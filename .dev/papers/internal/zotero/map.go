package zotero

import (
	"cmp"
	"regexp"
	"strings"
)

type Creator struct {
	CreatorType, FirstName, LastName, Name string
}

type Item struct {
	Key     string
	Version int64
	Meta    struct{ ParsedDate string }
	Data    struct {
		ItemType, CitationKey, Title, Date, PublicationTitle, ProceedingsTitle, ConferenceName, ArchiveID string
		DOI, URL, Extra, DateAdded, DateModified                                                          string
		Collections                                                                                       []string
		Creators                                                                                          []Creator
	}
}

type Paper struct {
	Key         string   `json:"key"`
	Citekey     string   `json:"citekey"`
	Type        string   `json:"type"`
	Title       string   `json:"title"`
	Authors     []string `json:"authors"`
	Year        string   `json:"year"`
	Date        string   `json:"date"`
	Venue       string   `json:"venue"`
	DOI         string   `json:"doi"`
	Arxiv       string   `json:"arxiv"`
	URL         string   `json:"url"`
	Collections []string `json:"collections"`
	Added       string   `json:"added"`
	Modified    string   `json:"modified"`
	Version     int64    `json:"version"`
}

var year = regexp.MustCompile(`\d{4}`)

const arxivID = `(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?/\d{7})(?:v\d+)?`

var arxivPatterns = [...]*regexp.Regexp{
	regexp.MustCompile(`(?i)arxiv:\s*` + arxivID),
	regexp.MustCompile(`(?i)10\.48550/arxiv\.` + arxivID),
	regexp.MustCompile(`(?i)arxiv\.org/(?:abs|pdf)/` + arxivID),
}

func (r Item) Paper() (Paper, bool) {
	d := r.Data
	switch d.ItemType {
	case "attachment", "annotation", "note":
		return Paper{}, false
	}
	authors, creators := []string{}, []string{}
	for _, c := range d.Creators {
		name := cmp.Or(strings.TrimSpace(c.FirstName+" "+c.LastName), c.Name)
		creators = append(creators, name)
		if c.CreatorType == "author" {
			authors = append(authors, name)
		}
	}
	if len(authors) == 0 {
		authors = creators
	}
	var arxiv string
	for i, field := range [...]string{d.Extra, d.DOI, d.URL} {
		if match := arxivPatterns[i].FindStringSubmatch(field); match != nil {
			arxiv = match[1]
			break
		}
	}
	return Paper{Key: r.Key, Type: d.ItemType, Title: d.Title, Citekey: d.CitationKey, Authors: authors,
		Year: cmp.Or(year.FindString(r.Meta.ParsedDate), year.FindString(d.Date)), Date: d.Date,
		Venue: cmp.Or(d.PublicationTitle, d.ProceedingsTitle, d.ConferenceName, d.ArchiveID),
		DOI:   d.DOI, Arxiv: arxiv, URL: d.URL, Collections: d.Collections, Added: d.DateAdded, Modified: d.DateModified, Version: r.Version}, true
}
