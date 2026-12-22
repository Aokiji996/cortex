// A LaTeX section under review: its source with line numbers on the left, its compiled PDF drawn on
// the right; a passage of the source gives its exact lines; a box on the PDF gives the page, the
// box, the words under it and the lines of the source where they stand; a PDF older than the source
// says so; no PDF beside it is said; after an approval, the source's changes drawn in place (a
// removed line struck between the lines, a changed word), the same lines for a comment with the
// changes shown or hidden, the choice kept, and where master is in the source told for the PDF.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf, SAMPLE_TEX } from '../sample.ts';

let h: Hub, cc: StandIn;
const WT = 'add-paper';
const ITEM = doc(WT, 'paper/sections/02-method.tex'), BARE = doc(WT, 'paper/sections/03-results.tex');
const at = (item: string) => itemAt('demo', item);
const item = (name: string) => h.item('demo', name);
const PDF = pdfOf([['Method', 'We train a depth network on the indoor split', 'with the scale-invariant loss [1].', 'The encoder is frozen for the first five epochs.']]);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', ITEM, SAMPLE_TEX);
  h.write('demo', doc(WT, 'paper/sections/02-method.pdf'), PDF);      // built after the source was last changed
  h.write('demo', BARE, '\\section{Results}\nNo build yet.\n');
  cc = await h.agent('demo', WT, 'cc');
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

test('the source with its line numbers on the left, the PDF drawn on the right', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  const pre = page.locator('.rv-src pre.plain');
  await pre.waitFor();
  assert.equal(await pre.textContent(), SAMPLE_TEX, 'the source, every character, as text');
  assert.equal(await page.locator('.rv-src .src-nums span').count(), SAMPLE_TEX.split('\n').length - 1);
  assert.equal(flat(await page.locator('.rv-src .src-nums span').nth(2).textContent()), '3');
  await page.locator('.rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  assert.match(flat(await page.locator('.rv-pdf .pdf-name').textContent()), /^paper\/sections\/02-method\.pdf$/);
  assert.equal(await page.locator('.pdf-stale').count(), 0, 'a PDF built after the source is not called old');
  const boxes = await page.evaluate(() => ['.rv-src', '.rv-pdf'].map((s) => document.querySelector(s)!.getBoundingClientRect().left));
  assert.ok(boxes[0]! < boxes[1]!, 'the source stands left of the PDF');
}));

test('a passage of the source gives its exact lines', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.rv-src pre.plain').waitFor();
  await selectWords(page, '.rv-src pre.plain', 'scale-invariant', 'The encoder');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  assert.match(flat(await page.locator('.composer .cmt-where').textContent()), /^Lines 4–5$/);
  await page.locator('.composer textarea').fill('Cite the loss properly.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.rv-src mark.hl[data-draft]').first().waitFor();      // marked while it is not sent
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item(ITEM))?.comments?.length === 1, 'the hub holds the comment');
  const c = (await item(ITEM)).comments[0];
  assert.deepEqual(c.anchor.lines, [4, 5]);
  assert.equal(c.anchor.quote, 'scale-invariant loss~\\cite{eigen2014}. The encoder');
  await noCommentShown(page, 'demo', ITEM, 1);          // sent: no mark in the source, no card in the margin
}));

test('a box on the PDF gives the page, the box, the words under it, and the lines of the source where they stand', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await cc.review(ITEM);                                // the earlier comment is dealt with
  const pg = page.locator('.rv-pdf .pdf-sheet[data-at="0"] .pdf-pg');
  await pg.locator('.textLayer').waitFor();
  const b = (await pg.boundingBox())!;
  await page.locator('.rv-pdf .pdf-mark').click();
  await page.mouse.move(b.x + 0.08 * b.width, b.y + 0.095 * b.height);
  await page.mouse.down();
  await page.mouse.move(b.x + 0.8 * b.width, b.y + 0.135 * b.height, { steps: 6 });
  await page.mouse.up();
  await page.locator('.sel-menu[data-region] button[data-act="sel-comment"]').click();      // the region's menu: Comment, Explain, Approve
  await page.locator('.composer').waitFor();
  assert.match(flat(await page.locator('.composer .cmt-where').textContent()), /· lines 3–4 of the source$/);
  await page.locator('.composer textarea').fill('Which network?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.rv-pdf .pdf-region[data-draft]').waitFor();      // drawn while it is not sent
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item(ITEM))?.comments?.length === 1, 'the hub holds the comment');
  const c = (await item(ITEM)).comments[0];
  assert.equal(c.anchor.page, 1);
  assert.equal(c.anchor.rect.length, 4);
  assert.equal(c.anchor.quote, 'We train a depth network on the indoor split with the scale-invariant loss [1].');
  assert.deepEqual(c.anchor.lines, [3, 4]);
  await noCommentShown(page, 'demo', ITEM, 1);          // sent: no box on the PDF, no card in the margin
}));

