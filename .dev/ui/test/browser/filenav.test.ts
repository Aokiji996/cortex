// "‹ 2 / 3 ›": a review's head says where the file stands in the tree of its worktree, and its
// arrows go to the previous and next file of that tree, as [ and ]; the ends are disabled. The walk
// stays inside the worktree: a file of the merged docs is no step of it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'notes';
const [A, B, C] = ['a.md', 'b.md', 'c.md'].map((n) => doc(W, `notes/${n}`)) as [string, string, string];
const shown = (item: string) => `.review[data-ready][data-item="${item}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
  for (const item of [A, B, C]) { h.write(P, item, `# ${item}\n`); await cc.review(item); }
  h.write(P, doc('', 'specs/depth/spec.md'), '# Merged since the worktree was made\n');
});
after(async () => { await closeChrome(); await h.stop(); });

test('the arrows, [ and ] walk the worktree\'s tree; the ends are disabled', () => withPage(h, [itemAt(P, B)] as const, async (o) => {
  const page = o.page, nav = page.locator('.review .filenav');
  await page.locator(shown(B)).waitFor();
  assert.equal(flat(await nav.locator('.filenav-at').textContent()), '2 / 3', 'the worktree\'s three files, the merged docs\' not among them');
  await nav.locator('button[data-act="prev-file"]').click();
  await page.locator(shown(A)).waitFor();
  assert.equal(flat(await nav.locator('.filenav-at').textContent()), '1 / 3');
  assert.equal(await nav.locator('button[data-act="prev-file"]').isDisabled(), true, 'the first file');
  await nav.locator('button[data-act="next-file"]').click();
  await page.locator(shown(B)).waitFor();
  await page.keyboard.press(']');
  await page.locator(shown(C)).waitFor();
  assert.equal(flat(await nav.locator('.filenav-at').textContent()), '3 / 3');
  assert.equal(await nav.locator('button[data-act="next-file"]').isDisabled(), true, 'the last file');
  assert.match((await nav.locator('button[data-act="prev-file"]').getAttribute('title')) ?? '', /^Previous file: notes\/b\.md/);
  await page.keyboard.press('[');
  await page.locator(shown(B)).waitFor();
  assert.equal(flat(await nav.locator('.filenav-at').textContent()), '2 / 3');
  assert.match((await nav.locator('button[data-act="next-file"]').getAttribute('title')) ?? '', /^Next file: notes\/c\.md/);
}));
