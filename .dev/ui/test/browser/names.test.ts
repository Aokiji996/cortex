// A long name is shown whole wherever it stands: a file's, a folder's, a worktree's and a project's name in the side
// menu's tree, in a review's head, in the inbox's rows, on a worktree's card, in the vault's tree and in the Progress
// view. It wraps inside its row, at its joints (`-`, `_`, `/`, before a dot) or, where a part has none, anywhere; no
// ellipsis hides a part of it, the marks beside it keep to its first line, its title keeps the whole path, and
// nothing scrolls sideways.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, unfoldAll, unfoldDirs, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const P = 'depth-estimation-with-a-frozen-encoder-and-many-ablations', W = 'add-the-scale-invariant-head-and-compare-it-26-12-21';
const DIR = 'changes/add-the-scale-invariant-head/specs/the-first-capability-of-many';
const LONG = `${DIR}/2026-12-01_scale-invariant-loss_vs_berhu_loss.results-of-the-first-run.md`;
const SOLID = 'changes/ANameWithNoPlaceToBreakItWhatsoeverSoThatItMustBreakAnywhere.md';
const ITEM = doc(W, LONG);
const NOTE = 'areas/machine-learning/Monocular depth estimation with frozen encoders and what we learned from the ablations of it.md';
const PAGE = '26-12-21-a-progress-page-with-a-very-long-name-of-its-own-that-says-what-it-reports';
const side = `.side .proj-branch[data-project="${P}"]`, wt = `${side} .wt-branch[data-worktree="${W}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.project('progress');
  h.write(P, doc('', 'readme.md'), '# Read me\n');
  cc = await h.agent(P, W, 'cc');
  h.write(P, ITEM, '# The first run\n\nBerHu wins on the far range.\n');
  await cc.review(ITEM);
  h.write(P, doc(W, SOLID), '# No joint\n');
  h.write('progress', `:openspec/progress/${P}/${PAGE}.md`, '# A page\n\nWords.\n');
  h.fake.note(NOTE, '# A note\n\nWords.\n');
  h.fake.note('top.md', '# The top\n');
});
after(async () => { await closeChrome(); await h.stop(); });

/** What a name's box says: whether all of it is drawn (nothing cut, no ellipsis, inside `within`), and on how many
 *  lines. */
const shown = (name: Locator, within: string) => name.evaluate((el, sel) => {
  const cs = getComputedStyle(el), box = el.closest(sel)!.getBoundingClientRect(), r = el.getBoundingClientRect();
  return {
    whole: el.scrollWidth <= el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap' && r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.bottom <= box.bottom + 0.5,
    lines: Math.round((r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight)),
  };
}, within);
/** Where the middle of each part beside a row's name stands, from the row's top. */
const beside = (row: Locator, parts: string) => row.evaluate((el, sel) => {
  const top = el.getBoundingClientRect().top;
  return [...el.querySelectorAll(sel)].map((x) => { const b = x.getBoundingClientRect(); return Math.round((b.top + b.height / 2 - top) * 2) / 2; });
}, parts);
/** Half the height of a row's first line (--fl, tree.css). */
const half = (row: Locator) => row.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--fl')) / 2);
const sideways = (page: Page, sel: string) => page.locator(sel).evaluate((el) => el.scrollWidth > el.clientWidth);

test('the side menu: a long project, worktree, folder and file name wrap inside their rows, whole; the chevron, the mark and the counts keep to the first line; the title holds the path; the menu does not scroll sideways', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'changes');
  await unfoldAll(page, wt);
  const file = page.locator(`${wt} .ft-file[data-path="${LONG}"]`), solid = page.locator(`${wt} .ft-file[data-path="${SOLID}"]`);
  await file.waitFor();
  // the file: several lines, all of it, the text unchanged, broken at its joints
  assert.equal(flat(await file.locator('.nm').textContent()), LONG.slice(LONG.lastIndexOf('/') + 1));
  const name = await shown(file.locator('.nm'), '.ft-file');
  assert.equal(name.whole, true);
  assert.ok(name.lines > 1, 'on more than one line');
  assert.ok(await file.locator('.nm wbr').count() >= 5, 'its joints are marked');
  assert.equal(await file.getAttribute('title'), `${LONG}: needs review`);
  assert.deepEqual(await beside(file, ':scope > .st'), [await half(file)], 'its mark stands in the middle of the first line');
  // a name with no joint breaks anywhere
  const hard = await shown(solid.locator('.nm'), '.ft-file');
  assert.equal(hard.whole, true);
  assert.ok(hard.lines > 1);
  // a folder, the worktree and the project
  const folder = page.locator(`${wt} .ft-folder[data-path="${DIR}"]`);
  assert.equal((await shown(folder.locator('.nm'), '.ft-folder')).whole, true);
  assert.deepEqual(await beside(folder, ':scope > .chev'), [await half(folder)]);
  const row = page.locator(`${wt} .ft-wt`);
  const wtName = await shown(row.locator('.nm'), '.ft-wt');
  assert.equal(wtName.whole, true);
  assert.ok(wtName.lines > 1);
  assert.equal(flat(await row.locator('.nm').textContent()), W);
  assert.deepEqual(await beside(row, ':scope > .ft-fold, :scope > .wt-holder, :scope > .wait, .ft-open > .st'), Array(4).fill(await half(row)), 'the chevron, the branch, the holder and the ring on the first line');
  const proj = page.locator(`${side} .proj-row`);
  const projName = await shown(proj.locator('.proj-open'), '.proj-row');
  assert.equal(projName.whole, true);
  assert.ok(projName.lines > 1);
  assert.equal(flat(await proj.locator('.proj-open').textContent()), P);
  assert.deepEqual(await beside(proj, ':scope > .proj-fold, :scope > .need'), [await half(proj), await half(proj)]);
  assert.equal(await sideways(page, '.side'), false, 'the side menu does not scroll sideways');
  // a row of one line is as high as it was
  assert.ok(await page.locator(`${wt} .ft-code`).evaluate((el) => el.getBoundingClientRect().height === Math.max(parseFloat(getComputedStyle(el).getPropertyValue('--fl')), parseFloat(getComputedStyle(el).minHeight))));
}));

test('the side menu as a drawer in a narrow window: the same names, whole', () => withPage(h, ['#/inbox', { width: 390, height: 800 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.topbar .menu-btn').click();
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'changes');
  await unfoldAll(page, wt);
  const file = page.locator(`${wt} .ft-file[data-path="${LONG}"]`);
  await file.waitFor();
  for (const [sel, within] of [[`${wt} .ft-file[data-path="${LONG}"] .nm`, '.ft-file'], [`${wt} .ft-file[data-path="${SOLID}"] .nm`, '.ft-file'], [`${wt} .ft-wt .nm`, '.ft-wt'], [`${side} .proj-open`, '.proj-row']] as const) {
    assert.equal((await shown(page.locator(sel), within)).whole, true, sel);
  }
  assert.equal(await sideways(page, '.side'), false);
}));

test('a review\'s head: the project, the worktree and the path whole, wrapped; Back on the first line; the head does not scroll sideways', () => withPage(h, [itemAt(P, ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready]').waitFor();
  const head = page.locator('.review .titlerow'), crumb = head.locator('.crumb');
  assert.equal(flat(await crumb.textContent()), `${P}/${W}/${LONG}`);
  assert.equal(await head.locator('.crumb-item').getAttribute('title'), LONG);
  const all = await crumb.evaluate((el) => {
    const box = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const parts = [...el.querySelectorAll<HTMLElement>('.crumb-link, .crumb-dir, .crumb-name')];
    return {
      whole: parts.every((p) => getComputedStyle(p).textOverflow !== 'ellipsis' && [...p.getClientRects()].every((b) => b.left >= box.left - 0.5 && b.right <= box.right + 0.5)),
      lines: Math.round((box.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight)),
    };
  });
  assert.equal(all.whole, true);
  assert.ok(all.lines > 1, 'the crumb wraps');
  assert.deepEqual(await head.evaluate((el) => {
    const top = el.getBoundingClientRect().top, back = el.querySelector('button')!.getBoundingClientRect(), crumb = el.querySelector('.crumb')!, cs = getComputedStyle(crumb);
    return { back: Math.round((back.top + back.height / 2 - top) * 2) / 2, first: parseFloat(cs.paddingTop) + parseFloat(cs.lineHeight) / 2, beside: back.right <= crumb.getBoundingClientRect().left };
  }).then(({ back, first, beside }) => ({ same: back === first, beside })), { same: true, beside: true }, 'Back stands beside the crumb, in the middle of its first line, where it stands in a head of one line');
  assert.equal(await sideways(page, '.review .titlerow'), false);
  assert.ok(await page.locator('.review .titlerow .pill.state').isVisible());
}));

test('the inbox\'s row and the worktree\'s card: the item\'s path and the worktree\'s name whole', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, row = page.locator(`.row[data-item="${ITEM}"]`);
  await row.waitFor();
  assert.equal(flat(await row.locator('.nm').textContent()), LONG);
  assert.equal((await shown(row.locator('.nm'), '.row-main')).whole, true);
  assert.equal((await shown(row.locator('.sub'), '.row-main')).whole, true, 'the line under it too: the project, the worktree, the kind and the time');
  assert.ok(await row.locator('.row-acts').evaluate((el) => el.getBoundingClientRect().right <= el.closest('.row')!.getBoundingClientRect().right), 'Approve stays in the row');
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}`);
  const card = page.locator(`.wt-card[data-worktree="${W}"]`);
  await card.waitFor();
  assert.equal(flat(await card.locator('.wt-card-head .nm').textContent()), W);
  assert.equal((await shown(card.locator('.wt-card-head .nm'), '.wt-card')).whole, true);
  assert.ok(await card.evaluate((el) => [...el.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 0.5)), 'nothing of the card is drawn past its edge');
}));

