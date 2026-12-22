// A progress page's figures looked at closely (master: "when I click the image, it will be enlarge and I can focus on
// any points"; on a chart: "it should support the move, show value"). A click on a picture opens it over the page in
// the component library's own view (the part's `enlargePicture`), as large as the window allows: the wheel zooms at the
// pointer, the pixel under it is named, Escape closes and the focus goes back to the picture; the caption beside it is
// still selected and commented on as before. A chart moves under a drag and shows the values under the pointer, and its
// Enlarge opens it over the page. With SHOTS naming a folder, the test leaves its screenshots there, light and dark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pngOf } from '../fixtures/pictures.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const P = 'progress', WT = 'w1';
const PAGE = `# 26-12-22 Points

The picture holds a small pattern, one colour a pixel.

![A pattern of 48 by 32 pixels, each its own colour](media/pattern.png)

The chart holds two series.

::chart{src="media/lines.json" height=320 caption="Two series over the same steps"}

The end.
`;
const ITEM = doc(WT, 'progress/depth/26-12-22.md'), at = itemAt(P, ITEM);
/** Each pixel its own colour: a gradient across, another down, and a checker over them. */
const pattern = pngOf(48, 32, (x, y) => [Math.round((x / 47) * 255), Math.round((y / 31) * 255), (x + y) % 2 ? 200 : 60]);
const lines = {
  data: [
    { type: 'scatter', mode: 'lines+markers', name: 'baseline', x: [0, 1, 2, 3, 4, 5, 6], y: [3.1, 2.6, 2.2, 2.0, 1.9, 1.85, 1.8] },
    { type: 'scatter', mode: 'lines+markers', name: 'ours', x: [0, 1, 2, 3, 4, 5, 6], y: [3.0, 2.2, 1.7, 1.45, 1.3, 1.25, 1.2] },
  ],
  layout: { title: { text: 'Loss' }, xaxis: { title: { text: 'step (k)' } }, yaxis: { title: { text: 'loss' } } },
};

let h: Hub, cc: StandIn;
before(async () => {
  h = await Hub.start();
  h.project(P);
  h.fake.media.set(`${P}/depth/pattern.png`, pattern);
  h.fake.media.set(`${P}/depth/lines.json`, Buffer.from(JSON.stringify(lines)));
  h.fake.media.set(`${P}/depth/chart.json`, readFileSync(join(FIXTURES, 'chart.json')));
  cc = await h.agent(P, WT, 'cc');
  await cc.review(h.write(P, ITEM, PAGE));
});
after(async () => { await closeChrome(); await h.stop(); });

const dialog = (page: Page) => page.locator('dialog[open]');
const zoom = async (page: Page) => Number(flat(await dialog(page).locator('[data-pp-zoom]').textContent()).replace('%', ''));
/** The page opened in the theme master chose in this browser (the page's own setting, kept as `hub-ui`). */
const themed = (t: 'light' | 'dark') => [at, undefined, `localStorage.setItem('hub-ui', JSON.stringify({ theme: '${t}' }));`] as const;
/** A screenshot once the view's fade has ended. */
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

for (const t of ['light', 'dark'] as const) test(`a click opens the picture over the page; the wheel zooms at the pointer and names its pixel; Escape closes; the caption still takes a comment (${t})`, () => withPage(h, themed(t), async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  const img = body.locator('img[alt^="A pattern"]');
  await until(() => img.evaluate((x) => (x as HTMLImageElement).naturalWidth > 0), 'the picture');
  assert.equal(await img.evaluate((x) => getComputedStyle(x).cursor), 'zoom-in');
  assert.equal(await img.getAttribute('role'), 'button');
  {
    await img.click();
    const port = dialog(page).locator('[aria-roledescription="zoomable picture"][data-pp-shown]');
    await port.waitFor({ timeout: 15000 });
    assert.equal(await dialog(page).getAttribute('aria-label'), 'A pattern of 48 by 32 pixels, each its own colour');
    assert.equal(await dialog(page).getAttribute('data-theme'), t);
    const fit = await zoom(page);
    assert.ok(fit > 1000, `a picture of 48 px is blown up to the window (${fit}%)`);
    const box = (await port.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.45);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -240);
    await until(async () => (await zoom(page)) > fit * 2, 'zoomed in by the wheel');
    await page.mouse.move(box.x + box.width * 0.4 + 1, box.y + box.height * 0.45);
    await until(async () => /^x \d+, y \d+$/.test(flat(await dialog(page).locator('[data-pp-pixel]').textContent())), 'the pixel named');
    const [, x] = /^x (\d+), y (\d+)$/.exec(flat(await dialog(page).locator('[data-pp-pixel]').textContent()))!.map(Number);
    assert.ok(Math.abs(x! - Math.floor(0.4 * 48)) <= 2, `the pixel under the pointer (${x})`);
    assert.equal(await port.locator('img').evaluate((e) => getComputedStyle(e).imageRendering), 'pixelated');
    await shot(page, `picture-zoomed-${t}`);
    // the page's own keys are not for what lies behind: Escape closes the view only
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    assert.equal(await img.evaluate((e) => e === document.activeElement), true, 'the focus is back on the picture');
  }
  // the caption's words are selected and commented on as before, and the selection opens no picture
  await selectWords(page, '.review .doc-body .doc-fig .doc-caption', 'pattern', 'pixels');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Which pixel is the brightest?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await until(async () => flat(await body.locator('.doc-caption mark.hl[data-draft]').textContent().catch(() => '')) === 'pattern of 48 by 32 pixels', 'the caption\'s words are marked');
  assert.equal(await dialog(page).count(), 0);
  // a selection that ends on the picture is a selection, not a click on it
  await selectWords(page, '.review .doc-body', 'small pattern');
  const sel = await page.evaluate(() => getSelection()?.toString());
  assert.equal(sel, 'small pattern');
  assert.equal(await dialog(page).count(), 0);
  assert.deepEqual(o.trouble, []);
}));

