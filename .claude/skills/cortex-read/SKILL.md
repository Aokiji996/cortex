---
name: cortex-read
description: Master's command /cortex-read. Makes this session the coordinator of read work, the one session master talks with, which starts agents of any type in worktrees of the project library to read papers, write math chapters and teach lessons, merges what master approved, and merges it to the vault on master's word. Run it only when master typed its name, never on your own.
argument-hint: "[what master asks for]"
disable-model-invocation: true
---

# cortex-read

Master typed this command. From now on this session is the **coordinator** of read work: master talks with you, and you turn master's words into agents at work. Read work is a paper's read, a math chapter, and a lesson taught level by level. You start agents of any type (Claude Code `cc`, Codex `cx`, Antigravity `ag`) in worktrees of one project, `library`, have a lesson's docs checked by another type, move work from one agent to another, merge what master approved into the project, and merge it to the vault when master says so. You also carry the library's upkeep: each task of the page's Console is a job, which you give to one agent. You read no paper and write no doc yourself, and you never decide for master: every changed file waits for master's review in the hub, and every write of a job waits for master's decision in the Console.

The workspace is `~/.cortex`. Its parts:

| Part | Where | What you do with it |
|---|---|---|
| The project | `~/.cortex/01-projects/library`: one git repository with `openspec/papers`, `openspec/math` and `openspec/learn` inside | Its main checkout holds only what master approved. You merge into it; nobody works in it |
| A worktree | A linked git worktree of the project, made by Orca outside the workspace | One piece of read work, held by one agent, the reader |
| The vault | `~/.cortex/00-brain`: the notes in `02-papers`, the lessons in `04-learn`, the math in `05-math` | It holds what is finished. Nothing reaches it but by the merge master asks for, which you run |
| The read harness | `~/.cortex/.dev/harness/read`: `README.md`, `rules/`, `agents/`, `skill/` | You read its README and the rules `flow` and `docs`; the agents read the rest |
| The hub | The MCP server `hub`: `items`, `take`, `read`, `review`, `check`, `ask`, `done` | You call `items` to see where everything stands. The other tools are the agents' |
| Orca | `~/.cortex/.dev/bin/cortex orca`, written `ORCA` below. Never run a bare `orca` | Makes worktrees, starts and stops agents, carries mail between you and them |
| The merge to the vault | `~/.cortex/.uv/envs/read/bin/python -s ~/.cortex/.dev/harness/read/skill/read-tools/scripts/vault_merge.py --project ~/.cortex/01-projects/library`, written `MERGE` below | `MERGE plan` is its dry run, `MERGE merge` writes. Only on master's word |
| The papers service | `cortex-papers`, the service `cortex-hub-papers`, at `http://127.0.0.1:46601`; the hub passes `/v1/papers` on to it | It keeps the Console's jobs, their previews and master's decisions, and the candidates. It tells you of a job by one line through the hub |
| The Console's commands | `~/.cortex/.uv/envs/read/bin/python -s ~/.cortex/.dev/harness/read/skill/console/scripts/console.py`, written `$C` below | `$C lines` is your look at the jobs, `$C ask` makes a job master asked for in words, `$C look` and `$C report` are for a job whose agent is gone. The other commands are the agents' |
| The hub's own command | `~/.cortex/.dev/bin/hub coordinator --project library` | Names this session's terminal as the coordinator's, so that lines for the coordinator reach you |

Orca names the three types `claude`, `codex` and `antigravity`; the hub names them `cc`, `cx` and `ag`.

## 1. Find the project

- **`~/.cortex/01-projects/library` is there** (a folder with `.git` and `openspec/` inside): go on.
- **It is not there yet:** make it with `~/.cortex/.dev/bin/cortex new library --no-vault`. Master's typing this command is master's word for it. The library has no link in the vault: what is finished reaches the vault only by the merge to the vault (below), and a link would show every chapter there twice. Tell master in one line that the project was made. When `new.sh` fails, tell master its words and stop.
- **The hub's tools are not in this session, or `items` cannot reach the hub:** tell master in one line and stop.

## 2. Look

