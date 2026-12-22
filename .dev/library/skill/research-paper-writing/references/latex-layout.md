# LaTeX layout and float placement

For loose pages, stranded headings, floats that do not fit and an appendix that looks sparse. It
concerns placement, not prose. Taken from nature-polishing of the old paper_writing_space, without
what is Nature's own. Venue style files forbid changing margins and some float settings: read the
venue's rule before any of the settings below go into a submission; they are for the appendix and
for a paper with no such rule.

Change, compile, render to an image, look, and again. Never judge layout from the `.tex` alone.

---

## 0. Diagnosis workflow (do this first)

1. Compile and read the log for the three signals that matter:
   - `Float too large for page by Xpt` — a float (often figure+caption) exceeds the text height.
   - `Overfull \vbox` — content ran past the bottom margin (often `[H]` placement).
   - `Reference ... undefined` / `Citation ... undefined` — re-run needed (and for `xr-hyper`, compile the appendix first, then the main file twice).
2. Render pages to PNG and *look*: `pdftoppm -r 90 -png paper.pdf page`. Look at all pages
   side by side to spot whitespace, stranded headings, and split floats at a glance.
3. Measure figure aspect ratios from the source PDFs (`pdfinfo`, "Page size"):
   `aspect = width/height`. Then `displayed_height_pt ≈ textwidth_pt / aspect`.
   For a 1-in-margin `article` on US Letter, `\textwidth ≈ 468 pt`, usable
   `\textheight ≈ 620–650 pt`. Budget every page against that height.

---

## 1. The loose float page — top-align the glue

**Symptom:** a page holding only floats (two tables, or a figure) has a big band of
whitespace in the middle / above, content seemingly centered with gaps.

**Cause:** LaTeX's float-page glue is rubber and spreads floats to fill the page:
`\@fptop = 0pt plus 1fil`, `\@fpsep = 8pt plus 2fil`, `\@fpbot = 0pt plus 1fil`.

**Fix:** top-align floats so they pack from the top and slack collects at the bottom
(reads as an intentional page tail, not "loose"):

```latex
\makeatletter
\setlength{\@fptop}{0pt}            % no stretch at top → floats start at top
\setlength{\@fpsep}{14pt}           % fixed gap between stacked floats
\setlength{\@fpbot}{0pt plus 1fil}  % all slack to the bottom
\makeatother
% Let a page hold more float and less forced text:
\renewcommand{\topfraction}{0.95}
\renewcommand{\bottomfraction}{0.95}
\renewcommand{\textfraction}{0.06}
\renewcommand{\floatpagefraction}{0.80}
\setlength{\textfloatsep}{16pt plus 3pt minus 3pt}
\setlength{\floatsep}{14pt plus 3pt minus 3pt}
```

This single change fixed the spread-apart table pages in practice (a two-table page
went from a centered gap to a tight top-aligned block). Apply it in the appendix preamble.

---

## 2. Wide-and-short figures can never fill a portrait page — fix at the source

**Symptom:** a figure (e.g. a 1×N strip of per-dataset bars) sits at full width but is
short (aspect 3:1–4:1), leaving ~40–50% of the page empty; it also tends to strand the
next heading (see §4).

**Why LaTeX can't fix it:** the figure is width-bound at `\textwidth`. A 3.3:1 figure
at 468 pt wide is only ~140 pt tall. You cannot make it taller without making it wider
than the text, and stretching (`height=...` without keeping aspect) distorts it.

**Correct fix — draw the figure again with a taller aspect** (target ~**1.9:1–2.2:1**)
so two stacked panels + caption fill the portrait page. Its width stays the printed width, as
`data-figures` asks, so that no text is rescaled; only the height changes, e.g. `figsize=(6.5, 2.0)`
→ `figsize=(6.5, 3.2)`. Then:

- **Check that nothing else changed:** run the script at the *original* size first and compare with
  the shipped PDF. Only if they agree is the taller one trusted.
- **Change only that figure.** Where main text and appendix draw from one function, change only the
  call of the one that is loose.
- **Mind the caption budget.** A 5–6 line caption is ~80 pt. Size the figure so
  `heading + intro + 2 panels + subcaptions + caption ≤ usable height`.

---

## 3. Do not rotate to landscape

A rotated figure makes the reader turn the page. Prefer a taller redraw (§2) to
`sidewaysfigure`; landscape is for a table or figure that truly cannot be reshaped.

---

## 4. Float backlog → stranded section headings

