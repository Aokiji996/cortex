// A tablet's own browser: the desk's layout, worked by fingers. Words are selected with the browser's handles, which send
// the page no press and no release; everything pressed is as high as a finger needs. A window worked by a mouse keeps
// the sizes it had.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { chrome, closeChrome, doc, flat, Hub, itemAt, until } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';
import { tooSmall } from '../phone.ts';
import { pdfOf, SAMPLE_TEX } from '../sample.ts';

const DOC = doc('add-head', 'changes/add-head/proposal.md'), PDF = doc('add-head', 'changes/add-head/paper.pdf'), PIC = doc('add-head', 'changes/add-head/curve.png'), TEX = doc('add-head', 'changes/add-head/tex/method.tex');
const UP = { width: 800, height: 1200 }, SIDE = { width: 1280, height: 740 };
let h: Hub;
before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.fake.note('daily/today.md', '# Today\n');
  const cc = await h.agent('demo', 'add-head', 'cc');
  h.write('demo', DOC, '# Proposal\n\nFirst proposal: use the scale-invariant loss.\n\nSecond proposal: freeze the encoder for five epochs.\n');
  h.write('demo', PDF, pdfOf([['1 Method', 'We train a depth network on the indoor split.']]));
  h.write('demo', PIC, chart(0.5));
  h.write('demo', TEX, SAMPLE_TEX);
  h.write('demo', doc('add-head', 'changes/add-head/tex/method.pdf'), pdfOf([['1 Method', 'We train a depth network on the indoor split.']]));
  for (const i of [DOC, PDF, PIC, TEX]) await cc.review(i);
});
after(async () => { await closeChrome(); await h.stop(); });

async function screen(at: string, viewport: { width: number; height: number }, finger: boolean, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await (await chrome()).newContext({ viewport, hasTouch: finger, isMobile: finger });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`${h.url}/${at}`);
    await page.locator('.app[data-conn="live"]').waitFor();
    await run(page);
  } finally { await context.close(); }
}

/** Words selected as the browser's own handles leave them: a finger's press before, then the selection alone. */
async function held(page: Page, words: string): Promise<{ top: number; bottom: number }> {
  const p = page.locator('.review .doc-body p', { hasText: words }).first();
  await p.tap();
  return p.evaluate((e, w) => {
    const t = e.firstChild as Text, i = t.data.indexOf(w), r = document.createRange();
    r.setStart(t, i); r.setEnd(t, i + w.length);
    getSelection()!.removeAllRanges(); getSelection()!.addRange(r);
    const b = r.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom };
  }, words);
}

