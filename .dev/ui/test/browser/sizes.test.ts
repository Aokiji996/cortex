// The window's five sizes (src/layout.ts) as master meets them: at each of eight windows and on both sides of each limit
// nothing scrolls the page sideways, and as many panes stand beside each other as the size has; in a medium window a
// review's head is one line and its decision a bar at the foot, pressed by a finger; in an expanded one the rail leads
// where it says; the menu and the comments slide over the page, close with Escape and give the focus back, and what they
// lie over is out of Tab's reach; and a window dragged or a tablet turned across a limit keeps the file, the place read,
// a comment being written and what is open. And a LaTeX source with its PDF: the PDF stands under it until beside it the
// PDF is drawn at about 60%, by the room of the two and not by the window's size, and the comments wait behind their button
// under 1,400 px.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { chrome, closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { tooSmall } from '../phone.ts';
import { pdfOf } from '../sample.ts';

type Size = 'compact' | 'medium' | 'expanded' | 'large' | 'extra';
interface Window { width: number; height: number; size: Size; finger?: boolean }
const W = (width: number, height: number, size: Size, finger = false): Window => ({ width, height, size, finger });
const WINDOWS = [
  W(390, 664, 'compact', true), W(844, 390, 'compact', true), W(820, 1180, 'medium', true), W(1180, 820, 'expanded', true), W(960, 1000, 'expanded'), W(1440, 900, 'large'), W(1920, 970, 'extra'), W(2560, 1330, 'extra'),
  W(599, 900, 'compact'), W(600, 900, 'medium'), W(839, 1000, 'medium'), W(840, 1000, 'expanded'), W(1199, 800, 'expanded'), W(1200, 800, 'large'), W(1599, 900, 'large'), W(1600, 900, 'extra'),
];
const UP = { width: 820, height: 1180 }, SIDE = { width: 1180, height: 820 }, DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 664 };

