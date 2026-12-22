---
description: How the progress pages of Cortex are written: where a page and its media lie, what a page is, who writes and who reviews it, what is merged, and when a project's pages are exported as a site.
---

# The rule progress

A progress page says what one project has reached by one date, to be discussed with others:
short text, with the charts, pictures, comparisons, videos and 3D scenes that show it. All
pages lie in one project of their own, `~/.cortex/03-present/progress`, made once
with `~/.cortex/.dev/bin/cortex new progress --progress`.

This rule says what holds for every page. How a page is written (its format, the components
and their syntax, the media's formats) is the skill `progress`, beside this rule:
`~/.cortex/.dev/harness/write/skill/progress/SKILL.md`. A writer reads it before
it writes.

## Where everything lies

```
03-present/progress/
├── openspec/
│   ├── progress/<project>/<yy-mm-dd>.md   one page: Markdown with component blocks
│   └── specs/, changes/                   stock OpenSpec; a page needs neither
└── media/<project>/…                      that project's media: outside git, outside review
```

- **`<project>`** is the name of the project the page reports on, as its folder in
  `01-projects` or `03-present` is named.
- **A page is named by its date,** two digits each for year, month and day: `26-12-21.md`. One
  project has at most one page per date. The newest page is the last by name.
- **Only a Markdown file right in `openspec/progress/<project>/` is a page.** Its components
  are drawn only there; a file deeper in the folder, or anywhere else, is read as plain Markdown.
- **The media** are every file a page shows: pictures, videos, scenes, a chart's data, an HTML
  file. They lie in `media/<project>/`, which git does not keep. The main checkout holds the
  folder, and every worktree has it as a link (`link.sh`), so a file put there from a worktree
  is in the one folder at once. A page names a media file as `media/<file>`.

## A page

- **It stands for itself.** Its first line is its title, a heading of depth 1. A reader who
  opens this page alone knows which project, which date, what was to be found out, what came
  out and what follows.
- **It says what came out as it came out.** A result that is worse than hoped is written as it
  is. A number stands with where it comes from: the run, the file, the commit.
- **What a component shows is said in words too:** a sentence above or under it that names
  what to see there. A reader who cannot load a scene still reads the point.
- **Every figure has a caption:** one sentence that says what the figure shows. A figure is a
  picture that stands alone in its paragraph, a diagram, a chart, an SVG, an HTML file, a
  video, a comparison and a 3D scene. Master comments on a figure by its caption, so a figure
  without one cannot be commented on: the check reports it, and the export stops on it.
- **A figure is looked at closely by the reader, not by its writer:** a picture and an SVG open
  enlarged on a click and zoom to single pixels, a chart moves, zooms and shows its values under
  the pointer. So a picture is given at its full resolution and a chart with all its points;
  neither is cut down to a detail to make it readable.
- **A comparison holds as many items as the point needs,** of any kind the page shows:
  pictures, charts, SVGs, HTML files, videos, splats and point clouds, each labelled in
  brackets, under one caption for the whole. The reader zooms, moves and turns them together and
  shows one alone, so the items are given whole, not cut to the part that differs:

  ```
  :::compare{caption="The loss of three seeds falls alike until step 3k"}
  ::chart[Seed 1]{src="media/loss-seed1.json"}
  ::chart[Seed 2]{src="media/loss-seed2.json"}
  ::chart[Seed 3]{src="media/loss-seed3.json"}
  :::
  ```
- **A merged page is not rewritten.** What proves wrong later is corrected in a later page,
  which names the page it corrects. A slip of the pen is mended like any file: in a worktree,
  through review.

## The media

- **A media file that a merged page shows is never changed or removed.** The media are outside
  git and outside review: a file replaced under its name would change a page master approved,
  with nothing to show it. A new version gets a new name, and the page that shows it names the
  new file.
- **Everything a page shows is a file of `media/<project>/`.** No web address: the hub loads
  nothing from the web. No file of another project's media folder.
- **No key, no private data and nothing that may not leave the machine** goes into a media
  folder: an export copies the whole folder of its project.
- The formats, the sizes and how a large scene is handled are in the skill.

## Who writes, who reviews

- **A page is written in a worktree** of the progress project, never in its main checkout. One
  writer holds the worktree, an agent of any type. The session where master typed
  `/cortex-write progress <project>` is the coordinator: it starts the writer and merges.
- **Master reviews the page on the hub,** like every Markdown document: its components are
  drawn in place, each with its caption under it. Master selects text and comments, and
  presses Send; a comment on a figure is made on words of its caption. A splat or a point
  cloud starts there as a box with the file's name and size, and loads when master presses
  Enable.
- **The media are not reviewed by themselves.** Master sees them through the page that shows
  them. A page whose media changed is put in review again, with a line that says what changed.
- **A check by an agent of another type is asked for when master or the coordinator says so,**
  as for any document that is not code. Before the page is put in review, its writer runs the
  check of the skill, which finds a file that is missing and a figure without a caption.
- **The coordinator merges a settled worktree** into the main checkout. The pages that are
  merged are read in the hub's Progress view, by project and date, the newest first.

## The export

A project's merged pages become a site of their own, with their media, in
`~/.cortex/04-release/<project>-progress/`.

- **Only on master's word,** and only the coordinator runs it:
  `~/.cortex/.dev/present/scripts/export <project>`. It prints the folder it wrote,
  or the lines that failed.
- **Only what is merged is exported:** never a worktree's page, never an edit that is not
  committed.
- **Nothing is pushed or published.** Where the folder goes from there is master's.
- No agent edits a file of an exported folder by hand. What is to change is changed in a page,
  reviewed, merged, and exported again.
