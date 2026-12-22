// The trees of a worktree and of what is merged (contract, `GET …/tree?worktree=`, `GET …/doc`,
// "Evidence takes no decision"). A worktree's page lists the worktree's own `openspec` folder under
// "Its docs", read with `tree?worktree=<name>`: its files in review with their marks, the files it
// started from with none, and its evidence, which the tree's answer names (`evidence: true`), with
// the book and in no count. Evidence opens from there through `doc`; master's comment on it is sent,
// makes an item in state `evidence` that waits for no one, and stands in the page's "Evidence" list.
// The project's page shows the merged docs (`tree` with no worktree) in a narrow window: its files
// open read only, evidence too, with nothing to decide and nothing to comment on, so no item is made
// of them. A file a worktree holds and the merged docs do not stands in that worktree's tree alone.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, sideTree, unfoldAll, unfoldIn, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head', OTHER = 'tune-loss', CH = 'changes/add-head';
const PROPOSAL = doc(W, `${CH}/proposal.md`), RUN = `${CH}/findings/run.md`, E = doc(W, RUN);
const SPEC = 'specs/depth/spec.md', NOTES = 'ideas/fisheye/notes.md';
const own = `.wt-view[data-worktree="${W}"] .wt-tree`;
const rowsOf = (page: Page, within: string) => page.locator(`${within} .ft-row`).evaluateAll((els) => els.map((x) => (
  x.classList.contains('ft-code') ? `vscode:${x.getAttribute('data-worktree')}` : (x.getAttribute('data-path') ?? '') + (x.classList.contains('ft-folder') ? '/' : ''))));
const marksOf = (page: Page, within: string) => page.locator(`${within} .ft-file`).evaluateAll((els) => Object.fromEntries(els.map((x) => [x.getAttribute('data-path'), x.getAttribute('data-mark')])));
/** What the page asks the hub for from now on: each request's path and query. */
const asked = (page: Page): string[] => {
  const seen: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); seen.push(u.pathname + u.search); });
  return seen;
};
const paths = async (worktree: string): Promise<string[]> => (await h.http('GET', `/v1/projects/${P}/tree${worktree ? `?worktree=${worktree}` : ''}`)).files.map((f: { path: string }) => f.path);

before(async () => {
  h = await Hub.start();
  h.project(P);
  // what is merged; the worktrees start from it
  h.write(P, doc('', SPEC), '# Depth spec\n\nIndoor depth.\n');
  h.write(P, doc('', 'ideas/fisheye/idea.md'), '# Fisheye\n');
  h.write(P, doc('', NOTES), '# Notes on the idea\n\nA lens model first.\n');
  cc = await h.agent(P, W, 'cc');
  h.write(P, PROPOSAL, '# Add a head\n');
  await cc.review(PROPOSAL);
  h.write(P, E, '# Run 12\n\nThe indoor error fell by a third.\n');
  h.write(P, doc(W, `${CH}/experiments/e1.md`), '# Experiment 1\n');
  await h.agent(P, OTHER, 'cx');
  h.write(P, doc(OTHER, 'changes/tune-loss/proposal.md'), '# Tune the loss\n');
});
after(async () => { await closeChrome(); await h.stop(); });

