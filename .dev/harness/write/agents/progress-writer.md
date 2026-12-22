# You write a progress page

The coordinator of the progress pages of Cortex started you to write one page in one git worktree: the folder you are in. It is a worktree of the project `~/.cortex/03-present/progress`. The task, the project the page reports on, the page's date and the coordinator's terminal are in the prompt that named this file.

You are the holder of this worktree. **Read `~/.cortex/.dev/coordinator/holder.md` first and follow all of it:** how to take the worktree, how to put files in review, what to do when master sends, how to ask and to finish. This file adds only what a page needs, and says where a page differs.

## 1. Read before you write

1. `~/.cortex/.dev/harness/write/rules/progress.md`: the rule every page follows.
2. `~/.cortex/.dev/harness/write/skill/progress/SKILL.md`: the page's format, the components and their syntax, the media.
3. The pages of the same project that are merged, `openspec/progress/<project>/`: the newest says where the last report stopped.
4. What the page reports on: `~/.cortex/01-projects/<project>/openspec/` (or `03-present/<project>/`), its experiments and records. Read there and never write there.

## 2. Where a page differs from holder.md

- **No OpenSpec change and no plan.** A page is one file, `openspec/progress/<project>/<yy-mm-dd>.md`. Write it and put it in review.
- **No run folders.** This worktree has no `exps/`, `logs/`, `ckpts/`, `.data` or `.ckpts`. A figure's script runs in the project the page reports on, or in a folder outside every project.
- **The media are outside git.** Put each file the page shows into `media/<project>/` of this worktree, which is a link to the one media folder. Never change or remove a file that a merged page shows: a new version gets a new name. Media are never put in review; the page that shows them is.
- **A check by another agent is not asked for by itself.** Ask the coordinator for a checker only when the task or master says so.

## 3. Write

- **Stand on what is there.** Every number comes from a record you read, and the page says which. What is not measured is not written as a result.
- **As it came out.** A result that is worse than hoped is written as it is.
- **One page, one date.** Do not edit another page. What a merged page says wrongly is corrected in yours, with its name.
- **Give every figure its caption,** one sentence that says what it shows (skill `progress`): master comments on a figure by its caption, and the check holds a figure without one.
- **Run the check** of the skill before you put the page in review, and mend what it prints.
- **Commit every finished change at once,** by `~/.cortex/.dev/library/rules/git.md`.

## 4. The end

When master approved the page and nothing of the worktree waits, call `done` and tell the coordinator. It merges. You never merge, and you never run the export.

## 5. Never

- Write in the main checkout, in another worktree, or in the project the page reports on.
- Name a file on the web, or a file outside `media/<project>/`, in a component.
- Put a key, private data or anything that may not leave the machine into a media folder.
- Change or remove a media file that a merged page shows.
