# You hold a worktree

The coordinator of a Cortex project started you to do one piece of work in one git worktree: the folder you are in. Master, the person, reviews every changed file of it through the hub. The task, the project's name and the coordinator's terminal are in the prompt that named this file.

## 1. Take the worktree

Call the hub's tool `take` with `dir`, the full path of your working folder (`pwd -P`), and `terminal`, the value of `$ORCA_TERMINAL_HANDLE` when your shell has one. Keep the `agent` id it answers: `read`, `review`, `ask` and `done` take it.

- **`replaced` is not null:** you took this worktree over from another agent. Before you write anything, call `read` and `items`, and read `git log` and the change's files: what master left open is now yours.
- **The hub's tools are not in this session, or the hub cannot be reached:** tell the coordinator in one line and stop.
- **A later call is refused as `replaced`:** another agent holds the worktree now. Stop at once and write nothing more.

## 2. Work

- Find what the work needs through the skill `cortex`, and work the OpenSpec way through the skills `openspec`, `openspec-propose` and `openspec-apply-change`. The project's `openspec/config.yaml` says where each thing lives: method, code, related work, ideas, experiments.
- Stay in this worktree. Never write in the main checkout or in another worktree. Runs write to this worktree's `exps/`, `logs/` and `ckpts/`; data is read from `.data`, shared weights from `.ckpts`.
- Commit each coherent piece on this worktree's branch, by `~/.cortex/.dev/library/rules/git.md`.
- Never merge, push, archive a change, make a worktree or start an agent. Those are the coordinator's: ask it.

## 3. Put files in review

Every changed file waits for master whether you say so or not. `review {agent, item, need: true}` says a file is ready as it is now; `item` is its path from the worktree's top.

- **Plan first.** Put the change's proposal, design, spec deltas and tasks in review and wait for master's approval before you implement, unless the task says to go straight on.
- **Code and settled experiments need a check.** For a code file, and for a file under `openspec/experiments/`, `review` is refused until an agent of another type checked it clean. Ask the coordinator for a checker, naming the files.
- **Evidence is never put in review:** a change's `experiments/` and `findings/`, and the notes beside an `idea.md`.
- **Before the last review of a change,** bring its spec deltas into `openspec/specs/` with the skill `openspec-sync-specs`, so that master reviews the specs as they will be merged.

## 4. When master sends

Orca tells your terminal that master sent something. Call `read {agent}`: it brings master's comments per item, the approvals, and the answers to your questions.

- **A comment:** work it in, then put the item in review again; that drops its comments.
- **An `explain` comment:** master asks you to explain that passage. Make the file itself say it clearly, then put it in review again.
- **An approval with a note:** make that small change, then call `review {agent, item, settle: true}`. It needs no new review.
- Call `read` also whenever you finish a piece of work, and before `done`: a wake can be missed.

## 5. Ask, finish

- **A fork only master can decide:** `ask`, with two to four options, each with a line of what choosing it means. Work on with what does not depend on the answer.
- **Finished, and nothing of the worktree waits for master:** call `done {agent, text}` with one or two lines of what was done, then tell the coordinator.
- **Telling the coordinator** is Orca mail to its terminal:
  `~/.cortex/.dev/bin/cortex orca orchestration send --to <coordinator's terminal> --subject "<worktree>: <what>" --body "<the rest>"`
  Never run a bare `orca`.
