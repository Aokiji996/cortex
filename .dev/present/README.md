# present

What a progress page of Cortex is drawn and exported with. The pages themselves lie in the
project `03-present/progress`; how they are written is the write space's
(`~/.cortex/.dev/harness/write/README.md`).

The files were copied from the framework 01-Present at its commit
`3b821d482a1a4a3c93fc747cdd0717eaf75b105d`, as plain files: no submodule, no link, no history.
Its decks, talks, PowerPoint export and talk manager were not copied, and the site's talk stage
was taken out. What is here belongs to Cortex and is changed here.

| Folder | Holds |
|---|---|
| `components/` | The component library: the chart, the comparison, the video, the splat and the point cloud, the SVG and the HTML frame, the picture, the diagram and the formula (`src/components/`), the table of their names and attributes (`src/registry.ts`), the rules a page is read by (`src/reading/`), and the step that draws a folder of pages' diagram pictures (`src/build/`). A splat and a point cloud start as a box with Enable and are freed by Disable (`src/components/three/switch.ts`), the same on the hub and in an export. Every figure has its tools as picture buttons in a small bar in its top right corner, shown on hover and on keyboard focus (`src/components/Figure.tsx`): Fullscreen, an enabled scene's Reset view and Disable, a chart's zoom tools and Enlarge, and what a host adds (the hub's source switch); a picture, an SVG and a chart open enlarged over the page (below, "A figure looked at closely"); and its caption under it, which the hub draws itself as the page's own text (`Host.drawsCaptions`), since master comments on a figure by its caption |
| `part/`, `part.sh` | The components built as a part of the hub's page: one script with a React of its own, and Plotly, three.js and Spark as parts loaded when needed. `part.sh` builds it into `part/dist/` with the small install of `part/` alone (about 66 MB), stamped by the commit of its sources and left alone when they did not change. `.dev/service/build.sh page` runs it |
| `site/` | A folder of Markdown pages as a static site (Docusaurus): each file one page, the newest first in the sidebar and on the home page, the title given from outside (`src/build.ts`, `src/config.ts`) |
| `scripts/` | `export <project>`: the site of a project's merged pages with their media, into `04-release/<project>-progress/`. `check <page.md>`: what would leave a hole in a page, a figure without a caption among it (a component, a diagram, a picture alone in its paragraph). `src/serve.ts` is the server every export carries as `serve.mjs` |
| `install.sh` | Installs what the site, the scripts and the tests run on: about 1.1 GB of Node packages into `node_modules/`, out of git, as `package-lock.json` names them. The export and the check run it on their first use. The hub's build never needs it |

`part.sh` installs nothing where `part/node_modules` is a link or lies outside the checkout it runs
in (a worktree linked to the main checkout's install): `npm ci` empties that folder first, so it
would empty the other checkout's install. It says so in one line and stops.

## A figure looked at closely

One piece shows a figure enlarged over the page (`src/components/Enlarged.tsx`): the browser's
modal `<dialog>`, as large as the window, with a head naming what is shown (its caption) and its
tools, and Close. The page behind is inert and does not scroll; Tab stays inside; no key reaches
the page's own key handlers; Escape, Close or a click on the ground around the figure closes it,
and the focus goes back to what opened it. It is drawn at the end of `<body>`, carries the
host's theme, needs no inline script (the hub's Content-Security-Policy holds) and fades in only
where `prefers-reduced-motion` allows. It is rendered only while open, so a server render never
meets it, and nothing of it is drawn while exporting.

