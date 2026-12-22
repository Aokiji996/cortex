// The trees of the side menu: a project unfolds into its worktrees (each a row with its holder's
// type and what waits, unfolding into the tree of its `openspec` folder: the files with their marks,
// evidence with the book, and after them its one code row with the VS Code icon) and its merged docs
// (a tree to read, with no mark and no code row), and the legend; what the hub does not list never
// shows. Every row that folds stands folded until master unfolds it; what he unfolded stays unfolded
// and what he folded again stays folded, kept in this browser over a reload; the rows down to the
// open file stand unfolded and stay so when master goes on, kept as well; the record of folded
// folders an earlier page kept unfolds nothing and is dropped. Any file of a tree opens, one that is
// not in review read only; the trees and the open file follow the disk and the review; a narrow
// window shows the merged docs' tree in the project's view.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, sideTree, unfoldAll, unfoldDirs, unfoldIn, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf, PNG, SAMPLE_TEX } from '../sample.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'add-head';
const CH = 'changes/add-head', ENC = `${CH}/specs/encoder`, RUN = `${CH}/experiments/2026-12-07_1410-freeze-5.md`;
const PROPOSAL = doc(W, `${CH}/proposal.md`), DESIGN = doc(W, `${CH}/design.md`), ENC_SPEC = doc(W, `${ENC}/spec.md`);
const SPEC = 'specs/depth/spec.md', SPEC_TEXT = '# Depth spec\n\nIndoor depth.\n\n![loss curve](figures/loss.png)\n';
const side = `.side .proj-branch[data-project="${P}"]`, tree = sideTree(P, W), merged = sideTree(P, '');
/** The rows under the project, in order: a worktree's row, a folder (`…/`), a file, a code row, the merged docs' row. */
const rows = (page: Page, within = side) => page.locator(`${within} .ft-row`).evaluateAll((els) => els.map((x) => (
  x.classList.contains('ft-wt') ? `wt:${x.getAttribute('data-worktree')}` : x.classList.contains('ft-code') ? `vscode:${x.getAttribute('data-worktree')}`
    : x.classList.contains('ft-docs') ? 'docs/' : (x.getAttribute('data-path') ?? '') + (x.classList.contains('ft-folder') ? '/' : ''))));

before(async () => {
  h = await Hub.start();
  h.project(P);
  // what is merged; the worktree starts from it, so these files of it are not in review
  h.write(P, doc('', SPEC), SPEC_TEXT);
  h.write(P, doc('', 'specs/depth/figures/loss.png'), PNG);
  h.write(P, doc('', 'paper/main.tex'), SAMPLE_TEX);
  h.write(P, doc('', 'paper/main.pdf'), pdfOf([['Main', 'We train a depth network on the indoor split']]));      // built after the source
  h.write(P, doc('', 'paper/main.aux'), 'aux\n');
  h.write(P, doc('', 'paper/review_pages/p-1.png'), PNG);
  h.write(P, doc('', '.obsidian/workspace.md'), '# hidden\n');
  cc = await h.agent(P, W, 'cc');
  h.write(P, PROPOSAL, '# Proposal\n\nTwo losses.\n');
  await cc.review(PROPOSAL);
  h.write(P, DESIGN, '# Design\n');
  await cc.review(DESIGN);
  await h.http('POST', `/v1/projects/${P}/approve`, { item: DESIGN, hash: await h.hash(P, DESIGN) });
  h.write(P, ENC_SPEC, '# Encoder\n');
  await cc.review(ENC_SPEC);
  await h.http('POST', `/v1/projects/${P}/comments`, { item: ENC_SPEC, hash: await h.hash(P, ENC_SPEC), text: 'Which weights?' });      // a Send: the approval goes with it
  h.write(P, doc(W, RUN), '# Freeze 5\n');
  for (const f of ['src/train.py', 'src/loss.py']) { h.write(P, `${W}:${f}`, `# ${f}\n`); await cc.review(f); }
});
after(async () => { await closeChrome(); await h.stop(); });

