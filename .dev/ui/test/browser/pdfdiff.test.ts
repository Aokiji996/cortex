// A PDF compared with the version master approved: a pdf item's changed pages framed, its new words
// green, the bands of its pictures outlined, a removed page said where it stood, an added one framed;
// h hides it all and keeps the place, n and p step through the changes, f flips a page between the
// version approved and now; the cases with nothing to compare; a PDF master never approved compared
// with the one at the merge base; the page answers while it compares;
// the time a 10-page comparison takes; and a LaTeX section whose PDF is kept at approval, compared on
// the next build, and follows the place master reads in the source. The PDF says its changes once, on
// its pages: no line under its bar says what differs and no page has a label; the review's head counts
// them, and a PDF reviewed alone lists them behind "Every change" (the key i).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const WT = 'add-paper';
const at = (item: string) => itemAt('demo', item);
const approve = async (item: string, more: Record<string, string> = {}) => h.http('POST', '/v1/projects/demo/approve', { item, hash: await h.hash('demo', item), ...more });

before(async () => {
  h = await Hub.start();
  h.project('demo');
  cc = await h.agent('demo', WT, 'cc');
});
after(async () => { await closeChrome(); await h.stop(); });

const done = (page: Page) => page.locator('.review[data-ready] .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });
const line = async (page: Page) => flat(await page.locator('.pdf-line').textContent());
/** No line under the bar and no label above a page: what differs is said on the pages and counted in the head. */
const saidOnce = async (page: Page) => {
  assert.equal(await page.locator('.pdf-line').count(), 0, 'no line under the PDF\'s bar');
  assert.equal(await page.locator('.pdf-label, .pdf-tag, .pdf-sheet .pdf-out').count(), 0, 'no label above a page');
};
/** The list behind "Every change" of a PDF reviewed alone, read and closed again. */
const everyChange = async (page: Page): Promise<string[]> => {
  await page.locator('.pdf-bar button.pdf-more').click();
  await page.locator('.pdf-panel').waitFor();
  const list = (await page.locator('.pdf-panel li').allTextContents()).map(flat);
  await page.locator('.pdf-bar button.pdf-more').click();
  await page.locator('.pdf-panel').waitFor({ state: 'detached' });
  return list;
};

const RESULTS = doc(WT, 'changes/add-paper/results.pdf');
const P1 = ['Results page one', 'The loss curve is drawn below.'], P3 = ['Results page three', 'An appendix that goes away in the next build.'];
const P4 = ['Results page four', 'The last words of the report.'];

test('a pdf item: changed pages framed, new words green, bands outlined, the removed page said; n, p, f and h', async () => {
  h.write('demo', RESULTS, pdfOf([P1, ['Results page two', 'We test on the indoor split of the set.'], P3, P4]));
  await approve(RESULTS);
  // a grey box on page 1, indoor → outdoor on page 2, page 3 taken out, a new page at the end
  h.write('demo', RESULTS, pdfOf([P1, ['Results page two', 'We test on the outdoor split of the set.'], P4, ['Results page five', 'A page that is new.']], undefined,
    [[[100, 300, 200, 100, 0.5]]]));
  await withPage(h, [at(RESULTS)] as const, async (o) => {
    const page = o.page, scroller = page.locator('.rv-pdf .pane-scroll');
    await done(page);
    await saidOnce(page);
    assert.equal(flat(await page.locator('.pdf-bar button.pdf-more').textContent()), 'Every changei');
    assert.deepEqual(await everyChange(page), ['Page 1 · changed: not its words', 'Page 2 · changed words', 'Page 3 of the version you approved · removed', 'Page 4 · added']);
    const sheet = (p: number) => page.locator(`.pdf-sheet[data-at="${p}"]`);
    assert.equal(await sheet(0).getAttribute('data-df'), 'changed');
    assert.ok(await sheet(0).locator('.pdf-band').count() >= 1, 'the grey box is outlined');
    const band = (await sheet(0).locator('.pdf-band').first().getAttribute('style')) ?? '';
    assert.match(band, /left:\s*1[56]\.\d*%/, `the band stands where the box is: ${band}`);
    assert.equal(await sheet(1).getAttribute('data-df'), 'changed');
    await until(async () => (await sheet(1).locator('ins.df').allTextContents()).join(' ') === 'outdoor', 'outdoor is green where it stands');
    assert.equal(await page.locator('.pdf-removed').count(), 1);
    assert.equal(flat(await page.locator('.pdf-removed b').textContent()), 'Page 3 of the version you approved was removed here.');
    assert.equal(flat(await page.locator('.pdf-removed .pdf-out').textContent()), 'Results page three An appendix that goes away in the next build.');
    assert.equal(await sheet(2).getAttribute('data-df'), null, 'page 3 reads and looks as page 4 did');
    assert.equal(await sheet(2).getAttribute('data-shifted'), 'true', 'it stood as page 4 before');
    assert.equal(await sheet(3).getAttribute('data-df'), 'added');
    const stops = await page.locator('[data-stop]').count();
    assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), `${stops} changes since your approval`);

    // n and p: the bands, the removed note, the added page, in order; they wrap
    await page.keyboard.press('n');
    const cur = async () => page.locator('.df-cur').evaluate((el) => `${el.className.split(' ')[0]}@${el.closest('.pdf-sheet')?.getAttribute('data-at') ?? 'note'}`);
    assert.equal(await cur(), 'pdf-band@0');
    const first = await page.locator('.df-cur').boundingBox(), pane = (await scroller.boundingBox())!;
    assert.ok(first!.y - pane.y < pane.height * 0.6, 'the change is brought into the upper part of the pane');
    await page.keyboard.press('n');
    assert.equal(await cur(), 'pdf-band@1');
    await page.keyboard.press('p');
    assert.equal(await cur(), 'pdf-band@0');
    await page.keyboard.press('p');
    assert.equal(await cur(), 'pdf-sheet@3', 'p from the first goes to the last: the added page');
    assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), `${stops} of ${stops} changes`);

    // f: the page in view drawn as approved, and back
    await page.keyboard.press('n');
    await page.keyboard.press('f');
    await sheet(0).locator('canvas.pdf-was[data-drawn]').waitFor();
    assert.equal(flat(await sheet(0).locator('.pdf-flip').textContent()), 'as approved · f shows it as now');
    assert.equal(await page.locator('.pdf-label').count(), 0, 'the flipped page says so, and has no label besides');
    await page.keyboard.press('f');
    await until(async () => (await page.locator('[data-flipped], canvas.pdf-was').count()) === 0, 'f again shows it as it is now');

    // h: everything hidden, the page at the top stays where it stood; kept over a reload
    await scroller.evaluate((el) => { const s = el.querySelector<HTMLElement>('.pdf-sheet[data-at="2"]')!; el.scrollTop += s.getBoundingClientRect().top - el.getBoundingClientRect().top - 40; });
    await page.waitForTimeout(100);
    const topOf = () => sheet(2).evaluate((el) => el.getBoundingClientRect().top);
    const was = await topOf();
    await page.keyboard.press('h');
    await page.locator('.pdf-wrap[data-diff="off"]').waitFor();
    assert.equal(await page.locator('.pdf-removed').isVisible(), false);
    assert.equal(await page.locator('.pdf-band').first().isVisible(), false);
    assert.equal(await sheet(1).locator('ins.df').first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await page.locator('.pdf-line').count(), 0, 'no line says the changes are hidden: the head\'s button does');
    assert.equal(flat(await page.locator('.diffbox button[data-act="diff"] span').first().textContent()), 'Changes hidden');
    await page.waitForTimeout(100);
    const now = await topOf();
    assert.ok(Math.abs(now - was) < 2, `the top page stays: ${was} then ${now}`);
    await page.reload();
    await done(page);
    assert.equal(await page.locator('.pdf-wrap').getAttribute('data-diff'), 'off', 'hidden after a reload');
    await page.keyboard.press('h');
    await page.locator('.pdf-wrap[data-diff="on"]').waitFor();
    assert.equal(await page.locator('.pdf-removed').isVisible(), true);
  });
});

