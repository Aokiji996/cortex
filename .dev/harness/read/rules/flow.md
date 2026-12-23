---
description: How read work goes: a paper's read, a math chapter and a lesson, each from master's word through a worktree, its check, master's review and the merge into the project, the merge to the vault that master alone asks for, and the library's upkeep, each task a job of the Console whose writes wait for master's decision on its preview.
---

# The flow

Master asks for read work in the coordinator's session. Every piece is done in a worktree of
the project `library`, by one agent that holds it. Master reviews the docs on the hub's page.
What master approved is merged into the project, and reaches the vault only when master says so.

| What you need | Where it is said |
|---|---|
| Which docs there are, where, and who writes which file | rule `docs` |
| The rules this project must obey | the project's `openspec/constitution.md` (rule `docs`, "The constitution") |
| What a paper's read and its note look like | rule `paper-note` |
| How a paper is read and revised | skill `paper-read` |
| A math chapter | skill `math-distill` |
| A lesson: how its levels are advanced | skill `progressive-learn` |
| A lesson: what each of its docs looks like | skill `learn` |
| A source master sends for a lesson | skill `zotero-read` |
| The library's upkeep: a task of the Console from take to report | skill `console`, and the skill of the task's kind ("Upkeep" below) |
| The scripts, their environment and tests | skill `read-tools` |
| Searching papers, Zotero, citations, judging a paper | menu `research`, through the skill `cortex` |
| Commits | `~/.cortex/.dev/library/rules/git.md` |
| What the hub records, and its tools | `~/.cortex/.dev/contract/README.md` |
| What your own kind of agent does | your role: `agents/reader.md` or `agents/checker.md`; a Console job's agent, the skill `console`; the coordinator's is the command `/cortex-read` |

**The constitution comes first.** Every agent reads the project's `constitution.md` in full right
after its role, before any work, and every step below obeys every rule of it. A project that has
none is worked on under these rules alone.

## At a glance

| Step | What happens | Who | Master |
|---|---|---|---|
| 1 | A piece of work is asked: a paper, a math chapter, a level of a lesson | master | says it in the coordinator's session |
| 2 | A worktree is made, and an agent of the type master wants is started in it | the coordinator | |
| 3 | The doc is written at its place, checked and put in review | the reader that holds the worktree | comments or approves on the page, and presses Send |
| 4 | Comments: the doc is changed, checked and put in review again | the same reader, woken by the hub | comments, approves |
| 5 | Everything in the worktree is approved and sent: it is merged into the project and removed | the coordinator | |
| 6 | The merge to the vault | the coordinator, with one script | says "merge to the vault" |

- **One worktree, one holder, one piece.** Its name says the piece: `read-<citekey>`,
  `math-<topic>`, `learn-<topic>`. Only the coordinator makes a worktree or starts an agent.
- **The reader writes the doc itself,** at its final place in the worktree. Nothing is written
  into the vault while the work goes on.
- **Any type can read:** Claude Code (`cc`), Codex (`cx`) or Antigravity (`ag`), as master says.
  Master can move a piece to another type in the middle: the new agent takes the worktree, and
  the hub gives it everything master left open.
- **A race:** master has two or three types read the same paper, each in a worktree of its own
  (`read-<citekey>-cc`, `read-<citekey>-ag`). Master approves one; the others are dropped.
- **Taking work back:** master says so, and the coordinator drops the worktree. Nothing of it
  reaches the project.

## A paper's read

- **Asked** by its title, its citation key or its key in Zotero; several papers; a collection.
  Several papers are read one after the other, in master's order, unless master says to read
  them at the same time. For a collection, the coordinator names its papers and their order to
  master in one line before the first is read.
- **A paper has one open read.** A paper whose read waits in a worktree is not read a second
  time, save in a race. A paper with no PDF is not read, and the coordinator says so.
