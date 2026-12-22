// A project's page (master: "put these things at the right new column"): its lists stand in the main
// column from the top, the worktrees first; a box on the right, 300 px, holds the repo and docs
// paths (each on its own line) and the project's Priority. Under 1,100 px the page is one column
// with that box on top.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, withPage } from '../harness.ts';

let h: Hub;
const P = 'vggt_any';

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc('', 'specs/depth/spec.md'), '# Depth\n');
  h.write(P, doc('add-head', 'changes/add-head/proposal.md'), '# Add a head\n');
  await h.agent(P, 'add-head', 'cc');
});
after(async () => { await closeChrome(); await h.stop(); });

const boxes = async (page: Page) => {
  await page.locator('.view .pv-side .prio-wrap').waitFor();
  await page.locator('.view .pv-main .worktrees .wt-card').waitFor();
  return { side: (await page.locator('.view .pv-side').boundingBox())!, main: (await page.locator('.view .pv-main').boundingBox())!, lists: (await page.locator('.view .pv-main .worktrees').boundingBox())! };
};

test('wide: the box stands right of the lists, at the top, 300 px wide, with repo and docs on their own lines and Priority', () => withPage(h, [`#/p/${P}`, { width: 1440, height: 900 }] as const, async (o) => {
  const page = o.page, { side, main, lists } = await boxes(page);
  assert.ok(side.x >= main.x + main.width, `right of the lists: ${JSON.stringify({ side, main })}`);
  assert.ok(Math.abs(side.y - lists.y) < 4, 'both at the top');
  assert.ok(Math.abs(side.width - 300) < 1, `300 px: ${side.width}`);
  const lines = page.locator('.view .pv-side .pv-paths .path');
  const texts = await lines.allTextContents(), tops = await lines.evaluateAll((els) => els.map((x) => Math.round(x.getBoundingClientRect().top)));
  assert.equal(texts.length, 2);
  assert.match(flat(texts[0]!), /^repo /);
  assert.match(flat(texts[1]!), /^docs /);
  assert.ok(tops[0]! < tops[1]!, 'each on its own line');
  const project = (await h.http<{ id: string; repo: string; docs: string }[]>('GET', '/v1/projects')).find((p) => p.id === P)!;
  assert.deepEqual(await lines.evaluateAll((els) => els.map((x) => x.getAttribute('title'))), [project.repo, project.docs]);
  assert.equal(await page.locator('.view .pv-side input[aria-label="Priority of vggt_any"]').inputValue(), '0');
  assert.equal(await page.locator('.view .pv-main .prio-wrap[data-prio="project"]').count(), 0, 'the priority is not in the main column');
  assert.deepEqual(await page.locator('.view .pv-main > .group').evaluateAll((els) => els.map((x) => x.getAttribute('data-group') ?? x.getAttribute('aria-label'))),
    ['worktrees', 'needs_review', 'commented', 'approved', 'Merged docs'], 'the lists stand in the main column');
}));

test('narrow: one column, the box above the lists', () => withPage(h, [`#/p/${P}`, { width: 1000, height: 900 }] as const, async (o) => {
  const page = o.page, { side, lists } = await boxes(page);
  assert.ok(side.y + side.height <= lists.y + 1, `above the lists: ${JSON.stringify({ side, lists })}`);
  assert.ok(Math.abs(side.x - lists.x) < 2, 'in the same column');
}));
