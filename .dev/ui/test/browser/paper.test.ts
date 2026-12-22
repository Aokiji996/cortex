// A paper's PDF is open for master's comments at any time (contract, "A paper's PDF"): the project
// page shows it first, as "Paper", a row per worktree's document; it opens full width with the
// comment margin, says that it waits for no approval and offers no decision; words selected on a
// page are commented on and underlined; once sent, the comment stays on its words and in the margin
// with the place the hub found in the sources, a link that opens the source at those lines, and its
// mark follows its words when the PDF is built again, which is then compared with the PDF commented
// on. The writer's `review {need: false}` drops the comments and the PDF stays open. The main checkout
// takes no comment: a paper there alone says so in one line. Beside it, a LaTeX source's review shows
// both columns, the source alone or the PDF alone, kept in this browser, by its switch or l.
//
// With PAPER_SHOTS set to a folder, the test keeps pictures of what it shows there, light and dark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { callStore, closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const P = 'depth-paper', WT = 'write-paper', ONLY = 'merged-paper';
const MAIN = doc(WT, 'paper/main.pdf'), TEX = doc(WT, 'paper/sections/method.tex');
const SHOTS = process.env.PAPER_SHOTS ?? '';

const METHOD = [
  'We train a depth network on the indoor split',
  'with the scale invariant loss of the earlier work',
  'and report the relative error on every room.',
];
const texOf = (lines: string[]) => ['\\section{Method}', '% why this split', ...lines, '% the end'].join('\n') + '\n';
const paperOf = (before: string[] = []) => pdfOf([
  ['Depth for indoor scenes', 'Abstract', 'A single network reads the depth of a room from one picture.'],
  [...before, '2 Method', ...METHOD],
]);

/** The hub's item of the paper's PDF. */
const paper = async () => h.item(P, MAIN);

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ['light', 'dark'] as const) {
    await callStore(page, 'setTheme', theme);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${theme}.png`) });
  }
  await callStore(page, 'setTheme', 'light');
}

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc(WT, 'paper/main.tex'), '\\documentclass{article}\n\\begin{document}\n\\input{sections/method}\n\\end{document}\n');
  h.write(P, TEX, texOf(METHOD));
  h.write(P, MAIN, paperOf());
  h.fake.build(P, WT, 'openspec/paper/main.tex', 'built');
  cc = await h.agent(P, WT, 'cc');
  // a project whose paper lies in its main checkout alone: nobody holds it
  h.project(ONLY);
  h.write(ONLY, ':openspec/paper/main.tex', '\\documentclass{article}\n\\begin{document}\nMerged.\n\\end{document}\n');
  h.write(ONLY, ':openspec/paper/main.pdf', pdfOf([['Merged.']]));
});
after(async () => { await closeChrome(); await h.stop(); });

test('the project page shows the paper first, open for comments, and nothing of it waits', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page;
  const first = page.locator('.pv-main > section').first();
  await first.locator('.row[data-type="paper"]').waitFor();
  assert.equal(await first.getAttribute('data-group'), 'paper', 'Paper is the first row of the project page');
  assert.equal(flat(await first.locator('h2').textContent()), 'Paper');
  assert.match(flat(await first.locator('.paper-note').textContent()), /^Open for your comments at any time; it waits for no approval\./);
  const row = first.locator('.row[data-type="paper"]');
  assert.equal(flat(await row.locator('.row-open').textContent()), 'paper/main.pdf');
  assert.match(flat(await row.locator('.sub').textContent()), /^write-paper · 2 pages · built .+ · no comment with the writer$/);
  assert.equal(flat(await row.locator('.pill.state').textContent()), 'Open for comments');
  const it = await paper();
  assert.equal(it.state, 'standing');
  assert.deepEqual(it.paper.document, 'openspec/paper/main.tex');
  assert.equal((await h.inbox()).filter((e) => e.type === 'item' && e.item.item === MAIN).length, 0, 'it is not in the inbox');
  assert.equal((await h.worktrees(P))[0].waits, 2, 'the two sources wait: the PDF does not');
  await shot(page, 'project-paper-row');
  await row.locator('.row-open').click();
  await page.locator(`.review[data-item="${MAIN}"][data-ready]`).waitFor();
}));

test('the worktree\'s page shows its paper first too, and says where its build stands as the hub says it', () => withPage(h, [`#/p/${P}/w/${WT}`] as const, async (o) => {
  const page = o.page, row = page.locator('.wt-view section[data-group="paper"] .row[data-type="paper"]');
  await row.waitFor();
  const groups = await page.locator('.wt-view .list > section.group').evaluateAll((els) => els.map((e) => e.getAttribute('data-group')));
  assert.equal(groups[0], 'paper', `Paper stands first: ${groups.join(', ')}`);
  assert.match(flat(await row.locator('.sub').textContent()), /^2 pages · built just now · no comment with the writer$/, 'its own worktree is not named again');
  h.fake.build(P, WT, 'openspec/paper/main.tex', 'building');
  await until(async () => /^2 pages · being built · /.test(flat(await row.locator('.sub').textContent())), 'the row follows the build: it is being built');
  h.fake.build(P, WT, 'openspec/paper/main.tex', 'built');
  await until(async () => /^2 pages · built just now · /.test(flat(await row.locator('.sub').textContent())), 'and says when it ended');
  await shot(page, 'worktree-paper-row');
}));

