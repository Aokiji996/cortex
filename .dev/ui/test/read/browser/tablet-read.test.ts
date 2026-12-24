// The Read views on a tablet (styles/touch.css): the desk's layout, everything pressed as large as a finger needs, a tree's
// name never broken into single letters beside a long note; and the same rows in a phone's window.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { chrome, closeChrome } from '../../harness.ts';
import { tooSmall } from '../../phone.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  await s.library([{ key: 'COLL0001', name: 'Vision' }, { key: 'COLL0002', name: 'Splatting', parent: 'COLL0001' }], [
    { key: 'AAAAAAAA', title: '3D Gaussian Splatting: Radiance Fields', citekey: 'kerbl2023', authors: ['Bernhard Kerbl'], date: '2023', collections: ['COLL0002'], pdf: 'PDFAAAAA' },
    { key: 'BBBBBBBB', title: 'Depth Anything', citekey: 'yang2024', authors: ['Lihe Yang'], date: '2024', collections: ['COLL0001'], pdf: 'PDFBBBBB' },
  ]);
  s.doc('learn/index.md', '- [ ] [Splatting](splatting/index.md)\n');
  s.doc('learn/splatting/goal.md', '# Splatting\n\n## Aim\nRead a splatting paper.\n');
  s.doc('learn/splatting/index.md', '# Splatting\n\nAim: [goal.md](goal.md)\n\n- [ ] [Scene](01-scene.md): what it stores.\n- [ ] [Train](02-train.md): the step.\n');
  s.doc('learn/splatting/01-scene.md', '---\nlevel: text\n---\n# Scene\n\nA set of Gaussians.\n');
  s.coordinator();
  const job = await s.call('POST', '/v1/papers/projects/library/jobs', { kind: 'search', input: { guidance: 'depth from few views' } });
  await s.work(job.id, { state: 'running' });
  await s.work(job.id, { batch: { queries: ['depth from few views'], done: true, candidates: [{ title: 'Temporal flow fields', authors: ['B. Flow'], year: 2025, doi: '10.1000/flow' }, { title: 'NeRF', year: 2025 }] } });
  await s.work(job.id, { state: 'done', report: { text: 'Filed 2 candidates.', links: [], failed: [] } });
});
after(async () => { await closeChrome(); await s?.stop(); });

async function screen(at: string, viewport: { width: number; height: number }, ready: string, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await (await chrome()).newContext({ viewport, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`${s.hub.url}/${at}`);
    await page.locator(ready).first().waitFor();
    await page.waitForTimeout(300);
    await run(page);
  } finally { await context.close(); }
}

const VIEWS = [['#/read/library', '.read-table td a'], ['#/read/library/AAAAAAAA', '.read-entry'], ['#/read/candidates', '.work-candidate'], ['#/read/console', '.work-job'], ['#/read/learn/learn/splatting', '.learn-outline li']] as const;
for (const [name, size] of [['a tablet upright', { width: 800, height: 1200 }], ['a tablet on its side', { width: 1280, height: 854 }], ['a phone', { width: 393, height: 852 }]] as const) {
  test(`${name}: everything pressed in the Read views is as large as a finger`, { skip }, async () => {
    for (const [at, ready] of VIEWS) await screen(at, size, ready, async (page) => {
      assert.deepEqual(await tooSmall(page), [], at);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, at);
    });
  });
}

test('beside a long note a topic\'s name keeps its line, and its chevron stands off it', { skip }, async () => {
  for (const width of [673, 800, 1280]) await screen('#/read/learn/learn/splatting', { width, height: 900 }, '.learn-outline li', async (page) => {
    if (width < 840) await page.locator('.read-tree-toggle').tap();      // one column: the tree is folded over what it opens
    await page.locator('.read-tree-row .tree-item[aria-current]').waitFor();
    const [name, sign] = await page.locator('.read-tree-row:has(.tree-item[aria-current])').evaluate((r) => {
      const n = r.querySelector('.tree-item>span')!, at = document.createRange();
      at.selectNodeContents(n);
      return [{ lines: at.getClientRects().length, left: at.getBoundingClientRect().left }, r.querySelector('.icon-btn')?.getBoundingClientRect().right ?? 0] as const;
    });
    assert.equal(name.lines, 1, `at ${width}`);
    assert.ok(sign <= name.left + 1, `the chevron ends at ${sign}, the name begins at ${name.left}`);
  });
});