const DOC = doc('add-head', 'changes/add-head/proposal.md'), QUICK = doc('add-head', 'changes/add-head/quick.md'), DEEP = doc('add-head', 'changes/add-head/notes/on/the/encoder/a-name-that-is-long-enough-to-need-the-room.md');
const TEX = doc('add-head', 'changes/add-head/tex/method.tex'), PDF = doc('add-head', 'changes/add-head/paper.pdf');
const WORDS = 'The encoder is frozen for the first epochs and the head is trained on the indoor split alone, then both are trained on every split together until the loss on the held-out scenes stands still.';
const LONG = `# Proposal\n\n${Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. ${WORDS}`).join('\n\n')}\n`;
const SOURCE = `\\section{Method}\n${Array.from({ length: 90 }, (_, i) => `Sentence ${i + 1} of the method. ${WORDS}`).join('\n')}\n`;
/** A source whose words its PDF has, a part to a page, so that the PDF follows it; a word changed since the approval stands
 *  far to the right on its fourth line. */
const RUN = doc('add-head', 'changes/add-head/tex/run.tex'), BIRDS = ['heron', 'falcon', 'sparrow', 'lapwing'];
const says = (part: number, k: number) => `Reading ${k} of the ${BIRDS[part]} scenes gave run ${100 * (part + 1) + k} its error.`;
const PARTS = BIRDS.map((_, p) => Array.from({ length: 24 }, (_, k) => says(p, k + 1)));
const run = (epochs: string) => `${PARTS.map((lines, p) => `\\section{The ${BIRDS[p]} part}\n${lines.map((l, k) => (p === 0 && k === 2 ? `${l} ${WORDS} It ran for ${epochs} epochs.` : l)).join('\n')}\n`).join('')}`;
const PAGES = Array.from({ length: 4 }, (_, i) => [`${i + 1} Method`, 'We train a depth network on the indoor split.']);

let h: Hub, cc: StandIn;
before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.fake.note('daily/today.md', '# Today\n');
  cc = await h.agent('demo', 'add-head', 'cc');
  h.write('demo', DOC, LONG);
  h.write('demo', QUICK, '# Quick\n\nOne thing to approve.\n');
  h.write('demo', DEEP, '# Notes\n\nOn the encoder.\n');
  h.write('demo', TEX, SOURCE);
  h.write('demo', doc('add-head', 'changes/add-head/tex/method.pdf'), pdfOf(PAGES));
  h.write('demo', PDF, pdfOf(PAGES));
  h.write('demo', RUN, run('five'));
  h.write('demo', doc('add-head', 'changes/add-head/tex/run.pdf'), pdfOf(PARTS.map((lines, p) => [`${p + 1} The ${BIRDS[p]} part`, ...lines])));
  for (const i of [DOC, QUICK, DEEP, TEX, PDF, RUN]) await cc.review(i);
  await h.http('POST', '/v1/projects/demo/approve', { item: RUN, hash: await h.hash('demo', RUN) });
  await h.http('POST', '/v1/projects/demo/send', {});
  h.write('demo', RUN, run('ten'));
  await cc.review(RUN);
});
after(async () => { await closeChrome(); await h.stop(); });

/** Runs `run` in a window worked by a finger (a tablet, a phone) or by a mouse. */
async function screen(at: string, w: { width: number; height: number; finger?: boolean }, run: (page: Page) => Promise<void>): Promise<void> {
  if (!w.finger) { await withPage(h, [at, { width: w.width, height: w.height }] as const, (o) => { o.page.setDefaultTimeout(6000); return run(o.page); }); return; }
  const context = await (await chrome()).newContext({ viewport: { width: w.width, height: w.height }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(`${h.url}/${at}`);
    await page.locator('.app[data-conn="live"]').waitFor();
    await run(page);
  } finally { await context.close(); }
}
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
const ready = (page: Page, item: string) => page.locator(`.review[data-item="${item}"][data-ready]`).waitFor();

/** What of the page stands in sight now, from left to right and from top to bottom. */
const panes = (page: Page): Promise<string[]> => page.evaluate(() => {
  const seen: [string, DOMRect][] = [];
  for (const [name, sel] of [['rail', '.rail'], ['menu', '.side'], ['source', '.rv-src'], ['pdf', '.rv-pdf'], ['text', '.rv-main .doc-body'], ['comments', '.review .margin']] as const) {
    const e = document.querySelector<HTMLElement>(sel), r = e?.getBoundingClientRect();
    if (e?.checkVisibility({ visibilityProperty: true }) && r && r.width > 0 && r.right > 1 && r.left < innerWidth - 1 && r.bottom > 1 && r.top < innerHeight - 1) seen.push([name, r]);
  }
  return seen.sort(([, a], [, b]) => a.left - b.left || a.top - b.top).map(([n]) => n);
});
const BESIDE: Record<Size, { text: string[]; latex: string[] }> = {
  compact: { text: ['text'], latex: ['source'] },
  medium: { text: ['text'], latex: ['source', 'pdf'] },
  expanded: { text: ['rail', 'text', 'comments'], latex: ['rail', 'source', 'pdf'] },
  large: { text: ['menu', 'text', 'comments'], latex: ['menu', 'source', 'pdf'] },
  extra: { text: ['menu', 'text', 'comments'], latex: ['menu', 'source', 'pdf', 'comments'] },
};
/** From here a LaTeX source, its PDF and the comments stand beside each other (THREE_PANES in src/layout.ts). */
const THREE = 1400;
/** The least the PDF of a source stands at, in hundredths of its own size. */
const PERCENT: Record<string, number> = { '820x1180': 90, '1180x820': 60, '960x1000': 90, '1440x900': 48, '1920x970': 74, '2560x1330': 98 };

for (const w of WINDOWS) {
  const name = `${w.width}x${w.height}`;
  test(`${name}, ${w.size}: nothing scrolls the page sideways, and ${w.size === 'compact' || w.size === 'medium' ? 'one column stands' : 'the panes of the size stand beside each other'}`, async () => {
    const places: [string, string, string, string[] | null][] = [
      ['the inbox', '#/inbox', '.inbox-sec .row', null], ['a project', '#/p/demo', '.view .wt-card, .view .row', null], ['the vault', '#/vault', '.vault-tree .ft-row', null],
      ['a markdown review', itemAt('demo', DOC), '.review[data-ready] .doc-body p', BESIDE[w.size].text], ['a LaTeX review', itemAt('demo', TEX), '.review[data-ready] .rv-src pre', w.width >= THREE ? BESIDE.extra.latex : BESIDE[w.size].latex],
    ];
    for (const [what, at, sel, beside] of places) await screen(at, w, async (page) => {
      await page.locator(sel).first().waitFor();
      if (beside?.includes('pdf')) await page.locator('.rv-pdf .pdf-pg:has(canvas)').first().waitFor();
      await frames(page);
      assert.equal(await page.locator('.app').getAttribute('data-size'), w.size, what);
      assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-phone')), w.size === 'compact');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${what} is as wide as the window`);
      const out = await page.evaluate(() => { const b = document.querySelector('.topbar')!; return [...b.querySelectorAll('button')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className); });
      assert.deepEqual(out, [], `${what}: every button of the top bar is in the window`);
      const now = await panes(page);
      if (beside) assert.deepEqual(now, beside, what);
      else assert.deepEqual(now.filter((x) => x === 'rail' || x === 'menu'), w.size === 'expanded' ? ['rail'] : w.size === 'large' || w.size === 'extra' ? ['menu'] : [], what);
      const least = beside?.includes('pdf') ? PERCENT[name] : undefined;
      if (least) { const pct = parseFloat((await page.locator('.rv-pdf .pdf-pct').textContent())!); assert.ok(pct >= least, `the PDF stands at ${pct}%, ${least}% at least`); }
      if (what === 'a LaTeX review' && w.size === 'medium') {
        const [s, p] = await page.evaluate(() => ['.rv-src', '.rv-pdf'].map((q) => document.querySelector(q)!.getBoundingClientRect()).map((r) => [r.top, r.bottom])) as [number[], number[]];
        assert.ok(s[1]! <= p[0]! + 1, `the source (${s}) stands over its PDF (${p})`);
      }
    });
  });
}

