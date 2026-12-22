// A deleted file that waits (contract, "A deleted file is a decision"): an approved doc deleted from
// its worktree comes back as a deletion: its row struck in the tree, its review showing what it held,
// read only, and "Approve the deletion", which approves the hash `gone`; a deleted picture shows what
// it held as a picture.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'depth';
const DOC = doc(W, 'changes/depth/notes.md'), PIC = doc(W, 'changes/depth/figures/old.png');

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, DOC, '# Notes\n\nThe old notes on depth.\n');
  h.write(P, PIC, chart(0.5));
  cc = await h.agent(P, W, 'cc');
  for (const x of [DOC, PIC]) {
    await cc.review(x);
    await h.http('POST', `/v1/projects/${P}/approve`, { item: x, hash: await h.hash(P, x) });
  }
  h.fake.remove(P, DOC);
  h.fake.remove(P, PIC);
  for (const x of [DOC, PIC]) {
    const it = await h.item(P, x);
    assert.deepEqual([it.state, it.gone, it.last], ['needs_review', true, 'approved'], `${x} waits as a deletion`);
    assert.equal(await h.hash(P, x), 'gone');
  }
});
after(async () => { await closeChrome(); await h.stop(); });

test('a deleted doc: struck in the tree, what it held shown, Approve the deletion', () => withPage(h, [itemAt(P, DOC)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .line-gone').waitFor();
  assert.match(flat(await page.locator('.line-gone').textContent()), /^changes\/depth\/notes\.md was deleted from the worktree\. What it held when you last saw it is shown, read only/);
  assert.match(flat(await page.locator('.review .doc-body').textContent()), /The old notes on depth\./);
  assert.equal(flat(await page.locator('.pill.said[data-said="gone"]').textContent()), 'Deleted · waits for you');
  assert.equal(await page.locator('.review .diffbox').count(), 0, 'what it held is not compared with anything');
  const row = page.locator(`${sideTree(P, W)} .ft-file[data-path="changes/depth/notes.md"]`);
  await row.waitFor();
  assert.equal(await row.getAttribute('data-gone'), '');
  assert.match((await row.getAttribute('title')) ?? '', /deleted: waits for you$/);
  assert.match(await row.locator('.nm').evaluate((el) => getComputedStyle(el).textDecorationLine), /line-through/, 'its name is struck');
  const approve = page.locator('button[data-act="approve"]');
  assert.equal(flat(await approve.textContent()), 'Approve the deletion');
  const [sent] = await Promise.all([page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith(`/v1/projects/${P}/approve`)), approve.click()]);
  assert.deepEqual(sent.postDataJSON(), { item: DOC, hash: 'gone' });
  await until(async () => (await h.item(P, DOC))?.state === 'approved', 'the deletion is approved');
  const it = await h.item(P, DOC);
  assert.deepEqual([it.gone, it.unchecked, it.held], [true, false, true], 'it stays an item: a deletion approved, told at the next Send');
}));

test('a deleted picture shows what it held, with no region to draw', () => withPage(h, [itemAt(P, PIC)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .imgview .stage-pic img').waitFor();
  await page.locator('.line-gone').waitFor();
  assert.equal(await page.locator('.pic-mark-btn').count(), 0);
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve the deletion');
}));
