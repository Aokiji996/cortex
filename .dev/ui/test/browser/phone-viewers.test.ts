// A PDF, a LaTeX source beside its PDF, and a picture in a phone's window (src/ui/viewers, src/phone-tap.ts), by taps alone:
// a line of the column tapped and never the other column's, words of two lines, a region by its two corners; the text
// fitted to the window; a swipe that scrolls. The taps are Orca's (test/phone.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';
import { onPhone, PHONE, tap, tapAt, tooSmall, write } from '../phone.ts';
import { pdfOf, SAMPLE_TEX, twoColumns } from '../sample.ts';

let h: Hub, cc: StandIn;
const P = 'demo', W = 'paper';
const PDF = doc(W, 'changes/paper/two.pdf'), TEX = doc(W, 'changes/paper/tex/method.tex'), PIC = doc(W, 'changes/paper/curve.png'), PIC2 = doc(W, 'changes/paper/turned.png');
const LEFT = ['A single network reads the depth of a room, from', 'one picture. We add a second head for the', 'normals and train it after the depth head has'];
const RIGHT = ['settled, so that the two losses do not pull', 'against each other. On the night split the error', 'grows by a third, mostly on glass and mirrors.'];

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, PDF, twoColumns(LEFT, RIGHT));
  h.write(P, TEX, SAMPLE_TEX);
  h.write(P, doc(W, 'changes/paper/tex/method.pdf'), pdfOf([['1 Method', 'We train a depth network on the indoor split with the']]));
  h.write(P, PIC, chart(0.5));
  h.write(P, PIC2, chart(0.5));
  cc = await h.agent(P, W, 'cc');
  for (const i of [PDF, TEX, PIC, PIC2]) await cc.review(i);
});
after(async () => { await closeChrome(); await h.stop(); });

const says = async (page: Page) => flat(await page.locator('.ph-foot .ph-says').textContent());
/** Where some words of the drawn page stand in the window. */
const wordsAt = (page: Page, words: string) => page.locator('.pdf-pg .textLayer').first().evaluate((layer, w) => {
  const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = (n as Text).data.indexOf(w);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i); r.setEnd(n, i + w.length);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }
  throw new Error(`not on the page: ${w}`);
}, words);
const picked = (page: Page) => page.evaluate(() => [...(CSS.highlights.get('picked') ?? [])].map((r) => { const f = (r as Range).cloneContents(); for (const b of f.querySelectorAll('br')) b.replaceWith(' '); return f.textContent; }).join(''));
const drawn = async (page: Page) => { await page.locator('.pdf-pg .textLayer span').first().waitFor(); await page.waitForTimeout(300); };
const at = async (page: Page, words: string) => { const p = await wordsAt(page, words); await tapAt(page, p.x, p.y); };

test('a PDF of two columns: the text fills the window, a tap takes the line of the column it lands on, and the comment holds its words', () => onPhone(h, itemAt(P, PDF), async (o) => {
  const page = o.page;
  await drawn(page);
  const seen = await page.evaluate(() => { const p = document.querySelector('.pdf-pg')!.getBoundingClientRect(), t = [...document.querySelectorAll('.pdf-pg .textLayer span')].map((e) => e.getBoundingClientRect()); return { page: p.width, left: Math.min(...t.map((r) => r.left)), right: Math.max(...t.map((r) => r.right)) }; });
  assert.ok(seen.page > PHONE.width * 1.15, `the page's margins stand beside the window: it is ${seen.page} px wide`);
  assert.ok(seen.left >= 0 && seen.right <= PHONE.width, `the whole text is in the window: ${seen.left} to ${seen.right}`);
  await at(page, 'second head');
  assert.equal(await says(page), 'This line · page 1');
  assert.equal(await picked(page), LEFT[1]);
  await at(page, 'each other');
  assert.equal(await picked(page), RIGHT[1], 'the other column, and nothing between');
  assert.deepEqual(await tooSmall(page), []);
  await tap(page, '.ph-foot [data-act="sel-comment"]');
  await write(page, 'By how much?');
  await tap(page, '.composer [data-act="add"], .composer .btn-primary');
  const under = await page.locator('.pdf-word-line').first().evaluate((e) => parseFloat(getComputedStyle(e).paddingBottom));
  assert.ok(under <= 1, `the line under the words stays off the next line's: ${under} px below them`);
  await tap(page, '[data-act="send"]');
  await until(async () => (await h.item(P, PDF)).comments?.length === 1, 'the hub holds the comment');
  const c = (await h.item(P, PDF)).comments[0];
  assert.equal(c.anchor.page, 1);
  assert.equal(c.anchor.quote, RIGHT[1]);
  assert.deepEqual(o.trouble, []);
}));

