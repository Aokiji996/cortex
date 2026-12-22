---
description: The docs of a lesson in the project library: a topic's aim, its outline, a chapter at its points and at its text, the source line under every point, an answer to an Ask, the proposals and the Learnt marks.
---

# learn

What each doc of a lesson looks like. How the levels are advanced, and which agent is put to
which doc, is the skill `progressive-learn`; where the files lie and who writes which, the rule
`docs`; the steps and what master does, the rule `flow` ("A lesson"). A reader writes one doc at
one level, the one asked, and nothing of the level below. The paths below are from the
project's `openspec/learn/`.

## Read first

- **The library, from the top:** the index files from the root `index.md` down to the topic, and
  the topic's own docs.
- **The sources,** each one opened: for an aim, what master named, and where master named
  none, what the vault and Zotero hold on the topic (the math folder's chapters, the papers'
  notes, the lessons already there); for every other doc, what the topic's aim names under
  "Sources". A topic that nothing of master's carries has no aim to write: the reader asks
  master with `ask`, each option with an example.
- **Teach from what is marked `- [x]`,** and never assume what is not: what the topic needs and
  master has not learnt is said under "Rests on", never passed over. The marks are read from
  the vault's `04-learn`, where master ticks them; in the project every box is `- [ ]`.

## The aim: `<topic>/goal.md`

About one screen, five parts, and no chapter named:

```markdown
# Spherical Harmonics

## Aim
Read the view-dependent colour part of a splatting paper and say what the 16 numbers per colour
channel of a Gaussian do.

You have it when you can:
- say why degree 3 means 16 numbers per colour channel, and 48 for RGB;
- compute a Gaussian's colour at degree 1 by hand, from four coefficients and a view direction;
- say what a low degree keeps and what it loses.

## Rests on
- Vectors and unit directions: taken as known.
- Orthonormal bases: no lesson yet; the one fact needed is taught here.

## Sources
- [[3D Gaussian Splatting#View-dependent color with spherical harmonics]], your math chapter:
  its sections "Real spherical harmonics" and "Color of a Gaussian".

## Left out
- Rotating the coefficients: not needed to read a colour.
```

- **`## Aim`:** one or two sentences of what master wants to be able to do, in master's words
  where master gave them; then "You have it when you can:" and two to four plain lines. They
  make the aim concrete and are never boxes: nothing of a lesson is checked off.
- **`## Rests on`:** one line per topic this one rests on. A topic of the library that has its
  aim is a link to it, `[Fourier series](../fourier-series/goal.md)`, with what is needed of it;
  no link is written to a file that is not there. A topic with no lesson is plain words, with
  "no lesson yet" and what this topic does about it. What the reader takes as known without a
  mark is said as "taken as known": master's level is set this way, with no question back, and
  master corrects it by a comment. A line that says "no lesson yet" is brought in step when its
  topic has got an aim and this aim is changed for another reason, or when master asks; an
  approved aim is not opened again for it.
- **`## Sources`:** what the lesson stands on, each a link master can open, and only what lies
  in the vault or in Zotero (below, "The source line").
- **`## Left out`:** what the topic does not teach, one line why each.
- **The topic's place** is what master's words say: a new folder at the top of
  `openspec/learn/`, or a sub-topic folder inside a topic already there. The folder's name is
  the topic in lower case with hyphens.
- **With the aim, the topic's line** is added to the `index.md` above it:
  `- [ ] [Spherical Harmonics](spherical-harmonics/index.md)`. It links the outline, also while
  that is not written. A learn folder with no `index.md` yet gets one, holding that line. The
  aim and the changed `index.md` are checked and put in review together. A line that stands
  there already is left as it is.

## The outline: `<topic>/index.md`

```markdown
# Spherical Harmonics

Aim: [goal.md](goal.md)

- [ ] [Sum of basis functions](01-sum-of-basis-functions.md): a function on the sphere is a weighted sum of fixed basis functions.
- [ ] [Bands](02-bands.md): band l has 2l+1 of them, so bands 0 to 3 hold 16.
- [ ] [Orthonormal](03-orthonormal.md): they are orthonormal, so a coefficient is one integral.
- [ ] [Cutting at a low band](04-band-limit.md): cutting at a low band keeps the smooth part and loses sharp highlights.
- [ ] [Colour of a Gaussian](05-colour-of-a-gaussian.md): a Gaussian's colour is that sum at the view direction, plus 0.5, clamped at 0.
```

- **`# <Topic>`, the line `Aim: [goal.md](goal.md)`, then three to seven lines,** one per
  chapter, in teaching order:
  `- [ ] [<short title>](<nn>-<idea>.md): <one sentence master can say after the chapter>.`