for (const w of WINDOWS.filter((x) => x.size === 'medium')) test(`${w.width}x${w.height}: a review's head is one line, a long name is cut with the whole in its title, and the decision stands at the foot`, async () => {
  for (const item of [DOC, DEEP, TEX]) await screen(itemAt('demo', item), w, async (page) => {
    await ready(page, item);
    const row = await page.locator('.review .titlerow').evaluate((e) => {
      const mid = [...e.children].filter((c) => c.getClientRects().length).map((c) => { const r = c.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
      return { high: e.getBoundingClientRect().height, spread: Math.max(...mid) - Math.min(...mid), wide: e.scrollWidth - e.clientWidth, words: (e as HTMLElement).innerText.replace(/\s+/g, ' '), title: e.querySelector('.crumb')!.getAttribute('title') };
    });
    assert.ok(row.high < 60 && row.spread <= 2 && row.wide <= 1, `one line: ${JSON.stringify(row)}`);
    assert.match(row.words, /Back.*Needs review.*Comments 0/);
    assert.equal(row.title, `demo / add-head / ${item.slice(item.indexOf(':openspec/') + 10)}`);
    assert.equal(await page.locator('.review .titlerow .decide').count(), 0, 'the head decides nothing');
    const text = (await page.locator('.review .rv-body').boundingBox())!;
    assert.ok(text.y <= 160, `the document begins at ${text.y}`);
    const foot = (await page.locator('.review .rv-foot').boundingBox())!;
    assert.ok(Math.abs(foot.y + foot.height - w.height) < 1 && text.y + text.height <= foot.y + 1, 'the foot ends the window, under the text');
    for (const b of await page.locator('.rv-foot button').all()) { const r = (await b.boundingBox())!; assert.ok(r.height >= 44 && r.x >= 0 && r.x + r.width <= w.width, `${flat(await b.textContent())} is ${r.height} px high`); }
  });
});

test('at the foot of a medium window a finger approves, and a note opens over the foot', () => screen(itemAt('demo', QUICK), { ...UP, finger: true }, async (page) => {
  await ready(page, QUICK);
  await page.locator('.rv-foot [data-act="approve-note"], .rv-foot button', { hasText: 'note' }).first().tap();
  const note = (await page.locator('.note-box').boundingBox())!, foot = (await page.locator('.rv-foot').boundingBox())!;
  assert.ok(note.y + note.height <= foot.y + 1 && note.y > UP.height / 2, `the note's box, ${note.y} to ${note.y + note.height}, stands on the foot at ${foot.y}`);
  await page.locator('.note-box button', { hasText: 'Cancel' }).tap();
  assert.deepEqual(await tooSmall(page), []);
  await page.locator('.rv-foot [data-act="approve"]').tap();
  await page.locator('.send-btn[data-n="1"]').waitFor();
  await page.locator('.send-btn').tap();
  await until(async () => (await h.item('demo', QUICK))?.state === 'approved', 'it is approved');
}));

test('the rail\'s entries lead where they say, the current one is marked, and the inbox says how much waits', () => withPage(h, ['#/inbox', SIDE] as const, async (o) => {
  const page = o.page;
  o.quiet.on = true;                                     // no papers service stands behind this hub: the Read views say so
  const rail = page.getByRole('navigation', { name: 'Main places' });
  await rail.waitFor();
  assert.deepEqual((await rail.locator('.rail-name').allTextContents()), ['Inbox', 'Vault', 'Progress', 'Library', 'Math', 'Candidates', 'Console', 'Learn', 'Projects']);
  const waits = (await h.inbox()).length, inbox = rail.locator('[data-entry="inbox"]');
  assert.equal(flat(await inbox.locator('.rail-need').textContent()), String(waits));
  await rail.getByRole('link', { name: `Inbox ${waits} things wait for you` }).waitFor();
  for (const [entry, at] of [['vault', '#/vault'], ['progress', '#/progress'], ['library', '#/read/library'], ['math', '#/read/math'], ['candidates', '#/read/candidates'], ['console', '#/read/console'], ['learn', '#/read/learn'], ['projects', '#/projects'], ['inbox', '#/inbox']] as const) {
    const link = rail.locator(`[data-entry="${entry}"]`), box = (await link.boundingBox())!;
    assert.ok(box.height >= 44 && box.width >= 44, `${entry} is ${box.width}x${box.height}`);
    await link.click();
    await until(() => new URL(page.url()).hash.startsWith(at), `${entry} leads to ${at}`);
    await until(async () => (await rail.locator('[aria-current]').evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.entry))).join() === entry, `${entry} is the one marked`);
    assert.ok(await link.locator('.rail-name').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${entry}'s name is whole`);
  }
  await page.goto(`${h.url}/${itemAt('demo', DOC)}`);
  await ready(page, DOC);
  assert.equal(await rail.locator('[data-entry="projects"]').getAttribute('aria-current'), 'true', 'a file lies in a project');
}));

/** Goes through the page with Tab, and says what had the focus: where any of it was out of sight or covered, the test fails. */
async function walk(page: Page, most = 60): Promise<string[]> {
  const went: string[] = [];
  for (let i = 0; i < most; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const r = [...e.getClientRects()].find((x) => x.width > 0 && x.height > 0), x = r ? Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)) : 0, y = r ? r.top + r.height / 2 : 0;
      const top = r && document.elementFromPoint(x, y);
      const area = e.closest('.topbar') ? 'bar' : e.closest('.rail') ? 'rail' : e.closest('.side') ? 'menu' : e.closest('.margin') ? 'comments' : e.closest('.rv-foot') ? 'foot' : e.closest('.titlerow') ? 'head' : e.closest('.rv-facts') ? 'facts' : e.closest('.rv-main') ? 'text' : e.matches('.skip') ? 'skip' : 'other';
      return { area, sight: !!r && e.checkVisibility({ visibilityProperty: true }) && !!top && (e.contains(top) || top.contains(e)), what: (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 40), at: [Math.round(x), Math.round(y)] };
    });
    if (!at) break;
    assert.ok(at.sight, `Tab reached what is not in sight: ${JSON.stringify(at)}`);
    if (went.at(-1) !== at.area) went.push(at.area);
  }
  return went;
}

