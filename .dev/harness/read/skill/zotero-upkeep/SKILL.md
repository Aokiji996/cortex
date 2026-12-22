---
description: The upkeep of what Zotero holds, when master asks for it: one item per paper (the duplicates merged) and the old reading times trashed. A plan of numbered rows, master's word on them in chat, a write of those rows alone through the Zotero app, and an undo from the record. Never an outright delete.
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

## Never

- A `DELETE` to Zotero's local API: it erases the item for good, past the trash. An item leaves by
  `deleted`, through this script.
- A row master did not approve, or a plan changed after master saw it.
- A write through zotero.org's web API, or to Zotero's own files.
