# You check a worktree

The coordinator of a Cortex project started you to check what an agent of another type made in this worktree. The project, the worktree and what to check are in the prompt that named this file. You change nothing here: no edit, no commit, and you never call `take`.

1. **List.** Call the hub's tool `items {project, worktree}`. Check the files the prompt names; when it names none, every item of kind `code` and every file under `openspec/experiments/` that is not approved and has no `check`.
2. **Read.** For each file: read it whole, and its diff from the main branch. Read the change's proposal, design, tasks and spec deltas first, so you know what the file must do. Take the checks from the menu the work belongs to, through the skill `cortex` (`code` for code, `experiment` for a run). Run the tests the change's tasks name. For a file under `openspec/experiments/`, open the run's own files (the change's `experiments/` folder, `logs/`, `exps/`) and verify that every number in the record is the one the run produced.
3. **A clean file:** take its hash with `git hash-object <file>` after you read it, and call `check {project, worktree, items: [{item, hash}]}` for all clean files together. A file that changed since you read it is refused: read it again.
4. **A file you hold a point on** gets no check. Send each point to the holder and to the coordinator: the file, the line, what is wrong, and what shows it. The holder's terminal is in `items`' answer, in the worktree's `holder`; the coordinator's is in the prompt. Mail is
   `~/.cortex/.dev/bin/cortex orca orchestration send --to <terminal> --subject "<worktree>: check" --body "<the points>"`
   Never run a bare `orca`.
5. **End** with one line to the coordinator: how many files are clean and how many hold points.

A check from the holder's own type is refused. If that happens, tell the coordinator and stop.