test('new and never approved, nothing differs, the approved PDF cannot be read', async () => {
  const pages = [['A page that stays as it was.', 'Its words do not change.']];
  const FIRST = doc(WT, 'paper/first.pdf'), SAME = doc(WT, 'paper/same.pdf'), BROKEN = doc(WT, 'paper/broken.pdf');
  h.write('demo', FIRST, pdfOf(pages));
  h.write('demo', SAME, pdfOf(pages));
  await approve(SAME);
  h.write('demo', SAME, pdfOf(pages, undefined, [[[0, 0, 40, 40, 1]]]));      // other bytes: a white box on white paper
  h.write('demo', BROKEN, Buffer.from('%PDF-1.7 broken\n'));
  await approve(BROKEN);
  h.write('demo', BROKEN, pdfOf(pages));
  await withPage(h, [at(FIRST)] as const, async (o) => {
    const page = o.page, asked: string[] = [];
    page.on('request', (r) => asked.push(r.url()));
    await page.locator('.review[data-ready] .pdf-wrap[data-cmp="first"]').waitFor();
    assert.equal(await line(page), 'First review: nothing to compare with.');
    await page.locator('.diffbox[data-state="first"]').waitFor();
    await page.goto(`${h.url}/${at(SAME)}`);
    await done(page);
    await page.locator('.diffbox[data-state="same"]').waitFor();
    await saidOnce(page);
    assert.equal(await page.locator('.pdf-bar button.pdf-more').count(), 0, 'no change: no list to open');
    await page.keyboard.press('h');
    await until(async () => flat(await page.locator('.toast').textContent().catch(() => '')) === 'Every page of paper/same.pdf reads as in the version you approved.', 'h says why it does nothing');
    await page.goto(`${h.url}/${at(BROKEN)}`);
    await page.locator('.review[data-ready] .pdf-wrap[data-cmp="failed"]').waitFor({ timeout: 15000 });
    assert.match(await line(page), /^The PDF as you approved it cannot be read \(.+\), so nothing is compared\.$/);
    await page.locator('.diffbox[data-state="none"]').waitFor();
    assert.ok(!asked.some((u) => u.includes('first.pdf') && u.includes('base=1')), 'nothing is asked for a PDF that is new: what is merged holds none at its place');
  });
});