// Every plain file the hub's tree lists of the worktree (pictures too), no hidden one and no LaTeX build file.
const TREE = [`wt:${W}`, 'changes/', `${CH}/`, `${CH}/proposal.md`, `${CH}/design.md`, `${CH}/specs/`, `${ENC}/`, `${ENC}/spec.md`, `${CH}/experiments/`, RUN,
  'specs/', 'specs/depth/', SPEC, 'specs/depth/figures/', 'specs/depth/figures/loss.png',
  'paper/', 'paper/main.pdf', 'paper/main.tex', 'paper/review_pages/', 'paper/review_pages/p-1.png', `vscode:${W}`];
const MERGED = ['docs/', 'specs/', 'specs/depth/', SPEC, 'specs/depth/figures/', 'specs/depth/figures/loss.png',
  'paper/', 'paper/main.pdf', 'paper/main.tex', 'paper/review_pages/', 'paper/review_pages/p-1.png'];

/** Whether a plain folder's row of the worktree's tree says it is unfolded. */
const expanded = (page: Page, path: string) => page.locator(`${tree} button.ft-folder[data-path="${path}"]`).getAttribute('aria-expanded');
/** What this browser keeps of the page's settings. */
const keptPrefs = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('hub-ui') ?? '{}') as { dirs?: Record<string, true>; folded?: unknown; open?: Record<string, true> });
/** The key this browser keeps an unfolded row by: a folder of the worktree's tree, or with no path the worktree's own row. */
const key = (path = '') => `${P}\u001f${W}\u001f${path}`;

test('a project unfolds into its worktrees and its merged docs, every row folded; unfolded: the order, the marks, the code row, and nothing the hub leaves out', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, wt = page.locator(`${tree} .ft-wt`);
  assert.equal(await page.locator(`${side} .tree-group`).count(), 0, 'folded at first');
  await page.locator(`${side} .proj-fold`).click();
  // the default: the worktree and the merged docs folded; the worktree's row says who holds it and what waits
  await until(async () => (await rows(page)).join() === `wt:${W},docs/`, 'the worktree, then the merged docs').catch(async () => assert.deepEqual(await rows(page), [`wt:${W}`, 'docs/']));
  assert.deepEqual([await wt.locator('.ft-fold').getAttribute('aria-expanded'), await page.locator(`${merged} .ft-docs`).getAttribute('aria-expanded')], ['false', 'false']);
  assert.equal(flat(await wt.locator('.nm').textContent()), W);
  assert.equal(await wt.locator('.ft-open').getAttribute('href'), `#/p/${P}/w/${W}`);
  assert.equal(flat(await wt.locator('.wt-holder').textContent()), 'cc');
  assert.equal(flat(await wt.locator('.wait').textContent()), '3', 'the proposal and the two code files wait');
  // the worktree unfolded: the top of its openspec folder, every folder folded, and its code row; a folded folder still counts what waits in it
  await wt.locator('.ft-fold').click();
  await until(async () => (await rows(page)).join() === `wt:${W},changes/,specs/,paper/,vscode:${W},docs/`, 'the top folders, folded').catch(async () => assert.deepEqual(await rows(page), []));
  assert.deepEqual([await expanded(page, 'changes'), await expanded(page, 'specs'), await expanded(page, 'paper')], ['false', 'false', 'false']);
  assert.equal(flat(await page.locator(`${tree} .ft-folder[data-path="changes"] .wait`).textContent()), '1', 'one file inside waits');
  await page.locator(`${tree} .ft-folder[data-path="changes"]`).click();
  await until(async () => (await rows(page, tree)).join() === `wt:${W},changes/,${CH}/,specs/,paper/,vscode:${W}`, 'changes/ unfolded: the folder inside it is still folded');
  await unfoldAll(page, tree);
  await until(async () => (await rows(page, tree)).join() === TREE.join(), "the tree's rows in order").catch(async () => assert.deepEqual(await rows(page, tree), TREE));
  const row = (p: string) => page.locator(`${tree} .ft-file[data-path="${p}"]`);
  assert.equal(await row(`${CH}/proposal.md`).locator('.dot-review').count(), 1);
  assert.equal(await row(`${CH}/design.md`).locator('.st-approved').count(), 1);
  assert.equal(await row(`${CH}/design.md`).getAttribute('data-settled'), '');
  assert.equal(await row(`${ENC}/spec.md`).locator('.st-sentback').count(), 1);
  assert.equal(await row(RUN).locator('.st-evidence').count(), 1, 'evidence carries the book');
  assert.equal(await row(RUN).getAttribute('title'), `${RUN}: evidence: read, not decided on`);
  assert.equal(await row(SPEC).locator('.st-approved, .st-sentback, .dot-review, .st-evidence').count(), 0, 'no mark: not in review');
  assert.equal(await row(SPEC).getAttribute('title'), `${SPEC}: not in review`);
  assert.equal(await row('specs/depth/figures/loss.png').getAttribute('title'), 'specs/depth/figures/loss.png: a picture, not in review');
  assert.equal(flat(await page.locator(`${tree} .ft-folder[data-path="changes"] .wait`).textContent()), '1', 'the count stays when it is unfolded');
  const code = page.locator(`${tree} .ft-code[data-worktree="${W}"]`);
  assert.equal(await code.getAttribute('href'), `vscode://file${(await h.worktrees(P))[0].path}`);
  assert.equal(await code.locator('img.vscode-icon').count(), 1);
  assert.equal(flat(await code.locator('.wait').textContent()), '2');
  assert.deepEqual(await page.locator('.side .ft-legend > span').allTextContents(), ['needs review', 'commented', 'approved', 'deleted', 'evidence', 'no check', 'waits for Send', 'code', 'not read by the holder']);
  // the merged docs: the main checkout's openspec folder, with no mark, no count and no code row; the worktree's changes are not in it
  await unfoldAll(page, merged);
  await until(async () => (await rows(page, merged)).join() === MERGED.join(), "the merged docs' rows in order").catch(async () => assert.deepEqual(await rows(page, merged), MERGED));
  assert.deepEqual(await page.locator(`${merged} .ft-file`).evaluateAll((els) => [...new Set(els.map((x) => x.getAttribute('data-mark')))]), ['none']);
  assert.equal(await page.locator(`${merged} .wait, ${merged} .ft-code, ${merged} .ft-approve`).count(), 0);
  await page.locator(`${side} .proj-fold`).click();
  await page.locator(`${side} .tree-group`).waitFor({ state: 'detached' });
}));

