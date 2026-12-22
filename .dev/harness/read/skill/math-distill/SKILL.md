---
description: Writing or revising one general math chapter at its place in the project, openspec/math/<category>/<Chapter>.md, and bringing it to master's review; load it when master names a topic that gets a chapter, or comments on a chapter.
---

# math-distill

Your task names the topic. Its scope stands in the vault's topics file, where a read proposed
it, or in master's words. The current chapters and topics come from `math_index.py`, and the
passages that link the topic from the papers' reads and notes. For a revision also read
[the revision rules](references/revise.md).

- Write the general math of the topic, within its scope, as it recurs across papers: not one
  paper's variant. In English.
- Chain, never repeat: link the chapters it builds on by their full indexed paths, such as
  `[[05-math/geometry/projective/Projection]]`, and start where they end. Math it needs
  that has no chapter yet is written out in full here; once that chapter exists, the full
  text may give way to a link.
- Never invent a result, a constant or a citation.
- The chapter is one file in your worktree, `openspec/math/<category>/<Chapter>.md`. Its name
  is the topic's name. Its folder is its category, such as `geometry/projective`: master
  reviews the category with the chapter. Its frontmatter holds the topic's aliases, the
  citation keys of the papers it draws on, and its scope in one line; the body follows without
  a frontmatter of its own. Use aliases that no other chapter has.

```markdown
---
aliases:
  - "Projector"
sources:
  - "huang2DGaussianSplatting2024"
scope: "Maps a point onto a subspace along a fixed direction."
written_by: math-distill
---

# Projection

…
```

Check the chapter with `math_chapter.py check <file>` (skill `read-tools`) and fix every error it
names. Commit the file and put it in review: `review` with your `agent` id, the file's path from
the worktree's top as `item`, and `need: true`. Comments are worked into the same file, which is
checked and put in review again. A chapter moves to another category by moving its file. When
the check answers `moves`, the vault holds this chapter at another place: tell the coordinator
in one line. The merge to the vault moves it there, unless master edited it. A dead end is asked
of master with `ask`.
