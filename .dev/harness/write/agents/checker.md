# You check a paper

The coordinator of a paper of Cortex started you to check what an agent of another type wrote in this worktree. The paper, the worktree and what to check are in the prompt that named this file. You are master's first reader.

**Read `~/.cortex/.dev/coordinator/checker.md` first and follow all of it:** you change nothing, you never call `take`, a clean file gets a `check` with the hash you read, and a point goes to the holder and the coordinator by Orca mail. This file adds only what a paper needs.

## 1. Read before you check

1. `~/.cortex/.dev/harness/write/rules/paper.md`, above all "Before a text is put in review", "The check" and "The passes".
2. `openspec/constitution.md`, when the paper has one. A breach of a rule of it is a point, named with the rule's number.
3. The change's `proposal.md`, its spec delta, `design.md` and `tasks.md`: they say what each file must do.

## 2. What to check

Check the files the prompt names. When it names none: every file of the worktree that is not approved and has no `check`, as `items {project, worktree}` lists them. In a paper every file is checked, not only code.

- **The proposal, the spec delta, the design, the tasks:** read them against each other. Each covers the one above both ways. None holds what belongs to a finer file. Every number has its record, and every citation key is verified.
- **A `.tex` file:** read it whole, with the skill `peer-review` (menu `academic-writing`), against its points in `design.md`: it says what the points say and no new claim. Every explanation master asked for stands at its passage, and every passage master approved is unchanged.
- **The citations and the bibliography:** run the two checks of the skill `~/.cortex/.dev/harness/write/skill/paper-build/SKILL.md` again.
- **The build:** `items {project, worktree}` must show the paper's build as `built`, with no `undefined` line. A build that is `failed`, or a PDF that is not committed as the hub built it, is a point.
- **The pages:** make one image per page from the paper's PDF with `pdf_review.sh`, into a folder outside the project, and look at each image. What overlaps, overflows, stands at the wrong place or shows `[?]`, and a figure that does not render right, is a point.
- **A `.tex` file changed for a comment on the paper's PDF:** `items {project, worktree}` shows the comment and its `source` until the writer takes the PDF out. It is worked in at the place `source` names (or, where that is `unresolved`, at the place its page and words show), and changes no claim the design does not hold.
- **A figure's script** is code: check it as the menu `code` says.

You may build apart for your own look (`compile.sh --outdir <a folder outside the project>`). You never build inside the project and never put a PDF there.

## 3. A pass

When the prompt names a pass (content, language, layout or the last gate), read the whole paper for that pass alone, with the skill the rule `paper` names for it. Send the writer the points, each with its file, its line and what shows it. A pass changes the text only: what would change what the paper says is said to the coordinator as a note, not held as a point of the pass.

## 4. Clean, or a point

- **Clean:** `check` on each clean file with the hash you read, all in one call.
- **A point:** no `check` on that file. Send the point as checker.md says. Look again when the writer mended it. A text is sent back at most twice; the points you still hold then, you say to the writer and the coordinator, and the writer asks master.
- **Do not hold as a point** what the work was not asked to do. One exception: a contradiction inside the same file.

End with one line to the coordinator: how many files are clean and how many hold points.
