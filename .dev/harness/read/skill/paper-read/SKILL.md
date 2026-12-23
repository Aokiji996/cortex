---
description: Reading one paper into its read, the file openspec/papers/<citekey>.md of the project library: the material, the survey of the works around the paper before anything is written, the four outputs (Contents, core components, AI score, code link), the project page's link when the paper has one and the math topics it proposes, the check and the review; for a revision also references/revise.md.
---

# paper-read

Read the one paper your task names. Write its read, `openspec/papers/<citekey>.md` in your
worktree, in the structure the rule `paper-note` fixes; the references below say how. Where the
docs lie and who writes which file is the rule `docs`.

## The material

| What | Where it comes from |
|---|---|
| The paper: its key, citation key, title, venue, year | the `zotero` tools: `zotero_search_items` or `zotero_search_by_citation_key`, then `zotero_get_item_metadata` |
| Its PDF | `zotero_get_item_children` names the attachment (its key is the `ATTKEY` of every page link), `zotero_get_attachment_path` the file |
| Its text, page by page | `parse_pdf.py` of the skill `read-tools`, into the parse cache, which lies outside the vault and the project; a parse already there is read first |
| Its project page, when it has one | the paper itself (its first page, abstract or footnotes) or the URL field of its Zotero item (`zotero_get_item_metadata`); when neither names one, a search of the web in the survey ([survey.md](references/survey.md), "The project page"). Open the link and see that it is this paper's page, its title and its authors on it; a link you cannot open, or only guessed, is not written |
| Master's marks in the paper | `zotero_get_annotations`, taken at the time of the read |
| The works around the paper: its baselines, the sources of its innovations, the competing works | the survey ([survey.md](references/survey.md)): the paper's own citations, then each work itself, from Zotero when it is there, else through the session's paper-search tools or the web |
| The math that has a chapter or a topic | `math_index.py --lines` |
| The Contents skeleton | the rule `paper-note`, "Contents skeleton" |
| For a revision: the read as master saw it, and master's comments | the read's file in your worktree, and the hub's `read` |
| For a read again of a paper read before | the read's file, which the worktree holds already: change it, and master reads the change |

## Reading workflow

1. Gather the material. A paper with no PDF, or a PDF with no text, is not read: ask master
   (rule `flow`).
2. Survey the works around the paper before you write anything of its read, as
   [survey.md](references/survey.md) says. Read the paper once for its map. Then open the
   works themselves: the baselines it builds on and compares against, the earlier work each
   innovation comes from, traced back to its root, and the close competing works. At most 15
   works are opened, and a chain goes at most three works back. A work is opened when you read
   its abstract, its introduction and the core of its method. Add the works the read will use
   that Zotero does not hold to its collection `00-waitlist`, each with its PDF
   (`survey_add.py`, its dry run first); a work with no free PDF is not added. Find the
   paper's project page, searching the web when neither the paper nor its Zotero item names
   one. Write the survey's record,
   `openspec/changes/read-<citekey>/records/survey.md`. <!-- ai: master-request 2026-12-22 -->
3. Load the references below before drafting the outputs. For a revision, load the revision
   reference first and preserve the parts of the read the comments do not reach.
4. Start the read's file with `write_read.py new`, which writes its frame from the paper's
   keys: the citation key, the paper's key, the attachment's key and its page count. Then write
   the outputs into its sections: `## Core components`, `## Contents`, `## Paper state` and,
   when the read proposes topics, `## Math topics`. `## Paper state` is the vault template's
   block: fill in only its `ai_score` and `code_url`, and leave master's `status`, `rate` and
   `interesting_rate` at the template's values (references/outputs.md). <!-- ai: master-request 2026-12-22 -->
   The frame holds no project page: when the
   paper has one, write the line `Project page: <link>` between the title and
   `## Core components`; when it has none, write no such line.
   The block's last line, `> project_url::`, holds the same link, or `None` when there is no
   such line; the check refuses the two when they disagree. <!-- ai: master-request 2026-12-23 --> Working files lie in a temporary
   folder outside the vault and the project.
5. Run the check on the file (`check_read.py`). Fix every error; fix a warning, or leave it where
   the paper gives no ground to fix it. Hold the read against the project's constitution yourself.
6. Commit the file on the worktree's branch, and the survey's record with it.
7. Put it in review: `review` with your `agent` id, `item: "openspec/papers/<citekey>.md"` and
   `need: true`. The survey's record is evidence and is never put in review. Tell the
   coordinator in one line that the read is in review, and with it the works the survey added
   to Zotero's `00-waitlist`, their number and their titles, and each work that was
   `not added: no PDF found`, with its title, authors, year and link. <!-- ai: master-request 2026-12-22 -->

| Reference | When to read | Rules it owns |
| --- | --- | --- |
| [Survey](references/survey.md) | Every read, before anything is written; a revision whose comments reach a baseline, an innovation or another work, or whose read has no survey yet | What the survey answers, its steps and bounds, what counts as opened, its tools, the works it adds to Zotero's `00-waitlist`, its record |
| [Contents](references/contents.md) | Every read and revision | Problem (the motivation alone; the baselines from the survey; each innovation with why it is made and the chain of where it comes from), Method, diagrams, experiments, Code placement, final dataset Appendix, citations and emphasis |
| [Code](references/code.md) | Every read and revision whose paper has released code | Reading the repository; the Code subsection's content and links |
| [Other outputs](references/outputs.md) | Every read and revision | Project page, core components, score and official code link |
| [Math](references/math.md) | Every read and revision | Existing chapter links, explanations and proposed topics |
| [Revision](references/revise.md) | A revision only | Applying master's comments and preserving unaffected outputs |

## Maintaining these rules

- Keep this entry file focused on the workflow and reference routing. Put each general improvement once in the reference that owns it; refine existing marked rules instead of appending duplicates. Add a focused reference and link it here only when a new topic needs one. Preserve review markers and the distinction between master's rules and AI-authored rules. <!-- ai: master-request 2026-10-26 -->

## Faithful to the paper

Never invent a number, a dataset, a comparison, an implementation detail or a link. Keep the
paper's own hedging, and keep what it reports apart from what you infer.

What the read says of another work rests on that work as you opened it in the survey, and is
said as that work's, apart from what the paper says of it. A work you did not open is spoken of
only in the words of the work that names it. <!-- ai: master-request 2026-12-22 -->
