// A comparison of any items on a progress page (master: "make all components support the comparision, not 2
// comparisions, any numbers comparision"): three pictures in a grid zoomed together, one shown alone and swapped by keys
// at the same view, three charts sharing their range and their hover, three scenes behind one Enable drawn in one canvas,
// each framed on its own scene since their files do not share a place, and two copies of one scene framed as one.
// Its caption is the page's own text and takes a comment as before. With SHOTS naming a folder, the test leaves its
// screenshots there, light and dark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { CHROME_ARGS, closeChrome, doc, flat, GPU_ARGS, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pngOf } from '../fixtures/pictures.ts';

CHROME_ARGS.push(...GPU_ARGS);

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const P = 'progress', WT = 'w1';
const PAGE = `# 26-12-22 Three of each

The three depth maps differ at the far wall.

:::compare{caption="Three depth maps of frame 12, the same place in each"}
![Ours](media/ours.png)
![Baseline](media/base.png)
![Ground truth](media/truth.png)
:::

The three runs fall alike until step 3.

:::compare{caption="The loss of three runs, step by step" height=260 columns=3}
::chart[Run 1]{src="media/run1.json"}
::chart[Run 2]{src="media/run2.json"}
::chart[Run 3]{src="media/run3.json"}
:::

The scenes at two steps, and the scan beside them.

:::compare{caption="The splat at 30k and 60k steps, and the scan" height=260 columns=3}
::splat[30k steps]{src="media/splat.ply"}
::splat[60k steps]{src="media/splat.ply"}
::pointcloud[LiDAR]{src="media/cloud.pcd"}
:::

Two runs of the same scene, in the same place.

:::compare{caption="One scene from two runs, seen through one camera" height=260}
::splat[Run A]{src="media/splat.ply"}
::splat[Run B]{src="media/splat.ply"}
:::

The end.
`;
const ITEM = doc(WT, 'progress/depth/26-12-22.md'), at = itemAt(P, ITEM), LARGE = doc(WT, 'progress/depth/26-12-21.md');
/** A depth map of 64 × 40 pixels: a ramp from near to far, the far wall at a slant that differs a little in each. */
const depth = (slant: number) => pngOf(64, 40, (x, y) => {
  const d = Math.min(255, Math.round(40 + 3 * x + slant * y));
  return [d, Math.round(d * 0.6), 255 - d];
});
const run = (name: string, y: number[]) => ({
  data: [{ type: 'scatter', mode: 'lines+markers', name, x: [0, 1, 2, 3, 4, 5], y }],
  layout: { title: { text: name }, xaxis: { title: { text: 'step (k)' } }, yaxis: { title: { text: 'loss' } } },
});

let h: Hub, cc: StandIn;
before(async () => {
  h = await Hub.start();
  h.project(P);
  h.fake.media.set(`${P}/depth/ours.png`, depth(1.5));
  h.fake.media.set(`${P}/depth/base.png`, depth(2.5));
  h.fake.media.set(`${P}/depth/truth.png`, depth(1.2));
  h.fake.media.set(`${P}/depth/run1.json`, Buffer.from(JSON.stringify(run('Run 1', [5, 4, 3.2, 2.8, 2.6, 2.5]))));
  h.fake.media.set(`${P}/depth/run2.json`, Buffer.from(JSON.stringify(run('Run 2', [5, 3.5, 2.5, 2.1, 1.9, 1.8]))));
  h.fake.media.set(`${P}/depth/run3.json`, Buffer.from(JSON.stringify(run('Run 3', [5, 3, 2, 1.6, 1.4, 1.3]))));
  h.fake.media.set(`${P}/depth/splat.ply`, readFileSync(join(FIXTURES, 'splat.ply')));
  h.fake.media.set(`${P}/depth/cloud.pcd`, readFileSync(join(FIXTURES, 'cloud.pcd')));
  h.fake.media.set(`${P}/depth/large.png`, pngOf(1600, 1000, (x, y) => [x >> 3 & 255, y >> 2 & 255, ((x >> 5) + (y >> 5)) % 2 ? 200 : 40]));
  cc = await h.agent(P, WT, 'cc');
  await cc.review(h.write(P, ITEM, PAGE));
  await cc.review(h.write(P, LARGE, '# 26-12-21 Large pictures\n\n:::compare{caption="Three pictures larger than their cells"}\n![A](media/large.png)\n![B](media/large.png)\n![C](media/large.png)\n:::\n'));
});
after(async () => { await closeChrome(); await h.stop(); });