- **Surveyed before it is read.** Before anything of the read is written, the reader surveys
  the works around the paper (skill `paper-read`, `references/survey.md`): the baselines it
  builds on and compares against, the earlier work each innovation comes from, traced back to
  its root, and the close competing works. It opens the works themselves, at most 15 for one
  paper and a chain at most three works back; a work is opened when its abstract, its
  introduction and the core of its method were read. Baselines and Core innovations are
  written from the works as the reader opened them. Where the paper's account of a work
  differs from the work itself, the read says so.
- **The survey's works go into Zotero.** A work the reader opened and the read uses, which
  Zotero does not hold, is added to Zotero's collection `00-waitlist`, together with its PDF
  (skill `zotero-read`, "The works of a paper's survey"). Master's standing word covers this
  write, for every paper: it waits for no preview.
  - **Through the Zotero app on this machine,** so that the PDF lies in Zotero's own storage
    folder like master's other papers, and never in the online storage of zotero.org. It needs
    Zotero open and writing allowed once by master ("Always Allow" in Zotero's dialog). Without
    them nothing is added, and the reader's line says in one line what master must do.
  - **Whether Zotero holds it is seen first,** in the whole library, every collection, also
    those the collections' pages leave out (`00-project`, `00-test`, `00-waitlist`): by the
    DOI, by the arXiv number whatever its version, and by the title with the first author,
    compared without case, punctuation and LaTeX marks, so that a preprint and its published
    paper are one work. A work that is there is never added again, moved or changed: the read
    uses the key of the item that exists. The look is made again right before each write,
    under one lock, so that two surveys at the same time do not add one work twice.
  - **Every item the survey adds has its PDF.** The PDF is got first, free and lawful (arXiv,
    the publisher's open access, the authors' page, an open repository), and is a real PDF;
    after the write the new item is looked at, and one that did not get its PDF is removed
    again. A work with no such PDF is not added: the survey's record and the reader's line to
    the coordinator name it as `not added: no PDF found`, with its title, authors, year and
    link, so that master can add it by hand.
  - **The reader tells the coordinator** the number of works added and their titles, and the
    works not added; the coordinator tells master.
- **The survey's record** is `openspec/changes/read-<citekey>/records/survey.md` in the
  worktree: the works, what each was opened for, the chains, what could not be opened and what
  was added to Zotero. It is evidence, as the hub takes everything under a change's `records`
  folder: master reads it on the page, and it is never put in review. The read stays the one
  reviewed file.
- **The read** is written as the skill `paper-read` says, into the file the rule `paper-note`
  fixes: the Contents, the core components, the AI score, the code link, the project page's
  link when the paper has one, and the math topics it proposes.
- **Checked before master sees it.** `check_read.py` is run on the file. An error is fixed
  before the read is put in review; a warning is fixed, or left where the paper gives no ground
  to fix it. The reader holds the read against every rule of the constitution itself. No second
  agent checks a read: master is the first reader of its content. An agent of another type
  checks it only when master asks.
- **A paper that cannot be read** (no text in its PDF, a broken file) is asked of master with
  `ask`: what the reader found, and what master can do.
- **A read again:** a paper read before has its file in the project. The reader changes that
  file, and master reads the change.

## Comments

- **The comments reach the worktree's holder in master's words,** by the hub's `read`, each
  with the passage it points at.
- **Comments are worked from, not written down.** All of them are read together, as intent; the
  doc is changed wherever they reach and left as it was elsewhere. Where a comment contradicts
  the paper or the source, the paper wins and the page is cited. A quick reject ("rejected", no
  words) means: read the paper again and look at the whole doc.
- **Two comments have a fixed meaning,** told by the comment's `kind`, never by its words:
  - **`explain`** ("Explain this passage") is answered by writing the explanation into the doc
    at that passage, as short as carries it, right after it. Never as an answer anywhere else:
    nothing else keeps it. In a lesson's chapter it is an Ask: master's words are kept above the
    answer, and the answer names its source (skill `learn`, "An answer").
  - **`approve`** ("Approve") approves the passage it is on and nothing beyond it: that passage
    stays word for word in the changed doc and every later one. It is no decision on the doc. On
    a `**Propose**:` line of a lesson's aim or outline, or on its point, it approves that one
    proposal, which is merged into the body (skill `learn`, "Proposals").
- The changed doc is checked again and put in review again, which drops the comments.
- **What holds for every paper goes into the skill.** Before a read or a math chapter is put in
  review again, its reader writes the points of the comments that hold for every paper or
  chapter into the skill that made it (skill `skill-update`).

## Approval

- **An approval is told to the holder at master's Send,** by the hub's `read`.
- **An approval with master's note** asks a small change that needs no new review, such as a
  word of the core components. The reader makes that change and nothing else, checks the doc as
  before, commits, and calls `review` with `settle: true`. A note that asks more than a small
  change is asked of master first, with `ask`. Comments are no note.
- **An approval that still holds comments** is worked in first: the doc is changed and put in
  review again.
- **When every doc of the worktree is approved and sent,** the reader says `done`, and the
  coordinator merges the worktree into the project's main checkout and removes it.
- **Nothing touches the vault.** A merged doc is finished, and it stays in the project until
  master asks for the merge to the vault.

## A math chapter

| Step | What happens | Who | Master |
|---|---|---|---|
| 1 | A read proposes general math as topics, in its `## Math topics` | the read's reader | |
| 2 | A topic gets a chapter | master | names it in the coordinator's session |
| 3 | The chapter is written at `openspec/math/<category>/<Chapter>.md`, checked by its script, put in review | a reader, in the worktree `math-<topic>` | comments, approves: the chapter and its category, which is its folder |
| 4 | The worktree is merged into the project | the coordinator | |

The topics a read proposes are filed in the vault's `05-math/topics.md` when that read is merged
to the vault. Master keeps that file.

## A lesson

A topic is taught level by level: the whole topic is there at every level, at the grain master
approved so far. How the levels are advanced is the skill `progressive-learn`; what each doc
looks like, the skill `learn`.

| Level | Doc | Master asks for it | Master on it |
|---|---|---|---|
| 1 aim | `<topic>/goal.md`, and the topic's line in the `index.md` above | by naming the topic | comments, approves |
| 2 outline | `<topic>/index.md`: every chapter as one line | "the outline of <topic>", "next level" | comments, approves |
| 3 points | every chapter of the outline: its points, each with its source | "the points of <topic>", "next level" | comments, approves, chapter by chapter |
| 4 text | one chapter: the text under its approved points | "write chapter 02 of <topic>" | comments on any line; approves when nothing is left to ask |

- **One level is one worktree,** `learn-<topic>`, with one reader. Large pieces that rest on
  nothing of each other may be written at the same time, each in a worktree of its own,
  `learn-<topic>-<nn>` (skill `progressive-learn`, "As few agents as the work needs").
- **Nothing is written before master asked for it.** An approval starts nothing. A level is
  written when master asks for it in the coordinator's session, and only once the level above
  it is approved and merged into the project. Nothing of a lower level is drafted, sketched or
  kept ready meanwhile.
- **Every point names its source,** in a line `From:` under it. A point whose source the reader
  did not open is not written.
- **A lesson stands on what lies in the vault or in Zotero.** A source from outside comes in
  only when master sends it, and is named from where it was saved. No agent finds or names an
  outside source by itself. A part that has no source of master's is left out, and a Discussion
  says so in one line (skill `learn`, "The source line").
- **A source master sends is saved at once.** A link, a PDF or a title master sends in the
  coordinator's session is saved by an agent the coordinator starts for it: one item in Zotero,
  in the collection `04-archives`, and its note in the vault's `04-archives` (skill
  `zotero-read`). Master's sending it is master's word for this write: nothing is put in review
  and nothing more is asked. It is the one write to the vault that waits for no merge; to
  Zotero, the works of a paper's survey are the one other write that waits for no preview
  (above, "A paper's read"). Saving it writes no doc of a lesson and starts no level.
