// Every file of a worktree's `openspec` folder is listed (contract, HTTP: `tree`): a .csv with a text
// mark, which opens read only with line numbers while it is as merged, and in review (kind `text`) is
// reviewed as any text; a .pt is listed greyed and opens named, never drawn; a 6 MB text in review is
// named with its size and a new tab, and is decided from its page, bound to its hash.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, hashOf, Hub, itemAt, sideTree, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'run3';
const CSV = doc(W, 'specs/eval/metrics.csv'), TXT = doc(W, 'changes/run3/table.csv'), PT = doc(W, 'changes/run3/run3.pt'), LOG = doc(W, 'changes/run3/train.log');
const LOG_TEXT = ('step 1 loss 0.5 lr 0.001 ' + 'x'.repeat(70) + '\n').repeat(64 * 1024);      // 6 MB
const row = (item: string) => `${sideTree(P, W)} .ft-file[data-path="${item.slice(`${W}:openspec/`.length)}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc('', 'specs/eval/metrics.csv'), 'epoch,loss\n1,0.9\n2,0.5\n');      // merged: the worktree holds it unchanged
  h.write(P, TXT, 'split,score\nindoor,0.81\n');
  h.write(P, PT, Buffer.from([0x80, 0x02, 0x00, 0x00, 0x71, 0x00, 0x01, 0x02]));
  h.write(P, LOG, LOG_TEXT);
  cc = await h.agent(P, W, 'cc');
  await cc.review(TXT);
  await cc.review(LOG);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a .csv is in the tree with a text mark and opens read only with line numbers; one in review is reviewed as a text', () => withPage(h, [itemAt(P, CSV)] as const, async (o) => {
  const page = o.page;
  assert.equal(await h.item(P, CSV), undefined, 'a file that is as merged is not in review');
  await page.locator('.review[data-ro][data-ready] .src-doc').waitFor();
  assert.match(flat(await page.locator('.review .plain').textContent()), /epoch,loss 1,0\.9 2,0\.5/);
  assert.equal(await page.locator('.review .src-nums span').count() >= 3, true);
  assert.equal(await page.locator('button[data-act="approve"]').count(), 0, 'read only: no decision');
  const csv = page.locator(row(CSV));
  await csv.waitFor();
  assert.equal(await csv.getAttribute('data-type'), 'text');
  assert.equal(await csv.locator('.ft-type').count(), 1);
  assert.equal((await h.item(P, TXT)).kind, 'text');
  await page.goto(`${h.url}/${itemAt(P, TXT)}`);
  await page.locator('.review[data-ready][data-kind="text"]:not([data-ro]) .src-doc').waitFor();
  assert.match(flat(await page.locator('.review .plain').textContent()), /split,score indoor,0\.81/);
  assert.equal(await page.locator('button[data-act="approve"]').isEnabled(), true);
}));

test('a .pt is listed greyed and opens named, never drawn', () => withPage(h, [itemAt(P, PT)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-kind="other"] .other-file').waitFor();
  assert.match(flat(await page.locator('.other-file').textContent()), /run3\.pt is not a text, a PDF or a picture: the page does not draw it\. It is 8 B\./);
  const pt = page.locator(row(PT));
  await pt.waitFor();
  assert.equal(await pt.getAttribute('data-type'), 'other');
  assert.match((await pt.getAttribute('title')) ?? '', /^changes\/run3\/run3\.pt: not drawn by the page/);
  assert.equal(await h.item(P, PT), undefined, 'a binary file is no item');
}));

test('a 6 MB text in review: its size, a new tab, and Approve bound to its hash', () => withPage(h, [itemAt(P, LOG)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .empty', { hasText: 'and the page draws up to 5 MB.' }).waitFor();
  assert.match(flat(await page.locator('.review .empty').textContent()), /It is 6\.\d MB, and the page draws up to 5 MB\./);
  assert.equal(await page.locator('a[data-act="new-tab"]').getAttribute('href'), `${h.url}/v1/projects/${P}/file?item=${encodeURIComponent(LOG)}`);
  const approve = page.locator('button[data-act="approve"]');
  await until(() => approve.isEnabled(), 'Approve stands');
  await approve.click();
  await until(async () => (await h.item(P, LOG)).state === 'approved', 'approved from its page');
  assert.equal((await h.item(P, LOG)).base, hashOf(LOG_TEXT), 'the approval is of the bytes the hash named');
}));
