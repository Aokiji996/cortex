// A review's head keeps its decision together (src/ui/review.tsx, app.css "a review's head"): Reject, Approve with a
// note and Approve stand on one line as one group at every width; short of room, the crumb wraps and the group moves
// whole to the line under it, never split. Checked with a long project, worktree and file name, and a short one, at
// the widths master reads at and every 40 px between.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, Hub, itemAt, withPage } from '../harness.ts';

let h: Hub;
const LONG = { p: 'depth-estimation-with-a-frozen-encoder-and-two-heads', w: 'add-the-scale-invariant-head-with-a-long-name-26-12-22', f: 'changes/add-the-scale-invariant-head/specs/layout-of-the-page/2026-12-01_scale-invariant-loss_vs_berhu.results.md' };
const SHORT = { p: 'depth', w: 'head', f: 'changes/head/plan.md' };

before(async () => {
  h = await Hub.start();
  for (const x of [LONG, SHORT]) {
    h.project(x.p);
    const a = await h.agent(x.p, x.w, 'cc');
    h.write(x.p, doc(x.w, x.f), '# A plan\n\nIt says what is to be done, in a paragraph of its own.\n');
    await a.review(doc(x.w, x.f));
  }
});
after(async () => { await closeChrome(); await h.stop(); });

/** The three buttons of the decision: where each stands, and whether they share one line, in order, inside the head. */
const decision = (page: Page) => page.locator('.review .titlerow').evaluate((head) => {
  const box = (a: string) => head.querySelector(`[data-act="${a}"]`)!.getBoundingClientRect();
  const [r, n, a] = [box('reject'), box('approve-note'), box('approve')], h = head.getBoundingClientRect();
  return { tops: [r.top, n.top, a.top].map(Math.round), inOrder: r.right <= n.left && n.right <= a.left, inside: r.left >= h.left && a.right <= h.right + 0.5 };
});

for (const [name, x] of [['a long', LONG], ['a short', SHORT]] as const) {
  test(`${name} project, worktree and file name: Reject, Approve with a note and Approve share one line at 1280, 1920, 2560 and 3440 px and at every 40 px between`, () => withPage(h, [itemAt(x.p, doc(x.w, x.f)), { width: 1280, height: 800 }] as const, async (o) => {
    const page = o.page;
    await page.locator('.review[data-ready] [data-act="approve"]').waitFor();
    const widths = [1280, 1920, 2560, 3440];
    for (let w = 1280; w <= 3440; w += 40) if (!widths.includes(w)) widths.push(w);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
      const d = await decision(page);
      assert.ok(d.tops[0] === d.tops[1] && d.tops[1] === d.tops[2], `at ${width} px the three on one line: ${d.tops}`);
      assert.ok(d.inOrder && d.inside, `at ${width} px in their order, inside the head`);
    }
  }));
}
