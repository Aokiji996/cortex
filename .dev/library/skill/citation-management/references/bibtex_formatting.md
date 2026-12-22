# How an entry is written

Cut and rewritten from the BibTeX guide of citation-management in claude-scientific-writer, by way of
the old paper_writing_space. What has to be right in an entry, and how it is checked, is in `SKILL.md`.

## Entry types

The type follows what the source is; the required fields come first.

| Source | Type | Required | Add where there is one |
|---|---|---|---|
| Paper of a journal | `@article` | author, title, journal, year | volume, number, pages or article number, doi |
| Paper of a conference or its proceedings | `@inproceedings` (`@conference` is the same) | author, title, booktitle, year | pages, volume, series, publisher, doi |
| Preprint with no published version | `@misc` | title, author, year | `eprint`, `archivePrefix`, url |
| Book | `@book` | author or editor, title, publisher, year | edition, volume, series, isbn |
| Chapter of an edited book | `@incollection` | author, title, booktitle, publisher, year | editor, pages, chapter |
| Thesis | `@phdthesis`, `@mastersthesis` | author, title, school, year | url |
| Technical report | `@techreport` | author, title, institution, year | number, url |
| Data set, software, web page | `@misc` (`@online` with biblatex) | title, year, and author or the address | version, url, `note` with the day it was opened |

Each year is a number. The published version is cited, not its preprint.

## A journal paper, from the record to the entry

The record of `doi_to_bibtex.py` for 10.1145/3592433 comes with a key of its own (`Kerbl_2023`), no
protected capitals, a month that is no BibTeX macro and a single Unicode dash in the pages. Written
well:

```bibtex
@article{<key from Zotero>,
  author  = {Kerbl, Bernhard and Kopanas, Georgios and Leimk{\"u}hler, Thomas and
             Drettakis, George},
  title   = {{3D} {Gaussian} Splatting for Real-Time Radiance Field Rendering},
  journal = {ACM Transactions on Graphics},
  year    = {2023},
  volume  = {42},
  number  = {4},
  pages   = {1--14},
  doi     = {10.1145/3592433}
}
```

A name or a page that the record and the paper's first page give differently is written as the paper
gives it, and the difference is looked up at the publisher.

## A conference paper, a preprint, software

```bibtex
@inproceedings{<key from Zotero>,
  author    = {Last, First and Last, First},
  title     = {Title with {Protected} Names},
  booktitle = {Advances in Neural Information Processing Systems},
  year      = {2024},
  pages     = {123--145}
}

@misc{<key from Zotero>,
  author        = {Last, First and Last, First},
  title         = {Title},
  year          = {2024},
  eprint        = {<arXiv number>},
  archivePrefix = {arXiv}
}

@misc{<key from Zotero>,
  author = {{Organization Name}},
  title  = {{SoftwareName}},
  year   = {2024},
  url    = {https://example.org/repository},
  note   = {Version 2.0}
}
```

One proceedings has one `booktitle` through the whole file.

## Rules for the fields

- **Key:** the one the paper has in Zotero, where Better BibTeX keeps it (`zotero`). It is set there
  and never made here. Unique in the file; no space and none of `@ # & % $ , { }`.
- **Authors:** all of them, in the paper's order, as `Last, First Middle`, joined by `and`. No
  `and others`, whatever their number: the style shortens the list in print. No semicolons, no `&`,
  no `et al.`.
- **Names:** `King, Jr., Martin Luther`; `van der Waals, Johannes`;
  `Garc{\'i}a-Mart{\'i}nez, Jos{\'e}`, or plain UTF-8 where the paper's style reads it. An
  organization in double braces stays whole: `{{World Health Organization}}`.
- **Title:** words as the paper has them. Braces protect what must stay a capital: names, acronyms,
  formulas (`{SLAM}`, `{Gaussian}`, `{3D}`). Not the whole title.
- **Venue:** the full name; an abbreviated one only where the venue's style asks for it, then in
  all entries.
- **Pages:** `123--145` with two hyphens, no `pp.`; an article number as the journal prints it.
- **Month:** left out, or the macro without braces: `month = jun`.
- **DOI:** the plain DOI, with no `https://doi.org/` and no `doi:`.
- **URL:** where there is no DOI. Not the DOI's own address again.
- **Order of fields:** as in the examples, the same in every entry, by hand.

## Syntax

Braces balance, each field but the last ends in a comma, a key stands once. The check is a build of
the paper, read in the `.blg`, and `before-submit`; no script here rewrites a file.
