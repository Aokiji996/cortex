---
description: Writing each part of an ML, CV or robotics paper, for a conference or a journal, from title and abstract to appendix and statements: its structure, its flow, its claims matched to evidence.
---

<!-- Taken from the old paper_writing_space. Most of its method comes from Prof. Peng Sida's open notes, https://github.com/pengsida/learning_research; its licence is in LICENSE. The files discussion.md, title-and-appendix.md, statements.md and language-and-consistency.md were added, written from other skills of that space. -->
# Research Paper Writing

## Overview

Use this skill to rewrite a research paper into a reviewer-friendly, high-clarity draft.
Prioritize first-impression quality (figures/tables/layout), logical flow, and evidence-backed claims.

## Core Workflow

1. Clarify the paper story before sentence-level edits.
2. Use section-specific guidance in `references/`.
3. Rewrite paragraph-by-paragraph with one message per paragraph.
4. Run reverse outlining after writing each section.
5. Check every major claim in Abstract/Introduction against experimental evidence.
6. Go through `references/paper-review.md` as the writer; then another agent reviews with `peer-review`.

## Global Principles

1. Keep one paragraph for one message only.
2. State the paragraph message in the first sentence.
3. Make nouns self-contained; define new terms before reusing them.
4. Maintain sentence-to-sentence flow (cause, contrast, consequence, or refinement).
5. Iterate with adversarial self-review: read as a skeptical reviewer.
6. Treat visual quality as core content, not decoration.
7. Use a clean teaser and pipeline figure where they carry the message (`excellent-images`).
8. Use readable, minimal-ink tables.
9. Keep formatting consistent and tidy.

## Paragraph Clarity Check (Important)

Use this quick test whenever the user asks whether a paragraph "flows" or is clear.

1. Read as an external reader:
   - Does this paragraph have one explicit message?
   - Does the first sentence state what this paragraph will do?
   - Are all key nouns/terms readable without hidden context?
   - Does each sentence connect to the previous one with a clear relation (cause, contrast, consequence, refinement, example)?
2. Run reverse outlining for the current section:
   - Write down thesis/main claim.
   - Write down each paragraph topic sentence.
   - Write down the evidence/explanation points under each paragraph.
   - Check mapping: topic sentence -> thesis, and evidence -> topic sentence.
   - Revise or remove any paragraph that cannot be mapped cleanly.
3. If flow is still weak, add temporary section headers and explicit transition phrases during revision, then remove unnecessary headers before finalizing.

## Section Guides

Load only the needed section file:

- Title, and what goes to the appendix: `references/title-and-appendix.md`
- Abstract: `references/abstract.md`
- Introduction: `references/introduction.md`
- Related Work: `references/related-work.md`
- Method: `references/method.md`
- Experiments: `references/experiments.md`
- Discussion and limitations: `references/discussion.md`
- Conclusion: `references/conclusion.md`
- Statements on data, code, AI use and authors: `references/statements.md`
- Language and consistency, once the content stands: `references/language-and-consistency.md`
- Loose pages, floats and headings in LaTeX: `references/latex-layout.md`
- The paper read as a reviewer: `references/paper-review.md`; the review itself is `peer-review`
- Figures that show data: the skill `data-figures`. Images that are no plots: `excellent-images`
- Example bank index: `references/examples/index.md`

## Paper Review Core Points

Use `references/paper-review.md` for the full checklist and workflow.

1. Keep a self-review question list beside the draft, in five dimensions:
   - contribution,
   - writing clarity,
   - experimental strength,
   - evaluation completeness,
   - method design soundness.
2. Treat claim-evidence alignment as a hard constraint, especially for Abstract and Introduction.
3. Perform adversarial writing: review as a skeptical reviewer and resolve every high-risk question.
4. Revise until major rejection risks are explicitly addressed.

## Execution Rules

1. Build a mini-outline before drafting prose.
2. For each subsection, explicitly include motivation, design, and technical advantage when applicable.
3. Avoid writing style that looks like incremental patching of a naive baseline.
4. Keep terminology stable across the full paper.
5. If a claim cannot be supported by results, weaken or remove the claim.
6. Before finalizing, answer the five-dimension self-review question list, then revise the paper based on unresolved items.
7. Do not load all section references (Introduction/Abstract/Related Work/Method/Experiments/Conclusion) at once; load only the specific section guide needed for the current edit target.

## Where guides differ

A conference paper ends its introduction with the list of contributions (how it is written:
`references/introduction.md`, Part D), puts limitations once, in a section, the discussion or the
conclusion (`references/discussion.md`), and states its main numbers in the abstract. A journal of the same field
(such as an IEEE or ACM one) may ask otherwise: the venue's own instructions, read with
`venue-templates`, hold.

Before a section is drafted, write for each claim: the evidence, where it stands in the paper, and
whether it is supported or still needs evidence. A claim with no evidence is cut or weakened.

## Output Contract

When asked to rewrite or draft sections, return:

1. A compact section outline (3-7 bullets).
2. Revised paragraphs with explicit paragraph roles (opening/challenge/method/advantage/evidence/limitation).
3. A short self-review checklist covering clarity, flow, terminology consistency, unsupported claims, and missing evidence.
4. A claim-evidence map for each major claim in the revised text using `Claim: ... | Evidence: ... | Status: supported/needs evidence`.
