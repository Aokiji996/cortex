---
description: How a paper of Cortex is written: where its files lie, what the files of a writing change hold, the template, who changes which file, what a paper may stand on, citations, images, the build, what a text must hold before it is put in review, the check, and the passes.
---

# The rule paper

A paper is everything written with LaTeX on a standard template: a manuscript, a thesis, a
proposal, a report. Each paper is a project of its own, `~/.cortex/03-present/<paper>`,
made with `~/.cortex/.dev/bin/cortex new <paper> --paper`. It is managed with
OpenSpec, like a research project: a piece of writing work is one change.

This rule says what holds for every paper. How a text is written, cited, drawn and reviewed is
no part of it: the skills for that are reached through the menu `academic-writing` (skill
`cortex`). How the PDF is built and checked is the skill `paper-build`, beside this rule:
`~/.cortex/.dev/harness/write/skill/paper-build/SKILL.md`.

## Where everything lies

```
03-present/<paper>/
└── openspec/
    ├── config.yaml             stock OpenSpec with the preset "paper"
    ├── constitution.md         this paper's own rules, when master gave any
    ├── specs/paper/spec.md     what is settled: the sections and what each must say
    ├── changes/<change>/       one piece of writing work
    │   ├── proposal.md         what the paper claims, to whom, on what evidence
    │   ├── specs/paper/spec.md the sections, the main figures and tables (a delta)
    │   ├── design.md           each section's points, paragraph by paragraph
    │   ├── tasks.md            the order of writing, then the passes
    │   └── findings/           saved searches, notes, copied records: read, never reviewed
    └── paper/                  the paper itself, on the template master copied there
        ├── <main>.tex          the main file: the .tex that holds \documentclass
        ├── <main>.pdf          built by the hub, kept in git
        └── sections, figures, the bibliography, the template's style files
```

Master reviews every file a change adds or alters, on the hub's page. A `.tex` file is
reviewed beside the paper's PDF. The paper's PDF stands open for master's comments at any
time, in every worktree ("A comment on the paper's PDF"). Not reviewed: a change's
`findings/`.

## A piece of writing work is one change

A change is named after the work: `write-<paper>` for a new paper, `revise-intro`,
`camera-ready`. Its files settle the paper from coarse to fine, and the words come last.

| File | Settles | Holds nothing of |
|---|---|---|
| `proposal.md` | What the paper claims, to whom, and on what evidence | how it is told |
| the spec delta, `specs/paper/spec.md` | How it is told: the sections and what a reader takes from each, the main figures and tables | paragraphs |
| `design.md` | What each paragraph says and what it stands on | sentences |
| `tasks.md` | The order of writing, then the passes | |
| the `.tex` files under `openspec/paper/` | The words | a new claim |

- **The proposal** gives the claim in one sentence, and two to four contributions, each with
  the evidence it rests on: in hand, or still to get and from where. It names the venue and
  its reader, the paper's Zotero collection, and whether papers may also be searched online. A
  contribution with no evidence in hand or planned is not written.
- **The spec** has one requirement per section, the abstract and the appendix's sections
  among them: what its reader believes after it. It has one requirement per main figure or
  table: the claim it carries and the section it stands in. It gives the pages each section
  may take, from the venue's limit. A claim of the proposal that no section, figure or table
  carries is a gap.
- **The design** gives each section's parts in their order, and for each part its paragraphs:
  one sentence per paragraph, and under it what it stands on. That is a number with the record
  it comes from, the figure or table it reads, or verified citation keys. For a figure or a
  table it says what it shows, from which data, in which form, and the one thing a reader sees
  in it first. For an image that is no plot it holds the prompt.
- **The tasks** give the order of writing, evidence first: experiments and method before the
  introduction that claims them, the abstract and the title last. The first task is one part
  that carries a result. Then one task per section, then the passes.
- **Read alone, each file tells the whole paper at its grain.** The spec's section lines, read
  in order, are the abstract's argument. A section's points in the design, read in order, are
  that section without its prose.

### The order of review

1. **The proposal first, alone.** Put it in review and wait for master's approval: the rest
   is written from it. A small change (a revision of one section) may put all four files in
   review at once.
