---
description: How a topic of a lesson is advanced: level by level from its aim down to each chapter's text, the whole topic readable at every level, each level written only when master asks for it and only under an approved one, every point on its source, every doc checked by an agent of another type before master sees it.
---

# progressive-learn

How a topic is taught so that nothing is written for an aim, an outline or a point master has
not confirmed, and so that the whole topic can be read at every moment, at the grain master
approved so far. The steps, who does each and what master does are the rule `flow` ("A
lesson"); what each doc looks like is the skill `learn`. This skill is how the levels are
advanced and how the agents are put to it. The paths below are from the project's
`openspec/learn/`.

A level is started by master's asking, never by an approval.

## The picture

A topic comes in like a picture that loads coarse and sharpens: first what master will be able
to do, then its chapters as one line each, then every chapter's points, and only then the
words. At every moment the whole topic is there at the grain master approved so far. Never one
chapter written out beside four that have no points.

## The levels

Each settles one question for the whole topic and leaves the rest to the level below.

| Level | Doc | Settles | Holds nothing of |
|---|---|---|---|
| 1 aim | `<topic>/goal.md`, and the topic's line in the `index.md` above | What master wants to be able to do, which topics it rests on ("Rests on", the links between topics), on which sources, what is left out | any chapter |
| 2 outline | `<topic>/index.md` | Which ideas, in which order: every chapter as a short title and one sentence | a point |
| 3 points | every `<topic>/<nn>-<idea>.md`, `level: points` | What each chapter says, and what each statement stands on | prose, examples |
| 4 text | one chapter, `level: text` | How each point is taught: the idea, one example, links | a new point |

At any time, on any chapter: an Ask of master's on a line, answered in the chapter at that line
(skill `learn`, "An answer"). It is no level and moves none.

## The whole topic at every level

- **A level covers the whole of the one above, both ways.** Every part of the aim is carried by
  a line of the outline or named under "Left out"; every line of the outline has its chapter;
  every point has its text; and nothing on a level is without its line above.
- **What is left out on purpose is named as left out,** with one line why.
- **The reading test.** Read in order, without anything below them, the lines of one level tell
  the topic at that grain: the outline in a minute, the points of all chapters in about ten.
- **A topic may stop at any level.** What stands is whole at its grain, and master may mark it
  learnt there. Nothing follows by itself.

## One question per level, about one screen

- **A doc answers its level's question and nothing finer.** The aim names no chapter, the
  outline no point, the points no example. What its reader already sees of a lower level is at
  most one line in the Discussion of `goal.md` or `index.md`, never content.
- **One line is one sentence that could be read aloud:** what master can say after the chapter
  or the point, not what it "covers" or "discusses".
- **The first version holds the core only:** the aim about one screen, the outline three to
  seven lines, a chapter three to five points. It grows where master's comments ask, and as far
  as they ask.

## Only when master asks, and only under an approved level

- **An approval starts nothing.** When a level is approved and its worktree is merged, the
  coordinator starts nothing for the level below.
- **Master asks** in the coordinator's session, in master's words.

  | Master asks for | The doc above it | Written in the worktree |
  |---|---|---|
  | a topic's aim | none | `learn-<topic>` |
  | its outline | `<topic>/goal.md` | `learn-<topic>` |
  | every chapter's points | `<topic>/index.md` | `learn-<topic>`, for every chapter of the outline with no file; in a large topic, worktrees beside it at the same time, `learn-<topic>-<nn>` |
  | a chapter's text | that chapter at its points | `learn-<topic>`, or the chapter's own `learn-<topic>-<nn>` where the text is long |

- **The level above is approved first.** A level is started only when the doc above it is
  approved and merged into the project's main checkout: its worktree was settled, which means
  approved, sent, holding no comment and no note that waits. Until then the coordinator answers
  in one line with what waits, such as "the outline of Spherical Harmonics is in review: its
  points are written once you approved it and sent".
- **An aim has no doc above it:** it is started at once, for a topic that has none yet.
- **What stands already is not written twice.** Asking for an aim, an outline or a text that
  is written, or for points where every chapter has them, starts nothing: the coordinator says
  so in one line.
- **One level per asking.** The points of all chapters are one asking and are written in one
  go: by one reader while the topic is small, by several readers at the same time, each in a
  worktree of its own, where it is large (below, "As few agents as the work needs"). A
  chapter's text is asked chapter by chapter, in any order master chooses.
- **While master reviews, nothing is prepared.** Between two askings of master's no agent works
  ahead on a topic. Only master's comments and Asks are worked in, and a source master sends is
  saved. A reader ends its turn when its doc is in review.

## Every point on its source

- **A point is written from a source the reader opened, and names it** in its `From:` line
  (skill `learn`, "The source line").
- **A lesson stands on what lies in the vault or in Zotero.** The aim names the topic's
  sources; a chapter may stand on another one that lies there too, and names it in its `From:`
  line. A source from outside comes in only when master sends it: the coordinator has it saved
  at once in Zotero, in the collection `04-archives`, with its note in the vault's folder
  `04-archives`, and it is named from there (skill `zotero-read`, "A source master sends for a
  lesson").
- **A part with no source of master's is left out,** and a Discussion says so in one line. No
  agent fills it from what it knows.

## The doc above guides; a correction goes up

- **A lower doc is written from the one above it** and repeats nothing of it. The outline
  carries the aim, a chapter's points carry its line, a text says what its points say.
- **Work below does not change the doc above.** A better wording or a new idea found below
  stays where it was found, or is left out.
- **One exception: a contradiction.** Where work below shows that a line above cannot hold (a
  source says otherwise, no source of master's carries it, two chapters cannot both follow the
  outline), the reader stops that piece and no other, and opens the point in the upper doc's
  Discussion with its `**Propose**:` line, in its own worktree. The upper doc is then a changed
  file of that worktree: it is checked and waits for master with the rest. A reader in a
  worktree beside the topic's own (`learn-<topic>-<nn>`) changes no upper doc: it tells the
  coordinator the point, with the words it proposes, and the coordinator gives it to the holder
  of `learn-<topic>`. Once master settled the point (skill `learn`, "Proposals") and the upper
  doc stands approved again, the piece that was stopped goes on and what stands below is
  brought in step, each changed doc checked and put in review again: it is the rest of what
  master asked, no new level. A plain approval leaves the point standing, and the reader tells
  the coordinator in one line that the piece still waits on it.

## A change of an approved doc

- **It enters at the highest level it touches,** and comes down from there: a new aim of
  master's at `goal.md`, a clearer example at the chapter's text.
- **Master reads a changed doc as its change** since the approval before, which the hub's page
  marks. A change is therefore kept as small as what caused it.
- **It is never silent.** A changed file of a worktree waits for master on the page. Its reader
  has it checked and puts it in review again. Only the change master's note on an approval
  asked is settled without a second review, with `review` and `settle: true`, once the clean
  check of the other type stands on it.
- **What master asked for waits for no second word.** A wish of master's, said in a comment or
  in the coordinator's session, that changes several levels changes the doc it was said on at
  once and is proposed in every other doc it touches: in an aim or an outline as a point of its
  Discussion, in a chapter as the change itself, which master reads in its review. All are put
  in review together, and none holds another back.

## No way back up made by an agent

Nothing tests or places master, so nothing can show that a chapter is learnt but master.

- **Master ticks,** in the vault's `04-learn`. No agent sets a box: in the project every box
  stays `- [ ]` (rule `docs`).
- **No agent ticks, unticks, grades or reminds.** No quiz, no check section, no placement
  question, no review date, no cards.
- **A learnt chapter is looked at again only when master says so,** in the coordinator's
  session: a reader then does what master's words ask, in a worktree, checked and put in review
  as the chapter's change.

## As few agents as the work needs

The coordinator writes no doc of a lesson. A level's work is done by one reader, which holds the
level's worktree, and one checker of another type, which wrote none of it. The coordinator
starts both.

- **One level, one worktree, one reader.** The worktree `learn-<topic>` holds the level master
  asked for: the aim, the outline, every chapter's points in a small topic, or a chapter's
  text. `<topic>` is the name of the topic's folder. When the level is approved, the worktree
  is merged and removed; the next level master asks for gets a new worktree of the same name.
- **A piece gets a worktree of its own only when it is large:** a long chapter's text, in
  `learn-<topic>-<nn>`, where `<nn>` is the chapter's number; or large pieces that rest on
  nothing of each other and gain from being written at the same time, as the points of a large
  topic's chapters, shared among worktrees `learn-<topic>-<nn>`. Two worktrees never write the
  same file. The coordinator judges, and says in one line why when it opens more than one
  worktree for a topic.
- **Any type, and a change of type.** Master says which type reads. Master can give a level to
  another type in the middle: the new agent takes the worktree, and the hub gives it everything
  master left open. The checker is always of another type than the reader of the moment.
- **Comments reach the holder.** Master's comments on a doc reach the agent that holds its
  worktree, by the hub's `read`.
- **One checker per worktree** (role `checker`). It checks every doc of the level, and every
  later change of one. For the points of all chapters it is started when the reader has
  committed them all, on all of them together; a chapter changed after that is checked alone.
- **A source master sends has an agent of its own.** It saves that one source and writes no
  doc of a lesson; nothing it writes is checked or put in review, and the coordinator says to
  master in one line what was added.
- **Checked, then put in review.** The reader commits its doc and asks the coordinator for a
  checker, naming the file. The checker's points come to the reader by mail; the reader works
  them in and asks again, until a clean check stands. Then it marks the doc with `review`, and
  ends its turn. It does not wait for master.

## What the checker looks at

- **Ground:** every point has its `From:` line; the source lies in the vault or in Zotero, is
  there, and says what the point says: each number, each sign, each name. A value "worked here"
  is worked again. What an aim or an outline says of the topic is found in the sources the aim
  names; what master wants to be able to do, and what is taken as known, stands in no source
  and is read against master's words.
- **Coverage:** both ways against the doc above. The outline carries the whole aim, the points
  cover their line of the outline and nothing beyond it, every point has its text.
- **Grain:** nothing of a lower level in it (no chapter in an aim, no point in an outline, no
  prose in points, no new point in a text), and about one screen.
- **Agreement:** no line against the aim, the outline or a chapter beside it; nothing rests on
  a chapter or a topic that is not marked learnt without saying so.
- **Master's marks:** every Ask answered at its passage, with master's words unchanged; the
  approved points of a text word for word; every passage master approved (a comment of kind
  `approve`) unchanged, a proposal so approved merged in its words; every box `- [ ]`.

## Where a topic stands

It is read from the files and the hub, never from a status doc. The coordinator calls `items`
for the project and looks at the main checkout's `openspec/learn/`.

| What stands | The coordinator |
|---|---|
| Master asks for a level, and the level above is merged in the main checkout | opens `learn-<topic>` and starts a reader of the type master wants |
| Master asks for a level, and the level above is still in a worktree: in review, holding comments, approved and not sent, or not written | starts nothing, and says in one line what it waits for |
| Master asks for what stands already | says so in one line |
| A worktree that is `settled` | merges it and removes it; starts nothing below it |
| A doc `commented`, or `approved` with a note that waits | nothing: the hub woke the worktree's holder. A worktree with no holder gets one |
| A doc in `needs_review` | leaves it with master |
| A reader asks for a checker | starts one of another type in that worktree |

What the hub's state does not say is read from the files:

- **A chapter's level is the `level` line of its file.** A chapter with no file, or an empty
  one, is planned by its line of the outline. An approved chapter at `level: points` has had no
  text yet.
- **A topic's level is the lowest doc that exists:** a `goal.md` alone is a topic at its aim; an
  `index.md` whose chapters have no files, one at its outline.
