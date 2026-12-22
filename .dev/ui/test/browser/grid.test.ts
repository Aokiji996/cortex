// A folder's pictures as a grid, at `#/p/<id>/g/<worktree>:<folder>` (nothing before the colon: the
// merged docs): a tree's "Pictures · n" on a folder that holds pictures, the grid's thumbnails with
// each picture's name and mark, a cut picture said in its place, and a click that opens the picture.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage } from '../harness.ts';
import { chart, cut } from '../fixtures/pictures.ts';

let h: Hub;
const P = 'demo', W = 'add-head';
const FIGS = 'paper/figures', NEW = doc(W, `${FIGS}/b-depth.png`);
const gridAt = (worktree: string, folder: string) => `#/p/${P}/g/${encodeURIComponent(`${worktree}:${folder}`)}`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  // what is merged: the worktree starts from it, so these files of it are not in review
  h.write(P, doc('', 'paper/plan.md'), '# Plan\n');
  h.write(P, doc('', `${FIGS}/a-loss.png`), chart(0.6));
  h.write(P, doc('', `${FIGS}/old/c-cut.png`), cut(chart(0.3, [0.5, 0.5], 400, 300)));
  h.write(P, doc('', `${FIGS}/notes.txt`), 'not a picture\n');
  await h.agent(P, W, 'cc');
  h.write(P, NEW, chart(0.3));                             // new in the worktree: it waits at once
});
after(async () => { await closeChrome(); await h.stop(); });

test('a worktree\'s tree offers the grid of a folder of pictures; the grid draws each picture, its name and its mark; a click opens it', () => withPage(h, [itemAt(P, doc(W, 'paper/plan.md'))] as const, async (o) => {
  const page = o.page, tree = sideTree(P, W);
  const link = page.locator(`${tree} .ft-grid[data-grid="${FIGS}"]`);
  await link.waitFor();
  assert.equal(await link.getAttribute('aria-label'), 'Pictures · 3');
  assert.equal(await page.locator(`${tree} .ft-grid[data-grid="paper"]`).getAttribute('aria-label'), 'Pictures · 3');
  await link.click();
  await page.locator(`.grid-view[data-grid="${FIGS}"][data-worktree="${W}"]`).waitFor();
  assert.equal(new URL(page.url()).hash, gridAt(W, FIGS));
  assert.equal(await link.getAttribute('aria-current'), 'true');
  assert.equal(flat(await page.locator('.grid-view .pill').textContent()), '3 pictures');
  assert.equal(flat(await page.locator('.grid-view .crumb').textContent()), `${P}/${W}/${FIGS}/`);
  const items = page.locator('.pgrid .pg-item');
  assert.deepEqual(await items.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.path)),
    [`${FIGS}/a-loss.png`, `${FIGS}/b-depth.png`, `${FIGS}/old/c-cut.png`]);
  await until(async () => (await page.locator('.pg-thumb[data-drawn] img').count()) === 2, 'two thumbnails drawn');
  await page.locator('.pg-thumb[data-undrawn] .pic-off', { hasText: 'c-cut.png could not be drawn whole' }).waitFor();
  assert.equal(flat(await items.nth(1).locator('.pg-state').textContent()), 'needs review');
  assert.equal(await items.nth(1).getAttribute('data-mark'), 'review');
  assert.equal(flat(await items.nth(0).locator('.pg-state').textContent()), 'not in review');
  assert.equal(flat(await items.nth(2).locator('.nm').textContent()), 'old/c-cut.png');
  await items.nth(1).click();
  await page.locator(`.review[data-ready][data-item="${NEW}"] .imgview`).waitFor();
}));

test('the merged docs have their grid too, with nothing before the colon: the pictures that are merged, none in review', () => withPage(h, [gridAt('', FIGS)] as const, async (o) => {
  const page = o.page;
  await page.locator(`.grid-view[data-grid="${FIGS}"][data-worktree=""]`).waitFor();
  const items = page.locator('.pgrid .pg-item');
  await items.first().waitFor();
  assert.equal(flat(await page.locator('.grid-view .pill').textContent()), '2 pictures');
  assert.equal(flat(await page.locator('.grid-view .crumb').textContent()), `${P}/merged/${FIGS}/`);
  assert.deepEqual(await items.evaluateAll((els) => els.map((el) => `${(el as HTMLElement).dataset.path}:${(el as HTMLElement).dataset.mark}`)),
    [`${FIGS}/a-loss.png:none`, `${FIGS}/old/c-cut.png:none`], 'the worktree\'s new picture is not merged');
  await until(async () => (await page.locator('.pg-thumb[data-drawn] img').count()) === 1, 'the whole picture is drawn');
  assert.equal(await page.locator(`${sideTree(P, '')} .ft-grid[data-grid="${FIGS}"]`).getAttribute('aria-current'), 'true', 'the merged docs stand unfolded down to the grid\'s folder');
  await items.first().click();
  await page.locator(`.review[data-ro][data-item="${doc('', `${FIGS}/a-loss.png`)}"] .imgview`).waitFor();
}));

test('a folder with no picture says so', () => withPage(h, [gridAt(W, 'paper/none')] as const, async (o) => {
  await o.page.locator('.grid-view .empty', { hasText: 'No pictures in this folder' }).waitFor();
}));
