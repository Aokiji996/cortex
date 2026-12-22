// Approve all: a folder of a worktree's tree with files waiting has a check beside it; the first
// press arms it ("Approve all 3 files in experiments/freeze"), the second approves them in one
// request; Escape disarms it; a file changed meanwhile refuses all of them, the notice names it, and
// nothing is approved. The confirmation says how many have no check only for the documents the hub's
// gate stands on, those under `openspec/experiments/`: a folder of any other documents says none.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, sideTree, unfoldDirs, until, withPage, type StandIn } from '../harness.ts';
import { chart, cut } from '../fixtures/pictures.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head', tree = sideTree(P, W);
const RUN = 'experiments/freeze';
const DOCS = [doc(W, `${RUN}/plan.md`), doc(W, `${RUN}/t1.md`), doc(W, `${RUN}/runs/r1.md`)] as const;
const PLAIN = [doc(W, 'changes/add-head/proposal.md'), doc(W, 'changes/add-head/design.md')] as const;

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
  for (const item of DOCS.slice(0, 2)) { h.write(P, item, `# ${item}\n`); await cc.review(item); }      // marked, with the check the gate wants
  h.write(P, DOCS[2], '# r1\n');                           // no agent marked it: no check stands on it
  for (const item of PLAIN) h.write(P, item, `# ${item}\n`);      // changed files no agent marked or checked: the gate does not stand on them
  assert.deepEqual(await Promise.all(DOCS.map(async (item) => !!(await h.item(P, item)).check)), [true, true, false]);
});
after(async () => { await closeChrome(); await h.stop(); });

test('arm, Escape, arm again; a file changed meanwhile refuses all and is named; then all approved in one request', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  await page.locator(`.side .proj-branch[data-project="${P}"] .proj-fold`).click();
  await unfoldDirs(page, P, W, 'experiments', 'changes');      // every folder is folded until master unfolds it; kept across the reload below
  const folder = page.locator(`${tree} .ft-folder[data-path="${RUN}"]`), btn = page.locator(`${tree} .ft-approve[data-folder="${RUN}"]`);
  await btn.waitFor({ state: 'attached' });
  assert.equal(await btn.getAttribute('aria-label'), `Approve all 3 files in ${RUN}`);
  await folder.hover();
  await btn.click();
  assert.equal(flat(await btn.textContent()), 'Yes, approve 3 files (1 of them without a check)');
  await page.keyboard.press('Escape');
  await until(async () => (await btn.getAttribute('data-expanded')) === null, 'Escape disarms it');
  // a folder of documents the gate does not stand on counts no missing check, though no agent checked them
  const plain = page.locator(`${tree} .ft-approve[data-folder="changes/add-head"]`);
  await page.locator(`${tree} .ft-folder[data-path="changes/add-head"]`).hover();
  await plain.click();
  assert.equal(flat(await plain.textContent()), 'Yes, approve 2 files');
  await page.keyboard.press('Escape');
  await until(async () => (await plain.getAttribute('data-expanded')) === null, 'Escape disarms it');
  // armed, then a file changes before the second press, while the page has not read it yet (its reads of the items are
  // held): the hub refuses all of them, and names the file
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(/\/v1\/projects\/demo\/items/, async (route) => { await gate; await route.continue(); });
  await folder.hover();
  await btn.click();
  h.write(P, DOCS[0], '# plan, changed\n');
  await page.waitForTimeout(450);
  const posts: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') posts.push(new URL(r.url()).pathname); });
  o.expect.push(/\/approve$/);
  await btn.click();
  await page.locator('.toast', { hasText: `${DOCS[0]}: changed since it was shown` }).waitFor();
  assert.match(flat(await page.locator('.toast').textContent()), /Nothing in experiments\/freeze was approved\./);
  for (const item of DOCS) assert.equal((await h.item(P, item)).state, 'needs_review', `${item} is not approved`);
  release();
  await page.unrouteAll({ behavior: 'wait' });               // the held reads go on to the hub before the routes are taken away
  // the page reads the change; armed anew, the second press approves the three in one request
  await page.reload();
  await page.locator('.app[data-conn="live"]').waitFor();
  await btn.waitFor({ state: 'attached' });
  await folder.hover();
  await btn.click();
  assert.equal(flat(await btn.textContent()), 'Yes, approve 3 files (2 of them without a check)', 'the check of the file that changed stands no more');
  await page.waitForTimeout(450);
  posts.length = 0;
  await btn.click();
  await page.locator('.toast', { hasText: `Approved 3 files in ${RUN}: not sent yet.` }).waitFor();
  assert.deepEqual(posts, [`/v1/projects/${P}/approve`], 'one request');
  for (const item of DOCS) assert.equal((await h.item(P, item)).state, 'approved');
  assert.deepEqual(await Promise.all(DOCS.map(async (item) => (await h.item(P, item)).unchecked)), [true, false, true], 'the hub records which it approved with no check standing');
  await btn.waitFor({ state: 'detached' });
  for (const item of PLAIN) assert.equal((await h.item(P, item)).state, 'needs_review', 'the other folder was not touched');
}));

test('a picture the page cannot draw is approved like any other file, and the confirmation says how many are so', async () => {
  const d = await Hub.start();
  try {
    const FIGS = [doc('figs', 'figs/whole.png'), doc('figs', 'figs/broken.png'), doc('figs', 'figs/note.md')] as const;
    d.project('pics');
    const w = await d.agent('pics', 'figs', 'cx');
    d.write('pics', FIGS[0], chart(0.5));
    d.write('pics', FIGS[1], cut(chart(0.7)));
    d.write('pics', FIGS[2], '# The figures\n');
    for (const item of FIGS) await w.review(item);
    await withPage(d, ['#/inbox'] as const, async (o) => {
      const page = o.page, mine = sideTree('pics', 'figs');
      await page.locator('.side .proj-branch[data-project="pics"] .proj-fold').click();
      await unfoldDirs(page, 'pics', 'figs');
      const btn = page.locator(`${mine} .ft-approve[data-folder="figs"]`);
      await btn.waitFor({ state: 'attached' });
      await page.locator(`${mine} .ft-folder[data-path="figs"]`).hover();
      await btn.click();
      // armed: its two pictures are looked at, and the one cut short is said
      await until(async () => (await btn.getAttribute('data-undrawn')) === '1', 'the pictures were looked at');
      assert.equal(flat(await btn.textContent()), 'Yes, approve 3 files (1 picture could not be drawn)');
      await page.waitForTimeout(450);
      await btn.click();
      await page.locator('.toast', { hasText: 'Approved 3 files in figs: not sent yet.' }).waitFor();
      for (const item of FIGS) assert.equal((await d.item('pics', item))?.state, 'approved', item);
    });
  } finally { await d.stop(); }
});