- **Checked by another type before master sees it.** Every doc of a lesson, at every level and
  after every change, is checked by an agent of another type than its reader's (role
  `checker`): against its sources, its level and the constitution. Holding no point, the
  checker records its clean check with the hub's `check`, and only then does the reader put the
  doc in review. The hub refuses no document for want of a check; the rule holds all the same.
- **Comments are worked from as on a read** (above, "Comments"). The changed doc is checked,
  then put in review again.
- **Ask on a line.** On a chapter in review, master asks with an `explain` comment on the page.
  On a finished chapter, master tells the coordinator the line and the question; the
  coordinator opens a worktree, the answer is written into the chapter at that line, checked,
  and master reviews it as the chapter's change. Nothing is answered anywhere else.
- **Approve and Learnt.** Master's approval of a lesson's doc means that nothing is left to ask
  on it now. It marks nothing as learnt and starts nothing. A chapter is marked learnt by master
  alone, by its box in the vault (rule `docs`).
- **No questions back, no schedule.** A lesson never tests or places master: no quiz, no check
  section, no placement questions, no graded answer. Nothing is due and nothing reminds. A
  learnt chapter is looked at again only when master says so. A choice that is master's is
  still asked with `ask`: a source that cannot be opened, a point the reader and the checker
  cannot agree on.

