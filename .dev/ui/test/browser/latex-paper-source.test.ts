// A paper's sources take master's comments at any time, as its PDF does (contract, "A comment on a paper's source"): a
// `.tex` of a worktree's paper that is not in review opens "Open for comments", with the source and the PDF side by side;
// a passage of the source and a region of the PDF are commented on there, and the margin lists every comment of the
// paper, not sent and sent, each with its place; a click goes to it. The Send takes a passage of the source to the
// paper's PDF, at its file and lines. The PDF's own page lists the same; a passage of a source there opens the source at
// its lines. A section works as the main file does; a source in review is reviewed as before; the merged paper stays read
// only; Source alone and PDF alone take comments; a phone's window too.
//
// With PAPER_SHOTS set to a folder, the test keeps pictures of what it shows there.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, hashOf, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { onPhone, tap, tapAt, write } from '../phone.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const P = 'paper-src', WT = 'write', ONLY = 'paper-merged';
const PDF = doc(WT, 'paper/main.pdf'), MAIN = doc(WT, 'paper/main.tex'), METHOD = doc(WT, 'paper/sections/02-method.tex');
const RESULTS = doc(WT, 'paper/sections/03-results.tex');
const SHOTS = process.env.PAPER_SHOTS ?? '';

const MAIN_TEX = '\\documentclass{article}\n\\begin{document}\n\\title{Depth for indoor scenes}\nA single network reads the depth of a room from one picture.\n\\input{sections/02-method}\n\\input{sections/03-results}\n\\end{document}\n';
const METHOD_LINES = ['We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work', 'and report the relative error on every room.'];
const METHOD_TEX = ['\\section{Method}', ...METHOD_LINES, ''].join('\n');
const RESULTS_TEX = '\\section{Results}\nThe error falls by a third on the night split.\n';
const PAPER = pdfOf([
  ['Depth for indoor scenes', 'A single network reads the depth of a room from one picture.'],
  ['2 Method', ...METHOD_LINES, '3 Results', 'The error falls by a third on the night split.'],
]);

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

before(async () => {
  h = await Hub.start();
  h.project(P);
  // the paper is merged: its sources stand in the worktree as in what it is compared with, so none of them waits
  h.write(P, ':openspec/paper/main.tex', MAIN_TEX);
  h.write(P, ':openspec/paper/sections/02-method.tex', METHOD_TEX);
  h.write(P, ':openspec/paper/refs.bib', '@article{eigen,\n  title={Depth map prediction},\n}\n');
  h.write(P, ':openspec/paper/main.pdf', PAPER);
  cc = await h.agent(P, WT, 'cc');
  h.write(P, PDF, PAPER);                                // the watch looks at it: it stands open for comments
  h.write(P, RESULTS, RESULTS_TEX);                      // a new section: in review
  h.fake.build(P, WT, 'openspec/paper/main.tex', 'built');
  h.project(ONLY);
  h.write(ONLY, ':openspec/paper/main.tex', MAIN_TEX);
  h.write(ONLY, ':openspec/paper/main.pdf', PAPER);
});
after(async () => { await closeChrome(); await h.stop(); });