test('a PDF older than its source says so', () => withPage(h, [''] as const, async (o) => {
  h.write('demo', ITEM, SAMPLE_TEX);                     // the source is saved again after the build, before the review opens
  await o.page.goto(`${h.url}/${at(ITEM)}`);
  await o.page.locator('.rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  assert.equal(flat(await o.page.locator('.rv-pdf .pdf-stale').textContent()), 'This PDF was built before the last change of the source.');
}));

test('no PDF beside the source is said, with its name', () => withPage(h, [''] as const, async (o) => {
  o.expect.push(/compiled=1/);                           // said before the source opens: the hub answers 404 for its PDF
  const page = o.page;
  await page.goto(`${h.url}/${at(BARE)}`);
  await page.locator('.rv-src pre.plain').waitFor();
  assert.match(flat(await page.locator('.pdf-missing').textContent()), /^No PDF beside it: paper\/sections\/03-results\.pdf\./);
  assert.equal(await page.locator('.rv-pdf canvas').count(), 0);
}));

const EDITED = SAMPLE_TEX.replace('% the method in one paragraph\n', '').replace('five epochs', 'ten epochs');

test('after an approval and an edit, the source shows its changes in place, with no Diff tab', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.rv-src pre.plain').waitFor();
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  h.write('demo', ITEM, EDITED);
  await page.goto(`${h.url}/${at(ITEM)}`);
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  assert.equal(await page.locator('.rv-src .tab, .diffpane').count(), 0, 'no tabs, no pane');
  assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), '2 changes since your approval');
  assert.equal(await page.locator('.rv-src del.df-x.df-line').textContent(), '% the method in one paragraph\n');
  assert.deepEqual(await page.locator('.rv-src del.df-x:not(.df-line)').allTextContents(), ['five']);
  assert.deepEqual(await page.locator('.rv-src ins.df').allTextContents(), ['ten']);
  assert.deepEqual(await page.locator('.rv-src .src-nums span:not([data-del])').allTextContents(), ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.deepEqual(await page.locator('.rv-src .src-nums span[data-del]').allTextContents(), ['−']);
  assert.deepEqual(await page.locator('.rv-src .src-nums span[data-df="changed"]').allTextContents(), ['4']);
  const nowText = await page.locator('.rv-src pre.plain').evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll('.df-x')) x.remove(); return c.textContent; });
  assert.equal(nowText, EDITED, 'the text without what was removed is the file');
}));

test('a word selected on a changed line gives the same lines with the changes shown and hidden; hidden is kept over a reload', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.rv-src ins.df').waitFor();
  const lines = async () => {
    await selectWords(page, '.rv-src pre.plain', 'frozen');
    await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
    const where = flat(await page.locator('.composer .cmt-where').textContent());
    await page.locator('.composer button', { hasText: 'Cancel' }).click();
    return where;
  };
  assert.match(await lines(), /^Line 4$/);
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('.rv-src del.df-x.df-line').isVisible(), false, 'the removed line is gone');
  assert.equal(await page.locator('.rv-src .src-nums span[data-del]').isVisible(), false);
  assert.match(await lines(), /^Line 4$/);
  await page.reload();
  await page.locator('.diffbox button[data-act="diff"][aria-pressed="false"]').waitFor();
  assert.equal(await page.locator('.rv-src del.df-x.df-line').isVisible(), false, 'still hidden after a reload');
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('.rv-src del.df-x.df-line').isVisible(), true);
}));

