// Roots made for the site tests: a folder of real pages (`<root>/talks/alpha`, the component
// library's address of a page's files), a media file and build products, in a temporary folder
// outside the site.
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { diagramKey, diagramServedPaths } from '@present/components/cache';

/** A 1 MB media file of an unusual exact size, so a copy of it can be found by size alone. */
export const CLIP_SIZE = 1_048_583;
/** A build product in `.cache/alpha/`, also of an unusual exact size. */
export const CACHE_FILE_SIZE = 4099;

/** The mermaid block of alpha's newest page; its pictures are seeded where the build puts them. */
export const MERMAID = 'flowchart LR\n  A --> B';
export const D2 = 'a -> b';

/** Text that is only in the light / dark diagram picture, so the page shows which it holds. */
export const LIGHT_MARK = 'LIGHT-PICTURE';
export const DARK_MARK = 'DARK-PICTURE';

export const SECRET = 'SECRET-NOTES-ALPHA';
// `<` and `>` that form no tag; a `<word>` is pasted HTML.
export const PROSE = 'Prose with {braces}, a < b > c and x<y, at 10:30.';
/** Text only in alpha's upper-case `UPPER.MD`, a Markdown file that is no page. */
export const UPPER_MD_TEXT = 'UPPER-CASE-MARKDOWN-TEXT';
/** Text only in a Markdown file deeper than the folder of pages, which is no page either. */
export const DEEP_MD_TEXT = 'DEEPER-MARKDOWN-TEXT';

/** The title the tests give the site from outside. */
export const SITE_TITLE = 'alpha: progress';

/** The pages of alpha, by name; the newest is titled by its first heading. */
export const NEWEST = '26-12-21';
export const OLDER = '26-12-14';
export const OLDEST = '26-11-30';

export const ALPHA = `# Results of week 51

## Depth error drops

${PROSE}

$x^2 + y^2$

::chart{src="rmse.json"}

![plot](plot.png)

:::speaker
${SECRET}
:::

## Steps {background=#123456}

- one
- two

---

## Diagram

\`\`\`mermaid
${MERMAID}
\`\`\`

See [last week](${OLDER}.md).
`;

export const BETA = `---
title: Beta page
---

## Beta section

Beta text.
`;

export const GAMMA = `---
sidebar_label: Chosen label
---

# Gamma page

Gamma text.
`;

/** A solid red PNG of the given size. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([255, 0, 0]))]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const RMSE = JSON.stringify({ data: [{ type: 'scatter', x: [1, 2, 3, 4, 5], y: [5, 4, 3, 2, 1] }], layout: {} });

const svg = (mark: string, fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="${fill}"/><text x="10" y="35">${mark}</text></svg>`;

/** Deterministic bytes, so a test can check a part-of-file answer byte for byte. */
export function bytes(size: number, seed: number): Buffer {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + seed) & 0xff;
  return out;
}

function put(root: string, rel: string, content: string | Buffer): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** The served paths of the alpha diagram's two pictures, as the library names them. */
export function alphaDiagram(): { light: string; dark: string } {
  return diagramServedPaths('alpha', diagramKey('mermaid', MERMAID));
}

/** The folder of pages of a root made here. */
export function pagesOf(root: string, name = 'alpha'): string {
  return join(root, 'talks', name);
}

/** A root with the pages of alpha, their files and a build product; no diagram picture. */
export function makePagesRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'present-site-'));
  put(root, `talks/alpha/${NEWEST}.md`, ALPHA);
  put(root, `talks/alpha/${OLDER}.md`, BETA);
  put(root, `talks/alpha/${OLDEST}.md`, GAMMA);
  put(root, 'talks/alpha/notes/deep.md', `# Not a page\n\n${DEEP_MD_TEXT}\n`);
  put(root, 'talks/alpha/UPPER.MD', `# Not a page either\n\n${UPPER_MD_TEXT}\n`);
  put(root, 'talks/alpha/notes.markdown', '# Not a page\n\nOTHER-ENDING-TEXT\n');
  put(root, 'talks/alpha/notes.mdx', '# Not a page\n\nOTHER-ENDING-TEXT\n');
  put(root, 'talks/alpha/plot.png', png(40, 30));
  put(root, 'talks/alpha/rmse.json', RMSE);
  put(root, 'talks/alpha/media/clip.bin', bytes(CLIP_SIZE, 7));
  put(root, '.cache/alpha/x.bin', bytes(CACHE_FILE_SIZE, 3));
  return root;
}