**Symptom (very common in an appendix full of figures):** two or more section headings pile at the
top of a page above a huge empty gap; their figures appear pages later.

**Cause:** big floats can't be placed, so they defer; meanwhile body text and the next
`\section` keep flowing and stack up. The headings out-run their figures.

**Fix — bind each figure section into a "heading + figure" unit:**

1. Make the figure short enough to *share a page* with its heading + intro
   (`heading + intro + figure ≤ usable height`; see §2 caption budget).
2. Start the section on a fresh page: `\clearpage` immediately before the `\section`.
   This guarantees full height is available.
3. Pin the figure with `[H]` (needs `\usepackage{float}`) right after the heading/intro
   so it cannot float away:

```latex
\clearpage
\section{Per-dataset context scaling}
Figure~\ref{fig:scaling} shows ...        % short intro
\begin{figure}[H]                         % H = exactly here, no floating
  ...two stacked panels...
  \caption{...}\label{fig:scaling}
\end{figure}
```

Result: a fresh page with heading + intro + figure + caption that fills the page, with
no stranded heading.

**Also pin the *preceding* section's trailing figure.** A `\clearpage` before a heading
flushes the page early — if the previous section ended with a big floating figure whose
intro text is still on the page, you strand that text instead. Give that trailing figure
`[H]` too (and size it to fit with its intro), so the page before the `\clearpage` is
also full. (In practice: a timeline figure had to be shrunk ~10% so its intro paragraph
+ figure + long caption fit one page.)

---

## 5. `[H]` and `placeins` — sharp edges

- **`[H]`** (float package) does not float. If the figure doesn't fit in the remaining
  space it either page-breaks *before* itself (stranding preceding text) or overflows
  (`Overfull \vbox`). Safe only when you guarantee room — hence pair it with `\clearpage`
  and size-to-fit. Great for the heading+figure unit; risky mid-page.
- **`\usepackage[section]{placeins}`** puts a `\FloatBarrier` at every `\section`, keeping
  a section's floats inside it. Useful against backlog — **but** it flushes the previous
  float and can strand the *current* heading alone on a page if that section's figure is
  too tall to share. It fixed a two-heading pile-up yet produced one-heading-per-empty-page
  until figures were also shortened. Use it *with* §2/§4 sizing, not as a standalone cure.
- **Don't blanket-`\clearpage` every section.** Section-boundary clearpages create
  near-empty pages when a section is short. Use `\clearpage` surgically (figure sections,
  §4), not everywhere. (Removing 8 blanket clearpages once took an appendix 23→21 pages with
  even density.)

---

## 6. Multi-panel main-text figures — stack, don't cram

- A 2×2 grid shrinks panels; for **wide** panels prefer a **single-column vertical stack**
  (`a` over `b` over `c` over `d`), each near full width, on a dedicated float page `[p]`, each
  drawn at the width it is included with (`data-figures`). Reads larger and matches a 2-panel `a/b` stacked figure elsewhere.
- Tune inter-panel space with `\vspace` between `subfigure`s (e.g. `0.3em–0.8em`).
- If you see `Float too large for page by X pt` and X is small (<5 pt), shave the
  smallest thing first: reduce inter-panel `\vspace`, or panel width by ~2%, before
  touching the figure itself.

```latex
\begin{figure}[p]\centering
  \begin{subfigure}{0.66\textwidth}\includegraphics[width=\textwidth]{a}\caption{}\end{subfigure}
  \vspace{0.3em}
  \begin{subfigure}{0.66\textwidth}\includegraphics[width=\textwidth]{b}\caption{}\end{subfigure}
  ...
  \caption{...}\label{...}
\end{figure}
```

---

## 7. Page-count is not the metric — *fullness* is

Tightening loose pages can *reduce* count; enlarging short figures to fill pages can
*increase* it. Both are correct. A 20-page appendix where every page is full beats a 19-page appendix
with half-empty figure pages. Optimize for even density and no stranded headings, not for
the smallest page count.

---

## 8. Quick checklist

- [ ] Top-aligned float glue in the preamble (§1).
- [ ] Wide-short figures drawn again at ~2:1, same width, nothing else changed (§2).
- [ ] Upright, not landscape (§3).
- [ ] Each figure section: `\clearpage` + `[H]` heading-figure unit; trailing figure of the
      previous section also `[H]` and sized to fit (§4).
- [ ] No blanket section clearpages; no stranded headings (§5).
- [ ] Compile clean: no "Float too large", no "Overfull \vbox", no undefined refs.
- [ ] Every page of the final PDF looked at (§0).
