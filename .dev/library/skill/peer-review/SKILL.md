---
description: Reviewing a section or a whole paper before it is handed in or submitted: claims against evidence, method, experiments, statistics, figures and wording, each concern with its place and what would settle it.
---

<!-- Taken from claude-scientific-writer, by way of the old paper_writing_space (licence named in its old head: MIT), its two references too, cut to what a paper of ML, CV or robotics needs; the form of a concern is written from its nature-reviewer. -->

# Peer review

The review of our own text by an agent that did not write it, before master sees it. It finds what
a skeptical reviewer would find, and leaves the decision to master.

## Before

- Read the whole text and its figures, and the pages as they print. Do not review from the abstract.
- For a review nothing of an unpublished paper goes to an outside service.
- Text is reviewed in three passes: what it claims, whether the evidence holds, whether it reads.
- The writer's own questions while drafting (`research-paper-writing/references/paper-review.md`)
  come before this and do not stand in for it.

## The passes

1. **Claims.** List each claim of the abstract, the introduction and the conclusion with the place of
   its evidence. A claim with none is a concern.
2. **Substance.** Go through `references/concerns.md`, with `references/common_issues.md` for the
   kinds of issue and `references/statistical_reproducibility.md` for numbers and for code.
3. **Reading.** One message per paragraph, names the same everywhere, figures and tables read without
   the text, each figure and section referenced. Numbers of the text against the tables are checked
   mechanically by `before-submit`.

## The result

Each concern in the form of `references/concerns.md`, the blocking ones first. Say also what is
strong, with its place, and what could not be judged. No score and no accept or reject: the points
are what the writer acts on.

A claim is not softened because it is hard to say, nor a concern dropped because it is
uncomfortable. When a fix is made, the text is reviewed again.
