# write

The write space of Cortex: what a paper and a progress page are written with. Its command is
`/cortex-write <paper>`, or `/cortex-write progress <project>` for a project's progress pages
(the skill `cortex-write`), the coordinator's playbook for a piece of writing.

Papers and progress pages are in use. Presents (`rules/present.md`) are kept as they were in the
old workspace and are not in use yet.

## The model

- **One paper, one project.** Every paper lies in `~/.cortex/03-present/<paper>`,
  never inside `01-projects`. It is a git repository of its own, made by
  `~/.cortex/.dev/bin/cortex new <paper> --paper`, and the hub finds it like any
  project.
- **Master copies the LaTeX template into `openspec/paper/` by hand.** No script and no agent
  copies, picks or ships one. An agent writes text only when a template is there, and asks
  master when it finds none.
- **A piece of writing work is one OpenSpec change** (`write-<paper>`, `revise-intro`,
  `camera-ready`), with the preset `paper` (`~/.cortex/.dev/preset/presets/paper.yaml`).
- **One coordinator, agents in worktrees.** The session where master typed `/cortex-write` is
  the coordinator. It starts a writer of the type master names in a worktree of the paper, and
  a checker of another type. Master reviews every changed file on the hub's page and presses
  Send. The coordinator merges a settled worktree.
- **The hub builds the PDF.** Whenever a file of the paper changes, the hub builds the paper
  with `latexmk` and puts the PDF beside the main file. No agent runs a build after an edit.
  In every worktree that PDF stands open for master's comments at any time; the writer works
  each into its section.

## What is here

| Read | For |
|---|---|
| `rules/paper.md` | The rule every paper follows: where its files lie, what a change's files hold, the template, citations, images, the build, the check, the passes, the constitution |
| `agents/writer.md` | What the coordinator hands the writer of a worktree. It adds to `~/.cortex/.dev/coordinator/holder.md` |
| `agents/checker.md` | What the coordinator hands a checker. It adds to `~/.cortex/.dev/coordinator/checker.md` |
| `skill/paper-build` | How to read the hub's build, the checks of the citations and the bibliography, the images of the pages, and a build of one's own apart |
| `rules/progress.md` | The rule every progress page follows: where a page and its media lie, what a page is, who writes and reviews it, the export |
| `skill/progress` | How a page is written: its format (`format.md`), the eight kinds of content and their syntax, the caption every figure has, the media, the check, the export |
| `agents/progress-writer.md`, `agents/progress-checker.md` | What the coordinator hands the writer of a page, and a checker when one is asked for |
| `rules/present.md` | Not in use yet |

How a text is written, cited, drawn and reviewed is not here: it is the menu
`academic-writing` (skill `cortex`).

## Progress pages

A progress page says what one project has reached by one date, to be discussed with others:
Markdown, with charts, comparisons, videos and 3D scenes drawn in it.

- **One project holds all pages:** `~/.cortex/03-present/progress`, made once by
  `~/.cortex/.dev/bin/cortex new progress --progress`. A page is
  `openspec/progress/<project>/<yy-mm-dd>.md`. Its media lie in `media/<project>/`, outside git
  and outside review, linked into every worktree by `link.sh`.
- **A page is written in a worktree** by one writer of any type, and reviewed on the hub like
  every Markdown document, with its components drawn in place. No OpenSpec change is made for
  it. A check by another type is started only when master asks.
- **The components** are those of `~/.cortex/.dev/present/components`, the same on
  the hub and in an export. A splat and a point cloud start as a box and load on Enable.
- **The merged pages** are read in the hub's Progress view, by project and date.
- **The export** is a script, `~/.cortex/.dev/present/scripts/export <project>`:
  the coordinator runs it on master's word, and it writes a site of that project's merged pages
  with their media into `~/.cortex/04-release/<project>-progress/`. Nothing is
  pushed or published. The hub has no export of its own.

## From the old levels to OpenSpec

A paper was written through a ladder of docs. Each step now is a file of the change:

| Old level | Now |
|---|---|
| `goal.md`: the message | the change's `proposal.md`: what the paper claims, to whom, on what evidence |
| `proposal.md`: the story | the spec `openspec/specs/paper/spec.md`, as a delta in the change: the sections and what each must say, the main figures and tables |
| `<section>.md`, `<part>.md`: outline and points | the change's `design.md`: each section's points, paragraph by paragraph, with what each stands on |
| the order of writing | the change's `tasks.md`: one task per section, then the passes |
| the text | applying the tasks: the `.tex` files under `openspec/paper/` |
| the passes, the last gate | the last tasks, then the archive |

## The constitution

A paper may have a constitution, `openspec/constitution.md`: the rules this paper must obey,
numbered, each in one or two plain sentences. It is master's: an agent writes it only from
master's words, and it is reviewed like any file. Every agent reads it before any work, and a
checker holds a breach as a point, named with the rule's number (rule `paper`, "The
constitution"). A paper with none is written under the rule `paper` alone.

## What master reviews

Every changed file of a worktree waits for master on the hub's page, marked by an agent or
not: the change's proposal, spec, design and tasks, a section's `.tex`, a figure as a picture,
the bibliography, a deleted file. A `.tex` file is reviewed beside the whole paper's PDF,
which the page opens at the section's place. The page says when that PDF is being built anew,
and shows the error lines when a build failed. The PDF beside its main file never waits by
itself; the writer puts it in review once, at the end, as the version that goes out.

A change's `findings/` (saved searches, notes, copied records) is evidence: master reads it
and decides nothing on it.

In a paper every file is checked by an agent of another type before its writer puts it in
review. The hub asks for that only for code; for a paper the rule `paper` asks for it, and the
page shows which files have a check.

## Tests

| What | Run |
|---|---|
| The scripts of `paper-build` | `bats tests/` in `skill/paper-build/scripts/` |
| `new.sh --paper`, `new.sh --progress` and `link.sh` | `bats ~/.cortex/.dev/project/tests/` |
| The components, the export's site, the check and the export | `npx vitest run` in `~/.cortex/.dev/present`, after its `install.sh` |
| A progress page on the hub | the page's tests (`~/.cortex/.dev/README.md`) |
| The hub's builds | the engine's tests (`~/.cortex/.dev/README.md`) |