| Figure | In the page | Enlarged |
|---|---|---|
| A picture (`Image`), an SVG (`::svg`), a still picture of a chart or a 3D scene (`Still`, `enlargeable`) | The picture is a button (`Enlarge the picture: <alt>`, cursor zoom-in): a click opens it, Enter or Space too. A click that ends a drag or a selection of words (a caption selected for a comment), or comes with a modifier key, does not (`useOpener`) | `Zoomable` (`src/components/Zoomable.tsx`, maths in `view.ts`): fitted to the window, a small picture blown up; the wheel or a pinch zooms at the pointer, out to half the fit and in to 64 screen pixels a picture pixel (more where the fit is larger); a drag moves it, never leaving an empty edge; a double click flips between the fit and 1:1 at that point (four times the fit for a picture smaller than the window); `+` `-` `0` (fit) `1` (1:1) and the arrows (Shift: farther) do the same from the keys. Past 1:1 a picture's pixels are sharp squares (`image-rendering: pixelated`). A line under it says the zoom in percent of the picture's own pixels, the pixel under the pointer (`x 12, y 40`, counted from 0 at the upper left; an SVG's in its own units) and the size. An SVG is shown as a copy of its drawing, its ids made unique apart, in the theme's colours |
| A chart on plain x and y axes (scatter, bar, histogram, box, violin, heatmap, contour, waterfall, funnel, candlestick, OHLC, image) | A drag moves it (`dragmode: 'pan'`), the wheel zooms at the pointer, a double click shows the whole. The pointer shows the values: of every series at one x (`hovermode: 'x unified'`; `y unified` for horizontal bars) when all are lines or bars over one shared x axis, else the nearest point (`closest`). Its tools, in the figure's bar: Zoom in, Zoom out, Show the whole, Select a region to zoom (a switch: the drag draws a region, as it did before), Enlarge. A `dragmode` or `hovermode` the figure sets is kept (`src/components/chart-view.ts`) | The same figure drawn anew over the page at the ranges it was left at, with the same tools |
| Any other chart: 3D (`scatter3d`, `surface`, `mesh3d`), a map, a pie, a sunburst, polar, ternary, a mix of these with the above | Plotly's own drag and hover, as before (a 3D chart turns under a drag); the wheel zooms; the tool Enlarge alone | The same figure over the page |

Plotly writes into the figure it is given, so it is given a copy: "Show the whole" goes back to
the figure's own ranges (an axis without one is ranged anew from its data). Plotly's own grey
bar stays off. The hub opens a progress page's picture, which it draws itself, in the same view
through the part (`enlargePicture`), so a picture is looked at alike on the hub and in an export.

## A comparison of any number of items

`:::compare` holds two items or more, with no upper bound: pictures (`![label](file)`), and the
calls `::chart`, `::svg`, `::html`, `::video`, `::splat` and `::pointcloud`, each written
`::chart[label]{src="media/run1.json"}`, its file the talk's own (a web address, another
component or pasted HTML is a problem the check names). Kinds may be mixed. The words in
brackets label the item; the block's `caption` stands under the whole (`src/components/Compare.tsx`,
items in `compare/items.ts`, the rules in `src/registry.ts`: `compareLayout`, `checkItems`,
`compareSyncProblem`).

| Attribute | Meaning |
|---|---|
| `mode` | Left out: two pictures of the same proportions, or two videos, under the divider the reader drags; anything else in a grid. `slider`/`wipe`: the divider (two pictures or two videos only, else a problem). `side`, `grid`: a grid |
| `columns` | The grid's columns. Left out: 2 for up to four items, 3 for up to nine, 4 beyond, fewer where the width leaves a cell under 220 px |
| `height` | The height of a cell in pixels (charts and scenes; pictures follow their proportions). The grid scrolls inside itself past 80% of the window |
| `link` | `true` when left out: the views are linked. `link="false"` frees them |
| `sync` | Videos: `false` lets each play on its own time (in a grid) |

What is linked: pictures and SVGs share one zoom and place (a place in the picture's own
proportions, so pictures of other sizes show the same part); videos play on one clock; charts
share their axis ranges and the hover (the pointer over one shows the values of every chart at
that x); the scenes (splats and point clouds) turn, zoom and pan together (below).
HTML frames are not linked. Items of different kinds share nothing with each other.

Linked charts stand on one range per axis from their first draw, so bars and lines compare by
height at once (`commonRanges` in `src/components/chart-view.ts`). For each axis (`xaxis`,
`yaxis`, `yaxis2`, …) the range is the union of the ranges each chart takes by itself: the range
its file sets, else the one Plotly takes from its data. Only axes of one kind are joined: numbers
with numbers on the same scale (linear with linear, log with log), dates with dates, and
categories only when every chart holds the same categories in the same order; an axis of mixed
kinds, a multicategory axis or an axis only one chart has stays each chart's own. A reversed axis
stays reversed. The whole of a linked chart is that common range: a double click on one, or Reset
view in a phone's window, takes all of them back to it. With `link="false"` each chart keeps its
own range and its own whole; a single chart among items of other kinds is not concerned.

