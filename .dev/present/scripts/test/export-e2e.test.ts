// One real export, end to end: the command as an agent runs it (`scripts/export <project>`), on
// a progress project in a temporary folder, into a temporary release folder; then the folder it
// wrote served by its own `node serve.mjs` and opened in the installed Chrome.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { MARK } from '../src/export';
import { makeProgressProject, type ProgressProject } from './progress-fixture';

const PRESENT = join(import.meta.dirname, '..', '..');
const CHROME = process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';
const CHROME_ARGS = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];
const TIMEOUT = 600_000;

const OLDER = `# Week 50: the baseline

The baseline runs. Next: the depth head.

![before](media/a.png)
`;

const NEWEST = `# Week 51: the depth head

The head trains; the error drops by $\\approx 30\\%$. See [last week](26-12-14.md).

::chart{src="media/chart.json" caption="Depth error by step"}

:::compare[Before and after]
![before](media/a.png)
![after](media/b.png)
:::

::splat{src="media/scenes/splat.ply" caption="The garden"}

::pointcloud{src="media/scenes/cloud.ply" caption="The cloud"}

::video{src="media/clip.mp4" caption="A run"}

::svg{src="media/figure.svg" caption="The pipeline"}

::html{src="media/widget.html" caption="The widget"}

\`\`\`mermaid caption="From data to depth"
flowchart LR
  data --> head --> depth
\`\`\`

:::note[Open]
The loss weights are not tuned.
:::

:::speaker
NOTES-NOT-FOR-THE-SITE
:::
`;

let p: ProgressProject;
let browser: Browser;
let server: ChildProcess | undefined;