test('what master unfolded stays unfolded and what he folded again stays folded, in this browser over a reload', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, fold = page.locator(`${tree} .ft-wt .ft-fold`), again = async () => {
    await page.reload();
    await page.locator('.app[data-conn="live"]').waitFor();
    await fold.waitFor();
  };
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'changes', CH, 'paper');
  await until(async () => (await rows(page)).includes(`${CH}/proposal.md`) && (await rows(page)).includes('paper/main.tex'), 'both unfolded');
  await again();
  await page.locator(`${tree} .ft-folder[data-path="paper"]`).waitFor();
  assert.deepEqual([await fold.getAttribute('aria-expanded'), await expanded(page, 'changes'), await expanded(page, CH), await expanded(page, 'paper')], ['true', 'true', 'true', 'true'], 'unfolded after the reload');
  assert.equal(await expanded(page, `${CH}/specs`), 'false', 'a folder master never unfolded is folded');
  assert.equal(await expanded(page, 'paper/review_pages'), 'false');
  assert.equal(await page.locator(`${merged} .ft-docs`).getAttribute('aria-expanded'), 'false', 'and so are the merged docs');
  assert.ok((await rows(page)).includes(`${CH}/proposal.md`) && !(await rows(page)).includes(`${ENC}/spec.md`));
  // folded again: it stays folded, and what was unfolded inside it is kept for when he unfolds it
  await page.locator(`${tree} .ft-folder[data-path="changes"]`).click();
  await until(async () => !(await rows(page)).includes(`${CH}/`), 'changes/ folded');
  await again();
  await page.locator(`${tree} .ft-folder[data-path="paper"]`).waitFor();
  assert.deepEqual([await expanded(page, 'changes'), await expanded(page, 'paper')], ['false', 'true'], 'still folded, and paper/ still unfolded');
  assert.ok(!(await rows(page)).includes(`${CH}/`));
  await page.locator(`${tree} .ft-folder[data-path="changes"]`).click();
  await page.locator(`${tree} .ft-file[data-path="${CH}/proposal.md"]`).waitFor();
  const kept = await keptPrefs(page);
  assert.deepEqual(Object.keys(kept.dirs ?? {}).sort(), [key(), key('changes'), key(CH), key('paper')]);
  assert.equal('folded' in kept, false, 'the unfolded rows are kept, no folded ones');
  // the worktree's own row is kept the same way: folded by master, it is folded after a reload, with its tree kept for later
  await fold.click();
  await until(async () => (await rows(page)).join() === `wt:${W},docs/`, 'the worktree folded');
  await again();
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await rows(page), [`wt:${W}`, 'docs/']);
  assert.deepEqual(Object.keys((await keptPrefs(page)).dirs ?? {}).sort(), [key('changes'), key(CH), key('paper')]);
  await page.locator(`${side} .proj-fold`).click();
}));