test('where master is in the source is told: a click on a line, a step to a change, a scroll', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page, src = page.locator('.rv-src');
  await page.locator('.rv-src ins.df').waitFor();
  await page.mouse.click(...(await page.locator('.rv-src pre.plain').evaluate((el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = (n as Text).data.indexOf('encoder');
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 2); r.setEnd(n, i + 3); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2] as [number, number]; }
    }
    throw new Error('no encoder');
  })));
  await until(async () => (await src.getAttribute('data-at')) === '4-4' && (await src.getAttribute('data-by')) === 'click', 'a click on line 4 is told');
  await page.locator('.diffbox .dfa[aria-label="Next change"]').click();
  await until(async () => (await src.getAttribute('data-by')) === 'step', 'the step is told');
  assert.equal(await src.getAttribute('data-at'), '2-2', 'the first change only removed a line: the line now after it');
  await page.locator('.diffbox .dfa[aria-label="Next change"]').click();
  await until(async () => (await src.getAttribute('data-at')) === '4-4', 'the second change is line 4');
  const LONG = doc(WT, 'paper/long/05-long.tex');
  h.write('demo', LONG, Array.from({ length: 200 }, (_, i) => `Line ${i + 1} of a long section.`).join('\n') + '\n');
  o.expect.push(/compiled=1/);
  await page.goto(`${h.url}/${at(LONG)}`);
  await page.locator('.rv-src pre.plain').waitFor();
  await until(async () => /^1-\d+$/.test((await src.getAttribute('data-view')) ?? ''), 'the lines in view are told');
  await page.locator('.rv-src .pane-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight / 2 - el.clientHeight / 2; });
  await until(async () => { const m = /^(\d+)-(\d+)$/.exec((await src.getAttribute('data-view')) ?? ''); return !!m && Number(m[1]) > 60 && Number(m[2]) < 160; }, 'scrolled to the middle, the lines in view are told anew');
}));