const themed = (t: 'light' | 'dark') => [at, { width: 1440, height: 1000 }, `localStorage.setItem('hub-ui', JSON.stringify({ theme: '${t}' }));`] as const;
const shot = async (page: Page, name: string, el?: ReturnType<Page['locator']>) => {
  if (!SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  if (el) await el.screenshot({ path: join(SHOTS, `${name}.png`) });
  else await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const compare = (page: Page, n: number) => page.locator('.review .doc-body .doc-call[data-call="compare"]').nth(n);

for (const t of ['light', 'dark'] as const) test(`three pictures zoom together, one shows alone and the keys swap them at the same view; the caption takes a comment (${t})`, () => withPage(h, themed(t), async (o) => {
  const page = o.page, pictures = compare(page, 0);
  await pictures.scrollIntoViewIfNeeded();
  await pictures.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 20000 });
  assert.deepEqual(await pictures.locator('[data-kind] > button').allTextContents(), ['Ours', 'Baseline', 'Ground truth']);
  const ports = pictures.locator('[aria-roledescription="zoomable picture"][data-pp-shown]');
  await until(async () => (await ports.count()) === 3, 'the three pictures placed');
  const first = (await ports.nth(0).boundingBox())!;
  await page.mouse.move(first.x + first.width * 0.7, first.y + first.height * 0.3);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  const widths = () => ports.evaluateAll((ps) => ps.map((p) => p.firstElementChild!.getBoundingClientRect().width / p.getBoundingClientRect().width));
  await until(async () => (await widths()).every((w) => w > 1.8), 'all three zoomed');
  // the browser may hand the wheel's turns over one by one: the zoom is read once it stands
  let w = await widths();
  await until(async () => { await page.waitForTimeout(300); const now = await widths(); const same = now[0] === w[0]; w = now; return same; }, 'the zoom at rest');
  assert.ok(Math.abs(w[0]! - w[2]!) < 0.01, `the same zoom in each (${w})`);
  await shot(page, `compare-pictures-${t}`, pictures);
  // the second alone, by its key, then the third by the arrow: the same place
  await ports.nth(1).click({ position: { x: 5, y: 5 } });
  await until(async () => /Baseline\s*· 2 of 3/.test(flat(await pictures.locator('[data-pp-alone]').textContent().catch(() => ''))), 'the second alone');
  // where the picture stands once the cell has taken the frame
  const shownPort = pictures.locator('[aria-roledescription="zoomable picture"]:visible');
  const left = () => shownPort.evaluate((p) => p.firstElementChild!.getBoundingClientRect().left);
  let place = await left();
  await page.keyboard.press('ArrowRight');
  await until(async () => /Ground truth\s*· 3 of 3/.test(flat(await pictures.locator('[data-pp-alone]').textContent())), 'the third by the arrow');
  await until(async () => Math.abs((await left()) - place) < 1, 'the third at the same place');
  await shot(page, `compare-alone-${t}`, pictures);
  await page.keyboard.press('Escape');
  await until(async () => (await ports.count()) === 3, 'all three again');
  // the caption is the page's own text, selected and commented on
  if (t === 'light') {
    await selectWords(page, '.review .doc-body .doc-call[data-call="compare"] figcaption', 'depth maps', 'frame 12');
    await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
    await page.locator('.composer textarea').fill('Which one is ours?');
    await page.locator('.composer button', { hasText: 'Add' }).click();
    await until(async () => flat(await pictures.locator('figcaption mark.hl[data-draft]').textContent().catch(() => '')) === 'depth maps of frame 12', 'the caption\'s words marked');
  }
  assert.deepEqual(o.trouble, []);
}));