test('the rows down to the open file stand unfolded and stay so when master goes on, kept in this browser; one master folds stays folded there', () => withPage(h, [itemAt(P, ENC_SPEC)] as const, async (o) => {
  const page = o.page, row = page.locator(`${tree} .ft-file[data-path="${ENC}/spec.md"]`);
  const way = { [key()]: true, [key('changes')]: true, [key(CH)]: true, [key(`${CH}/specs`)]: true, [key(ENC)]: true };
  await row.waitFor();
  assert.equal(await row.getAttribute('aria-current'), 'true');
  assert.equal(await page.locator(`${tree} .ft-wt .ft-fold`).getAttribute('aria-expanded'), 'true', 'the worktree of the file is on the way');
  for (const p of ['changes', CH, `${CH}/specs`, ENC]) assert.equal(await expanded(page, p), 'true', `${p}/ is on the way`);
  for (const p of ['paper', 'specs', `${CH}/experiments`]) assert.equal(await expanded(page, p), 'false', `${p}/ is off the way`);
  assert.equal(await page.locator(`${merged} .ft-docs`).getAttribute('aria-expanded'), 'false', 'the merged docs are off the way');
  await until(async () => Object.keys((await keptPrefs(page)).dirs ?? {}).length === 5, 'the way is kept');
  assert.deepEqual((await keptPrefs(page)).dirs, way, 'the rows on the way are kept as the ones master unfolded');
  // master folds a folder on the way: it stays folded while he stays at this file, also over the tree's next reads
  await page.locator(`${tree} .ft-folder[data-path="${CH}/specs"]`).click();
  await row.waitFor({ state: 'detached' });
  await cc.review(PROPOSAL);                               // the project's items change: its trees are read again
  await page.waitForTimeout(400);
  assert.equal(await expanded(page, `${CH}/specs`), 'false');
  // another file: the way to it is unfolded, and the way to the file before stays unfolded
  await page.goto(`${h.url}/${itemAt(P, doc(W, 'paper/main.tex'))}`);
  await page.locator(`${tree} .ft-file[data-path="paper/main.tex"][aria-current="true"]`).waitFor();
  assert.deepEqual([await expanded(page, 'paper'), await expanded(page, 'changes'), await expanded(page, `${CH}/specs`)], ['true', 'true', 'false'], 'the one master folded stays folded');
  // back at the first file by the page's own link (no reload): its way is unfolded again
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, ENC_SPEC));
  await row.waitFor();
  assert.equal(await expanded(page, `${CH}/specs`), 'true');
  assert.equal(await expanded(page, 'paper'), 'true');
  // the inbox: no file is open, and what was unfolded on the way stays unfolded
  await page.evaluate(() => { location.hash = '#/inbox'; });
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  assert.deepEqual([await expanded(page, 'changes'), await expanded(page, ENC), await expanded(page, 'paper'), await expanded(page, `${CH}/experiments`)], ['true', 'true', 'true', 'false']);
}));

