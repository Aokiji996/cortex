// A picture the page cannot show as it is: one cut short is not drawn, says why, and is approved
// only with its button, "Approve unseen", never with a; one drawn as one flat colour says so, and is
// approved only with "Approve as drawn".
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';
import { chart, cut, flatPng } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const CUT = doc('add-fig', 'changes/add-fig/figures/loss.png'), FLAT = doc('add-fig', 'changes/add-fig/figures/blank.png');
const at = (item: string) => itemAt('demo', item);
const item = (name: string) => h.item('demo', name);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', CUT, cut(chart(0.5, [0.5, 0.5], 400, 300)));
  h.write('demo', FLAT, flatPng());
  cc = await h.agent('demo', 'add-fig', 'cc');
  await cc.review(CUT);
  await cc.review(FLAT);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a picture cut short is not drawn: why, a new tab, Approve unseen; a does not approve it', () => withPage(h, [at(CUT)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview[data-undrawn]').waitFor();
  assert.equal(await page.locator('.imgview img').count(), 0, 'nothing is drawn');
  assert.match(flat(await page.locator('.imgview').textContent()), /figures\/loss\.png is not whole: its header says 400 × 300 px, but .*cut short/);
  assert.equal(await page.locator('.imgview a', { hasText: 'Open it in a new tab' }).getAttribute('href'), `${h.url}/v1/projects/demo/file?item=${encodeURIComponent(CUT)}`);
  const approve = page.locator('button[data-act="approve"]');
  await until(async () => flat(await approve.textContent()) === 'Approve unseen', 'the button says unseen');
  await page.locator('.imgview').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await page.locator('.toast', { hasText: 'loss.png could not be drawn: approve it with the button, unseen, or send it back.' }).waitFor();
  assert.equal((await item(CUT)).state, 'needs_review');
  await approve.click();
  await until(async () => (await item(CUT)).state === 'approved', 'the button approves it');
}));

test('a picture drawn as one flat colour says so; Approve as drawn, and a does not', () => withPage(h, [at(FLAT)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview[data-flat]').waitFor();
  assert.match(flat(await page.locator('.pic-note').textContent()), /figures\/blank\.png is drawn as one flat colour: all its 120 × 80 px are #c8c8c8/);
  const approve = page.locator('button[data-act="approve"]');
  await until(async () => flat(await approve.textContent()) === 'Approve as drawn', 'the button says as drawn');
  await page.locator('.imgview').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('a');
  await page.locator('.toast', { hasText: 'blank.png is drawn as one flat colour: approve it with the button, as drawn, or send it back.' }).waitFor();
  assert.equal((await item(FLAT)).state, 'needs_review');
  await approve.click();
  await until(async () => (await item(FLAT)).state === 'approved', 'the button approves it');
}));