2. **Then the spec delta, the design and the tasks,** put in review together.
3. **Then the text, one part first.** The first text is a single part that carries a result.
   Its file is put in review with that part alone, so that master settles the voice on it.
   The other texts are written once master approved it.
4. **No sentence before its points.** A part's text is written only after master approved the
   design that holds its points. A claim the design does not hold is no part of the text: it
   enters `design.md` first, which then waits for master again.
5. **A change enters at the highest file it touches,** and comes down from there. A new
   experiment that reviewers ask for enters at the spec. A clearer wording enters at the
   text.

## The template

- **Master copies the template into `openspec/paper/` by hand, always.** No agent and no
  script copies, picks, downloads or ships a template.
- **No text without a template.** Before the first `.tex` file is written, look for the main
  file: a `.tex` in `openspec/paper/` that holds `\documentclass`. Where there is none, ask
  master with `ask` and write no text. The proposal, the spec, the design and the tasks need
  no template and are not held back.
- **The main file may have any name and any layout.** Follow the template's own layout.
  Where the template gives none: one file per section, `sections/<nn>-<section>.tex`, each
  starting with its title and its label (`\section{Method}\label{sec:method}`), pulled in by
  the main file with `\input`; figures in `figures/`; the bibliography in `references.bib`.
- **The template's style files stay as master gave them.** A package or a macro that a text
  needs is added in the main file, in a commit of its own.
- **Only the paper's own documents lie in `openspec/paper/`.** The hub builds every `.tex`
  there that holds `\documentclass`. A template's sample documents that are not the paper are
  said to master, who removes them.
- **Everything the paper is built from lies in the main file's folder or below it.** The hub
  watches that folder. A file outside it is not seen, and a change of it builds nothing.

## Who changes which file

One worktree has one holder, the writer. Where one writer writes the whole paper, every file
is the writer's. Where sections are written at the same time, each in a worktree of its own:

| File | Changed by |
|---|---|
| a section's `.tex` file | the writer of the worktree that was given that section, and no other |
| the main file | each writer, only for what its own text needs, in a commit of its own |
| the bibliography | each writer, only by adding the entries its own text cites |
| a figure's file and the script that makes it | the writer of the section that shows it |
| `tasks.md` | not ticked in a section's worktree: the writer of the passes ticks the sections' tasks |
| the template's style files | nobody |
| the paper's PDF | the hub alone. The writer commits it and never edits or copies it |

- A figure's script lies beside its figure in `figures/`. It is code: it is written as the
  menu `code` says.
- A writer that needs a change in a file that is not its own says so to the coordinator, and
  does not make it.
- A commit names the section and what changed, in words.

## What a paper stands on

- **A paper about a research project reads that project and never writes there.** Read the
  project's main checkout, `~/.cortex/01-projects/<project>/openspec/`: its
  settled experiments (`experiments/`), its method (`specs/method/`) and its related work
  (`related/`). Copy what the paper needs into the paper's own project: a figure or its data
  into `openspec/paper/figures/`, a record that a number stands on into the change's
  `findings/`, with the path and the commit it was copied from.
- **No number without its record, no claim without its evidence.** A number in the design or
  in a text names the record it comes from. What is lacking is asked for, and the sentence
  waits.
- **Every search is saved** in the change's `findings/`, under a dated name, and `findings/`
  is looked at before a new search is made.
- **The vault's notes on papers are read and never changed.**

## Citations

- **No invented reference.** Every `\cite` resolves to an entry of the bibliography that an
  item in Zotero backs. No made-up citation, placeholder entry or invented DOI is written, and
  no `[citation needed]`, `[TODO:cite]` or other placeholder stands in a text that is put in
  review.
- **Citations before points, points before prose.** The design names only verified keys, and
  a text uses no key outside its points. A citation that is lacking is asked for, and the
  point waits for it.
- **An entry is verified** only with the fields its kind needs, and its DOI where there is
  one.
- **Search before a claim.** A claim that needs a source is written only after its paper was
  found. Where the search finds none, the claim is not made.
- **Where citations may come from** is said by the proposal. By default only the papers of
  the paper's Zotero collection are cited, and a paper that is missing there is added to
  Zotero by master first. Where the proposal says papers may be searched online, they are
  listed for master, and none is cited before master took it into Zotero.