/** One finger put down, drawn along and lifted, as the browser itself is told of it. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const cdp = await page.context().newCDPSession(page), at = (k: number) => [{ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let k = 1; k <= 8; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(k / 8) }); await page.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

for (const [name, size] of [['upright', UP], ['on its side', SIDE]] as const) {
  test(`a tablet ${name}: words selected by a finger offer Comment, Explain and Approve under them, and a comment on them is written`, () => screen(itemAt('demo', DOC), size, true, async (page) => {
    await page.locator('.review[data-ready]').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-phone')), false);
    const at = await held(page, 'freeze the encoder');
    const menu = page.locator('.sel-menu');
    await menu.waitFor();
    assert.deepEqual((await menu.locator('button').allTextContents()).map(flat), ['Comment', 'Explain', 'Approve']);
    const box = (await menu.boundingBox())!;
    assert.ok(box.y > at.bottom + 20, `the menu at ${box.y} leaves the browser's handles room under ${at.bottom}`);
    assert.ok(box.x >= 0 && box.x + box.width <= size.width, 'the menu is in the window');
    await menu.locator('[data-act="sel-comment"]').tap();
    await page.locator('.composer textarea').fill(`Why five? ${name}`);
    await page.locator('.composer [data-act="add-comment"], .composer .btn-primary').first().tap();
    const card = page.locator('.cmt[data-draft]');
    await card.waitFor();
    assert.match(flat(await card.innerText()), /freeze the encoder.*Why five\?/);
  }));

  test(`a tablet ${name}: everything pressed is as large as a finger, and nothing is wider than the window`, async () => {
    for (const at of ['#/inbox', '#/projects', '#/p/demo', '#/p/demo/w/add-head', itemAt('demo', DOC)]) await screen(at, size, true, async (page) => {
      await page.waitForTimeout(300);
      assert.deepEqual(await tooSmall(page), [], at);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, at);
    });
  });
}

test('turned upright while a comment is written, the tablet brings the comment along', () => screen(itemAt('demo', DOC), SIDE, true, async (page) => {
  await page.locator('.review[data-ready]').waitFor();
  await held(page, 'freeze the encoder');
  await page.locator('.sel-menu [data-act="sel-comment"]').tap();
  await page.locator('.composer textarea').fill('Half a thought');
  await page.setViewportSize({ width: SIDE.height, height: SIDE.width });
  await page.waitForFunction(() => { const b = document.querySelector('.composer textarea')?.getBoundingClientRect(); return !!b && b.left >= 0 && b.right <= innerWidth && getComputedStyle(document.querySelector('.margin')!).visibility === 'visible'; });
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Half a thought');
}));

test('upright, a review\'s head is one line, Back, the crumb and the comments, and the decision stands at the foot', () => screen(itemAt('demo', DOC), UP, true, async (page) => {
  await page.locator('.review[data-ready]').waitFor();
  const at = async (sel: string) => { const b = (await page.locator(`.review .titlerow ${sel}`).first().boundingBox())!; return { left: b.x, mid: b.y + b.height / 2 }; };
  const back = await at('>.btn:first-child'), crumb = await at('>.crumb'), comments = await at('>.margin-btn'), row = (await page.locator('.review .titlerow').boundingBox())!, approve = (await page.locator('.review .rv-foot [data-act="approve"]').boundingBox())!;
  assert.ok(back.left < crumb.left && crumb.left < comments.left, 'in that order');
  assert.ok(Math.abs(back.mid - crumb.mid) < 2 && Math.abs(back.mid - comments.mid) < 2 && row.height < 60, `${back.mid}, ${crumb.mid}, ${comments.mid} in a row of ${row.height}`);
  assert.ok(approve.y > UP.height - 80 && approve.y + approve.height <= UP.height, `at the foot: ${approve.y}`);
}));

test('at the foot of the window the menu stands over the words, never on them', () => screen(itemAt('demo', DOC), { width: 1024, height: 560 }, true, async (page) => {
  await page.locator('.review[data-ready]').waitFor();
  const p = page.locator('.review .doc-body p', { hasText: 'Second proposal' });
  await p.evaluate((e) => { const pane = e.closest<HTMLElement>('.pane-scroll')!; pane.style.paddingTop = `${innerHeight - 40 - e.getBoundingClientRect().bottom}px`; });
  const at = await held(page, 'freeze the encoder');
  assert.ok(at.bottom > 560 - 64, `the words stand at the foot: ${at.bottom}`);
  const box = (await page.locator('.sel-menu').boundingBox())!;
  assert.ok(box.y >= 0 && box.y + box.height < at.top, `the menu, ${box.y} to ${box.y + box.height}, is over ${at.top}`);
}));

for (const [width, height] of [[1000, 560], [1440, 820]] as const) test(`at ${width}x${height} a source beside its PDF wraps its lines, each number beside where its line begins`, () => screen(itemAt('demo', TEX), { width, height }, true, async (page) => {
  const pre = page.locator('.rv-src pre.plain');
  await pre.waitFor();
  assert.equal(await page.locator('.rv-split').getAttribute('data-stood'), 'beside');
  const seen = await pre.evaluate((e) => {
    const nums = [...e.closest('.src')!.querySelectorAll<HTMLElement>('.src-nums span')].map((n) => n.getBoundingClientRect()), box = e.getBoundingClientRect();
    return { wide: e.scrollWidth - e.clientWidth, left: e.scrollLeft, numbers: nums[nums.length - 1]!.bottom, text: box.bottom, tall: Math.max(...nums.map((n) => n.height)), short: Math.min(...nums.map((n) => n.height)) };
  });
  assert.equal(seen.left, 0);
  assert.ok(seen.wide <= 1, `${seen.wide} px of the lines are cut off`);
  assert.ok(seen.tall > seen.short * 1.5, 'a line that wraps has a number as high as it');
}));

test('in the vault a folder\'s chevron stands beside its name', () => screen('#/vault', UP, true, async (page) => {
  const row = page.locator('.vault-tree .ft-folder').first();
  await row.waitFor();
  const [sign, name] = await row.evaluate((r) => [r.querySelector('svg')!, r.querySelector('.nm')!].map((e) => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; }));
  assert.ok(Math.abs(sign! - name!) < 2, `${sign} beside ${name}`);
}));

test('a region is drawn by a finger, on a PDF and on a picture', async () => {
  for (const [item, on, press] of [[PDF, '.pdf-pg:has(canvas)', '.pdf-mark'], [PIC, '.stage-pic', '.pic-mark-btn']] as const) await screen(itemAt('demo', item), SIDE, true, async (page) => {
    await page.locator(on).first().waitFor();
    await page.waitForTimeout(400);
    await page.locator(press).tap();
    const b = (await page.locator(on).first().boundingBox())!, top = Math.max(b.y, 330);
    await drag(page, { x: b.x + b.width * 0.2, y: top + 20 }, { x: b.x + b.width * 0.6, y: top + 120 });
    await page.locator('.sel-menu').waitFor();
    await until(async () => {                              // the browser drops a tap in the first 300 ms after a drag
      await page.waitForTimeout(400);
      if (await page.locator('.composer textarea').count()) return true;
      await page.locator('.sel-menu [data-act="sel-comment"]').tap({ timeout: 1000 }).catch(() => {});
      return false;
    }, 'the comment is written');
    assert.equal(await page.locator('.pic-region').count(), 1, item);
  });
});

test('words of a PDF selected by a finger offer the same menu', () => screen(itemAt('demo', PDF), UP, true, async (page) => {
  const words = page.locator('.pdf-pg .textLayer span', { hasText: 'depth network' }).first();
  await words.tap();
  await words.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
  await page.locator('.sel-menu [data-act="sel-comment"]').tap();
  assert.match(flat(await page.locator('.composer').innerText()), /depth network/);
}));

test('a finger that starts on a picture shown whole scrolls the page', () => screen(itemAt('demo', PIC), { width: 1024, height: 420 }, true, async (page) => {
  await page.locator('.stage-pic img').waitFor();
  await page.waitForTimeout(300);
  const far = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('.review *')].map((e) => e.scrollTop)));
  assert.equal(await far(), 0);
  const b = (await page.locator('.stage').boundingBox())!, x = b.x + b.width / 2;
  await drag(page, { x, y: 400 }, { x, y: 200 });
  await page.waitForTimeout(200);
  assert.ok(await far() > 60, `scrolled ${await far()}`);
}));

test('a mouse\'s window of the same size keeps its sizes, and its menu over the words', () => screen(itemAt('demo', DOC), SIDE, false, async (page) => {
  await page.locator('.review[data-ready]').waitFor();
  const high = (sel: string) => page.locator(sel).filter({ visible: true }).first().evaluate((e) => Math.round(e.getBoundingClientRect().height));
  assert.deepEqual([await high('.review .btn-sm'), await high('.topbar .icon-btn'), await high('.side .tree-item'), await high('.topbar .switch')], [28, 32, 32, 20]);
  await page.locator('.review .doc-body p', { hasText: 'Second proposal' }).dblclick({ position: { x: 20, y: 12 } });
  const menu = page.locator('.sel-menu');
  await menu.waitFor();
  const p = (await page.locator('.review .doc-body p', { hasText: 'Second proposal' }).boundingBox())!, box = (await menu.boundingBox())!;
  assert.ok(box.y < p.y, 'over the words');
}));

test('a sign-in to Tailscale that ends soon stands over the inbox, and nowhere else', async () => {
  const context = await (await chrome()).newContext({ viewport: UP, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    let head: Record<string, string> = {};
    await page.route('**/v1/health', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, headers: { ...res.headers(), ...head } }); });
    const open = async (at: string, ready: string) => { await page.goto('about:blank'); await page.goto(`${h.url}/${at}`); await page.locator(ready).first().waitFor(); };
    await open('#/inbox', '.inbox-sec .row');
    assert.equal(await page.locator('.sign-in').count(), 0, 'nothing ends');
    head = { 'x-cortex-sign-in': 'computer=2027-06-20T12:00:00Z' };
    await open('#/inbox', '.sign-in');
    assert.match(flat(await page.locator('.sign-in').textContent()), /^Your computer's sign-in to Tailscale ends on 20 June 2027\./);
    const [note, first] = [await page.locator('.sign-in').boundingBox(), await page.locator('.inbox-sec').first().boundingBox()];
    assert.ok(note!.y + note!.height <= first!.y, 'it covers no row');
    await open(itemAt('demo', DOC), '.review .doc-body p');
    assert.equal(await page.locator('.sign-in').count(), 0, 'a review has its room');
  } finally { await context.close(); }
});