const ready = (page: Page) => page.locator('.review[data-ready] .rv-pdf .pdf-sheet[data-at="1"] .textLayer').waitFor({ timeout: 20000 });
const paper = async () => h.item(P, PDF);
/** The place each card of the margin names, in its order. */
const places = async (page: Page, group: 'unsent' | 'sent') => (await page.locator(`.margin .cmt-group[data-group="${group}"] .cmt .cmt-where`).evaluateAll((els) =>
  els.map((e) => [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim())));
/** What of the head stands on a second line, or is cut off: each line of it, its parts in sight, by where they stand. */
const headTrouble = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  for (const row of document.querySelectorAll<HTMLElement>('.review .titlerow, .review .rv-facts, .review .rv-standing')) {
    const parts = [...row.querySelectorAll<HTMLElement>(':scope > *, .crumb > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    const mid = parts.map((r) => r.top + r.height / 2), line = Math.max(...parts.map((r) => r.height));
    if (Math.max(...mid) - Math.min(...mid) > line / 2) out.push(`${row.className}: its parts stand on more than one line`);
    if (row.classList.contains('rv-standing')) { const t = row.querySelector('span')!; if (t.getClientRects().length > 1 || t.getBoundingClientRect().height > 30) out.push('the note stands on two lines'); }
    for (const e of row.querySelectorAll<HTMLElement>('*')) if (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible') out.push(`${e.className || e.tagName} is cut off`);
    if (row.scrollWidth > row.clientWidth + 1) out.push(`${row.className} is wider than its place`);
  }
  return out;
});
const comment = async (page: Page, text: string) => {
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill(text);
  await page.locator('.composer button', { hasText: 'Add' }).click();
};
/** Shows where a card points: the mark it names is lit for a moment. */
const lit = (page: Page, card: string, mark: string) => until(async () => {
  await page.locator(card).click();
  return page.locator(`${mark}.is-active`).count();
}, `${card} lights ${mark}`);

test('a .tex not in review is open for comments: a passage of the source and a region of the PDF, one list, sent to the paper', () => withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
  const page = o.page;
  assert.equal(await h.item(P, MAIN), undefined, 'main.tex is not in review');
  await ready(page);
  assert.equal(flat(await page.locator('.titlerow .pill.state').textContent()), 'Open for comments');
  assert.equal(await page.locator('.review[data-ro]').count(), 0);
  assert.equal(await page.locator('.titlerow', { hasText: 'Not in review' }).count(), 0, 'not "Not in review · read only"');
  assert.equal(flat(await page.locator('.rv-standing[data-paper]').textContent()),
    'Open for your comments at any time; it waits for no approval. Select words in the source or on the PDF, or draw a region on a page, then Send: the writer works each one into the paper.');
  assert.equal(await page.locator('.review .decide button').count(), 0, 'no Approve, no Reject');
  assert.equal(await page.locator('.rv-split').getAttribute('data-cols'), 'both');
  // a passage of the source, and words of the PDF
  await selectWords(page, '.rv-src pre', 'single', 'room');
  await comment(page, 'Which network?');
  await page.locator('.rv-src mark.hl[data-draft]').waitFor();
  await selectWords(page, '.pdf-sheet[data-at="0"] .textLayer', 'Depth', 'scenes');
  await comment(page, 'A shorter title.');
  await page.locator('.pdf-sheet[data-at="0"] .pdf-words[data-draft]').waitFor();
  // one list of the paper's comments, each with its place
  assert.match(flat(await page.locator('.margin .cmt-group[data-group="unsent"] h3').textContent()), /^2 comments not sent/);
  assert.deepEqual(await places(page, 'unsent'), ['main.tex · line 4', 'Page 1 · words on one line']);
  assert.equal(flat(await page.locator('.titlerow .said').textContent()), '2 comments wait for Send');
  assert.match(flat(await page.locator('.send-btn, button[data-act="send"]').first().textContent()), /Send/);
  // kept in this browser under each one's own name: the source's, bound to its hash, and the PDF's
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hub-ui-drafts') ?? '{}'));
  const keys = Object.keys(kept).map((k) => k.split('\u001f')[1]).sort();
  assert.deepEqual(keys, [MAIN, PDF].sort());
  assert.equal(kept[`${P}\u001f${MAIN}`].v.hash, hashOf(MAIN_TEX), 'the source\'s comment is bound to the source');
  // a click goes to each place
  await lit(page, '.margin .cmt[data-draft][data-file]', '.rv-src mark.hl[data-draft]');
  await lit(page, '.margin .cmt[data-draft]:not([data-file])', '.pdf-words[data-draft]');
  assert.deepEqual(await headTrouble(page), [], 'nothing in the head wraps or is cut off');
  await shot(page, 'desk-both-unsent');
  // the Send takes both to the paper's PDF
  await page.locator('button[data-act="send"]').click();
  const sent = await until(async () => { const it = await paper(); return it?.comments?.length === 2 && it; }, 'the hub holds both on the paper');
  assert.equal(sent.state, 'standing');
  const onSource = sent.comments.find((c: any) => c.anchor.file);
  assert.equal(onSource.anchor.file, 'openspec/paper/main.tex');
  assert.deepEqual(onSource.anchor.lines, [4, 4]);
  assert.equal(onSource.anchor.quote, 'single network reads the depth of a room');
  assert.deepEqual(onSource.source, { file: 'openspec/paper/main.tex', lines: [4, 4], by: 'master' });
  assert.equal(await h.item(P, MAIN), undefined, 'main.tex is still not in review');
  // sent, they stay: the passage marked in the source, the words on the PDF, both cards, until the writer deals with them
  await page.locator('.rv-src mark.hl[data-sent]').waitFor();
  await page.locator('.pdf-sheet[data-at="0"] .pdf-words[data-sent]').waitFor();
  assert.equal(await page.locator('.rv-src mark.hl[data-draft], .pdf-words[data-draft]').count(), 0);
  assert.deepEqual((await places(page, 'sent')).sort(), ['Page 1 · words on one line', 'main.tex · line 4'].sort());
  await lit(page, '.margin .cmt[data-sent][data-file="openspec/paper/main.tex"]', '.rv-src mark.hl[data-sent]');
  await shot(page, 'desk-both-sent');
  const read = await cc.read();
  const got = read.comments.find((x: any) => x.item === PDF);
  assert.equal(got.comments.length, 2, 'the writer reads both on the paper\'s PDF');
  assert.equal(got.comments.find((c: any) => c.anchor.file).source.by, 'master');
}));