/** Writes alpha's diagram pictures where the library's build step would, so the page finds them. */
export function seedAlphaDiagram(root: string): void {
  const diagram = alphaDiagram();
  // A served path `cache/<name>/…` is the file `.cache/<name>/…`.
  put(root, `.${diagram.light}`, svg(LIGHT_MARK, '#ffffff'));
  put(root, `.${diagram.dark}`, svg(DARK_MARK, '#111111'));
}

/** A root whose folder of pages holds no page. */
export function makeEmptyRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'present-site-empty-'));
  put(root, 'talks/alpha/.gitkeep', '');
  return root;
}

/** Text the gallery page holds, each in one block, so the page shows which blocks came through. */
export const GALLERY = {
  boxLabel: 'Remember this',
  boxes: ['note', 'tip', 'info', 'warning', 'danger'] as const,
  pageOnly: 'PAGE-ONLY-TEXT',
  deckOnly: 'DECK-ONLY-TEXT',
  steps: ['STEP-ONE', 'STEP-TWO', 'STEP-PARAGRAPH'],
  pasted: 'PASTED-HTML-TEXT',
  plain: 'Write format:chart and 10:30 as text.',
} as const;

/**
 * The components the gallery calls, by the name their root carries: every name of the table,
 * and the image and the diagram, placed without a directive. Equations are typeset by the site.
 */
export const GALLERY_NAMES = ['chart', 'svg', 'html', 'splat', 'pointcloud', 'video', 'compare', 'image', 'diagram'];

/** The text inside a gallery box of this kind. */
export const boxText = (kind: string): string => `BOX-${kind.toUpperCase()}-TEXT`;

/**
 * The page of `gallery`: every block and every content type once, written as master writes
 * them, with real media files (the component library's own test files).
 */
export const GALLERY_PAGE = `# Gallery page

# Every block

## Boxes

${GALLERY.boxes.map((k) => `:::${k}[${GALLERY.boxLabel}]\n${boxText(k)}\n:::`).join('\n\n')}

## One style only

:::docs-only
${GALLERY.pageOnly}
:::

:::deck-only
${GALLERY.deckOnly}
:::

## Steps

:::steps
- ${GALLERY.steps[0]}
- ${GALLERY.steps[1]}

${GALLERY.steps[2]}
:::

## Pasted HTML

<div class="pasted-box"><b>${GALLERY.pasted}</b> <img src="a.png" alt="pasted-image"></div>

## Plain text

${GALLERY.plain}

:::speaker
${SECRET}
:::

# Every content type

## Diagram

\`\`\`mermaid
${MERMAID}
\`\`\`

## D2 diagram

\`\`\`d2
${D2}
\`\`\`

## Chart

::chart{src="chart.json"}

## Equation

$$
E = mc^2
$$

## Image

![a picture](a.png)

## SVG

::svg{src="figure.svg"}

## HTML

::html{src="widget.html"}

## Splat

::splat{src="media/splat.ply"}

## Point cloud

::pointcloud{src="media/cloud.ply"}

## Video

::video{src="media/clip.mp4"}

## Comparison

:::compare
![before](a.png)
![after](b.png)
:::

## Video comparison

:::compare{mode=side}
![short](media/clip.mp4)
![long](media/clip-long.mp4)
:::
`;

/** The component library's test files the gallery uses; a rename there must be made here too. */
const LIBRARY_FIXTURES = join(import.meta.dirname, '../../../components/test/components/fixtures');

/** A root holding the one page of `gallery` and its files; nothing built yet. */
export function makeGalleryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'present-site-gallery-'));
  put(root, `talks/gallery/${NEWEST}.md`, GALLERY_PAGE);
  for (const [from, to] of [
    ['a.png', 'a.png'],
    ['b.png', 'b.png'],
    ['chart.json', 'chart.json'],
    ['figure.svg', 'figure.svg'],
    ['widget.html', 'widget.html'],
    ['splat.ply', 'media/splat.ply'],
    ['cloud.ply', 'media/cloud.ply'],
    ['clip-short.mp4', 'media/clip.mp4'],
    ['clip-long.mp4', 'media/clip-long.mp4'],
  ]) {
    mkdirSync(dirname(join(root, 'talks/gallery', to)), { recursive: true });
    copyFileSync(join(LIBRARY_FIXTURES, from), join(root, 'talks/gallery', to));
  }
  return root;
}

export function removeRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