/** Runs the export command as an agent does. */
function runExport(...args: string[]): { code: number | null; out: string; err: string } {
  const run = spawnSync(join(PRESENT, 'scripts', 'export'), args, { encoding: 'utf8', env: { ...process.env, CORTEX_PROGRESS: p.repo, CORTEX_RELEASE: p.release } });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

/** Runs `node serve.mjs --port 0` in an export folder and waits for the address it prints. */
function open(dir: string): Promise<string> {
  // No type stripping, as on a computer whose Node cannot run TypeScript.
  server = spawn(process.execPath, ['--no-experimental-strip-types', 'serve.mjs', '--port', '0'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let out = '';
    server!.stdout!.on('data', (chunk) => {
      out += chunk;
      const m = /http:\/\/127\.0\.0\.1:\d+\//.exec(out);
      if (m) resolve(m[0]);
    });
    server!.stderr!.on('data', (chunk) => (out += chunk));
    server!.on('exit', (code) => reject(new Error(`serve.mjs exited ${code}: ${out}`)));
    setTimeout(() => reject(new Error(`no address within 10 s: ${out}`)), 10_000);
  });
}

/** Every file under a folder, as absolute paths. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

/** The export made once for the tests below, served by its own server. */
let exported: { dir: string; url: string; run: ReturnType<typeof runExport> };

beforeAll(async () => {
  p = makeProgressProject();
  p.put('openspec/progress/demo/26-12-14.md', OLDER);
  p.put('openspec/progress/demo/26-12-21.md', NEWEST);
  for (const name of ['a.png', 'b.png', 'chart.json', 'figure.svg', 'widget.html']) p.copy(name, `media/demo/${name}`);
  p.copy('splat.ply', 'media/demo/scenes/splat.ply');
  p.copy('cloud.ply', 'media/demo/scenes/cloud.ply');
  p.copy('clip-short.mp4', 'media/demo/clip.mp4');
  p.commit();
  // Written and not merged: no part of the site.
  p.put('openspec/progress/demo/26-12-28.md', '# NOT-MERGED-PAGE\n');
  const run = runExport('demo');
  const dir = run.out.trim().split('\n').at(-1) ?? '';
  const url = run.code === 0 ? await open(dir) : '';
  exported = { dir, url, run };
  browser = await chromium.launch({ executablePath: CHROME, args: CHROME_ARGS, headless: true });
}, TIMEOUT);

afterAll(async () => {
  await browser?.close();
  server?.kill();
  p?.remove();
});

/** Opens a page of the served export, recording its requests, its failed ones and its errors. */
async function openPage(path: string): Promise<{ page: Page; requests: string[]; trouble: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const requests: string[] = [];
  const trouble: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('requestfailed', (r) => trouble.push(`failed: ${r.url()}`));
  page.on('response', (r) => r.status() >= 400 && trouble.push(`${r.status()}: ${r.url()}`));
  page.on('pageerror', (e) => trouble.push(`error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && trouble.push(`console: ${m.text()}`));
  await page.goto(new URL(path, exported.url).href, { waitUntil: 'networkidle' });
  return { page, requests, trouble };
}

describe('a real export', () => {
  test('the command prints the folder it wrote on a line of its own and exits 0', () => {
    const { run, dir } = exported;
    expect(run.code, run.err).toBe(0);
    expect(run.out.trim()).toBe(join(p.release, 'demo-progress'));
    expect(dir).toBe(join(p.release, 'demo-progress'));
    expect(run.err).toContain('exported 2 pages of demo');
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
  });

  test('the folder is a site of its own: the pages, the media copied, the diagram pictures, the server, the mark', () => {
    const { dir } = exported;
    for (const file of ['index.html', '26-12-21/index.html', '26-12-14/index.html', 'serve.mjs', 'README.txt', MARK]) {
      expect(existsSync(join(dir, file)), file).toBe(true);
    }
    expect(readdirSync(join(dir, 'talks', 'demo', 'media')).sort()).toEqual(['a.png', 'b.png', 'chart.json', 'clip.mp4', 'figure.svg', 'scenes', 'widget.html']);
    // Copies, not links: the folder stands without the progress project.
    for (const file of walk(join(dir, 'talks'))) expect(statSync(file).isFile(), file).toBe(true);
    expect(statSync(join(dir, 'talks', 'demo', 'media', 'scenes', 'splat.ply')).size).toBe(statSync(join(p.repo, 'media/demo/scenes/splat.ply')).size);
    expect(readdirSync(join(dir, 'cache', 'demo', 'diagrams')).map((f) => f.replace(/^[0-9a-f]+/, 'KEY')).sort()).toEqual(['KEY-dark.svg', 'KEY-light.svg']);
    expect(JSON.parse(readFileSync(join(dir, MARK), 'utf8'))).toMatchObject({ project: 'demo', pages: ['26-12-21', '26-12-14'] });
    // No page's text, no speaker note and nothing that is not merged.
    const files = walk(dir);
    expect(files.filter((f) => /\.md$/i.test(f))).toEqual([]);
    for (const needle of ['NOTES-NOT-FOR-THE-SITE', 'NOT-MERGED-PAGE']) {
      expect(files.filter((f) => readFileSync(f).includes(needle)), needle).toEqual([]);
    }
    expect(existsSync(join(dir, '26-12-28'))).toBe(false);
  });

  test('a picture of a page opens enlarged over it, zooms under the wheel, and closes on Escape with the focus back', async () => {
    const { page, trouble } = await openPage('/26-12-14/');
    const picture = page.locator('article [data-component="image"] button[aria-label="Enlarge the picture: before"]');
    await picture.click();
    const port = page.locator('dialog[open] [aria-roledescription="zoomable picture"][data-pp-shown]');
    await port.waitFor({ timeout: 10_000 });
    const zoom = () => page.locator('dialog[open] [data-pp-zoom]').innerText();
    const fit = await zoom();
    const box = (await port.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -400);
    await expect.poll(zoom, { timeout: 5_000 }).not.toBe(fit);
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    expect(await picture.evaluate((b) => b === document.activeElement)).toBe(true);
    expect(trouble).toEqual([]);
    await page.close();
  }, TIMEOUT);

  test('served by its own server, the home page lists the pages, the newest first, under the project\'s title', async () => {
    const { page, trouble } = await openPage('/');
    expect(await page.title()).toContain('demo: progress');
    expect(await page.locator('main h1').innerText()).toBe('demo: progress');
    expect((await page.locator('main li a').allInnerTexts()).map((t) => t.trim())).toEqual(['26-12-21 · Week 51: the depth head', '26-12-14 · Week 50: the baseline']);
    await page.locator('main li a').first().click();
    await expect.poll(() => page.locator('article h1').first().innerText(), { timeout: 10_000 }).toBe('Week 51: the depth head');
    expect(trouble).toEqual([]);
    await page.close();
  }, TIMEOUT);

  test('a page draws its components from the folder alone: chart, comparison, picture, diagram, formula, video, svg, frame, box', async () => {
    const { page, requests, trouble } = await openPage('/26-12-21/');
    const origin = new URL(exported.url).origin;
    const article = page.locator('article');
    await article.locator('[data-component="chart"]').scrollIntoViewIfNeeded();
    await article.locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 60_000 });
    expect(await article.locator('.katex').count()).toBeGreaterThan(0);
    for (const name of ['compare', 'diagram']) {
      const root = article.locator(`[data-component="${name}"]`).first();
      await root.scrollIntoViewIfNeeded();
      await expect
        .poll(() => root.evaluate((el) => Array.from(el.querySelectorAll('img')).filter((i) => i.complete && i.naturalWidth > 0).length), { timeout: 20_000, message: name })
        .toBe(name === 'compare' ? 2 : 1);
    }
    expect(await article.locator('[data-component="diagram"] img').first().getAttribute('src')).toMatch(/^\/cache\/demo\/diagrams\/[0-9a-f]+-(light|dark)\.svg$/);
    // Each figure's caption stands under it, drawn by the library: a call's, a comparison's label, a diagram's.
    expect(await article.locator('[data-component="chart"] figcaption').innerText()).toBe('Depth error by step');
    expect(await article.locator('[data-component="compare"] figcaption').innerText()).toBe('Before and after');
    expect(await article.locator('[data-component="diagram"] figcaption').innerText()).toBe('From data to depth');
    // A figure's tools are picture buttons in its corner, not a row of words under it.
    // A live chart's are its zoom tools, Enlarge and Fullscreen.
    const tools = article.locator('[data-component="chart"] [data-pp-tools] button');
    await expect.poll(() => tools.count(), { timeout: 20_000 }).toBe(6);
    expect(await tools.evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label')))).toEqual([
      'Zoom in',
      'Zoom out',
      'Show the whole (double click)',
      'Select a region to zoom',
      'Enlarge',
      'Fullscreen',
    ]);
    expect(await tools.evaluateAll((bs) => bs.map((b) => (b as HTMLElement).innerText).join(''))).toBe('');

    const video = article.locator('[data-component="video"] video');
    await video.scrollIntoViewIfNeeded();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState >= 1 && v.videoWidth > 0), { timeout: 20_000 }).toBe(true);
    expect(await video.evaluate((v: HTMLVideoElement) => new URL(v.currentSrc).pathname)).toBe('/talks/demo/media/clip.mp4');
    await article.locator('[data-component="svg"]').scrollIntoViewIfNeeded();
    await expect.poll(() => article.locator('[data-component="svg"] svg').count(), { timeout: 20_000 }).toBeGreaterThan(0);
    const frame = article.locator('[data-component="html"] iframe');
    await frame.scrollIntoViewIfNeeded();
    expect(await frame.getAttribute('src')).toBe('/talks/demo/media/widget.html');
    expect(await frame.getAttribute('sandbox')).not.toBeNull();
    expect(await article.locator('.theme-admonition-note').innerText()).toContain('The loss weights are not tuned.');
    expect(await article.innerText()).not.toContain('NOTES-NOT-FOR-THE-SITE');
    // Everything came from the folder's own server.
    expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'))).toEqual([]);
    expect(trouble).toEqual([]);
    await page.close();
  }, TIMEOUT);

  test('a splat and a point cloud start as a box; Enable draws the scene, Disable frees it and brings the box back', async () => {
    const { page, requests, trouble } = await openPage('/26-12-21/');
    for (const [name, file] of [['splat', 'splat.ply'], ['pointcloud', 'cloud.ply']] as const) {
      const root = page.locator(`article [data-component="${name}"]`);
      await root.scrollIntoViewIfNeeded();
      const box = root.locator('[data-pp-disabled]');
      await expect.poll(() => box.innerText(), { timeout: 10_000, message: name }).toMatch(new RegExp(`^${file.replace('.', '\\.')}\\s+\\d+(\\.\\d+)? kB\\s+Enable$`));
      // Nothing of the scene is read until it is enabled: its size comes from a HEAD request.
      expect(await root.locator('canvas').count(), name).toBe(0);
      expect(requests.filter((u) => u.endsWith(`/${file}`)), name).toHaveLength(1);

      await box.getByRole('button', { name: 'Enable' }).click();
      await expect.poll(() => root.locator('[data-pp-state]').first().getAttribute('data-pp-state'), { timeout: 60_000, message: name }).toBe('ready');
      expect(await root.locator('canvas').count(), name).toBe(1);
      expect(await root.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width > 0 && c.height > 0), name).toBe(true);
      expect(await root.locator('[data-pp-disabled]').count(), name).toBe(0);

      await root.getByRole('button', { name: 'Disable' }).click();
      await expect.poll(() => root.locator('[data-pp-disabled]').count(), { timeout: 10_000, message: name }).toBe(1);
      expect(await root.locator('canvas').count(), name).toBe(0);
    }
    expect(trouble).toEqual([]);
    await page.close();
  }, TIMEOUT);

  test('the page that is not merged is no page of the site', async () => {
    const res = await fetch(new URL('/26-12-28/', exported.url));
    expect(res.status).toBe(404);
  });

  test('exporting again replaces the folder; a page with a hole stops the export and leaves the folder as it was', () => {
    const again = runExport('demo');
    expect(again.code, again.err).toBe(0);
    expect(again.out.trim()).toBe(exported.dir);
    const before = readFileSync(join(exported.dir, MARK), 'utf8');

    p.put('openspec/progress/demo/26-12-28.md', '# Week 52\n\n::splat{src="media/gone.spz" caption="The garden"}\n');
    p.commit('a hole');
    const failed = runExport('demo');
    expect(failed.code).toBe(1);
    expect(failed.out).toBe('');
    expect(failed.err).toContain('26-12-28.md:3: media file "media/gone.spz" is not found: media/demo/gone.spz does not exist');
    expect(readFileSync(join(exported.dir, MARK), 'utf8')).toBe(before);
    expect(readdirSync(p.release)).toEqual(['demo-progress']);
    p.git('reset', '-q', '--hard', 'HEAD~1');
  }, TIMEOUT);

  test('a folder the export did not make is refused and left exactly as it is', () => {
    const release = join(p.top, 'release-with-a-folder');
    const foreign = join(release, 'demo-progress');
    mkdirSync(foreign, { recursive: true });
    writeFileSync(join(foreign, 'mine.txt'), 'not the export\'s');
    const run = runExport('demo', '--to', release);
    expect(run.code).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).toContain(`${foreign} is there and was not made by this export`);
    expect(readdirSync(foreign)).toEqual(['mine.txt']);
    expect(readdirSync(release)).toEqual(['demo-progress']);
  }, TIMEOUT);
});