for (const [size, view] of [['medium', UP], ['expanded', SIDE]] as const) test(`${size}: the menu slides over the page, Escape closes it and gives the focus back, a place chosen leads there; nothing under it is reached`, () => withPage(h, [itemAt('demo', DOC), view] as const, async ({ page }) => {
  await ready(page, DOC);
  const button = page.getByRole('button', { name: 'Menu', exact: true }), side = page.locator('.side');
  assert.equal(await side.isVisible(), false);
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(await walk(page), size === 'medium' ? ['skip', 'bar', 'head', 'facts', 'text', 'foot'] : ['skip', 'bar', 'rail', 'head', 'facts', 'text', 'comments'], 'Tab follows the eye');
  await button.click();
  await side.locator('.tree-item').first().waitFor();
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
  await until(() => page.evaluate(() => !!document.activeElement?.closest('.side')), 'the focus is in the menu');
  await until(async () => (await side.boundingBox())!.x === 0, 'it has slid in');
  const box = (await side.boundingBox())!;
  assert.ok(box.width >= 300 && box.width <= 420, `the menu is ${box.width} px wide`);
  const went = await walk(page);
  assert.ok(went.every((a) => a === 'menu' || a === 'bar' || a === 'skip'), `only the menu and the bar over it: ${went}`);
  await page.keyboard.press('Escape');
  await side.waitFor({ state: 'hidden' });
  assert.equal(await button.evaluate((e) => e === document.activeElement), true, 'the focus is back on its button');
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  await button.click();
  await side.locator('a', { hasText: 'Inbox' }).first().click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  await side.waitFor({ state: 'hidden' });
}));

for (const [size, view, item] of [['medium', UP, DOC], ['expanded, with a source and its PDF', SIDE, TEX], ['large, with a source and its PDF', { width: 1280, height: 900 }, TEX]] as const) test(`${size}: the comments slide over behind "Comments", Escape closes them and gives the focus back`, () => withPage(h, [itemAt('demo', item), view] as const, async ({ page }) => {
  await ready(page, item);
  const button = page.locator('.titlerow .margin-btn'), margin = page.locator('.review .margin');
  assert.equal(await margin.isVisible(), false);
  await button.click();
  await margin.locator('.margin-head').waitFor();
  assert.equal(await button.getAttribute('aria-expanded'), 'true');
  await until(() => page.evaluate(() => !!document.activeElement?.closest('.margin')), 'the focus is in the comments');
  await until(async () => { const b = (await margin.boundingBox())!; return b.x + b.width === view.width; }, 'they have slid in');
  const went = await walk(page);
  assert.ok(went.every((a) => ['comments', 'bar', 'skip'].includes(a)), `what lies under them is not reached: ${went}`);
  await page.keyboard.press('Escape');
  await margin.waitFor({ state: 'hidden' });
  assert.equal(await button.evaluate((e) => e === document.activeElement), true, 'the focus is back on its button');
  await button.click();
  await page.locator('.scrim').click({ position: { x: 40, y: 300 } });
  await margin.waitFor({ state: 'hidden' });
}));

test('a source alone and a PDF alone have the comments beside them in an expanded window', () => withPage(h, [itemAt('demo', TEX), SIDE] as const, async ({ page }) => {
  await ready(page, TEX);
  for (const [button, beside] of [['Source', ['rail', 'source', 'comments']], ['PDF', ['rail', 'pdf', 'comments']], ['Both', ['rail', 'source', 'pdf']]] as const) {
    await page.locator('.rv-cols button', { hasText: button }).click();
    await until(async () => (await panes(page)).join() === beside.join(), `${button}: ${beside.join(', ')}`);
  }
}));

test('nothing slides where less motion is asked for', async () => {
  const context = await (await chrome()).newContext({ viewport: UP, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.goto(`${h.url}/${itemAt('demo', DOC)}`);
    await ready(page, DOC);
    assert.deepEqual(await page.evaluate(() => ['.side', '.review .margin'].map((q) => { const s = getComputedStyle(document.querySelector(q)!); return Math.max(...s.transitionDuration.split(',').map(parseFloat)) + Math.max(...s.animationDuration.split(',').map(parseFloat)); })), [0, 0]);
  } finally { await context.close(); }
});

/** The block at the top of the pane that is read: its line in the file, and how far it begins from the pane's top. */
const readAt = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => {
  const top = el.closest('.pane-scroll')!.getBoundingClientRect().top;
  for (const b of el.querySelectorAll<HTMLElement>('p[data-l], .src-nums span')) if (b.getBoundingClientRect().bottom > top + 6) return (b.dataset.l ?? b.textContent ?? '').trim();
  return '';
});

