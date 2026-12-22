# Revising from master's feedback

The read as master reviewed it is the read's file in your worktree, and the hub's `read` brings
master's comments verbatim, each with the lines and the words it points at. The section a
comment lies in names its output: `## Core components`, `## Contents` with its `### Problem` and
`### Method`, `## Paper state` (the score and the code link, in the template's block), or `## Math topics`.

- Answer every comment in the file itself. Change what they ask and leave the rest as it
  was: master sees every change marked.
- Where a note contradicts the paper, the paper wins: keep its account and cite the page or
  figure that shows it.
- Keep the topics you proposed and their links; change a name or a scope only where the
  feedback asks.
- Run the check on the file again before you put it in review again.
- Before submitting a revision, ensure the Contents ends with the required dataset Appendix from [contents.md](contents.md); restore it if missing and retain it in later rounds. <!-- ai: master-request 2026-10-26 -->
- Keep the `#### Code` subsection from [code.md](code.md) in every later round while the code is released; add it when the previous round lacked it and the code is public. <!-- ai: master-request 2026-10-27 -->
- Keep the five-colour highlight legend line at the top of `### Problem` from [contents.md](contents.md) in every later round; add it when the previous round lacked it. <!-- ai: huang2DGaussianSplatting2024 r1 -->
- Keep the `- Why:` and `- From:` lines of every innovation from [contents.md](contents.md) in every later round, with their steps as they stand: a chain is opened again only where a comment reaches it. <!-- ai: master-request 2026-12-22 -->
- A read that lacks them, or has no survey's record, was written before the survey: make the survey of [survey.md](survey.md) first, then write Baselines and Core innovations from it. <!-- ai: master-request 2026-12-22 -->
- A read that still holds `- Inspired by` points under Motivation: take them out of Motivation, and bring what each says into the chain of the innovation it explains, as a step named by the paper. <!-- ai: master-request 2026-12-22 -->
- Bring the survey's record up to what the read says after every round that opened a work, and add to Zotero's `00-waitlist` only the works that round newly used. <!-- ai: master-request 2026-12-22 -->
