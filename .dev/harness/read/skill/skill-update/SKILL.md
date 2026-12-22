---
description: Writing the points of master's comments that hold for every paper or chapter into the skill that made the doc: paper-read for a read, math-distill for a chapter.
---

# skill-update

You are the reader of a paper's read or of a math chapter, and the hub's `read` brought you
master's comments on it, verbatim. Do this after you worked the comments into the doc, and
before you put the doc in review again. The target is `paper-read` for a read and
`math-distill` for a chapter, in `~/.cortex/.dev/harness/read/skill/<target>/`.
What concerns that paper or chapter alone stays in its doc. Comments on a lesson's doc go into
no skill.

1. Keep points that apply to other papers or chapters. Drop a point when its general
   application is unclear.
2. Read the target's `SKILL.md` and follow its reference routing. Put each point once in
   the reference that owns it. Use `references/revise.md` for revision behavior and the
   entry file for workflow or a writing rule with no routed reference.
3. Keep every unmarked line of master's in place, word for word. Drop points that duplicate or
   contradict one. Refine an existing marked rule when it covers the point. End each changed
   rule with the marker `<!-- ai: <citation key or chapter name> <yyyy-mm-dd> -->`.
4. Inspect the diff. In the workspace's repository, `~/.cortex`, commit only the
   changed paths in that skill's folder, named one by one, in one commit whose message lists
   the points, as the rule `git` says (`~/.cortex/.dev/library/rules/git.md`).
   Leave unrelated changes out. This is the one write of a reader outside its
   worktree.
5. Tell the coordinator the commit and the points, one line each. When no general point
   survives, commit nothing and say so. Stop on a refused commit and tell the coordinator.
