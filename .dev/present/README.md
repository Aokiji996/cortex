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
| `components/` | The component library: the chart, the comparison, the video, the splat and the point cloud, the SVG and the HTML frame, the picture, the diagram and the formula (`src/components/`), the table of their names and attributes (`src/registry.ts`), the rules a page is read by (`src/reading/`), and the step that draws a folder of pages' diagram pictures (`src/build/`). A splat and a point cloud start as a box with Enable and are freed by Disable (`src/components/three/switch.ts`), the same on the hub and in an export. Every figure has its tools as picture buttons in a small bar in its top right corner, shown on hover and on keyboard focus (`src/components/Figure.tsx`): Fullscreen, an enabled scene's Reset view and Disable, and what a host adds (the hub's source switch); and its caption under it, which the hub draws itself as the page's own text (`Host.drawsCaptions`), since master comments on a figure by its caption |
| `part/`, `part.sh` | The components built as a part of the hub's page: one script with a React of its own, and Plotly, three.js and Spark as parts loaded when needed. `part.sh` builds it into `part/dist/` with the small install of `part/` alone (about 66 MB), stamped by the commit of its sources and left alone when they did not change. `.dev/service/build.sh page` runs it |
| `site/` | A folder of Markdown pages as a static site (Docusaurus): each file one page, the newest first in the sidebar and on the home page, the title given from outside (`src/build.ts`, `src/config.ts`) |
| `scripts/` | `export <project>`: the site of a project's merged pages with their media, into `04-release/<project>-progress/`. `check <page.md>`: what would leave a hole in a page, a figure without a caption among it (a component, a diagram, a picture alone in its paragraph). `src/serve.ts` is the server every export carries as `serve.mjs` |
| `install.sh` | Installs what the site, the scripts and the tests run on: about 1.1 GB of Node packages into `node_modules/`, out of git, as `package-lock.json` names them. The export and the check run it on their first use. The hub's build never needs it |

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
