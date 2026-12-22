# The survey before the read

A read that takes the paper's own word for the works around it gets its baselines and its
novelty wrong. So every paper is surveyed before anything of its read is written: you open the
works it stands on, and read the paper with that knowledge. Most of what a paper offers as new
is carried over from an earlier task or line of work; the survey finds where. <!-- ai: master-request 2026-12-22 -->

## What it answers

| Question | Answered from |
|---|---|
| **The baselines.** What each work the paper builds on, compares against or argues against really does, on which task, and what it leaves open | the baseline itself, as you opened it; then how the paper describes it, and where the two differ |
| **The source of each innovation.** Where its idea comes from, traced back to its root: this paper takes it from X, X took it from Y, Y is where it first appears, often for another task. At each step, what the idea was there | each work of the chain, as you opened it |
| **The competing works.** The works close in time that do nearly the same, where they matter for judging what is new | the paper's related work, a search, and the works themselves |

## The steps

1. **Read the paper once for its map,** and write nothing of the read: the abstract, the
   introduction, the related work, the outline of the method, the tables of the main results
   and the reference list. Note the method it starts from, the baselines of its main results,
   the works it argues against, what it offers as new, and the works it names for each of
   those ideas ("inspired by", "following", "we adopt", "similar to", "builds on"), each with
   its page. <!-- ai: master-request 2026-12-22 -->
2. **List the works to open,** in the order of "How wide" below, and stop at its bounds.
3. **Open each work** (below, "Opened"), with one question: what it was listed for. Note what
   it really does, on which task, what it leaves open, and which earlier work it names for the
   idea you follow. <!-- ai: master-request 2026-12-22 -->
4. **Trace each innovation back, one work at a time.** While the work you opened names an
   earlier source for the idea, open that one next. Stop at a work that names none: it is the
   root, as far as the survey saw. A tool every paper of the field uses unchanged (an
   optimiser, a backbone) is no step of a chain. <!-- ai: master-request 2026-12-22 -->
5. **Search where the paper names nothing.** For an innovation with no named source, and for
   the competing works, search the idea under its other names and in the earlier task it most
   resembles, with at most three queries an innovation. Open what fits. A search hit you did
   not open is nothing. <!-- ai: master-request 2026-12-22 -->
6. **Add the works you used to Zotero,** as "Into Zotero" below says.
7. **Find the paper's project page,** as "The project page" below says.
8. **Write the survey's record** (below), and commit it.

Then read the paper in full and write the read. What the survey found goes into Baselines and
Core innovations as [contents.md](contents.md) says.

## How wide

- **At most 15 works are opened for one paper.** A work that serves twice (a baseline that is
  also a step of a chain) is opened once and counts once. <!-- ai: master-request 2026-12-22 -->
- **In this order,** so that the bound cuts the least needed first: <!-- ai: master-request 2026-12-22 -->
  1. the method or methods the paper starts from;
  2. the works each innovation is traced through, at most three works back from this paper on
     one line of descent;
  3. the baselines of the paper's main results: first those it argues against in its text,
     then the strongest by its main table;
  4. the competing works, at most three.
- **A chain that is not at its root after three works** ends with the source its third work
  names, written as not opened. A chain is not made to look complete.
- **What the bound left out is said.** A baseline of the main results that was not opened is
  listed in the record as left out by the bound, and the read speaks of it only in the paper's
  words.

## Opened

- **A work is opened** when you read, in the work's own text, at least its abstract, its
  introduction and the core of its method: the section that holds what it was listed for. <!-- ai: master-request 2026-12-22 -->
- **Not opened:** a search hit's summary, an abstract page alone, another paper's account of
  the work, a read of it in the project, and what you remember of it. Recall is no source.
- **A work you could not open** (no open copy, a book, a dead link) or that the bound left out
  is named as the work that names it gives it, and nothing is said of it beyond what that work
  says.

## The tools

| For | Use |
|---|---|
| The paper's own citations | its parse in the parse cache: the related work, the method and the reference list |
| Whether Zotero holds a work | `zotero_search_items` by its title, `zotero_search_by_citation_key`; then `zotero_get_item_metadata` for its key |
| Reading a work Zotero holds | `zotero_get_item_fulltext`, and `zotero_read_pdf_pages` for the pages it did not give. A read of it in the project (`openspec/papers/<its citekey>.md`) tells where to look and does not stand for opening it |
| Finding a work Zotero does not hold | the session's paper-search tools: `search_semantic`, `search_arxiv`, `search_google_scholar`, `search_dblp`, `search_openalex`, and `get_crossref_paper_by_doi` for a DOI |
| Reading such a work | `read_arxiv_paper`, `read_semantic_paper` or `download_with_fallback`, each with `save_path` set to your temporary folder: its default lies in the worktree. `use_scihub` stays off: only an open copy is taken. Else the web: the work's page on arXiv, at its publisher or at its authors' |
| Adding a work to Zotero | `survey_add.py` of the skill `read-tools`, and nothing else. It writes through the Zotero app on this machine, so the PDF lies in Zotero's own storage folder |

- **The survey writes three things and no other:** the survey's record, the works it adds to
  Zotero's `00-waitlist`, and then the read. Nothing goes into the vault, no candidate is
  filed, and what is downloaded or parsed lies in your temporary folder, outside the vault and
  the project. <!-- ai: master-request 2026-12-22 -->
- **The session's `zotero` tools only read here.** None of their writes is called: no item,
  attachment, note, annotation, tag or collection is made or changed with them.

