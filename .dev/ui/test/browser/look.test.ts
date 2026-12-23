// The page's one look, Bean (styles/app.css): a document's text lies on a sheet of its own, the menus and the comments
// on a soft green ground around it. The text of a document stands on plain white in the light theme and on a dark
// surface in the dark one, the reading column is half the window wide in a wide window and keeps its least measure in
// a small one, in the middle of its pane, and the tree still shows a long name whole. There is no other look to choose:
// the gear has no Design row, and an address or a browser that still names one of the designs the page once had is
// read as it always was, without an error.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { chrome, closeChrome, doc, Hub, itemAt, unfoldAll, unfoldDirs, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'depth-estimation-with-a-frozen-encoder', W = 'add-the-scale-invariant-head-26-12-21';
const LONG = 'changes/add-the-scale-invariant-head/2026-12-01_scale-invariant-loss_vs_berhu_loss.results-of-the-first-run.md';
const ITEM = doc(W, LONG);
const PROSE = 'Monocular depth estimation asks a network to recover the distance of every pixel from a single picture, which is not possible in general and works in practice because scenes are regular: floors are flat, walls are vertical, and objects of a kind have a size of their own.';
const TEXT = `# Which loss\n\n${PROSE}\n\n## What we ran\n\n${PROSE} ${PROSE}\n\n| Split | Pictures |\n|---|---:|\n| train | 23,488 |\n\n${PROSE}\n`;
const wt = `.side .proj-branch[data-project="${P}"] .wt-branch[data-worktree="${W}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
  h.write(P, ITEM, TEXT);
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
/** The first paragraph of the document: its width, the room beside it in its pane, the measure the document is set to,
 *  how many letters its first full line holds, and the colour of the surface it stands on (the first ground under it
 *  that is not see-through). */
const column = (page: Page) => page.locator('.review[data-ready] .doc-body > p').first().evaluate((p) => {
  const b = p.getBoundingClientRect(), pane = p.closest('.pane-scroll')!.getBoundingClientRect();
  let under: Element | null = p, ground = '';
  for (; under && !ground; under = under.parentElement) { const c = getComputedStyle(under).backgroundColor; if (!/^rgba\(.*, 0\)$|^transparent$/.test(c)) ground = c; }
  const text = p.firstChild as Text, r = document.createRange();
  let n = 0;
  const top = (i: number) => { r.setStart(text, i); r.setEnd(text, i + 1); return r.getBoundingClientRect().top; };
  for (const first = top(0); n < text.length - 1 && Math.abs(top(n) - first) < 2; n++);
  return {
    width: b.width, left: b.left - pane.left, right: pane.right - b.right, letters: n, ground,
    measure: parseFloat(getComputedStyle(p.closest('.doc')!).getPropertyValue('--measure')),
    size: parseFloat(getComputedStyle(p).fontSize), leading: parseFloat(getComputedStyle(p).lineHeight) / parseFloat(getComputedStyle(p).fontSize),
  };
});
const dark = (rgb: string) => { const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).map(Number) as [number, number, number]; return r + g + b < 3 * 48; };

test(`the page loads; a document's text stands on white, half the window wide in a wide window and at its least measure in a small one, in the middle of its pane; the tree shows a long name whole; the dark theme has a dark surface`, () => withPage(h, [itemAt(P, ITEM), { width: 1280, height: 800 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body p').first().waitFor();
  await settle(page);
  const small = await column(page);
  assert.equal(small.ground, 'rgb(255, 255, 255)', 'the text stands on plain white');
  assert.ok(Math.abs(small.left - small.right) < 1.5, `in the middle of its pane: ${small.left} and ${small.right}`);
  assert.ok(small.width >= 600 && small.width <= small.measure + 0.6, `about its least measure: ${small.width} of ${small.measure}`);
  assert.ok(small.size >= 16 && small.size <= 18 && small.leading >= 1.6 && small.leading <= 1.85, `the body text: ${small.size}px, ${small.leading}`);
  await page.setViewportSize({ width: 1920, height: 900 });
  await settle(page);
  const wide = await column(page);
  assert.ok(Math.abs(wide.width - 960) <= 1, `half the window: ${wide.width}`);
  assert.ok(Math.abs(wide.left - wide.right) < 1.5);
  assert.equal(await page.locator('.review .pane-scroll').first().evaluate((el) => el.scrollWidth > el.clientWidth), false, 'the pane does not scroll sideways');
  // the tree: the long name of the open file, whole, and the menu does not scroll sideways
  await unfoldDirs(page, P, W, 'changes');
  await unfoldAll(page, wt);
  const name = page.locator(`${wt} .ft-file[data-path="${LONG}"] .nm`);
  await name.waitFor();
  const shown = await name.evaluate((el) => {
    const cs = getComputedStyle(el), row = el.closest('.ft-file')!.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { whole: el.scrollWidth <= el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap' && r.left >= row.left - 0.5 && r.right <= row.right + 0.5 && r.bottom <= row.bottom + 0.5, text: el.textContent };
  });
  assert.deepEqual(shown, { whole: true, text: LONG.slice(LONG.lastIndexOf('/') + 1) });
  assert.equal(await page.locator('.side').evaluate((el) => el.scrollWidth > el.clientWidth), false, 'the side menu does not scroll sideways');
  // the dark theme
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPop').getByRole('button', { name: 'Dark' }).click();
  await page.keyboard.press('Escape');
  await settle(page);
  const night = await column(page);
  assert.ok(dark(night.ground), `the text stands on a dark surface: ${night.ground}`);
  assert.equal(night.width, (await column(page)).width, 'at the same measure');
}));

