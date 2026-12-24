// A progress page's figures in a phone's window (.dev/present/components, its phone.ts): the tools stand under each figure,
// as wide as a finger; a comparison shows one item at a time, swapped at the same view by the names over it; a swipe over a
// figure scrolls the page unless the figure is zoomed; over the page a chart moves under it and an enabled scene turns.
// Orca's browser brings a swipe as the wheel and a tap as a click (test/phone.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from 'playwright-core';
import { media } from '../../src/layout.ts';
import { pngOf } from '../fixtures/pictures.ts';
import { CHROME_ARGS, closeChrome, doc, flat, GPU_ARGS, Hub, itemAt, until, type StandIn } from '../harness.ts';
import { ON_ITS_SIDE, onPhone, PHONE, tap, tooSmall } from '../phone.ts';

CHROME_ARGS.push(...GPU_ARGS);
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
// Read and not imported: the file needs the library's own React, which the page's checkout does not have.
const THEIRS = /export const PHONE = '([^']+)'/.exec(readFileSync(join(FIXTURES, '..', '..', '..', 'src', 'components', 'phone.ts'), 'utf8'))?.[1] ?? '';
const P = 'progress', WT = 'w1', ITEM = doc(WT, 'progress/depth/26-12-22.md'), at = itemAt(P, ITEM);
const PAGE = `# 26-12-22 On a phone

:::compare{caption="Three depth maps of one frame"}
![Ours](media/ours.png)
![Baseline](media/base.png)
![Ground truth](media/truth.png)
:::

:::compare{caption="The loss of two runs" height=240}
::chart[Run 1]{src="media/run1.json"}
::chart[Run 2]{src="media/run2.json"}
:::

:::compare{caption="The splat and the scan" height=240}
::splat[Splat]{src="media/splat.ply"}
::pointcloud[LiDAR]{src="media/cloud.pcd"}
:::

::chart{src="media/run1.json" height=260 caption="One run"}

The end of the page, and room under it.
`;
const depth = (slant: number) => pngOf(640, 400, (x, y) => { const d = Math.min(255, Math.round(40 + 0.3 * x + slant * y / 10)); return [d, Math.round(d * 0.6), 255 - d]; });
const run = (name: string, y: number[]) => Buffer.from(JSON.stringify({ data: [{ type: 'scatter', mode: 'lines+markers', name, x: [0, 1, 2, 3, 4, 5], y }], layout: { title: { text: name } } }));

let h: Hub, cc: StandIn;
before(async () => {
  h = await Hub.start();
  h.project(P);
  const files: [string, Buffer][] = [['ours.png', depth(1.5)], ['base.png', depth(2.5)], ['truth.png', depth(1.2)], ['run1.json', run('Run 1', [5, 4, 3.2, 2.8, 2.6, 2.5])], ['run2.json', run('Run 2', [5, 3.5, 2.5, 2.1, 1.9, 1.8])],
    ...['splat.ply', 'cloud.pcd'].map((f): [string, Buffer] => [f, readFileSync(join(FIXTURES, f))])];
  for (const [f, b] of files) h.fake.media.set(`${P}/depth/${f}`, b);
  cc = await h.agent(P, WT, 'cc');
  await cc.review(h.write(P, ITEM, PAGE));
  h.write(P, doc('', 'progress/depth/26-12-20.md'), PAGE.replace('22', '20'));
  h.write(P, doc('', 'progress/depth/26-12-19.md'), '# 26-12-19\n\nThe day before.\n');
});
after(async () => { await closeChrome(); await h.stop(); });

