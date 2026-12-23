---
description: The scripts of read work and how they are run: the parse of a PDF, the frame and the check of a paper's read, the math index and the check of a math chapter, the merge to the vault with its dry run and its record, the save of a source master sends, and the works of a paper's survey added to Zotero through the Zotero app on this machine; their one environment, their places and their tests.
---

# read-tools

The scripts lie beside this file, in
`~/.cortex/.dev/harness/read/skill/read-tools/scripts/`. Below, `$PY` is
`~/.cortex/.uv/envs/read/bin/python -s` and `$S` is that scripts folder. A reader
runs them from its worktree; the coordinator runs the merge to the vault from the project's main
checkout; a job's agent runs the upkeep's scripts from the project's folder, and writes its
working files outside it.

## The environment

Made once, with the workspace's own uv. Run again, the lines change nothing:

    source ~/.cortex/.uv/env
    uv venv ~/.cortex/.uv/envs/read --python 3.12 --allow-existing
    uv pip install --python ~/.cortex/.uv/envs/read pymupdf==2.2 pyzotero==1.18.0 pytest==9.2.0

The versions are the ones the tests passed with. `parse_pdf.py` imports PyMuPDF as `fitz`, which
PyMuPDF 2.2 warns will be removed; a newer PyMuPDF is taken only with that import changed.

## The places

`scripts/paths.py` names every place the scripts use, and no other file does. It finds the
workspace from its own place.

| Name | Place |
|---|---|
| `PROJECT` | the project's main checkout, `01-projects/library` |
| `READS`, `CHAPTERS`, `LESSONS` | `openspec/papers`, `openspec/math`, `openspec/learn`, named from a checkout's top: the main checkout's or a worktree's |
| `RECORD` | `vault-merged.json` at the main checkout's top: what the merge to the vault last wrote |
| `VAULT` | the vault, `00-brain` |
| `PAPERS`, `MATH`, `LEARN`, `ARCHIVES` | the vault's `02-papers`, `05-math`, `04-learn`, `04-archives` |
| `TOPICS` | the vault's `05-math/topics.md` |
| `TRASH` | the vault's `.trash`, where the merge puts a file whose doc left the project |
| `PARSE_CACHE` | `~/.cortex/.dev/var/read/parses`: a PDF's text, outside the vault and the project |
| `ZOTERO_DATA` | Zotero's data, `.zotero` |
| `ZOTERO_APP` | the Zotero app on this machine, its local API at `http://127.0.0.1:23119/api`, through which the scripts write to Zotero |
| `ZOTERO_WRITE_KEY` | `~/.config/zotero-mcp/config.json`, where the workspace's Zotero MCP server keeps the key Zotero gave on master's "Always Allow": read there, never copied or printed |
| `SETTINGS` | `.settings/env`; read by name, never printed |
| `OBSIDIAN` | Obsidian's list of vaults; `vault_id()` names a vault by its id from it |

- **A checkout is found from where a script runs** or from the file it is given: the nearest
  folder above that holds `openspec/`. `--project` names another.
- **The math folder** is the vault's `05-math`; `--math` (`--math-dir` for the math scripts)
  names another. The math index also reads the chapters of the checkout, `openspec/math`, and
  names each by the place it takes in the vault, `05-math/<category>/<Chapter>.md`. A chapter
  the checkout holds stands for the vault's chapter of the same name.
- A key is read from the settings file by its name, and no script prints one. Master fills
  them; an agent never reads or copies their values.
- **Obsidian is told a vault by its id**, from its list of vaults, never by the folder's name,
  which another vault may share (`00-brain`).

## A read