test('a paper in the main checkout alone says that nobody holds it', () => withPage(h, [`#/p/${ONLY}`] as const, async (o) => {
  const line = o.page.locator('.pv-main section[data-group="paper"] .paper-none');
  await line.waitFor();
  assert.match(flat(await line.textContent()), /^paper\/main\.pdf: nobody holds this paper, so it takes no comment\. The coordinator opens a change for it/);
  assert.equal(await o.page.locator('.row[data-type="paper"]').count(), 0);
}));

test('words selected on the PDF are commented on, underlined, sent, and found in the sources; the mark stays and follows them', () => withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .pdf-sheet[data-at="1"] .textLayer').waitFor({ timeout: 20000 });
  assert.match(flat(await page.locator('.rv-standing').textContent()), /^Open for your comments at any time; it waits for no approval\./);
  assert.equal(await page.locator('.review .decide button').count(), 0, 'no Approve, no Reject');
  const [wrap, main] = [(await page.locator('.review .pdf-wrap').boundingBox())!, (await page.locator('.review .rv-main').boundingBox())!];
  assert.ok(wrap.width > main.width - 40, `the PDF takes the width beside the margin: ${wrap.width} of ${main.width}`);
  // select words of the method on page 2, and comment on them
  await page.locator('.pdf-sheet[data-at="1"] .textLayer span', { hasText: 'scale invariant' }).scrollIntoViewIfNeeded();
  await selectWords(page, '.pdf-sheet[data-at="1"] .textLayer', 'scale', 'loss');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Name the earlier work.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  const draft = page.locator('.pdf-sheet[data-at="1"] .pdf-words[data-draft]');
  await draft.waitFor();
  assert.ok(await draft.locator('.pdf-word-line').count() >= 1, 'the words are underlined, line by line');
  assert.equal(await page.locator('.pdf-sheet[data-at="1"] .pic-region').count(), 0, 'not a box');
  await shot(page, 'paper-comment-draft');
  await page.locator('button[data-act="send"]').click();
  // the hub keeps it with the place it found in the sources; the item stands open still
  const sent = await until(async () => { const it = await paper(); return it?.comments?.length === 1 && it; }, 'the hub holds the comment');
  assert.equal(sent.state, 'standing', 'a comment does not put it in review');
  const c = sent.comments[0];
  assert.equal(c.anchor.quote, 'scale invariant loss');
  assert.ok(Array.isArray(c.anchor.bands) && c.anchor.bands.length === 1, 'the line the words cover is kept');
  assert.deepEqual(c.source, { file: 'openspec/paper/sections/method.tex', lines: [4, 4], by: 'words' });
  const read = await cc.read();
  const got = read.comments.find((x: any) => x.item === MAIN);
  assert.equal(got.state, 'standing');
  assert.deepEqual(got.comments[0].source, c.source, 'the writer reads where it lies');
  // sent: on its words still, and in the margin with its place in the sources
  const mark = page.locator('.pdf-sheet[data-at="1"] .pdf-words[data-sent]');
  await mark.waitFor();
  const card = page.locator('.margin .cmt-group[data-group="sent"] .cmt[data-sent]');
  await card.waitFor();
  assert.match(flat(await page.locator('.margin .cmt-group[data-group="sent"] h3').textContent()), /^1 comment sent: with the writer/);
  assert.match(flat(await card.textContent()), /Name the earlier work\./);
  await until(async () => flat(await card.locator('.cmt-pill').textContent()) === 'read by the writer', 'the card says the writer read it');
  assert.equal(flat(await card.locator('.cmt-source a').textContent()), 'paper/sections/method.tex · line 4');
  await shot(page, 'paper-comment-sent');
  // the PDF built again with the method a line lower: the mark follows its words, and the PDF is compared with the one commented on
  // where the underline stands on its page, as a fraction of the page's height
  const top = async (sel: string) => Number(/top:\s*([\d.]+)%/.exec((await page.locator(sel).first().getAttribute('style')) ?? '')?.[1]) / 100;
  const was = await top('.pdf-sheet[data-at="1"] .pdf-words[data-sent] .pdf-word-line');
  h.write(P, MAIN, paperOf(['A line put before the method.', 'And another one.']));
  await page.locator('.pdf-sheet[data-at="1"] .pdf-words[data-sent][data-moved]').waitFor({ timeout: 20000 });
  const now = await top('.pdf-sheet[data-at="1"] .pdf-words[data-sent] .pdf-word-line');
  assert.ok(Math.abs(now - was - 36 / 792) < 0.01, `the mark moved two lines down with its words: ${was} then ${now}`);
  await until(async () => /since your comments/.test(flat(await page.locator('.titlerow .diffbox').textContent())), 'the head counts the changes since master\'s comments', 20000);
  await shot(page, 'paper-rebuilt');
}));