## Upkeep

The library's upkeep: finding papers, the venues of arXiv papers, the collections' pages and the
notes' names, the import of papers into Zotero. It is no read work: it has no worktree, no doc
in review and no merge. Each task is a job of the Console, kept by the papers service.

| Kind | Started | Skill |
|---|---|---|
| `search`: Search for papers | Console, or in words | `search-paper` |
| `gmail_check`: Check Gmail subscriptions | Console, or in words | `gmail-check` |
| `venue_watch`, `venue_state`, `venue_resolve`, `venue_undo` | Console, or in words | `venue` |
| `sync`: Sync the library | Console, or in words | `sync` |
| `import`: Import candidates | Candidates, on the papers master ticked | `import-candidates` |
| Zotero's duplicates, its published preprints, its papers in no collection, and its cleaning | in words only; no job | `zotero-upkeep` |

| Step | What happens | Who | Master |
|---|---|---|---|
| 1 | A task is asked | master | starts it in the Console of the hub's page, or says it in the coordinator's session, which makes the job |
| 2 | One agent is started for the job, `j-<the job's number>`, in the project's folder | the coordinator, told of the job by one line through the hub | |
| 3 | The job is taken and worked, its progress said in one line | the job's agent, with the skill `console` and the skill of its kind | sees the line in the Console |
| 4 | What it would write is sent as a preview, one row per change; the agent ends its turn | the job's agent | ticks rows and approves them, or drops the preview, in the Console |
| 5 | Exactly the ticked rows are carried out, or nothing | the job's agent, told of the decision by the coordinator | |
| 6 | The job ends with one report: what was written and what was not | the job's agent | reads it in the Console |

- **The eight kinds are started in the Console,** or asked for in words in the coordinator's
  session, where the coordinator makes the same job. Either way the task shows in the Console,
  and its preview is decided there and nowhere else.
- **The upkeep of what Zotero holds is no job.** Master asks for it in words, sees its numbered
  rows in the chat and decides them there, by their numbers. It needs no project and no Console.
  All else holds as for a job: exactly the approved rows are written, and nothing repeats.
- **One job, one agent, no worktree.** The agent runs in the folder of the project `library`
  and writes no file of it. Its working files lie in a temporary folder outside the vault and
  outside the project. It takes no worktree of the hub and puts nothing in review.
- **A task's writes wait for master's decision on its preview:** the agent sends what it would
  write to Zotero or the vault, one row per change, and ends its turn; master ticks rows in the
  Console and approves them, or drops the preview; the agent then carries out exactly the
  ticked rows, or writes nothing.
- **Papers found wait as candidates.** A search or the mail check writes nothing: its papers
  are filed as one run of candidates in the page's Candidates. Master ticks the ones to keep,
  drops the others, and imports the ticked ones into a Zotero collection, which is an `import`
  task of its own, with its own preview.
- **Master stops a job in the Console.** Its agent stops at once and hands in one report of what
  was written until then.