- **The sentence states.** It never says what a chapter "covers". Read in order, the lines are
  the topic in one minute.
- **Every part of the aim is carried by a line** or named under the aim's "Left out", and every
  line is found in the aim's sources.
- **More than seven: sub-topics.** A sub-topic's line is written the same way and links
  `<sub-topic>/index.md`; it plans the sub-topic, whose aim is written when master asks for it.
- **No file of a chapter is made.** A line plans its chapter until master asks for the points.

## A chapter at its points: `<topic>/<nn>-<idea>.md`

```markdown
---
level: points
---
# Bands

## Band $l$ is the $2l+1$ harmonic polynomials of degree $l$ in $x, y, z$, kept on the unit sphere
From: [[3D Gaussian Splatting#Real spherical harmonics]], "Band $l$ consists of the $2l+1$ harmonic homogeneous polynomials"

## Bands 0 to $L$ together hold $(L+1)^2$ functions: 1, 4, 9, 16
From: [[3D Gaussian Splatting#Real spherical harmonics]], "Bands $0..L$ contain $(L+1)^2$ functions"

## Band 0 is one constant, 0.2821; band 1 is three: $-0.4886\,y$, $0.4886\,z$, $-0.4886\,x$
From: [[3D Gaussian Splatting#Real spherical harmonics]], the table's rows 0 to 3

## 3DGS stops at band 3: 16 numbers per colour channel of a Gaussian, 48 for RGB
From: [[3D Gaussian Splatting#Color of a Gaussian]] ($L = 3$); worked here: 3 × 16 = 48
```

- **The frontmatter's `level: points`, then `# <short title>`,** the words of the chapter's link
  in the outline.
- **Three to five points,** each a `## ` heading: one sentence that could be read aloud. Read in
  order, they are the chapter without its text.
- **Under every point its source line,** then an empty line. No prose and no example.
- **The points cover the chapter's line of the outline and nothing beyond it.** A chapter builds
  on the chapters before it in its outline, and outside its topic only on what is marked
  learnt or named under the aim's "Rests on".
- **No other `## ` heading stands in a chapter:** each one is read as a point.

## The source line

The first paragraph under every point is one line that starts `From: ` and names what the point
stands on, so that master can open it and the checker can compare it.

| The source | Written as |
|---|---|
| A doc of the vault | a wiki link with its section, and the words, the row or the equation meant: `From: [[3D Gaussian Splatting#Real spherical harmonics]], the table's rows 0 to 3` |
| A paper of Zotero | a link to its note in the vault's `02-papers`, with the page of the PDF; a paper with no note yet by its title and its key in Zotero, with the page |
| A source master sent | a link to its note in the vault's folder `04-archives`, with the page of its PDF, or for a page that has no PDF the words meant: `From: [[Stupid Spherical Harmonics (SH) Tricks]], page 4` |
| Another chapter of the library | a link to it, with the point meant |
| A value worked out here | the source of what it is worked from, then "worked here:" and the working in one line |

- **The reader opens every source it names:** a doc of the vault as its file, a paper through
  the session's `zotero` tools or its note; a source master sent the same way, and one that has
  no PDF at the address its note holds. No PDF is copied into the vault.
- **Only what lies in the vault or in Zotero.** The reader finds and names no source from
  outside by itself, and writes nothing it knows but can name no source of master's for. The
  part is left out, and a Discussion says so in one line with no `**Propose**:` line, such as
  "no source of master's for the Fourier picture": the Discussion of the aim or the outline
  that is being written, and for a chapter the outline's, through the coordinator.
- **A source from outside comes in when master sends it.** An agent the coordinator starts for
  it saves it at once in Zotero, in the collection `04-archives`, and writes its note into the
  vault's folder `04-archives` (skill `zotero-read`, "A source master sends for a lesson").
  Master's sending it is master's word: nothing waits for a review. It is named once it lies
  there, by a link to that note. The reader of a lesson's doc saves no source itself: a source
  master named that is not there yet is a line to the coordinator.

## A chapter at its text

The same file, with `level: text`. Under each point, after its `From:` line and an empty line:

```markdown
## Band 0 is one constant, 0.2821; band 1 is three: $-0.4886\,y$, $0.4886\,z$, $-0.4886\,x$
From: [[3D Gaussian Splatting#Real spherical harmonics]], the table's rows 0 to 3

Take the direction straight along $y$: $(x, y, z) = (0, 1, 0)$. The three band-1 functions give
$-0.4886$, $0$ and $0$: only the first one answers. So band 1 is three numbers that say how much
the function leans along each axis.
```

