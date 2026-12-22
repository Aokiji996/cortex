---
description: One Console task from take to report, with console.py against the papers service: take the job, say its progress, preview every write and wait for master's decision, carry out only the rows master approved, file a finder's candidates or an import's receipts, and end with one report. Also the coordinator's commands: the lines that wait for it, and a job made from its session.
---

# console

A Console task is a job of the papers service (`cortex-papers`, the unit
`cortex-hub-papers`). Master starts it in the Console of the hub's page (Read, then
Console), or asks for it in the coordinator's session, and the coordinator makes the job
(`ask`, below). The papers service tells the coordinator of a job master started by one line,
which the hub sends to the coordinator's terminal:

```
Console job <n> · <the kind's title>: <first words of its input> · <what happened>
```

What happened is `asked`, `preview approved, <N> rows` (`1 row` for one), `preview dropped` or `stopped`. The
coordinator starts one agent for the job, in the folder of the project `library`
(`~/.cortex/01-projects/library`, its main checkout): no worktree, and no `take`
of the hub. It names the agent `j-<the job's number>` and tells it the job's number and its own
terminal. The job's kind names the skill that does the work; this skill is the task's life
around it.

| Kind | Title in the Console | Skill | Writes after master's decision |
|---|---|---|---|
| `search` | Search for papers | `search-paper` | nothing: files candidates |
| `gmail_check` | Check Gmail subscriptions | `gmail-check` | nothing: files candidates |
| `venue_watch` | Check watched venues | `venue` | nothing: the watch record is its script's |
| `venue_state` | Set venue watch state | `venue` | nothing: the watch record is its script's |
| `venue_resolve` | Resolve venues | `venue` | Zotero's Extra |
| `venue_undo` | Undo venue resolution | `venue` | Zotero's Extra |
| `sync` | Sync the library | `sync` | the collections' pages, the notes' names |
| `import` | Import candidates | `import-candidates` | Zotero: items and their PDFs |

**You are the job's agent.** The prompt that named this file gives your name (`j-12`), the job's
number and the coordinator's terminal. Your agent id is `library/<your name>` (`library/j-12`).
You write no file of the project and commit nothing there: the folder is only where you run.
Read the skill of the job's kind next, and the skill `read-tools` for its scripts.

## console.py

`scripts/console.py` beside this file, standard library only. Below, `$C` is
`~/.cortex/.uv/envs/read/bin/python -s <this skill's folder>/scripts/console.py`,
`<n>` the job's number and `<me>` your agent id (`library/j-12`). The service is
`CORTEX_PAPERS_URL`, else `http://127.0.0.1:46601`.

