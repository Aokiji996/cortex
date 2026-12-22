// The PDF's own kept parts (55, 56, 58): "Open in a new tab"; "Every change" in the bar and the key i
// open "PDF comparison", every changed page with a link that goes to it; a comment not sent yet on
// a region of a PDF stays on its words when the PDF is built again and they move down.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { callStore, closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub;
const at = (item: string) => itemAt('demo', item);
const RES = doc('add-paper', 'changes/add-paper/results.pdf'), PAPER = doc('add-paper', 'paper/paper.pdf'), OTHER = doc('add-paper', 'other.pdf');
const P1 = ['Results page one', 'The loss curve.'], P3 = ['Results page three', 'The appendix.'];

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', RES, pdfOf([P1, ['Results page two', 'We test on the indoor split.'], P3]));
  await h.http('POST', '/v1/projects/demo/approve', { item: RES, hash: await h.hash('demo', RES) });
  h.write('demo', RES, pdfOf([P1, ['Results page two', 'We test on the outdoor split.'], P3]));      // changed since the approval: it waits again
});
after(async () => { await closeChrome(); await h.stop(); });

const done = (page: Page) => page.locator('.review[data-ready] .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });

test('Open in a new tab; i and "Every change" open the list of changes; a link goes to the change', () => withPage(h, [at(RES)] as const, async (o) => {
  const page = o.page;
  await done(page);
  assert.equal(await page.locator('.pdf-bar a.pdf-open').getAttribute('href'), `${h.url}/v1/projects/demo/file?item=${encodeURIComponent(RES)}`);
  assert.equal(await page.locator('.pdf-bar a.pdf-open').getAttribute('target'), '_blank');
  await page.locator('.rv-pdf .pane-scroll').click({ position: { x: 5, y: 200 } });
  await page.keyboard.press('i');
  await page.locator('.pdf-panel').waitFor();
  assert.deepEqual((await page.locator('.pdf-panel li').allTextContents()).map(flat), ['Page 2 · changed words']);
  await page.keyboard.press('i');
  await page.locator('.pdf-panel').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.pdf-line, .pdf-label').count(), 0, 'no line under the bar, no label above a page');
  await page.locator('.pdf-bar button.pdf-more', { hasText: 'Every change' }).click();
  await page.locator('.pdf-panel').waitFor();
  assert.equal(flat(await page.locator('.pdf-bar button.pdf-more').textContent()), 'Close the listi');
  await page.keyboard.press('h');                       // hidden: the link shows the changes again
  await page.locator('.review[data-diff="off"]').waitFor();
  await page.locator('.pdf-panel a', { hasText: 'Page 2' }).click();
  await page.locator('.pdf-panel').waitFor({ state: 'detached' });
  await page.locator('.review[data-diff="on"]').waitFor();
  await page.locator('.pdf-sheet[data-at="1"].df-cur').waitFor();
}));

test('i on a PDF with nothing compared says why', () => withPage(h, [at(RES)] as const, async (o) => {
  const page = o.page;
  h.write('demo', OTHER, pdfOf([['Alone']]));
  await page.goto(`${h.url}/${at(OTHER)}`);
  await page.locator('.review[data-ready] .pdf-sheet canvas').first().waitFor();
  await page.locator('.rv-pdf .pane-scroll').click({ position: { x: 5, y: 200 } });
  await page.keyboard.press('i');
  await page.locator('.toast', { hasText: 'other.pdf has no version you approved' }).waitFor();
}));

test('an unsent comment on a region stays on its words when the PDF is built again and they move down', async () => {
  const lines = (before: string[]) => [...before, 'Results opening line', 'Another line here', 'The indoor split is harder than the outdoor one.', 'The end.'];
  h.write('demo', PAPER, pdfOf([lines([])]));
  const anchor = { page: 1, rect: [0.1, 0.12, 0.7, 0.03], quote: 'The indoor split is harder than the outdoor one.' };
  await withPage(h, [at(PAPER)] as const, async (o) => {
    const page = o.page;
    await page.locator('.review[data-ready] .pdf-sheet canvas').first().waitFor();
    await callStore(page, 'addDraft', anchor, 'Say why.');      // master's comment on the region, waiting for the Send
    const region = page.locator('.pdf-region[data-draft]');
    await region.waitFor();
    const top = async () => Number(/top:\s*([\d.]+)%/.exec((await region.getAttribute('style')) ?? '')?.[1]);
    await until(async () => Math.abs((await top()) - 12) < 0.5, 'as drawn while its words are under it');
    assert.equal(await region.getAttribute('data-moved'), null);
    h.write('demo', PAPER, pdfOf([lines(['A', 'B', 'C', 'D', 'E'])]));      // five lines more above: 90 points lower
    await page.locator('.line-stale', { hasText: 'This file changed since it was shown' }).waitFor({ timeout: 20000 });
    await page.locator('.line-stale button', { hasText: 'Reload' }).click();      // an unsent comment holds the reload back until master asks
    await until(async () => (await region.getAttribute('data-moved')) === '', 'it follows its words', 20000);
    const now = await top();
    assert.ok(now > 21 && now < 26, `the box moved down with its words: ${now}%`);
  });
});
