---
description: Drawing a figure that shows data in a paper, such as results, an ablation or a distribution: which plot for which data, colour, type, error bars, panels, the checks and the caption.
---

<!-- Written from scipilot-figure-skill (MIT, 2026 Haojae), nature-figure, nature-statistics and scientific-writing of the old paper_writing_space; no code of theirs is taken. -->
# Data figures

A figure that shows data carries one claim, and shows it so that a reader who doubts it can check
it. This skill is for plots of data. A pipeline, a teaser or any image that is no plot is made with
`excellent-images`. A table is better where exact values matter.

| Needed for | Read |
|---|---|
| Which plot the data and the claim ask for | `references/chart-choice.md` |
| What is refused, and what is drawn instead | `references/pitfalls.md` |
| Size, type, colour, error bars, panels | this file |
| The caption and the checks | `references/caption-and-checks.md` |

## Before any code

Write these down first, for each figure:

- the claim, as one sentence with a verb: "X lowers the error by making Y cheaper", not "results";
- the question each panel answers, with one panel as the main one; a panel that can be covered
  without loss is cut or moved to the appendix;
- the data file and the code that makes it, the number of seeds, folds or runs, and the unit that
  counts as one independent sample;
- the statistics the claim needs, and the objection a reviewer would raise first.

Group the tables and runs by the claims they support first, and not one figure per table. The same
metric redrawn by another statistic is no second piece of evidence. Runs matched by data set, seed
or subject are drawn as paired differences.

Nothing is left out to make a claim look better. An excluded point is named with its rule and
counts. When there are too many points to draw, rasterise the marks; do not sample them.

## Size and type

- Set the figure to its printed width from the start and never rescale it: single column about 3.3
  in for IEEE and CVPR-like two-column pages, 5.5 in for NeurIPS and ICLR text width. Take the
  exact number from the venue's own style file. (widths: general knowledge; check the style file)
- Text at that size is 6 pt or more, 7 to 8 pt is comfortable. Subscripts shrink to about 0.7, so
  check them too.
- One font through all figures, the kind the venue's style file takes, and a sans where it takes
  none, embedded as TrueType: `pdf.fonttype` and `ps.fonttype` 42, `svg.fonttype` none;
  never Type 3. A venue that asks for Type 1 (ICML's snapshot does) holds: there the figure's text
  is set by LaTeX (`text.usetex`; general knowledge, checked with `pdffonts`). Neither Arial nor
  Helvetica is installed on this machine; Liberation Sans is.
- Plots are vector (PDF). Photos and renders are PNG at 300 dpi or more. Never JPEG, never a
  screenshot.

## Axes, marks and colour

- Left and bottom axes only, light or no grid, no box around the legend; label the lines directly
  where there is room. Every axis has its quantity and its unit.
- Bars start at zero; what does not fit that is drawn as points. A line or point plot may start
  elsewhere, with the limits visible; a range cut out of it is marked with a break and named in the
  caption. No second y axis: use two
  panels that share the x axis.
- Colour-blind safe palettes: Okabe-Ito for categories, viridis, magma or cividis for continuous
  values, `RdBu_r` centred on zero for signed ones. Never rainbow or jet. Red against green is
  never the only cue.
- Colour is never alone: add line style, marker or hatch, and look at the figure in grey once.
- One method keeps one colour in every panel and figure of the paper. The paper's own method is
  the most salient; baselines are calmer. More than five colours are better labelled directly.
- A colour map has a colour bar with its label, and panels that are compared share the limits.

## Error bars and statistics

- Say in the caption what each bar, band or box is (SD, SEM, 95% CI, IQR), what n is and what
  counts as one sample: seeds, folds, scenes, subjects. Comparable panels use the same definition.
- For a learned model also: the splits, the number of seeds, the metric's definition, the baseline.
- No significance stars without the test, the comparison and the correction, named in the caption.
- A claim of a difference needs the size of the effect and its spread, not only a p value.
- Prefer points to bars at small n: see `references/chart-choice.md`.

## How it is made

- Python, with matplotlib and seaborn, in an environment of the workspace's uv (rule `uv`) in the
  paper's own folder, its `pyproject.toml` and `uv.lock`. A script runs, after
  `source ~/.cortex/.uv/env`, as
  `~/.cortex/.uv/bin/uv run --project <paper> python figures/src/<stem>.py`. No
  environment holds them by default.
- Each figure has one script under `figures/src/<stem>.py` that reads the data file and writes
  `figures/<stem>.pdf`; nothing is edited by hand afterwards.
- The script is code and is written as the project's rule on code says.
- After it, the checks and the caption: `references/caption-and-checks.md`.