test('the project page counts the paper\'s comments, on its PDF and on its sources', () => withPage(h, [itemAt(P, METHOD)] as const, async (o) => {
  const page = o.page;
  await ready(page);
  await selectWords(page, '.rv-src pre', 'scale', 'loss');
  await comment(page, 'Which earlier work?');
  await page.locator('.rv-src mark.hl[data-draft]').waitFor();
  await page.goto(`${h.url}/#/p/${P}`);
  const row = page.locator('.row[data-type="paper"]');
  await row.waitFor();
  assert.match(flat(await row.locator('.sub').textContent()), /· 2 comments with the writer · 1 not sent$/);
}));

test('a section: its comment is the paper\'s; the PDF\'s own page lists it, and a click opens the section at its lines', () => withPage(h, [itemAt(P, METHOD)] as const, async (o) => {
  const page = o.page;
  await ready(page);
  assert.equal(flat(await page.locator('.titlerow .pill.state').textContent()), 'Open for comments');
  assert.equal(flat(await page.locator('.rv-pdf .pdf-name, .rv-pdf .pdf-bar').first().textContent()).includes('paper/main.pdf'), true, 'beside the whole paper\'s PDF');
  await selectWords(page, '.rv-src pre', 'relative', 'room');
  await comment(page, 'Which error?');
  // the sent comment on main.tex is listed here too; a click opens main.tex at its lines
  assert.deepEqual(await places(page, 'unsent'), ['02-method.tex · line 4']);
  assert.ok((await places(page, 'sent')).includes('main.tex · line 4'));
  await shot(page, 'desk-section');
  await page.locator('.margin .cmt[data-sent][data-file="openspec/paper/main.tex"]').click();
  await page.locator(`.review[data-item="${MAIN}"][data-ready]`).waitFor();
  assert.match(decodeURIComponent(page.url()), /\/L4-4$/);
  await page.locator('.rv-src .src-goto[data-lines="4-4"]').waitFor();
  // the paper's PDF lists the section's comment not sent, by its file and lines
  await page.goto(`${h.url}/${itemAt(P, PDF)}`);
  await page.locator('.review[data-ready] .pdf-sheet[data-at="1"] .textLayer').waitFor({ timeout: 20000 });
  assert.deepEqual(await places(page, 'unsent'), ['02-method.tex · line 4']);
  assert.match(flat(await page.locator('.margin .cmt-group[data-group="unsent"] .cmt').textContent()), /Which error\?/);
  assert.equal(flat(await page.locator('.titlerow .margin-btn').textContent()), 'Comments 1');
  await shot(page, 'desk-pdf-lists-sources');
  await page.locator('.margin .cmt-group[data-group="unsent"] .cmt').click();
  await page.locator(`.review[data-item="${METHOD}"][data-ready]`).waitFor();
  assert.match(decodeURIComponent(page.url()), /\/L4-4$/);
  await page.locator('.rv-src mark.hl[data-draft]').waitFor();
  // sent from here: the hub keeps it on the paper's PDF, at the section's file and lines
  await page.locator('button[data-act="send"]').click();
  const c = await until(async () => (await paper())?.comments?.find((x: any) => x.text === 'Which error?'), 'the hub holds the section\'s comment');
  assert.deepEqual(c.source, { file: 'openspec/paper/sections/02-method.tex', lines: [4, 4], by: 'master' });
  await page.locator('.rv-src mark.hl[data-sent]').waitFor();
}));

