// Changes since master's comments: master comments on a doc never approved and sends it back; the
// worktree's holder changes it and puts it in review again: the review marks only what changed since
// the comments ("1 change since your comments"), not the whole doc. Once approved, the next change is
// compared with what master approved.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', N = doc('vggt', 'changes/vggt/notes.md');
const ONE = '# VGGT\n\nIt predicts depth and pose in one pass.\n\nTrained on Co3D.\n';
const TWO = '# VGGT\n\nIt predicts depth and pose in one pass.\n\nTrained on Co3D and ScanNet.\n';
const THREE = '# VGGT\n\nIt predicts depth, pose and tracks in one pass.\n\nTrained on Co3D and ScanNet.\n';

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, N, ONE);
  cc = await h.agent(P, 'vggt', 'cc');
  await cc.review(N);
});
after(async () => { await closeChrome(); await h.stop(); });

test('the next round is compared with what master was shown at the Send of comments; after an approval, with the approval', () => withPage(h, [itemAt(P, N)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  await page.locator('.diffbox[data-state="first"]').waitFor();
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Name the second dataset.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 comment.` }).waitFor();
  await until(async () => (await h.item(P, N))?.state === 'commented', 'sent back');
  const got = await cc.read();
  assert.deepEqual(got.comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[N, ['Name the second dataset.']]], 'the holder reads the comment');

  h.write(P, N, TWO);
  await cc.review(N);
  const again = await h.item(P, N);
  assert.deepEqual([again.state, again.base, again.comments.length], ['needs_review', '', 0], 'in review again, never approved, its comments dealt with');
  await page.goto(`${h.url}/${itemAt(P, N)}`);
  await page.locator('.review[data-ready]').waitFor();
  const box = page.locator('.review .diffbox[data-state="changed"]');
  await box.waitFor();
  assert.equal(flat(await box.locator('.dfn').textContent()), '1 change since your comments');
  assert.equal(await page.locator('.review .doc-body [data-df]').count(), 1, 'only the changed paragraph is marked');
  assert.match(flat(await page.locator('.review .doc-body [data-df="changed"]').textContent()), /ScanNet/);

  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();      // the button goes back to the list
  await until(async () => (await h.item(P, N))?.state === 'approved', 'approved');
  await h.http('POST', `/v1/projects/${P}/send`, {});
  h.write(P, N, THREE);
  await cc.review(N);
  assert.equal((await h.item(P, N)).state, 'needs_review', 'in review again');
  await page.goto(`${h.url}/${itemAt(P, N)}`);
  await page.locator('.review[data-ready]').waitFor();
  await until(async () => flat(await box.locator('.dfn').textContent().catch(() => '')) === '1 change since your approval', 'compared with the approval');
  assert.equal(await page.locator('.review .doc-body [data-df]').count(), 1, 'only the changed paragraph is marked');
  assert.match(flat(await page.locator('.review .doc-body [data-df="changed"]').textContent()), /tracks/);
}));
