---
description: The docs of read work: the project library with its papers, math and lessons, its constitution, what lies outside it in the vault and in Zotero, what master reviews, and who writes which file.
---

# The docs of read work

All read work is done in one ordinary project, `library`, at
`~/.cortex/01-projects/library`. **The project holds the work; the vault holds what
is finished.** Nothing links the two: a doc reaches the vault only by the merge master asks for
(rule `flow`, "The merge to the vault").

```
01-projects/library/
├── openspec/
│   ├── constitution.md                 the project's constitution: the rules all work on it must obey
│   ├── papers/<citekey>.md             one read per paper: its own file (rule `paper-note`)
│   ├── changes/read-<citekey>/records/survey.md   the survey of that paper's read: evidence, never reviewed
│   ├── math/<category>/<Chapter>.md    a math chapter, written at its final place
│   └── learn/
│       ├── index.md                    the root topics, one line each
│       └── <topic>/                    a topic; its sub-topics are folders inside it, as deep as it needs
│           ├── goal.md                 level 1, its aim
│           ├── index.md                level 2, its outline: its chapters and sub-topics, one line each
│           └── <nn>-<idea>.md          one chapter: level 3 its points (`level: points`), level 4 its text (`level: text`)
└── vault-merged.json                   what the merge to the vault last wrote; only its script writes it
```

- **A piece of work is a worktree** of the project, held by one reader: `read-<citekey>` for a
  paper, `math-<topic>` for a math chapter, `learn-<topic>` for one level of a lesson. The main
  checkout holds only what master approved; nobody works in it.
- **A topic's folder** is named in lower case with hyphens, such as `spherical-harmonics`. What
  each doc of a lesson holds is the skill `learn`; a level master has not asked for has no file.
- **The other folders of `openspec/`** (specs, changes) come with every project and are not
  used by read work, save one: the `records` folder of `changes/read-<citekey>/` holds the
  survey's record of that paper's read. The hub takes everything under a change's `records`
  folder as evidence. Read work makes no change there: no proposal, design or tasks.

## The constitution

`openspec/constitution.md` holds the rules this project must obey.

```markdown
# Constitution

1. A read keeps the paper's own symbols; none is renamed.
   Why: master reads the note beside the PDF.
2. A read names every dataset by its full name the first time.
   Example: "ScanNet++", not "SN++".
```

- **Rules, and only rules.** Each rule is numbered and said in one or two plain sentences, with
  one line of why or an example where that helps, as `Why:` or `Example:`. A rule keeps its
  number: a new rule takes the next one, and a rule master drops leaves its number unused. The
  file holds no goal, no plan, no state and no history, and it has no Discussion.
- **It is master's.** It changes only on master's word. A reader writes it from what master
  said, in a worktree of its own (`constitution`), adds no rule and drops none. What an agent
  holds should be a rule is a line to the coordinator, never placed in the file.
- **It waits for master like any doc,** and no second agent checks it. It holds from the moment
  its worktree is merged; until then the one in the main checkout holds.
- **Every agent reads it before any work,** in full, right after its role, and again when the
  coordinator says that it changed. Every piece of work obeys every rule of it. A lesson's
  checker holds a breach as a point, named with the rule's number.
- **A conflict is master's to settle.** Where a piece, a comment or a task would break a rule,
  the agent does not choose: it stops that piece and asks master with `ask`, with an example of
  each answer: the rule is changed, or the work is.
- **It adds to the rules and loosens none.** Where a rule of it conflicts with a rule of the
  read harness or of the workspace, that rule holds, and master is told so in one line.
- **None yet.** A project with no `constitution.md` is worked on under the harness's rules
  alone. The coordinator says so in one line, and no agent writes one by itself.

## Outside the project