const call = (page: Page, n: number) => page.locator('.review .doc-body .doc-call').nth(n);
/** Call n, brought near the screen until it is drawn. */
async function drawn(page: Page, n: number): Promise<Locator> {
  const c = call(page, n);
  await until(async () => { await c.evaluate((e) => e.scrollIntoView({ block: 'center' })); return (await c.locator('[data-pp-content][data-pp-state="ready"]').count()) === 1; }, `figure ${n} drawn`, 20000);
  return c;
}
const names = (c: Locator) => c.getByRole('group', { name: 'Show' }).locator('button');
const top = (page: Page) => page.locator('.rv-main .pane-scroll').first().evaluate((e) => { let s: Element | null = e; while (s && s.scrollTop === 0 && s.parentElement?.closest('.review')) s = s.parentElement; return Math.round(e.scrollTop || s?.scrollTop || 0); });
/** A swipe over the middle of an element, as the browser of Orca brings it: the wheel. */
async function swipe(page: Page, over: Locator, dx: number, dy: number, times = 3) {
  const b = (await over.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  for (let i = 0; i < times; i++) await page.mouse.wheel(dx, dy);
  await page.waitForTimeout(250);
}

test('the library asks for a phone\'s window as the page does', () => assert.equal(THEIRS.replace(/\s/g, ''), media.compact.replace(/\s/g, '')));

test('a comparison of pictures: one at a time by its names, the zoom kept from one to the next, all of them by the last; a swipe scrolls the page past it', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 0), shown = c.locator('[aria-roledescription="zoomable picture"]:visible');
  assert.deepEqual((await names(c).allTextContents()).map(flat), ['Ours', 'Baseline', 'Ground truth', 'All 3']);
  assert.equal(await shown.count(), 1);
  assert.ok((await shown.boundingBox())!.width > PHONE.width * 0.85, 'as wide as the text');
  assert.deepEqual(await tooSmall(page), []);
  const was = await top(page);
  await swipe(page, shown, 0, 60);
  assert.ok(await top(page) > was, 'the page scrolled');
  await drawn(page, 0);
  const zoom = () => shown.locator('xpath=..').locator('[data-pp-zoom]').textContent();
  const whole = await zoom();
  await c.locator('button[aria-label="Zoom in (+)"]:visible').click();
  await c.locator('button[aria-label="Zoom in (+)"]:visible').click();
  await until(async () => (await zoom()) !== whole, 'zoomed by the button');
  const near = await zoom();
  const place = () => shown.locator('img').evaluate((e) => Math.round(e.getBoundingClientRect().left));
  const left = await place();
  await swipe(page, shown, 20, 0, 1);
  assert.ok(await place() < left - 10, 'zoomed, it moves under the swipe');
  assert.equal(await zoom(), near, 'and is not zoomed by it');
  const moved = await place();
  await names(c).nth(1).click();
  await until(async () => (await shown.count()) === 1 && (await names(c).nth(1).getAttribute('aria-pressed')) === 'true', 'the second alone');
  assert.equal(await zoom(), near);
  assert.equal(await place(), moved, 'at the same place');
  await names(c).nth(3).click();
  await until(async () => (await shown.count()) === 3, 'all three, one under another');
  assert.deepEqual(await tooSmall(page), [], 'the label on each is a button too');
  await tap(page, '.doc-call [data-kind="image"] > button');
  await until(async () => (await shown.count()) === 1, 'a tap on one shows it alone');
  assert.deepEqual(o.trouble, []);
}));

test('charts: a swipe over one scrolls the page and leaves its ranges, the buttons zoom every linked one; over the page a swipe moves it', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 1), plots = c.locator('.js-plotly-plot');
  const range = (l: Locator, axis: 'xaxis' | 'yaxis' = 'xaxis') => l.evaluate((e, a) => (e as unknown as { _fullLayout: Record<string, { range: number[] }> })._fullLayout[a]!.range.map((v) => Math.round(v * 100) / 100), axis);
  assert.equal(await c.locator('[data-kind="chart"]:visible').count(), 1, 'one chart at a time');
  const first = plots.first(), was = await range(first), y = await top(page);
  await swipe(page, first, 0, 50);
  assert.ok(await top(page) > y, 'the page scrolled');
  assert.deepEqual(await range(first), was);
  await c.locator('button[aria-label="Zoom in"]').click();
  await until(async () => (await range(first))[1]! < was[1]!, 'zoomed by the button');
  await names(c).nth(1).click();
  assert.deepEqual(await range(plots.nth(1)), await range(first), 'the other stands at the same range');
  await until(async () => ((await plots.nth(1).boundingBox())?.width ?? 0) > PHONE.width * 0.85, 'and at the text\'s width');

  const one = await drawn(page, 3);
  await one.locator('button[aria-label="Enlarge"]').click();
  const large = page.locator('dialog[open] .js-plotly-plot');
  await large.locator('.nsewdrag').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(300);
  assert.deepEqual(await tooSmall(page), []);
  const before = await range(large), span = before[1]! - before[0]!;
  await swipe(page, large, 40, 0);
  const now = await range(large);
  assert.ok(now[0]! > before[0]! + 0.1, `moved: ${before} to ${now}`);
  assert.ok(Math.abs(now[1]! - now[0]! - span) < 0.05, 'and not zoomed');
  await tap(page, 'dialog[open] button[aria-label^="Close"]');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.deepEqual(o.trouble, []);
}));

test('scenes: enabled by a tap, turned by a swipe that leaves the page where it is, zoomed by the buttons, swapped by their names', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 2);
  await c.locator('button', { hasText: 'Enable' }).click();
  const canvas = c.locator('canvas[data-pp-group]');
  await canvas.waitFor({ timeout: 20000 });
  await until(async () => (await canvas.getAttribute('data-pp-framing')) !== null, 'both scenes loaded, the one not seen too', 9000);
  await page.waitForTimeout(400);
  /** What the canvas shows: how many pixels are drawn, and a sum that changes with the picture. */
  const ink = () => canvas.evaluate((e) => {
    const cv = e as HTMLCanvasElement, gl = cv.getContext('webgl2')!, px = new Uint8Array(cv.width * cv.height * 4);
    gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0, sum = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 3]) { n++; sum = (sum + px[i]! * (i % 9973)) % 1e9; }
    return { n, sum };
  });
  const still = await ink(), y = await top(page);
  assert.ok(still.n > 500, 'the splat is drawn');
  await swipe(page, c.locator('[data-kind="splat"]'), 40, 0);
  await until(async () => (await ink()).sum !== still.sum, 'turned');
  assert.equal(await top(page), y, 'the page stays');
  const turned = await ink();
  assert.ok(Math.abs(turned.n - still.n) < still.n * 0.35, `turned, not zoomed: ${still.n} and ${turned.n} pixels`);
  await c.locator('button[aria-label="Zoom in"]').click();
  await until(async () => (await ink()).n > turned.n * 1.3, 'nearer by the button');
  await c.locator('button[aria-label="Reset view"]').click();
  await names(c).nth(1).click();
  await until(async () => (await c.locator('[data-kind="pointcloud"]').isVisible()) && (await ink()).n > 300, 'the scan at once');
  assert.deepEqual(await tooSmall(page), []);
  assert.deepEqual(o.trouble, []);
}));

