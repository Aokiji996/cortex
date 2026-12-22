// A PDF under review: of a long one only the pages near the view are drawn; zoom; a drag on a page
// makes a box that matches it, a click a point, a text selection a box with its words; a region
// is drawn on its page while its comment is not sent, and no more once it is.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const ITEM = doc('add-paper', 'paper/long.pdf'), AGAIN = doc('add-paper', 'paper/again.pdf');
const at = itemAt('demo', ITEM);
const item = () => h.item('demo', ITEM);
const pages = Array.from({ length: 40 }, (_, i) => [`Page ${i + 1} opens here.`, 'The scale-invariant loss is lower', 'on the indoor split.']);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', ITEM, pdfOf(pages));
  cc = await h.agent('demo', 'add-paper', 'cc');
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

/** A page's box on the screen, and a point on it as fractions of the page. */
async function pageBox(page: Page, p: number) {
  const pg = page.locator(`.pdf-sheet[data-at="${p}"] .pdf-pg`);
  await pg.locator('.textLayer').waitFor();
  const b = (await pg.boundingBox())!;
  return { b, at: (fx: number, fy: number) => ({ x: b.x + fx * b.width, y: b.y + fy * b.height }) };
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator('.composer textarea').fill(text);
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('button[data-act="send"]').click();
}

test('of 40 pages only those near the view hold a canvas, and zoom changes the size of the pages', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.pdf-sheet[data-at="0"] canvas').waitFor();
  assert.equal(await page.locator('.pdf-sheet').count(), 40);
  assert.match(flat(await page.locator('.pdf-where').textContent()), /^Page 1 of 40$/);
  const drawn = await page.locator('.pdf-pg canvas').count();
  assert.ok(drawn >= 1 && drawn <= 6, `${drawn} pages are drawn`);
  await page.locator('.pdf-sheet[data-at="39"]').scrollIntoViewIfNeeded();
  await page.locator('.pdf-sheet[data-at="39"] canvas').waitFor();
  await until(async () => (await page.locator('.pdf-sheet[data-at="0"] canvas').count()) === 0, 'the first page is let go when far');
  assert.ok((await page.locator('.pdf-pg canvas').count()) <= 8);
  await page.locator('.pdf-sheet[data-at="0"]').scrollIntoViewIfNeeded();
  await page.locator('.pdf-sheet[data-at="0"] canvas').waitFor();
  const w0 = (await page.locator('.pdf-sheet[data-at="0"] .pdf-pg').boundingBox())!.width;
  const pct0 = flat(await page.locator('.pdf-pct').textContent());
  await page.locator('button[aria-label="Zoom out"]').click();
  await until(async () => flat(await page.locator('.pdf-pct').textContent()) !== pct0, 'the size is said anew');
  const w1px = (await page.locator('.pdf-sheet[data-at="0"] .pdf-pg').boundingBox())!.width;
  assert.ok(w1px < w0 - 20, `the page is narrower: ${w0} to ${w1px}`);
  await page.locator('.pdf-zoom button', { hasText: 'Fit' }).click();
  await until(async () => Math.abs((await page.locator('.pdf-sheet[data-at="0"] .pdf-pg').boundingBox())!.width - w0) < 2, 'Fit brings the width back');
}));

test('a drag on a page makes a box that matches it, with the words under it; the box is drawn on its page until it is sent', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  const { at: on } = await pageBox(page, 0);
  await page.locator('.pdf-mark').click();
  const a = on(0.08, 0.07), b = on(0.7, 0.125);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await page.locator('.sel-menu[data-region] button[data-act="sel-comment"]').click();      // the region's menu: Comment, Explain, Approve
  await page.locator('.composer').waitFor();
  assert.match(flat(await page.locator('.composer .cmt-where').textContent()), /^Page 1 · box at the top/);
  await page.locator('.composer textarea').fill('Say which split.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.pdf-sheet[data-at="0"] .pdf-region[data-draft]').waitFor();
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item())?.comments?.length === 1, 'the hub holds the comment');
  const c = (await item()).comments[0];
  assert.equal(c.anchor.page, 1);
  const want = [0.08, 0.07, 0.62, 0.055];
  c.anchor.rect.forEach((v: number, i: number) => assert.ok(Math.abs(v - want[i]!) < 0.01, `rect[${i}] ${v} is near ${want[i]}`));
  assert.equal(c.anchor.quote, 'Page 1 opens here. The scale-invariant loss is lower');
  assert.equal(c.anchor.lines, undefined, 'a PDF item names no lines');
  await noCommentShown(page, 'demo', ITEM, 1);          // sent: no box on the page, no card in the margin
}));