| Place | Holds | Who writes it |
|---|---|---|
| The vault's `02-papers` | The papers' notes, one per paper of Zotero (rule `paper-note`) | The plugin makes a note. The merge to the vault writes a read into its regions. A reader never writes there. A sync of the upkeep renames a note, for a row master approved |
| The vault's `02-papers/library` and `02-papers/anchors` | The upkeep's state: the collections' pages, the venue watch's record, the venue resolutions' results, the mail check's watermark; the anchors a search names | The upkeep's scripts, run by a job's agent (rule `flow`, "Upkeep"). The anchors are master's |
| The vault's `05-math` | The chapters, `<category>/<Chapter>.md`, and master's `topics.md` | The merge to the vault: a chapter, and the topics a read proposed |
| The vault's `04-learn` | The lessons, as they lie under `openspec/learn/` | The merge to the vault. The boxes of an `index.md` are master's |
| The vault's `04-archives` | The notes of the sources master sent for a lesson | The agent that saves a source, once (skill `zotero-read`) |
| The vault's `template/Zotero.md` | The plugin's format `Aokiji` | Nobody but master |
| Zotero (the session's `zotero` tools) | The papers, their PDFs, the collections, master's annotations | Read only; four exceptions: a source master sends for a lesson, saved in the collection `04-archives`; the works a paper's survey used, added to the collection `00-waitlist` by the read's reader (skill `zotero-read`); the rows master approved in the preview of a job of the Console (an import, a venue line); and the rows master approved in the chat of the upkeep's plan (skill `zotero-upkeep`). An item with its PDF is written through the Zotero app on this machine, so the PDF lies in Zotero's own storage folder |
| The parse cache, `~/.cortex/.dev/var/read/parses/<citekey>/parsed_output.json` | A PDF's text, page by page | The parse script |

The vault is `~/.cortex/00-brain`. The PDFs stay in Zotero and are never copied.
Master's marks on a paper are master's annotations in Zotero. Every place the scripts use
stands in one file, `scripts/paths.py` of the skill `read-tools`.

## A lesson's index lines and boxes

A line of an `index.md` links a sub-topic's `index.md` or a chapter:
`- [ ] [<short title>](<nn>-<idea>.md): <one sentence>.` A topic's line links its `index.md` also
while that file is not written. A line whose chapter has no file plans it. A chapter's level is
the `level` line of its frontmatter.

**The boxes are master's, and they live in the vault.** `- [x]` means learnt. Master ticks a box
in Obsidian, in the vault's `04-learn`. In the project every box stays `- [ ]`, and no agent
ticks one. The merge to the vault keeps every box as the vault has it. What master has learnt is
read from the vault's `04-learn`, never from the project.

## What master reviews

Every changed file of a worktree waits for master on the hub's page, as a document, whether a
reader marked it or not. A reader marks it with `review` when it is ready.

| Doc | Checked first by |
|---|---|
| A paper's read, `openspec/papers/<citekey>.md` | the script `check_read.py`; an agent of another type only when master asks |
| A math chapter, `openspec/math/<category>/<Chapter>.md`; its folder is its category | the script `math_chapter.py check` |
| A topic's aim, `goal.md`; an `index.md`; a chapter at its points, at its text, and after every answer | an agent of another type, which records its clean check with the hub's `check` |
| The project's `constitution.md` | nobody: master is its first reader |

An item is named by its path from the worktree's top, such as
`openspec/papers/huang2DGaussianSplatting2024.md`. A paper's PDF is no item: master marks it in
Zotero, and a read takes those marks. The survey's record of a read,
`openspec/changes/read-<citekey>/records/survey.md`, is no item either: it is evidence, which
master reads on the page and decides nothing on.

## Who writes which file

| File | Written by |
|---|---|
| A doc of a worktree | the worktree's holder, and nobody else |
| The survey's record of a read, `openspec/changes/read-<citekey>/records/survey.md` | the read's reader |
| `openspec/constitution.md` | a reader, from master's words alone |
| A box of an `index.md` in the vault | master |
| `vault-merged.json`, and every file of the vault's `02-papers`, `04-learn` and `05-math`, save the upkeep's | the script `vault_merge.py`, run by the coordinator on master's word |
| The collections' pages and the upkeep's records in the vault's `02-papers/library`; a note's name | the upkeep's scripts, run by a job's agent for the rows master approved in the Console |
| A part of a note master changed; a note's `status`, `rate`, `interesting_rate`, frontmatter and highlights | master; the first three in Obsidian or by a press in the hub's Library, which writes that one line of the note |
| A file of the vault master edited after it was merged | master: the merge stops on it |
| The clean check of a lesson's doc | the checker, which writes no file |

## Never

- A status, progress or summary doc: what waits for master is the hub's inbox.
- A write into the vault or into Zotero by a reader. Two exceptions: a source master sends for a
  lesson, and the works of a paper's survey, added to Zotero's `00-waitlist` and to nothing
  else (skill `zotero-read`).
- A note of the vault's `02-papers` made or renamed by hand, or a second note there for one paper.
- A rule added to `constitution.md` or dropped from it without master's word, or anything in it
  that is no rule.
- A PDF, an extracted image or a clone of a paper's code in the project or the vault.
- Scratch, thinking or log files in a worktree: a read's working files lie in a temporary
  folder outside the vault and outside the project.
- A draft or a "what is due" file of a lesson: a level not asked for exists nowhere.
