---
description: Searching the literature for a paper: where to look, how a search and its gaps are recorded, how a paper of others is read, and how related work is put together from it.
---

<!-- Written from paper-search-mcp, nature-academic-search, nature-literature-pipeline, nature-paper-card, hypothesis-generation and literature-review of the old paper_writing_space; no code of theirs is taken. -->

# Literature search

For the related work of a paper, for its baselines, and before any claim that something is new.
The entries themselves are `citation-management`; what may be cited stands in `zotero`.

## Where to look

Tools of the session, `mcp__paper-search__search_*`, need no key for these:

| First | Then | Last |
|---|---|---|
| `search_arxiv`, `search_dblp`, `search_semantic`, `search_openalex`, `search_ieee` (IEEE venues with their abstracts; 200 calls a day) | `search_crossref`, a web search for the venue's own proceedings (CVF, PMLR, OpenReview, IEEE) | `search_google_scholar`, which is scraped and may be incomplete: say so |

- A full text comes from its open source: arXiv, the proceedings, an author's page, the paper's
  Zotero item. `download_scihub`, and `download_with_fallback`, whose sources were not looked at,
  are not used. No paywall, login or check against robots is worked around.
- A title without a DOI is searched by its exact title. Do not trust the first hit: compare authors
  and year.
- Every search is saved in the paper's `sources/` with its date, words, tool and hits before its
  result is used.

## A search with a purpose

Search apart for each of these, so that one is not taken for another:

- the closest methods; the strongest and the newest baselines;
- the same problem under another name, in another field;
- results against the claim;
- prior work on the claim of novelty itself.

## Saying that nothing was found

A search that finds nothing shows only that. Write: "No directly matching work was located in
<sources>, with <words>, on <day>; near work is <...>." Never "no prior work exists" and never
"unexplored" without a search made for it. When nothing matches, split the topic into its parts
and search those, and name the near papers with what they lack.

## Reading a paper of others

- Say how far it was read: full text, abstract, or title only. Only a full reading supports a
  decisive claim.
- Note what it claims, what it shows, what it does not show. Keep the authors' words, our analysis
  and our guess apart.
- For a methods paper: its core idea apart from the rest, baselines with the same backbone and
  budget, leakage, oracle inputs, one ablation to one component.
- For a data set or benchmark: splits, labels, licence, contamination, and whether the metric
  measures the claimed ability.

## Putting related work together

By theme, not paper by paper: what a group does, where it stops, what the paper does instead. A
table of methods has `unknown` as a state of its own, and it is never read as `no`. How it is
written: `research-paper-writing/references/related-work.md`.
