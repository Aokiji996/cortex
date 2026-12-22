---
description: How a progress page of Cortex is written: its format, the eight kinds of content and the syntax of each with an example, the caption every figure has, the boxes, the media and their formats, the check before review, how the page looks in review, and how a project's pages are exported.
---

# progress

How a progress page is written. The rule `progress`
(`~/.cortex/.dev/harness/write/rules/progress.md`) says where a page lies, who
writes and reviews it, and when it is exported. A page starts from the format file beside this
one, `format.md`: its headings are examples, every `<...>` is filled in, and a part that has
nothing to say is left out.

## The page

- **The file** is `openspec/progress/<project>/<yy-mm-dd>.md` in a worktree of the progress
  project, named by the date it reports.
- **The first line is the title,** a heading of depth 1, and the only one of that depth. A page
  needs no frontmatter.
- **Plain Markdown** for the text: headings, lists, tables, links, code blocks. A link to
  another page of the same project is its file's name: `[last week](26-12-14.md)`.
- **A heading of depth 2 states one point,** said as a sentence. Under it stands what shows
  it. A page of more than about ten points is two pages' worth: say less, and link the work's
  own docs for the rest.
- **Short.** A page is read in a meeting. What needs a long explanation stays in the project's
  own docs, which the page names.

## The eight kinds of content

A component is called on a line of its own, with an empty line above and below it:
`::name{attribute="value" …}`. `compare` is a block: `:::compare{…}`, its items, then `:::`.
A file is always named `media/<file>`: a file of `media/<project>/`.

**Every figure has a caption:** one sentence that says what the figure shows, drawn under it.
A figure is everything below but a formula. Master comments on a figure by selecting words of
its caption, so the caption is what a comment on the figure is anchored to: write it as a
sentence that can be discussed ("The depth error falls until step 40k"), not a label ("Loss").
Plain words: a caption holds no Markdown. A figure without a caption is a hole of the page:
the check reports it, the export stops on it, and the hub says "No caption: nothing to comment
on" in its place.

| Figure | Where its caption is written |
|---|---|
| A picture alone in its paragraph | The words in brackets: `![<caption>](media/<file>)`. A title, `![…](media/<file> "<caption>")`, is the caption when there is one |
| A diagram | After the language: ```` ```mermaid caption="<caption>" ```` |
| A chart, an SVG, an HTML file, a video, a splat, a point cloud | `caption="<caption>"` in the call |
| A comparison | `caption="<caption>"` in the block's first line |

### 1. A picture

```
![The depth map of frame 12: the far wall is flat](media/depth-12.png)
```

PNG, JPEG, WebP, GIF, AVIF or SVG. The words in brackets are the picture's caption, drawn
under it. A picture inside a sentence or a table is no figure and needs none. A click on a
picture (or an `::svg`) opens it as large as the window allows, where the reader zooms in down
to single pixels and reads the pixel under the pointer: give the picture at its full resolution
and do not enlarge a detail into a second picture.

### 2. A diagram

````
```mermaid caption="From the images to the depth map"
flowchart LR
  images --> encoder --> head --> depth
```
````

A Mermaid block is drawn on the hub and in an export, its caption under it. A `d2` block is
drawn in an export only: the hub shows its text, so a page uses Mermaid.

### 3. A chart

```
::chart{src="media/loss.json" height="360" caption="The depth error falls until step 40k"}
```

The file is a Plotly figure: JSON with `data` and `layout`, as `fig.write_json("loss.json")`
writes it in Python. Give the axes their names and units in the figure itself. `height` is in
pixels, 420 when absent. A drag moves the chart, the wheel zooms it, a double click shows the
whole, and the pointer shows the values: of every series at one x when the series are lines or
bars over one shared x axis, else of the nearest point. Its tools zoom, select a region and
open it enlarged. Name each series (`name`) and give `hovertemplate` units where a bare number
would not say what it is. A `dragmode` or `hovermode` set in the figure's `layout` is kept; a 3D
chart, a map or a pie keeps Plotly's own drag.

### 4. A formula

```
The loss is $L = \lambda_d L_d + \lambda_n L_n$, with

$$
L_d = \frac{1}{N} \sum_i \lvert d_i - \hat d_i \rvert
$$
```

TeX, between `$` signs in a line, between `$$` lines on its own. A formula is text, not a
figure: it has no caption, and master comments on it by selecting it.

### 5. An SVG or an HTML file

```
::svg{src="media/pipeline.svg" caption="The pipeline: one encoder, two heads"}

