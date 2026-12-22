// The checks an item says (contract, "Checks"): "Checked by Codex · just now", by the checker's type,
// on any document a check stands on. Where the hub's gate stands (a document under
// `openspec/experiments/`), a file no check stands on says "No check stands on it", in its head and
// with a warning in the tree, and its button reads "Approve without a check"; an ordinary document
// says neither. A check stands only while the file is what its checker read: changed, it falls.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head';
const A = doc(W, 'experiments/run1/record.md'), C = doc(W, 'experiments/run1/eval.md');      // gated
const X = doc(W, 'changes/add-head/proposal.md'), Y = doc(W, 'changes/add-head/design.md');      // ordinary
const row = (item: string) => `${sideTree(P, W)} .ft-file[data-path="${item.slice(`${W}:openspec/`.length)}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, A, '# Run 1\n\nChecked.\n');
  h.write(P, C, '# Eval\n\nNo agent marked it.\n');
  h.write(P, X, '# Proposal\n\nA head.\n');
  h.write(P, Y, '# Design\n\nChecked, though no gate asks for it.\n');
  cc = await h.agent(P, W, 'cc');
  await cc.review(A);                                     // an agent of another type checks it first (test/harness.ts)
  await h.check(P, Y, 'cx');
  assert.deepEqual((await h.item(P, A)).check?.by, 'cx');
  assert.equal((await h.item(P, C)).check, null);
  assert.equal((await h.item(P, X)).check, null);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a gated document: "Checked by Codex" on a checked file; "No check stands on it" with the warning in the tree and "Approve without a check" on one with none', () => withPage(h, [itemAt(P, A)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  assert.equal(flat(await page.locator('.review .pill.fact[data-fact="checked"]').textContent()), 'Checked by Codex · just now');
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve');
  assert.match(flat(await page.locator('.review .rv-meta').textContent()), /^Markdown · Marked by Claude Code · /);
  await page.goto(`${h.url}/${itemAt(P, C)}`);
  await page.locator(`.review[data-ready][data-item="${C}"]`).waitFor();
  const pill = page.locator('.review .pill.fact[data-fact="nocheck"]');
  assert.equal(flat(await pill.textContent()), 'No check stands on it');
  assert.match((await pill.getAttribute('title')) ?? '', /^No check stands on this version/);
  assert.equal(await page.locator('.review .pill.fact[data-fact="checked"]').count(), 0);
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve without a check');
  await page.locator(`${row(C)} .ft-nocheck`).waitFor();
  assert.match((await page.locator(row(C)).getAttribute('title')) ?? '', /No check stands on it/);
  await page.locator(row(A)).waitFor();
  assert.equal(await page.locator(`${row(A)} .ft-nocheck`).count(), 0);
  assert.match((await page.locator(row(A)).getAttribute('title')) ?? '', /Checked by Codex · just now/);
}));

test('an ordinary document: no warning and plain "Approve" where no check stands; "Checked by" where one does', () => withPage(h, [itemAt(P, X)] as const, async (o) => {
  const page = o.page;
  await page.locator(`.review[data-ready][data-item="${X}"]`).waitFor();
  assert.equal(await page.locator('.review .pill.fact[data-fact="nocheck"], .review .pill.fact[data-fact="checked"]').count(), 0);
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve');
  await page.locator(row(X)).waitFor();
  assert.equal(await page.locator(`${sideTree(P, W)} .ft-file[data-path^="changes/"] .ft-nocheck`).count(), 0);
  assert.ok(!/No check stands on it/.test((await page.locator(row(X)).getAttribute('title')) ?? ''));
  await page.goto(`${h.url}/${itemAt(P, Y)}`);
  await page.locator(`.review[data-ready][data-item="${Y}"]`).waitFor();
  assert.equal(flat(await page.locator('.review .pill.fact[data-fact="checked"]').textContent()), 'Checked by Codex · just now');
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve');
}));

test('a check falls when its file changes: the gated document says "No check stands on it" without a reload, the ordinary one says nothing', () => withPage(h, [itemAt(P, A)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .pill.fact[data-fact="checked"]').waitFor();
  h.write(P, A, '# Run 1\n\nChanged after the check.\n');
  assert.equal((await h.item(P, A)).check, null, 'the check was of other bytes');
  await page.locator('.review .pill.fact[data-fact="nocheck"]').waitFor();
  assert.equal(await page.locator('.review .pill.fact[data-fact="checked"]').count(), 0);
  await until(async () => flat(await page.locator('button[data-act="approve"]').textContent()) === 'Approve without a check', 'the button says no check stands');
  assert.match(flat(await page.locator('.review .rv-meta').textContent()), /^Markdown · No agent marked it: the file changed · /);
  await page.locator(`${row(A)} .ft-nocheck`).waitFor();
  h.write(P, Y, '# Design\n\nChanged after the check.\n');
  assert.equal((await h.item(P, Y)).check, null);
  await page.goto(`${h.url}/${itemAt(P, Y)}`);
  await page.locator(`.review[data-ready][data-item="${Y}"]`).waitFor();
  assert.match(flat(await page.locator('.review .doc-body').textContent()), /Changed after the check\./);
  await page.locator('.review .pill.fact[data-fact="checked"]').waitFor({ state: 'detached' });      // the list is read again at the hub's word
  assert.equal(await page.locator('.review .pill.fact[data-fact="nocheck"]').count(), 0);
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve');
}));