- **One citekey names a paper everywhere:** in Zotero, in the vault's note on it, in the
  design, in `\cite` and in the bibliography.
- **An entry's BibTeX is made from its DOI or taken from Zotero,** never from a note of the
  vault: a note's year may be wrong.
- **A paper that was not read.** When a paper is cited whose note in the vault says it was
  not read, master is told. The work goes on.

## Images

- A figure that shows data is made by code, with the skill `data-figures`.
- An image that is no plot of data is made with the skill `excellent-images`. Its prompt is
  written first, in the design, and kept as `figures/<stem>.prompt.md` beside the image.
- In the paper's first version the caption of such an image holds the prompt too, so master
  reviews the prompt with the image.
- Before a version goes out, the prompt is taken out of the caption and out of the source,
  its commented lines too, and the venue's rule on images made by AI is met, with the
  statement it asks for. The last gate checks this with the skill `before-submit`.
- A figure is put where it lies only once it is final: every save of it waits for master.
  Master reviews it as a picture on the page whenever it changes, the new one over the one
  approved, and again in the paper's PDF.

## The build

The hub builds the paper's PDF by itself, beside the main file, about two seconds after any
file the paper is built from changed. It does so whoever made the change. No agent runs a
build after an edit.

- The tool `items` says where the build stands, in `builds`: `built`, `waiting`, `building`
  or `failed` with the error lines. The skill `paper-build` says how to read it.
- A build that fails keeps the last good PDF. A failure in your own file you mend at once.
- The hub builds with SyncTeX, into a folder of its own: the paper's folder gets the PDF and
  nothing else. The SyncTeX data is how a comment on the PDF is found in the sources.
- The hub never commits. The writer commits the PDF, in a commit of its own, before it puts a
  `.tex` file in review.

## A comment on the paper's PDF

The PDF beside the main file is open to master in every worktree, whether or not a text is in
review. It waits for no one and takes no approval until the writer puts it in review at the
last gate. Master comments on the paper's sources too: a comment on a passage of a `.tex` or
`.bib` that is not in review is kept on the PDF, with the PDF's own comments.

- **A comment on a region of it** reaches the writer through `read`, like any comment. Beside
  the page, the region (`where`) and the words under it, it carries `source`: the file from
  the worktree's top and its lines (`by` is `synctex` or `words`), or `unresolved` with why.
  Where it is unresolved, the page and the words show the place.
- **A comment on a passage of a source** comes on the PDF the same way, and names the place
  itself: its anchor holds `file` and `lines` with the words, its `source` is that file and
  those lines with `by: master`, and `where` says them. It is dealt with as any comment on the
  PDF.
- **A comment on wording or layout** is worked into the section it lies in, the file and the
  lines `source` names.
- **A comment that changes what the paper claims** is no wording. It enters at the proposal or
  the spec it touches first, and comes down from there ("The order of review"). The writer
  tells master so.
- **Then** the hub builds the PDF again by itself. The changed section is checked and put in
  review as any text. The writer says the comment is dealt with:
  `review {agent, item: "openspec/paper/<main>.pdf", need: false}`. The PDF's comments drop,
  and it stays open. Master sees on the page what changed since the comment.

## Before a text is put in review

- The text is committed, the paper's build is `built`, and it names no undefined reference
  and no undefined citation (`undefined` in `builds` is empty).
- The PDF is committed as the hub built it after the text's last edit.
- The checks of the citations and of the bibliography pass (skill `paper-build`). `chktex`
  is run on the changed files, as hints that stop nothing.
- Every figure and table has a caption and a label and is referenced in the text.
- An agent of another type checked the text and recorded a clean check (below).
- It asks for no least number of figures, no graphical abstract and no score. The venue's own
  requirement holds where it asks for more.

A section is put in review as one item: its `.tex` file. Master reviews it beside the whole
paper's PDF, which the page opens at the section's place. No PDF is cut out for a section.

## The check

Every file of a paper is checked, before it is put in review, by an agent of another type
than its writer. The hub asks for this check only for code. For a paper it is this rule that
asks for it.

