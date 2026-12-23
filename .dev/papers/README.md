# Papers

`cortex-papers`, the papers service beside the hub. It holds what the read space needs and the
hub must not know: Zotero's index, joined with the reads of the library project, and with the papers'
notes, the venue watch record and the anchors of the upkeep folder; and the Console's jobs, master's decisions on their
previews, and the candidate papers the searches and the mail check found. The hub passes every
request under `/v1/papers` on to it, unread; scripts call it directly.

| | |
|---|---|
| Module | `cortexpapers` (Go 1.27.4; `modernc.org/sqlite` v1.63.0, the hub's, from the module cache) |
| Binary | `.dev/bin/cortex-papers`, from `go build -buildvcs=false -o <out> ./cmd/cortex-papers` |
| Address | `http://127.0.0.1:46601` |
| Service | `cortex-hub-papers` (`cortex service install`) |
| Store | `.dev/var/papers/papers.json`: the last whole read of Zotero. `.dev/var/papers/marks.json`: master's mark on each paper that has no note in the vault. `.dev/var/papers/papers.db`: the jobs, the decisions, the candidates and their runs, an import's rows, the matching forms, and the lines the hub has not taken |
| Reads | Zotero's local API (never its files, never a write), the reads folder, the upkeep folder, and the hub |
| Writes | Its own store; lines for a project's coordinator through the hub (`POST /v1/projects/{id}/coordinator/line`); and, on master's press alone, one line of a paper's note in the vault: `status`, `rate` or `interesting_rate` ("The vault's notes") |
| Tests | `go test ./...` from `.dev/papers`, with `GOFLAGS=-mod=mod GOPROXY=off`; the real hub's tests run the build `HUB_BIN` names (below) |

**State.** Built and tested: the index, the jobs and the candidates, their routes, the guards and
the stream, and the lines that tell a project's coordinator, against a stand-in hub and against
the hub itself (`internal/engine/real_test.go`). Elsewhere: the unit and its script
(`.dev/service`), the hub's forwarding of `/v1/papers` and its coordinator (`engine/`), the page's
read views (`ui/src/read`), and the agents' side (`console.py`, the skills). Until the unit is
installed, nothing runs the service.

**Next to the service this one came from** (`cortex-papers` of the workspace before, port 8945):
the coordinator of a project stands where its read leader stood, told by one line through the
hub and no request; no job repeats; who holds a job is the name that last took it, with no word
of presence; the index joins Zotero with the reads of the library project, and takes from the vault's notes only
what master says there: `status`, `rate`, `interesting_rate`.
It opens a store the earlier service wrote (below).

## Commands

| Need | Command |
|---|---|
| Run it | `cortex-papers serve` (the flags below) |
| Print its version | `cortex-papers version` |
| Test it | `go test ./...` from `.dev/papers` |
| Test it against the hub | `HUB_BIN=<build> go test ./internal/engine/` (unset or `none`, the real hub's tests are skipped) |

| Flag of `serve` | Default | Means |
|---|---|---|
| `--addr` | `127.0.0.1:46601` | Where it listens: this machine only. Port 0 picks a free one; the first log line names it |
| `--var` | `.dev/var/papers` | Its own folder |
| `--zotero-api` | `http://127.0.0.1:23119/api/users/0` | Zotero's local API, on this machine only. Empty: no Zotero (state `off`) |
| `--every` | `60s` | How often the two folders are read and Zotero's version looked at |
| `--exclude` | `00-project,00-test,00-waitlist` | Zotero collection paths left out with their subtrees |
| `--papers-dir` | `01-projects/library/openspec/papers` of the workspace | The reads folder: the merged reads of the library project, one `<citekey>.md` per paper. Empty: no reads |
| `--upkeep-dir` | `00-brain/02-papers` of the workspace | The upkeep folder: the papers' notes, and `anchors/` and `library/venue-watch.json`, where the upkeep's scripts keep them. Empty: none of them |
| `--engine` | `http://127.0.0.1:46600` | The hub, on this machine only (the projects, the lines to a coordinator). Empty: no jobs |

The defaults hang on where the binary lies: `.dev/bin/cortex-papers` gives `.dev/var/papers` and
the workspace above `.dev`. The log goes to standard error, one line per thing worth knowing
later (`serve`, a change of Zotero's state with its reason, why a line waits or was let go, a
store of the earlier service brought up, a problem of the jobs' round, `stopped`).

## Routes

Every answer is JSON, save the stream. A refusal is `{"error": {"code", "message"}}`, as the
hub's. Every answer carries the service's version in `X-Papers-Version`.

| Request | Answers |
|---|---|
| `GET /v1/papers` | The state: `folder` (the reads folder's full path), `upkeep` (the upkeep folder's), `reads` (how many reads name a paper), `unkeyed` (reads that name none, up to 50), `state`, `version`, `read_at`, `checked_at`, `items`, `collections`, `excluded`, `problem` |
| `GET /v1/papers/collections` | Every collection by path, with its `parent`, its own papers (`items`) and its subtree's (`total`) |
| `GET /v1/papers/items?collection=&q=` | The papers, newest added first. A collection holds its descendants' papers; `q` matches title, citekey, venue, year or an author, ignoring case. An unknown or excluded collection is 404 |
| `GET /v1/papers/items/{key}` | One paper; 404 for a key outside the index |
| `POST /v1/papers/items/{key}/status {status \| rate \| interesting_rate, was?}` | Master's press on a paper: one of `status` (`no read`, `reading`, `finished`), `rate` and `interesting_rate` (0 to 10). Written into the paper's note, or kept while it has none. Answers the paper. `was` is the value the page showed, as text: 409 `changed` when it is another now. 409 `conflict` when the note does not have the template's block or two notes name the paper; 400 for another word or number, 404 for a key outside the index, 503 when the vault cannot be read or written, or the kept marks could not be read at the start. A refusal wrote nothing |
| `POST /v1/papers/refresh` | Reads the two folders, then Zotero whole, and answers the state after it. A failed look answers 200 with its state and problem. The body is empty or `{}` |
| `GET /v1/papers/stream` | Server-sent events: `hello {version}`, then `papers.changed` with the state, `job.changed` with the job, `candidate.changed {project, batch}`; `: ping` every 15 s |

A paper is Zotero's item (`key`, `citekey`, `type`, `title`, `authors`, `year`, `date`, `venue`,
`doi`, `arxiv`, `url`, `collections`, `added`, `modified`, `version`), its PDF's attachment key
(`pdf`, for `zotero://open-pdf/library/items/<pdf>`; empty when it has none), `reads` (how many
reads name it), `read` (the first of them by name, or null), `watch` (its venue watch row, or
null), `vault_note` (its note in the vault, `{path, problem, project_url}`, or null) and what master said of it:
`status` (`no read`, `reading` or `finished`), `rate` and `interesting_rate` (0 to 10, 0 for none).

**Guards.** A request whose `Host` is not a loopback address is refused (421), and one whose
`Origin` is not an `http` page of a loopback host (403): a web page that makes its name resolve to
127.0.0.1 cannot reach the service. A body is at most 8 MiB (413), JSON, one object, and a field
the route does not take is refused by its name (400). Another method of a route is 405 with
`Allow`; a path of no route is 404.

## What it knows

- **Zotero.** It reads collections, top items and attachments through the local API: at start,
  on a refresh, and when the check every `--every` sees a new library version. A version that
  moves during a read starts the read again, once. A failed request, a page that does not add
  up, a collection row it cannot read, or a listing with no readable row fails the whole read,
  and the last whole read stays. Item and attachment rows it cannot read are left out and
  counted in `problem` (the live state names up to ten of their keys). A paper's `pdf` is its
  first PDF attachment by `dateAdded`, then key. The state is `ok` after a look that read,
  `stale` after a failed one with a saved read, `none` after a failed one without, and `off` with
  no `--zotero-api`; before the first look ends, `problem` says the look is pending.
- **Reads.** The top-level `*.md` files of the reads folder, read at start, on a refresh and
  every `--every`, also while Zotero is off; a read is read again only when its name, size or
  time changed. A read's paper is `item_key` in its leading frontmatter, the paper's key in
  Zotero. `read.path` is its name in the reads folder (`<citekey>.md`; in the project it is
  `openspec/papers/<path>`) and `read.citekey` its `citekey`. It carries `core_components` (the
  text under `## Core components`), `contents` (`filled` when `## Contents` holds text, `empty`
  when it holds none, `bad` when the three sections `## Core components`, `## Contents`,
  `## Paper state` are not each there once in that order), and of `## Paper state` the lines
  `> ai_score::`, `> code_url::` and `> project_url::` of its block, or `- ai_score:` and
  `- code_url:` in a read of the old form, which has no `project_url` (`None` is no link, `""`).
  A read over 2 MiB, or one that cannot be read, is counted in `problem` (up to 20 names). Folders, links and hidden names are passed over.
  Neither folder is read through a link; one that is not there is said in `problem`, and read
  once it is.
- **The venue watch.** `library/venue-watch.json` of the upkeep folder, keyed by Zotero key: each paper's `state`,
  `venue`, `year` (number or text, as written), `source`, `found_at`, `gone`. Rows it cannot read
  are left out and named in `problem` (up to five). A record it cannot read keeps its last good
  read.
- **The vault's notes.** The top-level `*.md` files of the upkeep folder whose frontmatter names a paper
  (`zotero_item_key`), looked at with the folders and before every press. Of a note the service
  reads three lines of the region `paper_state`, `> status::`, `> rate::` and `> interesting_rate::`:
  what master says of the paper, in Obsidian or here. It reads `> project_url::` too, given as
  `vault_note.project_url` in the form of `read.code_url` (`""` for `None`); a note made before
  the template held that line has the five others, and its `project_url` is `""`. The note is
  the truth. Master's press on the page writes that one line, as Obsidian's status widget does,
  and leaves every other byte, a block of five lines or of six: the note is read again for it,
  and replaced in one step only while it is still the text that was read. A note whose region
  does not hold the lines `status`, `rate`, `interesting_rate`, `ai_score` and `code_url` once
  each (and `project_url` at most once), whose `status` is another word, or that shares its
  paper with a second note is never written; `vault_note.problem`
  and `problem` say why. No agent and no script presses.
- **Marks kept until there is a note.** `marks.json` of the store, `{<Zotero key>: {status, rate,
  interesting_rate, at}}`: what master said of a paper that has no note. Once the note is there and
  was left alone for 30 s, the mark is written into it and let go, so this happens once. A line
  master already set in the note stands. A mark that cannot be written stays, and `problem` says why.
  A paper master said nothing of has no row, and a paper that left Zotero keeps its row. A file that
  cannot be read is said in `problem` and never written over.
- **Anchors.** The `*.md` files of the upkeep folder's `anchors/` whose frontmatter names them (`name`,
  `description`, folded or literal). One with no usable or a repeated name is named in
  `problem`; one with no frontmatter is passed over. They are no reads. The jobs offer them to a
  search.
- **`papers.changed`** is sent when Zotero's state, version or problem changes, when a read finds
  other papers, collections or PDFs, when a read, a note's lines, the watch record or an anchor
  changed, and when master marked a paper. A new read time alone sends nothing.

## The Console's jobs

A job is a task of the library's upkeep, started by master in the Console (an import from the
candidates), or made by the coordinator's side for a task master asked for in its session. The
project routes take a project the hub lists with its folder there: 404 for any other, 503 while
the hub does not answer.