test('words of a PDF from one line to the next are quoted with a space between the lines', async () => {
  await cc.review(PDF);
  await onPhone(h, itemAt(P, PDF), async (o) => {
    const page = o.page;
    await drawn(page);
    await at(page, 'network reads');
    await tap(page, '[data-act="pick-words"]');
    await at(page, 'from');
    await at(page, 'one');
    await until(async () => (await says(page)) === '“from one”', 'the two words, apart');
  });
});

test('a region of a PDF by two taps, its opposite corners; Stop leaves', () => onPhone(h, itemAt(P, PDF), async (o) => {
  const page = o.page;
  await drawn(page);
  await tap(page, '.pdf-mark');
  assert.match(flat(await page.locator('.pdf-bar .ph-says').textContent()), /^Tap one corner/);
  assert.equal(await page.locator('.pdf-bar .ph-says').evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1), true, 'the words are shown whole');
  await tap(page, '.pdf-mark');
  assert.equal(await page.locator('.pdf-bar .ph-says').count(), 0, 'left again');
  await tap(page, '.pdf-mark');
  const a = await wordsAt(page, 'A single'), b = await wordsAt(page, 'normals');
  await tapAt(page, a.x - 12, a.y - 10);
  await until(async () => /opposite corner/.test(flat(await page.locator('.pdf-bar .ph-says').textContent())), 'the second corner is asked for');
  await tapAt(page, b.x + 160, b.y + 10);
  await until(async () => (await page.locator('.ph-foot').getAttribute('data-foot')) === 'picked', 'the foot takes the region');
  assert.match(await says(page), /^Page 1 · box/);
  assert.ok(await page.locator('.ph-foot [data-act="sel-comment"]').isVisible());
}));

test('a LaTeX source and its PDF one at a time, by the switch in the foot', () => onPhone(h, itemAt(P, TEX), async (o) => {
  const page = o.page, src = page.locator('.rv-src'), pdf = page.locator('.rv-pdf');
  await page.locator('.rv-src pre.plain').waitFor();
  assert.equal(await pdf.isVisible(), false);
  await tap(page, '[data-pane="pdf"]');
  await page.locator('.rv-pdf .pdf-sheet canvas').waitFor();
  assert.equal(await src.isVisible(), false);
  await drawn(page);
  await at(page, 'depth network');
  assert.match(await says(page), /^This line · page 1/);
  await tap(page, '.ph-foot [data-act="pick-none"]');
  await tap(page, '[data-pane="src"], [data-pane="source"]');
  assert.equal(await src.isVisible(), true);
}));

test('a region of a picture by two taps, commented and sent', () => onPhone(h, itemAt(P, PIC), async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .stage-pic img').waitFor();
  await tap(page, '.pic-mark-btn');
  const b = (await page.locator('.stage-pic').first().boundingBox())!;
  await tapAt(page, b.x + b.width * 0.1, b.y + b.height * 0.1);
  await tapAt(page, b.x + b.width * 0.4, b.y + b.height * 0.3);
  await until(async () => (await page.locator('.ph-foot').getAttribute('data-foot')) === 'picked', 'the foot takes the region');
  await tap(page, '.ph-foot [data-act="sel-comment"]');
  await write(page, 'The bar is cut.');
  await tap(page, '.composer [data-act="add"], .composer .btn-primary');
  await tap(page, '[data-act="send"]');
  await until(async () => (await h.item(P, PIC)).comments?.length === 1, 'the hub holds the comment');
  const rect = (await h.item(P, PIC)).comments[0].anchor.rect as number[];
  [0.1, 0.1, 0.3, 0.2].forEach((v, i) => assert.ok(Math.abs(rect[i]! - v) < 0.02, `rect[${i}] ${rect[i]} is near ${v}`));
}));

test('a picture zoomed by the button moves under a swipe, and whole it lets the page have it', () => onPhone(h, itemAt(P, PIC2), async (o) => {
  const page = o.page, place = () => page.locator('.stage-pic').first().evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] as const; });
  await page.locator('.review[data-ready] .stage-pic img').waitFor();
  const b = (await page.locator('.stage').first().boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  const whole = await place();
  await page.mouse.wheel(40, 0);
  await page.waitForTimeout(200);
  assert.deepEqual(await place(), whole, 'whole, it stands still');
  for (let i = 0; i < 4; i++) await tap(page, '[aria-label="Zoom in"]');
  await until(async () => (await place())[1] > whole[1] * 1.4, 'zoomed');
  const was = await place();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.wheel(40, 0);
  await until(async () => (await place())[0] < was[0] - 20, 'moved with the finger');
  assert.equal((await place())[1], was[1], 'and not zoomed');
}));
