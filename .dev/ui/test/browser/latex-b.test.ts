// LaTeX B: when master's approval kept no new PDF (an Approve from the inbox names none, and the PDF
// beside the source was built before its last change), the PDF beside a section is compared with the
// one kept at the approval before.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub;
const TEX = doc('add-paper', 'paper/sections/03-results.tex'), PDF = doc('add-paper', 'paper/sections/03-results.pdf');
const at = itemAt('demo', TEX);
const texOf = (w: string) => `\\section{Results}\nThe error on the ${w} split is lower.\n`;
const pdfOfW = (w: string) => pdfOf([['1 Results', `The error on the ${w} split is lower.`]]);

before(async () => {
  h = await Hub.start();
  h.project('demo');
});
after(async () => { await closeChrome(); await h.stop(); });

/** Writes the source and its PDF, the PDF built after the source, or (`stale`) before it. */
function build(w: string, stale = false): void {
  if (stale) h.write('demo', PDF, pdfOfW(w));
  h.write('demo', TEX, texOf(w));
  if (!stale) h.write('demo', PDF, pdfOfW(w));
}

test('approved with its PDF, then from the inbox with none: the next build is compared with the PDF of the approval before', () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  build('indoor');
  await page.goto(`${h.url}/${at}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="first"]').waitFor();
  await page.locator('button[data-act="approve"]').click();            // the review's Approve keeps the PDF shown
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  const first = Buffer.from(await (await fetch(`${h.url}/v1/projects/demo/file?item=${encodeURIComponent(TEX)}&compiled=1&base=1`)).arrayBuffer());
  assert.ok(first.equals(pdfOfW('indoor')), 'the hub keeps the PDF master was shown');
  build('outdoor', true);
  const row = page.locator(`.row[data-item="${TEX}"]`);
  await row.waitFor();
  await page.reload();
  await row.waitFor();
  await row.locator('button', { hasText: 'Approve' }).click();       // from the inbox, its PDF older than its source: none kept
  await until(async () => (await h.item('demo', TEX))?.state === 'approved', 'approved from the inbox');
  const still = Buffer.from(await (await fetch(`${h.url}/v1/projects/demo/file?item=${encodeURIComponent(TEX)}&compiled=1&base=1`)).arrayBuffer());
  assert.ok(still.equals(first), 'the PDF kept at the approval before stays');
  build('night');
  await page.goto(`${h.url}/${at}`);
  await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.rv-pdf :is(.pdf-line, .pdf-label, .pdf-more)').count(), 0, 'the PDF says its changes on its pages only');
  assert.match(flat(await page.locator('.review .diffbox .dfn').textContent()), / · 1 change in the PDF$/);
  // compared with the PDF of the first approval, which read "indoor": only "night" is new (against "outdoor" it would be too)
  await until(async () => (await page.locator('.rv-pdf .pdf-sheet[data-at="0"] ins.df').allTextContents()).join(' ') === 'night', 'night is green where it stands');
  await page.keyboard.press('f');
  await page.locator('.rv-pdf .pdf-sheet[data-at="0"] canvas.pdf-was[data-drawn]').waitFor();
  assert.equal(flat(await page.locator('.rv-pdf .pdf-sheet[data-at="0"] .pdf-flip').textContent()), 'as approved · f shows it as now', 'the one thing said above a page, while f shows it as approved');
}));