test('a window dragged across every limit keeps the file and the paragraph read at the top of its pane', () => withPage(h, [itemAt('demo', DOC), SIDE] as const, async ({ page }) => {
  await ready(page, DOC);
  await page.locator('.review .doc-body p', { hasText: 'Paragraph 18.' }).evaluate((e) => { const pane = e.closest('.pane-scroll')!; pane.scrollTop += e.getBoundingClientRect().top - pane.getBoundingClientRect().top + 8; });
  await frames(page);
  const at = await readAt(page, '.review .doc-body');
  assert.notEqual(at, '');
  for (const view of [UP, { width: 600, height: 900 }, PHONE, UP, SIDE, { width: 1199, height: 820 }, { width: 1200, height: 820 }, DESK, { width: 1920, height: 970 }, UP]) {
    await page.setViewportSize(view);
    await until(async () => (await readAt(page, '.review .doc-body')) === at, `at ${view.width} px the paragraph of line ${at} is at the top`);
    await page.waitForTimeout(120);
    assert.equal(await readAt(page, '.review .doc-body'), at, `at ${view.width} px`);
    assert.equal(new URL(page.url()).hash, itemAt('demo', DOC));
  }
}));

test('a source and its PDF keep their line and their page across the limits', () => withPage(h, [itemAt('demo', TEX), DESK] as const, async ({ page }) => {
  await ready(page, TEX);
  await page.locator('.rv-pdf .pdf-pg:has(canvas)').first().waitFor();
  await page.locator('.rv-src .src-nums span').nth(39).evaluate((e) => { const pane = e.closest('.pane-scroll')!; pane.scrollTop += e.getBoundingClientRect().top - pane.getBoundingClientRect().top + 2; });
  const at = await readAt(page, '.rv-src .src');
  assert.equal(at, '40');
  // the PDF is scrolled by the wheel, as master does it: moved by a script it would go on following the source
  await page.locator('.rv-pdf .pdf-sheet').first().hover();
  await until(async () => {
    const off = await page.locator('.rv-pdf .pdf-sheet').nth(2).evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('.pane-scroll')!.getBoundingClientRect().top - 60));
    if (Math.abs(off) <= 2) return true;
    await page.mouse.wheel(0, off);
    await page.waitForTimeout(100);
    return false;
  }, 'the third page is wheeled to');
  const where = () => page.locator('.rv-pdf .pdf-where').textContent().then(flat);
  await until(async () => (await where()) === 'Page 3 of 4', 'the third page is read');
  for (const view of [SIDE, UP, SIDE, DESK]) {
    await page.setViewportSize(view);
    await until(async () => (await readAt(page, '.rv-src .src')) === at, `at ${view.width} px line ${at} is at the top`);
    await until(async () => (await where()) === 'Page 3 of 4', `at ${view.width} px the PDF is at its third page`);
    await page.waitForTimeout(1000);                       // past what the source tells of its lines at its new width
    assert.deepEqual([await readAt(page, '.rv-src .src'), await where()], [at, 'Page 3 of 4'], `at ${view.width} px both stay`);
  }
}));

test('a comment being written crosses every limit with its words, its caret and the focus', () => withPage(h, [itemAt('demo', DOC), SIDE] as const, async ({ page }) => {
  await ready(page, DOC);
  await selectWords(page, '.review .doc-body p', 'encoder', 'frozen');
  await page.locator('.sel-menu [data-act="sel-comment"]').click();
  const box = page.locator('.composer textarea');
  await until(() => box.evaluate((e) => e === document.activeElement), 'the box has the focus');
  await page.keyboard.type('Half a thought');
  await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 6));
  for (const view of [UP, { width: 600, height: 900 }, PHONE, UP, DESK, SIDE]) {
    await page.setViewportSize(view);
    await until(() => page.evaluate(() => {
      const e = document.querySelector<HTMLTextAreaElement>('.composer textarea'), r = e?.getBoundingClientRect();
      return !!e && !!r && e === document.activeElement && e.checkVisibility({ visibilityProperty: true }) && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.top < innerHeight && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 8));
    }), `at ${view.width} px the box is in sight with the focus`);
    assert.deepEqual(await box.evaluate((e: HTMLTextAreaElement) => [e.value, e.selectionStart, e.selectionEnd]), ['Half a thought', 4, 6], `at ${view.width} px`);
  }
  await page.keyboard.press('End');
  await page.keyboard.type(', and its end');
  assert.equal(await box.inputValue(), 'Half a thought, and its end');
  await page.locator('.composer button', { hasText: 'Cancel' }).click();
}));

/** How a LaTeX source and its PDF stand, at what the PDF is drawn, where the comments are, and whether the lines are seen
 *  from their first letters. */
