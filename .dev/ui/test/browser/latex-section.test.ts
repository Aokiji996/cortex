// A section's `.tex` is reviewed beside the whole paper's PDF (master: "it's not the single pdf, it
// should be the full pdf at the correct position"): the PDF pane shows `paper/main.pdf` and names it;
// it opens at the section's place, where the source's first words stand, before master does
// anything; the review's head counts the PDF's changes inside the section's span only, while a
// change on another page is still drawn there; a section whose words are not in the PDF opens at the
// PDF's top and says so in one line. No PDF pane says what differs in a line or labels its pages;
// the head's path never runs under the state beside it. A source that is not in review stands beside
// the same PDF its review would: of two documents in one folder, the one that names it.
//
// The hub answers the whole document's PDF for `file?compiled=1` of a section and names it, by its path
// from the worktree's top, in `X-Hub-Compiled` (contract, "A latex item's compiled PDF").
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub;
const P = 'depth-paper', WT = 'write-paper';
/** The whole paper's PDF, as the pane names it: by its path in the `openspec` folder. */
const MAIN = 'paper/main.pdf';
const TEX = doc(WT, 'paper/sections/02-method.tex'), LOST = doc(WT, 'paper/sections/09-outlook.tex');
const at = (item: string) => itemAt(P, item);
/** The PDF the hub names for a latex item's review (`X-Hub-Compiled`), and its hash. */
const compiled = async (item: string) => {
  const res = await fetch(`${h.url}/v1/projects/${P}/file?item=${encodeURIComponent(item)}&compiled=1`, { method: 'HEAD' });
  return { path: res.headers.get('X-Hub-Compiled'), hash: res.headers.get('X-Hub-Hash') };
};

const METHOD = [
  ['We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work', 'and report the relative error on every room.'],
  ['The encoder is frozen for the first five epochs', 'then the whole network is trained with a smaller rate', 'until the validation error stops falling.'],
  ['On the night split the error grows by a third', 'mostly on glass walls and mirrors in the rooms', 'which a mask will cover in the next round.'],
];
const notes = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `% ${tag} note ${i + 1}`);
/** The section's source: its heading and three paragraphs, between runs of comments. */
const texOf = (p: string[][]) => ['\\section{Method}', ...p[0]!, ...notes(8, 'first'), ...p[1]!, ...notes(8, 'second'), ...p[2]!, '% the end'].join('\n') + '\n';
/** The whole paper: a title page, the introduction, the method over two pages, the results, the conclusion. */
const paperOf = (p: string[][], results = 'falls') => pdfOf([
  ['Depth for indoor scenes', 'Abstract', 'A single network reads the depth of a room from one picture.'],
  ['1 Introduction', 'A robot that moves through a flat needs the depth of what it sees.', 'Earlier systems need many pictures of the same room to tell it.'],
  ['2 Method', ...p[0]!, ...p[1]!],
  p[2]!,
  ['3 Results', `On the test rooms the relative error ${results} with every epoch.`, 'The table lists each room with its error.'],
  ['4 Conclusion', 'One picture is enough to read the depth of a room.', 'Glass and mirrors stay the hardest part.'],
]);
const NEXT = METHOD.map((p) => p.map((l) => l.replace('first five epochs', 'first ten epochs')));
/** The PDF pane's scroller, and one of its pages (counted from 0). */
const pane = (page: Page) => page.locator('.rv-pdf .pane-scroll');
const sheet = (page: Page, p: number) => page.locator(`.rv-pdf .pdf-sheet[data-at="${p}"]`);

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc(WT, 'paper/main.tex'), '\\documentclass{article}\n\\begin{document}\n\\input{sections/01-intro}\n\\input{sections/02-method}\n\\end{document}\n');
  h.write(P, TEX, texOf(METHOD));
  h.write(P, LOST, '\\section{Outlook}\nA later version may read the depth of a street from a moving car,\nwhere the light changes with every hour of the day.\n');
  h.write(P, doc(WT, MAIN), paperOf(METHOD));            // built after its sources
});
after(async () => { await closeChrome(); await h.stop(); });

