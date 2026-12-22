// A doc's pictures: a click, or Enter, opens one over the page on a stage; Escape, the close button
// or a click outside closes it and the focus goes back; a picture of the doc that is cut short is
// replaced by the page's notice.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, withPage, type StandIn } from '../harness.ts';
import { chart, cut } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const DOC = doc('add-plan', 'changes/add-plan/plan.md');
const at = itemAt('demo', DOC);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', doc('add-plan', 'changes/add-plan/figures/loss.png'), chart(0.6));
  h.write('demo', doc('add-plan', 'changes/add-plan/figures/broken.png'), cut(chart(0.3, [0.5, 0.5], 400, 300)));
  h.write('demo', DOC, '# Plan\n\nThe loss below.\n\n![the loss](figures/loss.png)\n\nAnd a broken one.\n\n![broken](figures/broken.png)\n');
  cc = await h.agent('demo', 'add-plan', 'cc');
  await cc.review(DOC);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a click opens the picture over the page; Escape, the close button or a click outside closes it, and the focus goes back', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  const img = page.locator('.doc-body img[data-zoom][alt="the loss"]');
  await img.waitFor();
  await img.click();
  await page.locator('.lb[role="dialog"] .stage-pic img').waitFor();
  assert.match(flat(await page.locator('.lb-name').textContent()), /figures\/loss\.png$/);
  await page.keyboard.press('+');
  await page.keyboard.press('Escape');
  await page.locator('.lb').waitFor({ state: 'detached' });
  assert.equal(await img.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  await page.locator('.lb').waitFor();
  await page.locator('.lb-close').click();
  await page.locator('.lb').waitFor({ state: 'detached' });
  // a click outside the picture closes it too; one on the picture does not
  await img.click();
  const pic = (await page.locator('.lb .stage-pic[style*="transform"] img').boundingBox())!;      // placed on its stage
  await page.mouse.click(pic.x + pic.width / 2, pic.y + pic.height / 2);
  assert.equal(await page.locator('.lb').count(), 1, 'a click on the picture leaves it open');
  await page.mouse.click(pic.x - 20, pic.y - 20);
  await page.locator('.lb').waitFor({ state: 'detached' });
}));

test('a picture of the doc cut short stands as the page\'s notice', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  const off = page.locator('.doc-body .pic-off');
  await off.waitFor();
  assert.match((await off.getAttribute('data-why')) ?? '', /^broken\.png could not be drawn whole: .*cut short\.$/);
  assert.equal(await page.locator('.doc-body img[alt="broken"]').count(), 0);
}));
