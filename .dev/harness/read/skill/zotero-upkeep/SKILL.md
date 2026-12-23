---
description: The upkeep of what Zotero holds, when master asks for it: one item per paper (the duplicates merged), a published preprint brought up to date in place, papers in no collection put into 00-waitlist, and what is of no use cleaned by category. A plan of numbered rows, master's word on them in chat, a write of those rows alone through the Zotero app, and an undo from the record. Never an outright delete.
---

# zotero-upkeep

Master asks for it in words, in the coordinator's session or in a session opened for it; nothing
here runs by itself or repeats. It needs no project `library` and no Console: the plan is shown in
the chat, and master decides there. Below, `$PY` and `$S` are as the skill `read-tools` says, and
`<dir>` is a temporary folder outside the vault and every project.

1. **The plan.** `$PY $S/zotero_upkeep.py plan <kind> --out <dir>/plan.json`. It writes nothing to
   Zotero and prints the rows, numbered. `[x]` is a row the script holds for certain, `[ ]` one
   master must name. Reading the whole library takes Zotero about half a minute.
2. **Master's word.** Show master every row, with what stays, what goes and what moves, and end
   your turn. Master says "all", some numbers, or all but some. A row `[ ]` is written only when
   master's words take it in. Without a clear answer nothing is written: ask again.
3. **The write.** `$PY $S/zotero_upkeep.py apply --plan <dir>/plan.json --rows 1,2,5` (or `all`).
   A row is written only while its items, and all under them, are what the plan saw; any other is
   `skipped`, and a new plan shows it again. The record goes to the vault's
   `02-papers/library/zotero-upkeep/<time>-<kind>.json`, saved before the first write and after each.
4. **Tell master** what was written, what was not and why, and that the undo is there.
5. **An undo,** on master's word: `$PY $S/zotero_upkeep.py undo --record <record> [--rows 1,2]`. A
   row master changed since is left and named. Zotero empties its trash by itself, after 30 days
   unless master set another time; after that an item cannot come back.

| Kind | A row |
|---|---|
| `duplicates` | One work that lies there more than once, by the rule an add uses (`survey_add.same`): `[x]` when a DOI or an arXiv number they share proves it, `[ ]` when only the title and the first author do |
| `published` | A preprint that was published: its item becomes the conference paper or journal article ("A preprint that was published", below). `[x]` when two sources agree, `[ ]` when one alone says so, another contradicts, or it is a workshop |
| `waitlist` | A paper in no collection: into `00-waitlist`. A web page is `clean`'s |
| `clean` | A category, or one loose web page; never ticked. The web snapshots of papers that have their PDF go to the trash; an arXiv comment that lost its paper goes back under it, known by the second an import made both in. Master's own words, and what cannot be told, are only listed |
| `reading-times` | The notes an add-on that is gone kept its reading times in, with its own item; the times are saved first as a table, `reading-times.md`, beside the record |

## A merge

- **The published copy stays,** and its own fields stay as they are. With none published: the one
  with annotations, then with a PDF, then the newest version.
- **It gains** the others' collections, tags and notes (a note it has already is left), their
  arXiv number in Extra where it has none, a project page's address, and Zotero's own mark of a
  merge (`dc:replaces`).
- **One PDF per paper: its own.** Another copy's PDF moves over only when master's annotations lie
  on it, which its row says, or when the copy that stays has none. No PDF is fetched or replaced
  unless master asks.
- **Citation keys stay.** No key is changed.

## A preprint that was published

First the evidence, then the plan:

    $PY $S/zotero_upkeep.py evidence --out <dir>/evidence.json
    $PY $S/zotero_upkeep.py plan published --evidence <dir>/evidence.json --out <dir>/plan.json

The evidence takes some minutes for a whole library: run it in the background. Each answer is kept
as it comes; a run that stops, or a source that refuses for a while, goes on with the same command.

- **Only a preprint changes,** or an item typed as an article that names no venue, no date and no
  DOI. A conference paper or a journal article that says where it was published is never updated.
- **Two sources must agree on the venue,** and the year comes from Crossref, OpenReview or the
  authors' comment on arXiv (the note "Comment: …"). Never from Semantic Scholar: it often gives
  the preprint's year.
- **The same item changes:** its kind, venue, date, DOI, pages, volume, publisher and link. Its key,
  citation key, collections, tags, notes and PDF stay, and its arXiv number is kept in Extra.
  Zotero itself then fits the PDF's file name to the new year, where the name was its own; the file
  is the same, and is not uploaded again.
- The plan ends with counts: `waiting` (only Semantic Scholar names a venue: ask again later),
  `preprint` (nobody names one), `not asked` (run the evidence again).

## Never

- A `DELETE` to Zotero's local API: it erases the item for good, past the trash. An item leaves by
  `deleted`, through this script.
- A row master did not approve, or a plan changed after master saw it.
- A write through zotero.org's web API, or to Zotero's own files.
