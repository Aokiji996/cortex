// Changes since master's comments: master comments on a doc never approved and sends it back; the
// worktree's holder changes it and puts it in review again: the review marks only what changed since
// the comments ("1 change since your comments"), not the whole doc. Once approved, the next change is
// compared with what master approved. On a progress page, a figure new or changed since the comments is drawn as it is
// now under one word, "New" or "Changed", and shows no source.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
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

/** Sends one comment on the whole of the open doc, and waits until the hub has it. */
async function sendComment(page: Page, project: string, item: string, words: string): Promise<void> {
  await page.locator('.review[data-ready]').waitFor();
  await page.locator('.diffbox[data-state="first"]').waitFor();
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill(words);
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${project}: 1 comment.` }).waitFor();
  await until(async () => (await h.item(project, item))?.state === 'commented', 'sent back');
}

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

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
const PP = 'progress', PAGE = doc('w2', 'progress/depth/26-12-24.md');
const FIRST = '# 26-12-24\n\nThe widget as it was.\n\n::html{src="media/widget.html" height=120 caption="The widget"}\n';
const NEXT = '# 26-12-24\n\nThe widget as it was.\n\n::html{src="media/widget.html" height=160 caption="The widget"}\n\n::svg{src="media/figure.svg" caption="An arrow added since"}\n';

test('on a progress page, a figure new or changed since the comments is drawn under "New" or "Changed", with no source of its own', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  h.project(PP);
  for (const f of ['widget.html', 'figure.svg']) h.fake.media.set(`${PP}/depth/${f}`, readFileSync(join(FIXTURES, f)));
  h.write(PP, PAGE, FIRST);
  const writer = await h.agent(PP, 'w2', 'cc');
  await writer.review(PAGE);
  await page.evaluate((to) => { location.hash = to; }, itemAt(PP, PAGE));
  await sendComment(page, PP, PAGE, 'Make the widget taller, and add the arrow.');
  h.write(PP, PAGE, NEXT);
  await writer.review(PAGE);
  await page.goto(`${h.url}/${itemAt(PP, PAGE)}`);
  await page.locator('.review[data-ready]').waitFor();
  await until(async () => flat(await page.locator('.review .diffbox .dfn').textContent().catch(() => '')) === '2 changes since your comments', 'compared with what was commented on');
  const word = (name: string) => body.locator(`.doc-call[data-call="${name}"]`).evaluate((el) => getComputedStyle(el, '::after').content);
  const sourceShown = (name: string) => body.locator(`.doc-call[data-call="${name}"] > pre > code`).first().isVisible();
  await body.locator('.doc-call[data-call="svg"] .doc-call-view [data-pp-content] svg').waitFor({ timeout: 15000 });
  assert.deepEqual([await word('html'), await word('svg')], ['"Changed"', '"New"']);
  assert.deepEqual([await sourceShown('html'), await sourceShown('svg')], [false, false], 'no source text under the figures');
  assert.equal(await body.locator('.doc-call[data-call="svg"] button[data-act="call-source"]').isVisible(), true, 'the source switch is there');
}));
