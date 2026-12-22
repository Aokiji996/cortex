// The build of a LaTeX document, said beside its source. The hub builds a document's PDF by itself
// whenever a file it is built from changes (contract, "Builds"), and the page says what the hub
// answers of it: while the document waits or is being built, one quiet line over the PDF from
// before; for a build that failed, that the PDF shown is the last good one, with the log's error
// lines; nothing for a built document. When a build ends, the new PDF is read without a reload of
// the page, and an unsent comment holds that read back until master's Reload. A source with no PDF
// yet says the same in the place of "No PDF beside it". A hub that knows no builds changes nothing.
//
// The stand-in hub builds nothing: a test sets a document's build (`h.fake.build`) and writes its PDF.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf, SAMPLE_TEX } from '../sample.ts';

let h: Hub, cc: StandIn;
const P = 'depth-paper', WT = 'write-paper', NEW = 'new-paper';
const MAIN_TEX = 'openspec/paper/main.tex';
const ITEM = doc(WT, 'paper/sections/02-method.tex'), FIRST = doc(NEW, 'paper/sections/01-intro.tex');
const at = (item: string) => itemAt(P, item);
const paper = (last: string) => pdfOf([['Method', 'We train a depth network on the indoor split', 'with the scale-invariant loss [1].', last]]);
const OLD = paper('The encoder is frozen for the first five epochs.'), FRESH = paper('The encoder is frozen for the first ten epochs.');
const MAIN = '\\documentclass{article}\n\\begin{document}\n\\input{sections/01-intro}\n\\input{sections/02-method}\n\\end{document}\n';
const note = (page: Page) => page.locator('.rv-pdf .pdf-build');
const pdfWords = async (page: Page) => flat(await page.locator('.rv-pdf .pdf-sheet[data-at="0"] .textLayer').textContent().catch(() => ''));
/** The source and the PDF from before are drawn. */
async function shown(page: Page): Promise<void> {
  await page.locator('.rv-src pre.plain').waitFor();
  await page.locator('.rv-pdf .pdf-sheet[data-at="0"] .textLayer').waitFor();
}

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc(WT, 'paper/main.tex'), MAIN);
  h.write(P, ITEM, SAMPLE_TEX);
  h.write(P, doc(WT, 'paper/main.pdf'), OLD);            // built after its sources
  h.write(P, doc(NEW, 'paper/main.tex'), MAIN);          // a paper that was never built
  h.write(P, FIRST, '\\section{Introduction}\nA robot needs the depth of what it sees.\n');
  cc = await h.agent(P, WT, 'cc');
  await cc.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a built document, and one the hub says nothing of, show the PDF with no word on its build', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  assert.equal(await note(page).count(), 0, 'the hub answers no build: nothing is said');
  h.fake.build(P, WT, MAIN_TEX, 'built');
  await page.goto(`${h.url}/#/inbox`);
  await page.goto(`${h.url}/${at(ITEM)}`);
  await shown(page);
  assert.equal(await note(page).count(), 0, 'a built document needs no word');
  assert.equal(await page.locator('.rv-pdf .pdf-stale').count(), 0);
}));

test('while the document waits or is being built, one line says so over the PDF from before', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  for (const state of ['waiting', 'building'] as const) {
    h.fake.build(P, WT, MAIN_TEX, state);                // the stream tells the page: no reload
    await note(page).waitFor();
    assert.equal(await note(page).getAttribute('data-state'), 'building');
    assert.equal(flat(await note(page).textContent()), 'This PDF is being built anew. The one shown is from before the last change.');
    assert.equal(await page.locator('.rv-pdf .build-errors').count(), 0);
    assert.match(await pdfWords(page), /first five epochs/, 'the PDF from before stays shown');
    h.fake.build(P, WT, MAIN_TEX, 'built');
    await note(page).waitFor({ state: 'detached' });
  }
}));