test('the gear has no Design row; an address or a browser that names a design the page once had changes nothing and says nothing', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, body = page.locator('body');
  const look = () => body.evaluate((el) => ({ design: el.dataset.design ?? null, ground: getComputedStyle(el).backgroundColor, font: getComputedStyle(el).fontFamily.split(',')[0] }));
  const plain = await look();
  assert.deepEqual(plain, { design: null, ground: 'rgb(219, 236, 216)', font: 'Lato' }, 'the bean-green ground and the page\'s type');
  await page.locator('#settingsBtn').click();
  assert.equal(await page.locator('#settingsPop .design-row').count(), 0);
  assert.equal(await page.locator('#settingsPop').getByRole('button', { name: /^(Sage|Forest|Bean|Current)$/ }).count(), 0);
  await page.keyboard.press('Escape');
  for (const [kept, address] of [['current', '?design=sage'], ['forest', '?design=Current'], ['c', '?design=b']] as const) {
    await page.evaluate((v) => localStorage.setItem('hub-ui-design', v), kept);
    await page.goto(`${h.url}/${address}#/inbox`);
    await page.locator('.app[data-conn="live"]').waitFor();
    assert.deepEqual(await look(), plain, `${kept}, ${address}`);
    assert.equal(new URL(page.url()).hash, '#/inbox');
  }
}));

test('what the browser itself draws, such as an empty box, follows the page\'s theme where the device has the other one', async () => {
  for (const [device, page_] of [['dark', 'light'], ['light', 'dark']] as const) {
    const context = await (await chrome()).newContext({ viewport: { width: 1280, height: 800 }, colorScheme: device });
    try {
      const page = await context.newPage();
      await page.goto(`${h.url}/${itemAt(P, ITEM)}`);
      await page.locator('.review[data-ready]').waitFor();
      await page.evaluate((t) => { document.body.dataset.theme = t; }, page_);
      const box = await page.evaluate(() => {
        const i = document.querySelector('.app')!.appendChild(document.createElement('input'));
        i.style.cssText = 'all:revert;position:fixed';
        return { scheme: getComputedStyle(i).colorScheme, ground: getComputedStyle(i).backgroundColor };
      });
      assert.equal(box.scheme, page_);
      assert.equal(Number(box.ground.match(/\d+/)![0]) < 128, page_ === 'dark', `${box.ground} in the ${page_} theme`);
    } finally { await context.close(); }
  }
});
