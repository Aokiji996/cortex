// The order of a tree and its folders that are pages. Under a project its worktrees stand by name,
// then its merged docs. At the top of an `openspec` folder changes/ comes first, then specs/, then
// ideas/, then the other folders by name; the folders of evidence (experiments/, findings/,
// records/) and archive/ come last where they stand. In a folder the file named like it comes first,
// then proposal.md or idea.md, design.md and tasks.md, then the others by name with numbers in
// order. A module of specs/ is a page row with the book icon: the chevron unfolds and folds it and
// goes nowhere, the icon and the name open the module's own doc, or its first file, and its folder
// stands unfolded while that doc is shown; it counts the files waiting in it. Every other folder,
// a change's too, is a plain folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, sideTree, unfoldDirs, unfoldIn, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head', CH = 'changes/add-head';
const side = `.side .proj-branch[data-project="${P}"]`, tree = sideTree(P, W), merged = sideTree(P, '');
const hashOf = (url: string) => new URL(url).hash;
/** The folders of a tree at one depth whose path starts with `under`, in the order they stand. */
const foldersAt = (page: Page, within: string, depth: number, under = '') => page.locator(`${within} .ft-folder[data-path]`).evaluateAll((els, [d, u]) => els
  .filter((x) => (x.getAttribute('style') ?? '').replace(/\s/g, '').includes(`--d:${d}`) && (x.getAttribute('data-path') ?? '').startsWith(u as string))
  .map((x) => x.getAttribute('data-path')), [depth, under] as const);
/** The files of one folder of a tree, by their names, in the order they stand. */
const filesIn = (page: Page, within: string, folder: string) => page.locator(`${within} .ft-file`).evaluateAll((els, f) => els
  .map((x) => x.getAttribute('data-path') ?? '').filter((p) => p.startsWith(`${f}/`) && !p.slice(f.length + 1).includes('/')).map((p) => p.slice(f.length + 1)), folder);

before(async () => {
  h = await Hub.start();
  h.project(P);
  // what is merged; the worktrees start from it
  h.write(P, doc('', 'specs/data/data.md'), '# Data\n\nThe splits.\n');
  h.write(P, doc('', 'specs/data/schema.md'), '# Schema\n');
  h.write(P, doc('', 'specs/depth-model/heads.md'), '# Heads\n');
  h.write(P, doc('', 'specs/depth-model/losses.md'), '# Losses\n');
  h.write(P, doc('', 'notes/a.md'), '# A\n');
  h.write(P, doc('', 'paper/outline.md'), '# Outline\n');
  h.write(P, doc('', 'ideas/fisheye/a-sketch.md'), '# A sketch\n');
  h.write(P, doc('', 'ideas/fisheye/idea.md'), '# Fisheye\n');
  h.write(P, doc('', 'experiments/2026-11-run/record.md'), '# A settled record\n');
  h.write(P, doc('', 'changes/archive/2026-10-old/proposal.md'), '# Old\n');
  await h.agent(P, 'tune-loss', 'cx');
  cc = await h.agent(P, W, 'cc');
  for (const f of ['10-notes.md', '02-notes.md', 'tasks.md', 'design.md', 'proposal.md', 'add-head.md', 'specs/data/spec.md', 'records/r1.md', 'findings/f1.md', 'experiments/e1.md']) h.write(P, doc(W, `${CH}/${f}`), `# ${f}\n`);
  for (const p of ['specs/data/schema.md', 'specs/depth-model/heads.md', 'specs/depth-model/losses.md']) { h.write(P, doc(W, p), `# ${p}, changed\n`); await cc.review(doc(W, p)); }
});
after(async () => { await closeChrome(); await h.stop(); });

test('the worktrees by name, then the merged docs; changes/, specs/, ideas/ first, evidence and archive/ last; a folder\'s files in reading order', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'changes', CH, 'ideas', 'ideas/fisheye');
  assert.deepEqual(await page.locator(`${side} .tree-group > *`).evaluateAll((els) => els.map((x) => (x.classList.contains('docs-branch') ? 'docs' : x.getAttribute('data-worktree')))), [W, 'tune-loss', 'docs']);
  assert.deepEqual(await foldersAt(page, tree, 1), ['changes', 'specs', 'ideas', 'notes', 'paper', 'experiments'], 'changes, specs, ideas, the others by name, then the settled records');
  assert.deepEqual(await foldersAt(page, tree, 2, 'changes/'), [CH, 'changes/archive'], 'what was archived comes after the changes at work');
  assert.deepEqual(await foldersAt(page, tree, 3, `${CH}/`), [`${CH}/specs`, `${CH}/experiments`, `${CH}/findings`, `${CH}/records`], 'a change\'s evidence comes after its work');
  assert.deepEqual(await filesIn(page, tree, CH), ['add-head.md', 'proposal.md', 'design.md', 'tasks.md', '02-notes.md', '10-notes.md']);
  assert.deepEqual(await filesIn(page, tree, 'ideas/fisheye'), ['idea.md', 'a-sketch.md']);
  // the merged docs stand in the same order, in the side menu and, in a narrow window, on the project's page
  await unfoldDirs(page, P, '', 'changes');
  assert.deepEqual(await foldersAt(page, merged, 1), ['changes', 'specs', 'ideas', 'notes', 'paper', 'experiments']);
  assert.deepEqual(await foldersAt(page, merged, 2, 'changes/'), ['changes/archive'], 'the worktree\'s change is not merged');
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto(`${h.url}/#/p/${P}`);
  await page.locator(`.view[aria-label="Project ${P}"] .pv-tree .ft-folder[data-path="specs"]`).waitFor();
  assert.deepEqual(await foldersAt(page, '.pv-tree', 0), ['changes', 'specs', 'ideas', 'notes', 'paper', 'experiments']);
}));

