// The stream: the hub halted shows the page lost, and started again on its port the page is live
// again and shows what changed meanwhile.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const A = doc('add-head', 'changes/add-head/a.md'), B = doc('add-head', 'changes/add-head/b.md');
const row = (item: string) => `.row[data-item="${item}"]`;

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', A, '# A\n');
  cc = await h.agent('demo', 'add-head', 'cc');
  await cc.review(A);
});
after(async () => { await closeChrome(); await h.stop(); });

test('the hub halted: the page says it does not answer; started again: live, and what changed meanwhile is shown', () => withPage(h, [] as const, async (o) => {
  await o.page.locator(row(A)).waitFor();
  assert.equal(flat(await o.page.locator('.topbar .conn').textContent()), 'Live');
  o.quiet.on = true;                                     // requests fail while the hub is away
  await h.halt();
  await o.page.locator('.app[data-conn="lost"]').waitFor();
  assert.equal(flat(await o.page.locator('.line-lost').textContent()), 'The hub does not answer. Trying again.');
  assert.equal(flat(await o.page.locator('.topbar .conn').textContent()), 'Not connected');
  await o.page.locator(row(A)).waitFor();                // what the page read stays drawn while the hub is away
  await h.again();
  // meanwhile an agent puts another doc in review and master's approval of a.md lands from elsewhere
  h.write('demo', B, '# B\n');
  await cc.review(B);
  await h.http('POST', '/v1/projects/demo/approve', { item: A, hash: await h.hash('demo', A) });
  await o.page.locator('.app[data-conn="live"]').waitFor({ timeout: 15000 });
  o.quiet.on = false;
  await o.page.locator(row(B)).waitFor();
  await o.page.locator(row(A)).waitFor({ state: 'detached' });
  assert.equal(await o.page.locator('.line-lost').count(), 0);
  assert.equal(flat(await o.page.locator('.topbar .conn').textContent()), 'Live');
  assert.equal(flat(await o.page.locator('.inbox-count').textContent()), '1 thing needs you');
  o.trouble.length = 0;                                  // what failed while the hub was away is no trouble of the page's
}));