test('a section in the middle of a six-page paper: the pane names main.pdf and opens with the section\'s first words in view', () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  assert.equal((await compiled(TEX)).path, `openspec/${MAIN}`, 'the hub names the whole paper\'s PDF, from the worktree\'s top');
  await page.goto(`${h.url}/${at(TEX)}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-section="3-4"]').waitFor({ timeout: 20000 });
  assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), MAIN, 'the head names the whole paper\'s PDF, not the section\'s name with .pdf');
  assert.equal(await page.locator('.rv-pdf .pdf-wrap').getAttribute('data-pages'), '6', 'the whole PDF is shown');
  // before master does anything: page 3, where "2 Method" stands, is at the top of the pane
  await until(async () => {
    const [s, b] = [await sheet(page, 2).boundingBox(), await pane(page).boundingBox()];
    return !!s && !!b && s.y > b.y - s.height * 0.25 && s.y < b.y + b.height * 0.4;
  }, 'page 3 of the paper stands at the top of the PDF pane');
  assert.ok(await pane(page).evaluate((el) => el.scrollTop) > 500, 'the PDF was scrolled past the title page and the introduction');
  await sheet(page, 2).locator('.pdf-here').waitFor();
  const here = await sheet(page, 2).locator('.pdf-here').boundingBox(), box = (await pane(page).boundingBox())!;
  assert.ok(here && here.y >= box.y && here.y < box.y + box.height * 0.6, 'the section\'s first words are in view');
  assert.deepEqual((await page.locator('.rv-pdf .pdf-line').allTextContents()).map(flat), ['No PDF at the merge base to compare with: it is shown whole.'], 'the one line: why nothing is compared');
  assert.equal(await page.locator('.rv-pdf :is(.pdf-label, .pdf-more)').count(), 0, 'no label above a page, no list');
  // it keeps following the place master reads in the source: a click on the last paragraph brings page 4
  const point = await page.locator('.rv-src pre.plain').evaluate((el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = (n as Text).data.indexOf('glass walls');
      if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 2); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2] as [number, number]; }
    }
    throw new Error('no glass walls in the source');
  });
  await page.mouse.click(...point);
  await sheet(page, 3).locator('.pdf-here').waitFor();
  // the head's path stops before the state beside it, with an ellipsis if it must: nothing is drawn under the chip
  const crumb = (await page.locator('.review .titlerow .crumb').boundingBox())!, chip = (await page.locator('.review .titlerow .pill.state').boundingBox())!;
  assert.ok(crumb.x + crumb.width <= chip.x + 0.5, `the path ends at ${crumb.x + crumb.width}, the state starts at ${chip.x}`);
  assert.equal(flat(await page.locator('.review .titlerow .crumb').textContent()), `${P}/${WT}/paper/sections/02-method.tex`);
}));

test('the head counts only the PDF\'s changes inside the section\'s span; a change on another page is drawn and not counted', async () => {
  // approved beside the paper as it was; then the section changes ("five" to "ten" on page 3) and so does the results page
  const was = paperOf(METHOD), now = paperOf(NEXT, 'rises');
  await h.http('POST', `/v1/projects/${P}/approve`, { item: TEX, hash: await h.hash(P, TEX), compiled: (await compiled(TEX)).hash });
  await h.http('POST', `/v1/projects/${P}/send`, {});
  const kept = await fetch(`${h.url}/v1/projects/${P}/file?item=${encodeURIComponent(TEX)}&compiled=1&base=1`);
  assert.ok(Buffer.from(await kept.arrayBuffer()).equals(was), 'the hub keeps the whole paper\'s PDF as master approved the section beside it');
  h.write(P, TEX, texOf(NEXT));
  h.write(P, doc(WT, MAIN), now);
  await withPage(h, [''] as const, async (o) => {
    const page = o.page;
    await page.goto(`${h.url}/${at(TEX)}`);
    await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="done"][data-section="3-4"]').waitFor({ timeout: 20000 });
    assert.equal(flat(await page.locator('.review .diffbox .dfn').textContent()), '1 change in the source · 1 change in the PDF', 'the results page\'s change is not counted');
    assert.equal(await sheet(page, 2).getAttribute('data-df'), 'changed');
    assert.equal(await sheet(page, 2).getAttribute('data-span'), 'in');
    assert.equal(await sheet(page, 4).getAttribute('data-df'), 'changed', 'the change on the results page is drawn where master scrolls to it');
    assert.equal(await sheet(page, 4).getAttribute('data-span'), 'out');
    assert.equal(await page.locator('.rv-pdf [data-stop]').count(), 1, 'n and p stop at the section\'s change only');
    await until(async () => (await sheet(page, 2).locator('ins.df').allTextContents()).join(' ') === 'ten', 'the new word is green on page 3');
    assert.equal(await page.locator('.rv-pdf :is(.pdf-line, .pdf-label, .pdf-more)').count(), 0);
    // a comment on a region of the PDF belongs to the section's item, with the page of the whole PDF
    await page.locator('.rv-pdf .pdf-mark').click();
    const pg = (await sheet(page, 2).locator('.pdf-pg').boundingBox())!, box = (await pane(page).boundingBox())!;
    const y = Math.max(box.y + 60, pg.y + 40);
    await page.mouse.move(pg.x + 80, y);
    await page.mouse.down();
    await page.mouse.move(pg.x + 220, y + 40, { steps: 4 });
    await page.mouse.up();
    await page.locator('.sel-menu button', { hasText: 'Comment' }).first().click();
    await page.locator('.composer textarea').fill('Say which epochs.');
    await page.locator('.composer button', { hasText: 'Add' }).click();
    await sheet(page, 2).locator('.pdf-region[data-draft]').waitFor();
    const draft = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k) ?? '').find((v) => v.includes('Say which epochs.')) ?? '');
    assert.match(draft, /"page":3/, 'the region names page 3 of the whole PDF');
  });
});

test('a section whose words are not in the paper\'s PDF: it opens at the top and one line says so', () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  await page.goto(`${h.url}/${at(LOST)}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-section="none"]').waitFor({ timeout: 20000 });
  assert.equal(flat(await page.locator('.rv-pdf .pdf-noplace').textContent()), `The place of this section was not found in ${MAIN}: it is shown from its top.`);
  assert.equal(await pane(page).evaluate((el) => el.scrollTop), 0);
  // and it stays there: a few words in common with another page ("read the depth of a") are no place to follow the source to
  await page.locator('.rv-src .pane-scroll').first().evaluate((el) => { el.dispatchEvent(new Event('scroll')); });
  await page.waitForTimeout(600);
  assert.equal(await pane(page).evaluate((el) => el.scrollTop), 0, 'the PDF keeps its top when the source is scrolled');
  assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), MAIN);
}));

