---
description: How git is used in a project's docs repository and code repository; use whenever work is committed, branched, merged or discarded.
---

# Git

**Every change is committed at once, each goal with code works in one worktree of its own, and
nothing is ever stashed or forced away without master's word.** The engine commits nothing:
every commit is an agent's, by this rule.

## Two repositories per project

| Repository | Where | Holds |
|---|---|---|
| Docs | The docs folder `join` answers (by default `00-brain/01-project/<project>`) | The project's docs (rule `docs`) |
| Code | The repository `join` answers (by default `01-projects/<project>`) | The code and its results; one worktree per goal with code under `.worktrees/` |

## Commit after every change

- A finished change (a file edit, a new file, a deletion) is committed immediately, one commit
  per change, in the repository it belongs to. Changes are not gathered for a stopping point.
- Where the repository has a remote, the commit is pushed at once. No agent adds a remote.
- What git ignores stays out of git: never `git add -f`.
- A commit message carries no `Co-Authored-By` line and no other mention of Claude, Codex,
  Antigravity or any AI.

## Never stash

- No `git stash` in any form. A change worth keeping is committed; one that is not is discarded
  on purpose.
- A stash found in a repository is not popped: its content is compared with the current files,
  and only what is still wanted is taken from it, file by file.

## One worktree per goal

- The code repository's main checkout stays on its main branch: it is never branched or switched.
- A goal with code works in one worktree and one branch, `.worktrees/<goal>`, made by the
  goal's manager when the goal's first task needs code. Every task of the goal writes its code
  there, so the goal's code is one review in VS Code. A goal's name is used once in a project,
  so no two worktrees share one. The repository's `.gitignore` names `/.worktrees/`; where it
  does not yet, the manager adds the line and commits it on the main branch first.
- Two tasks of one goal never write the same file at once: the goal's manager orders them.
- The goal's branch is merged into the main branch when a task of the goal ends (rule `flow`,
  step 5): master approved the task's doc, and the goal's worktree is `settled`, as the
  engine's `items` says. The goal's manager merges it then, at once, with no word of master's
  more; everything in the worktree is committed first. The worktree and its branch are kept for
  the goal's next work.
- When the goal is reached or closed, its manager removes the worktree, with everything in it
  committed, and deletes the branch with `git branch -d`. A branch that `-d` refuses holds
  unmerged commits: it is kept, and the manager asks master about it with `ask`.
- A merge that cannot be made (a conflict) is not forced and not solved by guessing: it is asked
  of master with `ask`, naming the files that conflict, and the branch waits.
- Merges into a repository's main branch are made one at a time: an agent that finds the main
  checkout busy (git's `index.lock`, a merge under way) waits and tries again.

## A finished task's docs

At a task's end (rule `docs`) everything in its folder is committed first. Its `experiments/` and
`findings/` are then moved into its part's folders (a study's, beside the doc it concerns), and
its `<task>.md` is removed, each in a commit of its own, so its history stays in the docs
repository.

## Force only on "discard"

`git branch -D`, a forced worktree removal, `git reset --hard` over unmerged work and
`git push --force` throw work away. They happen on one condition: master typed "discard" for
that branch after being shown what will be deleted.

## Never touch the engine's refs

`refs/iceage/` belongs to the engine: it keeps the content master approved there. No agent
deletes, moves or prunes those refs, and no `git gc --prune=now` runs in a project's repository.