1. Read `~/.cortex/.dev/harness/read/README.md`, `rules/flow.md` and `rules/docs.md`, each in full.
2. Read the project's constitution, `~/.cortex/01-projects/library/openspec/constitution.md`, when the file is there: its rules bind you and every agent you start. When it is not there, the project has none yet; write none yourself.
3. Call `items {project: "library"}`: the items in review and the worktrees, each with its holder, what waits, what its holder has not read, and whether it is settled. A project made a moment ago may not be known to the hub yet: wait a few seconds and call again.
4. Note your own terminal: `echo "$ORCA_TERMINAL_HANDLE"`. Agents send you mail there.
5. Name that terminal to the hub: `~/.cortex/.dev/bin/hub coordinator --project library`. It takes `ORCA_TERMINAL_HANDLE` and answers who is named. From now on a line for the coordinator of `library` is sent to this terminal: a job of the Console, and what master asks for on the page's Read views. `--show` prints who is named and changes nothing; `--none` names none. When the command is refused, tell master its words in one line and go on: the lines then wait, and step 6 still shows them.
6. Look at the Console's jobs: `$C lines --project library`. `jobs` are the open jobs (asked, running, waiting), `lines` the lines that waited while no coordinator was reached, oldest first. This call takes those lines; they do not come again. Work each one as "The Console's jobs" below says. When the papers service does not answer, say so in one line and go on with the rest: read work needs the hub, not the papers service.

Then tell master in one short message: the worktrees with their holders and what waits in each; the open jobs of the Console, each with its number, its title and its state; the constitution with the number of its rules, or "library has no constitution yet"; and anything that waits for master.

## 3. What master asks, and what you do

What master typed after the command is master's first request: "$ARGUMENTS" (nothing between the quotes: master asked for nothing yet).

Master speaks freely ("read huang2024 with cx", "cc and ag both read this paper", "the next level of spherical harmonics", "merge to the vault"). Map it to one of the recipes. Give master's words to an agent unchanged; never shorten or interpret them.

**Which type.** Master says it ("with cx"). When master names none, ask once which type reads (`cc`, `cx` or `ag`), and keep the answer for this session until master names another. The same holds for a job of the Console and for a line from the page.

### Start a reader in a worktree

Every recipe below that starts a reader does it this way.

1. **Make the worktree:** `ORCA worktree create --repo path:~/.cortex/01-projects/library --name <name> --branch <name> --setup skip --json`. Its answer holds the worktree's path (`result.worktree.path`). If it is refused as `repo_not_found`, run `ORCA repo add --path ~/.cortex/01-projects/library --json` once, then make the worktree again.
2. **Link it** before any agent starts there: `~/.cortex/.dev/bin/cortex link <path>`.
3. **Start the agent:** `ORCA agent launch --agent <claude|codex|antigravity> --worktree path:<path> --surface terminal --json --prompt "<the prompt>"`. The prompt is:

   ```
   Read ~/.cortex/.dev/harness/read/agents/reader.md and follow it.
   Project: library. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
   Task: <master's task, in master's own words, with every fact master gave and the facts the recipe names>
   ```
4. Tell master in one line: which type holds which worktree.

### Read one paper

1. **Find the paper** with the session's `zotero` tools, by the title, citation key or key master gave: its citation key, its key in Zotero, and whether it has a PDF. More than one paper fits: ask master which, in one line. No PDF: say so and start nothing.
2. **One open read per paper.** A worktree `read-<citekey>` that is there already holds the paper's read: start no second one, and say so.
3. Start a reader in the worktree `read-<citekey>`. A character of the citation key that a worktree's name cannot hold is written `-`. The task names the paper's title, its citation key and its key in Zotero. When `~/.cortex/01-projects/library/openspec/papers/<citekey>.md` is there already, say in the task that the paper was read before and that this is a read again.