test('the source link opens the section at the lines found', () => withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
  const page = o.page, link = page.locator('.margin .cmt[data-sent] .cmt-source a');
  await link.waitFor();
  await link.click();
  await page.locator(`.review[data-item="${TEX}"][data-ready]`).waitFor();
  assert.match(page.url(), /\/L4-4$/);
  const band = page.locator('.rv-src .src-goto[data-lines="4-4"]');
  await band.waitFor();
  const [b, line4] = [(await band.boundingBox())!, (await page.locator('.rv-src .src-nums span').nth(3).boundingBox())!];
  assert.ok(Math.abs(b.y - line4.y) < 3, 'the band stands on line 4');
  assert.equal(await page.locator('.rv-split').getAttribute('data-cols'), 'both');
  await shot(page, 'paper-source-at-lines');
}));

test('approve is refused; the writer takes the comments out and the PDF stays open', async () => {
  const it = await paper();
  await assert.rejects(h.http('POST', `/v1/projects/${P}/approve`, { item: MAIN, hash: it.hash }), /400.*open for master's comments and waits for no decision/);
  const out = await cc.review(MAIN, false);
  assert.equal(out.state, 'standing');
  const now = await paper();
  assert.equal(now.state, 'standing');
  assert.equal(now.comments.length, 0);
  await withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
    await o.page.locator('.review[data-ready] .pdf-sheet[data-at="1"] .textLayer').waitFor({ timeout: 20000 });
    assert.equal(await o.page.locator('.margin .cmt[data-sent], .pdf-words[data-sent]').count(), 0, 'nothing sent is drawn');
  });
});

test('a LaTeX source shows both columns, the source alone or the PDF alone, kept in this browser; comments work in each', () => withPage(h, [itemAt(P, TEX)] as const, async (o) => {
  const page = o.page, split = page.locator('.rv-split'), group = page.locator('.rv-cols[role="group"][aria-label="Columns"]');
  await page.locator('.review[data-ready] .rv-pdf .pdf-sheet[data-at="1"] .textLayer').waitFor({ timeout: 20000 });
  assert.deepEqual((await group.locator('button').allTextContents()).map(flat), ['Both', 'Source', 'PDF']);
  assert.equal(await group.locator('button[aria-pressed="true"]').textContent(), 'Both', 'both is the default');
  assert.equal(await split.getAttribute('data-cols'), 'both');
  await shot(page, 'latex-both');
  // the source alone, at the reading measure
  await group.locator('button', { hasText: 'Source' }).click();
  assert.equal(await split.getAttribute('data-cols'), 'source');
  assert.equal(await page.locator('.rv-pdf').isVisible(), false);
  const src = (await page.locator('.rv-src .src-doc').boundingBox())!, pane = (await page.locator('.rv-src').boundingBox())!;
  assert.ok(src.width < pane.width - 100 && Math.abs((src.x - pane.x) - (pane.x + pane.width - src.x - src.width)) < 24, `the source stands centred at the measure: ${src.width} of ${pane.width}`);
  await selectWords(page, '.rv-src pre', 'scale', 'loss');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).waitFor();
  await page.mouse.click(5, 300);
  await shot(page, 'latex-source');
  // l: the PDF alone, at a size that reads
  await page.keyboard.press('l');
  await until(async () => (await split.getAttribute('data-cols')) === 'pdf', 'l goes on to the PDF alone');
  assert.equal(await group.locator('button[aria-pressed="true"]').textContent(), 'PDF');
  assert.equal(await page.locator('.rv-src').isVisible(), false);
  await until(async () => { const s = Number(await page.locator('.rv-pdf .pdf-wrap').getAttribute('data-scale')); return s > 1.3 && s <= 1.25 * 96 / 72 + 1e-3; }, 'the PDF alone is fitted, at most 125%');
  await page.locator('.rv-pdf .pdf-sheet[data-at="1"]').scrollIntoViewIfNeeded();
  await page.locator('.rv-pdf .pdf-sheet[data-at="1"] .textLayer span', { hasText: 'relative error' }).scrollIntoViewIfNeeded();
  await selectWords(page, '.rv-pdf .pdf-sheet[data-at="1"] .textLayer', 'relative', 'error');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).waitFor();
  await page.mouse.click(5, 300);
  await shot(page, 'latex-pdf');
  // kept in this browser
  await page.reload();
  await page.locator('.review[data-ready]').waitFor();
  assert.equal(await page.locator('.rv-split').getAttribute('data-cols'), 'pdf', 'the pick is kept');
  await page.locator('.rv-cols button', { hasText: 'Both' }).click();
  assert.equal(await page.locator('.rv-split').getAttribute('data-cols'), 'both');
}));

