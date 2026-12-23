// What an item says (contract, "Which items are reviewed"): a changed file of a worktree waits though
// no agent marked it, and says "No agent marked it: the file changed" (an inbox row leaves "by" out);
// a doc master never approved is compared with what is merged ("1 change since the merge base"); a
// new one is shown whole ("New file"); approved, then edited, it comes back "Changed since you
// approved it", compared with what master approved. A file that is as merged does not wait.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'demo', W = 'add-head';
const OLD = doc(W, 'specs/head/spec.md'), NEW = doc(W, 'changes/add-head/proposal.md'), KEPT = doc(W, 'specs/kept/spec.md');
const LOG = doc(W, 'changes/add-head/run.log'), TEX = doc(W, 'changes/add-head/note.tex');

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc('', 'specs/kept/spec.md'), '# Kept\n\nAs it was.\n');      // merged before the worktree starts: it holds the file unchanged
  h.write(P, OLD, '# Old\n\nThe first words.\n\nA paragraph no agent marked.\n');
  h.fake.baseline(P, OLD, '# Old\n\nThe first words.\n');
  h.write(P, NEW, '# New\n\nWritten after the merge base.\n');
  h.write(P, LOG, 'epoch 1  absrel 0.12\n');
  h.write(P, TEX, '\\section{Note}\nNew.\n');
  assert.equal((await h.item(P, OLD)).baseline, true);
  assert.equal((await h.item(P, NEW)).baseline, false);
  assert.equal(await h.item(P, KEPT), undefined, 'a file that is as merged does not wait');
});
after(async () => { await closeChrome(); await h.stop(); });

test('an edit no agent marked: "No agent marked it", compared with what is merged; the inbox row names no agent', () => withPage(h, [''] as const, async (o) => {
  const page = o.page, row = page.locator(`.row[data-item="${OLD}"]`);
  await row.waitFor();
  const sub = flat(await row.locator('.sub').textContent());
  assert.match(sub, /^demo · add-head · Markdown · no agent marked it · /);
  assert.ok(!/\bby\b/.test(sub), `no empty "by": ${sub}`);
  assert.equal(await page.locator(`.row[data-item="${KEPT}"]`).count(), 0, 'the unchanged file is in no list');
  await page.goto(`${h.url}/${itemAt(P, OLD)}`);
  await page.locator('.review[data-ready]').waitFor();
  assert.match(flat(await page.locator('.review .rv-meta').textContent()), /^Markdown · No agent marked it: the file changed · /);
  const box = page.locator('.review .diffbox[data-state="changed"]');
  await box.waitFor();
  assert.equal(flat(await box.locator('.dfn').textContent()), '1 change since the merge base');
  await page.locator('.review .doc-body [data-df="added"]').first().waitFor();
  assert.match(flat(await page.locator('.review .doc-body').textContent()), /A paragraph no agent marked\./);
}));

test('a doc written after the merge base is new: shown whole, "New file"', () => withPage(h, [itemAt(P, NEW)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const box = page.locator('.review .diffbox[data-state="first"][data-new]');
  await box.waitFor();
  assert.equal(flat(await box.textContent()), 'New file');
  assert.equal(await page.locator('.review ins.df, .review del.df-x, .review [data-df]').count(), 0);
  assert.match(flat(await page.locator('.review .doc-body').textContent()), /Written after the merge base\./);
}));

for (const [what, item] of [['a text', LOG], ['a LaTeX source', TEX]] as const) test(`${what} written after the merge base says "New file" too, and not that nothing changed`, () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  o.expect.push(/compiled=1/);                           // no PDF was built beside the source: the hub answers 404
  await page.goto(`${h.url}/${itemAt(P, item)}`);
  await page.locator('.review[data-ready]').waitFor();
  const box = page.locator('.review .diffbox');
  await until(async () => flat(await box.textContent()) === 'New file', 'the head says it is new');
  assert.equal(await box.getAttribute('data-state'), 'first');
  assert.equal(await page.locator('.review ins.df, .review del.df-x, .review [data-df]').count(), 0);
}));

test('approved, then edited: it waits again, "Changed since you approved it", compared with what was approved', () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  await h.http('POST', `/v1/projects/${P}/approve`, { item: NEW, hash: await h.hash(P, NEW) });
  await h.http('POST', `/v1/projects/${P}/send`, {});
  await page.locator(`.row[data-item="${NEW}"]`).waitFor({ state: 'detached' });      // approved: it left the inbox
  h.write(P, NEW, '# New\n\nWritten after the merge base, and again.\n');
  const it = await h.item(P, NEW);
  assert.deepEqual([it.state, it.last, it.by], ['needs_review', 'approved', ''], 'the edit waits again, marked by no agent');
  assert.match(flat(await page.locator(`.row[data-item="${NEW}"] .sub`).textContent()), /^demo · add-head · Markdown · no agent marked it · Changed since you approved it · /);
  await page.goto(`${h.url}/${itemAt(P, NEW)}`);
  await page.locator('.review[data-ready]').waitFor();
  assert.equal(flat(await page.locator('.review .pill.fact[data-fact="changed"]').textContent()), 'Changed since you approved it');
  const box = page.locator('.review .diffbox[data-state="changed"]');
  await box.waitFor();
  assert.equal(flat(await box.locator('.dfn').textContent()), '1 change since your approval');
  assert.match(flat(await page.locator('.review .doc-body [data-df="changed"]').textContent()), /and again/);
  const row = page.locator(`${sideTree(P, W)} .ft-file[data-path="changes/add-head/proposal.md"]`);
  await row.waitFor();
  assert.match((await row.getAttribute('title')) ?? '', /Changed since you approved it/);
}));