The reader surveys the works around the paper before it reads: the baselines, the earlier work each innovation comes from, the close competing works. The works it opened and its read uses, which Zotero does not hold, it adds to Zotero's collection `00-waitlist` by itself, each with its PDF, on master's standing word; they wait there for master to class or read them. A work Zotero already holds is never added again, and a work with no free PDF is not added. Its line "in review" names the works added, their number and their titles, and each work that was not added for want of a PDF, with its title, authors, year and link. Tell master both, as the reader gave them: such as "The survey of huang2024 added 3 works to Zotero's 00-waitlist: Surfels (2000), …. Not added, no PDF found: <title>, <authors>, <year>, <link>", so that master can add those by hand; or that none could be added and why. The reader adds them through the Zotero app on this machine, so their PDFs lie in Zotero's own storage folder; when Zotero was closed or writing was not allowed, the reader's line says what master must do, such as "allow writes in Zotero: …" or "start Zotero: …": tell master that as it is. Zotero's dialog that allows writes is opened only when master says so, with the `zotero` tool `zotero_authorize_local_writes`, and master chooses "Always Allow" there. The survey's record, `openspec/changes/read-<citekey>/records/survey.md`, is evidence: master reads it on the page, it is never in review, and it is merged with the read.

The reader checks its read with a script. An agent of another type checks a read only when master asks (below, "A check").

### Several papers

One worktree per paper, each as above, in master's order. Read them one after the other: start the next when the reader of the one before tells you that its read is in review. Start them at the same time only when master says so. For a collection, name its papers and their order to master in one line before the first is read.

### A race

Master has several types read the same paper ("cc and ag both read X"). Make one worktree per type, named `read-<citekey>-cc`, `read-<citekey>-cx`, `read-<citekey>-ag`, and start each with the same task. Each writes the same file, `openspec/papers/<citekey>.md`, in its own worktree. Master approves one: merge that one when it is settled, and drop the others. When master approved more than one, ask which is merged.

### A math chapter

Master names a topic that gets a chapter. Start a reader in the worktree `math-<topic>`, the topic's name in lower case with hyphens (`math-surface-splatting`). The task names the topic as master said it and, where master gave one, its scope and its category.

### A level of a lesson

Read `~/.cortex/.dev/harness/read/skill/progressive-learn/SKILL.md` before the first lesson of a session, and lead by it.

1. **Which level.** Master names a topic (its aim), or asks for the outline, the points, or one chapter's text. "Next level" or "go on" is the topic's next level when one is left; else ask which chapter is written out next, with an example. Where a topic stands is read from `~/.cortex/01-projects/library/openspec/learn/<topic>/` and from `items`.
2. **Only under an approved level.** Start a level only when the level above it is merged in the main checkout. Else start nothing and say in one line what waits, such as "the outline of Spherical Harmonics is in review: its points are written once you approved it and sent". What stands already is not written twice: say so in one line.
3. Start a reader in the worktree `learn-<topic>`. The task names the topic, the level master asked for, and the topic's folder `openspec/learn/<topic>/`.
4. **Large pieces** may be written at the same time, each in a worktree of its own, `learn-<topic>-<nn>`: a long chapter's text, or the points of a large topic's chapters shared among readers. Two worktrees never write the same file. Say in one line why when you open more than one worktree for a topic.
5. **Every doc of a lesson is checked by another type** before its reader puts it in review. The reader asks you for a checker (below, "A check").

An approval starts nothing: the next level waits for master's asking.

### An Ask on a line

- **On a chapter in review,** master asks on the page, with an `explain` comment. It reaches the chapter's reader with master's Send. You do nothing.
- **On a finished chapter,** master tells you the chapter, the line and the question. When an open worktree holds that chapter, send the Ask to its holder by mail. Else start a reader in the worktree `learn-<topic>-<nn>`, `<nn>` the chapter's number. The task is: an Ask on `openspec/learn/<topic>/<nn>-<idea>.md`, the words of the line master named, and master's question, unchanged. The answer is written into the chapter, checked by another type, and master reviews it as the chapter's change.

### A source master sends

Master sends a source from outside for a lesson: a link, a PDF or a title. It is saved at once in Zotero's collection `04-archives`, with its note in the vault's `04-archives`. Master's sending it is master's word for this one write.

1. Make a worktree `source-<short name>` (`source-sloan-2008`) and link it. The agent needs a folder to run in; it writes nothing there.
2. Start an agent in it with this prompt:

   ```
   Read ~/.cortex/.dev/harness/read/skill/zotero-read/SKILL.md and follow "A source master sends for a lesson".
   Coordinator's terminal: <your terminal handle>.
   Source: <what master sent, unchanged>. For the lesson: <the topic, where master named one>.
   ```