In a grid each item's label stands on a line of its own at the top of its cell, over the item and
never on it (a chart's title, an HTML file's words, a video's picture and a scene stay whole); the
line is added to the cell, so an item keeps the `height` written and the cells of a row are of one
height. Under the divider the two labels lie over the two sides, which have no cell of their own.
In a phone's window the label's line is a finger high.

A click on an item (not a drag, not on a chart, whose click belongs to it), its label, or the keys
1 to 9 show that item alone, filling the frame; then 1 to 9 and ←/→ swap the items at the same
view, a line above says "Baseline · 2 of 5", and Escape or "All 5 (Esc)" goes back. The tool
Enlarge moves the comparison, as it stands, over the page in the enlarged view, where the same keys
work; the first Escape there goes back to all items, the next closes it.

Scenes start as one box for the group: "3 3D scenes, 12.4 MB in all: drawn together once
enabled", and one Enable. Enabled, they are drawn in **one** WebGL canvas laid over the grid, one
viewport and scissor per cell (`src/components/three/group.ts`), so any number of scenes uses one
context of the browser's sixteen. Reset view and Disable stand in the comparison's tools; Disable
frees the canvas and everything loaded. Tested: three scenes, and twenty (ten splats, ten point
clouds) in one canvas.

Each cell has its camera, framed so that its scene is seen (`start` in `group.ts`, `sharePlace` in
`framing.ts`):

| When | Framing | What a drag, the wheel or a pan in one cell does to the others |
|---|---|---|
| The scenes show one place: every two of their boxes overlap for the most part (half of the smaller box or more lies inside the other), as reconstructions of one place do, also when one carries far floaters | Every camera on the union of the boxes, in the files' shared coordinates: the scenes line up | The same move: the cameras stay one |
| Any other (files in coordinates of their own: a splat at the origin, a scan in its map's frame), and every cell under `link="false"` | Each camera on its own scene's centre, from a distance that fits that scene's size | Linked: the same turn about each scene's own centre, the same zoom as a share of each start distance, the same pan as a share of each scene's size. `link="false"`: nothing |

The canvas says which held (`data-pp-framing="shared"` or `"own"`). A view is framed as for a square
cell and a narrower cell widens its vertical field, so a cell shown alone or enlarged keeps what it
shows.

Pages written for the former rules (two pictures under the divider, two to four videos) draw as
they did.

```
:::compare{caption="Depth maps of frame 12 from three models, the far wall differs"}
![Ours](media/depth-ours.png)
![Baseline](media/depth-base.png)
![Ground truth](media/depth-truth.png)
:::
```

## Drawn near the screen, eight at once

On a page that scrolls, a figure is drawn once it comes within 200 px of what is seen, counted from
the area it scrolls in (the hub's pane), and let go beyond 500 px, sooner only where one that came
near waits for its place among the eight (`src/host/budget.ts`). The two bands differ so that a
figure whose height changes as it is let go is not granted and let go in turn. Let go, it keeps the
height it had, so the page keeps its length (`useLiveComponent`); enlarged over the page, a
comparison leaves its room in it.

## A figure that fails

A file that is missing, too large or unreadable gives a card in the figure's place
(`FailureCard.tsx`). An error thrown while a figure is drawn stays in that figure too: the hub draws
all the figures of a page as one React tree, which an uncaught error would empty, so each stands in
its own `Stopped.tsx`: a card with the error's first sentence, and **Draw it again**.

## On a phone

The library asks for a phone's window itself (`src/components/phone.ts`: the hub's own media query,
which a test of the page holds to be the same), so an exported page has it too. A swipe over a
figure scrolls the page unless the figure is looked at closely; it reaches a phone's own browser as a
touch and Orca's as the wheel, where no drag and no pinch exist.

| Part | In a phone's window |
|---|---|
| A figure's tools | In a row under the drawing, always seen, 44 px each, as on any screen worked by fingers; no Fullscreen where there is Enlarge, no Select a region |
| The enlarged view | Close first, the title on up to two lines, the figure to the window's edges |
| A picture, an SVG | Whole, it lets a swipe scroll the page; zoomed by its buttons, it moves under the swipe to its edge |
| A chart | In the page it takes no wheel and no drag, its buttons zoom it; enlarged, a swipe moves it. A tap shows the values |
| A comparison | One item at a time, the first to begin with: a row of the names over it swaps them at the same view, its last button shows all, one under another. For charts and scenes Zoom in, Zoom out and Reset view stand among the tools |
| A scene | Once enabled, a swipe over it turns it (`three/swipe.ts`) and buttons zoom it |

## One address rule, kept from the framework

The library names a page's files by two addresses under one root folder: `talks/<name>/…` for
the files beside the pages and `cache/<name>/…` for what a build makes for them. The names are
the framework's and were kept, with the library's tests. So the site reads its pages from
`<root>/talks/<name>/`, and an exported folder holds `talks/<project>/media/…` and
`cache/<project>/diagrams/…`. The export lays the merged pages out so (`scripts/src/export.ts`);
the hub does not use these addresses: it gives each component the hub's own address of its file.

## Build and test

| What | Run, in this folder |
|---|---|
| The page's component part | `./part.sh` |
| The packages of the rest | `./install.sh` (Node 24 or newer) |
| Every test | `npx vitest run`: the `node` project (reading rules, build steps, the site built for real, the scripts, one real export end to end) and the `browser` project (each component drawn in Chrome). It needs Google Chrome at `/usr/bin/google-chrome`, or where `PRESENT_CHROME` names it, with a graphics card for the 3D tests |
| One part's tests | `npx vitest run --project node scripts/test`, `npx vitest run --project browser components/test/components/switch` |

Not in git: `node_modules/`, `part/node_modules/`, `part/dist/`, `.cache/` (the export's working
files and a failed build's log), `site/.docusaurus/`.