test('guide lines: a line runs from an unfolded row\'s chevron to its last child, with an elbow into each child at its first line; each level in its own colour', () => withPage(h, [itemAt(P, ENC_SPEC)] as const, async (o) => {
  const page = o.page, row = page.locator(`${tree} .ft-file[data-path="${ENC}/spec.md"]`);
  await row.waitFor();
  await unfoldDirs(page, P, '', 'paper');
  // what a child draws: its elbow (::before: down its parent's line, then toward the child, the corner rounded), and
  // the line past it (::after) unless it is the last child. `at`: the line's middle from the child's left edge, and
  // `turn`: the elbow's from its top, by the line's width as the styles give it (--tgw; a screen draws whole pixels of it)
  const piece = (el: Element) => {
    const b = getComputedStyle(el, '::before'), a = getComputedStyle(el, '::after'), w = parseFloat(getComputedStyle(el).getPropertyValue('--tgw'));
    return {
      elbow: b.content !== 'none' && parseFloat(b.borderLeftWidth) > 0 && parseFloat(b.borderBottomWidth) > 0 && parseFloat(b.borderBottomLeftRadius) > 0 && b.top === '0px',
      at: parseFloat(b.left) + w / 2, turn: parseFloat(b.height) - w / 2, colour: b.borderLeftColor,
      past: a.content !== 'none' && parseFloat(a.borderLeftWidth) > 0 && a.top === '0px' && a.bottom === '0px' && a.left === b.left && a.borderLeftColor === b.borderLeftColor,
    };
  };
  const box = (path: string, within = tree) => page.locator(`${within} .ft-dir:has(> .ft-line > .ft-folder[data-path="${path}"])`);
  const folder = (path: string, within = tree) => page.locator(`${within} .ft-folder[data-path="${path}"]`);
  // the start of the line under an unfolded row's chevron (its ::after)
  const start = (el: Element) => { const a = getComputedStyle(el, '::after'); return { drawn: a.content !== 'none' && parseFloat(a.borderLeftWidth) > 0 && parseFloat(a.bottom) <= 0, colour: a.borderLeftColor, at: parseFloat(a.left) + parseFloat(getComputedStyle(el).getPropertyValue('--tgw')) / 2 }; };
  const deep = await row.evaluate(piece);
  assert.deepEqual({ elbow: deep.elbow, at: deep.at, turn: deep.turn, past: deep.past }, { elbow: true, at: 1 + 5 * 14, turn: await row.evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--fl')) / 2), past: false }, 'the only file of its folder: an elbow at its first line, and no line past it');
  // the line stands under the folder's chevron, and turns at the middle of the file's mark
  const where = await row.evaluate((el, path) => {
    const mid = (b: DOMRect) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 }), r = el.getBoundingClientRect();
    const chev = mid(el.closest('.side')!.querySelector(`.wt-branch[data-worktree="add-head"] .ft-folder[data-path="${path}"] .chev`)!.getBoundingClientRect()), mark = mid(el.querySelector('.st')!.getBoundingClientRect());
    return { chev: Math.round((chev.x - r.left) * 2) / 2, mark: Math.round((mark.y - r.top) * 2) / 2 };
  }, ENC);
  assert.deepEqual(where, { chev: deep.at, mark: deep.turn });
  // a child that is not the last has the line past it: a file, and a folder with all it holds
  const proposal = await page.locator(`${tree} .ft-file[data-path="${CH}/proposal.md"]`).evaluate(piece);
  assert.deepEqual({ elbow: proposal.elbow, at: proposal.at, past: proposal.past }, { elbow: true, at: 1 + 3 * 14, past: true });
  const specs = await box(`${CH}/specs`).evaluate(piece);
  assert.deepEqual({ elbow: specs.elbow, at: specs.at, past: specs.past, colour: specs.colour }, { elbow: true, at: 1 + 3 * 14, past: true, colour: proposal.colour }, 'a folder\'s box hangs on the same line as the files beside it');
  assert.ok(await box(`${CH}/specs`).evaluate((el, path) => el.getBoundingClientRect().bottom >= el.querySelector(`.ft-file[data-path="${path}"]`)!.getBoundingClientRect().bottom, `${ENC}/spec.md`), 'and its box holds the rows inside it, so the line runs past them');
  assert.equal((await box(`${CH}/experiments`).evaluate(piece)).past, false, 'the last folder ends its parent\'s line');
  // a worktree's top rows hang on the worktree's row, and the code row is the last of them; the merged docs' last folder ends the line
  const top = await box('changes').evaluate(piece), paper = await box('paper').evaluate(piece), code = await page.locator(`${tree} .ft-code`).evaluate(piece);
  assert.deepEqual([top.elbow, top.at, top.past, paper.past, code.elbow, code.at, code.past], [true, 15, true, true, true, 15, false]);
  assert.equal((await box('paper', merged).evaluate(piece)).past, false);
  // a worktree hangs on its project, the merged docs' row is the last
  const wt = await page.locator(tree).evaluate(piece), docs = await page.locator(merged).evaluate(piece);
  assert.deepEqual([wt.elbow, wt.past, docs.elbow, docs.past], [true, true, true, false]);
  // the start of each line under its row's chevron, in the colour of the children's elbows; a folded row has none
  const starts = [await page.locator(`${side} .proj-row`).evaluate(start), await page.locator(`${tree} .ft-wt`).evaluate(start), await folder('changes').evaluate(start), await folder(CH).evaluate(start), await folder(`${CH}/specs`).evaluate(start), await folder(ENC).evaluate(start)];
  const hung = [wt, top, await box(CH).evaluate(piece), specs, await box(ENC).evaluate(piece), deep];
  assert.deepEqual(starts.map((x) => [x.drawn, x.colour]), hung.map((x) => [true, x.colour]));
  assert.deepEqual(starts.slice(1).map((x) => x.at), [15, 29, 43, 57, 71], 'under the chevron, 14 px a level');
  assert.equal(new Set(hung.map((x) => x.colour)).size, 6, 'six levels, six colours');
  await unfoldIn(page, tree, 'paper');
  assert.equal((await folder('paper').evaluate(start)).drawn, true);
  await folder('paper').click();
  assert.equal((await folder('paper').evaluate(start)).drawn, false);
  await folder('paper').click();
  // a tree that stands alone (the worktree's page): its top rows hang on nothing
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/w/${W}`);
  const own = `.wt-view .docs-tree`;
  await page.locator(`${own} .ft-folder[data-path="${ENC}"]`).waitFor();
  assert.equal(await page.locator(`${own} .ftree > .ft-dir`).first().evaluate((el) => getComputedStyle(el, '::before').content), 'none');
  assert.equal(await page.locator(`${own} .ft-code`).evaluate((el) => getComputedStyle(el, '::before').content), 'none');
  const inner = await page.locator(`${own} .ft-dir:has(> .ft-line > .ft-folder[data-path="${CH}"])`).evaluate(piece);
  assert.deepEqual([inner.elbow, inner.at], [true, 15], 'a folder inside hangs on its folder');
}));

test('a file of a worktree that is not in review opens read only: drawn with its picture, no decision, no margin, no comment', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, name = doc(W, SPEC);
  assert.equal(await h.item(P, name), undefined, 'the file is as it is merged: the hub holds no item of it');
  await page.locator(`${side} .proj-fold`).click();
  await unfoldDirs(page, P, W, 'specs', 'specs/depth');
  await page.locator(`${tree} .ft-file[data-path="${SPEC}"]`).click();
  const view = page.locator(`.review[data-ro][data-item="${name}"]`);
  await view.locator('.doc-body h1', { hasText: 'Depth spec' }).waitFor();
  assert.equal(flat(await view.locator('.crumb .crumb-wt').textContent()), W);
  assert.equal(flat(await view.locator('.titlerow .pill.state').textContent()), 'Not in review');
  assert.equal(flat(await view.locator('.diffbox[data-state="ro"] button').textContent()), 'No diff', '"Not in review" is said once, by the pill');
  assert.equal(await view.locator('.diffbox[data-state="ro"] button').isDisabled(), true);
  const img = view.locator('.doc-body img[alt="loss curve"]');
  await until(() => img.evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth === 40), 'the picture of a doc not in review is drawn');
  assert.equal(await view.locator('[data-act]').count(), 0, 'no Reject, Send or Approve');
  assert.equal(await view.locator('.margin').count(), 0);
  await selectWords(page, '.review .doc-body', 'Indoor', 'depth.');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.sel-menu').count(), 0, 'selecting words offers nothing');
  assert.equal(await page.locator(`${tree} .ft-file[data-path="${SPEC}"]`).getAttribute('aria-current'), 'true');
  await page.locator(`${side} .proj-fold`).click();
}));

test('a .tex not in review: its source and the PDF beside it; an older PDF is said', () => withPage(h, [itemAt(P, doc(W, 'paper/main.tex'))] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ro] .rv-src pre.plain').waitFor();
  await page.locator('.review[data-ro] .rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  assert.equal(await page.locator('.pdf-mark').count(), 0, 'no "Comment on a region"');
  assert.equal(await page.locator('.pdf-stale').count(), 0);
  assert.equal(await page.locator('.review[data-ro] .pane-tabs').count(), 0, 'no diff to switch to');
  h.write(P, doc(W, 'paper/main.tex'), SAMPLE_TEX);        // the source saved again as it was: newer than its PDF, and still not in review
  assert.equal(await h.item(P, doc(W, 'paper/main.tex')), undefined);
  await page.reload();
  await page.locator('.app[data-conn="live"]').waitFor();
  await page.locator('.pdf-stale', { hasText: 'This PDF was built before the last change of the source.' }).waitFor();
}));

test('the trees and the open file follow the disk and the review', () => withPage(h, [itemAt(P, doc(W, SPEC))] as const, async (o) => {
  const page = o.page, name = doc(W, SPEC), row = page.locator(`${tree} .ft-file[data-path="${SPEC}"]`);
  await page.locator('.review[data-ro] .doc-body h1').waitFor();
  // the file changes in the worktree: it waits at once, with no agent's mark, and the review takes the place of the reading
  h.write(P, name, `${SPEC_TEXT}\nOutdoor depth too.\n`);
  await page.locator('.review:not([data-ro]) [data-act="approve"]').waitFor();
  await page.locator('.review[data-ready] .doc-body', { hasText: 'Outdoor depth too.' }).waitFor();
  assert.equal(await row.locator('.dot-review').count(), 1, 'its row is marked at once');
  assert.equal(flat(await page.locator(`${tree} .ft-wt .wait`).textContent()), '4', 'and its worktree counts it');
  await selectWords(page, '.review .doc-body', 'Indoor', 'depth.');            // a comment written, not sent
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Say which split.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.margin .cmt[data-draft]').waitFor();
  // it is again what is merged: it leaves review, and is read as before
  h.write(P, name, SPEC_TEXT);
  await page.locator('.review[data-ro] .doc-body h1').waitFor();
  await page.locator('.review[data-ro] .line', { hasText: 'This item left review. Your 1 unsent comment is kept in this browser.' }).waitFor();
  await until(async () => (await row.locator('.dot-review').count()) === 0, 'its row carries no mark again');
  // a file no item names (evidence) is written: the tree lists it at the next change of the project's items
  await unfoldIn(page, tree, 'changes', CH);
  assert.equal(await page.locator(`${tree} .ft-folder[data-path="${CH}/findings"]`).count(), 0);
  h.write(P, doc(W, `${CH}/findings/run.md`), '# Run\n');
  await cc.review(PROPOSAL);
  await page.locator(`${tree} .ft-folder[data-path="${CH}/findings"]`).waitFor({ timeout: 3000 });
  await unfoldIn(page, tree, `${CH}/findings`);
  await page.locator(`${tree} .ft-file[data-path="${CH}/findings/run.md"][data-mark="evidence"]`).waitFor();
  // a merged doc is rewritten in the main checkout while it is shown: the page shows it as it is now
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, doc('', SPEC)));
  await page.locator('.review[data-ro] .crumb-wt[data-merged]').waitFor();
  await page.locator('.review[data-ro] .doc-body h1', { hasText: 'Depth spec' }).waitFor();
  h.write(P, doc('', SPEC), '# Depth spec, rewritten\n');
  await page.locator('.review[data-ro] .doc-body h1', { hasText: 'Depth spec, rewritten' }).waitFor({ timeout: 12000 });
  h.write(P, doc('', SPEC), SPEC_TEXT);
}));

test('a link to a deep file unfolds its project, its worktree and every folder on the way; the folded folders an earlier page kept unfold nothing and are dropped', () => withPage(h, [itemAt(P, ENC_SPEC), undefined,
  // what the page before kept while every folder stood open: the folders master had folded (set once, not at each load)
  `try { if (!sessionStorage.getItem('old-prefs')) { sessionStorage.setItem('old-prefs', '1'); localStorage.setItem('hub-ui', JSON.stringify({ theme: 'light', open: {}, folded: { ['demo\\u001fadd-head\\u001fchanges']: true, ['demo\\u001fadd-head\\u001fchanges/add-head/specs']: true, ['demo\\u001fadd-head\\u001fpaper']: true } })); } } catch {}`] as const, async (o) => {
  const page = o.page;
  const row = page.locator(`${tree} .ft-file[data-path="${ENC}/spec.md"]`);
  await row.waitFor();
  assert.equal(await row.getAttribute('aria-current'), 'true');
  assert.equal(await expanded(page, 'paper'), 'false', 'a folder off the way is folded');
  assert.equal(await expanded(page, `${CH}/experiments`), 'false', 'also one the old record did not name: it is not read as "the others were unfolded"');
  await until(async () => Object.keys((await keptPrefs(page)).dirs ?? {}).length === 5, 'the way is kept');
  const kept = await keptPrefs(page);
  assert.deepEqual([kept.open, kept.dirs, 'folded' in kept], [{ [P]: true }, { [key()]: true, [key('changes')]: true, [key(CH)]: true, [key(`${CH}/specs`)]: true, [key(ENC)]: true }, false], 'the project and the way are kept unfolded, and the old record went');
  await until(() => row.evaluate((x) => {
    const r = x.getBoundingClientRect(), s = document.querySelector('.side')!.getBoundingClientRect();
    return r.top >= s.top && r.bottom <= s.bottom;
  }), 'the row is in sight');
}));

test('what the hub sends for a file of a tree, of a worktree or merged, and what it refuses', () => withPage(h, ['#/inbox'] as const, async (o) => {
  o.expect.push(/\/doc\?path=/);
  const got = await o.page.evaluate(async ([project, worktree, run]) => {
    const one = async (p: string, wt = '') => { const r = await fetch(`v1/projects/${project}/doc?path=${encodeURIComponent(p)}${wt ? `&worktree=${wt}` : ''}`, { cache: 'no-store' }); return { status: r.status, h: Object.fromEntries(r.headers), text: r.status === 200 && p.endsWith('.md') ? await r.text() : '' }; };
    return { doc: await one('specs/depth/spec.md'), png: await one('specs/depth/figures/loss.png', worktree), evidence: await one(run!, worktree), unmerged: await one(run!), hidden: await one('.obsidian/workspace.md') };
  }, [P, W, RUN] as const);
  assert.equal(got.doc.status, 200);
  assert.equal(got.doc.h['content-type'], 'text/plain; charset=utf-8');
  assert.equal(got.doc.h['x-content-type-options'], 'nosniff');
  assert.match(got.doc.h['content-security-policy'] ?? '', /sandbox/);
  assert.equal(got.doc.h['cache-control'], 'no-store');
  assert.ok(got.doc.h['x-hub-hash']);
  assert.equal(got.png.status, 200, 'a picture is served');
  assert.equal(got.png.h['content-type'], 'image/png');
  assert.match(got.png.h['content-security-policy'] ?? '', /sandbox/);
  assert.equal(got.png.h['cache-control'], 'no-store');
  assert.deepEqual([got.evidence.status, got.evidence.text], [200, '# Freeze 5\n'], 'evidence of a worktree is read through doc');
  assert.equal(got.unmerged.status, 404, 'a file of a worktree is no file of the merged docs');
  assert.equal(got.hidden.status, 404);
}));

test('a narrow window: the side menu is a drawer behind the menu button; the project\'s view shows the merged docs\' tree', () => withPage(h, [`#/p/${P}`, { width: 390, height: 800 }] as const, async (o) => {
  const page = o.page;
  assert.equal(await page.locator('.side').isVisible(), false, 'the side menu stands behind the menu button');
  await page.locator('.topbar .menu-btn').click();
  await page.locator(`.side .proj-item[data-project="${P}"]`).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.side').waitFor({ state: 'hidden' });
  const docs = page.locator('.pv-tree');
  await unfoldIn(page, '.pv-tree', 'specs', 'specs/depth');
  await docs.locator(`.ft-file[data-path="${SPEC}"]`).click();
  await page.locator('.review[data-ro] .doc-body h1').waitFor();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(wide, 'no page-wide side scroll');
}));
