# The other outputs

- **Project page** (the line `Project page: <link>` between the title and `## Core components`): the paper's own project page, when it has one. <!-- ai: master-request 2026-12-22 -->
  - Take the link from the paper itself (its first page, abstract or footnotes) or from the URL field of its Zotero item. <!-- ai: master-request 2026-12-22 -->
  - When neither names one, search the web for it, in the survey (survey.md, "The project page"): the paper's title with its first author; the repository's README and its "homepage" link; the authors' pages. <!-- ai: master-request 2026-12-22 -->
  - Wherever the link comes from, open the page and see that it is this paper's page, with its title and its authors on it, before you write it; never write a link you only guessed. <!-- ai: master-request 2026-12-22 -->
  - Not a project page: a page that is only the repository, the paper's page on arXiv or at its publisher, a page of another work by the same authors. The code repository is the code link below. <!-- ai: master-request 2026-12-22 -->
  - A paper with no project page found after that search has no such line: never `None`, never the name with nothing after it. The survey's record says where you looked. <!-- ai: master-request 2026-12-22 -->
  - The same link stands again as the line `> project_url::` of `## Paper state`, or `None` there when the read holds no such line: the two always agree, and the check names both when they do not. <!-- ai: master-request 2026-12-23 -->
- **Core components** (`## Core components`): the method's building blocks, one `- …` bullet each.
  - Only the core ones, at most three bullets of one sentence each, on how the component improves on earlier work and how it can inspire later work, not its details. <!-- ai: huang2DGaussianSplatting2024 r2 -->
- **AI score** (the line `> ai_score::` of `## Paper state`): 0–10, the total of the placeholder rubric (Novelty 3, Evidence 2,
  Technical depth 2, Usefulness 2, Reproducibility 1) until master sets the standard.
  - Standard: evaluate `ai_score` by the paper's percentile rank among papers, replacing the placeholder rubric (for example, top 5% is 10, top 5%–15% is 9, and lower percentile tiers scale down across 0–10). <!-- ai: huang2DGaussianSplatting2024 r3 -->
- **Code link** (the line `> code_url::` of `## Paper state`): the paper's official code, or `None`.
- **Paper state** (`## Paper state`): the block of the note's region `paper_state` in the vault's template, character for character, and nothing else in the section: <!-- ai: master-request 2026-12-22 -->

  ```
  %%
  > status:: no read
  > rate:: 0
  > interesting_rate:: 0
  > ai_score:: <0 to 10>
  > code_url:: <the link, or None>
  > project_url:: <the project page's link, or None>
  %%
  ```

  - `status`, `rate` and `interesting_rate` are master's, set in the vault's note, from Obsidian or the hub's Library: keep the template's `no read`, `0` and `0`; the check refuses any other value. Only `ai_score` and `code_url` are yours. <!-- ai: master-request 2026-12-22 -->
  - `project_url` is yours too: the project page's line again, or `None` (above). <!-- ai: master-request 2026-12-23 -->
  - The frame of `write_read.py new` holds the block, its `project_url` at `None`; fill in `ai_score` and `code_url`, and `project_url` when you write the project page's line. A read of the old form, the two lines `- ai_score:` and `- code_url:`, is rewritten as the block when it is revised. <!-- ai: master-request 2026-12-22; master-request 2026-12-23 -->
- **Math topics** (`## Math topics`): follow [math.md](math.md); the section is left out when there is none.