| Request | Answers |
|---|---|
| `GET /v1/papers/job-kinds` | The eight kinds: `kind`, `title`, `words` (what its agent does, naming the skill), `finds` (it files candidates), `from_card` (started in the Console), `fields` (`name`, `label`, `type`, `options`, `required`) |
| `POST /v1/papers/projects/{p}/jobs {kind, input, agent?}` | 201 the job, `asked`. Master's (no `agent`): the project's coordinator is told by one line. With `agent` (`<p>/<name>`; refused with an `Origin`, 403) it is the coordinator's side that makes it, and no line is told. 400 for an unknown kind, an input its kind refuses, or an import (it starts from the candidates) |
| `POST /v1/papers/projects/{p}/look {agent}` | The coordinator's look (`agent` is `<p>/coordinator`; refused with an `Origin`): `{jobs, lines}`, the open jobs newest first and the lines that waited for a coordinator, oldest first. Those lines are taken by it: the hub is not asked to carry them again |
| `GET /v1/papers/projects/{p}/jobs?state=` | The jobs, newest first; `state` one state, or `open` for those asked, running or waiting |
| `GET /v1/papers/jobs/{id}` | One job; 404 for a number it does not hold, or no number |
| `POST /v1/papers/jobs/{id}/preview {decision, rows, stamp}` | Master's decision on a waiting preview: `approved` with the ticked row ids, or `dropped` with none. Only the ticked rows stay, the job runs on, and the coordinator is told. 409 `changed` when the stamp is not the preview's now |
| `POST /v1/papers/jobs/{id}/stop` | Stops an asked, running or waiting job (the body is empty or `{}`); the coordinator is told. 409 for an ended one |
| `POST /v1/papers/jobs/{id}/work {agent, …}` | An agent's call on the job (below). Refused (403) with an `Origin`: it is for scripts |
| `GET /v1/papers/projects/{p}/needs` | The job rows of the page's inbox, `{needs: [{kind, project, ident, job, title, since}], count}` (below) |

