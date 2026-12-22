// A LaTeX section master never approved: its source is compared with what is merged (the file at the
// merge base), and its PDF with the PDF beside it there (`file?compiled=1&base=1`, answered with
// `X-Hub-Base: baseline`), so the right side shows the PDF's changes whenever the left shows the
// source's. With no PDF at the merge base the PDF is shown whole and says so.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub;
const P = 'paper', WT = 'write-results';
const TEX = doc(WT, 'paper/sections/03-results.tex'), PDF = doc(WT, 'paper/sections/03-results.pdf');
const TEX2 = doc(WT, 'paper/sections/04-limits.tex'), PDF2 = doc(WT, 'paper/sections/04-limits.pdf');
const at = (item: string) => itemAt(P, item);
const texOf = (w: string) => `\\section{Results}\nThe error on the ${w} split is lower.\n`;
const pdfOfW = (w: string) => pdfOf([['1 Results', `The error on the ${w} split is lower.`]]);

before(async () => {
  h = await Hub.start();
  h.project(P);
  // the worktree: both sections changed, each with its PDF built after it
  h.write(P, TEX, texOf('outdoor'));
  h.write(P, PDF, pdfOfW('outdoor'));
  h.write(P, TEX2, '\\section{Limits}\nOne camera, one lens.\n');
  h.write(P, PDF2, pdfOf([['2 Limits', 'One camera, one lens.']]));
  // what is merged: the first section with its PDF, the second with none
  h.fake.baseline(P, TEX, texOf('indoor'));
  h.fake.baseline(P, PDF, pdfOfW('indoor'));
  h.fake.baseline(P, TEX2, '\\section{Limits}\nOne camera.\n');
  assert.deepEqual([await h.item(P, TEX), await h.item(P, TEX2)].map((x) => [x?.state, x?.baseline]), [['needs_review', true], ['needs_review', true]], 'both sections wait, each compared with what is merged');
});
after(async () => { await closeChrome(); await h.stop(); });

test('a section never approved: the source since the merge base on the left, its PDF against the PDF at the merge base on the right', () => withPage(h, [at(TEX)] as const, async (o) => {
  const page = o.page;
  const was = await fetch(`${h.url}/v1/projects/${P}/file?item=${encodeURIComponent(TEX)}&compiled=1&base=1`);
  assert.equal(was.headers.get('X-Hub-Base'), 'baseline', 'the hub answers the PDF in what the section is compared with');
  assert.ok(Buffer.from(await was.arrayBuffer()).equals(pdfOfW('indoor')));
  await page.locator('.review[data-ready]').waitFor();
  await page.locator('.review .rv-pdf .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('.rv-pdf :is(.pdf-line, .pdf-label, .pdf-more)').count(), 0, 'the PDF says its changes on its pages only');
  await until(async () => (await page.locator('.rv-pdf .pdf-sheet[data-at="0"] ins.df').allTextContents()).join(' ') === 'outdoor', 'compared with the PDF at the merge base: outdoor is new');
  assert.equal(flat(await page.locator('.review .diffbox .dfn').textContent()), '1 change in the source · 1 change in the PDF');
  assert.match((await page.locator('.review .diffbox button[data-act="diff"]').getAttribute('title')) ?? '', /changed since the merge base/);
}));

test('no PDF at the merge base: the PDF is shown whole and says so', () => withPage(h, [''] as const, async (o) => {
  const page = o.page;
  o.expect.push(/compiled=1&base=1/);                    // said before the source opens: the hub answers 404, what is merged holds no PDF beside it
  await page.goto(`${h.url}/${at(TEX2)}`);
  await page.locator('.review[data-ready]').waitFor();
  await page.locator('.review .rv-pdf .pdf-wrap[data-cmp="first"]').waitFor({ timeout: 20000 });
  assert.equal(flat(await page.locator('.rv-pdf .pdf-line').textContent()), 'No PDF at the merge base to compare with: it is shown whole.');
  assert.match(flat(await page.locator('.review .diffbox .dfn').textContent()), /since the merge base/, 'the source still shows its changes');
}));