::html{src="media/attention.html" height="520" caption="Attention over the image, by layer"}
```

`svg` draws the file inside the page, so it follows light and dark. `html` runs one HTML file
in a frame of its own, 480 pixels high when no `height` is given: it can run its own scripts
and load files that lie beside it in the media folder, and it can reach nothing of the hub and
nothing on the web.

### 6. A video

```
::video{src="media/turntable.mp4" loop="true" caption="The reconstruction, turned once"}
```

MP4 with H.264 video, which every browser plays; no file is converted. `start="12"` begins at
that second, `autoplay="true"` plays it muted as soon as it shows, `loop="true"` starts it
again at its end. A video loads only when it is played.

### 7. A comparison

```
:::compare{caption="Depth before and after the new head"}
![before](media/depth-old.png)
![after](media/depth-new.png)
:::
```

A comparison holds two items or more, as many as the point needs. The words in brackets label
each item; the block's caption stands under the whole, and is the one caption the comparison
needs. Two pictures of the same size, or two videos, are compared under a divider the reader
drags; anything else stands in a grid, each item labelled, and the reader zooms, moves and turns
them together and shows one alone with a click or the keys 1 to 9.

Pictures are image lines; every other item is a call with its label in brackets and its file
from `media/`: `::chart[…]{src=…}`, `::svg`, `::html`, `::video`, `::splat`, `::pointcloud`.

```
:::compare{caption="Depth maps of frame 12 from three models: only ours keeps the far wall flat"}
![Ours](media/depth-ours.png)
![Baseline](media/depth-base.png)
![Ground truth](media/depth-truth.png)
:::

:::compare{caption="The loss of three seeds falls alike until step 3k" columns="3" height="260"}
::chart[Seed 1]{src="media/loss-seed1.json"}
::chart[Seed 2]{src="media/loss-seed2.json"}
::chart[Seed 3]{src="media/loss-seed3.json"}
:::

:::compare{caption="The splat at 30k and 60k steps: the hedge fills in"}
::splat[30k steps]{src="media/garden-30k.spz"}
::splat[60k steps]{src="media/garden-60k.spz"}
:::
```

`columns` sets the grid's columns (left out, they follow the number of items and the width),
`height` the height of a chart's or a scene's cell. The views are linked: the pictures show the
same place, the charts the same ranges and the values at the same x, the videos play on one
time, and a drag turns every scene alike: scenes of one place are seen through one camera,
scenes in coordinates of their own each about its own centre. `link="false"` frees them.
Scenes in a comparison wait behind one Enable for all of them.

### 8. A 3D scene

```
::splat{src="media/garden.spz" caption="The garden after 30k steps"}

::pointcloud{src="media/garden-points.pcd" size="2" caption="The points the scene starts from"}
```

`splat` shows a Gaussian splat scene: SPZ, SOG, PLY, SPLAT or KSPLAT. `pointcloud` shows a
point cloud: PCD or PLY; `points` is the most points drawn (2000000), `size` the point size,
`color` the colour of points that have none. Both take `height`, 540 when absent.

A scene starts as a box with its file's name and size and the button Enable: nothing of the
file is read before. Enable loads it, Disable frees it again. So a page may hold several
scenes, and a reader loads the one in question. Say in the text what is to be seen in each.

## Boxes

```
:::note[Not checked yet]
The numbers of the last row come from one seed.
:::
```

The kinds are `note`, `tip`, `info`, `warning` and `danger`. The words in brackets are the
box's title; without them the kind's name stands there.

## The media

- **Where:** `media/<project>/` of the worktree, which is a link to the main checkout's folder.
  Folders inside it are allowed: `media/run-12/depth.png` is the file
  `media/<project>/run-12/depth.png`.
- **Names:** letters, digits, `-`, `_` and `.`, no space, no dot first. A name says what the
  file shows and, for a result, the run it comes from: `depth-run12-40k.png`.
- **A file a merged page shows is never changed or removed** (rule `progress`). A new version
  gets a new name.
- **Size.** A picture is as large as it is shown: about 1600 pixels wide is enough. A video is
  short and compressed: `ffmpeg -i in.mov -c:v libx264 -crf 23 -pix_fmt yuv420p -an out.mp4`.
  A splat is best as SPZ or SOG; a PLY of several hundred megabytes is thinned or converted
  first. A point cloud of more than a few million points is thinned first.
- **Made by a script, the script stays in the project it reports on.** The page names the run
  or the commit the file comes from.

## Before the page is put in review

1. Run the check, with the page's full path:

   ```sh
   ~/.cortex/.dev/present/scripts/check <worktree>/openspec/progress/<project>/<yy-mm-dd>.md
   ```

   It prints, with its line, each thing that would leave a hole in the page: a media file that
   is not found, a component's file that is no media file, a call that cannot be read, a
   figure without a caption. Mend each. A line that starts `note:` stops nothing; read it and
   mend what is a slip. Its first run installs its packages, which takes some minutes.
2. Read the page once as its reader: the title and the points alone must tell the state.
3. Commit the page, then call `review` on it.

## In review

Master reads the page on the hub with its components drawn, each with its caption under it
and nothing else around it. A comment on a figure is made on its caption: master selects words
of it, as of any sentence, and the comment names the line of the call and those words. The
line that calls a component is hidden; the hub shows it when it changed in something other than
the caption, when the component could not be drawn, or when master asks for it. A comment is
worked into the page as into any Markdown file, and the page is put in review again. When only
a media file changed, under a new name, the page names the new file, so the change shows in
the page.

## The export

The coordinator runs it, on master's word only (rule `progress`):

```sh
~/.cortex/.dev/present/scripts/export <project>
```

It builds the site of that project's merged pages with their media and prints the folder,
`~/.cortex/04-release/<project>-progress`. Where a page has a hole, it prints the
lines the check prints and writes nothing. The folder is opened with `node serve.mjs` in it;
its `README.txt` says how. `--base /<address>/` builds the site for a server that shows it
under that address, `--title "<title>"` names it.