## Into Zotero

A work you opened in the survey and the read uses, which Zotero does not hold yet, is added to
Zotero's collection `00-waitlist`, together with its PDF, where it waits for master to class or
read it. Master's standing word covers this one write; how it is made, with its dry run, is the
skill `zotero-read`, "The works of a paper's survey". <!-- ai: master-request 2026-12-22 -->

- **Only a work the read uses:** a baseline, a step of an innovation's chain, a competing work
  the read names. Never a search hit, and never a work you did not open.
- **First see whether Zotero holds it.** The command looks through the whole library, every
  collection, by the DOI, by the arXiv number whatever its version, and by the title with the
  first author. A work that is there, in any collection, is not added again and not moved: the
  read names it by the key it has. Give each row every identifier the work has, so that a
  preprint and its published paper are known as one. <!-- ai: master-request 2026-12-22 -->
- **Every added item has its PDF.** Find a free and lawful PDF of the work (arXiv, the
  publisher's open access, the authors' page, an open repository) and name it in the row. A
  work with none is not added: it stands in the survey's record and in your line to the
  coordinator as `not added: no PDF found`, with its title, authors, year and link, so that
  master can add it by hand. The read names it by its link. <!-- ai: master-request 2026-12-22 -->
- **Into `00-waitlist` only.** No other collection, no tag, note or change on an item that is
  there, and nothing deleted.
- **When a write is refused,** Zotero's own words stand in the command's answer: the work is
  `not added: Zotero refused the write: <its words>` in the record and in your line, with its
  title, authors, year and link, and the new item was removed again.
- **When nothing can be added** (Zotero is not running, writing is not allowed, Zotero has no
  such collection), go on: the read names those works by their links, the record says why none
  was added in the command's one line (`allow writes in Zotero: …`), and the coordinator is
  told that line for master. The dry run says it first, in `write`.

## The project page

The read holds the paper's project page when it has one (rule `paper-note`). <!-- ai: master-request 2026-12-22 -->

- **First the paper and its Zotero item:** the paper's first page, abstract and footnotes, and
  the URL field of its item (`zotero_get_item_metadata`).
- **When neither names one, search the web,** in this order, and stop at the first page that
  is this paper's: the paper's title with its first author's name; the README of the paper's
  repository and its "homepage" link (the box "About" on GitHub); the authors' own pages, the
  first author's first.
- **A page is the project page** only when you opened it and saw on it this paper's title and
  its authors. Not a project page: a page that is only the repository, the paper's page on
  arXiv or at its publisher, a page of another work by the same authors, a page about the paper
  by someone else.
- **No page found:** the read holds no line, and the record says where you looked.

## The survey's record

`openspec/changes/read-<citekey>/records/survey.md`, in your worktree. The hub takes everything
under a change's `records` folder as evidence: master reads it on the page, and it is never put
in review. The read stays the one reviewed file. <!-- ai: master-request 2026-12-22 -->

```markdown
# Survey: huang2DGaussianSplatting2024

Surveyed 2026-12-22: 9 works opened, 2 not opened, 3 added to Zotero's `00-waitlist`.

## Works

| Work | In Zotero | Listed as | Read | Found |
|---|---|---|---|---|
| Kerbl et al., 2023, "3D Gaussian Splatting for Real-Time Radiance Field Rendering", ACM TOG | `ABCD2345` | the method it starts from; baseline | abstract, §1, §4–5 | … |
| Pfister et al., 2000, "Surfels: Surface Elements as Rendering Primitives", SIGGRAPH | `EFGH6789`, added | source of innovation 1 | abstract, §1–3 | …; names Levoy and Whitted (1985) for points as primitives |

## Chains

- The disk as the fitted primitive: Points as Display Primitives (1985) → Surfels (2000) → 3D Gaussian Splatting (2023) → this paper

## Where the paper and a work differ

- <the work>: the paper says … (p. N); the work itself ….

## Not opened

- Levoy and Whitted, 1985, "The Use of Points as Display Primitives", named by Pfister et al. (2000): no open copy found.
- <a baseline of the main results>: left out by the bound.

## Not added to Zotero

- not added: no PDF found. <title>, <authors>, <year>, <DOI or arXiv link>.
- not added: Zotero refused the write: Zotero answered 403: File editing denied. <title>, <authors>, <year>, <link>.

## Searches

- `search_semantic`, "planar Gaussian primitives surface reconstruction": 2 of 10 fit, 1 opened.

## Project page

- https://surfsplatting.github.io/: named on the paper's first page; title and authors seen on it.
```

- **It holds what the works say, not what you did.** One row per work, with what it was listed
  for, which parts you read and what you found there; the chains; each difference between the
  paper's account and a work; what was not opened and why; each work you opened that could not
  be added to Zotero, with its reason: `no PDF found`, a write Zotero refused or that failed,
  with Zotero's own words, or the one line that says why nothing could be written; the
  searches and what fit; the project page and where it came from, or, when none was found,
  each place you looked (`none found: not in the paper or its Zotero item; web search "<title>
  <first author>"; the repository's README, no homepage link; the first author's page`). A
  section with nothing to say holds `None.`
- **`In Zotero`** is the work's key, with `added` when the survey added it, or `no` with the
  work's link when it is not there: a work not opened, or one not added (for want of a PDF, or
  for a write that was refused or not allowed).
- **In a later round** the survey is not made again. Open more only where master's comments
  reach a baseline, an innovation or a work, and bring the record up to what the read then says.