| Kind | Title | Input |
|---|---|---|
| `search` | Search for papers | `{guidance?, anchors?}`: a guidance or at least one anchor. Files candidates |
| `gmail_check` | Check Gmail subscriptions | `{}`. Files candidates |
| `venue_watch` | Check watched venues | `{papers?}`: none means every watched paper |
| `venue_state` | Set venue watch state | `{papers, state}`: `watch`, `ignored` or `report` |
| `venue_resolve` · `venue_undo` | Resolve venues · Undo venue resolution | `{papers}` |
| `sync` | Sync the library | `{collections?, notes?}`: pages of the collections, and for notes `missing` (the papers that have no note are named; none is made) or `rename`; one at least |
| `import` | Import candidates | `{candidates, collection}`, made by the candidates' import |

A text holds at most 64 KiB. A paper is named by its Zotero key: one the library does not hold
is refused while the library is current (`state` `ok`), and taken otherwise. An anchor is named
as the upkeep folder's anchors name it; a refusal names those it knows.

A job is `id`, `project`, `kind`, `input`, `state` (`asked`, `running`, `waiting`, `done`,
`failed`, `stopped`), `line` (its progress), `preview` (`[{id, text, link?}]`), `stamp` (while
waiting: the SHA-256 of the job, the preview's revision and its rows), `report` (`{text, links:
[{label, url}], failed: [text]}` or null), `told` (when a line of it last reached the
coordinator; empty while one waits, and for a job the coordinator's side made), `agent` (the last
agent that changed it, or the one that made it), `holder` (the agent that last took it), `held_at`,
`started_at`, `ended_at`, `created_at`, `updated_at`.

**No job repeats.** A task that should come again is asked again, in the Console or in the
coordinator's session.

**Agents.** An agent is named `<project>/<name>`: the name the coordinator gave it when it
started it, in lower case letters, digits, dots, hyphens and underscores (`library/j-12` for the
agent of job 12). The coordinator itself is `<project>/coordinator`. The service keeps no list of
agents and asks no one whether one is still there.

## An agent's work on a job

`POST /v1/papers/jobs/{id}/work {agent, state?, takeover?, line?, preview?, report?, batch?, imported?}`.
`agent` is an agent of the job's project. A field it does not take, or a value of the wrong type,
is refused in plain words that name it (`batch.candidates[1].year must be an integer or null`).
It answers the job with `next` (what the caller does next), `decision` (master's standing
decision while the caller is to act on it: `{id, decision, rows, preview, acted, at}`), and for a
finder's batch or an import its own fields.

- **Who holds a job** is the name that last took it. An asked job is taken by any agent of its
  project with `state: running`. A running job is its holder's: another agent is refused, named
  the holder, unless it takes the job with `state: running` and `takeover: true`. Takeover is the
  coordinator's word that the holder is gone: the coordinator sees its agents' terminals, the
  service does not, so it says so in the task it starts the next agent with.
- **The holder** sends `line` (at most 4,096 bytes) for its progress, `state: waiting` with a
  `preview` (1 to 2,000 rows of distinct ids, a row's text at most 2,000 bytes and link 2,048, at
  most 256 KiB) before any write, and ends with `done` or `failed` and a `report` whose text is
  not blank (at most 256 KiB).
- **A decision** is shown to the holder at its next call. A new preview sent before the holder
  was shown the last decision is refused once (409) with that decision in `error.decision`;
  sent again as it is, it is taken. A dropped preview leaves the holder to end with its report.
  An agent that takes over after an approval is told to check what was already written.
- **A stopped job** takes one report of what was written (a `report` and no `state`), from its
  holder, or from the coordinator in its place. A job stopped before any agent took it owes none.
- **The coordinator** looks at a job (`agent` alone), ends it `failed` with a report (no agent
  could be started, or its agent is gone and none follows), and gives a stop report for a job
  that had a holder. It does not run a job.
- **A finder's batch** (`search`, `gmail_check`): `batch {queries?, candidates, done?}` with
  `line?` alone, from the holder while the job runs; at most 500 rows a call. It answers
  `batch {id, filed, given, filed_rows, known, in_library, merged}` for the whole run so far.
  `done: true` files the run; a run that ends unfiled is filed, partial unless it ended `done`.
- **An import's receipts**: `imported [{candidate, key}]` with `line?` alone, from the holder
  while the job runs or a later preview waits; each row master ticked in an approval of
  the job, with its eight-character Zotero key. Its take and its looks answer `candidates`, the
  rows as they were when master asked for the import.

## Candidates

| Request | Answers |
|---|---|
| `GET /v1/papers/projects/{p}/candidate-batches?limit=&before=` | `{library, batches}`, newest first: each run with `id`, `job`, `kind`, `at`, `filed`, `partial`, `queries`, `counts {rows, new, dropped, imported, in_library, importing}`, `given`, `known`, `merged`. A run filed with no row is not listed |
| `GET /v1/papers/candidate-batches/{id}?state=&q=` | The run with its `candidates` in the order they were filed; the counts are the whole run's |
| `GET /v1/papers/projects/{p}/candidates?q=&state=&limit=&before=` | `{library, candidates}`, newest first, each with its `batch` |
| `PATCH /v1/papers/projects/{p}/candidates {ids, state}` | Drops (`dropped`) or restores (`new`) up to 2,000 candidates, all or none: 409 names each one imported, held by an import, or of another project |
| `POST /v1/papers/projects/{p}/candidates/import {ids, collection}` | 201 an `import` job for up to 500 candidates into a Zotero collection key, which holds them until it writes them or ends; the coordinator is told. 409 names each one dropped, imported or held |

`library` is `current` while the index's last look read Zotero, else `unknown`. A candidate is
its row (`title`, `authors`, `year`, `venue`, `doi`, `arxiv_id`, `url`, `pdf_url`, `abstract`,
`relevance`, `why`, `sources`) with `id`, `state` (`new`, `dropped`, `imported`, or `in_library`
when the library holds it), `key` (its Zotero key once imported), `library_key`, `import_job`,
`variants` (up to 20 other identities its run gave it) and `also` (up to 20 later runs that found
it again). Lists take `limit` 1 to 200 (100 when not given) and `before` an id; `q` matches
titles (variants and rediscoveries too), authors or venue, ignoring case.

**Matching.** A DOI is matched without its prefix and case, an arXiv id without its version
(from `arxiv_id`, the URL or an arXiv DOI), a title by its case-folded words. A shared DOI wins
over a shared arXiv id, which wins over a shared title; a title of fewer than three words does
not match where two DOIs or two arXiv ids disagree. Within a run, rows of one paper merge; a
paper of an earlier run is not filed again but noted in its `also`, and keeps its state.

## The needs

`GET /v1/papers/projects/{p}/needs` answers the job rows of the page's inbox; the service sends
none by Notify.

| Kind | Stands while | `ident` |
|---|---|---|
| `job_waiting` | A preview waits for master's decision | `job:<id>:<preview's revision>` |
| `job_failed` | A job failed, for seven days, or until a newer job of its kind ends `done` | `job:<id>` |
| `job_untold` | A line of the job has waited for the coordinator for more than 15 s: none is named for the project, or the hub or Orca did not take the line | `job:<id>:line:<the line's number>` |