- **Nothing repeats.** A task runs once. One that should come again is asked again.
- **What a script of the harness alone writes needs no preview:** the venue watch's record, the
  result of a venue resolution that an undo reads, the mail check's watermark once its run is
  filed.
- **The vault's notes are not upkeep's to make.** A paper's note is made by the plugin when its
  read is merged to the vault. A sync renames notes and writes the collections' pages; it makes
  none.

## The merge to the vault

It happens only on master's word: "merge to the vault", for everything finished, or for the
things master names. The coordinator runs one script, `vault_merge.py`, from the project's main
checkout: first its dry run, then the merge (skill `read-tools`, "The merge to the vault").

| Finished in the project | Goes to |
|---|---|
| A paper's read | its note in the vault's `02-papers`: the regions `core_components` (the project page's line first, when the read holds one) and `contents`, and the lines `ai_score`, `code_url` and `project_url` (added after `code_url` in a note whose block has no such line yet). The topics it proposes are filed in `05-math/topics.md` |
| A math chapter | the vault's `05-math/<category>/<Chapter>.md` |
| A lesson's docs | the vault's `04-learn/<topic>/…` |

- **Master's own parts are never changed:** a note's `status`, `rate` and `interesting_rate`,
  its highlights, and a part of a note master edited. The script leaves such a part as it is
  and says which.
- **A file master edited in the vault since the last merge is master's.** The script stops on
  that file, says so, never writes over it, and goes on with the others. To keep master's edit,
  it is brought into the project by a worktree; then the two agree and the next merge takes it.
- **The boxes of an `index.md` are master's.** The script never changes one, and a ticked box
  is no edit.
- **A missing note is made by the plugin,** which needs Obsidian running with the vault open.
- **The script records what it wrote** in `vault-merged.json` in the main checkout, and commits
  it. That record is how it tells master's edits.

## Asking master

A choice that is master's is asked with the hub's `ask` by the reader that holds the worktree:
one question with two to four options, each with a line of what choosing it means and an
example. All open questions of the piece go together. A checker cannot ask: it tells its point
to the reader, who asks.

## Never

- A todo block, a status doc, a record of what an agent did, scratch files in a worktree.
- Work that breaks a rule of the project's constitution, or a rule of it written, changed or
  dropped without master's word.
- A write into the vault before master asked for the merge, or two open reads of one paper
  outside a race.
- A change to a part master changed, or to a note's `status`, `rate`, `interesting_rate`,
  frontmatter or highlights.
- A number, a dataset, a comparison, an implementation detail or a link the paper does not give,
  save what the survey found in another work the reader opened, said as that work's.
- A statement about another work that rests on a work the reader did not open, or a read
  written before its survey.
- A paper's released code run, built, installed or imported.
- A write to Zotero, save four. For a source master sends for a lesson, master's sending it is
  the approval: of that one item and its note, and of nothing else. A job of the Console writes
  the rows master approved in that job's preview, and no other. The upkeep of what Zotero holds
  writes the rows master approved in the chat (skill `zotero-upkeep`). A paper's reader adds the works
  its survey opened and its read uses, which Zotero does not hold, to the collection
  `00-waitlist`, on master's standing word: new items in that one collection, each with its
  PDF, and nothing of an item that is there moved, tagged, changed or deleted.
- A work added to Zotero that Zotero already held, an item of a survey left without its PDF,
  a PDF taken past a wall, or a PDF written to Zotero through its web API.
- An item of Zotero deleted outright: it leaves through Zotero's trash, for a row master approved.
- A write of upkeep to Zotero or the vault before master approved its row, a preview decided by
  an agent, or a job that runs again by itself.
- A level of a lesson written, sketched or kept ready before master asked for it, also not after
  an approval.
- A point of a lesson without its `From:` line, with a source the reader did not open, or with a
  source from outside that master did not send.
- A lesson's doc put in review that an agent of another type has not checked as it is now.
- A question that tests or places master in a lesson, a review date, a reminder, flashcards.
- A box of a lesson ticked by an agent.
