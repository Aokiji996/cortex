# Related Work Writing Guide

## Goal

Position your work against the most relevant lines of research, and make your novelty easy to verify.

## Workflow

1. List directly competing and recent baseline papers first.
2. Group literature by technical topic (not by publication year alone).
3. For each topic: summarize common paradigm, then key limitation relevant to your challenge.
4. End each topic by clarifying your distinction.

## Place

After the introduction, as CV papers often do, or before the conclusion, where the method is needed
to tell the difference. If space is short, the closest works stay in the main text and the wider list
goes to the appendix. The venue's recent papers show what is usual.

## Topic Design

Use 2-4 focused topics, for example:

1. Task-specific mainstream methods.
2. Methods closest to your core idea.
3. Auxiliary techniques your method builds on.

## Paragraph Template

1. Topic sentence: define scope of this topic.
2. Representative methods: one compact summary.
3. Limitation tied to your target technical challenge.
4. Transition sentence that leads to your method.

## Do and Don't

1. Do compare mechanisms, assumptions, and failure modes.
2. Do emphasize the exact gap your method fills.
3. Do not make Related Work a citation dump.
4. Do not hide strongest baselines.

## Checklist

1. Are all strongest/recent competitors covered?
2. Is each topic connected to your problem setting?
3. Is your difference explained in technical terms, not marketing terms?
4. Is citation coverage complete for all core claims?

## By theme and by difference

- Order by theme, not paper by paper: say what a group does and where it stops, then the next.
- For the closest works, name the dimension on which yours differs: data, assumption, input,
  guarantee, cost. The closest work comes with its difference, not in a list.
- Include what speaks against you: a work that did better, or a finding that does not fit.
- A claim "no one has" needs a search that would have found it; failing to find is no proof.
- Every comparison is traced to the paper read, not to a title or an abstract.
