// A changed picture is reviewed in one column (master: "each review should be one column rather
// than 2 column, except the latex"): it opens in Swipe; Blink and Side by side are modes master
// picks, kept by this browser over a reload; h hides the version approved in each mode. A picture
// master never approved that differs from the one at the merge base is compared with that one.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const ITEM = doc('add-loss', 'changes/add-loss/figures/loss.png');
/** A picture that is merged, and changed in the worktree: never approved there. */
const MERGED = doc('', 'figures/depth.png'), EDITED = doc('add-loss', 'figures/depth.png');
const at = itemAt('demo', ITEM);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', MERGED, chart(0.3));
  h.write('demo', ITEM, chart(0.4));
  cc = await h.agent('demo', 'add-loss', 'cc');
  await cc.review(ITEM);
  await h.http('POST', '/v1/projects/demo/approve', { item: ITEM, hash: await h.hash('demo', ITEM) });
  h.write('demo', ITEM, chart(0.8));
  await cc.review(ITEM);
  h.write('demo', EDITED, chart(0.9));
});
after(async () => { await closeChrome(); await h.stop(); });

const ready = (page: Page) => page.locator('.review[data-ready] .imgview .stage-pic img').first().waitFor();
const shown = async (page: Page, layer: string) => page.locator(`.stage-clip[data-layer="${layer}"]`).evaluateAll((els) => els.some((el) => !(el as HTMLElement).hidden));

test('a first look opens in Swipe: one column, the version approved under the one now, a handle between', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await ready(page);
  await page.locator('.imgview[data-compare="swipe"]').waitFor();
  assert.equal(await page.locator('.imgview .stage').count(), 1, 'one stage: one column');
  assert.equal(await page.locator('.pic-modes button[aria-pressed="true"]').textContent(), 'Swipe');
  assert.ok(await shown(page, 'was') && await shown(page, 'now'));
  assert.match((await page.locator('.stage-clip[data-layer="now"]').getAttribute('style')) ?? '', /clip-path:\s*inset\(0(px)? 0(px)? 0(px)? 50/);
  // the handle moves with the arrow keys
  await page.locator('.pic-handle').focus();
  await page.keyboard.press('ArrowRight');
  await until(async () => /inset\(0(px)? 0(px)? 0(px)? 55/.test((await page.locator('.stage-clip[data-layer="now"]').getAttribute('style')) ?? ''), 'the handle moved');
  assert.equal(await page.locator('.diffbox[data-picture] .dfn').textContent(), 'Changed since your approval');
}));

test('h hides the version approved in each mode, and shows it again', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await ready(page);
  for (const mode of ['swipe', 'blink', 'sides'] as const) {
    await page.locator(`.pic-modes button[data-mode="${mode}"]`).click();
    await page.locator(`.imgview[data-compare="${mode}"]`).waitFor();
    await page.locator('.imgview').click({ position: { x: 5, y: 5 } });      // the focus out of the buttons, on no box
    await page.keyboard.press('h');
    await page.locator('.imgview:not([data-compare])').waitFor();
    assert.equal(await page.locator('.stage-clip[data-layer="was"]').count(), 0, `${mode}: the version approved is hidden`);
    assert.equal(await page.locator('.imgview .stage').count(), 1);
    await page.keyboard.press('h');
    await page.locator(`.imgview[data-compare="${mode}"]`).waitFor();
  }
}));

test('Blink shows the two in turn; f flips them by hand and stops the blink', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await ready(page);
  await page.locator('.pic-modes button[data-mode="blink"]').click();
  await page.locator('.imgview[data-compare="blink"]').waitFor();
  const tag = page.locator('.pic-tag[data-shows]');
  await until(async () => (await tag.getAttribute('data-shows')) === 'was', 'it blinks to the version approved', 3000);
  await page.locator('.imgview').click({ position: { x: 5, y: 5 } });
  const before = await tag.getAttribute('data-shows');
  await page.keyboard.press('f');
  await until(async () => (await tag.getAttribute('data-shows')) !== before, 'f flipped');
  const after1 = await tag.getAttribute('data-shows');
  await page.waitForTimeout(1200);
  assert.equal(await tag.getAttribute('data-shows'), after1, 'the blink stopped once flipped by hand');
  assert.equal(await page.locator('button[data-act="blink-play"]').textContent(), 'Play');
}));

test('Side by side picked stays after a reload: two stages, zoomed together', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await ready(page);
  await page.locator('.pic-modes button[data-mode="sides"]').click();
  await page.locator('.imgview[data-compare="sides"]').waitFor();
  await page.reload();
  await ready(page);
  await page.locator('.imgview[data-compare="sides"]').waitFor();
  assert.equal(await page.locator('.imgview .stage').count(), 2);
  assert.deepEqual(await page.locator('.pic-side figcaption').allTextContents(), ['As you approved it', 'Now']);
  const level = () => page.locator('.zt-level').first().textContent();
  const was = await level();
  await page.locator('.pic-side[data-side="now"] .stage').focus();
  await page.keyboard.press('+');
  await until(async () => (await level()) !== was, 'zoomed in');
  const scales = await page.locator('.stage-pic').evaluateAll((els) => els.map((el) => (el as HTMLElement).style.getPropertyValue('--s')));
  assert.equal(scales.length, 2);
  assert.equal(scales[0], scales[1], 'the two are zoomed together');
  await page.evaluate(() => localStorage.removeItem('hub.picture.compare'));
}));

test('a picture never approved that differs from the one at the merge base is compared with that one, and says so', () => withPage(h, [itemAt('demo', EDITED)] as const, async (o) => {
  const page = o.page;
  await ready(page);
  assert.equal((await h.item('demo', EDITED)).base, '', 'never approved');
  await page.locator('.imgview[data-compare="swipe"][data-was="ready"]').waitFor();
  assert.ok(await shown(page, 'was') && await shown(page, 'now'));
  assert.deepEqual((await page.locator('.stage .pic-tag').allTextContents()).map(flat), ['At the merge base', 'Now']);
  assert.equal(await page.locator('.diffbox[data-picture] .dfn').textContent(), 'Changed since the merge base');
  assert.match(flat(await page.locator('.pic-sizes').textContent()), /^At the merge base 320 × 200 px · .*Now 320 × 200 px · /);
  await page.locator('.pic-modes button[data-mode="sides"]').click();
  assert.deepEqual(await page.locator('.pic-side figcaption').allTextContents(), ['At the merge base', 'Now']);
  await page.evaluate(() => localStorage.removeItem('hub.picture.compare'));
}));
