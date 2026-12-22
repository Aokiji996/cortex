# Compile-based Checks (Phase 5) — pdflatex only, or skip

Compiling the paper turns many fuzzy regex checks into **authoritative** ones:
LaTeX/biber themselves report undefined references, undefined citations,
multiply-defined labels, overfull boxes, and the real page count.

**Hard rule: this phase runs on a TeX Live `pdflatex` toolchain (the Overleaf
engine) or not at all.** Overleaf's default compiler is pdflatex; page count,
line breaking, and Type-1 fonts only match Overleaf when we use the same engine.
A different engine (Tectonic/XeTeX) would give a *misleading* page count, so we
**never** fall back to one. If there's no pdflatex, **skip compiling and skip the page count entirely** and say
so in the report — a stated "skipped" is honest; a wrong number is not.

## 1. Detect the toolchain (never assume)

Probe `PATH` for a **pdflatex** only:

```bash
for t in latexmk pdflatex biber bibtex; do
  command -v "$t" >/dev/null 2>&1 && echo "found: $t -> $(command -v $t)"
done
# macOS: also check the MacTeX/BasicTeX symlink dir
ls -l /Library/TeX/texbin/pdflatex 2>/dev/null
```

- **`pdflatex` present** → use it.
  Prefer `latexmk -pdf` (drives the right passes + biber/bibtex). This is closest
  to Overleaf. No `latexmk` on `PATH` → the §2 fallback, never a bare single pass.
- **No `pdflatex`** → **skip** (see §4). Do **not** reach for `tectonic`, `xelatex`, or
  `lualatex` just to produce a number.
- **Skipped** → mark every compile-derived check, *including
  the page-count vs limit*, as **"skipped — no pdflatex toolchain"** in the report,
  and suggest checking the page count on Overleaf instead. Do not estimate it from
  another engine.

(If a template genuinely *requires* xelatex/lualatex, use the engine the template's docs
specify, if it is there.
The ban is on substituting a *different* TeX distribution like Tectonic, and on
swapping engines merely to dodge a missing pdflatex.)

## 2. Compile

```bash
# latexmk — runs the right number of passes + biber/bibtex:
latexmk -pdf -interaction=nonstopmode -outdir=<outdir> <main.tex>
# (only use -xelatex / -lualatex if the template's own docs require that engine)

# In Cortex: the write harness's skill paper-build has this build as compile.sh --outdir <outdir> <main.tex>
```

Compile from the project's main-file directory so `\input`/graphics paths
resolve. Use a throwaway output dir; **never overwrite the user's own build**.

## 3. Parse the logs (authoritative findings)

From `<main>.log` (and `.blg` for the bibliography tool):

- **Undefined references** — `LaTeX Warning: Reference `X' on page ... undefined`
- **Undefined citations** — `LaTeX Warning: Citation `X' ... undefined`  (and
  `.blg`: `I didn't find a database entry for ...`)
- **Multiply-defined labels** — `LaTeX Warning: Label `X' multiply defined`
- **Overfull/Underfull boxes** — `Overfull \hbox (NNpt too wide) ...` (large
  overfulls = content spilling into margins; report the worst offenders)
- **Missing packages/files** — `! LaTeX Error: File `X.sty' not found` (see §4)
- **Font issues** — Type-3 font warnings (relevant for ICML's Type-1 requirement)

Reconcile these with the Phase-3/4 regex results: the log is ground truth for
undefined refs/citations and missing `.bib` entries.

**Trust a log warning only after a complete multi-pass build** — a single
truncated `pdflatex` pass emits spurious "undefined reference/citation" warnings
that clear on the next pass; `latexmk` or its fallback runs the right passes for you
(§2), so drive the compile through it before believing an "undefined" finding. When you write a
log-derived finding to the report, **cite the source `file:line` it points to and
quote that line verbatim** in a `latex` block (the undefined `\ref`/`\cite`, the
line that overflows the margin) — the author fixes the `.tex`, not the `.log`; the
log message itself can ride along as evidence.

## 4. Missing packages or no pdflatex

- The log says `File 'X.sty' not found`: tell master which package is missing; nothing is
  installed without their word.

If no `pdflatex` exists, **skip Phase 5**: do not install or use another engine without master's
word. Here `pdflatex`, `latexmk` and `biber` are installed.

## 5. Page count vs the venue limit

Get the page count from the compiled PDF (e.g. `pdfinfo`, a tiny `pypdf`
snippet, or the last shipout in the `.log`). Because we compiled with **pdflatex
(Overleaf's engine)**, this count matches what the user will see on Overleaf.
Compare against the Phase-2 **main-text** limit, remembering what's excluded
(references, appendix; the NeurIPS
checklist; ICML impact statement). Because excluded material is interleaved,
state which pages you counted as main text rather than a false-precise verdict.
Over the limit is a 🔴 desk-reject risk at most venues (ICML/ICLR enforce it
strictly).

**If Phase 5 was skipped, do not produce a page count at all** — report
"page count: not checked (no pdflatex)", never an estimate from another engine.

## 6. Always annotate

State in the report: which pdflatex toolchain compiled it (and version) — or, if
you couldn't/didn't compile, exactly which checks (including the page-count
check) were skipped and why, with the suggestion to verify on Overleaf.
