// An outer thing of a worktree (`<worktree>:<name>`, put in review by the worktree's holder): a web
// address is a link that opens in a new tab, a command is shown as text with Copy; a comment on it
// has no anchor and leaves the margin at the Send; Approve goes without a hash; Reject waits for the
// Send; what master was writing on one does not follow to the next.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, flat, Hub, itemAt, noCommentShown, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', RENDER = 'viewer:render page', APP = 'viewer:viewer/app';

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, 'viewer', 'cc');
  await cc.outer('render page', 'https://example.com/render?run=3');
  await cc.outer('viewer/app', 'python -m viewer --port 8080');
});
after(async () => { await closeChrome(); await h.stop(); });

test('a web address is a link that opens in a new tab; a command is code with Copy', () => withPage(h, [itemAt(P, RENDER)] as const, async (o) => {
  const page = o.page;
  const link = page.locator('.outer[data-open="link"] a.outer-link');
  await link.waitFor();
  assert.equal(flat(await page.locator('.outer .outer-name').textContent()), 'render page');
  assert.equal(await link.getAttribute('href'), 'https://example.com/render?run=3');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  // the head says where it lies: its project, its worktree (a link to the worktree's page), its name
  assert.equal(await page.locator('.review .crumb a.crumb-wt').getAttribute('href'), `#/p/${P}/w/viewer`);
  assert.equal(await page.locator('.review .diffbox').count(), 0, 'an outer thing has no diff');
  await page.goto(`${h.url}/${itemAt(P, APP)}`);
  const cmd = page.locator('.outer[data-open="command"] code.cmd');
  await cmd.waitFor();
  assert.equal(await cmd.textContent(), 'python -m viewer --port 8080');
  assert.equal(await page.locator('.outer a').count(), 0, 'a command is no link');
  await page.locator('.outer-copy button', { hasText: 'Copy' }).click();
  await page.locator('.outer-copy .cap').waitFor();
  assert.match(flat(await page.locator('.outer').textContent()), /Comment or approve the whole thing\./);
}));

test('a comment on an outer thing has no anchor; Approve goes without a hash', () => withPage(h, [itemAt(P, RENDER)] as const, async (o) => {
  const page = o.page, sent: Record<string, any>[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') sent.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
  await page.locator('.outer').waitFor();
  await page.locator('.margin button', { hasText: 'Comment on the whole thing' }).click();
  await page.locator('.composer textarea').fill('The legend covers the curve.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await h.item(P, RENDER))?.comments?.length === 1, 'the hub holds the comment');
  assert.deepEqual(sent, [{ path: `/v1/projects/${P}/send`, body: { rounds: [{ item: RENDER, comments: [{ text: 'The legend covers the curve.' }] }] } }], 'the round names no hash and no anchor');
  const it = await h.item(P, RENDER);
  assert.equal(it.state, 'commented');
  assert.equal(it.comments[0].anchor, undefined);
  assert.equal(it.comments[0].text, 'The legend covers the curve.');
  await noCommentShown(page, P, RENDER, 1);      // sent: the margin shows it no more
  // the worktree's holder reads it: a comment on the whole thing
  const got = await cc.read();
  assert.deepEqual(got.comments.map((x: { item: string; kind: string; comments: { text: string; anchor?: unknown }[] }) => [x.item, x.kind, x.comments.map((c) => [c.text, c.anchor])]),
    [[RENDER, 'outer', [['The legend covers the curve.', undefined]]]]);
  sent.length = 0;
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  assert.deepEqual(sent, [{ path: `/v1/projects/${P}/approve`, body: { item: RENDER } }], 'the approval names the thing alone');
  assert.equal((await h.item(P, RENDER)).state, 'approved');
}));

test('Reject on the review: the page goes back, the reject waits for Send; at Send one comment with no words', () => withPage(h, [itemAt(P, APP)] as const, async (o) => {
  const page = o.page;
  await page.locator('.outer').waitFor();
  await page.locator('button[data-act="reject"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  await page.locator(`.row[data-item="${APP}"] .row-said`, { hasText: 'Rejected · waits for Send' }).waitFor();
  assert.equal((await h.item(P, APP)).state, 'needs_review', 'nothing reached the hub before the Send');
  await page.locator('.topbar button[data-act="send"]').click();
  await until(async () => (await h.item(P, APP))?.state === 'commented', 'the hub holds the reject');
  const it = await h.item(P, APP);
  assert.equal(it.state, 'commented');
  assert.deepEqual(it.comments.map((c: { text: string }) => c.text), ['rejected']);
}));

test('what master was writing on one item does not follow to the next one', () => withPage(h, [itemAt(P, RENDER)] as const, async (o) => {
  const page = o.page;
  await cc.outer('render page', 'https://example.com/render?run=4');
  await cc.outer('viewer/app', 'python -m viewer --port 8080');
  await page.locator('.outer').waitFor();
  await page.locator('.margin button', { hasText: 'Comment on the whole thing' }).click();
  await page.locator('.composer textarea').fill('Half written');
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, APP));
  await page.locator(`.review[data-item="${APP}"] .outer`).waitFor();
  assert.equal(await page.locator('.composer').count(), 0);
  assert.equal(await page.locator('.margin button', { hasText: 'Comment on the whole thing' }).count(), 1);
  // the words are kept for this tab: the bar names them, and Show brings them back on the thing they were written on
  await page.locator('.writing-row button', { hasText: 'Show' }).click();
  await until(async () => (await page.locator('.composer textarea').inputValue().catch(() => '')) === 'Half written', 'the words stand where they were written');
  await page.locator('.composer button', { hasText: 'Cancel' }).click();
}));
