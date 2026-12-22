---
description: The checks of a paper and how its PDF is built: the hub builds it by itself after every edit and says where the build stands; the check of the citations, the check of the bibliography, the images of the pages, and a build of one's own apart for a look.
---

# paper-build

How a paper's PDF is built, and how a paper is checked before its text is put in review. The
scripts lie beside this file: `~/.cortex/.dev/harness/write/skill/paper-build/scripts/`.
The rule `paper` says what a text must hold before it is put in review. All of it is for LaTeX
alone. `<paper>` below is the paper's folder in your worktree, `openspec/paper`.

## The build is the hub's

Master's words: "auto-compile for each paper when edit the files".

**You run no build after an edit.** The hub builds the paper by itself whenever a file it is
built from changes, whoever changed it: you, another agent, or master in an editor.

- **The main file** is the `.tex` that holds `\documentclass`, under any name. The PDF is the
  file of the same stem beside it: `openspec/paper/main.pdf` for `openspec/paper/main.tex`.
- **What counts as a change:** any file in the main file's folder or below it that ends in
  `.tex .bib .bst .cls .sty` or is a figure (`.pdf .png .jpg .eps .svg`), and a `latexmkrc`
  beside the main file. Keep everything the paper is built from in that folder.
- **How it builds:** `latexmk`, with pdflatex, about two seconds after the last change. A
  `latexmkrc` beside the main file is followed, so a template that needs xelatex, lualatex or
  biber is built as it asks. It builds with SyncTeX (`-synctex=1`). The build's files, the
  SyncTeX data among them, lie in the hub's own folder: the paper's folder gets the PDF and
  nothing else.
- **The PDF stands open for master's comments** at any time. The hub finds each comment's
  place in the sources by the SyncTeX data of that PDF, else by its words, and gives it as
  `source` in `read`. What you do with such a comment is the rule `paper`'s ("A comment on the
  paper's PDF").
- **A build that fails keeps the last good PDF.** The PDF is replaced only by a build that
  stands.
- **The hub never commits.** You commit the PDF (below).

### Where the build stands

Call the hub's tool `items {agent}` and read `builds`: one entry per document of your worktree.

| `state` | Means | You |
|---|---|---|
| `built` | The PDF beside the main file is the build of the sources as they are | go on; read `undefined` |
| `waiting`, `building` | A build is due or runs | call `items` again in a few seconds |
| `failed` | The build failed; the PDF is the last good one | read `errors`, mend the source; it is built again by itself |

- `errors` holds the log's error lines, each with its file and line:
  `./sections/02-method.tex:14: Undefined control sequence.`
- `undefined` holds the log's lines that name an undefined reference or citation. A text is
  put in review with none.
- A failure in a file that is not yours (another section in the middle of a change, in a
  worktree you do not hold) is not yours to mend: tell the coordinator.

### Before you put a `.tex` file in review

1. Call `items {agent}` until the paper's build is `built`, with no `undefined` line.
2. Commit the PDF: `git add <paper>/<main>.pdf && git commit -m "<section>: the paper's PDF"`.
3. Then call `review`. Master reads the section beside this PDF, which the page opens at the
   section's place. No PDF is cut out for a section.

Never copy a PDF into the paper's folder by hand, and never build inside the paper's folder:
the PDF there is the hub's alone, and only the hub's build has the SyncTeX data that finds
master's comments in the sources.

## The checks

| Command | Checks | Fails when |
|---|---|---|
| `bash scripts/check_citations.sh <paper>` | every `\cite` key of the `.tex` files has its entry in a `.bib` of the paper, and no `[TODO:cite]` is left | a key has no entry, or a placeholder is left |
| `bash scripts/validate_bib.sh <file.bib>` | the syntax of a bibliography, with `biber`, else `bibtex`, else by its own basic checks | the file has an error |

- Both are run before a text is put in review; `validate_bib.sh` also after every change of
  the bibliography.
- Neither says whether a citation is real or supports its claim: that stays with the agent that
  verifies the citations.
- `chktex` is run on the changed files before a text is put in review, as hints that stop
  nothing.

## The pages

A checker looks at the built pages as images, one per page, never as the PDF's text:

    bash scripts/pdf_review.sh <paper>/<main>.pdf <a folder outside the project>

- It needs `pdftoppm`, or ImageMagick's `convert` where that is missing.
- It does not clear the folder. Images of an earlier build are removed before it.
- The images go to a folder outside the project (your scratch folder): inside it they would
  wait for master. What the pages are looked at for is the rule `paper`'s.

## A build of your own

A checker that wants to see the build's own messages, or a build of the sources at one moment,
builds apart:

    bash scripts/compile.sh --outdir <a folder outside the project> <paper>/<main>.tex

- It runs the same `latexmk` command as the hub, from the paper's folder, and writes every
  file into `--outdir`. It puts nothing into the paper's folder and changes no file.
- An `--outdir` inside the project is refused.
- On an error it prints the log's error lines and ends with latexmk's exit code. An undefined
  reference or citation is printed and stops nothing.

## Their tests

`scripts/tests/compile.bats` and `check_citations.bats` test `compile.sh` and
`check_citations.sh` with `bats`; run `bats tests/` from `scripts/` after any change to a
script. The other two scripts have no test.
