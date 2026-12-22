---
description: A Console task of kind search: from master's guidance and the anchors it names, widen the query, search many sources and an anchor's known papers, merge, rank and file the papers as one run of candidates.
---

# search-paper

A task of kind `search` (rule `flow`, "Upkeep"), with the skill `console` around it. Its input is
master's `guidance`, the `anchors` it names, or both. Below, `$PY`, `$S` and `$C` are as the
skills `read-tools` and `console` say, `<docs>` is the upkeep folder, the vault's `02-papers`
(`~/.cortex/00-brain/02-papers`), and `<dir>` the task's working folder.

1. **Read the seeds.** The guidance as master wrote it, and each named anchor,
   `<docs>/anchors/<name>.md`: its frontmatter names it (`name`, `description`), its body holds
   a topic, its phrases and its known papers. The anchor `research-interests` keeps Core
   Interests, Active Topics and Recently Read. A guidance alone stands as the seed.
2. **Widen each seed** into exact phrases, synonyms, components, baselines and lineage, broader
   field terms and the other names of the idea. Keep an arXiv query and a plain one where they
   differ. Follow master's own seed as written, and an instruction to search it exactly.
3. **Search.** With the session's paper-search tools (`search_arxiv`, `search_semantic`,
   `search_google_scholar`, `search_dblp`, `search_openalex`; `search_pubmed`, `search_biorxiv`,
   `search_medrxiv` for a biomedical topic), 25 results a query and source, up to 50 when
   master asks for everything. For an anchor's known papers, its references, citations and
   recommendations: `$PY $S/research-readlist-semantic-scholar.py <docs>/anchors/<name>.md >
   <dir>/crawl-<name>.json`. Keep each hit's source, query and seed. Say the progress with
   `line`: "4 of 9 queries, 212 hits".
4. **The window.** A search takes papers of any date, unless master's guidance names a span
   ("since March", "the last two weeks"). Then keep the papers of that span: the crawl with
   `--since <yyyy-mm-dd>`, a source where it takes a date, else on the returned records; a
   record whose date is unclear is looked up, not guessed. No job carries a window of its own,
   and none repeats. A query that failed is noted for the report.
5. **Merge and rank.** One row per paper: hits that share a DOI, an arXiv id, a PMID, a URL or a
   normalized title are one, with every source kept. Rank by topic, lineage, query and source
   overlap, recency and what the abstract shows; `relevance` from 0 to 1, and `why` one line
   naming the seed and the label: core related, adjacent related, exploratory or low
   confidence.
6. **File one run.** The rows as `candidates.py` of `read-tools` shapes them (`title`,
   `authors`, `year`, `venue`, `doi`, `arxiv_id`, `url`, `pdf_url`, `abstract`, `relevance`,
   `why`, `sources`), the queries beside them, in `<dir>/batch.json`; then
   `$C batch --job <n> --agent <me> --file <dir>/batch.json --done`. The service compares them
   with earlier runs and with Zotero and shows master the new ones in Candidates.
7. **Report** what was found (rows given, filed, known before, already in the library, as the
   batch's answer counts them) and each failed query with `--failure`.

The search writes nothing anywhere else: master ticks the papers to keep in Candidates, and
their import is a task of its own (skill `import-candidates`).