test('a worktree\'s page lists its own tree under "Its docs": its files in review marked, its evidence with the book and in no count, what it started from unmarked', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, seen = asked(page);
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/w/${W}`);
  await page.locator(`${own} .ft-row`).first().waitFor();
  assert.equal(await page.locator(own).getAttribute('aria-label'), 'Its docs');
  assert.equal(flat(await page.locator(`${own} .list-head`).textContent()), 'Its docs');
  assert.ok(seen.includes(`/v1/projects/${P}/tree?worktree=${W}`), 'the worktree\'s own tree is asked for');
  assert.ok(!seen.some((u) => u.includes(`tree?worktree=${OTHER}`)), 'and no other worktree\'s');
  // the hub's answer names the evidence; the page lists every file of it, in the tree's order, then the worktree's code row
  const tree = await h.http('GET', `/v1/projects/${P}/tree?worktree=${W}`);
  assert.deepEqual(tree.files.filter((f: { evidence?: boolean }) => f.evidence).map((f: { path: string }) => f.path), [`${CH}/experiments/e1.md`, RUN, NOTES]);
  await unfoldAll(page, own);
  assert.deepEqual(await rowsOf(page, own), ['changes/', `${CH}/`, `${CH}/proposal.md`, `${CH}/experiments/`, `${CH}/experiments/e1.md`, `${CH}/findings/`, RUN,
    'specs/', 'specs/depth/', SPEC, 'ideas/', 'ideas/fisheye/', 'ideas/fisheye/idea.md', NOTES, `vscode:${W}`]);
  assert.deepEqual(await marksOf(page, own), { [`${CH}/proposal.md`]: 'review', [`${CH}/experiments/e1.md`]: 'evidence', [RUN]: 'evidence', [SPEC]: 'none', 'ideas/fisheye/idea.md': 'none', [NOTES]: 'evidence' });
  const run = page.locator(`${own} .ft-file[data-path="${RUN}"]`);
  assert.equal(await run.locator('.st-evidence').count(), 1);
  assert.equal(await run.getAttribute('title'), `${RUN}: evidence: read, not decided on`);
  assert.equal(await run.getAttribute('href'), itemAt(P, E));
  // evidence is in no count, and no folder of it offers Approve all
  assert.equal(flat(await page.locator(`${own} .ft-folder[data-path="changes"] .wait`).textContent()), '1', 'the proposal alone waits');
  assert.equal(await page.locator(`${own} .ft-folder[data-path="${CH}/findings"] .wait, ${own} .ft-folder[data-path="${CH}/experiments"] .wait`).count(), 0);
  assert.deepEqual(await page.locator(`${own} .ft-approve`).evaluateAll((els) => els.map((x) => x.getAttribute('data-folder'))), ['changes', CH]);
  assert.equal(await page.locator(`${own} .ft-approve[data-folder="${CH}"]`).getAttribute('aria-label'), `Approve all 1 file in ${CH}`);
  assert.equal(await h.item(P, E), undefined, 'the hub holds no item of evidence nobody commented on');
}));

test('evidence opens from the worktree\'s tree through doc; master\'s comment on it is sent, makes an evidence item, and stands in the page\'s Evidence list', () => withPage(h, [`#/p/${P}/w/${W}`] as const, async (o) => {
  const page = o.page, view = page.locator(`.wt-view[data-worktree="${W}"]`);
  await unfoldIn(page, own, 'changes', CH, `${CH}/findings`);
  assert.equal(await view.locator('[data-group="evidence"]').count(), 0, 'no Evidence list while no evidence was commented on');
  const seen = asked(page);
  await page.locator(`${own} .ft-file[data-path="${RUN}"]`).click();
  await page.locator(`.review[data-ready][data-item="${E}"] .doc-body h1`, { hasText: 'Run 12' }).waitFor();
  assert.ok(seen.includes(`/v1/projects/${P}/doc?path=${encodeURIComponent(RUN)}&worktree=${W}`), 'read through doc, with its worktree');
  assert.ok(!seen.some((u) => u.startsWith(`/v1/projects/${P}/file?`)), 'not through file: it is no item');
  // master comments on it, and sends
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Which split is this?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.margin .cmt[data-draft]').waitFor();
  assert.equal(await h.item(P, E), undefined, 'nothing reaches the hub before the Send');
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 comment.` }).waitFor();
  const made = await until(async () => { const it = await h.item(P, E); return it?.state === 'evidence' ? it : null; }, 'the hub made an evidence item');
  assert.deepEqual([made.worktree, made.kind, made.comments.map((c: { text: string }) => c.text)], [W, 'markdown', ['Which split is this?']]);
  // it waits for no one: the inbox holds the two worktrees' proposals as before, and the worktree's count its own alone
  assert.deepEqual((await h.inbox()).map((e) => e.item?.item), [PROPOSAL, doc(OTHER, 'changes/tune-loss/proposal.md')]);
  assert.equal((await h.worktrees(P)).find((w) => w.name === W).waits, 1);
  // the worktree's page lists it under Evidence, with nothing to decide; its row of the tree keeps the book
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/w/${W}`);
  const list = view.locator('[data-group="evidence"]');
  await list.locator(`.row[data-item="${E}"]`).waitFor();
  assert.equal(flat(await list.locator('.list-head').textContent()), 'Evidence · 1');
  assert.equal(await list.locator(`.row[data-item="${E}"]`).getAttribute('data-state'), 'evidence');
  assert.equal(flat(await list.locator(`.row[data-item="${E}"] .nm`).textContent()), RUN);
  assert.equal(await list.locator('button').count(), 0, 'no Approve, no Reject');
  assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 1');
  assert.equal(await page.locator(`${own} .ft-file[data-path="${RUN}"]`).getAttribute('data-mark'), 'evidence');
  assert.equal(await page.locator(`${own} .ft-folder[data-path="${CH}/findings"] .wait`).count(), 0, 'still in no count');
  // the comment goes to the worktree's holder
  await view.locator('.wt-unread-line').waitFor();
  assert.deepEqual((await cc.read()).comments.map((c: { item: string; comments: { text: string }[] }) => [c.item, c.comments.map((x) => x.text)]), [[E, ['Which split is this?']]]);
  await view.locator('.wt-unread-line').waitFor({ state: 'detached' });
}));

