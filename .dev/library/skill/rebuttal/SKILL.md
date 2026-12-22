---
description: Answering reviews of a paper, as a conference rebuttal or a journal revision: each concern with its answer and evidence, the changes in the text, and the check that letter and paper agree.
---

<!-- Made and changed from nature-response of https://github.com/Yuan1z0825/nature-skills (Apache-2.0, LICENSE beside this file); the conference part is written from venue-templates. -->

# Rebuttal

| Case | Use |
|---|---|
| Conference rebuttal, with a limit on words or pages | this file |
| Journal revision with letters | this file, then `references/response-structure.md` |
| Classifying a comment and choosing an answer | `references/comment-taxonomy.md`, `references/action-mapping.md` |
| Disagreement, conflicts, out of scope, statistics | `references/difficult-cases.md` |
| Wording | `references/tone-and-stance.md` |
| Checking that letter, marked and clean paper agree | `references/package-consistency-audit.md` |

## Before writing

1. Read the venue's rules of this year for length, links, new results and anonymity, with
   `venue-templates`. They hold over this file.
2. List each concern with its reviewer, its severity, what it asks, and the evidence that stands.
   Concerns shared by reviewers are found here.
3. Decide for each: new result, pointer to what is there, change of text, smaller claim,
   disagreement, or out of scope. What is promised is done or marked as not done; nothing is invented.
4. Say to master what needs an experiment, its cost and whether it fits the time. A costly run is
   proposed first.

## A conference rebuttal

- It opens with the concern that decides the paper, shared or one reviewer's alone, not with thanks.
- One short paragraph per concern: the answer in the first sentence, then evidence (number, table,
  section), then the change in the paper. A shared concern is answered once, to all it concerns.
- New results only where the venue allows them, with their setting. Numbers are ours and reproducible.
- No link where links are barred, and no identity in a blind venue.
- Every point of every reviewer gets an answer, also the minor ones and those we disagree with.
- Where a criticism is valid, the first sentence grants it as part of the answer: "Yes, Table 2 lacks
  X; with X the gain is ...". No claim is argued without evidence, and an unfair review is answered
  as calmly as a fair one.
- Each answer names the exact place: section, table, line. "We will clarify this" says nothing; give
  the sentence as it will stand.
- An experiment that is asked for and can be run in the time is run, not promised. What cannot be run
  is said, with the smaller claim that stays.
- A wrong reading is treated as a sign that the text was unclear: answer, and say where it changed.
- Cut what defends, repeats or praises. Then check the length.

The order on the page: the concern that decides the paper, then the other shared ones, as
`R1, R2: <the concern>`, then the rest of each reviewer's own as `R1.1: <the point>`, then in one line
what else was improved. In a venue where reviewers cannot see
each other's reviews, each gets a whole answer and no other is named, as in a journal.

## A journal revision

Letters per reviewer, a cover letter, the marked and the clean paper. The three stay in step: run
`scripts/check_package_consistency.py` on them (how: `references/package-consistency-audit.md`), and read its output as leads. The templates are in
`templates/`. A paragraph quoted in the letter is the paper's own, word for word.

## Last read

Every concern has an answer; each answer names its place; no reviewer is shown another's comment in
a journal letter; each number agrees with the paper; what is not done is said.
