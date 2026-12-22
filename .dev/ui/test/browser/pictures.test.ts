// A picture in review on its stage: fitted, zoomed with the buttons and + - 0 1, the ground kept in
// this browser, a first review with nothing to compare, a picture not in review (one of a worktree
// that is as merged, one of the merged docs) read only, n saying there is nothing to step through.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const ITEM = doc('add-fig', 'changes/add-fig/figures/curve.png');
/** A picture that is merged, and stands unchanged in the worktree: in review in neither place. */
const MERGED = doc('', 'figures/loose.png'), LOOSE = doc('add-fig', 'figures/loose.png');
const at = (item: string) => itemAt('demo', item);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', MERGED, chart(0.2));
  h.write('demo', ITEM, chart(0.5, [0.5, 0.5], 1600, 1000));
  cc = await h.agent('demo', 'add-fig', 'cc');
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a first review: the picture fitted to the column, zoomed in and out, at its own size, fitted again; nothing to compare', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview .stage-pic img').waitFor();
  assert.equal(await page.locator('.imgview').getAttribute('data-was'), 'first');
  assert.equal(await page.locator('.pic-modes').count(), 0, 'no modes: there is nothing to compare');
  assert.equal(flat(await page.locator('.diffbox[data-state="first"]').textContent()), 'New file', 'never approved, and what is merged holds no file at its place');
  assert.match(flat(await page.locator('.pic-sizes').textContent()), /^curve\.png · 1,600 × 1,000 px · /);
  const level = async () => Number((await page.locator('.zt-level').textContent())!.replace('%', ''));
  await until(async () => (await level()) > 0 && (await level()) < 100, 'fitted below its own size');
  const fit = await level();
  await page.locator('.imgview').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('+');
  await until(async () => (await level()) > fit, '+ zooms in');
  await page.keyboard.press('1');
  await until(async () => (await level()) === 100, '1: its own pixels');
  await page.keyboard.press('-');
  await until(async () => (await level()) < 100, '- zooms out');
  await page.keyboard.press('0');
  await until(async () => (await level()) === fit, '0 fits it again');
  await page.locator('button[aria-label="Zoom in"]').click();
  await until(async () => (await level()) > fit, 'the button zooms in');
  await page.keyboard.press('n');
  await page.locator('.toast', { hasText: 'changes/add-fig/figures/curve.png was never approved: there is no earlier version to compare it with.' }).waitFor();
}));

test('the ground is kept in this browser', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview .stage').waitFor();
  assert.equal(await page.locator('.imgview .stage').getAttribute('data-bg'), 'light');
  await page.locator('.zt-sw[data-bg="checker"]').click();
  await page.locator('.imgview .stage[data-bg="checker"]').waitFor();
  await page.reload();
  await page.locator('.review[data-ready] .imgview .stage[data-bg="checker"]').waitFor();
  await page.evaluate(() => localStorage.removeItem('hub.picture.bg'));
}));

test('a picture not in review opens read only: drawn, no decision, no region; in a worktree and in the merged docs', () => withPage(h, [at(LOOSE)] as const, async (o) => {
  const page = o.page;
  assert.equal(await h.item('demo', LOOSE), undefined, 'as merged, it waits for no one');
  for (const [name, worktree] of [[LOOSE, 'add-fig'], [MERGED, '']] as const) {
    await page.goto(`${h.url}/${at(name)}`);
    await page.locator(`.review[data-ro][data-item="${name}"] .imgview .stage-pic img`).waitFor();
    assert.equal(flat(await page.locator('.review .pill.state').textContent()), 'Not in review');
    assert.equal(await page.locator('.imgview').getAttribute('data-was'), 'off', 'nothing is compared');
    assert.equal(await page.locator('button[data-act="approve"]').count(), 0);
    assert.equal(await page.locator('.pic-mark-btn').count(), 0);
    assert.equal(await page.locator(`${sideTree('demo', worktree)} .ft-file[data-path="figures/loose.png"]`).getAttribute('data-type'), 'image');
  }
}));