test('on its side an enlarged comparison keeps its names and its picture in the window', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 0);
  await c.locator('button[aria-label="Enlarge"]').click();
  // the view takes its size from the window in the frame after it opens
  await until(async () => { const b = await page.locator('dialog[open] [data-pp-zoom]:visible').boundingBox(); return !!b && b.y + b.height <= ON_ITS_SIDE.height; }, 'its zoom bar in the window');
  const box = await page.locator('dialog[open] [aria-roledescription="zoomable picture"]:visible').boundingBox();
  assert.ok(box!.height > 100 && box!.y + box!.height <= ON_ITS_SIDE.height, `the picture from ${box!.y}, ${box!.height} high`);
  assert.deepEqual(await tooSmall(page), []);
}, ON_ITS_SIDE));

test('a merged progress page: its name in the bar on one line, the older page a tap away under it', () => onPhone(h, '#/progress/depth/26-12-20', async (o) => {
  const page = o.page, name = page.locator('.titlerow .crumb');
  await page.locator('.doc-body h1').waitFor();
  assert.ok((await name.boundingBox())!.height <= 60, 'one line');
  assert.ok((await page.locator('.titlerow').boundingBox())!.height <= 120);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), PHONE.width);
  assert.deepEqual(await tooSmall(page), []);
  await tap(page, '[data-act="older"], .titlerow a:has-text("Older")');
  await until(() => /26-12-19$/.test(new URL(page.url()).hash), 'the older page');
}));

test('on the narrowest phone the bar under a picture is one line, whatever it says, and the picture keeps its height', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 0), shown = c.locator('[aria-roledescription="zoomable picture"]:visible');
  const bar = shown.locator('xpath=..').locator('[data-pp-zoom]').locator('xpath=..');
  const b = (await shown.boundingBox())!, heights = new Set<number>(), said = new Set<string>();
  for (let y = b.y + 2; y < b.y + b.height + 4; y += 6) {
    await page.mouse.move(b.x + b.width * 0.7, y);
    heights.add(await bar.evaluate((e) => (e as HTMLElement).offsetHeight));
    said.add(flat(await bar.textContent()));
  }
  assert.ok([...said].some((t) => /x \d+, y \d+/.test(t)), `the bar says the point: ${[...said].slice(0, 3)}`);
  assert.deepEqual([...heights], [44]);
  assert.equal((await shown.boundingBox())!.height, b.height);
  assert.deepEqual(o.trouble, []);
}, { width: 320, height: 568 }));

test('a figure that fails says so in its own place and leaves the others; drawn again once the fault is gone', () => onPhone(h, at, async (o) => {
  const page = o.page, c = await drawn(page, 0), pictures = c.locator('[aria-roledescription="zoomable picture"]:visible');
  // The fault: reading the size of a zoomable picture throws, as it is read after each of its drawings.
  await page.evaluate(() => {
    const own = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!, w = window as unknown as { faulty: boolean };
    w.faulty = true;
    Object.defineProperty(Element.prototype, 'clientWidth', { ...own, get(this: Element) {
      if (w.faulty && this.getAttribute('aria-roledescription') === 'zoomable picture') throw new Error('No size. And more');
      return own.get!.call(this) as number;
    } });
  });
  await names(c).nth(1).click();
  const card = c.locator('[data-pp-failure="stopped"]');
  await card.waitFor();
  assert.equal(flat(await card.textContent()), 'This figure stopped: No size.');
  assert.equal(await page.locator('[data-pp-failure="stopped"]').count(), 1);
  await drawn(page, 3);                                    // the chart further down draws as ever
  await call(page, 0).evaluate((e) => e.scrollIntoView({ block: 'center' }));
  assert.deepEqual(await tooSmall(page), []);
  await page.evaluate(() => { (window as unknown as { faulty: boolean }).faulty = false; });
  await tap(page, '.doc-call button:has-text("Draw it again")');
  await until(async () => (await pictures.count()) === 1 && (await card.count()) === 0, 'the comparison is back');
  assert.ok(o.trouble.length && o.trouble.every((t) => /No size/.test(t)), o.trouble.join(' ; '));
  o.trouble.splice(0);                                     // the error's own lines in the console were the point
}));
