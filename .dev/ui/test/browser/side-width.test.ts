// The side menu's width (src/side.ts): it follows the longest row it shows, from its least width (264 px from a window
// of 1,600 px) up to its largest, so a long name stands on one line; it narrows again when the long rows are folded
// away; a width dragged on its edge holds over a reload until a double-click on the edge gives it back to its rows;
// a name longer than the largest width wraps, whole. The reading column keeps its width meanwhile.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { closeChrome, doc, Hub, unfoldAll, unfoldDirs, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'depth', W = 'add-the-scale-invariant-head-26-12-21';
const HUGE = `${'a-file-name-much-longer-than-the-side-menu-may-ever-be-wide-'.repeat(3)}end.md`;
const side = `.side .proj-branch[data-project="${P}"]`, wt = `${side} .wt-branch[data-worktree="${W}"]`;
const SIZE = { width: 1920, height: 900 };

before(async () => {
  h = await Hub.start();
  h.project(P);
  await h.agent(P, W, 'cc');
  h.write(P, doc(W, 'notes/a.md'), '# A\n');
  h.write(P, doc(W, `long/${HUGE}`), '# Huge\n');
});
after(async () => { await closeChrome(); await h.stop(); });

const width = (page: Page) => page.locator('.side').evaluate((el) => Math.round(el.getBoundingClientRect().width));
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
const lines = (name: Locator) => name.evaluate((el) => {
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  return Math.round((r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight));
});

test('the menu widens for a long name, the name on one line, and narrows again when it is folded away', () => withPage(h, ['#/inbox', SIZE] as const, async (o) => {
  const page = o.page;
  await page.locator(`${side} .proj-fold`).waitFor();
  await settle(page);
  const least = await width(page);
  assert.equal(least, 264, 'today\'s width while the rows are short');
  await page.locator(`${side} .proj-fold`).click();
  const name = page.locator(`${wt} .ft-wt .nm`);
  await name.waitFor();
  await until(async () => (await width(page)) > least + 40, 'the menu widens for the worktree\'s name');
  assert.equal(await lines(name), 1, 'the worktree\'s name on one line');
  assert.equal(await page.locator('.side').evaluate((el) => el.scrollWidth > el.clientWidth), false);
  // scrolling the menu changes nothing
  const wide = await width(page);
  await page.locator('.side').evaluate((el) => { el.scrollTop = 40; });
  await settle(page);
  assert.equal(await width(page), wide);
  await page.locator(`${side} .proj-fold`).click();
  await until(async () => (await width(page)) === least, 'folded away, the menu has its least width again');
}));

test('a width dragged on the edge holds over a reload; a double-click on the edge gives the menu back to its rows', () => withPage(h, ['#/inbox', SIZE] as const, async (o) => {
  const page = o.page;
  await page.locator(`${side} .proj-fold`).waitFor();
  await settle(page);
  const auto = await width(page), edge = (await page.locator('.side-edge').boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 60, edge.y + 200, { steps: 4 });
  await page.mouse.move(edge.x + edge.width / 2 + 120, edge.y + 200, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs((await width(page)) - (auto + 120)) <= 1, `dragged to ${await width(page)}`);
  assert.equal(await page.locator('.side-edge').getAttribute('aria-valuenow'), String(auto + 120));
  await page.reload();
  await page.locator('.app[data-conn="live"]').waitFor();
  await settle(page);
  assert.ok(Math.abs((await width(page)) - (auto + 120)) <= 1, 'kept in this browser');
  // the rows ask for more now, and the width set by hand still holds
  await page.locator(`${side} .proj-fold`).click();
  await page.locator(`${wt} .ft-wt`).waitFor();
  await settle(page);
  assert.ok(Math.abs((await width(page)) - (auto + 120)) <= 1, 'a width set by hand does not follow the rows');
  // the arrow keys move it too
  await page.locator('.side-edge').focus();
  await page.keyboard.press('ArrowLeft');
  assert.ok(Math.abs((await width(page)) - (auto + 104)) <= 1);
  await page.locator('.side-edge').dblclick();
  await until(async () => (await width(page)) > auto + 120, 'back to the width its rows ask for: the worktree\'s name');
  assert.equal(await lines(page.locator(`${wt} .ft-wt .nm`)), 1);
}));

test('a name longer than the largest width wraps whole; the reading column keeps its width while the menu grows', () => withPage(h, ['#/inbox', SIZE] as const, async (o) => {
  const page = o.page;
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/i/${encodeURIComponent(doc(W, 'notes/a.md'))}`);
  const para = page.locator('.review[data-ready] .doc-body h1');
  await para.waitFor();
  const column = () => page.locator('.review .doc.md').evaluate((el) => Math.round(parseFloat(getComputedStyle(el).getPropertyValue('--measure'))));
  const before = await column();
  await unfoldDirs(page, P, W, 'long');
  await unfoldAll(page, wt);
  const name = page.locator(`${wt} .ft-file[data-path="long/${HUGE}"] .nm`);
  await name.waitFor();
  await settle(page);
  assert.equal(await width(page), Math.round(Math.min(1920 * 0.28, 480)), 'the menu stops at its largest width');
  assert.ok(await lines(name) > 1, 'the name wraps');
  assert.ok(await name.evaluate((el) => {
    const row = el.closest('.ft-file')!.getBoundingClientRect(), r = el.getBoundingClientRect();
    return el.scrollWidth <= el.clientWidth + 1 && r.right <= row.right + 0.5 && getComputedStyle(el).textOverflow !== 'ellipsis';
  }), 'whole, nothing cut');
  assert.equal(await column(), before, 'the reading column keeps its width');
}));