// The switch stands in the line under the head, and costs the head nothing: at 1440 px Reject, With a note and Approve
// stand beside the crumb; at 1280 px they stand where the page put them before the switch came (31f1bac: on the
// head's second line for a LaTeX source in review, its crumb and diff taking the first).
for (const width of [1440, 1280]) {
  test(`at ${width} px the switch costs the head no line`, () => withPage(h, [itemAt(P, TEX), { width, height: 900 }] as const, async (o) => {
    const page = o.page;
    await page.locator('.review[data-ready] .rv-facts .rv-cols').waitFor();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `head-${width}.png`), clip: { x: 0, y: 0, width, height: 260 } }); }
    const box = async (x: string) => (await page.locator(x).boundingBox())!;
    const [crumb, decide, facts, cols] = [await box('.titlerow .crumb'), await box('.titlerow .decide'), await box('.rv-facts'), await box('.rv-facts .rv-cols')];
    assert.equal(await page.locator('.titlerow .rv-cols').count(), 0, 'the head itself holds no switch');
    if (width === 1440) assert.ok(Math.abs((decide.y + decide.height / 2) - (crumb.y + crumb.height / 2)) < 12, `the decision stands beside the crumb: ${decide.y} and ${crumb.y}`);
    assert.ok(cols.y >= facts.y - 1 && cols.y + cols.height <= facts.y + facts.height + 1, 'the switch stands in the line under the head');
    // the head and that line are as tall with the switch as without it
    const without = await page.locator('.review').evaluate(async (root) => {
      const c = root.querySelector<HTMLElement>('.rv-facts .rv-cols')!, f = root.querySelector('.rv-facts')!, t = root.querySelector('.titlerow')!;
      const before = [t.getBoundingClientRect().height, f.getBoundingClientRect().height];
      c.style.display = 'none';
      const after = [t.getBoundingClientRect().height, f.getBoundingClientRect().height];
      c.style.display = '';
      return { before, after };
    });
    assert.ok(Math.abs(without.before[0]! - without.after[0]!) < 1 && without.before[1]! <= without.after[1]! + 1, `as tall with the switch as without: ${JSON.stringify(without)}`);
  }));
}

test('in a narrow window both stack, and the switch still picks one', () => withPage(h, [itemAt(P, TEX), { width: 820, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .rv-pdf .pdf-wrap').waitFor({ timeout: 20000 });
  const [s, p] = [(await page.locator('.rv-src').boundingBox())!, (await page.locator('.rv-pdf').boundingBox())!];
  assert.ok(p.y >= s.y + s.height - 2, 'the PDF stands under the source');
  await page.locator('.rv-cols button', { hasText: 'PDF' }).click();
  assert.equal(await page.locator('.rv-src').isVisible(), false);
  const alone = (await page.locator('.rv-pdf').boundingBox())!;
  assert.ok(alone.height > p.height * 1.5, 'the PDF alone fills the pane');
  await page.locator('.rv-cols button', { hasText: 'Both' }).click();
}));