for (const t of ['light', 'dark'] as const) test(`three charts share their range and their hover; three scenes wait behind one Enable and draw in one canvas (${t})`, () => withPage(h, themed(t), async (o) => {
  const page = o.page, charts = compare(page, 1), scenes = compare(page, 2), same = compare(page, 3);
  await charts.scrollIntoViewIfNeeded();
  await charts.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 30000 });
  const plots = charts.locator('.js-plotly-plot');
  assert.equal(await plots.count(), 3);
  const xOf = (n: number, x: number) => plots.nth(n).evaluate((e, x) => {
    const ax = (e as unknown as { _fullLayout: { xaxis: { l2p(v: number): number; _offset: number } } })._fullLayout.xaxis;
    return e.getBoundingClientRect().left + ax.l2p(x) + ax._offset;
  }, x);
  const drag = (await plots.nth(1).locator('.nsewdrag').boundingBox())!;
  await page.mouse.move(await xOf(1, 3), drag.y + drag.height / 2);
  const said = (n: number) => plots.nth(n).locator('.hoverlayer').textContent().then((s) => flat(s).replace(/\s+/g, ''));
  await until(async () => (await said(1)) === '32.1' && (await said(0)) === '32.8' && (await said(2)) === '31.6', 'each chart\'s value at step 3');
  await shot(page, `compare-charts-${t}`, charts);
  // a drag of one moves all three
  const range = (n: number) => plots.nth(n).evaluate((e) => [...(e as unknown as { _fullLayout: { xaxis: { range: number[] } } })._fullLayout.xaxis.range]);
  const was = await range(2);
  await page.mouse.down();
  await page.mouse.move(await xOf(1, 3) - 120, drag.y + drag.height / 2, { steps: 6 });
  await page.mouse.up();
  await until(async () => (await range(2))[0]! > was[0]! + 0.3, 'the third moved with the second');
  assert.deepEqual(await range(0), await range(1));

  await scenes.scrollIntoViewIfNeeded();
  await scenes.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 20000 });
  assert.equal(await scenes.locator('canvas').count(), 0);
  assert.equal(await scenes.locator('button', { hasText: 'Enable' }).count(), 1);
  assert.match(flat(await scenes.locator('[data-pp-disabled]').last().textContent()), /3 3D scenes/);
  await scenes.locator('button', { hasText: 'Enable' }).click();
  await scenes.locator('canvas[data-pp-group]').waitFor({ timeout: 30000 });
  await until(async () => (await scenes.locator('[data-pp-tools] button[aria-label="Reset view"]').count()) === 1, 'the scenes drawn', 40000);
  assert.equal(await page.locator('canvas').count() - await page.locator('.js-plotly-plot canvas').count(), 1, 'one canvas for the three scenes');
  // the sample splat lies at the origin, the scan elsewhere: each cell framed on its own scene
  await until(async () => (await scenes.locator('canvas[data-pp-group]').getAttribute('data-pp-framing')) === 'own', 'each framed on its own');
  const cell = (await scenes.locator('[data-kind="splat"]').first().boundingBox())!;
  await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2);
  await page.mouse.down();
  await page.mouse.move(cell.x + cell.width / 2 + 80, cell.y + cell.height / 2 - 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await shot(page, `compare-scenes-${t}`, scenes);
  // the comparison enlarged over the page, the scenes with it
  await scenes.locator('.doc-call-view').hover();
  await scenes.locator('button[aria-label="Enlarge"]').click();
  await page.locator('dialog[open] canvas[data-pp-group]').waitFor();
  await page.waitForTimeout(300);
  await shot(page, `compare-scenes-enlarged-${t}`);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await scenes.locator('canvas[data-pp-group]').waitFor();
  // two copies of one scene: one place, framed on it together
  await same.scrollIntoViewIfNeeded();
  await same.locator('button', { hasText: 'Enable' }).click();
  await same.locator('canvas[data-pp-group]').waitFor({ timeout: 30000 });
  await until(async () => (await same.locator('canvas[data-pp-group]').getAttribute('data-pp-framing')) === 'shared', 'framed as one place', 40000);
  await until(async () => (await same.locator('[data-pp-tools] button[aria-label="Reset view"]').count()) === 1, 'the copies drawn', 40000);
  const copy = (await same.locator('[data-kind="splat"]').first().boundingBox())!;
  await page.mouse.move(copy.x + copy.width / 2, copy.y + copy.height / 2);
  await page.mouse.down();
  await page.mouse.move(copy.x + copy.width / 2 - 60, copy.y + copy.height / 2 + 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await shot(page, `compare-scenes-shared-${t}`, same);
  assert.deepEqual(o.trouble, []);
}));

test('a picture larger than its cell keeps its own proportions, and all of it is seen', () => withPage(h, [itemAt(P, LARGE), { width: 1440, height: 1000 }], async (o) => {
  const ports = compare(o.page, 0).locator('[aria-roledescription="zoomable picture"][data-pp-shown]');
  await until(async () => (await ports.count()) === 3, 'the three pictures placed', 20000);
  const seen = await ports.evaluateAll((ps) => ps.map((p) => { const img = p.querySelector('img')!, a = p.getBoundingClientRect(), b = img.getBoundingClientRect(); return { share: b.width / a.width, form: b.width / b.height, corner: getComputedStyle(img).borderTopLeftRadius }; }));
  for (const s of seen) {
    assert.ok(Math.abs(s.form - 1.6) < 0.02, `1600 by 1000, drawn ${s.form.toFixed(2)} to 1`);
    assert.ok(s.share > 0.98, `as wide as its cell (${s.share.toFixed(2)})`);
    assert.equal(s.corner, '0px', 'no pixel of a corner cut off');
  }
  assert.deepEqual(o.trouble, []);
}));