test('a PDF never approved that differs from the one at the merge base is compared with that one, and says so', async () => {
  const ITEM = doc(WT, 'paper/merged.pdf');
  h.write('demo', ITEM, pdfOf([P1, ['Results page two', 'We test on the outdoor split of the set.']]));
  h.fake.baseline('demo', ITEM, pdfOf([P1, ['Results page two', 'We test on the indoor split of the set.'], P3]));
  await withPage(h, [at(ITEM)] as const, async (o) => {
    const page = o.page;
    await done(page);
    await saidOnce(page);
    await until(async () => (await page.locator('.pdf-sheet[data-at="1"] ins.df').allTextContents()).join(' ') === 'outdoor', 'outdoor is green where it stands');
    assert.equal(flat(await page.locator('.pdf-removed b').textContent()), 'Page 3 of the PDF at the merge base was removed here.');
    assert.deepEqual(await everyChange(page), ['Page 2 · changed words', 'Page 3 of the PDF at the merge base · removed']);
    assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), `${await page.locator('[data-stop]').count()} changes since the merge base`);
  });
});

test('the page answers while it compares 40 changed pages', async () => {
  const ITEM = doc(WT, 'paper/forty.pdf');
  const of = (word: string) => pdfOf(Array.from({ length: 40 }, (_, i) => [`Page ${i + 1} of forty.`, ...Array.from({ length: 34 }, (_, k) => `Line ${k + 1} of page ${i + 1} reads ${word} words here.`)]));
  h.write('demo', ITEM, of('the first'));
  await approve(ITEM);
  h.write('demo', ITEM, of('other'));
  await withPage(h, [at(ITEM)] as const, async (o) => {
    const page = o.page;
    await page.locator('.review[data-ready] .pdf-wrap:is([data-cmp="words"],[data-cmp="pixels"])').waitFor();
    await page.locator('.pdf-sheet[data-at="0"] canvas').waitFor();
    await page.evaluate(() => {
      const w = window as unknown as { zoomed: { during: string; ms: number } | null };
      w.zoomed = null;
      const pct = document.querySelector('.pdf-pct')!, was = pct.textContent;
      const btn = document.querySelector('button[aria-label="Zoom in"]')!;
      btn.addEventListener('pointerdown', (ev) => {
        const t0 = ev.timeStamp, during = document.querySelector<HTMLElement>('.pdf-wrap')!.dataset.cmp ?? '';
        const seen = new MutationObserver(() => { if (pct.textContent !== was) { seen.disconnect(); w.zoomed = { during, ms: performance.now() - t0 }; } });
        seen.observe(pct, { characterData: true, childList: true, subtree: true });
      }, { once: true });
    });
    assert.equal(await page.locator('.pdf-line').count(), 0, 'no line says it is comparing: the head does');
    await page.locator('button[aria-label="Zoom in"]').click();
    const z = await until(() => page.evaluate(() => (window as unknown as { zoomed: { during: string; ms: number } | null }).zoomed), 'the zoom is drawn');
    assert.ok(z.during === 'words' || z.during === 'pixels', `pressed while comparing: ${z.during}`);
    assert.ok(z.ms < 200, `zoom answered in ${Math.round(z.ms)} ms`);
    await page.locator('.pdf-wrap[data-cmp="done"]').waitFor({ timeout: 15000 });
    assert.equal(await page.locator('.pdf-sheet[data-df="changed"]').count(), 40, 'the comparison ends: 40 pages differ');
  });
});

