// Approve without a check (contract, "Master is never gated"): a gated document (one under
// `openspec/experiments/`) that no check stands on reads "Approve without a check", the hub records
// the approval `unchecked`, and the head says "Approved without a check". An ordinary document reads
// plain "Approve", its approval is not `unchecked`, and the page says no such words.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'demo', W = 'add-head';
const EVAL = doc(W, 'experiments/run1/eval.md'), CH = doc(W, 'changes/add-head/proposal.md');

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, EVAL, '# Eval\n\nIndoor only.\n');           // written and marked by no agent: it waits with no check
  h.write(P, CH, '# Proposal\n\nThe method.\n');
  await h.agent(P, W, 'cc');
  assert.equal((await h.item(P, EVAL)).check, null);
  assert.equal((await h.item(P, CH)).check, null);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a gated document: "Approve without a check", recorded unchecked, said "Approved without a check" before and after the Send', () => withPage(h, [itemAt(P, EVAL)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const approve = page.locator('button[data-act="approve"]');
  assert.equal(flat(await approve.textContent()), 'Approve without a check');
  await approve.click();
  await page.locator('.toast', { hasText: 'experiments/run1/eval.md was approved: not sent yet.' }).waitFor();      // the button goes back to the list
  await until(async () => (await h.item(P, EVAL))?.state === 'approved', 'approved');
  assert.equal((await h.item(P, EVAL)).unchecked, true);
  await page.goto(`${h.url}/${itemAt(P, EVAL)}`);
  await page.locator('.review .pill.said', { hasText: 'Approved without a check · not sent yet' }).waitFor();
  assert.equal(await page.locator('.review .pill.fact[data-fact="unchecked"]').count(), 0, 'said once');
  await h.http('POST', `/v1/projects/${P}/send`, {});
  await page.locator('.review .pill.fact[data-fact="unchecked"]', { hasText: 'Approved without a check' }).waitFor();
  assert.equal(await page.locator('.review .pill.said').count(), 0, 'sent: the head says it once, as a fact');
}));

test('an ordinary document: plain "Approve"; the approval is not unchecked, and the page says no such words', () => withPage(h, [itemAt(P, CH)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const approve = page.locator('button[data-act="approve"]');
  assert.equal(flat(await approve.textContent()), 'Approve');
  await approve.click();
  await page.locator('.toast', { hasText: 'changes/add-head/proposal.md was approved: not sent yet.' }).waitFor();      // the button goes back to the list
  await until(async () => (await h.item(P, CH))?.state === 'approved', 'approved');
  assert.equal((await h.item(P, CH)).unchecked, false, 'no gate stands on it');
  await page.goto(`${h.url}/${itemAt(P, CH)}`);
  await page.locator('.review .pill.said', { hasText: 'Approved · not sent yet' }).waitFor();
  await h.http('POST', `/v1/projects/${P}/send`, {});
  await until(async () => (await page.locator('.review .pill.said').count()) === 0, 'sent');
  assert.ok(!/without a check/.test(flat(await page.locator('.review .titlerow').textContent())));
  assert.equal(await page.locator('.review .pill.fact[data-fact="unchecked"]').count(), 0);
}));
