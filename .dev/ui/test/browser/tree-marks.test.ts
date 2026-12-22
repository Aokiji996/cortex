// The tree's marks: a file with master's comment waiting for the Send carries the send dot, and so
// does its project's row ("1 comment waiting to be sent"); an approval held for the Send too, which
// its worktree counts as not sent; both go at the Send. The legend names every mark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head';
const A = doc(W, 'notes/a.md'), B = doc(W, 'notes/b.md');
const side = `.side .proj-branch[data-project="${P}"]`, tree = sideTree(P, W);

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
  for (const item of [A, B]) { h.write(P, item, `# ${item}\n\nWords.\n`); await cc.review(item); }
});
after(async () => { await closeChrome(); await h.stop(); });

test('the send dot on a file and on its project while a comment or an approval waits for the Send; gone at the Send', () => withPage(h, [itemAt(P, A)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const rowA = page.locator(`${tree} .ft-file[data-path="notes/a.md"]`), rowB = page.locator(`${tree} .ft-file[data-path="notes/b.md"]`), dot = page.locator(`${side} .proj-row .send-dot`);
  await rowA.waitFor();
  // notes/ stands unfolded for the file shown: master folds it and unfolds it himself, which keeps it unfolded as well
  const notes = page.locator(`${tree} .ft-folder[data-path="notes"]`);
  assert.equal(await notes.getAttribute('aria-expanded'), 'true');
  await notes.click();
  await rowA.waitFor({ state: 'detached' });
  await notes.click();
  await rowA.waitFor();
  assert.equal(await rowA.locator('.ft-send').count(), 0);
  assert.equal(await dot.count(), 0);
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Say which split.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await rowA.locator('.ft-send').waitFor();
  assert.equal(await rowA.getAttribute('data-send'), '');
  assert.match((await rowA.getAttribute('title')) ?? '', /1 comment of yours waits for the Send/);
  assert.equal(await dot.getAttribute('title'), '1 comment waiting to be sent');
  assert.equal((await h.item(P, A)).comments.length, 0, 'the hub holds no comment before the Send');
  await page.goto(`${h.url}/${itemAt(P, B)}`);
  await page.locator(`.review[data-ready][data-item="${B}"]`).waitFor();
  await page.locator('button[data-act="approve"]').click();
  await rowB.locator('.ft-send').waitFor();
  assert.match((await rowB.getAttribute('title')) ?? '', /approved; your approval waits for the Send$/);
  assert.equal((await h.item(P, B)).held, true, 'the hub holds the approval for the Send');
  await until(async () => (await dot.getAttribute('title')) === '1 comment, 1 approval waiting to be sent', 'the project row counts both');
  assert.equal(await dot.getAttribute('data-send'), '2');
  // the worktree counts the approval as not sent, on its card of the project's page
  await page.locator(`${side} .proj-open`).click();
  await until(async () => flat(await page.locator(`.wt-card[data-worktree="${W}"] .wt-counts`).textContent()) === '1 to review, 1 approved · 1 approval not sent', 'the worktree says its approval is not sent');
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 comment, 1 approval.` }).waitFor();
  await dot.waitFor({ state: 'detached' });
  await until(async () => (await page.locator(`${side} .ft-send`).count()) === 0, 'no dot stays');
  assert.equal(await rowB.locator('.st-approved').count(), 1);
  assert.equal(await rowA.locator('.st-sentback').count(), 1);
  assert.equal(await rowA.getAttribute('data-mark'), 'commented');
  assert.deepEqual([(await h.item(P, A)).state, (await h.item(P, B)).held], ['commented', false]);
  await until(async () => flat(await page.locator(`.wt-card[data-worktree="${W}"] .wt-counts`).textContent()) === '1 commented, 1 approved', 'nothing of the worktree waits to be sent');
}));

test('the legend under the menu names every mark', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const legend = o.page.locator('.side .ft-legend');
  await legend.waitFor();
  assert.deepEqual(await legend.locator(':scope > span').allTextContents(),
    ['needs review', 'commented', 'approved', 'deleted', 'evidence', 'no check', 'waits for Send', 'code', 'not read by the holder']);
  // each name stands beside the mark the rows carry
  assert.deepEqual(await legend.locator(':scope > span').evaluateAll((els) => els.map((x) => [...x.querySelectorAll('.dot-review, .st-sentback, .st-approved, .lg-gone, .st-evidence, .ft-nocheck, .ft-send, .vscode-icon, .wt-unread')].map((m) => m.className.replace(/^st /, '')).join('+'))),
    ['dot dot-review', 'st-sentback', 'st-approved', 'dot dot-review+lg-gone', 'st-evidence', 'ft-nocheck', 'ft-send', 'vscode-icon', 'wt-unread']);
}));
