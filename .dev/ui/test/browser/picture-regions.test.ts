// A region of a picture: Comment on a region, a drag draws a box, a click a point; the region's
// menu offers Comment, Explain and Approve (Alt+A); the anchor sent is the contract's {rect, size},
// with the hub's words for it (`where`) for the agent that holds the worktree; the regions not sent
// yet stand on the picture, and a region sent is drawn no more.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, until, withPage, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const ITEM = doc('add-fig', 'changes/add-fig/figures/curve.png');
const at = itemAt('demo', ITEM);
const item = () => h.item('demo', ITEM);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', ITEM, chart(0.5));
  cc = await h.agent('demo', 'add-fig', 'cc');
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

/** A point on the picture as drawn, by fractions of it. */
async function on(page: Page) {
  const b = (await page.locator('.imgview .stage-clip[data-layer="now"] .stage-pic').boundingBox())!;
  return (fx: number, fy: number) => ({ x: b.x + fx * b.width, y: b.y + fy * b.height });
}

test('a box drawn on the picture: its menu, a comment, its box on the picture while unsent, the anchor sent with the hub\'s words for it, and no box of it after the Send', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview .stage-pic img').waitFor();
  assert.match(flat(await page.locator('#margin').textContent()), /Comment on a region and draw a box/);
  await page.locator('.pic-mark-btn').click();
  await page.locator('.stage[data-mark]').waitFor();
  const p = await on(page), a = p(0.1, 0.1), b = p(0.4, 0.3);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await page.locator('.sel-menu[data-region] button[data-act="sel-comment"]').click();
  await page.locator('.composer').waitFor();
  assert.equal(flat(await page.locator('.composer .cmt-where').textContent()), 'The region at the upper left, 30% × 20%');
  await page.locator('.composer textarea').fill('The bar is cut.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.stage .pic-region[data-draft]').waitFor();
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item())?.comments?.length === 1, 'the hub holds the comment');
  const c = (await item()).comments[0];
  assert.deepEqual(Object.keys(c.anchor).sort(), ['rect', 'size'], 'a region of a picture: {rect, size}, no page');
  assert.deepEqual(c.anchor.size, [320, 200]);
  [0.1, 0.1, 0.3, 0.2].forEach((v, i) => assert.ok(Math.abs(c.anchor.rect[i] - v) < 0.01, `rect[${i}] ${c.anchor.rect[i]} is near ${v}`));
  await noCommentShown(page, 'demo', ITEM, 1);      // sent: no card in the margin, no box on the picture
  // the holder of the worktree reads it, with the hub's words for where it is
  const read = await cc.read();
  assert.deepEqual(read.comments.map((x: { item: string }) => x.item), [ITEM]);
  const got = read.comments[0].comments[0];
  assert.equal(got.text, 'The bar is cut.');
  assert.deepEqual(got.anchor, c.anchor);
  assert.ok(got.where.startsWith(`on ${ITEM}, the region at the upper left, 30% × 20%`), got.where);
  assert.match(got.where, /\(from 1\d(\.\d)?% across and 1\d(\.\d)?% down; the picture is 320 × 200 px/, 'the agent reads where it is');
}));

test('a click is a point; Alt+A approves that point alone, waiting for the Send', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview .stage-pic img').waitFor();
  await page.locator('.pic-mark-btn').click();
  const p = await on(page), c = p(0.5, 0.5);
  await page.mouse.click(c.x, c.y);
  await page.locator('.sel-menu[data-region]').waitFor();
  assert.match((await page.locator('.sel-menu[data-region] button[data-act="sel-comment"]').getAttribute('title')) ?? '', /^The point at the centre \((49|50|51)% across, (49|50|51)% down\)/);
  await page.keyboard.press('Alt+A');
  await page.locator('.stage .pic-region[data-draft][data-kind="approve"][data-point]').waitFor();
  assert.match(flat(await page.locator('#margin').textContent()), /ApproveThe point at the centre/);
  // Escape stops a drawing
  await page.locator('.pic-mark-btn').click();
  await page.locator('.stage[data-mark]').focus();
  await page.keyboard.press('Escape');
  await page.locator('.stage:not([data-mark])').waitFor();
}));