- **The proposal, the spec, the design and the tasks** are checked against each other. Each
  file covers the one above both ways: every contribution has its section, every section has
  its points, and nothing stands below without its line above. No file holds what belongs to
  a finer one. Every number and every key it names is there.
- **A text** is checked with the skill `peer-review`, against its points in the design. The
  checker runs the checks of the citations and the bibliography again.
- **The pages.** The checker looks at the built pages, as one image per page and never as the
  PDF's text, for what overlaps, overflows, stands at the wrong place or shows `[?]`, and for
  figures that do not render right.
- **The constitution.** A breach of a rule of `openspec/constitution.md` is a point, named
  with the rule's number.
- **Clean:** the checker records it with the hub's tool `check`, on the files as it read
  them. A file changed after its check is checked again.
- **A point:** the checker sends it to the writer, who mends it and asks for the check
  again. A text is sent back at most twice. The points still held then are asked of master
  with `ask`, together, and the text is put in review with them open and no check on it,
  which master sees on the page.

## The passes

When every section's text is approved, passes go over the whole paper, in this order, each
only when the one before stands. They are the last tasks of the change.

| Pass | Asks | With |
|---|---|---|
| 1 content | Read as a reviewer: does every claim hold, and is the story of the spec told? | skill `peer-review` |
| 2 language | Does it read: terms, tense, the machine-made sound taken out, every claim as it was | skills `research-paper-writing`, `academic-humanizer` |
| 3 layout | Do the pages look right: the limit, the figures' places, nothing that overlaps or overflows | the pages as images (skill `paper-build`) |
| 4 the last gate | References, numbers against tables, anonymity, the venue's rules | skill `before-submit` |

- A pass is read by one checker for the whole paper, an agent of another type than the
  writer. The writer changes the files. A pass changes the text only.
- The files a pass changed are put in review again, and master reads each as the diff since
  the approval before. A pass stands when master approved every file it changed, or it
  changed none. The writer then ticks its task.
- What a pass finds that changes what the paper says is no part of the pass: it enters at the
  file it touches (the spec, the design) and comes down from there.
- **After the last gate** the writer brings the spec delta into `openspec/specs/` (skill
  `openspec-sync-specs`) and puts the paper's PDF in review as an item of its own, as the hub
  built it after the last edit. A comment of master's on a page is dealt with as "A comment on
  the paper's PDF" says: worked into the section it lies in, or, where it changes what the
  paper claims, entered at the proposal or the spec first, which master is told. Here the PDF
  is then put in review again, not taken out. Master's approval of the PDF is the approval of
  the version that goes out.

## A revision

A revision after the reviews, or a camera-ready, is a change of its own (`revise-<what>`,
`camera-ready`). Each thing it changes enters at the highest file it touches. A rebuttal or a
letter to the editor is a piece of writing of its own (skill `rebuttal`).

## The constitution

`openspec/constitution.md` holds the rules this paper must obey, numbered, each in one or two
plain sentences, with a line of why or an example where that helps:

```markdown
# Constitution

1. The paper is written in American English.
   Example: "color", not "colour".
2. The method is called "FishDepth" everywhere, never "our model".
   Why: the reviewers of the first paper mixed the two up.
```

- **It is master's.** An agent writes or changes it only from master's words, adds no rule
  and drops none. It is reviewed like any file, and holds from master's approval on. What an
  agent holds should be a rule, it says to master.
- **Every agent reads it before any work** and obeys every rule of it. A rule keeps its
  number: a new rule takes the next one.
- **A conflict is master's to settle.** Where a piece of work, a comment or a request would
  break a rule, the agent stops that piece and asks master with `ask`: the rule is changed,
  or the work is.
- **It adds to the workspace's rules and loosens none.** A paper with no
  `openspec/constitution.md` is written under this rule alone. No agent writes one by itself.

## Never

- A template copied, picked or downloaded by an agent.
- A build run after an edit, a PDF copied into the paper's folder, or a build's file put
  inside the project.
- Text for a part whose points master has not approved.
- A claim, a number or a citation with nothing under it.
- A file written in the research project the paper is about.
- A todo block, a status file, a record of what an agent did, or scratch files in the project.
