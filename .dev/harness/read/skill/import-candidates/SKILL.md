---
description: A Console task of kind import: the candidates master ticked and sent to a Zotero collection, matched against Zotero, previewed, and imported with their PDFs only for the rows master approved, each written row reported at once.
---

# import-candidates

A task of kind `import`, started from Candidates when master imports ticked papers into a Zotero
collection (rule `flow`, "Upkeep"), with the skill `console` around it. Its input holds the
candidates and the collection's key; the service holds those candidates for the import until it
ends. Below, `$PY`, `$S` and `$C` are as the skills `read-tools` and `console` say, and `<dir>`
is the task's working folder.

1. **The rows.** `$C take --job <n> --agent <me> --candidates-out <dir>/rows.json`: the rows as
   they were when master asked for the import, each with its candidate id.
2. **Preview.** `$PY $S/import_candidates.py --candidates <dir>/rows.json --collection
   <key> --preview > <dir>/plan.json`: first `write`, `allowed` or the one line of what master
   must do before anything can be written; then for each row, `create` (with its PDF, where one
   is found), `exists` (Zotero holds it already, under that key) or `skip` (no title or no
   identifier). When `write` is not `allowed`, end the task `--failed` with that line: nothing
   can be imported. Else `$C preview --job <n> --agent <me> --rows <dir>/plan.json`, and end
   your turn.
3. **Approved.** `$C look --job <n> --agent <me> --candidates-out <dir>/approved.json`: only the
   rows master approved. Say why first, with `line`: "Importing 6 papers into Zotero's
   collection 3DV with their PDFs: master approved them".
4. **Import, ten rows at a time.** For each ten of `approved.json`:
   `$PY $S/import_candidates.py --candidates <those rows> --collection <key> --apply --plan
   <dir>/plan.json > <dir>/applied-<k>.json`, then at once
   `$C imported --job <n> --agent <me> --file <dir>/applied-<k>.json`. A row is written only
   while it is what the preview showed; a row `exists` is reported with the key Zotero holds.
   The apply exits 1 when a row stays `incomplete` (its PDF missing, Zotero refusing, in
   Zotero's own words): those rows are no receipt, and the import goes on with the next ten.
5. **Report** the papers imported, those Zotero already held, and each incomplete or skipped
   row with its reason (`--failure`); `--failed` only when nothing could be written.

A row master did not approve is never written, also when its preview row was `create`.

**Writing.** The import writes through the Zotero app on this machine, so each PDF lies in
Zotero's own storage folder: it needs Zotero open and master's "Always Allow" once (skill
`zotero-read`, "Writing through the Zotero app"). No key of zotero.org is used, and no agent
reads or copies the key Zotero gave. Zotero closed or writing not allowed ends the task
`--failed`, with the one line the script says for master.