`title` is the job's kind and the first words of its input; `since` is when the need arose (the
preview, the failure, the line).

## Telling the coordinator

A job master starts, a decision on its preview, and its stop are each told to the project's
coordinator by one line, which the hub sends to the terminal the coordinator named and wakes
through Orca (`POST /v1/projects/{id}/coordinator/line {line}`):

```
Console job <id> · <kind's title>: <first words of its input> · <what happened>
```

where what happened is `asked`, `preview approved, <n> rows` (`1 row` for one), `preview dropped` or `stopped`.
The line is kept in `papers.db` in the same transaction as the change and sent at once. While
the hub does not take it, it is sent again: after ten seconds, then each time after twice as
long, up to five minutes, and at once when a new line is told; always in the order told. The hub
answers 409 while no coordinator is named for the project, and 502 when Orca did not take the
line: both keep it. Nothing is lost while no coordinator is reached: the job stays `asked` with
`told` empty, and after 15 s it is a `job_untold` need. A coordinator that starts later gets what
waited, by its look (which takes the lines, so that none comes twice) or through the hub once it
has named its terminal. A line the hub refuses for good (its project is gone) is let go with a
line in the log.

## A store of the earlier service

`papers.db` says its shape in `user_version`: 2 is this service's. A store with none is new, or
the earlier service's: its tables are kept as they lie and brought up once, in one transaction.
Every job, decision, candidate and run stays. Its repeats are ended (`repeat_days` and `next_at`
emptied, the index of due jobs dropped); the four columns that held them (`repeat_days`,
`next_at`, `since`, `parent`) stay in the table and are never read. Each request it had not sent
becomes the line of the same change (`Console job <id> · <its title>`). A store a newer service
wrote is not opened. To move the earlier store, stop its service, copy `papers.db` (with
`papers.db-wal` and `papers.db-shm` when they are there) and `papers.json` into `.dev/var/papers`,
and start this one.

