// The graph of the Library and the one of Math and Learn (src/read/graph.tsx, graph-study.tsx) on the page's stand-in hub and the real papers service:
// the switch List / Graph keeps the place and is kept in the browser; a press on a collection puts it in the middle with
// the way back beside it, a press on a paper opens its entry and a right press its PDF; the search, the legend and the
// settings; a mark set elsewhere shows; Math and Learn open one graph, of the project's docs and the vault's.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
const COLL2 = 'COLL0002', A = 'AAAAAAAA', B = 'BBBBBBBB', C = 'CCCCCCCC', D = 'DDDDDDDD';

before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  await s.library([{ key: 'COLL0001', name: 'CV' }, { key: 'COLL0002', name: 'Splatting', parent: 'COLL0001' }, { key: 'COLL0003', name: 'Other' }], [
    { key: A, title: '3D Gaussian Splatting: Radiance Fields', citekey: 'kerbl2023', authors: ['Bernhard Kerbl'], date: '2023', collections: ['COLL0002'], pdf: 'PDFAAAAA' },
    { key: B, title: 'Depth Anything', citekey: 'yang2024', authors: ['Lihe Yang'], date: '2024', collections: ['COLL0001', 'COLL0003'], pdf: 'PDFBBBBB' },
    { key: C, title: 'A paper with no PDF', date: '2022', collections: ['COLL0003'] },
    { key: D, title: 'A paper filed nowhere', date: '2021', pdf: 'PDFDDDDD' },
  ]);
  s.doc('math/rendering/Volume Rendering.md', '---\nsources:\n  - "kerbl2023"\n---\n# Volume Rendering\n\nSee [[05-math/Projection]].\n');
  s.hub.fake.note('05-math/Projection.md', '# Projection\n');
  s.hub.fake.note('05-math/topics.md', '# Math topics\n\n- **Volume Rendering** \u2014 Along a ray. (from [kerbl2023](x.md))\n- **Inverse Depth** \u2014 One over depth. (from [yang2024](y.md))\n');
  s.doc('learn/index.md', '- [ ] [Splatting](splatting/index.md)\n');
  s.doc('learn/splatting/goal.md', `# Splatting\n\n## Rests on\n- Basics: vectors.\n- The pinhole camera: no lesson yet.\n\n## Sources\n- [Kerbl](zotero://select/library/items/${A})\n`);
  s.doc('learn/splatting/index.md', '# Splatting\n\n- [ ] [Scene](01-scene.md): what it stores.\n- [ ] [Train](02-train.md): the step.\n');
  s.doc('learn/splatting/01-scene.md', '# Scene\n\n## One\nFrom: the paper\n\nA scene is a set of Gaussians.\n');
  s.hub.fake.note('04-learn/index.md', '- [ ] [Basics](basics/index.md)\n');
  s.hub.fake.note('04-learn/basics/index.md', '# Basics\n\n- [x] [Vectors](01-vectors.md)\n- [ ] [Bases](02-bases.md)\n');
  s.hub.fake.note('04-learn/basics/01-vectors.md', '# Vectors\n');
  s.hub.fake.note('04-learn/basics/02-bases.md', '# Bases\n');
});
after(async () => { await closeChrome(); await s?.stop(); });

type Drawn = { graph?: { quiet: boolean; now: { root: string; k: number; dots: { id: string; hub: boolean; parent: boolean; sx: number; sy: number; sr: number; fade: number }[] } } };
/** The graph at rest, with `root` in its middle: its nodes as drawn, their places on the page. */
async function drawn(page: Page, root: string) {
  await page.waitForFunction((r) => { const g = (document.querySelector('.read-graph canvas') as Drawn | null)?.graph; return !!g && g.quiet && g.now.root === r; }, root);
  return page.evaluate(() => {
    const el = document.querySelector('.read-graph canvas')!, b = el.getBoundingClientRect(), g = (el as Drawn).graph!;
    return { k: g.now.k, dots: Object.fromEntries(g.now.dots.map((d) => [d.id, { x: d.sx + b.left, y: d.sy + b.top, r: d.sr, hub: d.hub, parent: d.parent, fade: d.fade }])) };
  });
}
const legend = async (page: Page) => (await page.locator('.read-graph-legend button').allTextContents()).map(flat);
const hash = (page: Page) => new URL(page.url()).hash;
/** Keeps what a link of Zotero's would open, and opens nothing. */
const NO_ZOTERO = `window.asides = []; { const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.href.startsWith('zotero:')) window.asides.push(this.href); else click.call(this); }; }`;
const asides = (page: Page) => page.evaluate(() => (window as unknown as { asides: string[] }).asides);

