---
description: A Console task of kind sync: bring the collections' pages of the vault in line with Zotero, and rename the notes whose name the template no longer gives, each previewed and carried out only for the rows master approved; the papers that have no note yet are named in the report.
---

# sync

A task of kind `sync` (rule `flow`, "Upkeep"), with the skill `console` around it. Its input asks
for the collections' pages (`collections: true`), notes (`notes: "missing"` or `"rename"`), or
both, in one preview. Below, `$PY`, `$S` and `$C` are as the skills `read-tools` and `console`
say, `<vault>` is the vault (`~/.cortex/00-brain`), `<docs>` the upkeep folder, its
`02-papers`, and `<dir>` the task's working folder. The scripts find both places by themselves
(`paths.py`); `--vault-root` and `--vault` name another vault.

A sync changes the vault and nothing of the project `library`: the collections' pages lie in
`<docs>/library/`, the notes in `<docs>`. The reads of the project are not touched, and the
page's Library shows them from the project.

## The preview

- **Collections' pages.** `$PY $S/sync-zotero-collections-to-obsidian.py --vault-root
  <vault> --report-json <dir>/sync.json --preview-dir <dir>/pages`, a dry run. One row per file
  of the report's `files_changed`, its id the page's file name, its text what changes: new, or
  the papers it gains and loses. The report's other findings (papers with no note, notes
  matched by title alone, notes in no collection, duplicate keys, stale pages) go into the
  report, not into rows: nothing writes them.
- **Papers with no note** (`notes: "missing"`). No task makes a note: a paper's note is made by the
  plugin when its read is merged to the vault (rule `flow`, "The merge to the vault"), and by
  nothing else. This part writes nothing and has no rows. Run the dry run above and name in
  the job's report the papers Zotero holds with no note, the report's `unmapped_zotero_items`,
  each with its title and its Zotero key. Asked for alone, the job ends `done` with that list
  and no preview.
- **Notes to rename** (`notes: "rename"`). `$PY $S/rename_notes.py --plan-out <dir>/rename.json
  --rows-out <dir>/rename-rows.json --vault <vault>`: the notes whose name the template no
  longer gives, one row per note.

All rows go into one preview (`$C preview`), and the turn ends.

## Approved

`$C look … --selected-out <dir>/selected.json`, then for each part, only its ticked rows:

- **Pages.** Every page row ticked: the same command with `--write`. Some: each ticked page is
  copied as it is from `<dir>/pages/` into `<docs>/library/`. Then the dry run again: the pages
  ticked no longer differ; any that does is named in the report.
- **Notes to rename.** `$PY $S/rename_notes.py --apply-plan <dir>/rename.json --selected
  <dir>/selected.json --result-out <dir>/renamed.json --vault <vault>`: Obsidian moves each
  ticked note and updates the links to it. A note that changed since the preview is left and
  named. The merge to the vault finds a note by its `zotero_item_key`, so a new name loses
  nothing.

The vault is no git repository: nothing is committed. Report the pages written, the notes moved,
the papers with no note, and each row that failed.

**Settings.** The pages read Zotero through its web API (`ZOTERO_API_KEY`, `ZOTERO_LIBRARY_ID`,
read by name from the settings file; no agent reads or copies their values); a rename reads
Zotero's local API and needs Obsidian running with the vault open. A missing one ends the task
`--failed`, naming it for master.