| Command | Does |
|---|---|
| `$C open --project <p>` | The project's open jobs (asked, running, waiting), newest first |
| `$C look --job <n> --agent <me>` | The job as it is: `next` (what you do next), `decision` (master's standing decision), an import's `candidates`. `--selected-out <file>` writes the row ids master approved (`[]` when none stands); `--candidates-out <file>` an import's rows, only the approved ones once an approval stands |
| `$C take --job <n> --agent <me>` | Takes the job (`running`). `--candidates-out <file>` as with `look`. `--over` takes a running job from the agent that holds it: only when the coordinator's prompt says that agent is gone |
| `$C line --job <n> --agent <me> --text "<line>"` | The job's progress, one line the Console shows |
| `$C preview --job <n> --agent <me> --rows <file>` | Sends the preview and waits for master (`waiting`). The rows are `[{id, text, link?}]`, the rows a script writes with `--rows-out`, or `import_candidates.py --preview`'s answer |
| `$C batch --job <n> --agent <me> --file <batch> [--done] [--line "<line>"]` | Files a finder's candidates, `{queries, candidates}` as the finders print them, 500 rows a call; `--done` files the run |
| `$C imported --job <n> --agent <me> --file <receipts>` | An import's receipts: `[{candidate, key}]`, or `import_candidates.py --apply`'s answer |
| `$C report --job <n> --agent <me> --text "<what happened>" [--failed] [--link LABEL=URL]… [--failure "<text>"]…` | Ends the job `done` (or `failed`) with its report. `--stopped`: the one report of a job master stopped, with no state |

The coordinator's own, with the project in place of a job:

| Command | Does |
|---|---|
| `$C kinds` | The eight kinds, each with its title, what its agent does and the fields of its input |
| `$C lines --project <p>` | The coordinator's look: `jobs`, the project's open jobs, and `lines`, the lines that waited for a coordinator, oldest first. The call takes those lines: they are not sent again |
| `$C ask --project <p> --kind <kind> [--input '<JSON object>' \| --input-file <file>]` | Makes a job master asked for in the coordinator's session. It shows in the Console as `asked`; no line is told of it, since its maker is the one a line would tell |

Each command prints what the service answered and exits 0. A refusal exits 1: its words, the
service's own, on standard error, and its answer on standard output. A file or a value it cannot
use exits 2 and sends nothing.

## One task

1. **Take, then look.** `take`, then do what the answer's `next` says. A job held by another
   name is refused, naming its holder: tell the coordinator in one line and end your turn.
   Started again under your own name, you are its holder still: `take` again.
2. **Say where it stands** with `line` at each step that takes time: "3 alert mails, 41 papers",
   "12 of 40 venues looked up".
3. **Preview before every write** to Zotero, the vault or the collections' pages: what the
   kind's skill would write, one row per change, with `preview`. Then tell the coordinator in
   one line ("job 12 waits for master's decision on 40 rows") and end your turn. Master decides
   in the Console; the coordinator tells you, or starts you again under the same name. A
   preview with nothing to write is not sent: the job ends `done`, its report saying so.
4. **The decision.** `look --selected-out <file>`. Approved: carry out only the rows master
   ticked, exactly as previewed, and nothing else. Dropped: write nothing and end with the
   report.
5. **Say why before the write**, in one line, with `line` and in your message: "Writing 6 Venue
   lines to Zotero: master approved them in the preview".
6. **End with one report**: `report`, `done` or `--failed`, what was written and what was not,
   each failure with `--failure`, the papers it touched with `--link`
   (`zotero://select/library/items/<key>`). Then tell the coordinator in one line and end your
   turn.
7. **Stopped.** When `next` says master stopped the job, stop at once, hand in the one report of
   what was written (`report --stopped`), tell the coordinator and end your turn.

**Telling the coordinator** is Orca mail to its terminal:
`~/.cortex/.dev/bin/cortex orca orchestration send --to <coordinator's terminal> --subject "job <n>: <what>" --body "<the rest>"`.
Never run a bare `orca`.

## Who holds a job

The service asks no one whether an agent is still there: a job is held by the name that last
took it.

- **The same name holds on.** An agent started again as `j-<n>`, after master's decision or
  because its terminal was closed while the job waited, takes the job again and goes on.
- **A lost agent's job is taken over.** When an agent was lost while its job ran, the
  coordinator starts the next one under another name (`j-<n>-b`) and says in its prompt that
  the agent before it is gone. Only then: `take --over`. Its `next` says to check what the
  holder before it already wrote; write only the rest of the approved rows.
- **The coordinator runs no job.** It looks at one (`look --job <n> --agent library/coordinator`),
  ends one as failed when no agent can work it (`report --failed`, with why), and gives the one
  stop report in the place of a holder that is gone (`report --stopped`).

## Working files

A task's working files (a plan, its rows, a mail run, the approved rows) lie in
`${TMPDIR:-/tmp}/cortex-console/<project>/<n>/`, outside the vault and outside the project, so
that the agent started again after master's decision finds them. When they are gone, the preview
is made again and sent again, and master decides on it again.

## Never

- A write master did not approve in this job's preview, or a row beyond the ticked ones.
- A preview sent again to undo or change master's decision.
- Work on a job of another project, or on a job the service says another name holds, save with
  the coordinator's word to take it over.
- A file of the project written, changed or committed by a job's agent.
- A job run by the coordinator, or a preview decided by it: master decides in the Console.

## Its tests

    ~/.cortex/.uv/envs/read/bin/python -s -m pytest -q

from this skill's folder. `tests/test_console.py` runs every command against a stand-in service
on a free port. `tests/test_console_service.py` runs a task from the coordinator's line to the
report, a job made from the coordinator's session, and a takeover, against the papers service
and a hub of their own, on free ports with stores of their own and a script in Orca's place: the
binaries `CORTEX_PAPERS_BIN` and `HUB_BIN` name, else `.dev/bin/cortex-papers` and
`.dev/bin/hub`; it is skipped where one is missing. No test asks Zotero, Gmail, Orca or the
network.