test('Source alone and PDF alone take comments; a card of the column hidden brings both', () => withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
  const page = o.page, split = page.locator('.rv-split'), group = page.locator('.rv-cols[role="group"]');
  await ready(page);
  await group.locator('button', { hasText: 'Source' }).click();
  assert.equal(await split.getAttribute('data-cols'), 'source');
  await selectWords(page, '.rv-src pre', 'title', 'indoor');
  await comment(page, 'Shorter.');
  await page.locator('.rv-src mark.hl[data-draft]').waitFor();
  assert.deepEqual(await places(page, 'unsent'), ['main.tex · line 3']);
  await shot(page, 'desk-source-alone');
  // a sent region of the PDF: its card brings the PDF into sight, and lights it
  await lit(page, '.margin .cmt[data-sent]:not([data-file])', '.pdf-words[data-sent]');
  assert.equal(await split.getAttribute('data-cols'), 'both');
  await group.locator('button', { hasText: 'PDF' }).click();
  assert.equal(await split.getAttribute('data-cols'), 'pdf');
  await page.locator('.pdf-sheet[data-at="1"] .textLayer span', { hasText: 'scale invariant' }).scrollIntoViewIfNeeded();
  await selectWords(page, '.pdf-sheet[data-at="1"] .textLayer', 'scale', 'loss');
  await comment(page, 'On the PDF alone.');
  await page.locator('.pdf-sheet[data-at="1"] .pdf-words[data-draft]').waitFor();
  assert.deepEqual(await places(page, 'unsent'), ['main.tex · line 3', 'Page 2 · words on one line']);
  await shot(page, 'desk-pdf-alone');
  await lit(page, '.margin .cmt[data-draft][data-file]', '.rv-src mark.hl[data-draft]');
  assert.equal(await split.getAttribute('data-cols'), 'both');
  // they go to the paper with the Send
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await paper())?.comments?.some((x: any) => x.text === 'On the PDF alone.') && (await paper()).comments.some((x: any) => x.text === 'Shorter.'), 'both reach the paper');
}));

test('a PDF whose pane changes its width keeps the text of its pages while they are drawn anew', () => withPage(h, [itemAt(P, MAIN)] as const, async (o) => {
  const page = o.page, group = page.locator('.rv-cols[role="group"]'), wrap = page.locator('.rv-pdf .pdf-wrap');
  await group.locator('button', { hasText: 'Both' }).click();
  await ready(page);
  await page.evaluate(() => {
    const w = window as unknown as { gone: number };
    w.gone = 0;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n instanceof HTMLElement && n.classList.contains('textLayer')) w.gone++; })
      .observe(document.querySelector('.rv-pdf .pdf-pages')!, { childList: true, subtree: true });
  });
  // a slow computer, where a page let go too soon would be seen to go
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  for (const cols of ['PDF', 'Both', 'PDF', 'Both', 'PDF', 'Both']) {
    const before = await wrap.getAttribute('data-scale');
    await group.locator('button', { hasText: cols }).click();
    await until(async () => await wrap.getAttribute('data-scale') !== before, `${cols}: the pages are fitted to the new width`);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
  }
  assert.equal(await page.evaluate(() => (window as unknown as { gone: number }).gone), 0, 'no page near the view lost its text');
}));

test('a .tex in review is reviewed as before: its comments are its own round', () => withPage(h, [itemAt(P, RESULTS)] as const, async (o) => {
  const page = o.page;
  await ready(page);
  const it = await h.item(P, RESULTS);
  assert.equal(it.state, 'needs_review');
  assert.equal(flat(await page.locator('.titlerow .pill.state').textContent()), 'Needs review');
  assert.equal(await page.locator('.review .decide button[data-act="approve"]').count(), 1);
  assert.equal(await page.locator('.rv-standing').count(), 0);
  assert.equal(await page.locator('.margin .cmt-group[data-group="sent"]').count(), 0, 'the paper\'s comments are the paper\'s page\'s');
  await selectWords(page, '.rv-src pre', 'error', 'third');
  await comment(page, 'On which split?');
  assert.deepEqual(await places(page, 'unsent'), ['Line 2']);
  const before = (await paper()).comments.length;
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await h.item(P, RESULTS))?.comments?.length === 1, 'the hub holds it on the section');
  assert.equal((await h.item(P, RESULTS)).state, 'commented');
  assert.equal((await paper()).comments.length, before, 'nothing of it goes to the paper');
}));

