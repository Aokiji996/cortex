// Evidence (contract, "Evidence takes no decision"): a file of a change's findings folder is read,
// never decided on: its head says "Read, not decided on", it has no Approve, no Reject and no diff,
// a or r says why; master's comment on it still goes, and the hub makes an evidence item of it,
// marked in the worktree's tree with the book.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, sideTree, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'demo', W = 'depth';
const PATH = 'changes/depth/findings/f1.md', F = doc(W, PATH);

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, F, '# Finding 1\n\nThe indoor error fell by a third.\n');
  h.write(P, doc(W, 'changes/depth/proposal.md'), '# Proposal\n');
  await h.agent(P, W, 'cc');
  const tree = await h.http('GET', `/v1/projects/${P}/tree?worktree=${W}`);
  assert.equal(tree.files.find((f: { path: string }) => f.path === PATH)?.evidence, true, 'the tree says it is evidence');
  assert.equal(await h.item(P, F), undefined, 'evidence never waits');
});
after(async () => { await closeChrome(); await h.stop(); });

test('evidence: read, no decision, a and r say why; a comment goes and makes an evidence item', () => withPage(h, [itemAt(P, F)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body h1', { hasText: 'Finding 1' }).waitFor();
  assert.equal(flat(await page.locator('.review .pill.fact[data-fact="evidence"]').textContent()), 'Read, not decided on');
  assert.equal(await page.locator('button[data-act="approve"], button[data-act="reject"], button[data-act="approve-note"]').count(), 0);
  assert.equal(await page.locator('.review .diffbox').count(), 0, 'no diff');
  const row = page.locator(`${sideTree(P, W)} .ft-file[data-path="${PATH}"]`);
  await row.locator('.st-evidence').waitFor();
  assert.equal(await row.getAttribute('data-mark'), 'evidence');
  assert.equal(await page.locator(`${sideTree(P, W)} .ft-folder[data-path="changes/depth/findings"] .wait`).count(), 0, 'in no count');
  await page.keyboard.press('a');
  await page.locator('.toast').waitFor();
  assert.equal(flat(await page.locator('.toast').textContent()), `${PATH} is evidence: you read it and decide nothing on it.`);
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Which split?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 comment.` }).waitFor();
  await until(async () => (await h.item(P, F))?.state === 'evidence', 'the hub made an evidence item');
  assert.deepEqual((await h.item(P, F)).comments.map((c: { text: string }) => c.text), ['Which split?']);
  await noCommentShown(page, P, F, 1);             // sent: the hub keeps it for the agent, the margin shows it no more
  assert.equal(await page.locator('button[data-act="approve"], button[data-act="reject"], button[data-act="approve-note"]').count(), 0, 'still no decision');
  await page.keyboard.press('r');
  await page.locator('.toast', { hasText: 'is evidence: you read it and decide nothing on it.' }).waitFor();
  assert.equal(flat(await page.locator('.toast').textContent()), `${PATH} is evidence: you read it and decide nothing on it.`);
  assert.equal(await row.getAttribute('data-mark'), 'evidence', 'the item is marked as evidence in the tree');
  assert.equal((await h.inbox()).length, 1, 'an evidence item waits for no one: the inbox holds the proposal alone');
}));
