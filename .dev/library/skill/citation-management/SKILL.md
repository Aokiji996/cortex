---
description: Bibliography of a paper: finding a paper's DOI, making its BibTeX from the DOI, writing the entry well, checking each entry field by field, and checking that a cited source supports the claim.
---

<!-- Cut from citation-management of claude-scientific-writer and merged with the checks of nature-ref-verifier and the support grades of nature-citation, all by way of the old paper_writing_space. -->

# Citation management

Every entry is made from a DOI or from Zotero (`zotero`), never from memory and never from a note of
the vault. What cannot be verified is not cited. A reference in the text is one that a person can open.

| Task | Read |
|---|---|
| The way an entry is written | `references/bibtex_formatting.md` |
| The errors that happen | `references/error-patterns.md` |
| Searching for papers | the skill `literature-search`, then the steps below |

## From a title to an entry

The scripts run in an environment of the workspace's uv (rule `uv`), which brings what they need
(`requests`):

```bash
source ~/.cortex/.uv/env
PY="$HOME/.cortex/.uv/bin/uv run --no-project --python 3.12 --no-python-downloads --with requests python"
CITE=~/.cortex/.dev/library/skill/citation-management/scripts
$PY $CITE/find_doi.py "Attention Is All You Need" --authors Vaswani --year 2017
$PY $CITE/doi_to_bibtex.py 10.1145/3592433
```

`find_doi.py` asks CrossRef, Semantic Scholar and DBLP and answers no match rather than a wrong one;
then look by hand. `doi_to_bibtex.py` gives the publisher's record, which still needs a read:
protect capitals in the title, put every author in, add pages and volume, use the venue's published version and not only
its preprint. The key is the one the paper has in Zotero, not the record's.

There is no script here that rewrites a `.bib`: the old ones cut entries. Check the file with
`before-submit` and edit by hand.

## The check of an entry

1. **The DOI first:** ask `https://api.crossref.org/works/<DOI>` and compare title, authors and year
   with the entry. Another paper behind the DOI is the most common error. A 404 is no proof of an
   error: arXiv and Zenodo DOIs, and some old IEEE ones, are not there; go to the publisher's page or
   DBLP, and for CV, ML and robotics to the venue's own proceedings.
2. **Field by field:** authors (names, order, none missing), title words, venue, year, volume, issue,
   pages or article number, DOI.
   - Must be fixed: wrong authors, missing authors, wrong title words, a DOI of another paper,
     wrong pages.
   - Check: year against volume, Early Access data, a middle name, a missing issue.
   - Style only: capitals, full or abbreviated venue, "and" against "&".
3. **The published version:** a preprint that appeared since is cited as published.
4. **Retractions:** look for the notice on the publisher's page; no script here or in
   `before-submit` does it.

## Does the source support the claim

Split a sentence with several claims, each with its own source. For each pair read at least the
abstract, for a decisive claim the place in the paper, and grade it:

- **direct:** it shows the same thing;
- **partial:** a narrower condition, or part of it;
- **background:** it gives the context and does not show the claim;
- **against:** it limits or contradicts it: say so in the text;
- **unread:** only title or metadata seen: not cited yet.

A review is background for a finding that has a primary source. A title that fits is no support.