const both = (page: Page) => page.evaluate(() => {
  const s = document.querySelector('.rv-src')!.getBoundingClientRect(), p = document.querySelector('.rv-pdf')!.getBoundingClientRect(), pre = document.querySelector<HTMLElement>('.rv-src pre')!, one = document.createRange();
  one.setStart(pre.firstChild!, 0); one.setEnd(pre.firstChild!, 1);
  const letter = one.getBoundingClientRect(), box = pre.getBoundingClientRect(), shown = (q: string) => !!document.querySelector<HTMLElement>(q)?.checkVisibility({ visibilityProperty: true });
  return { stand: p.top >= s.bottom - 2 ? 'under' : 'beside', pct: parseFloat(document.querySelector('.rv-pdf .pdf-pct')!.textContent!), comments: shown('.review .margin'), button: shown('.titlerow .margin-btn'), letters: letter.left >= box.left && letter.right <= box.right };
});
const drawn = (page: Page) => page.locator('.rv-pdf .pdf-pg:has(canvas)').first().waitFor();

for (const [width, height, stand] of [[840, 1000, 'under'], [960, 1000, 'under'], [1180, 820, 'beside'], [1200, 800, 'under'], [1280, 1330, 'under'], [1399, 900, 'beside'], [1400, 900, 'beside'], [1440, 900, 'beside'], [1000, 560, 'beside']] as const) {
  test(`${width}x${height}: the PDF of a LaTeX source stands ${stand === 'under' ? 'under it' : 'beside it'}, and the comments ${width >= THREE ? 'beside the two' : 'behind their button'}`, async () => {
    for (const finger of [false, true]) for (const item of [TEX, RUN]) await screen(itemAt('demo', item), { width, height, finger }, async (page) => {
      await ready(page, item);
      await drawn(page);
      await page.waitForTimeout(150);                      // the look at a change, as a file opens
      const now = await both(page), what = `${finger ? 'a finger' : 'a mouse'}: ${JSON.stringify(now)}`;
      assert.equal(now.stand, stand, what);
      assert.deepEqual([now.comments, now.button], width >= THREE ? [true, false] : [false, true], what);
      if (stand === 'under') assert.ok(now.pct >= 85, what);
      else if (width < THREE && height > 600) assert.ok(now.pct >= 58, what);
      // from 1,400 px a file still opens at a changed word past its pane's width, as it did
      if (item === TEX || width < THREE) assert.equal(now.letters, true, what);
    });
  });
}

test('one of the two alone stands as it did: the comments beside it from 840 px', () => withPage(h, [itemAt('demo', TEX), { width: 1280, height: 900 }] as const, async ({ page }) => {
  await ready(page, TEX);
  for (const [button, beside] of [['Source', 'menu,source,comments'], ['PDF', 'menu,pdf,comments'], ['Both', 'menu,source,pdf']] as const) {
    await page.locator('.rv-cols button', { hasText: button }).click();
    await until(async () => (await panes(page)).join() === beside, `${button}: ${beside}`);
  }
}));

test('behind their button in a large window the comments still take Alt+E, Alt+A and a region of the PDF', () => withPage(h, [itemAt('demo', RUN), { width: 1280, height: 1330 }] as const, async ({ page }) => {
  await ready(page, RUN);
  await drawn(page);
  const margin = page.locator('.review .margin'), box = page.locator('.composer textarea'), written = () => until(() => box.evaluate((e) => e === document.activeElement), 'the box is in sight with the focus');
  await selectWords(page, '.rv-src pre', 'Reading', 'heron');
  await page.locator('.sel-menu').waitFor();
  await page.keyboard.press('Alt+e');
  await margin.locator('.composer[data-kind="explain"]').waitFor();
  await written();
  await page.locator('.composer button', { hasText: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  await margin.waitFor({ state: 'hidden' });
  await selectWords(page, '.rv-src pre', 'Reading', 'heron');
  await page.locator('.sel-menu').waitFor();
  await page.keyboard.press('Alt+a');
  await page.locator('.titlerow .margin-btn', { hasText: 'Comments 1' }).waitFor();
  await page.locator('.pdf-mark').click();
  const pg = (await page.locator('.rv-pdf .pdf-pg').first().boundingBox())!, pane = (await page.locator('.rv-pdf').boundingBox())!, y = Math.max(pg.y, pane.y) + 90;
  await page.mouse.move(pg.x + 90, y);
  await page.mouse.down();
  await page.mouse.move(pg.x + 320, y + 80, { steps: 5 });
  await page.mouse.up();
  await page.locator('.sel-menu[data-region] [data-act="sel-comment"]').click();
  await margin.locator('.composer').waitFor();
  await written();
  await page.keyboard.type('This place');
  await page.locator('.composer .btn-primary').click();
  await page.locator('.titlerow .margin-btn', { hasText: 'Comments 2' }).waitFor();
}));

/** The source read at its line 31, and master's own scroll of the PDF to its third page, where the source is not. */
async function apart(page: Page, finger = false): Promise<() => Promise<void>> {
  await drawn(page);
  await page.locator('.rv-src .src-nums span:not([data-del])').nth(30).evaluate((e) => { const pane = e.closest('.pane-scroll')!; pane.scrollTop += e.getBoundingClientRect().top - pane.getBoundingClientRect().top + 2; });
  await page.waitForTimeout(400);                          // the PDF has followed the source
  const pane = (await page.locator('.rv-pdf').boundingBox())!, x = pane.x + pane.width / 2, y = pane.y + pane.height / 2;
  const cdp = finger ? await page.context().newCDPSession(page) : null;
  const on = async () => {
    if (!cdp) { await page.mouse.wheel(0, 120); await page.waitForTimeout(16); return; }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y + 60 }] });
    for (let k = 1; k <= 6; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 60 - 20 * k }] }); await page.waitForTimeout(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  if (!finger) await page.mouse.move(x, y);
  const above = () => page.locator('.rv-pdf .pdf-sheet').nth(2).evaluate((e) => e.getBoundingClientRect().top < e.closest('.pane-scroll')!.getBoundingClientRect().top);
  for (let i = 0; i < 60 && !(await above()); i++) await on();
  await page.waitForTimeout(2200);                         // master's scroll holds the PDF no more: what comes after would move it
  const line = await readAt(page, '.rv-src .src'), where = flat(await page.locator('.rv-pdf .pdf-where').textContent());
  assert.deepEqual([line, where], ['31', 'Page 3 of 4']);
  return async () => {
    await page.waitForTimeout(700);
    assert.deepEqual([await readAt(page, '.rv-src .src'), flat(await page.locator('.rv-pdf .pdf-where').textContent())], [line, where]);
  };
}
const stands = (page: Page, how: string) => until(async () => (await both(page)).stand === how, `the PDF stands ${how}`);