test('scenes enabled while one item stands alone: the scenes not seen load too, and each is drawn as soon as it is shown', () => withPage(h, themed('light'), async (o) => {
  const page = o.page, scenes = compare(page, 2);
  await scenes.scrollIntoViewIfNeeded();
  await scenes.locator('[data-kind="splat"] > button').first().click({ timeout: 20000 });
  await scenes.locator('button', { hasText: 'Enable' }).click();
  await scenes.locator('canvas[data-pp-group]').waitFor({ timeout: 20000 });
  const drawn = () => scenes.locator('canvas[data-pp-group]').evaluate((c) => {
    const cv = c as HTMLCanvasElement, gl = cv.getContext('webgl2')!, px = new Uint8Array(cv.width * cv.height * 4);
    gl.readPixels(0, 0, cv.width, cv.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i]) n++;
    return n;
  });
  await until(async () => (await scenes.locator('canvas[data-pp-group]').getAttribute('data-pp-framing')) === 'own', 'every scene loaded and framed, the two not seen too', 6000);
  await until(async () => (await drawn()) > 1000, 'the splat drawn');
  await scenes.locator('[data-alone]').press('3');
  await until(async () => /LiDAR/.test(flat(await scenes.locator('[data-pp-alone]').textContent())), 'the scan alone');
  await page.waitForTimeout(300);
  assert.ok((await drawn()) > 1000, 'the scan drawn at once');
  assert.deepEqual(o.trouble, []);
}));

test('a comparison let go while it is off the screen keeps its height: the page does not change its length as one scrolls', () => withPage(h, themed('light'), async (o) => {
  const page = o.page, first = compare(page, 0);
  await first.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 20000 });
  const tall = await first.evaluate((e) => (e as HTMLElement).offsetHeight);
  await compare(page, 3).evaluate((e) => {               // well past it, with room under the page's end
    const room = document.createElement('div');
    room.style.height = '2000px';
    e.parentElement!.append(room);
    room.scrollIntoView({ block: 'end' });
  });
  await first.locator('[data-pp-content][data-pp-state="idle"]').waitFor({ state: 'attached', timeout: 10000 });
  assert.equal(await first.evaluate((e) => (e as HTMLElement).offsetHeight), tall);
  await first.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await first.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 20000 });
  assert.equal(await first.evaluate((e) => (e as HTMLElement).offsetHeight), tall, 'and has it when it is drawn again');
  assert.equal(await first.locator('[data-pp-content]').evaluate((e) => (e as HTMLElement).style.minHeight), '');
  assert.deepEqual(o.trouble, []);
}));

test('a figure runs until it is well out of the pane: its Enable stays while it is in sight below the drawing', () => withPage(h, themed('light'), async (o) => {
  const page = o.page, third = compare(page, 2), enable = third.locator('button', { hasText: 'Enable' });
  await until(async () => { await third.evaluate((e) => e.scrollIntoView({ block: 'center' })); return (await enable.count()) === 1; }, 'the scenes\' boxes drawn', 15000);
  const tall = await third.evaluate((e) => (e as HTMLElement).offsetHeight);
  await third.evaluate((call) => {                       // the drawing has just left the pane, at its top
    let sc = call.parentElement!;
    while (!(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement!;
    const room = document.createElement('div');
    room.style.height = '2000px';
    call.parentElement!.append(room);
    sc.scrollTop += call.querySelector('[data-pp-content]')!.getBoundingClientRect().bottom - sc.getBoundingClientRect().top + 6;
  });
  await page.waitForTimeout(500);
  assert.equal(await enable.count(), 1, 'still there');
  assert.equal(await third.evaluate((e) => (e as HTMLElement).offsetHeight), tall);
  await enable.click();
  await third.locator('canvas[data-pp-group]').waitFor({ state: 'attached', timeout: 20000 });
  assert.deepEqual(o.trouble, []);
}));

test('a comparison enlarged over the page leaves its room in the page behind', () => withPage(h, themed('light'), async (o) => {
  const page = o.page, first = compare(page, 0);
  await first.locator('[data-pp-content][data-pp-state="ready"]').waitFor({ timeout: 20000 });
  const tall = await first.evaluate((e) => (e as HTMLElement).offsetHeight);
  await first.locator('.doc-call-view').hover();
  await first.locator('button[aria-label="Enlarge"]').click();
  await page.locator('dialog[open] [aria-roledescription="comparison"]').waitFor();
  assert.equal(await first.evaluate((e) => (e as HTMLElement).offsetHeight), tall);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(await first.evaluate((e) => (e as HTMLElement).offsetHeight), tall);
  assert.deepEqual(o.trouble, []);
}));