for (const t of ['light', 'dark'] as const) test(`a chart moves under a drag, shows the values of both series at the pointer's x, and opens over the page (${t})`, () => withPage(h, themed(t), async (o) => {
  const page = o.page, chart = page.locator('.review .doc-body .doc-call[data-call="chart"]');
  await chart.scrollIntoViewIfNeeded();
  await chart.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 30000 });
  const plot = chart.locator('.js-plotly-plot');
  const range = () => plot.evaluate((e) => [...(e as unknown as { _fullLayout: { xaxis: { range: number[] } } })._fullLayout.xaxis.range]);
  assert.equal(await plot.evaluate((e) => (e as unknown as { _fullLayout: { dragmode: string } })._fullLayout.dragmode), 'pan');
  const whole = await range();
  const drag = (await plot.locator('.nsewdrag').boundingBox())!;
  await page.mouse.move(drag.x + drag.width * 0.6, drag.y + drag.height / 2);
  await page.mouse.down();
  await page.mouse.move(drag.x + drag.width * 0.35, drag.y + drag.height / 2, { steps: 6 });
  await page.mouse.up();
  await until(async () => (await range())[0]! > whole[0]! + 0.3, 'the chart moved');
  const moved = await range();
  assert.ok(Math.abs((moved[1]! - moved[0]!) - (whole[1]! - whole[0]!)) < 1e-6, 'its span stays');
  // back to the whole by its tool, then the hover over step 3
  await chart.locator('.doc-call-view').hover();
  await chart.locator('button[aria-label="Show the whole (double click)"]').click();
  await until(async () => Math.abs((await range())[0]! - whole[0]!) < 1e-6, 'the whole');
  const tools = await chart.locator('[data-pp-tools] button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')));
  assert.deepEqual(tools, ['Zoom in', 'Zoom out', 'Show the whole (double click)', 'Select a region to zoom', 'Enlarge', 'Show the source', 'Fullscreen']);
  {
    await chart.locator('[data-pp-content][data-pp-state="ready"] .js-plotly-plot .nsewdrag').waitFor({ timeout: 15000 });
    const d = (await chart.locator('.js-plotly-plot .nsewdrag').boundingBox())!;
    const x3 = await chart.locator('.js-plotly-plot').evaluate((e) => {
      const ax = (e as unknown as { _fullLayout: { xaxis: { l2p(v: number): number; _offset: number } } })._fullLayout.xaxis;
      return ax.l2p(3) + ax._offset;
    });
    const box = (await chart.locator('.js-plotly-plot').boundingBox())!;
    await page.mouse.move(box.x + x3, d.y + d.height * 0.5);
    await until(async () => /baseline\s*:\s*2(?!\d)/.test(flat(await chart.locator('.hoverlayer').textContent())), 'the values at step 3');
    assert.match(flat(await chart.locator('.hoverlayer').textContent()), /ours\s*:\s*1\.45/);
    await shot(page, `chart-values-${t}`);
    // Enlarge: the same chart over the page, with the same tools
    await chart.locator('.doc-call-view').hover();
    await chart.locator('button[aria-label="Enlarge"]').click();
    await dialog(page).locator('.js-plotly-plot .nsewdrag').waitFor({ timeout: 15000 });
    assert.equal(await dialog(page).getAttribute('aria-label'), 'Two series over the same steps');
    const big = (await dialog(page).locator('.js-plotly-plot').boundingBox())!;
    assert.ok(big.width > 1200, `as wide as the window allows (${big.width})`);
    const bx = await dialog(page).locator('.js-plotly-plot').evaluate((e) => {
      const ax = (e as unknown as { _fullLayout: { xaxis: { l2p(v: number): number; _offset: number } } })._fullLayout.xaxis;
      return ax.l2p(4) + ax._offset;
    });
    const bd = (await dialog(page).locator('.nsewdrag').boundingBox())!;
    await page.mouse.move(big.x + bx, bd.y + bd.height * 0.5);
    await until(async () => /ours\s*:\s*1\.3(?!\d)/.test(flat(await dialog(page).locator('.hoverlayer').textContent())), 'the values in the enlarged chart');
    await shot(page, `chart-enlarged-${t}`);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
  }
  assert.deepEqual(o.trouble, []);
}));