test('the Library as a graph: the switch, a collection in the middle and the way back, a paper opened, its PDF with a right press', { skip }, () => withPage(s.hub, ['#/read/library?c=COLL0001', undefined, NO_ZOTERO] as const, async (o) => {
  const page = o.page, view = page.getByRole('group', { name: 'Show as' });
  await page.locator('.read-paper-table tbody tr').nth(1).waitFor();
  assert.equal(await view.getByRole('button', { name: 'List' }).getAttribute('aria-pressed'), 'true', 'the list until master chooses');
  await view.getByRole('button', { name: 'Graph' }).click();
  let g = await drawn(page, 'COLL0001');
  assert.equal(hash(page), '#/read/library?c=COLL0001&view=graph', 'the place stays');
  assert.deepEqual(Object.keys(g.dots).sort(), ['', A, B, 'COLL0001', 'COLL0002'], 'what is under it, and the way back');
  assert.equal(g.dots['']!.parent, true);
  assert.deepEqual(await legend(page), ['Collections 1', 'No read 2', 'Reading 0', 'Read 0']);
  await page.mouse.click(g.dots['']!.x, g.dots['']!.y);
  g = await drawn(page, '');
  assert.equal(hash(page), '#/read/library?view=graph');
  assert.deepEqual(Object.keys(g.dots).sort(), ['', A, B, C, 'COLL0001', 'COLL0002', 'COLL0003', D, 'none'].sort(), 'every paper once, one of no collection too');
  assert.ok(g.dots['']!.r > g.dots.COLL0001!.r && g.dots.COLL0002!.r > g.dots[A]!.r, 'a node is as large as what lies under it');
  await page.mouse.click(g.dots.COLL0003!.x, g.dots.COLL0003!.y);
  await drawn(page, 'COLL0003');
  assert.equal(await page.locator('.read-tree a[aria-current="page"]').getAttribute('data-branch'), 'COLL0003', 'the tree goes along');
  await page.locator('.read-tree a[data-branch="none"]').click();
  g = await drawn(page, 'none');
  assert.deepEqual(Object.keys(g.dots).sort(), ['', D, 'none']);
  await page.mouse.click(g.dots[D]!.x, g.dots[D]!.y, { button: 'right' });
  assert.deepEqual(await asides(page), ['zotero://open-pdf/library/items/PDFDDDDD']);
  await page.mouse.click(g.dots[D]!.x, g.dots[D]!.y);
  await page.locator(`section[data-paper="${D}"]`).waitFor();
  await page.locator('.crumb a', { hasText: 'Library' }).click();
  await drawn(page, 'none');
  await view.getByRole('button', { name: 'List' }).click();
  await until(async () => (await page.locator('.read-paper-table tbody tr').count()) === 1, 'the list of the papers in no collection');
  await view.getByRole('button', { name: 'Graph' }).click();
  await drawn(page, 'none');
  await page.locator('.side-entry[data-entry="math"]').click();
  await page.locator('.read-math-table').waitFor();
  await page.locator('.side-entry[data-entry="library"]').click();
  await drawn(page, '');
}));