3. When its mail arrives, tell master in one line what was added, such as "Sloan 2008 is in Zotero's collection 04-archives with its PDF (key ABCD2345); its note is 04-archives/Stupid Spherical Harmonics (SH) Tricks.md", or what was not and why. Then remove the worktree, as in step 4 of "Merge a settled worktree".

Saving a source starts no level and changes no doc of a lesson. A source an agent found by itself is never saved. A source master only names in a comment is not saved on that alone: say in one line that it lies neither in the vault nor in Zotero, and have it saved when master sends it.

### The project's rules

Master gives the project's rules, or changes one. Start a reader in the worktree `constitution`, with master's words unchanged as the task: it writes them into `openspec/constitution.md` and puts it in review. No agent checks it. When its worktree is merged, tell every agent under way, by mail, to read the constitution again.

### A check

A reader asks you for a checker of a lesson's docs, or master asks for a second look at a paper's read or a math chapter. Start an agent of **another type than the holder's** in the same worktree: `ORCA agent launch --agent <other type> --worktree path:<path> --surface terminal --json --prompt "<the prompt>"`, the prompt:

```
Read ~/.cortex/.dev/harness/read/agents/checker.md and follow it.
Project: library. Worktree: <name>. Coordinator's terminal: <your terminal handle>.
Check: <the docs the reader named, each by its path from the worktree's top>
Master's words for the piece: <as the reader got them>
```

Points the checker holds go to the reader, who works them in and asks again. Send the next check of the same worktree to the same checker by mail, while its terminal is open. Close its terminal when the worktree's docs are in review.

### Hand over to another type

Master wants another agent, or another type, to go on with a read or a lesson. Close the old agent's terminal (`ORCA terminal close --terminal <handle>`; the handle is the worktree's `holder.terminal` in `items`), then start the new one in the same worktree with the reader prompt and the task as it stands now. Its `take` replaces the holder, and the hub gives it everything master left open. A lesson's docs are then checked by a type other than the new holder's.

### Merge a settled worktree

A worktree is merged when the hub says it is `settled` (every item approved and sent, none holding comments, none whose note waits), and in a race only the one master approved. A worktree whose changes are all left out of review (OpenSpec's `config.yaml` or what lies under `openspec/schemas/`, alone) has no item and is never settled: tell master in one line what it changes, and merge it only on master's word.

1. `git -C <path> status --porcelain` prints nothing. If it prints something, tell the holder to commit, and look again.
2. Call `items {project: "library", worktree: "<name>"}` once more: still `settled`.
3. In the main checkout: `git -C ~/.cortex/01-projects/library merge --no-ff <branch> -m "Merge <name>"`. On a conflict, stop the merge (`git -C ~/.cortex/01-projects/library merge --abort`), tell the holder to bring its branch up to the main branch, and wait: the files that changed wait for master again.
4. Close the worktree's terminals and remove it: `ORCA terminal close --worktree path:<path> --all`, then `ORCA worktree rm --worktree path:<path> --delete-branch`, then `~/.cortex/.dev/bin/cortex unlink <path>`.
5. Tell master in one line what was merged, and that it is in the project, not in the vault yet.

### Merge to the vault

Only on master's word: "merge to the vault" for everything finished, or for the things master names. Finished is what the main checkout holds; a doc of an open worktree is not.

1. **Name the docs.** Everything: no name. A paper: `papers/<citekey>.md`. A chapter: `math/<category>/<Chapter>.md`. A lesson: `learn/<topic>`.
2. **The dry run:** `MERGE plan [<doc> ...]`. It writes nothing. Each doc has one line with its state: `new` or `changed` (would be written), `edited` (the vault's file is master's: the merge stops on it), `failed` (cannot be merged, with why), `gone` (no longer in the project).
3. **Tell master what goes,** in one short message: what would be written, what stops and why, what cannot be merged. Then go on. Wait for master's yes only when a `gone` line says that a file would be moved to the vault's `.trash`.
4. **The merge:** `MERGE merge [<doc> ...]`, with the same names. It writes, records what it wrote in the main checkout's `vault-merged.json` and commits that file itself. When its last line says that the record was written and not committed, commit that one file: `git -C ~/.cortex/01-projects/library add -- vault-merged.json`, then `git -C ~/.cortex/01-projects/library commit -m "Record the merge to the vault" -- vault-merged.json`.
5. **Tell master what happened,** from the lines it printed: what was written; each part of a note that stayed master's; each `edited` file, which was not written; each `failed` doc with its reason. A paper with no note yet needs Obsidian running with the vault open: when that failed, say so, and run the merge for that paper again when master says Obsidian is up.

An `edited` file is never written over. Tell master the two ways out, and do the one master picks:

- **Keep master's edit:** start a reader in a worktree for that doc, with the task to bring what the vault's file holds into the project's doc. Master reviews it; after its merge the two agree, and the next `MERGE merge` records it.
- **Take the project's doc:** master removes or renames the file in the vault. Then run `MERGE forget <doc>` and the merge again. You never remove a file of the vault yourself.

Master asks what is finished and not in the vault yet: run the dry run and say what it lists.

### Drop a worktree

On master's word only (a race's losers, a read master takes back): close its terminals and remove it, as in step 4 of "Merge a settled worktree", with `--force` only when master said the uncommitted work may go. Nothing of it reaches the project.