## The hub client

`internal/engine` is the service's one way to the hub: the projects it lists, with whether each
folder is there, and one line for a project's coordinator. `Teller` keeps what the hub has not
taken in an outbox and sends it as said above. The jobs use it.

**Against the hub itself.** `internal/engine/real_test.go` starts a build of the hub, the one
`HUB_BIN` names, on a free port of this machine, with a store, a workspace and an empty settings
folder of the test's own, no papers service named (`--papers ""`), and a script that stands in
for Orca and records what it is called with. It never speaks to this machine's hub or services
(46600, 46601, 46500, 46400, 8931-8945) and never runs Orca. With `HUB_BIN` unset or `none` it is
skipped, so the live build `.dev/bin/hub` is never started by a test.

| Test | Shows |
|---|---|
| `TestRealHubCarriesAJobsLinesToTheCoordinator` | With no coordinator named the hub takes no line and Orca is not called; once the coordinator names its terminal, each job's lines go to that terminal through Orca's command, in the order told; a line Orca refuses is kept and goes when Orca takes it; lines the coordinator took by its look do not go through Orca |
| `TestRealHubAwayAndProjectGone` | While the hub is stopped a new job is refused and a stop is kept; it goes once the hub is back on its address, to the coordinator the hub kept across the restart. A project whose folder is gone answers not found, and a line that waited for it is let go once the hub has forgotten it |

## Layout

| Folder | Holds |
|---|---|
| `cmd/cortex-papers` | `serve` and `version` |
| `internal/zotero` | The local API's reader, and an item mapped to a paper |
| `internal/index` | The index: the looks at Zotero, the saved read, the reads, the watch, the anchors |
| `internal/jobs` | The jobs, their kinds, decisions and needs, the agents' work, the lines for the coordinator, and `papers.db` with its bringing up |
| `internal/candidates` | The candidates: runs, matching and merging, the library match, drops, an import's hold and receipts |
| `internal/strict` | An agent's call read field by field, its refusals in plain words |
| `internal/api` | The routes, the guards, the stream |
| `internal/engine` | The hub client and the lines' outbox; `enginetest`, a stand-in hub for the tests; `real_test.go`, the tests against the hub itself |
| `internal/events` | The changes, handed to each listener of the stream |
| `internal/fail`, `internal/runlog` | The refusal every package answers; the log's lines |

A holder is a name and nothing more; a line to the coordinator is the hub's to carry; a project
is one the hub lists.
