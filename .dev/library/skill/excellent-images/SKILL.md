---
description: Making the best images of a paper that are no plots of data, such as a teaser, a pipeline, a mechanism or a graphical abstract: the prompt is always written, and Codex makes the image from it.
---

<!-- Written from nature-figure, scientific-schematics and generate-image of the old paper_writing_space and from the schema of Codex's own skill imagegen; no code of theirs is taken. -->
# Excellent images

For every image of a paper that is no plot of data: the teaser, the pipeline, an architecture, a
mechanism, a scene, a graphical abstract. The prompt is always written; the image comes from it.
A plot of data is never made here: it is `data-figures`. Numbers, curves, bars and results are
never asked of an image model.

## Order of work

1. Write what the image is to say (below).
2. Write the prompt into `figures/<stem>.prompt.md`.
3. Give the prompt to Codex, which makes the image. It is always Codex, started by the plugin's
   rescue agent, and the skill `imagegen` there makes the image in its built-in mode. A simple
   diagram it may draw as SVG or code instead, from the same prompt, which is written all the same.
4. Look at it against the list below, and ask for one edit that names all that is held (below).
   At most three rounds after the first image.
5. Copy the chosen file into `figures/<stem>.png` (a drawn diagram: `.svg`, and `.pdf` for LaTeX),
   keep the prompt file in step with it.
6. Put it into the text, with its caption. In the first version the caption also holds the prompt
   the image was first made from.

## 1. What it is to say

Write it down before any prompt:

- the one sentence a reader should remember;
- the kind: teaser, pipeline, architecture, mechanism, scene, comparison, timeline;
- who reads it, and which words they know;
- the reading path: left to right, top to bottom, cycle, split;
- the parts and how they act on each other, in the paper's own words;
- what must not be implied, and what is left out because it does not serve the sentence.

## 2. The prompt

Plain sentences, in this form. Leave a line out when it has nothing.

```text
Use: <teaser / pipeline / ...> for a paper, <single column / full width>, <aspect ratio>
Message: <the one sentence>
Reader: <who>
Parts and relations: <each part, its count, what goes to what, and the direction of each arrow>
Layout: <reading path, the main element, what stands in front>
Style: flat, vector-like, clean, white ground, few restrained colours, high contrast
Colour by meaning: <part A blue, part B orange, the same as the paper's figures>
Text: only these words, spelled exactly: "<label>", "<label>"
Not in the image: numbers, results, axes, logos, figure number, caption, prompt text,
  decoration, anything not named here
```

- Say what is there and where, not how it should feel. A vague prompt gives a decorative image.
- Concrete over general: "three camera frustums facing one point cloud", not "a multi-view scene".
- Cap what is in it: about three to five parts and ten to fifteen words, unless the method needs more.
- A pipeline's parts are the method's steps under the text's own names, in its order, and the last
  is the real output. No part says an effect such as "better accuracy".
- Several images of one paper share the same style lines, and the earlier image is given to Codex as
  the reference.
- Few labels, all short. Long text is wrong more often; set it in LaTeX or with an editor.
- To change an image, name what changes and what stays: "change only the arrow, keep the rest".
- One edit names all that is held, each thing by what changes, and what stays, and gives Codex the
  image as the input. Each edit is written into the prompt file, and its image is a new file, so a
  worse one is dropped for the one before. An edit and the look at its image are one round. What is
  still held after the third round goes to master with the image.
- Ask for two or three layouts first, choose one, then the details.

## 3. Codex makes the image

- The prompt file goes to Codex through the plugin, with the words to make the image from it and to
  copy the chosen file to `figures/<stem>.png`. Codex saves images under its own
  `generated_images` folder by default.
- `imagegen` is used in its built-in mode only. Its mode that needs a key (`OPENAI_API_KEY`, its
  script `image_gen.py`) is not used.
- Whether an image is made in a run started by the plugin was not tried. If Codex cannot make it,
  say so to master and wait; no other service takes its place.
- Codex sends the prompt, its edits and the images given as input to an outside service. They name
  the method and its parts; they hold no unpublished number or result, no data, no name of a
  person, and no text of the paper beyond its labels.
- Where master says that a paper's method may not go out, no prompt of it is sent and its images
  are not made this way.

## 4. The look

Open the image itself, at the printed size, and say one specific thing seen for each; "looks good"
is no answer. Take the file from the path Codex names, never the newest in a folder. An image that
could not be opened is not reviewed, and so is not good:

- does it say the one sentence without its caption;
- is each part, count, direction and order as in the paper;
- is every word spelled as given, and none added;
- is there an invented number, result, part, logo or mechanism: then it is redone;
- is it readable in the column, in grey, and for colour-blind readers;
- does it look like the paper's other figures;
- could a reader take it for a photo or a measurement of something that was not observed.

Text, arrows and numbers that must be right are set anew with an editable tool over the image.

## 5. The caption, with the prompt in the first version

- The caption says what is shown and how to read it, like every caption
  (`data-figures/references/caption-and-checks.md`).
- In the first version the prompt follows it: the prompt the image was first made from, as written
  in `figures/<stem>.prompt.md`. The edits stand in the prompt file alone:

```latex
\caption{The pipeline. Camera rays (blue) are ... \textbf{Prompt:} Use: pipeline for a paper ...}
```

  Characters that LaTeX reads are escaped (`%`, `&`, `_`, `#`, `$`). A long prompt makes a long
  caption, which is meant: master reviews the prompt with the image.
- Before the paper goes out, the prompt is taken out of the caption and out of the source, not
  hidden by a command: a published LaTeX source shows it. The prompt file stays in the repository.

## 6. Before it goes out

- The venue's and journal's rule on AI-made images is read on its official page, with the day
  noted; some bar them, some ask for a statement. Until then the image is a draft.
- The statement is written where the venue asks for it: the tool, its version, what it made and
  who checked it. It is confirmed by the authors, not made up.
- The prompt file holds, at its end: the tool, the date, how many candidates, what was corrected
  by hand.