test('the project\'s page shows the merged docs in a narrow window: the merged tree, whose files open read only, evidence too, with nothing to decide or comment on', () => withPage(h, ['#/inbox', { width: 800, height: 900 }] as const, async (o) => {
  const page = o.page, docs = '.view .pv-tree', seen = asked(page), before = (await h.items(P)).map((x) => x.item);
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}`);
  await page.locator(`${docs} .ft-row`).first().waitFor();
  assert.equal(await page.locator(docs).getAttribute('aria-label'), 'Merged docs');
  assert.equal(flat(await page.locator(`${docs} .list-head`).textContent()), 'Merged docs');
  assert.ok(seen.includes(`/v1/projects/${P}/tree`), 'the merged tree is asked for with no worktree');
  await unfoldAll(page, docs);
  assert.deepEqual(await rowsOf(page, docs), ['specs/', 'specs/depth/', SPEC, 'ideas/', 'ideas/fisheye/', 'ideas/fisheye/idea.md', NOTES], 'what is merged: no worktree\'s change, no code row');
  assert.deepEqual(await marksOf(page, docs), { [SPEC]: 'none', 'ideas/fisheye/idea.md': 'none', [NOTES]: 'evidence' });
  assert.equal(await page.locator(`${docs} .wait, ${docs} .ft-approve, ${docs} .ft-send`).count(), 0);
  // a merged file opens read only, named with nothing before the colon
  const M = doc('', SPEC);
  await page.locator(`${docs} .ft-file[data-path="${SPEC}"]`).click();
  const view = page.locator(`.review[data-ro][data-item="${M}"]`);
  await view.locator('.doc-body h1', { hasText: 'Depth spec' }).waitFor();
  assert.equal(new URL(page.url()).hash, `#/p/${P}/i/${encodeURIComponent(`:openspec/${SPEC}`)}`);
  assert.ok(seen.includes(`/v1/projects/${P}/doc?path=${encodeURIComponent(SPEC)}`), 'read through doc, with no worktree');
  assert.equal(flat(await view.locator('.crumb .crumb-wt[data-merged]').textContent()), 'merged');
  assert.equal(flat(await view.locator('.titlerow .pill.state').textContent()), 'Not in review');
  assert.equal(await view.locator('[data-act]').count(), 0, 'no Approve, no Reject');
  assert.equal(await page.locator('.margin, .margin-btn').count(), 0, 'no comments');
  // merged evidence is read only as well: no comment can be written on it, so no item is made of it
  await page.goBack();
  await page.locator(`${docs} .ft-file[data-path="${NOTES}"]`).click();
  const ev = page.locator(`.review[data-ro][data-item="${doc('', NOTES)}"]`);
  await ev.locator('.doc-body h1', { hasText: 'Notes on the idea' }).waitFor();
  assert.equal(await ev.locator('[data-act]').count(), 0);
  assert.equal(await page.locator('.margin, .margin-btn').count(), 0);
  await selectWords(page, '.review .doc-body', 'lens', 'model');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.sel-menu').count(), 0, 'selecting words offers nothing');
  assert.ok(!seen.some((u) => /\/(send|comments|approve)$/.test(u)));
  assert.deepEqual((await h.items(P)).map((x) => x.item), before, 'the hub\'s items are as they were');
}));

test('a file a worktree holds and the merged docs do not stands in that worktree\'s tree alone', () => withPage(h, [`#/p/${P}/w/${OTHER}`] as const, async (o) => {
  const page = o.page, mine = `.wt-view[data-worktree="${OTHER}"] .wt-tree`, path = `${CH}/proposal.md`;
  assert.deepEqual([(await paths(W)).includes(path), (await paths(OTHER)).includes(path), (await paths('')).includes(path)], [true, false, false]);
  // another worktree's page: its own change, not this one
  await unfoldAll(page, mine);
  assert.deepEqual((await rowsOf(page, mine)).filter((r) => r.startsWith('changes/')), ['changes/', 'changes/tune-loss/', 'changes/tune-loss/proposal.md']);
  // the merged docs, in the side menu: no changes/ at all
  await unfoldAll(page, sideTree(P, ''));
  assert.deepEqual((await rowsOf(page, sideTree(P, ''))).filter((r) => r.startsWith('changes')), []);
  // its own worktree's page lists it
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/w/${W}`);
  await unfoldIn(page, own, 'changes', CH);
  assert.equal(await page.locator(`${own} .ft-file[data-path="${path}"]`).getAttribute('href'), itemAt(P, PROPOSAL));
  // by the merged docs' name it is not there
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, doc('', path)));
  await page.locator('.empty h1', { hasText: 'Not there' }).waitFor();
  assert.equal(flat(await page.locator('.empty p').first().textContent()), `${path} of ${P} is neither in review nor a file of the merged docs.`);
}));