test('a 10-page PDF is compared in well under a few seconds, by its words and its pictures', async () => {
  const ITEM = doc(WT, 'paper/ten.pdf');
  const page10 = (i: number, word: string) => [`Section ${i + 1}`, ...Array.from({ length: 36 }, (_, k) => `In line ${k + 1} of page ${i + 1} the network reads ${i === 4 && k === 10 ? word : 'depth'} from one image.`)];
  h.write('demo', ITEM, pdfOf(Array.from({ length: 10 }, (_, i) => page10(i, 'depth'))));
  await approve(ITEM);
  h.write('demo', ITEM, pdfOf(Array.from({ length: 10 }, (_, i) => page10(i, 'colour')), undefined, [[], [], [], [], [], [], [], [[300, 80, 120, 60, 0.3]]]));
  await withPage(h, [at(ITEM)] as const, async (o) => {
    const page = o.page;
    await done(page);
    const ms = Number(await page.locator('.pdf-wrap').getAttribute('data-ms'));
    console.log(`# a 10-page PDF compared in ${ms} ms`);
    assert.deepEqual(await everyChange(page), ['Page 5 · changed words', 'Page 8 · changed: not its words']);
    await saidOnce(page);
    assert.ok(ms > 0 && ms < 4000, `the comparison took ${ms} ms`);
  });
});

// ---- a LaTeX section ----

const TEX = doc(WT, 'paper/sections/02-method.tex'), PDF = doc(WT, 'paper/sections/02-method.pdf');
const PARA = [
  ['We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work', 'and report the relative error on every room.'],
  ['The encoder is frozen for the first five epochs', 'then the whole network is trained with a smaller rate', 'until the validation error stops falling.'],
  ['On the night split the error grows by a third', 'mostly on glass walls and mirrors in the rooms', 'which a mask will cover in the next round.'],
];
const filler = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `% ${tag} note ${i + 1}`);
/** The source: a heading, the three paragraphs between long runs of comments, so it scrolls. */
const texOf = (p: string[][]) => ['\\section{Method}', ...p[0]!, ...filler(40, 'first'), ...p[1]!, ...filler(12, 'second'), ...p[2]!, ...filler(60, 'end')].join('\n') + '\n';
/** The PDF: one paragraph a page. */
const pdfOfParas = (p: string[][]) => pdfOf([['1 Method', ...p[0]!], p[1]!, p[2]!]);