test('a module of specs/: the chevron only unfolds and folds; the name opens the module\'s own doc with its folder unfolded; it counts what waits in it', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, DATA = doc(W, 'specs/data/data.md'), dataMd = page.locator(`${tree} .ft-file[data-path="specs/data/data.md"]`);
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'specs');
  const data = page.locator(`${tree} .ft-page[data-spec="data"]`), model = page.locator(`${tree} .ft-page[data-spec="depth-model"]`);
  await model.waitFor();
  assert.equal(await data.getAttribute('data-path'), 'specs/data');
  assert.equal(await data.locator('.ft-open .st svg.ic').count(), 1, 'the book icon');
  assert.equal(flat(await data.locator('.nm').textContent()), 'data');
  assert.equal(await data.locator('.ft-open').getAttribute('title'), 'The spec data: specs/data/data.md · 1 file waits for you');
  assert.equal(await data.locator('.ft-fold').getAttribute('aria-expanded'), 'false', 'folded until master unfolds it');
  assert.equal(flat(await data.locator('.wait').textContent()), '1', 'folded, it counts the file waiting in it');
  assert.equal(flat(await model.locator('.wait').textContent()), '2');
  // the chevron unfolds and folds, and goes nowhere
  await data.locator('.ft-fold').click();
  await dataMd.waitFor();
  await data.locator('.ft-fold').click();
  await dataMd.waitFor({ state: 'detached' });
  assert.equal(await data.locator('.ft-fold').getAttribute('aria-expanded'), 'false');
  assert.equal(hashOf(page.url()), '#/inbox', 'the chevron opens nothing');
  // the name opens the module's own doc, whose folder stands unfolded while it is shown; the row is the current one
  await data.locator('.ft-open').click();
  await page.locator(`.review[data-item="${DATA}"] .doc-body h1`, { hasText: 'Data' }).waitFor();
  assert.equal(hashOf(page.url()), itemAt(P, DATA));
  await dataMd.waitFor();
  assert.equal(await data.getAttribute('aria-current'), 'true');
  assert.equal(await data.locator('.ft-fold').getAttribute('aria-expanded'), 'true', 'the module of the doc shown is unfolded');
  assert.equal(await model.locator('.ft-fold').getAttribute('aria-expanded'), 'false', 'the other module stays folded');
  await data.locator('.ft-fold').click();
  await dataMd.waitFor({ state: 'detached' });
  assert.equal(hashOf(page.url()), itemAt(P, DATA), 'folded while its doc stays shown');
  await data.locator('.ft-open').click();                  // a press on the row of the doc shown unfolds it again
  await dataMd.waitFor();
  // the other module's chevron unfolds it and opens nothing
  await model.locator('.ft-fold').click();
  assert.equal(await model.locator('.ft-fold').getAttribute('aria-expanded'), 'true');
  await page.locator(`.review[data-item="${DATA}"]`).waitFor();
  await model.locator('.ft-fold').click();
  assert.equal(await model.locator('.ft-fold').getAttribute('aria-expanded'), 'false');
  // a module with no doc of its own name opens its first file, here one in review
  await model.locator('.ft-open').click();
  await page.locator(`.review[data-ready][data-item="${doc(W, 'specs/depth-model/heads.md')}"]`).waitFor();
  assert.equal(await model.locator('.ft-fold').getAttribute('aria-expanded'), 'true', 'opened and unfolded');
  assert.equal(await model.getAttribute('aria-current'), 'true');
  assert.equal(await data.getAttribute('aria-current'), null);
  assert.equal(await data.locator('.ft-fold').getAttribute('aria-expanded'), 'true', 'the module left stays unfolded');
  // specs/ itself, a change's folder, a change's own specs and an idea's folder stay plain folders
  await unfoldIn(page, tree, 'changes', CH, `${CH}/specs`, 'ideas');
  for (const p of ['specs', CH, `${CH}/specs/data`, 'ideas/fisheye']) {
    assert.deepEqual(await page.locator(`${tree} .ft-folder[data-path="${p}"]`).evaluate((el) => [el.tagName, el.classList.contains('ft-page')]), ['BUTTON', false], `${p}/ is a folder like any other`);
  }
}));

test('the merged docs\' modules of specs/ are pages too: the name opens the merged doc, read only, and nothing waits in it', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, DATA = doc('', 'specs/data/data.md');
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, '', 'specs');
  const data = page.locator(`${merged} .ft-page[data-spec="data"]`);
  await data.waitFor();
  assert.equal(await data.locator('.wait').count(), 0);
  assert.equal(await data.locator('.ft-open').getAttribute('title'), 'The spec data: specs/data/data.md');
  await data.locator('.ft-open').click();
  await page.locator(`.review[data-ro][data-item="${DATA}"] .doc-body h1`, { hasText: 'Data' }).waitFor();
  assert.equal(hashOf(page.url()), itemAt(P, DATA));
  assert.equal(await data.getAttribute('aria-current'), 'true');
  assert.equal(await data.locator('.ft-fold').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator(`${tree} .ft-wt .ft-fold`).getAttribute('aria-expanded'), 'false', 'the worktree that holds the same path stays folded');
}));
