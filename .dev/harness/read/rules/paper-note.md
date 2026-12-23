---
description: The fixed structure of a paper's read and of its note: the read's own file in the project, the note in the vault with its regions, and the Contents skeleton every read fills.
---

# Paper note structure

A paper has two files. Its **read** is a file of the project `library`: a reader writes it and
master reviews it. Its **note** is a file of the vault: the plugin makes it, and the read is
merged into it when master says so. How a paper is read is the skill `paper-read`; nothing here
says how to read.

## The read: `openspec/papers/<citekey>.md`

One file per paper, named by the paper's citation key. Master reviews only this file.

````markdown
---
citekey: huang2DGaussianSplatting2024
item_key: ABCD2345
attachment_key: PDFKEY12
pages: 14
---
# 2D Gaussian Splatting for Geometrically Accurate Radiance Fields

Project page: https://surfsplatting.github.io/

## Core components

- A splat is a flat disk, so a ray meets it at one point and its depth is the same from every view.

## Contents

### Problem

…

### Method

…

## Paper state

%%
> status:: no read
> rate:: 0
> interesting_rate:: 0
> ai_score:: 8
> code_url:: https://github.com/hbb1/2d-gaussian-splatting
> project_url:: https://surfsplatting.github.io/
%%

## Math topics

- Surface Splatting: Rendering a surface as oriented disks blended in screen space.
````

| Part | Holds | The merge to the vault writes it into |
|---|---|---|
| Frontmatter | `citekey`; `item_key`, the paper's key in Zotero; `attachment_key`, the key of its PDF; `pages`, the PDF's number of pages. These four and no other | nothing: the scripts find the note and check the page links with them |
| `# <title>` | The paper's title, right after the frontmatter | nothing |
| `Project page: <link>` | One line, exactly so, between the title and `## Core components`: the HTTP(S) link of the paper's project page. Only a paper that has one holds it; a paper with none holds no such line, never `None` and never the name alone. The code repository is no project page: it stays `code_url`, and a paper whose only page is its repository has no such line | the first line of the note's region `core_components`, with an empty line below it; its link is also the block's `project_url` |
| `## Core components` | `- ` bullets, one component per line | the note's region `core_components` |
| `## Contents` | The Contents skeleton, below | the note's region `contents` |
| `## Paper state` | Exactly the block of the note's region `paper_state` in the template, and nothing else: a `%%` line, the six lines `> status:: no read`, `> rate:: 0`, `> interesting_rate:: 0`, `> ai_score:: <0 to 10>`, `> code_url:: <the link, or None>`, `> project_url:: <the link, or None>`, in this order, and a `%%` line | the lines `ai_score`, `code_url` and `project_url` of the note's region `paper_state` |
| `## Math topics` | One line `- <Name>: <scope>` per topic the read proposes. The section is left out when it proposes none | the vault's `05-math/topics.md` |

- **The sections stand in this order,** and the file holds no other `# ` or `## ` heading
  outside a fenced block: the Contents use `### ` and below.
- **Between the title and `## Core components`** stands the project page's line, once, or
  nothing. No other text is taken there.
- **The project page's link is one the reader opened.** It comes from the paper itself (its
  first page, abstract or footnotes) or from the URL field of its Zotero item. When neither
  names one, the reader searches the web for it: the paper's title with its first author; the
  repository's README and its "homepage" link; the authors' pages. Whatever its source, the
  reader opens the page and sees that it is this paper's page, its title and its authors on it,
  before writing it. A link the reader only guessed is never written. <!-- ai: master-request 2026-12-22 -->
- **What is no project page:** the code repository alone, the paper's page on arXiv or at its
  publisher, and a page of another work by the same authors. A paper with no page found after
  that search holds no line, and the survey's record says where the reader looked.
- **The paper state is the template's block,** character for character: each field is
  `> <name>:: <value>`, one space after `>` and one after `::`, so that Obsidian's status widget
  and the collection pages read the same fields from the note. `status`, `rate` and
  `interesting_rate` are master's, set in Obsidian: a read holds them with the template's values,
  `no read`, `0` and `0`, and never another. `ai_score` and `code_url` are the read's. The
  heading `## Paper state` stays: the scripts and the hub find the section by it. <!-- ai: master-request 2026-12-22 -->
- **`project_url` is the project page's line again,** in the block, so that Obsidian and the
  collection pages read it from the note: the line's link when the read holds the line, `None`
  when it does not. The two always agree; the check names both when they do not. The frame of
  `write_read.py new` holds no line and `None`, and the script writes both from one value. <!-- ai: master-request 2026-12-23 -->
- **An earlier read** may hold the old form, the two lines `- ai_score: <0 to 10>` and
  `- code_url: <the link, or None>`. It still passes the check, with a warning that names the
  block, and still merges; a read written now holds the block. <!-- ai: master-request 2026-12-22 -->
  Such a read holds no `project_url`: the project page's line says it, or `None`. A read's block
  holds all six lines; only notes may hold the five of before. <!-- ai: master-request 2026-12-23 -->
- **The key is named `item_key`, not `zotero_item_key`.** A note is found by `zotero_item_key`;
  the read is no note and must not be taken for one.