test('two documents in one folder: a part that is not in review stands beside the PDF of the one that names it, as its review does', async () => {
  const TALK = 'talk', PART = doc(TALK, 'paper/talk/parts/01-opening.tex'), SLIDES = 'paper/talk/slides.pdf';
  const whole = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\\end{document}\n`;
  // what is merged: the handout comes first by name and names no part; the slides take the part in
  h.write(P, doc('', 'paper/talk/handout.tex'), whole('A page to take home.\n'));
  h.write(P, doc('', 'paper/talk/slides.tex'), whole('\\input{parts/01-opening}\n'));
  h.write(P, doc('', 'paper/talk/parts/01-opening.tex'), 'One picture is enough to read the depth of a room.\n');
  h.write(P, doc('', 'paper/talk/handout.pdf'), pdfOf([['Handout', 'A page to take home.']]));
  h.write(P, doc('', SLIDES), pdfOf([['Slides', 'One picture is enough to read the depth of a room.']]));
  await h.agent(P, TALK, 'cx');                          // a worktree that starts from what is merged: nothing of it waits
  assert.equal(await h.item(P, PART), undefined, 'the part is as merged: not in review');
  await withPage(h, [''] as const, async (o) => {
    const page = o.page;
    await page.goto(`${h.url}/${at(PART)}`);
    await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-pages="1"]').waitFor({ timeout: 20000 });
    assert.equal(flat(await page.locator('.review .titlerow .pill.state').textContent()), 'Not in review');
    assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), SLIDES, 'the document that names the part, not the first by name');
    await until(async () => flat(await page.locator('.rv-pdf .pdf-sheet').first().textContent()).includes('Slides'), 'the slides are drawn');
    // changed in the worktree, the part waits, and the hub picks the PDF by the same rule: the view becomes the review beside the same file
    h.write(P, PART, 'One picture is enough to read the depth of a room.\nTwo make it sure.\n');
    assert.equal((await compiled(PART)).path, `openspec/${SLIDES}`, 'the hub names the same PDF for the review of this part');
    await page.locator('.review[data-ready] .titlerow .pill.state:not(:text-is("Not in review"))').waitFor({ timeout: 20000 });
    await until(async () => flat(await page.locator('.rv-pdf .pdf-name').textContent()) === SLIDES, 'the review names the same PDF');
  });
});