// a window tall enough that the point clicked, at 60% down the first page, stands in sight under the review's head
test('a click on a page makes a point; a text selection makes a box with its words', () => withPage(h, [at, { width: 1440, height: 1000 }] as const, async (o) => {
  const page = o.page;
  await cc.review(ITEM);                                // the earlier comments are dealt with
  const { at: on } = await pageBox(page, 0);
  await page.locator('.pdf-mark').click();
  const p = on(0.5, 0.6);
  await page.mouse.click(p.x, p.y);
  await page.locator('.sel-menu[data-region] button[data-act="sel-comment"]').click();      // the region's menu: Comment, Explain, Approve
  await page.locator('.composer').waitFor();
  assert.match(flat(await page.locator('.composer .cmt-where').textContent()), /^Page 1 · point at the centre/);
  await page.locator('.composer textarea').fill('Empty space here.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.pdf-sheet[data-at="0"] .pdf-region[data-draft][data-point]').waitFor();
  await selectWords(page, '.pdf-sheet[data-at="0"] .textLayer', 'scale-invariant', 'loss');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await send(page, 'Name the loss.');
  await until(async () => (await item())?.comments?.length === 2, 'the hub holds both');
  const [point, sel] = (await item()).comments;
  assert.equal(point.anchor.page, 1);
  assert.deepEqual(point.anchor.rect.slice(2), [0, 0]);
  assert.ok(Math.abs(point.anchor.rect[0] - 0.5) < 0.01 && Math.abs(point.anchor.rect[1] - 0.6) < 0.01);
  assert.equal(point.anchor.quote, undefined, 'nothing is written under the point');
  assert.equal(sel.anchor.page, 1);
  assert.equal(sel.anchor.quote, 'scale-invariant loss');
  assert.ok(sel.anchor.rect[2] > 0.05 && sel.anchor.rect[3] > 0.005, `the selection's box: ${sel.anchor.rect}`);
}));

test('a PDF changed on disk is shown anew where master stood, not at its top', () => withPage(h, [itemAt('demo', AGAIN)] as const, async (o) => {
  const page = o.page, scroller = page.locator('.rv-pdf .pane-scroll');
  const of = (tag: string) => pdfOf(Array.from({ length: 30 }, (_, i) => [`Page ${i + 1} ${tag}.`, 'Some words on the page.']));
  h.write('demo', AGAIN, of('first'));
  await page.locator('.review[data-ready] .pdf-sheet[data-at="0"] canvas').waitFor();
  await page.locator('.pdf-sheet[data-at="17"]').scrollIntoViewIfNeeded();
  await page.locator('.pdf-sheet[data-at="17"] .textLayer').waitFor();
  const before = await scroller.evaluate((el) => el.scrollTop);
  assert.ok(before > 5000, `scrolled down: ${before}`);
  h.write('demo', AGAIN, of('second'));
  await until(async () => flat(await page.locator('.pdf-sheet[data-at="17"] .textLayer').textContent().catch(() => '')).includes('Page 18 second'), 'the new PDF is drawn', 20000);
  const after = await scroller.evaluate((el) => el.scrollTop);
  assert.ok(Math.abs(after - before) < 40, `master stays where he stood: ${before} then ${after}`);
  assert.match(flat(await page.locator('.pdf-where').textContent()), /^Page 1[78] of 30$/);
}));