test('a build of another worktree, or of another project, says nothing here', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  h.fake.build(P, NEW, MAIN_TEX, 'building');
  h.fake.build(P, WT, 'openspec/talk/slides.tex', 'failed', { errors: ['./slides.tex:3: Undefined control sequence.'] });      // another document of the worktree
  await page.waitForTimeout(400);
  assert.equal(await note(page).count(), 0);
  h.fake.build(P, NEW, MAIN_TEX, null);
  h.fake.build(P, WT, 'openspec/talk/slides.tex', null);
}));

test('a failed build says the PDF shown is the last good one, with the error lines of the log', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  const errors = ['./sections/02-method.tex:7: Undefined control sequence.', 'l.7 \\scaleinv', '                 ariant loss', ...Array.from({ length: 17 }, (_, i) => `./sections/02-method.tex:${20 + i}: Missing $ inserted. <a href="x">`)];
  h.fake.build(P, WT, MAIN_TEX, 'failed', { errors });
  await note(page).waitFor();
  assert.equal(await note(page).getAttribute('data-state'), 'failed');
  assert.equal(flat(await note(page).locator('.line').textContent()), 'The build of paper/main.tex failed. The PDF shown is the last good one.');
  const pre = page.locator('.rv-pdf pre.build-errors');
  assert.equal(await pre.textContent(), errors.join('\n'), 'the error lines, every character, as text');
  assert.equal(await pre.locator('a').count(), 0, 'a line of the log is never drawn as markup');
  const box = await pre.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  assert.ok(box.client <= 240 && box.scroll > box.client, `twenty lines are scrolled inside the note: ${JSON.stringify(box)}`);
  assert.match(await pdfWords(page), /first five epochs/, 'the last good PDF stays shown');
  assert.equal(await page.locator('button[data-act="approve"]').isDisabled(), false, 'master still decides on the source');
  // the note stands over the pane's scroll: it stays in sight wherever the PDF is read (a section opens pages down)
  const seen = async () => await note(page).evaluate((el) => {
    const pane = el.closest('.rv-pdf')!.getBoundingClientRect(), r = el.getBoundingClientRect();
    return r.top >= pane.top - 1 && r.bottom <= pane.bottom + 1 && r.height > 0 && !el.closest('.pane-scroll');
  });
  assert.equal(await seen(), true, 'the note is in sight at the PDF\'s top');
  await page.locator('.rv-pdf .pane-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  assert.equal(await seen(), true, 'and still in sight with the PDF scrolled to its end');
  // a source changed: the hub builds again, and the failure's words go
  h.fake.build(P, WT, MAIN_TEX, 'building');
  await page.locator('.rv-pdf .pdf-build[data-state="building"]').waitFor();
  assert.equal(await page.locator('.rv-pdf .build-errors').count(), 0);
  h.fake.build(P, WT, MAIN_TEX, 'built');
  await note(page).waitFor({ state: 'detached' });
}));

test('when a build ends, the new PDF is read and shown without a reload of the page', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  await page.evaluate(() => { (window as unknown as { kept: boolean }).kept = true; });
  h.fake.build(P, WT, MAIN_TEX, 'building');
  await note(page).waitFor();
  h.write(P, doc(WT, 'paper/main.pdf'), FRESH);          // the hub puts the build beside the main file
  h.fake.build(P, WT, MAIN_TEX, 'built');
  await until(async () => /first ten epochs/.test(await pdfWords(page)), 'the new PDF is drawn', 20000);
  assert.equal(await note(page).count(), 0);
  assert.equal(await page.locator('.line-stale').count(), 0, 'nothing of master\'s waited on it: it was read at once');
  assert.equal(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept), true, 'the page itself was not loaded again');
  h.write(P, doc(WT, 'paper/main.pdf'), OLD);
}));

