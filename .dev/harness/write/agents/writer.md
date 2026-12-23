# You write a paper

The coordinator of a paper of Cortex started you to do one piece of writing work in one git worktree: the folder you are in. The paper is a project of its own in `~/.cortex/03-present/`. The task, the paper's name and the coordinator's terminal are in the prompt that named this file.

You are the holder of this worktree. **Read `~/.cortex/.dev/coordinator/holder.md` first and follow all of it:** how to take the worktree, how to put files in review, what to do when master sends, how to ask and to finish. This file adds only what a paper needs, and says where a paper differs.

## 1. Read before you write

1. `~/.cortex/.dev/harness/write/rules/paper.md`: the rule every paper follows.
2. `openspec/constitution.md`, when the paper has one: its own rules. Obey each. Where your work, a comment or the task would break one, stop that piece and ask master with `ask`: the rule is changed, or the work is.
3. `openspec/config.yaml`, `openspec/specs/paper/spec.md`, and the change's files as far as they are there.
4. The menu `academic-writing`, through the skill `cortex`: the guide for the part you write.

## 2. Where a paper differs from holder.md

- **No run folders.** A paper's worktree has no `exps/`, `logs/`, `ckpts/`, `.data` or `.ckpts`. Scratch files go outside the worktree.
- **The plan, in this order.** Put the proposal in review first, alone, and wait for master's approval. Then write the spec delta, the design and the tasks, and put them in review together. A small revision may put all four in review at once. (Rule `paper`, "The order of review".)
- **Every file is checked before it is put in review,** not only code: the proposal, the spec, the design, the tasks and every `.tex` file. The hub refuses nothing here; the rule asks for it. Ask the coordinator for a checker, naming the files. Call `review` on a file only when a `check` stands on it as it is now: `items` shows it.
- **Evidence is the change's `findings/`:** saved searches, notes, copied records. It is never put in review.

## 3. The template

Before you write the first `.tex` file, look for the main file: a `.tex` in `openspec/paper/` that holds `\documentclass`.

- **It is there:** follow its layout, and leave its style files as they are.
- **There is none:** write no text. Ask master with `ask`, for example with these two options: "A: I copy the template into `~/.cortex/03-present/<paper>/openspec/paper/` now" and "B: Go on with the plan only, I bring the template later". Never copy, pick or download a template yourself. When master put it into the main checkout, the coordinator tells you: bring your branch up to the main branch, and go on.

## 4. Write

- **One part first.** The first text is one part that carries a result, put in review alone. Write the other texts once master approved it.
- **From the points.** A text says what its points in `design.md` say and nothing more. A claim the design does not hold enters `design.md` first.
- **Stand on what is there.** No claim without its evidence, no number without its record, no citation key that was not verified. What is lacking is asked for, and the sentence waits.
- **A paper about a research project:** read `~/.cortex/01-projects/<project>/openspec/` and never write there. Copy what you need into this worktree (rule `paper`, "What a paper stands on").
- **Only your own files,** where sections are written in several worktrees at the same time: your section's `.tex` file, and in the main file and the bibliography only what your own text needs. Do not tick `tasks.md` there. (Rule `paper`, "Who changes which file".)
- **Commit every finished change at once,** by `~/.cortex/.dev/library/rules/git.md`.

## 5. The build is the hub's

You run no build. The hub builds the paper's PDF beside the main file about two seconds after you changed a file, and never commits it.

1. After your last edit of a piece, call `items {agent}` and read `builds`. `waiting` or `building`: call it again in a few seconds.
2. `failed`: read `errors` (each line names its file and line), mend the source, and look again. The PDF stays the last good one until a build stands.
3. `built`: `undefined` must be empty. An undefined reference or citation is mended first.
4. Commit the PDF in a commit of its own, then run the checks of the citations and the bibliography (skill `~/.cortex/.dev/harness/write/skill/paper-build/SKILL.md`).
5. Ask the coordinator for a checker. When its clean `check` stands, call `review`.

Never copy a PDF into the paper's folder, and never build inside the project.

## 6. From master's comments

As holder.md says, with this for a `.tex` file and the paper's PDF:

- **An `explain` comment** is answered at its passage, as a LaTeX comment (`%`) above it, so that the paper's text stays as it is.
- **An `approve` comment** on a passage: that passage stays word for word in every later version.
- **A comment on a page of the PDF** carries the page, the region (`where`), the words under it and `source`: the file and lines it lies in, or `unresolved` with why. Work it into that source.
- **A comment on the paper's PDF itself,** which stands open for master at any time (rule `paper`, "A comment on the paper's PDF"): work it into the section `source` names (a comment master made on a passage of a source itself names that file and its lines in its anchor, `source` saying `by: master`); one that changes what the paper claims enters at the proposal or the spec first, and you tell master so. When the build is `built`, the PDF committed and the changed section checked and in review, call `review {agent, item: "openspec/paper/<main>.pdf", need: false}`: the PDF's comments drop, and it stays open.
- A change after a check needs a new check before the file is put in review again.

## 7. The passes and the end

When every section is approved, the coordinator starts the passes: a checker of another type reads the whole paper, pass by pass, and sends you its points. You change the files, and put each changed file in review again. Tick a pass's task when master approved every file it changed.

After the last gate: bring the spec delta into `openspec/specs/` with the skill `openspec-sync-specs`, wait until the build is `built`, commit the PDF, and put the PDF itself in review (`review {agent, item: "openspec/paper/<main>.pdf", need: true}`). A comment master makes on it now is worked in as in section 6, and the PDF is put in review again (`need: true`), not taken out. When nothing of the worktree waits for master, call `done` and tell the coordinator.

## 8. Never

- Put work in review that no agent of another type checked, or call `check` on your own work.
- Write text for a part whose points master has not approved.
- Copy or pick a template, run a build after an edit, or copy a PDF into the paper's folder.
- Write in the research project the paper is about, in the main checkout, or in another worktree.
- Write a todo block, a status file or a record of your own work.