for (const finger of [false, true]) test(`the PDF that goes from beside the source to under it, and back, keeps its page, and the source its line, in a window of one size, worked by ${finger ? 'a finger, whose lines wrap' : 'a mouse'}`, () => screen(itemAt('demo', RUN), { width: 1390, height: 900, finger }, async (page) => {
  await ready(page, RUN);
  const kept = await apart(page, finger);
  for (const [width, height, how] of [[1210, 900, 'under'], [1390, 900, 'beside'], [1210, 560, 'beside'], [1210, 900, 'under'], [960, 900, 'under'], [1180, 900, 'beside'], [1440, 900, 'beside']] as const) {
    await page.setViewportSize({ width, height });
    await stands(page, how);
    await kept();
  }
}));

test('the menu\'s edge dragged to and fro at the limit turns the two once, and what is read and written stays', () => withPage(h, [itemAt('demo', RUN), { width: 1390, height: 900 }] as const, async ({ page }) => {
  await ready(page, RUN);
  const kept = await apart(page);
  await page.locator('.titlerow .margin-btn').click();
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  const box = page.locator('.composer textarea');
  await until(() => box.evaluate((e) => e === document.activeElement), 'the box has the focus');
  await page.keyboard.type('Half a thought');
  await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 6));
  await page.locator('.scrim').click({ position: { x: 40, y: 300 } });      // the box waits behind the button
  await page.locator('.review .margin').waitFor({ state: 'hidden' });
  await page.locator('.rv-split').evaluate((e) => { const w = window as unknown as { turns: string[] }; w.turns = []; new MutationObserver(() => w.turns.push((e as HTMLElement).dataset.stood ?? '')).observe(e, { attributes: true, attributeFilter: ['data-stood'] }); });
  const turns = () => page.evaluate(() => (window as unknown as { turns: string[] }).turns.join());
  const room = async () => (await page.locator('.rv-main').boundingBox())!.width, edge = (await page.locator('.side-edge').boundingBox())!, y = edge.y + 300;
  let x = edge.x + edge.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const to = async (width: number) => { x += (await room()) - width; await page.mouse.move(x, y, { steps: 4 }); await frames(page); };
  await to(1034);
  assert.equal(await turns(), '', 'a little past the limit the PDF still stands beside');
  await to(1028);
  await stands(page, 'under');
  for (let i = 0; i < 8; i++) { await to(1036); await to(1028); }
  assert.equal(await turns(), 'under', 'a hand that is not still turns them once');
  await to(1060);
  await stands(page, 'beside');
  for (let i = 0; i < 8; i++) { await to(1050); await to(1058); }
  assert.equal(await turns(), 'under,beside');
  await page.mouse.up();
  await kept();
  await page.locator('.titlerow .margin-btn').click();
  await until(() => box.evaluate((e) => e === document.activeElement), 'the box has the focus again');
  assert.deepEqual(await box.evaluate((e: HTMLTextAreaElement) => [e.value, e.selectionStart, e.selectionEnd]), ['Half a thought', 4, 6]);
}));