| Command | Does | Fails when |
|---|---|---|
| `$PY $S/parse_pdf.py <pdf> --cache ~/.cortex/.dev/var/read/parses/<citekey>/parsed_output.json --quiet` | The PDF's text, page by page, into the parse cache; a cache of this same PDF is kept | the PDF cannot be opened |
| `$PY $S/extract-images.py <pdf> <dir>` | The PDF's figures into a temporary folder, to look at | |
| `$PY $S/math_index.py --lines` | The chapters and the topics as lines: the vault's, and the chapters of the checkout it is run from | |
| `$PY $S/write_read.py new --citekey <citekey> --key <KEY> --att-key <ATTKEY> --pages <n> --title "<title>"` | Writes the frame of the read, `openspec/papers/<citekey>.md`, in the worktree it is run from: the frontmatter, the title and the empty sections, with no project page's line, and `## Paper state` as the template's block with its values `no read`, `0`, `0`, `0`, `None`, `None`. Answers `made` or `there` (a read that stands is left as it is), the `file` and the `item` | it is run outside a worktree, or in the main checkout; a key holds a space |
| `$PY $S/check_read.py openspec/papers/<citekey>.md` | Checks the read's file: its format (rule `paper-note`), the project page's line when there is one (one HTTP(S) link, once, between the title and `## Core components`, not the code link, and no page of GitHub's or GitLab's repositories, of arXiv or of a DOI's address), the Contents skeleton, with the `- Why:` line and the `- From:` chain under every innovation and no `- Inspired by` point left under Motivation (warnings), the page links against the attachment and its pages, the math links against the index, and the paper state: the template's block, with master's `status`, `rate` and `interesting_rate` at the template's values (an error for any other) and `project_url` the project page's link or `None` when the read holds no such line (an error that names both when they disagree), or the old two lines (a warning that names the block). Prints errors and warnings, each with the file's line | an error stands (exit 1); the file cannot be read (exit 2) |

- **`item`** in a script's answer is what the hub's `review` takes: the file's path from the
  worktree's top.
- **The read's file is written by its reader,** by hand, into the frame. The scripts change
  nothing in it after `new`.
- **The project page's line,** `Project page: <link>`, is the one line the reader may write
  between the title and `## Core components`, and only for a paper that has such a page. The
  check names a wrong one as it names a wrong `code_url`. The block's `project_url` holds the
  same link, or `None` when there is no such line.
- **The paper state** is the block of the note's region `paper_state` in the vault's template,
  character for character: `%%`, then `> status:: no read`, `> rate:: 0`,
  `> interesting_rate:: 0`, `> ai_score:: <0 to 10>`, `> code_url:: <the link, or None>`,
  `> project_url:: <the link, or None>`, then `%%`. Master's three fields keep the template's
  values in a read; the reader fills in the last three. These two `%%` lines are the only ones a read holds.

## A math chapter

| Command | Does | Fails when |
|---|---|---|
| `$PY $S/math_chapter.py check openspec/math/<category>/<Chapter>.md` | Checks the chapter's file: its name, its category (its folder), its scope, aliases and sources, its body and its links. Answers the `item`, the `place` it takes in the vault, the `errors`, and `moves` | an error stands (exit 1); the file is no chapter of a checkout (exit 2) |

`moves` names the place where the vault holds a chapter of this name, when that is another
place: the merge to the vault moves it, unless master edited it there.

## The merge to the vault

Only the coordinator runs it, on master's word, from the project's main checkout:

    cd ~/.cortex/01-projects/library
    $PY $S/vault_merge.py plan  [<doc> ...]
    $PY $S/vault_merge.py merge [<doc> ...]

A `<doc>` is a path from the project's `openspec/`: `papers/<citekey>.md`,
`math/<category>/<Chapter>.md`, `learn/<topic>/<file>`, or a folder, which stands for
everything in it (`learn/<topic>`, `math`, `papers`). With no `<doc>`, everything finished: every
doc of the main checkout.

| Command | Does |
|---|---|
| `plan` | The dry run. It writes nothing. It lists what a merge would write, what it would stop on, and what cannot be merged: everything that is finished and not in the vault yet |
| `merge` | Writes what the plan lists, records it in `vault-merged.json`, and commits that file alone (`Record the merge to the vault`) |
| `forget <doc> ...` | Drops the record of these docs, on master's word: they count as never merged. A file that stands in the vault at their place is still never written over |

Each doc gets one line with its state:

| State | Means | The merge |
|---|---|---|
| `new`, `changed` | Never merged, or changed in the project since the last merge | writes it |
| `merged` | The vault holds it; the project has nothing newer | does nothing |
| `edited` | The vault's file is master's: master edited, removed or moved it since the last merge, or a file stands there that the script never wrote | stops on it, and goes on with the others |
| `failed` | It cannot be merged: the plugin made no note, the read no longer passes its check, a note's regions are broken | leaves it, and says why |
| `gone` | The record knows the doc, and the project no longer holds it | moves the vault's file to the vault's `.trash` while it is still what the script wrote; a note stays as it is |

- **A paper's read** goes into its note, found by `zotero_item_key`: the regions
  `core_components` and `contents`, and the lines `ai_score`, `code_url` and `project_url` of
  `paper_state`, taken from the read's block, or from its old two lines and its project page's
  line in a read approved before the block. A note whose block has no `project_url` line yet,
  as a note made before the template held it, gets the line after `code_url`; the doc's line
  then names `project_url` among the parts written.
  The note has no region for the project page: when the read holds one, the region
  `core_components` opens with the line `Project page: <link>` and an empty line. The dry run
  and the merge name it on the doc's line, `project page: <link>`, when they write that region.
  A part is written only while it is blank or still what the script last wrote there. A part
  master changed is master's for good; the line names it after `stayed master's:`. The note's
  `status`, `rate`, `interesting_rate`, highlights and `review` region are never touched. The
  topics the read proposes are filed in `05-math/topics.md`, once per paper: a topic master
  deleted there is not filed again.
- **A missing note** is made by the plugin Obsidian Zotero Integration, with its format
  `Aokiji`, through Obsidian's command line. Obsidian must run with the vault open. The dry run
  says `no note yet`.
- **A math chapter and a lesson's docs** are written as whole files, at the same place under
  `05-math` and `04-learn`. A chapter that moved to another category in the project moves in the
  vault too: its old file goes to the `.trash` once its new place is written. Two chapters of
  one name are never left in the vault: where master's own chapter of that name stands
  elsewhere, the merge stops on the chapter.
- **How the script decides "master edited":** the record holds, for each file it wrote, the hash
  of what it wrote. A vault file whose hash is no longer that one was edited by master. A file
  that is gone was removed or moved by master. A file the record does not know is master's,
  unless it is empty or already holds exactly what the merge would write.
- **Boxes.** In an `index.md` of a lesson the hashes are taken with every box unticked, so a box
  master ticked is no edit. A newer `index.md` is written with every box as the vault has it; a
  line is known by what it links, and a line new to the vault is unticked.
- **The ways out of `edited`,** which the coordinator tells master. To keep master's edit: it
  is brought into the project by a worktree; once the two agree, the next merge records it. To
  take the project's doc: master removes or renames the file in the vault, then
  `forget <doc>` and `merge <doc>`.
- **The script refuses to run** from a worktree, or while the main checkout holds uncommitted
  changes under `openspec/`.

## Writing to Zotero

The scripts that write an item with its PDF, `import_candidates.py` and `survey_add.py`, write
through the Zotero app on this machine (`zotero_local.py`): the PDF lies in Zotero's own storage
folder, as a PDF master adds in the app, and no online storage of zotero.org is used. They need
Zotero open and master's "Always Allow" once, given to the workspace's Zotero MCP server, whose
key they read (`ZOTERO_WRITE_KEY`). Their dry run and their preview answer first `write`:
`allowed`, or one line of what master must do; a write without that right stops with that line
before it fetches anything. The skill `zotero-read`, "Writing through the Zotero app", says each
line. `zotero_api.py` writes through Zotero's web API and is not used for them.

## A source master sends

| Command | Does |
|---|---|
| `$PY $S/import_candidates.py --candidates <rows.json> --collection 04-archives --preview`, then `--apply --plan <preview>` | Saves the one source master sends for a lesson in Zotero's collection `04-archives`, with its PDF. The skill `zotero-read` says each step |

## The works of a paper's survey

| Command | Does | Fails when |
|---|---|---|
| `$PY $S/survey_add.py <works.json>` | The dry run. It writes nothing to Zotero and answers `write` (`allowed`, or what master must do) and three lists for the works a reader's survey used: `in_zotero` (the library holds the work, with its key), `would_add` (with where its PDF comes from) and `not_added` (no PDF found, or a row that names no use) | Zotero is not running or cannot be read, or has no one collection `00-waitlist` (exit 1) |
| `$PY $S/survey_add.py <works.json> --add` | Adds the works Zotero does not hold to its collection `00-waitlist`, each together with its PDF, stored in Zotero's storage folder, and answers their keys in `added`. The PDF is got first; a work with none is not added. It looks at the library again right before each write, under one lock of this machine, and at each new item after it. A work that is there is left as it is. The skill `zotero-read` says each step | the same, and writing is not allowed (exit 1, before anything is fetched); a write that failed is in `not_added` with `failed` and Zotero's words, its new item removed again (exit 1) |

## The library's upkeep

These scripts serve the jobs of the Console (rule `flow`, "Upkeep"). A job's agent runs them as
the skill of the job's kind says, with the skill `console` around it; each write to Zotero or
the vault is made only for the rows master approved in the job's preview.

| Script | Kind | Skill |
|---|---|---|
| `research-readlist-semantic-scholar.py`; the rows' shape in `candidates.py` | `search` | `search-paper` |
| `fetch_scholar_alerts.py`, `google_scholar_readlist_extract.py` | `gmail_check` | `gmail-check` |
| `venue_watch.py`, `resolve_arxiv_venues.py` | `venue_watch`, `venue_state`, `venue_resolve`, `venue_undo` | `venue` |
| `s2_limiter.py` | the search's and the venues' calls of Semantic Scholar, paced together | |
| `sync-zotero-collections-to-obsidian.py`, `rename_notes.py`, with `render-note-path-template.py` | `sync` | `sync` |
| `import_candidates.py` | `import` | `import-candidates` |
| `zotero_upkeep.py`, with `publication.py` | no job: asked for in words, decided in the chat | `zotero-upkeep` |

Their places are the vault's (`paths.py`): the anchors in `02-papers/anchors`, and in
`02-papers/library` the collections' pages, the venue watch's record (`venue-watch.json`), the
results of the venue resolutions (`venue-resolve/`), the records of the Zotero upkeep
(`zotero-upkeep/`) and the mail check's watermark
(`scholar-alerts/state.json`). The mail check reads `.settings/gmail.json` by name.

**Not in use:** `zotero_figure_links.py`, and `zotero_api.py`, which writes through Zotero's web
API. They are kept as they are, with their tests; no agent runs them.

## The note template

`template/Zotero.md` is the source of the vault's `template/Zotero.md`: the plugin's format
`Aokiji`, with the regions `core_components`, `contents` and `paper_state`. It still holds a
fourth region, `review`, which is no longer used: no script writes it.

## Their tests

    cd ~/.cortex/.dev/harness/read/skill/read-tools
    $PY -m pytest tests -q

Run them after any change to a script (`pytest.ini` puts this folder on the path). They use
temporary folders, git repositories of their own, a fake plugin and no network.
`tests/conftest.py` gives every test empty settings files and a list of vaults of its own, so no
test reads a value of `.settings`; the Zotero app's address is a port where nothing listens, and
the key's file is the test's own. A test that writes to Zotero starts the stand-in of Zotero's
local API in `tests/local_zotero.py`, which answers on a free port with a storage folder of its
own. The two comparisons with the plugin's own Nunjucks run with
node and `READ_SPACE_TEST_PLUGIN_BUNDLE` naming the plugin's `main.js`; without them they are
skipped.