test('the search and the legend light what they name; the settings are kept; a mark set elsewhere shows; a drag and the wheel', { skip }, () => withPage(s.hub, ['#/read/library?view=graph'] as const, async (o) => {
  const page = o.page;
  let g = await drawn(page, '');
  const find = page.getByRole('searchbox', { name: 'Search papers and collections' }), found = page.locator('.read-graph-find [role="status"]');
  const lit = async () => { const d = (await drawn(page, '')).dots; return Object.keys(d).filter((k) => d[k]!.fade > 0.9).sort(); };
  await find.fill('yang depth');
  await found.getByText('1 found').waitFor();
  assert.deepEqual(await lit(), [B]);
  await find.fill('zzz');
  await found.getByText('Nothing has these words').waitFor();
  await find.fill('');
  await until(async () => (await lit()).length === 9, 'all lit again');
  await s.call('POST', `/v1/papers/items/${A}/status`, { status: 'finished' });
  await until(async () => (await legend(page)).includes('Read 1'), 'the mark shows without a reload');
  await page.locator('.read-graph-legend [data-tone="done"]').click();
  assert.deepEqual(await lit(), [A]);
  await page.locator('.read-graph-legend [data-tone="done"]').click();
  await s.call('POST', `/v1/papers/items/${A}/status`, { status: 'no read' });
  // the settings
  await page.getByRole('button', { name: 'Graph settings' }).click();
  const panel = page.getByRole('group', { name: 'Graph settings' });
  await panel.getByRole('button', { name: 'Colours' }).click();
  await panel.locator('[data-tone="hub"]').fill('#123456');
  await panel.getByRole('checkbox', { name: 'All levels' }).uncheck();
  await until(async () => !(COLL2 in (await drawn(page, '')).dots), 'one level alone');
  await page.reload();
  g = await drawn(page, '');
  assert.equal(COLL2 in g.dots, false, 'kept over a reload');
  assert.equal(await page.locator('.read-graph-legend [data-tone="hub"] i').evaluate((x) => getComputedStyle(x).backgroundColor), 'rgb(18, 52, 86)');
  await page.getByRole('button', { name: 'Graph settings' }).click();
  await panel.getByRole('button', { name: 'Restore defaults' }).click();
  await panel.getByRole('button', { name: 'Close the settings' }).click();
  await until(async () => COLL2 in (await drawn(page, '')).dots, 'every level again');
  // a dragged node takes its papers along and opens nothing; the wheel zooms
  g = await drawn(page, '');
  const at = g.dots.COLL0003!, c = g.dots[C]!;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 80, at.y + 60, { steps: 6 });
  await page.waitForTimeout(500);
  await page.mouse.up();
  g = await drawn(page, '');
  assert.equal(hash(page), '#/read/library?view=graph');
  assert.ok(Math.hypot(g.dots[C]!.x - c.x, g.dots[C]!.y - c.y) > 10, 'its paper went along');
  const k = g.k, middle = g.dots['']!;
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.wheel(0, -240);
  await until(async () => (await drawn(page, '')).k > k * 1.8, 'the wheel zooms');
}));


const press = async (page: Page, root: string, id: string, button: 'left' | 'right' = 'left') => { const d = (await drawn(page, root)).dots[id]!; await page.mouse.click(d.x, d.y, { button }); };
const show = (page: Page, as: 'List' | 'Graph') => page.getByRole('group', { name: 'Show as' }).getByRole('button', { name: as }).click();
const ALL = ['', 'chapter:Projection.md', 'chapter:rendering/Volume Rendering.md', 'learn/basics', 'learn/basics/01-vectors.md', 'learn/basics/02-bases.md', 'learn/splatting', 'learn/splatting/01-scene.md', 'learn/splatting/02-train.md',
  'math/rendering', `paper:${A}`, `paper:${B}`, 'rest:the pinhole camera', 'topic:Inverse Depth'];

test('Math and Learn are one graph: opened from both, a lesson and a folder in its middle, each place back to its own list', { skip }, () => withPage(s.hub, ['#/read/math?view=graph', undefined, NO_ZOTERO] as const, async (o) => {
  const page = o.page;
  assert.deepEqual(Object.keys((await drawn(page, '')).dots).sort(), ALL);
  assert.deepEqual(await legend(page), ['Folders and lessons 3', 'Not written 3', 'Being written 0', 'Written 4', 'Learnt 1', 'Papers 2']);
  assert.deepEqual(await page.locator('.read-tree a[data-branch]').evaluateAll((xs) => xs.map((x) => (x as HTMLElement).dataset.branch)), ['', 'math/rendering', 'learn/splatting', 'learn/basics']);
  // from Math into a lesson: the page stays Math's, and the lesson's list is Learn's
  await press(page, '', 'learn/splatting');
  const g = await drawn(page, 'learn/splatting');
  assert.equal(hash(page), '#/read/math?view=graph&at=learn%2Fsplatting');
  assert.deepEqual(Object.keys(g.dots).sort(), ['', 'learn/splatting', 'learn/splatting/01-scene.md', 'learn/splatting/02-train.md', `paper:${A}`, 'rest:the pinhole camera']);
  await press(page, 'learn/splatting', `paper:${A}`, 'right');
  assert.deepEqual(await asides(page), ['zotero://open-pdf/library/items/PDFAAAAA']);
  await press(page, 'learn/splatting', '');
  await press(page, '', 'math/rendering');
  assert.deepEqual(Object.keys((await drawn(page, 'math/rendering')).dots).sort(), ['', 'chapter:rendering/Volume Rendering.md', 'math/rendering', `paper:${A}`]);
  assert.equal(hash(page), '#/read/math?view=graph&dir=math%2Frendering');
  await page.goBack();
  await page.goBack();
  await drawn(page, 'learn/splatting');
  await show(page, 'List');
  await page.locator('.learn-outline').waitFor();
  assert.equal(hash(page), '#/read/learn/learn/splatting', 'the lesson as its page');
  await show(page, 'Graph');
  await drawn(page, 'learn/splatting');
  assert.equal(hash(page), '#/read/learn/learn/splatting?view=graph');
  // from Learn the same graph, and the way into a folder of Math
  await page.locator('.read-tree a[data-branch=""]').click();
  assert.deepEqual(Object.keys((await drawn(page, '')).dots).sort(), ALL);
  await page.locator('.read-tree a[data-branch="math/rendering"]').click();
  await drawn(page, 'math/rendering');
  assert.equal(hash(page), '#/read/learn?view=graph&at=math%2Frendering');
  await show(page, 'List');
  await page.locator('.read-math-table').waitFor();
  assert.equal(hash(page), '#/read/math?dir=math%2Frendering');
}));