test('a source that comes into review keeps its unsent comment, which goes with its round', () => withPage(h, [itemAt(P, doc(WT, 'paper/refs.bib'))] as const, async (o) => {
  const page = o.page, BIB = doc(WT, 'paper/refs.bib');
  await page.locator('.review[data-ready] .rv-doc pre').waitFor();
  assert.equal(flat(await page.locator('.titlerow .pill.state').textContent()), 'Open for comments', 'a .bib of the paper takes comments too');
  assert.equal(flat(await page.locator('.rv-standing[data-paper]').textContent()), 'Open for your comments at any time; it waits for no approval. Select words, then Send: the writer works each one into the paper.');
  await selectWords(page, '.rv-doc pre', 'Depth', 'prediction');
  await comment(page, 'Cite the journal version.');
  await page.locator('.rv-doc mark.hl[data-draft]').waitFor();
  // the writer changes it: it is in review now, and the comment stays, found again where its words are
  h.write(P, BIB, '% the references\n@article{eigen,\n  title={Depth map prediction},\n}\n');
  await page.locator('.review:not([data-ro]) .titlerow .pill.state', { hasText: 'Needs review' }).waitFor();
  await until(async () => (await places(page, 'unsent'))[0] === 'Line 3', 'the passage is found again a line lower');
  await page.locator('button[data-act="send"]').click();
  const c = await until(async () => (await h.item(P, BIB))?.comments?.[0], 'the hub holds it on refs.bib');
  assert.deepEqual(c.anchor.lines, [3, 3]);
  assert.equal(c.anchor.file, undefined);
}));

test('the merged paper stays read only', () => withPage(h, [itemAt(ONLY, ':openspec/paper/main.tex')] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ro][data-ready]').waitFor();
  assert.equal(flat(await page.locator('.titlerow .pill.state').textContent()), 'Not in review');
  assert.equal(await page.locator('.margin').count(), 0, 'no comment');
  assert.equal(await page.locator('.rv-standing').count(), 0);
}));

test('in a phone\'s window, the source and the PDF of a section take comments one at a time', () => onPhone(h, itemAt(P, METHOD), async (o) => {
  const page = o.page, says = async () => flat(await page.locator('.ph-foot .ph-says').textContent());
  await page.locator('.review[data-ready] .rv-src pre.plain').waitFor();
  assert.equal(await page.locator('.rv-pdf').isVisible(), false, 'one view at a time');
  assert.match(flat(await page.locator('.ph-foot .ph-comments').textContent()), /^Comments/);
  await shot(page, 'phone-source');
  // a line of the source
  const w = await page.locator('.rv-src pre').evaluate((root) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = (n as Text).data.indexOf('indoor split');
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 6);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    return null;
  });
  await tapAt(page, w!.x, w!.y);
  await until(async () => /line 2/.test(await says()), 'the line is picked');
  await shot(page, 'phone-source-picked');
  await tap(page, '.ph-foot [data-act="sel-comment"]');
  await write(page, 'Which split?');
  await tap(page, '.composer .btn-primary');
  await until(async () => flat(await page.locator('.ph-foot .ph-comments').textContent()) === 'Comments 1', 'the foot counts it');
  // the PDF, a line of it
  await tap(page, '[data-pane="pdf"]');
  await page.locator('.rv-pdf .pdf-sheet[data-at="1"] .textLayer span').first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(300);
  const at = await page.locator('.rv-pdf .pdf-sheet[data-at="1"] .textLayer').evaluate((layer) => {
    const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = (n as Text).data.indexOf('night split');
      if (i < 0) continue;
      (n.parentElement as HTMLElement).scrollIntoView({ block: 'center' });
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 5);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    return null;
  });
  await tapAt(page, at!.x, at!.y);
  await until(async () => /page 2/.test(await says()), 'the line of the PDF is picked');
  await tap(page, '.ph-foot [data-act="sel-comment"]');
  await write(page, 'By how much?');
  await tap(page, '.composer .btn-primary');
  await until(async () => flat(await page.locator('.ph-foot .ph-comments').textContent()) === 'Comments 2', 'the foot counts both');
  await shot(page, 'phone-pdf');
  // the comments' own view lists them both, with the paper's sent ones
  await tap(page, '.ph-foot .ph-comments');
  assert.deepEqual(await places(page, 'unsent'), ['02-method.tex · line 2', 'Page 2 · this line'.replace('this line', (await places(page, 'unsent'))[1]!.split(' · ')[1]!)]);
  await shot(page, 'phone-comments');
  // a card of the source shows the source again
  await tap(page, '.margin .cmt-group[data-group="unsent"] .cmt[data-file]');
  await until(async () => page.locator('.rv-src').isVisible(), 'the source is shown again');
  await tap(page, '[data-act="send"]');
  await until(async () => { const cs = (await paper())?.comments ?? []; return cs.some((c: any) => c.text === 'Which split?' && c.anchor.file === 'openspec/paper/sections/02-method.tex') && cs.some((c: any) => c.text === 'By how much?' && c.anchor.page === 2); }, 'both reach the paper');
  assert.deepEqual(o.trouble, []);
}));