test('a comment on a source crosses from beside its PDF to over it and to three panes with its words, its caret and the focus', () => withPage(h, [itemAt('demo', RUN), SIDE] as const, async ({ page }) => {
  await ready(page, RUN);
  await selectWords(page, '.rv-src pre', 'Reading', 'heron');
  await page.locator('.sel-menu [data-act="sel-comment"]').click();
  const box = page.locator('.composer textarea');
  await until(() => box.evaluate((e) => e === document.activeElement), 'the box has the focus');
  await page.keyboard.type('Half a thought');
  await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 6));
  for (const [width, how] of [[960, 'under'], [1300, 'under'], [1440, 'beside'], [1399, 'beside'], [1180, 'beside']] as const) {
    await page.setViewportSize({ width, height: 900 });
    await stands(page, how);
    await until(() => box.evaluate((e) => { const r = e.getBoundingClientRect(); return e === document.activeElement && e.checkVisibility({ visibilityProperty: true }) && r.left >= 0 && r.right <= innerWidth && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 8)); }), `at ${width} px the box is in sight with the focus`);
    assert.deepEqual(await box.evaluate((e: HTMLTextAreaElement) => [e.value, e.selectionStart, e.selectionEnd]), ['Half a thought', 4, 6], `at ${width} px`);
  }
}));

test('the menu over selected words closes when the PDF turns and when the comments come beside, in a window of one size', () => withPage(h, [itemAt('demo', RUN), { width: 1390, height: 900 }] as const, async ({ page }) => {
  await ready(page, RUN);
  await drawn(page);
  for (const [width, how] of [[1210, 'under'], [1390, 'beside'], [1410, 'beside']] as const) {
    await selectWords(page, '.rv-src pre', 'Reading', 'heron');
    await page.locator('.sel-menu').waitFor();
    await page.setViewportSize({ width, height: 900 });
    await stands(page, how);
    await page.locator('.sel-menu').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => getSelection()!.isCollapsed), true, `at ${width} px`);
  }
}));

test('under the source the PDF follows it as it does beside it, but in one column', async () => {
  for (const [width, follows] of [[1280, true], [1390, true], [839, false]] as const) await withPage(h, [itemAt('demo', RUN), { width, height: 1000 }] as const, async ({ page }) => {
    await ready(page, RUN);
    await drawn(page);
    await page.waitForTimeout(300);
    await page.locator('.rv-src .pane-scroll').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    const page4 = async () => flat(await page.locator('.rv-pdf .pdf-where').textContent()) === 'Page 4 of 4';
    if (follows) await until(page4, `at ${width} px the PDF comes to the source's place`);
    else { await page.waitForTimeout(600); assert.equal(await page4(), false, `at ${width} px it stays where master left it`); }
  });
});

test('the menu over selected words closes at a limit, with the selection it was for', () => withPage(h, [itemAt('demo', DOC), DESK] as const, async ({ page }) => {
  await ready(page, DOC);
  for (const view of [SIDE, UP, DESK]) {
    await selectWords(page, '.review .doc-body p', 'encoder', 'frozen');
    await page.locator('.sel-menu').waitFor();
    await page.setViewportSize(view);
    await page.locator('.sel-menu').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => getSelection()!.isCollapsed), true, `at ${view.width} px`);
  }
}));

test('a drawer that is no drawer any more stands beside the text, and nothing is left covered', () => withPage(h, [itemAt('demo', DOC), UP] as const, async ({ page }) => {
  const free = async (what: string) => {
    await until(() => page.evaluate(() => !document.querySelector('.scrim') && !document.querySelector('.app')!.hasAttribute('data-drawer') && ![...document.querySelectorAll('[inert]')].some((e) => e.getClientRects().length)), what);
    const pane = (await page.locator('.review .rv-main').boundingBox())!;
    assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.rv-main'), [pane.x + pane.width / 2, pane.y + 200]), true, what);
  };
  const stand = (size: Size) => until(async () => (await panes(page)).join() === BESIDE[size].text.join(), `${BESIDE[size].text.join(', ')} beside each other`);
  await ready(page, DOC);
  await page.locator('.titlerow .margin-btn').click();
  await page.locator('.review .margin .margin-head').waitFor();
  await page.setViewportSize(SIDE);
  await free('the comments stand beside the text');
  await stand('expanded');
  await page.locator('.menu-btn').click();
  await page.locator('.side .tree-item').first().waitFor();
  await page.setViewportSize(DESK);
  await free('the menu stands beside the text');
  await stand('large');
  await page.setViewportSize(SIDE);
  await free('the menu is the rail again, and no drawer opens by itself');
  await stand('expanded');
}));

test('a tablet turned on its side and back keeps the file, the place and the comment', () => screen(itemAt('demo', DOC), { ...UP, finger: true }, async (page) => {
  await ready(page, DOC);
  await page.locator('.review .doc-body p', { hasText: 'Paragraph 12.' }).evaluate((e) => { const pane = e.closest('.pane-scroll')!; pane.scrollTop += e.getBoundingClientRect().top - pane.getBoundingClientRect().top + 8; });
  await frames(page);
  const at = await readAt(page, '.review .doc-body');
  await page.locator('.titlerow .margin-btn').tap();
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).tap();
  await page.locator('.composer textarea').fill('On the whole');
  for (const view of [SIDE, UP]) {
    await page.setViewportSize(view);
    await until(async () => (await page.locator('.composer textarea').isVisible()) && (await readAt(page, '.review .doc-body')) === at, `${view.width} px wide: the comment and line ${at}`);
    assert.equal(await page.locator('.composer textarea').inputValue(), 'On the whole');
  }
}));