test('what a node of Math and Learn opens; a chapter that comes into the vault shows', { skip }, () => withPage(s.hub, ['#/read/learn?view=graph'] as const, async (o) => {
  const page = o.page;
  await press(page, '', 'chapter:rendering/Volume Rendering.md');
  await until(() => hash(page) === `#/p/library/i/${encodeURIComponent(':openspec/math/rendering/Volume Rendering.md')}`, 'a math chapter opens');
  await page.goBack();
  await press(page, '', 'learn/splatting/01-scene.md');
  await page.locator('[data-learn-doc="learn/splatting/01-scene.md"]').getByText('A scene is a set of Gaussians.').waitFor();
  await page.goBack();
  await press(page, '', 'learn/basics/01-vectors.md');
  await until(() => hash(page) === `#/vault/${encodeURIComponent('04-learn/basics/01-vectors.md')}`, 'a chapter of the vault opens there');
  await page.goBack();
  await press(page, '', 'topic:Inverse Depth');
  await page.locator('.read-topic[data-topic="Inverse Depth"]').getByText('Inverse Depth has no chapter yet.').waitFor();
  await page.goBack();
  await drawn(page, '');
  s.hub.fake.note('05-math/Inverse Depth.md', '# Inverse Depth\n');
  await until(async () => 'chapter:Inverse Depth.md' in (await drawn(page, '')).dots, 'it shows without a reload');
  assert.ok((await legend(page)).includes('Written 5'));
}));

/** Counts the streams the page holds open, and lets the test hide and show the tab. */
const STREAMS = `{ const Own = window.EventSource, all = []; window.EventSource = class extends Own { constructor(...a) { super(...a); all.push(this); } };
  window.streams = () => all.filter((x) => x.readyState !== 2).map((x) => new URL(x.url).pathname).sort();
  let seen = 'visible'; Object.defineProperty(document, 'visibilityState', { get: () => seen }); Object.defineProperty(document, 'hidden', { get: () => seen === 'hidden' });
  window.see = (v) => { seen = v; document.dispatchEvent(new Event('visibilitychange')); }; }`;
const streams = (page: Page) => page.evaluate(() => (window as unknown as { streams(): string[] }).streams());
const see = (page: Page, v: 'visible' | 'hidden') => page.evaluate((x) => (window as unknown as { see(v: string): void }).see(x), v);

test('a browser has six connections for all its tabs: Math and Learn hold one, the Library lets its second go while it is not seen, and catches up', { skip }, () => withPage(s.hub, ['#/read/learn?view=graph', undefined, STREAMS] as const, async (o) => {
  const page = o.page;
  await drawn(page, '');
  assert.deepEqual(await streams(page), ['/v1/stream']);
  await page.goto(s.hub.url + '/#/read/library?view=graph');
  await page.locator('.read-graph[data-graph="library"]').waitFor();
  await drawn(page, '');
  await until(async () => (await streams(page)).join() === '/v1/papers/stream,/v1/stream', 'the Library hears the papers service');
  await see(page, 'hidden');
  await until(async () => (await streams(page)).join() === '/v1/stream', 'a tab that is not seen lets it go', 8000);
  await s.call('POST', `/v1/papers/items/${C}/status`, { status: 'reading' });
  await page.waitForTimeout(300);
  assert.ok((await legend(page)).includes('Reading 0'));
  await see(page, 'visible');
  await until(async () => (await legend(page)).includes('Reading 1'), 'shown again, it reads what changed');
  assert.deepEqual(await streams(page), ['/v1/papers/stream', '/v1/stream']);
  await s.call('POST', `/v1/papers/items/${C}/status`, { status: 'no read' });
  await until(async () => (await legend(page)).includes('Reading 0'), 'and hears the next change');
}));
