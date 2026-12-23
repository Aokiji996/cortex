---
description: The Console tasks of the venue watch: check whether the library's arXiv papers were published, set a paper's watch state, and resolve or undo the published venue line in Zotero's Extra after master's decision on its preview.
---

# venue

The tasks `venue_watch`, `venue_state`, `venue_resolve` and `venue_undo` (rule `flow`,
"Upkeep"), with the skill `console` around them. Below, `$PY`, `$S` and `$C` are as the skills
`read-tools` and `console` say, `<vault>` is the vault (`~/.cortex/00-brain`),
`<docs>` the upkeep folder, its `02-papers`, and `<dir>` the task's working folder. Each paper
is named by its Zotero key.

## Watch and state

The watch record, `<docs>/library/venue-watch.json`, is the script's own record: only
`venue_watch.py` writes it, and it needs no preview.

| Kind | Command | Report |
|---|---|---|
| `venue_watch` | `$PY $S/venue_watch.py --record <docs>/library/venue-watch.json [--items K1,K2]`; no papers means every watched one | the papers found published, with their venue and year; those still on arXiv; a source that did not answer |
| `venue_state` | `$PY $S/venue_watch.py --record <docs>/library/venue-watch.json --items K1,K2 --set-state <watch, ignored or report>` | the papers whose state changed |

The record is a file of the vault, which is no git repository: nothing is committed. The papers
service reads it, and the Library shows each paper's row of it.

## Resolve

**Not to be run now.** The line takes Semantic Scholar's year, which is often the preprint's and not
the venue's (24 of 57 papers compared with Crossref). A published preprint is brought up to date by
the skill `zotero-upkeep` instead; a job of this kind ends `--failed` with that word.

1. **Preview.** `$PY $S/resolve_arxiv_venues.py --plan-out <dir>/plan.json --rows-out
   <dir>/rows.json --vault <vault> --item K1 --item K2 …`: the `Venue: <venue> <year>` line each
   paper would get in its Extra, and the ambiguous ones, which are never written. Then
   `$C preview --job <n> --agent <me> --rows <dir>/rows.json`, and end your turn.
2. **Approved:** `$C look … --selected-out <dir>/selected.json`, then
   `$PY $S/resolve_arxiv_venues.py --apply-plan <dir>/plan.json --selected
   <dir>/selected.json --result-out <docs>/library/venue-resolve/<n>.json --vault <vault>`. It
   writes the ticked rows only, each only while its Extra is still what the plan saw. The
   result stays in the upkeep folder: it is what an undo reads.
3. **Report** the lines written, the rows skipped and why. The notes whose name the new venue
   changes, which the apply prints, are renamed by a sync (`notes: rename`), not here: name
   them in the report.

## Undo

1. **Preview.** For each paper, the newest result in `<docs>/library/venue-resolve/` that
   applied a line to it. `$PY $S/resolve_arxiv_venues.py --undo-preview <result>
   --rows-out <dir>/rows.json`: every row that apply wrote, `undoable` where the Extra is still
   what it wrote, `edited` where it changed since, which is never undone. Keep in the rows only
   the job's papers; a paper no result applied to is named in the report. Then `preview`, and
   end your turn.
   The rows of several results go into one preview.
2. **Approved:** `--selected-out <dir>/selected.json`; then, for each result, with the ticked
   rows that are its own, `$PY $S/resolve_arxiv_venues.py --undo-plan <result> --selected
   <its ticked rows> --result-out <dir>/undone-<result's name>`.
3. **Report** the lines removed and the rows left.

**Settings.** The resolution and its writes use `SEMANTIC_SCHOLAR_API_KEY` and the Zotero web
API's `ZOTERO_API_KEY`, `ZOTERO_LIBRARY_ID`, `ZOTERO_LIBRARY_TYPE`, read by name from the
settings file; no agent reads or copies their values. A missing one
ends the task `--failed`, naming it for master.