test('a change of the source alone leaves its PDF as it is, at the place master reads', () => withPage(h, [''] as const, async (o) => {
  const page = o.page, scroller = page.locator('.rv-pdf .pane-scroll'), TEX = doc(WT, 'paper/long/04-long.tex');
  h.write('demo', TEX, SAMPLE_TEX);
  h.write('demo', doc(WT, 'paper/long/04-long.pdf'), pdfOf(Array.from({ length: 30 }, (_, i) => [`Page ${i + 1} of the long section.`])));
  await page.goto(`${h.url}/${at(TEX)}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  await page.locator('.rv-pdf .pdf-sheet[data-at="17"]').scrollIntoViewIfNeeded();
  await page.locator('.rv-pdf .pdf-sheet[data-at="17"] .textLayer').waitFor();
  const before = await scroller.evaluate((el) => el.scrollTop);
  const topOf = () => page.locator('.rv-pdf .pdf-sheet[data-at="17"]').evaluate((el) => el.getBoundingClientRect().top);
  const was = await topOf();
  const canvas = await page.locator('.rv-pdf .pdf-sheet[data-at="17"] canvas').elementHandle();
  assert.ok(before > 5000, `scrolled down: ${before}`);
  h.write('demo', TEX, SAMPLE_TEX + '\nOne more line.\n');
  await until(async () => (await page.locator('.rv-src pre.plain').textContent())?.includes('One more line'), 'the source is read anew', 20000);
  await page.waitForTimeout(400);
  const now = await topOf();
  assert.ok(Math.abs(now - was) < 80, `page 18 stays where it stood: its top ${was} then ${now}`);
  assert.ok(await canvas!.evaluate((c) => c.isConnected), 'the PDF was not drawn anew');
}));

test('a PDF built anew from a source left as approved has a diff of its own: counted in the head, h hides and shows it, n steps to it', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page, T = doc(WT, 'paper/sections/06-pdfonly.tex'), P = doc(WT, 'paper/sections/06-pdfonly.pdf');
  h.write('demo', T, SAMPLE_TEX);
  h.write('demo', P, pdfOf([['Results', 'The loss is lower on the indoor split.']]));
  await page.goto(`${h.url}/${at(T)}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  h.write('demo', P, pdfOf([['Results', 'The loss is higher on the indoor split.']]));      // a figure redrawn, a .bib entry: the PDF alone is built anew
  await cc.review(T);                                   // a PDF beside its source never waits by itself: its holder puts the section in review
  await page.goto(`${h.url}/${at(T)}`);
  const box = page.locator('.diffbox[data-state="changed"]');
  await box.waitFor({ timeout: 20000 });
  assert.match(flat(await box.locator('.dfn').textContent()), /^No change in the source · \d+ changes? in the PDF$/);
  assert.equal(await page.locator('.rv-src ins.df, .rv-src del.df-x').count(), 0, 'the source reads as approved');
  await until(async () => (await page.locator('.rv-pdf ins.df').count()) > 0, 'the new words are green on the PDF');
  assert.equal(await page.locator('.rv-pdf :is(.pdf-line, .pdf-label, .pdf-more)').count(), 0, 'the PDF beside a source says its changes on its pages only');
  await page.keyboard.press('h');
  await until(async () => (await page.locator('.rv-pdf .pdf-wrap').getAttribute('data-diff')) === 'off', 'h hides the PDF diff');
  assert.equal(await box.locator('button[data-act="diff"]').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('.toast', { hasText: 'as you approved' }).count(), 0, 'no word that it reads as approved');
  await page.keyboard.press('n');
  await until(async () => (await page.locator('.rv-pdf .pdf-wrap').getAttribute('data-diff')) === 'on', 'n shows the changes again');
  await page.locator('.rv-pdf .df-cur').waitFor();
  assert.match(flat(await box.locator('.dfn').textContent()), /^No change in the source · 1 of \d+ changes? in the PDF$/);
}));

test('a step to a change on a long line scrolls the source sideways to the changed word, and the head keeps the file\'s name whole', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page, T = doc(WT, 'paper/sections/07-wide-method.tex'), P = doc(WT, 'paper/sections/07-wide-method.pdf');
  const LONG = '\\section{Wide}\n% one paragraph on one line\n' + 'We train the network on the indoor split, '.repeat(12) + 'for the first five epochs.\n';
  h.write('demo', T, LONG);
  h.write('demo', P, PDF);
  await page.goto(`${h.url}/${at(T)}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-sheet[data-at="0"] canvas').waitFor();
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  h.write('demo', T, LONG.replace('{Wide}', '{Wider}').replace('five epochs', 'ten epochs'));
  await page.goto(`${h.url}/${at(T)}`);
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  const pre = page.locator('.rv-src pre.plain');
  const seen = (word: string) => pre.evaluate((el, w) => {
    const m = [...el.querySelectorAll('ins.df')].find((x) => x.textContent === w)!, r = m.getBoundingClientRect(), b = el.getBoundingClientRect();
    return r.left >= b.left && r.right <= b.left + el.clientWidth;
  }, word);
  assert.ok(await pre.evaluate((el) => el.scrollWidth > el.clientWidth + 200), 'the long line runs past the pane');
  assert.equal(await seen('Wider'), true);
  assert.equal(await seen('ten'), false, 'past the pane before a step');
  await page.keyboard.press('n');
  assert.equal(await seen('Wider'), true, 'the first change, at the line\'s start');
  await page.keyboard.press('n');
  assert.equal(await seen('ten'), true, 'n brings the changed word at the end of the long line into view');
  assert.ok(await pre.evaluate((el) => el.scrollLeft > 0));
  await page.keyboard.press('p');
  assert.equal(await seen('Wider'), true, 'p goes back to the line\'s start');
  const name = page.locator('.review .titlerow .crumb-name');
  assert.equal(flat(await name.textContent()), '07-wide-method.tex');
  assert.ok(await name.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.closest('.crumb')!.getBoundingClientRect().right + 1), 'the file\'s name is shown whole');
  assert.equal(flat(await page.locator('.review .titlerow .crumb-item').getAttribute('title')), 'paper/sections/07-wide-method.tex');
}));