- **`write_read.py new` writes the frame** from the paper's keys, and `check_read.py` checks
  the file before it is put in review (skill `read-tools`).

## The note in the vault

- **Notes:** one per Zotero item, flat in the vault's `02-papers`, generated and regenerated
  only by Obsidian Zotero Integration with the `Aokiji` format from the vault's
  `template/Zotero.md`. File name: `[{venue} - {YYYY} - {MM}]{title}.md`. `{venue}` is the
  venue's abbreviation (CVPR, NeurIPS, arXiv, …), else the venue as Zotero has it, else the item
  type. A `Venue: <venue> <year>` line in the item's Extra outranks the Zotero fields and gives
  `{YYYY}`. An undated item shows `n.d.` in both date slots. Nobody edits the plugin's path
  templates by hand.
- **Join key:** the frontmatter `zotero_item_key` (the Zotero parent item). The PDF attachment key
  appears in the title line's `zotero://open-pdf/library/items/<ATTKEY>?page=1` link.
- **PDFs:** stay in Zotero's storage, `<Zotero's data>/storage/<ATTKEY>/`, never copied into the
  vault or the project.
- **Math chapters:** `05-math/<category>/<Chapter>.md` in the vault, one per general math topic.
  Link the full path of a written chapter, or `[[05-math/<name>]]` for a topic awaiting a chapter.

### Note layout (from the template)

1. Frontmatter: `title`, `citekey`, `zotero_item_key`, `item_type`, `date`, `doi`, `url`, `tags`.
2. `# <title>` with the open-PDF link (empty text; it names the attachment of the PDF), then the visible `📄 Open PDF in Zotero`
   line to the same PDF (`Show in Zotero` for an item without one), the status widget (`dataviewjs`),
   BibTeX and Abstract callouts.
3. `## Core components` — persistent region `core_components`: the read's `## Core components`,
   written by the merge to the vault; it is master's once master edits it. When the read holds
   a project page, the region opens with the line `Project page: <link>` and an empty line, so
   the page stands before the components. The template has no region of its own for it.
4. `## Highlights & Annotations` — regenerated from Zotero on every import.
5. `## Contents` — persistent region `contents`: the read's `## Contents`, written by the merge
   to the vault; it is master's once master edits it.
6. Persistent region `review` — no longer used. The template still holds it; no script writes
   it, and a note with or without it is taken.
7. Persistent region `paper_state` — `status`, `rate` and `interesting_rate` are master's;
   `ai_score`, `code_url` and `project_url` start as the read's values and are master's once master
   changes them (an edit, or a click on the status widget's stars). Master sets the first three in
   Obsidian or in the hub's Library, which writes the one line: the note is the truth of both.
   A note made before the template held `project_url` has the five lines without it: whatever
   reads the note takes it as `None`, and the merge adds the line after `code_url`. <!-- ai: master-request 2026-12-23 -->

Persistent regions render as `%% begin <name> %%` … `%% end <name> %%`. A read holds `%%` only
in the two lines of its paper state's block; anywhere else it would break the note's regions. <!-- ai: master-request 2026-12-22 -->

## Contents skeleton

Every read fills this skeleton under `## Contents` of its file, in English: the two sections, in
order. The Method follows the flowchart from input to output, and the paper's own figures are
cited where they support the text, as page links that open the PDF in Zotero.

`**Motivation:**` holds the original motivation alone: what was missing or going wrong.

`**Core innovations:**` holds one top-level bullet per innovation, which says what is new. Under
each stand two lines, in this order:

- **`- Why:`** names what the innovation answers: a gap of Motivation or Baselines, or the step
  of the Method that needs it.
- **`- From:`** holds where the idea comes from, as a chain from its root to this paper:
  `<root, year> → <step, year> → this paper`. Under it stands one bullet per step, the root
  first. A step opens with who names it as a source: `Named by the paper` for a work the paper
  itself gives, with the page link; `Found by the survey` for a work the reader's survey found;
  `Named by <work>, not opened` for a work the reader could not open. The last step opens with
  `This paper:` and says what is carried over, then after `new here:`, in one clause, what is
  really new. When the survey finds no earlier source, the line is
  `- From: no earlier source found; looked in <where>` and has no steps.

A work is named by its authors, year, title and venue, with its key in Zotero as a link,
`([<KEY>](zotero://select/library/items/<KEY>))`, or its DOI or arXiv link when Zotero does not
hold it. How the works are surveyed before the read is written is the skill `paper-read`; the
survey's record lies beside the read, in `openspec/changes/read-<citekey>/records/survey.md`,
and is no part of it.

````markdown
### Problem

**Motivation:**
- …

**Baselines:**
- …

**Core contributions:**
- …

**Core innovations:**
- …
  - Why: …
  - From: … → … → this paper
    - Found by the survey: …
    - Named by the paper: …
    - This paper: …; new here: …

### Method

```mermaid
flowchart LR
  A[input] --> B[step] --> C[output]
```

One complete input → output account that follows the flowchart, the paper's figures cited where they support
it as [Fig. N](zotero://open-pdf/library/items/ATTACHMENT?page=N), and general math linked as
[[05-math/<category>/Chapter]].
````