- **The idea, one example, and links** to the chapters it builds on; short enough that the whole
  chapter is read in a few minutes. A formula, a table or a diagram stands where it carries the
  idea better than words.
- **No point is added, moved or reworded.** The points master approved stand word for word, with
  their source lines, and master reads the text as the file's change since that approval.
- **What the text says beyond its point's source** has a `From:` line of its own, after the
  paragraph it holds for.
- **An answer that stands in the chapter stays** where it is, unchanged.

## An answer

An Ask is master's question on a line of a chapter, at its points or at its text. On a chapter
in review it is a comment of kind `explain`. On a finished chapter, master tells the coordinator
the line and the question, and your task names both. It is answered in the chapter and nowhere
else, as a callout that keeps master's words above the answer:

```markdown
> [!question] Why the minus on y and x, and none on z?
> The signs are a convention, the Condon–Shortley phase, which the reference code's constants carry.
> They change no picture: the coefficients are learnt, so one learnt against $-y$ comes out with the other sign.
>
> From: [[3D Gaussian Splatting#Real spherical harmonics]], "The signs carry the Condon–Shortley phase" and "It learns the coefficients directly by gradient descent"; worked here: $k\cdot(-0.4886\,y) = (-k)\cdot 0.4886\,y$
```

- **Where:** right after the block the comment points at (its paragraph, list, formula or
  table). A comment on a point's heading is answered right after that point's `From:` line, so
  that the source stays the first line under its point.
- **The title is master's words, unchanged;** "Explain this passage" where master wrote none.
- **The answer is as short as carries it,** and ends with a `From:` paragraph of its own, after
  an empty `>` line. It stands on the sources as every point does.
- **No source of master's answers it:** the callout says so in one line in place of the answer
  (what was opened, and that it does not say), and its last paragraph reads
  `From: no source in the vault or in Zotero`. Nothing is answered from outside them.
- **Nothing else changes:** no point, no other answer, nothing master wrote. In a chapter at its
  points the answer stands under its point, and the chapter stays `level: points`.
- **Several Asks** get one callout each, in the order they were asked. An answer stays in the
  chapter for good; it goes only on master's word.
- **Asked in the coordinator's session:** the question is answered the same way, in a worktree
  the coordinator opens for it, at the passage master names; its title is master's question.
- Any other comment is worked in at its line, as the flow says. The changed chapter is checked
  and put in review again; master reads the answer as its change.

## Proposals

`goal.md` and `index.md` may end with `## Discussion`; a chapter has none.

```markdown
## Discussion

### Chapter 04 cannot follow its line
The source says it of degree 3 only, and names no other band at which a highlight is lost.

**Propose**: Cutting at band 3 keeps smooth view-dependent effects and loses sharp highlights.
```

- **A point that changes the doc** carries a line `**Propose**:` with the words as they are to
  stand in the body: what work below showed to be wrong above, or what a wish of master's said
  on another doc means here. The doc is checked and put in review again with the point.
- **A point that is a note** carries no `**Propose**:` line: what is missing (no source of
  master's for a part), or one line of what the reader already sees of the level below. Its
  reader takes it out with the doc's next change once it no longer holds: the source came, the
  level below is written.
- **Master settles a point:** a comment has it merged or dropped, and the doc comes back in
  review; a note on the approval has it merged as the note's small change, settled with no new
  review (rule `flow`). A comment of kind `approve` on a `**Propose**:` line or its point
  approves that one proposal: it is merged into the body, in the words proposed, and removed
  from the Discussion; the doc's other proposals stand, and the doc comes back in review as
  after any comment. An approval that says nothing of a point leaves it standing, and the body
  holds. A point that was merged or dropped leaves no trace.
- **No agent writes a todo.**

## Learnt

A box is ticked by master, in Obsidian, in the vault's `04-learn`. In the project every box is
`- [ ]`: a reader writes each line so and never ticks one. The merge to the vault keeps every
box as the vault has it (rule `docs`). An approval sets no mark, and a topic may be marked
learnt at any level, once it is in the vault.

## Small things that hold

- **An empty chapter file or `index.md` in the vault** (Obsidian makes one when a link to it is
  clicked) is still not written: the merge to the vault writes into it.
- **A chapter keeps its file's name** when the outline's order changes later: the order is the
  order of the outline's lines, and the hub and the merge to the vault know a chapter by its
  path.
- **Every change is committed at once,** the reader's own files only (rule `git`).
- **A doc is put in review** with `review` and `need: true`, the item its path from the
  worktree's top, such as `openspec/learn/spherical-harmonics/goal.md`, by its reader, once the
  clean check of an agent of another type stands on it as it is now.
