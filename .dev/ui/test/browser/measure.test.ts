// The reading column (styles/doc.css): a document is read in one column half the window wide, never less than its
// least measure and never wider than its pane, centred in its pane, with the comments column or without. The white
// sheet hugs the column: the text's width and the sheet's margin on each side. Everything in
// the column has its width: a wide table, a code block, a picture that stands alone (a narrow table keeps to its content); what needs more room
// scrolls inside itself; nothing scrolls the pane sideways. A text drawn as it is (a source) is no prose and keeps its
// pane.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import type { Page } from 'playwright-core';
import { closeChrome, doc, Hub, itemAt, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head';
const PROSE = 'Monocular depth estimation asks a network to recover the distance of every pixel from a single picture, which is not possible in general and works in practice because scenes are regular: floors are flat, walls are vertical, and objects of a kind have a size of their own. '.repeat(3);
const ROW = (i: number) => `| head-${i} | ViT-L/14 | 5 epochs | scale-invariant + gradient | 16 | 1e-4 | 0.06${i} | 0.24${i} | 0.96${i} | 0.99${i} | 0.998 | 7 h 20 min | the baseline of this change |`;
const TEXT = `# Which loss

${PROSE}

## What we ran

${PROSE}

| Model | Encoder | Frozen for | Loss | Batch | Learning rate | AbsRel | RMSE | d1 | d2 | d3 | Train time | Notes |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
${[1, 2, 3].map(ROW).join('\n')}

| Split | Pictures |
|---|---:|
| train | 23,488 |

\`\`\`python
def scale_invariant_loss(prediction: torch.Tensor, target: torch.Tensor, mask: torch.Tensor, lam: float = 0.85, eps: float = 1e-6) -> torch.Tensor: return torch.sqrt((d ** 2).mean() - lam * d.mean() ** 2) * 10.0
\`\`\`

![six depth maps](wide.png)

A line with a picture in it ![a mark](wide.png) is prose.

${PROSE}
`;
const MERGED = doc('', 'notes/which-loss.md'), ITEM = doc(W, 'notes/which-loss.md');

/** A PNG of one colour, `w` × `h` px. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), sum = Buffer.alloc(4); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x80)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => line)))), chunk('IEND', Buffer.alloc(0))]);
}

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, MERGED, TEXT);
  h.write(P, doc('', 'notes/wide.png'), png(1600, 300));
  h.write(P, doc('', 'notes/plain.txt'), `${PROSE}\n`);
  cc = await h.agent(P, W, 'cc');
  h.write(P, ITEM, TEXT.replace('## What we ran', '## What we ran, and why'));
  await cc.review(ITEM);
  h.fake.note('notes/which-loss.md', TEXT);
  h.fake.note('notes/wide.png', png(1600, 300));
});
after(async () => { await closeChrome(); await h.stop(); });

/** The column as it is drawn, in the screen's px: `text` the prose paragraphs' width, `left` and `right` the room beside
 *  them in the pane, `head` and `path` the heading's and the path line's left edge from the prose's, each other block's
 *  width, left edge from the prose's and whether it scrolls inside itself, and the sheet's (the document's box) width
 *  and side paddings. */
const column = (page: Page) => page.locator('.review[data-ready] .doc.md, .vault-file[data-ready] .doc.md').first().evaluate((d) => {
  const body = d.querySelector('.doc-body')!, pane = d.closest('.pane-scroll')!, paneBox = pane.getBoundingClientRect();
  const n = (x: number) => Math.round(x * 10) / 10, box = (el: Element) => el.getBoundingClientRect();
  const ps = [...body.querySelectorAll(':scope > p:not(.doc-figure)')].map(box), p = ps[0]!;
  const block = (sel: string) => { const el = body.querySelector(`:scope > ${sel}`)!, b = box(el); return { w: n(b.width - p.width), left: n(b.left - p.left), scrolls: el.scrollWidth > el.clientWidth + 1 }; };
  const sheet = box(d), cs = getComputedStyle(d), zoom = Number(getComputedStyle(document.documentElement).getPropertyValue('--wide')) || 1;
  return {
    text: n(p.width), same: ps.every((b) => Math.abs(b.width - p.width) < 0.5 && Math.abs(b.left - p.left) < 0.5),
    left: n(p.left - paneBox.left), right: n(paneBox.right - p.right),
    head: n(box(body.querySelector('h2')!).left - p.left), path: d.querySelector('.fm') ? n(box(d.querySelector('.fm')!).left - p.left) : 0,
    table: block('.table-wrap'), small: block('.table-wrap ~ .table-wrap'), code: block('pre'), figure: block('p.doc-figure'),
    sheet: { inner: n(sheet.width - (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) * zoom), pad: [n(parseFloat(cs.paddingLeft) * zoom), n(parseFloat(cs.paddingRight) * zoom)] as [number, number], white: cs.backgroundColor },
    sideways: pane.scrollWidth > pane.clientWidth,
  };
});
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
const near = (a: number, b: number, by = 1) => Math.abs(a - b) <= by;

test(`a document in review is half the window wide at 1920 and 2560 px, beside the comments column, centred in its pane; at 1280 px it keeps its least measure; the heading and the path stand at its left edge`, () => withPage(h, [itemAt(P, ITEM), { width: 1920, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body p').first().waitFor();
  await page.locator('.review .margin').waitFor();
  for (const width of [1920, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const c = await column(page);
    assert.ok(near(c.text, width / 2), `at ${width} px the text is half the window: ${c.text}`);
    assert.deepEqual({ same: c.same, head: c.head, path: c.path, sideways: c.sideways }, { same: true, head: 0, path: 0, sideways: false }, `at ${width} px`);
    assert.ok(near(c.left, c.right), `at ${width} px the column stands in the middle of its pane: ${c.left} and ${c.right}`);
    assert.ok(near(c.sheet.inner, c.text), `the sheet is the text's width and its margins: ${c.sheet.inner} and ${c.text}`);
    assert.ok(c.sheet.pad[0] === c.sheet.pad[1] && c.sheet.pad[0] >= 40, `the same margin on each side: ${c.sheet.pad}`);
    assert.ok(c.left > c.sheet.pad[0] + 4, 'the ground shows beside the sheet');
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await settle(page);
  const small = await column(page);
  const least = await page.locator('.review .doc.md').evaluate((d) => { const x = document.createElement('div'); x.style.cssText = 'position:absolute;visibility:hidden;width:var(--read-measure)'; d.after(x); const w = x.getBoundingClientRect().width; x.remove(); return w; });
  assert.ok(small.text >= Math.min(least, 640) - 30 && !small.sideways && small.same, `at 1280 px about its least measure (${least}): ${small.text}`);
}));

test('a merged document, without the comments column: a wide table, a code block and a picture that stands alone are exactly as wide as the text, on its edges, and a narrow table keeps to its content at the left edge; the wide table and the long line scroll inside themselves', () => withPage(h, [itemAt(P, MERGED), { width: 1900, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body p').first().waitFor();
  await page.locator('.doc-figure img').evaluate((img: HTMLImageElement) => img.decode().catch(() => undefined));
  for (const width of [1900, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const c = await column(page);
    assert.deepEqual({ same: c.same, sideways: c.sideways }, { same: true, sideways: false });
    assert.ok(near(c.left, c.right));
    assert.deepEqual(c.table, { w: 0, left: 0, scrolls: true }, `at ${width} px the wide table: the text's width, and it scrolls inside`);
    assert.ok(c.small.w < 0 && c.small.left === 0 && !c.small.scrolls, `a narrow table keeps to its content, at the text's left edge: ${JSON.stringify(c.small)}`);
    assert.deepEqual(c.code, { w: 0, left: 0, scrolls: true }, 'a long line of code');
    assert.deepEqual(c.figure, { w: 0, left: 0, scrolls: false }, 'a picture wider than the column is drawn as wide as it');
  }
  assert.equal(await page.locator('.doc-body > p:not(.doc-figure) img').count(), 1, 'a picture inside a line of prose leaves its paragraph prose');
}));

test('a pane narrower than the measure gives the column its own width, and nothing scrolls sideways; a vault note has the same column; a text drawn as it is keeps its pane', () => withPage(h, [itemAt(P, MERGED), { width: 390, height: 800 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body p').first().waitFor();
  const narrow = await column(page);
  assert.ok(narrow.text < 390 && narrow.same && !narrow.sideways);
  assert.ok(near(narrow.left, narrow.right), `centred: ${narrow.left} and ${narrow.right}`);
  assert.deepEqual([narrow.table.w, narrow.code.w, narrow.figure.w], [0, 0, 0]);
  await page.setViewportSize({ width: 1900, height: 900 });
  await page.evaluate(() => { location.hash = `#/vault/${encodeURIComponent('notes/which-loss.md')}`; });
  await page.locator('.vault-file[data-ready] .doc-body p').first().waitFor();
  await settle(page);
  const note = await column(page);
  assert.ok(near(note.text, 950) && note.same && !note.sideways && note.table.w === 0, `the vault note: ${JSON.stringify(note)}`);
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, doc('', 'notes/plain.txt')));
  const src = page.locator('.review[data-ready] .doc.src-doc');
  await src.waitFor();
  assert.ok(await src.evaluate((el) => el.getBoundingClientRect().width > el.closest('.pane-scroll')!.clientWidth - 2), 'a source fills its pane as before');
}));
