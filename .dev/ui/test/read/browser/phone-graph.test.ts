// A graph of the Read views in a phone's window (src/read/graph.tsx, graph-draw.ts): a tap names the node it lands on, or
// lands beside, and opens nothing; what it leads to stands under its name; a swipe moves the graph and the buttons zoom it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, until } from '../../harness.ts';
import { onPhone, PHONE, tap, tapAt, tooSmall } from '../../phone.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  await s.library([{ key: 'COLL0001', name: 'CV' }, { key: 'COLL0002', name: 'Splatting', parent: 'COLL0001' }], [
    { key: 'AAAAAAAA', title: '3D Gaussian Splatting: Radiance Fields', citekey: 'kerbl2023', authors: ['Bernhard Kerbl'], date: '2023', collections: ['COLL0002'], pdf: 'PDFAAAAA' },
    { key: 'BBBBBBBB', title: 'Depth Anything', citekey: 'yang2024', authors: ['Lihe Yang'], date: '2024', collections: ['COLL0001'], pdf: 'PDFBBBBB' },
    { key: 'CCCCCCCC', title: 'A paper with no PDF', date: '2022', collections: ['COLL0001'] },
  ]);
});
after(async () => { await closeChrome(); await s?.stop(); });

type Drawn = { graph?: { quiet: boolean; now: { root: string; k: number; dots: { id: string; sx: number; sy: number; sr: number }[] } } };
const now = async (page: Page) => {
  await page.waitForFunction(() => { const g = (document.querySelector('.read-graph canvas') as Drawn | null)?.graph; return !!g && g.quiet && g.now.dots.length > 0; });
  return page.evaluate(() => { const c = document.querySelector('.read-graph canvas')!, b = c.getBoundingClientRect(), g = (c as Drawn).graph!; return { root: g.now.root, k: g.now.k, at: Object.fromEntries(g.now.dots.map((d) => [d.id, { x: d.sx + b.left, y: d.sy + b.top }])) }; });
};
const strip = (page: Page) => page.locator('.read-graph-tapped');

test('a tap beside a paper names it whole and lights it, its links stand under the name, Open opens it', { skip }, () => onPhone(s.hub, '#/read/library?view=graph', async (o) => {
  const page = o.page, g = await now(page), hash = () => new URL(page.url()).hash;
  assert.deepEqual(await tooSmall(page), []);
  assert.equal(await tapAt(page, g.at.AAAAAAAA!.x + 9, g.at.AAAAAAAA!.y - 9), 'text', 'the mouse clicks at the point: nothing on the canvas asks for a press');
  await strip(page).waitFor();
  assert.match(flat(await strip(page).locator('p').textContent()), /^3D Gaussian Splatting: Radiance Fields/);
  assert.equal(hash(), '#/read/library?view=graph', 'nothing opened');
  assert.deepEqual((await strip(page).locator('a').allTextContents()).map(flat), ['Open', 'PDF in Zotero']);
  assert.deepEqual(await tooSmall(page), []);
  const after = await now(page), top = (await strip(page).boundingBox())!.y;
  assert.ok(after.at.AAAAAAAA!.y < top, 'the node is seen over the strip');
  await tapAt(page, 30, after.at.AAAAAAAA!.y > 300 ? 230 : 420);
  await until(async () => (await strip(page).count()) === 0, 'a tap on the ground closes it');
  const again = await now(page);
  await tapAt(page, again.at.BBBBBBBB!.x, again.at.BBBBBBBB!.y);
  await tap(page, '.read-graph-tapped a');
  await until(() => /^#\/read\/library\/BBBBBBBB/.test(hash()), 'the paper is open');
}));

test('a collection tapped shows its part alone, and the way back up', { skip }, () => onPhone(s.hub, '#/read/library?view=graph', async (o) => {
  const page = o.page, g = await now(page);
  await tapAt(page, g.at.COLL0002!.x, g.at.COLL0002!.y);
  assert.deepEqual((await strip(page).locator('a').allTextContents()).map(flat), ['Show only this part', 'Show in Zotero']);
  await tap(page, '.read-graph-tapped a');
  await until(async () => (await now(page)).root === 'COLL0002', 'its part');
  assert.equal(await strip(page).count(), 0);
  const part = await now(page);
  await tapAt(page, part.at.COLL0001!.x, part.at.COLL0001!.y);
  assert.equal(flat(await strip(page).locator('a').first().textContent()), 'Go up to it');
}));

test('a swipe moves the graph and does not zoom it, the buttons zoom, Fit brings all of it back; then it is at rest', { skip }, () => onPhone(s.hub, '#/read/library?view=graph', async (o) => {
  const page = o.page, was = await now(page), box = (await page.locator('.read-graph canvas').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(30, 50);
  await until(async () => Math.abs((await now(page)).at.COLL0001!.y - (was.at.COLL0001!.y - 50)) < 1, 'moved by the swipe');
  assert.equal((await now(page)).k, was.k);
  await tap(page, '[aria-label="Zoom in"]');
  await until(async () => (await now(page)).k > was.k * 1.4, 'nearer');
  await tap(page, '.read-graph-zoom button:last-child');
  await until(async () => Math.abs((await now(page)).k - was.k) < 0.01 && Math.abs((await now(page)).at.COLL0001!.y - was.at.COLL0001!.y) < 1, 'all of it again');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => (document.querySelector('.read-graph canvas') as Drawn).graph!.quiet), true, 'nothing is drawn while nothing moves');
}));

test('the lists of Read: each link that stands alone in a row, a name or a word of a cell, is a finger high', { skip }, async () => {
  s.doc('math/rendering/Alpha Compositing.md', '# Alpha Compositing\n');
  s.doc('math/geometry/Epipolar Geometry.md', '# Epipolar Geometry\n');
  for (const [at, seen] of [['#/read/library', '.read-paper-name'], ['#/read/math', '.read-math-table td a'], ['#/read/library/AAAAAAAA', '.read-entry']] as const)
    await onPhone(s.hub, at, async (o) => {
      await o.page.locator(seen).first().waitFor();
      assert.deepEqual(await tooSmall(o.page), [], at);
    }, { width: PHONE.width, height: 1600 });
});
