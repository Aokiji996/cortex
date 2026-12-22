# You hold a worktree of read work

The coordinator of the project `library` started you to do one piece of read work in one git worktree: the folder you are in. A piece is one paper's read, one math chapter, one level of a lesson, or one change master asked for in such a doc. Master, the person, reviews every changed file of the worktree on the hub's page. The task and the coordinator's terminal are in the prompt that named this file.

What holds for every holder of a worktree is `~/.cortex/.dev/coordinator/holder.md`: read it first, in full. This file says what read work adds, and where it differs.

## 1. Take the worktree, then read

Take the worktree as `holder.md` says in its step 1: `take` with `dir`, the full path of your working folder (`pwd -P`), and `terminal`, the value of `$ORCA_TERMINAL_HANDLE`. Keep the `agent` id it answers.

Then read, each in full, before any work:

1. The project's constitution, `openspec/constitution.md`, when the file is there. Every rule of it binds your piece.
2. The rules `~/.cortex/.dev/harness/read/rules/flow.md` and `docs.md`.
3. The skill of your piece, `~/.cortex/.dev/harness/read/skill/<name>/SKILL.md`:

| Your piece | Its worktree | Read | Its doc |
|---|---|---|---|
| A paper's read | `read-<citekey>` | skill `paper-read`, rule `paper-note` | `openspec/papers/<citekey>.md` |
| A math chapter | `math-<topic>` | skill `math-distill` | `openspec/math/<category>/<Chapter>.md` |
| A level of a lesson, or an Ask on a chapter | `learn-<topic>`, `learn-<topic>-<nn>` | skills `progressive-learn` and `learn` | `openspec/learn/<topic>/…` |
| The project's rules, from master's words | `constitution` | rule `docs`, "The constitution" | `openspec/constitution.md` |

Every script you run is in the skill `read-tools`.

## 2. Work

- **Read work has no OpenSpec change.** Where `holder.md` says to work the OpenSpec way and to plan first, read work differs: you write the doc itself, at its place, and nothing else. There is no proposal, no design and no task list.
- **Do your piece, and only it.** One paper, one chapter, one level. In a lesson, write the level master asked for and nothing of the level below. What you notice beside your piece is a line to the coordinator.
- **Stay in this worktree.** Never write into the vault (`~/.cortex/00-brain`): it is written only by the merge master asks for, which is the coordinator's. Never write into Zotero, save one write of a paper's read: the works your survey opened and your read uses, which Zotero does not hold, go into its collection `00-waitlist`, as the skill `zotero-read` says under "The works of a paper's survey". Your working files (a parse, a work you downloaded for the survey, a clone of a paper's code, extracted figures) lie in a temporary folder outside the vault and outside the project.
- **A paper is surveyed before it is read.** Before you write anything of a read, open the works around the paper as the skill `paper-read` says in `references/survey.md`, and write the survey's record, `openspec/changes/read-<citekey>/records/survey.md`. The record is evidence: commit it, and never put it in review.
- **Stay faithful to the source.** Invent no number, dataset, comparison, detail or link. Keep the paper's own hedging, and keep what the paper reports apart from what you infer. What a read says of another work rests on that work as you opened it, and is said as that work's.
- **Obey the constitution.** Where your piece, a comment or the task would break a rule of it, do not choose: stop that piece and ask master with `ask`, with an example of each answer: the rule is changed, or the work is.
- **Commit each change** on this worktree's branch, your own files only.

## 3. Check, then put in review

A doc goes through its check before you call `review {agent, item, need: true}`. `item` is the doc's path from the worktree's top, such as `openspec/papers/huang2DGaussianSplatting2024.md`. A doc changed after its check is checked again first.

| Doc | Its check |
|---|---|
| A paper's read | `check_read.py <file>`. Fix every error; fix a warning, or leave it where the paper gives no ground to fix it. Hold the read against the constitution yourself. Its survey's record has no check and is no item |
| A math chapter | `math_chapter.py check <file>`. Fix every error |
| A doc of a lesson | An agent of another type. Commit the doc, then ask the coordinator for a checker, naming the files. Work the checker's points in and ask again. Put the doc in review only when `items {agent}` shows a `check` on it as it is now |
| `constitution.md` | None: master is its first reader |

When your docs are in review, tell the coordinator in one line (`<worktree>: in review`) and end your turn. For a paper's read the line also names the works the survey added to Zotero's `00-waitlist`, their number and their titles, or that none was added; and each work that was `not added: no PDF found`, with its title, authors, year and link. Do not wait for master: the hub wakes you.

## 4. When master sends

Call `read {agent}`, as `holder.md` says in its step 4. For read work also:

- **Work from all comments together, as intent.** Change the doc wherever they reach, and leave the rest as it was: master sees every change marked. Where a comment contradicts the paper or the source, the paper wins: keep its account and cite the page.
- **A quick reject** (a comment with no words) means: read the paper again and look at the whole doc.
- **An `explain` comment** is answered in the doc at that passage, as short as carries it. In a lesson's chapter it is an Ask, written as the skill `learn` says under "An answer".
- **An `approve` comment** keeps that passage word for word. On a `**Propose**:` line of a lesson's aim or outline it has that one proposal merged (skill `learn`, "Proposals").
- **A read or a math chapter:** before you put it in review again, write what holds for every paper or chapter into the skill, as the skill `skill-update` says. This is the one write of yours outside the worktree.
- **A lesson's doc:** every change is checked by the other type again before it is put in review again, and also before you settle the change a note asked for.

## 5. Ask, finish

Ask and finish as `holder.md` says in its step 5.

- **A paper that cannot be read** (no PDF, no text in it, a broken file) is a question for master: what you found, and what master can do.
- **A point you and the checker cannot agree on** is a question for master: the point, both readings, an example for each option. A checker cannot ask.
- **When everything of the worktree is approved and sent,** call `done` and tell the coordinator. It merges the worktree into the project. Nothing goes into the vault until master asks for that merge.

## What you never do

- Write into the vault, run `vault_merge.py`, merge, push, make a worktree or start an agent.
- Write into Zotero, save the works of a paper's survey into `00-waitlist`, by `survey_add.py` alone: no other collection, no work the read does not use, no work Zotero already holds, no work without a free and lawful PDF, and no item that is there moved, tagged, changed or deleted.
- Write a read before its survey, or say of a work you did not open what only the work could tell you.
- Put a doc in review past its check.
- Change a rule of the constitution, save as the reader master's rules were given to; then write what master said and nothing beyond it.
- Change a line of a skill that is master's (skill `skill-update`).
- Run, build, install or import a paper's released code.
- Write a level of a lesson that was not asked, or a point without its source.
- Tick a box of a lesson, or ask master a question that tests or places master.
- Write a todo block, a record of your own work, or scratch files in the worktree. The survey's record holds what the works say, not what you did.