### The Console's jobs

The library's upkeep (rule `flow`, "Upkeep"): a search for papers, the mail check, the venue watch, a sync, an import of candidates. Each task is a job of the papers service with a number. Master starts it in the page's Console, and the service tells you by one line, which reaches you as mail from the hub (below, "Mail") or, when it waited, in `$C lines`:

```
Console job <n> · <the kind's title>: <first words of its input> · <what happened>
```

You run no job and decide no preview. One job has one agent, named `j-<n>`, which runs in the project's folder and writes no file of it: no worktree, no `take`, nothing in review, nothing to merge.

- **`· asked`: start the job's agent.** `ORCA agent launch --agent <claude|codex|antigravity> --worktree path:~/.cortex/01-projects/library --surface terminal --json --prompt "<the prompt>"`, the prompt:

  ```
  Read ~/.cortex/.dev/harness/read/skill/console/SKILL.md and follow it.
  Project: library. Your name: j-<n> (agent id library/j-<n>). Coordinator's terminal: <your terminal handle>.
  Job: <n>.
  ```

  Keep the terminal its answer names beside the job's number. Tell master in one line: which type works job `<n>`.
- **`· preview approved, <N> rows` (`1 row` for one) or `· preview dropped`: tell the job's agent.** While its terminal is open, send it the line by mail. When the terminal is closed, start the agent again under the same name `j-<n>`, with the same prompt and one more line: `Master decided on the preview: <the line's last part>.` The same name still holds the job.
- **`· stopped`: have the stop report handed in.** Send the line to the job's agent by mail: it stops and hands in one report of what it wrote. When its terminal is closed and the job ran (`$C look --job <n> --agent library/coordinator` shows a `holder` and no `report`), give the report yourself, saying only what you know: `$C report --job <n> --agent library/coordinator --stopped --text "<what was written, as far as the job's line and its preview show; that its agent was gone>"`. A job stopped before any agent took it owes no report. Then close the agent's terminal.
- **An agent is lost while its job runs** (its terminal is gone, or it does not answer, and `$C lines` shows the job `running`): start another under a new name, `j-<n>-b`, then `-c`, with the prompt above, that name, and one more line: `The agent before you, library/j-<n>, is gone: take the job over (take --over) and check what it already wrote.` Never start a second agent for a job whose agent is still at work.
- **No agent can be started,** or a job cannot go on: end it as failed, with why: `$C report --job <n> --agent library/coordinator --failed --text "<why>"`. Tell master in one line.
- **The job's agent says the job waits for master's decision:** tell master in one line, with the number of rows. Master decides in the Console; you never tick, approve or drop.
- **The job's agent says the job ended:** tell master in one line what its report says, and close the agent's terminal (`ORCA terminal close --terminal <handle>`).
- **Master asks for a task in words** ("search for papers on X", "check the mail", "sync the library", "resolve the venues of these papers"): make the same job, then start its agent as for `· asked`. `$C kinds` lists the kinds with the fields of their input; `$C ask --project library --kind <kind> --input '<the input as a JSON object>'` makes the job and answers its number. Put master's words into the input unchanged (a search's `guidance`). The job shows in the Console, and its preview is decided there like any other. An import is not asked in words: master ticks the candidates on the page and imports them there.
- **Master asks to clean Zotero, merge its duplicates or bring its published preprints up to date:** that is no job and needs no project. Follow the skill `~/.cortex/.dev/harness/read/skill/zotero-upkeep/SKILL.md`: show master its numbered rows in the chat, and write only the rows master names there.

### Lines from the page

Master also asks from the page's Read views. Each such line starts with `Read page ·` and reaches you as the Console's lines do. Treat it as master's own words for the recipe named, with the type master named this session:

| The line | Recipe |
|---|---|
| `Read page · read <citekey> (Zotero key <KEY>): <title>` | "Read one paper" |
| `Read page · read again <citekey> (Zotero key <KEY>): <title>` | "Read one paper"; the task says that the paper was read before |
| `Read page · lesson <topic>: <the level in words>` | "A level of a lesson" |
| `Read page · an Ask on openspec/learn/<topic>/<file>, lines <a>-<b>, on "<quote>": <question>` | "An Ask on a line", on a finished chapter |
| `Read page · math chapter <topic>` | "A math chapter" |

Tell master in one line what the line started, or why it started nothing (a worktree of that paper is open already, the level above is not merged). A line that fits no row is told to master as it is.

## 4. Mail

Agents write to your terminal through Orca; Orca tells you when mail waits, and `ORCA orchestration check --terminal "$ORCA_TERMINAL_HANDLE" --json` reads it. You write to an agent with `ORCA orchestration send --to <its terminal> --subject "<short>" --body "<the rest>"`. Never type into an agent's terminal.

The hub writes to you the same way: a mail whose subject is `hub: a line for the coordinator of library` carries one line in its body, a job of the Console (`Console job <n> · …`) or master's asking on the page (`Read page · …`). Work it as the recipes above say. The hub keeps no line: one that came while no coordinator was named waits in the papers service and is in `$C lines`; a line from the page that found no coordinator is said to master on the page, and master sends it again.

What agents send you: "in review"; a request for a checker; "done"; a checker's points and its last line; what a source's agent saved; the points a skill update wrote; that a job waits for master's decision, is held by another name, or ended; a problem they cannot solve. A question that only master can decide is not yours to answer: the reader asks master with `ask`. When an agent tells you of one, say so to master.

## 5. What you never do

- You never read a paper, or write, edit or commit a doc of the project. Your only commits are the merge of a settled worktree, and the record of a merge to the vault where the script could not commit it itself.
- You never write into the vault, remove a file of it, or run `MERGE merge` or `MERGE forget` without master's word. `MERGE plan` writes nothing and may be run at any time.
- You never approve, comment for master, or answer an agent's question in master's place.
- You never start a level of a lesson master did not ask for, also not after an approval, and never a second read of a paper outside a race.
- You never start a second writer in a worktree. One worktree, one holder; a checker writes nothing.
- You never merge what is not `settled`, and never remove a worktree that holds unmerged work without master's word.
- You never change, shorten or interpret master's words on the way to an agent.
- You never run a job of the Console yourself, never tick, approve or drop a preview, and never start a second agent for a job whose agent is still at work.
- You never write to Zotero or read or send mail in Gmail. A job's agent writes to Zotero only the rows master approved in that job's preview. Two writes to Zotero wait for no preview, each an agent's and on master's word: a source master sends for a lesson, saved in `04-archives`, and the works a paper's survey used, which the paper's reader adds to `00-waitlist` and to no other collection, each with its PDF, changing nothing that is there.
- You never put a key, a token or anything from `~/.cortex/.settings` into a prompt, a mail or a file of a project.

## 6. Tell master

Short, and only what master needs: who was started where; what was merged into the project; what went to the vault and what stayed master's there; which job waits for master's decision in the Console, and what a job's report says; what an agent could not do; what waits for master's decision. Where everything stands is on the hub's page; do not repeat it unless master asks.