test('a LaTeX section: its PDF kept at approval, compared on the next build, and following the source', async () => {
  h.write('demo', TEX, texOf(PARA));
  h.write('demo', PDF, pdfOfParas(PARA));                // built after the source was last changed
  const shownPdf = pdfOfParas(PARA);
  await withPage(h, [at(TEX)] as const, async (o) => {
    const page = o.page;
    const sent: unknown[] = [];
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/approve')) sent.push(r.postDataJSON()); });
    await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="first"]').waitFor();
    await page.locator('button[data-act="approve"]').click();
    await page.locator('.view[aria-label="Inbox"]').waitFor();
    const hash = (await fetch(`${h.url}/v1/projects/demo/file?item=${encodeURIComponent(TEX)}&compiled=1`, { method: 'HEAD' })).headers.get('X-Hub-Hash');
    assert.deepEqual(sent, [{ item: TEX, hash: await h.hash('demo', TEX), compiled: hash }], 'the approval names the PDF shown');
    const kept = await fetch(`${h.url}/v1/projects/demo/file?item=${encodeURIComponent(TEX)}&compiled=1&base=1`);
    assert.equal(kept.status, 200);
    assert.ok(Buffer.from(await kept.arrayBuffer()).equals(shownPdf), 'the PDF kept is the one shown');

    // the next build: a word on page 2 and the source line under it
    const NEXT = PARA.map((p) => p.map((l) => l.replace('first five epochs', 'first ten epochs')));
    h.write('demo', TEX, texOf(NEXT));
    h.write('demo', PDF, pdfOfParas(NEXT));
    await page.goto(`${h.url}/${at(TEX)}`);
    await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });
    // beside its source the PDF says its changes once, on the page: the head counts them
    await saidOnce(page);
    assert.equal(await page.locator('.rv-pdf .pdf-more').count(), 0, 'no "Every change" beside a source');
    assert.equal(flat(await page.locator('.review .diffbox .dfn').textContent()), '1 change in the source · 1 change in the PDF');
    await page.keyboard.press('i');
    await page.waitForTimeout(150);
    assert.equal(await page.locator('.pdf-panel').count(), 0, 'i opens no list beside a source');
    assert.equal(await page.locator('.toast').filter({ hasText: /i lists|no version you approved|reads and looks/ }).count(), 0, 'and says nothing');
    const sheet = (p: number) => page.locator(`.rv-pdf .pdf-sheet[data-at="${p}"]`);
    assert.equal(await sheet(1).getAttribute('data-df'), 'changed');
    assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), 'paper/sections/02-method.pdf', 'the pane names the PDF shown');

    // the source scrolled to the second paragraph: page 2 comes to the top third, its place marked
    const src = page.locator('.rv-src .pane-scroll'), pdf = page.locator('.rv-pdf .pane-scroll');
    const lineOf = (text: string) => texOf(NEXT).split('\n').findIndex((l) => l.startsWith(text)) + 1;
    await src.evaluate((el, n) => { const s = el.querySelectorAll<HTMLElement>('.src-nums span:not([data-del])')[n - 1]!; el.scrollTop += s.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3 + 10; }, lineOf('The encoder'));
    await sheet(1).locator('.pdf-here').waitFor();
    await until(async () => {
      const [h, b] = [await sheet(1).locator('.pdf-here').boundingBox(), await pdf.boundingBox()];
      return !!h && !!b && h.y - b.y > b.height * 0.15 && h.y - b.y < b.height * 0.6;
    }, 'page 2 stands in the top third of the PDF pane');
    await until(async () => (await sheet(1).locator('ins.df').allTextContents()).join(' ') === 'ten', 'its diff is drawn there');

    // a click on a line of the third paragraph brings page 3
    const click = async (word: string) => page.mouse.click(...(await page.locator('.rv-src pre.plain').evaluate((el, w) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if ((n.parentElement as HTMLElement).closest('.df-x')) continue;
        const i = (n as Text).data.indexOf(w);
        if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 1); r.setEnd(n, i + 2); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2] as [number, number]; }
      }
      throw new Error(`no ${w}`);
    }, word)));
    await click('glass walls');
    await sheet(2).locator('.pdf-here').waitFor();
    await until(async () => { const [h, b] = [await sheet(2).locator('.pdf-here').boundingBox(), await pdf.boundingBox()]; return !!h && !!b && h.y - b.y > 0 && h.y - b.y < b.height * 0.6; }, 'page 3 is brought into view');

    // master's own scroll of the PDF holds it: a click in the source within 2 s leaves it where he put it
    const box = (await pdf.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(150);
    const held = await pdf.evaluate((el) => el.scrollTop);
    await click('validation error');
    await sheet(1).locator('.pdf-here').waitFor();
    await page.waitForTimeout(700);
    assert.ok(Math.abs((await pdf.evaluate((el) => el.scrollTop)) - held) < 2, 'the PDF stays where master put it');
    await page.waitForTimeout(1500);
    await click('whole network');
    await until(async () => { const [h, b] = [await sheet(1).locator('.pdf-here').boundingBox(), await pdf.boundingBox()]; return !!h && !!b && h.y - b.y > b.height * 0.15 && h.y - b.y < b.height * 0.6; }, 'after 2 s the source takes it along again');

    // h switches both sides at once
    await page.keyboard.press('h');
    await page.locator('.review[data-diff="off"] .rv-pdf .pdf-wrap[data-diff="off"]').waitFor();
    assert.equal(await sheet(1).locator('ins.df').first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await page.locator('.rv-src del.df-x').first().isVisible(), false);
    await page.keyboard.press('h');
  });
});

test('a section approved while no PDF stood beside it, so none was kept, says that nothing is compared', async () => {
  const ITEM = doc(WT, 'paper/sections/04-old.tex');
  h.write('demo', ITEM, texOf(PARA));
  await approve(ITEM, { compiled: 'none' });
  h.write('demo', doc(WT, 'paper/sections/04-old.pdf'), pdfOfParas(PARA));      // built since: its holder puts the section in review again
  await cc.review(ITEM);
  await withPage(h, [''] as const, async (o) => {
    o.expect.push(/compiled=1&base=1/);                  // the hub answers 404: no PDF was kept
    const page = o.page;
    await page.goto(`${h.url}/${at(ITEM)}`);
    await page.locator('.review[data-ready] .rv-pdf .pdf-wrap[data-cmp="none"]').waitFor();
    assert.equal(await line(page), 'No PDF was kept at any of your approvals of this section, so nothing is compared. Your next approval keeps it.');
  });
});