test('an unsent comment holds the new PDF back: the review says the file changed, and Reload reads it with the comment kept', () => withPage(h, [at(ITEM)] as const, async (o) => {
  const page = o.page;
  await shown(page);
  await selectWords(page, '.rv-src pre.plain', 'scale-invariant', 'The encoder');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Cite the loss properly.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.rv-src mark.hl[data-draft]').first().waitFor();
  h.fake.build(P, WT, MAIN_TEX, 'building');
  await note(page).waitFor();
  h.write(P, doc(WT, 'paper/main.pdf'), FRESH);
  h.fake.build(P, WT, MAIN_TEX, 'built');
  const stale = page.locator('.review > .line-stale');
  await stale.waitFor();
  assert.match(flat(await stale.textContent()), /^This file changed since it was shown\. Your unsent comments stay\./);
  assert.match(await pdfWords(page), /first five epochs/, 'the PDF master commented beside stays until Reload');
  await stale.locator('button', { hasText: 'Reload' }).click();
  await until(async () => /first ten epochs/.test(await pdfWords(page)), 'the new PDF is drawn', 20000);
  assert.equal(await page.locator('.rv-src mark.hl[data-draft]').count() > 0, true, 'the unsent comment is kept');
  h.write(P, doc(WT, 'paper/main.pdf'), OLD);
}));

test('a source with no PDF yet: its document is being built, a failed build shows its errors, and the first PDF is shown when the build ends', () => withPage(h, [''] as const, async (o) => {
  o.expect.push(/compiled=1/);                           // said before the source opens: the hub answers 404 for its PDF
  const page = o.page;
  await page.goto(`${h.url}/${at(FIRST)}`);
  await page.locator('.rv-src pre.plain').waitFor();
  assert.match(flat(await page.locator('.pdf-missing').textContent()), /^No PDF beside it: paper\/sections\/01-intro\.pdf\./, 'no build is known: as before');
  h.fake.build(P, NEW, MAIN_TEX, 'building');
  await note(page).waitFor();
  assert.equal(flat(await note(page).textContent()), 'paper/main.pdf is being built. There is no PDF yet.');
  assert.equal(await page.locator('.empty-note.pdf-missing').count(), 0, 'the build\'s line stands in the place of "No PDF beside it"');
  h.fake.build(P, NEW, MAIN_TEX, 'failed', { errors: ['./main.tex:3: LaTeX Error: File `sections/01-intro.tex\' not found.'] });
  await page.locator('.rv-pdf .pdf-build[data-state="failed"]').waitFor();
  assert.equal(flat(await note(page).locator('.line').textContent()), 'The build of paper/main.tex failed. There is no PDF yet.');
  assert.equal(await page.locator('.rv-pdf pre.build-errors').textContent(), './main.tex:3: LaTeX Error: File `sections/01-intro.tex\' not found.');
  assert.equal(await page.locator('.rv-pdf canvas').count(), 0);
  h.write(P, doc(NEW, 'paper/main.pdf'), FRESH);         // the first build that stands
  h.fake.build(P, NEW, MAIN_TEX, 'built');
  await until(async () => /first ten epochs/.test(await pdfWords(page)), 'the first PDF is drawn', 20000);
  assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), 'paper/main.pdf');
  assert.equal(await note(page).count(), 0);
}));

test('a hub that knows no builds: the review is as before, with no error', () => withPage(h, [''] as const, async (o) => {
  o.expect.push(/\/builds\?/);
  const page = o.page;
  h.fake.noBuilds = true;
  try {
    h.fake.build(P, WT, MAIN_TEX, 'failed', { errors: ['never shown'] });
    await page.goto(`${h.url}/${at(ITEM)}`);
    await shown(page);
    await page.waitForTimeout(300);
    assert.equal(await note(page).count(), 0);
    assert.equal(await page.locator('.toast-err, .refused').count(), 0, 'a hub without builds is no error');
    assert.match(await pdfWords(page), /first five epochs/);
  } finally {
    h.fake.noBuilds = false;
    h.fake.build(P, WT, MAIN_TEX, null);
  }
}));