test('the vault\'s tree and a note\'s head, and the Progress view: a long name whole', () => withPage(h, ['#/vault', { width: 520, height: 800 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.vault-view .vault-tree').waitFor();
  await unfoldAll(page, '.vault-tree');
  const note = page.locator(`.vault-tree .ft-file[data-path="${NOTE}"]`);
  await note.waitFor();
  const name = await shown(note.locator('.nm'), '.ft-file');
  assert.equal(name.whole, true);
  assert.ok(name.lines > 1);
  assert.equal(await note.getAttribute('title'), NOTE);
  assert.equal(await sideways(page, '.vault-tree'), false);
  await note.click();
  const head = page.locator('.vault-file .titlerow');
  await head.locator('.crumb-item').waitFor();
  assert.equal(flat(await head.locator('.crumb-item').textContent()), NOTE);
  assert.ok(await head.locator('.crumb-item').evaluate((el) => getComputedStyle(el).textOverflow !== 'ellipsis' && el.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(el).lineHeight) && [...el.getClientRects()].every((b) => b.right <= el.closest('.titlerow')!.getBoundingClientRect().right)), 'the note\'s path wraps in its head');
  assert.equal(await sideways(page, '.vault-file .titlerow'), false);
  await page.evaluate(() => { location.hash = '#/progress'; });
  const listed = page.locator(`.ft-file[data-path$="${PAGE}.md"]`);
  await listed.waitFor();
  assert.equal(flat(await listed.locator('.nm').textContent()), PAGE);
  assert.equal((await shown(listed.locator('.nm'), '.ft-file')).whole, true);
  await listed.click();
  const at = page.locator('.progress-page .titlerow .crumb-item');
  await at.waitFor();
  assert.equal(flat(await at.textContent()), `${P} · ${PAGE}`);
  assert.ok(await at.evaluate((el) => getComputedStyle(el).textOverflow !== 'ellipsis' && [...el.getClientRects()].every((b) => b.right <= el.closest('.titlerow')!.getBoundingClientRect().right)));
  assert.equal(await sideways(page, '.progress-page .titlerow'), false);
}));
