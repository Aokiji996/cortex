// The Read views at the window's five sizes (src/layout.ts): nothing scrolls the page sideways; the Library's papers are
// cards where the page's column has no room for the table; in one column the tree is folded behind its name and stands
// right over the list; from 840 px it stands beside it; and a filter being set is kept as the window crosses a limit.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  s.read({ citekey: 'kerbl2023', key: 'AAAAAAAA', title: '3D Gaussian Splatting', components: ['anisotropic Gaussians', 'tile rasterizer'], score: 8, code: 'https://example.org/3dgs', page: 'https://example.org/3dgs-page/' });
  await s.library([{ key: 'COLL0001', name: 'Vision' }], [
    { key: 'AAAAAAAA', title: '3D Gaussian Splatting for Real-Time Radiance Field Rendering', citekey: 'kerbl2023', authors: ['Bernhard Kerbl'], date: '2023', venue: 'SIGGRAPH', collections: ['COLL0001'], pdf: 'PDFAAAAA' },
    { key: 'BBBBBBBB', title: 'Depth Anything', citekey: 'yang2024', authors: ['Lihe Yang'], date: '2024', venue: 'CVPR', collections: ['COLL0001'], pdf: 'PDFBBBBB' },
  ]);
  s.doc('math/rendering/3D Gaussian Splatting.md', '# 3D Gaussian Splatting\n\nA scene as a sum of Gaussians.\n');
  s.doc('learn/index.md', '- [ ] [Splatting](splatting/index.md)\n');
  s.doc('learn/splatting/goal.md', '# Splatting\n\n## Aim\nRead a splatting paper.\n');
  s.doc('learn/splatting/index.md', '# Splatting\n\nAim: [goal.md](goal.md)\n\n- [ ] [Scene](01-scene.md): what it stores.\n');
});
after(async () => { await closeChrome(); await s?.stop(); });

const VIEWS = [['#/read/library', '.read-paper-table tbody tr'], ['#/read/library/AAAAAAAA', '.read-entry'], ['#/read/math', '.read-math-table tbody tr'], ['#/read/learn/learn/splatting', '.learn-outline li'], ['#/read/candidates', '.read-page, .view'], ['#/read/console', '.work-card']] as const;
/** Window, whether the tree stands beside the list, whether the papers are a table. */
const WINDOWS = [[390, 664, false, false], [820, 1180, false, false], [960, 1000, true, false], [1180, 820, true, true], [1440, 900, true, true], [1920, 970, true, true], [2560, 1330, true, true],
  [599, 900, false, false], [600, 900, false, false], [839, 1000, false, false], [840, 1000, true, false], [1199, 800, true, true], [1200, 800, true, true]] as const;

for (const [width, height, beside, table] of WINDOWS) test(`${width}x${height}: the Read views fit the window, the tree ${beside ? 'beside the list' : 'folded over it'}, the papers as ${table ? 'a table' : 'cards'}`, { skip }, () => withPage(s.hub, ['#/inbox', { width, height }] as const, async ({ page }) => {
  for (const [at, ready] of VIEWS) {
    await page.goto(`${s.hub.url}/${at}`);
    await page.locator(ready).first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${at} is as wide as the window`);
  }
  await page.goto(`${s.hub.url}/#/read/library`);
  await page.locator('.read-paper-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.read-paper-table thead').isVisible(), table);
  for (const name of ['library', 'math']) {
    const at = `#/read/${name}`, view = page.locator(`.read-layout:has(.read-tree[data-tree="${name}"])`), tree = view.locator('.read-tree nav'), list = view.locator('.read-counts').first();
    await page.goto(`${s.hub.url}/${at}`);
    await list.waitFor();
    assert.equal(await tree.isVisible(), beside, `${at}: the tree`);
    if (beside) { const [t, l] = [(await tree.boundingBox())!, (await list.boundingBox())!]; assert.ok(t.x + t.width <= l.x + 1, `${at}: beside the list`); continue; }
    if (width < 600) continue;                           // a phone's head says the tree's name in a way of its own
    const toggle = view.locator('.read-tree-toggle'), [b, l] = [(await toggle.boundingBox())!, (await list.boundingBox())!];
    assert.ok(l.y - (b.y + b.height) < 40, `${at}: the list begins ${l.y - (b.y + b.height)} px under the tree's name`);
    await toggle.click();
    await tree.locator('.tree-item').first().waitFor();
    await toggle.click();
    await tree.waitFor({ state: 'hidden' });
  }
}));

test('a search typed in the Library is kept, with the focus, as the window crosses the limits', { skip }, () => withPage(s.hub, ['#/read/library', { width: 1180, height: 820 }] as const, async ({ page }) => {
  const box = page.getByRole('searchbox', { name: 'Search the papers' });
  await box.fill('depth');
  await until(async () => (await page.locator('.read-paper-table tbody tr').count()) === 1, 'the search narrows the list');
  for (const width of [820, 599, 820, 1440, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    assert.deepEqual(await box.evaluate((e: HTMLInputElement) => [e.value, e === document.activeElement]), ['depth', true], `at ${width} px`);
    assert.equal(await page.locator('.read-paper-table tbody tr').count(), 1);
  }
}));
