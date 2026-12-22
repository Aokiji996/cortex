// A progress page on the hub itself, not on the stand-in: the built hub (`HUB_BIN`) serves the built page and a
// progress project in a temporary workspace of its own, on a free port with a store of its own. What only the real
// hub can show: the page under the headers the hub sends, a worktree's page found in review, its media read through
// the real `media` request (whole, by `HEAD`, in parts, an HTML file sandboxed) from the folder the worktree links to,
// a path that would leave the media folder refused, and the merged pages in the Progress view.
//
// Without `HUB_BIN` the test is skipped: `npm test` needs no Go. To run it, from `.dev/engine`:
//   GOFLAGS=-mod=mod GOPROXY=off go build -buildvcs=false -o /tmp/hub-under-test ./cmd/hub
// then, in this folder: HUB_BIN=/tmp/hub-under-test node test/built.mjs node --test test/browser/progress-real.test.ts
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHROME_ARGS, closeChrome, DIST, flat, GPU_ARGS, itemAt, until, withPage, type Hub } from '../harness.ts';

CHROME_ARGS.push(...GPU_ARGS);

const BIN = process.env.HUB_BIN;
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
const P = 'progress', WT = 'depth-26-12-21';

const MERGED = `# 26-12-14 Depth

The merged page of last week.

::chart{src="media/chart.json" height=260}
`;
const PAGE = `# 26-12-21 Depth head

The head trains. See the chart and the scene.

![the teaser](media/a.png)

::chart{src="media/chart.json" height=300 caption="The ablation"}

::html{src="media/widget.html" height=200}

::video{src="media/clip.mp4"}

:::compare
![Before](media/a.png)
![After](media/new/b.png)
:::

::splat{src="media/splat.ply" height=300}
`;

let top = '', url = '', hub: ChildProcess | undefined, log = '';
/** The real hub, as the harness's pages take a hub: by its address. */
const real = () => ({ url }) as Hub;

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

before(async () => {
  if (!BIN) return;
  top = mkdtempSync(join(tmpdir(), 'hub-progress-'));
  const ws = join(top, 'ws'), repo = join(ws, '03-present', P), wt = join(top, 'worktrees', WT);
  // the progress project as new.sh --progress leaves it: pages in git, media beside them and out of git
  mkdirSync(join(repo, 'openspec', 'progress', 'depth'), { recursive: true });
  mkdirSync(join(repo, 'media', 'depth'), { recursive: true });
  mkdirSync(join(ws, '01-projects'), { recursive: true });
  for (const [from, to] of [['a.png', 'a.png'], ['chart.json', 'chart.json'], ['widget.html', 'widget.html'], ['clip-short.mp4', 'clip.mp4'], ['splat.ply', 'splat.ply']]) {
    copyFileSync(join(FIXTURES, from!), join(repo, 'media', 'depth', to!));
  }
  writeFileSync(join(repo, '.gitignore'), '/media\n');
  writeFileSync(join(repo, 'openspec', 'progress', 'depth', '26-12-14.md'), MERGED);
  writeFileSync(join(top, 'outside.txt'), 'OUTSIDE-THE-MEDIA');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'the first page');
  // a worktree with the media linked as link.sh links them, a new page not yet committed, and a media file put
  // there through the worktree's link
  mkdirSync(dirname(wt), { recursive: true });
  git(repo, 'worktree', 'add', '-q', '-b', WT, wt);
  symlinkSync(join(repo, 'media'), join(wt, 'media'));
  mkdirSync(join(wt, 'media', 'depth', 'new'));
  copyFileSync(join(FIXTURES, 'b.png'), join(wt, 'media', 'depth', 'new', 'b.png'));
  writeFileSync(join(wt, 'openspec', 'progress', 'depth', '26-12-21.md'), PAGE);

  const varDir = join(ws, '.dev', 'var');
  hub = spawn(BIN, ['serve', '--addr', '127.0.0.1:0', '--var', varDir, '--workspace', ws, '--ui', DIST, '--papers', '', '--orca', '', '--latexmk', ''], { stdio: ['ignore', 'pipe', 'pipe'] });
  hub.stdout!.on('data', (c) => (log += c));
  hub.stderr!.on('data', (c) => (log += c));
  url = await until(() => {
    const file = join(varDir, 'engine.json');
    return existsSync(file) ? String((JSON.parse(readFileSync(file, 'utf8')) as { url: string }).url) : false;
  }, `the hub says its address (${log})`, 20000);
  assert.doesNotMatch(url, /:(46500|46600)$/, 'never the workspace\'s own hub');
  await until(async () => (await fetch(`${url}/v1/projects`)).ok, 'the hub answers');
});

after(async () => {
  await closeChrome();
  hub?.kill('SIGTERM');
  if (top) rmSync(top, { recursive: true, force: true });
});

const skip = BIN ? false : 'HUB_BIN names no built hub (see the head of this file)';
const media = (file: string, wt = WT) => `${url}/v1/projects/${P}/media/depth/${file}${wt ? `?worktree=${wt}` : ''}`;

test('the real hub serves the page under its headers, and a project\'s media whole, by HEAD, in parts and sandboxed', { skip }, async () => {
  const page = await fetch(`${url}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(await page.text(), /script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self'; frame-src 'self'; object-src 'none'/);

  const whole = await fetch(media('clip.mp4'));
  const bytes = readFileSync(join(FIXTURES, 'clip-short.mp4'));
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.equal(whole.headers.get('accept-ranges'), 'bytes');
  assert.equal(whole.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(whole.headers.get('content-security-policy'), 'sandbox');
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(bytes));
  const head = await fetch(media('splat.ply'), { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(readFileSync(join(FIXTURES, 'splat.ply')).length));
  const part = await fetch(media('clip.mp4'), { headers: { Range: 'bytes=1000-1999' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 1000-1999/${bytes.length}`);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(1000, 2000)));
  assert.equal((await fetch(media('clip.mp4'), { headers: { Range: `bytes=${bytes.length + 10}-` } })).status, 416);
  // an HTML file is for a frame of the hub's page: its scripts run with no origin
  const frame = await fetch(media('widget.html'));
  assert.match(frame.headers.get('content-security-policy') ?? '', /^sandbox allow-scripts; /);
  // the file put into the folder through the worktree's link is read with and without the worktree
  assert.equal((await fetch(media('new/b.png'))).status, 200);
  assert.equal((await fetch(media('new/b.png', ''))).status, 200);
  // nothing outside the project's media folder, by any spelling
  for (const path of ['../../outside.txt', '..%2f..%2f..%2f..%2f..%2foutside.txt', '%2e%2e/%2e%2e/.git/config', '.git/config', 'new/../../../.gitignore', 'gone.png', '']) {
    const res = await fetch(`${url}/v1/projects/${P}/media/depth/${path}?worktree=${WT}`, { redirect: 'manual' });
    assert.ok(res.status >= 300, `${path || '(the folder)'}: ${res.status}`);
    assert.doesNotMatch(await res.text(), /OUTSIDE-THE-MEDIA|\[core\]|^\/media$/m, path);
  }
  assert.ok((await fetch(`${url}/v1/projects/${P}/media/..%2f..%2f..%2foutside.txt`, { redirect: 'manual' })).status >= 300);
});

test('a worktree\'s progress page waits in review on the real hub and draws its components from the real media', { skip }, async () => {
  const item = `${WT}:openspec/progress/depth/26-12-21.md`;
  await until(async () => {
    const res = await fetch(`${url}/v1/projects/${P}/items`);
    return res.ok && JSON.stringify(await res.json()).includes('26-12-21.md');
  }, 'the hub finds the worktree\'s new page', 20000);
  const seen: { url: string; status: number; range: string | undefined; method: string }[] = [];
  await withPage(real(), [itemAt(P, item)] as const, async (o) => {
    const page = o.page, body = page.locator('.review .doc-body');
    page.on('response', (r) => { if (r.url().includes('/media/')) seen.push({ url: r.url(), status: r.status(), range: r.request().headers()['range'], method: r.request().method() }); });
    await body.locator('h1').waitFor({ timeout: 15000 });
    assert.equal(flat(await body.locator('h1').textContent()), '26-12-21 Depth head');
    const call = (name: string) => body.locator(`.doc-call[data-call="${name}"]`).first();

    const img = body.locator('img[alt="the teaser"]');
    await until(() => img.evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth > 0), 'the picture is drawn through the real media request');
    assert.equal(await img.getAttribute('src'), media('a.png'));

    await call('chart').scrollIntoViewIfNeeded();
    await call('chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 30000 });

    await call('html').scrollIntoViewIfNeeded();
    const frame = call('html').locator('iframe');
    await frame.waitFor({ timeout: 15000 });
    assert.notEqual(await frame.getAttribute('sandbox'), null);
    await until(() => page.frames().some((f) => f.url().includes('/media/depth/widget.html')), 'the frame holds the media file');

    // a component is drawn once it is on the screen, and the video above takes its size late and moves this one: it is
    // brought into view until it is drawn
    await until(async () => {
      await call('compare').scrollIntoViewIfNeeded();
      return call('compare').evaluate((el) => Array.from(el.querySelectorAll('img')).filter((i) => i.complete && i.naturalWidth > 0).length >= 2);
    }, 'both pictures of the comparison are drawn, one of them put there through the worktree', 20000);

    // a video is read in parts
    await call('video').scrollIntoViewIfNeeded();
    const video = call('video').locator('video');
    await video.waitFor({ timeout: 15000 });
    await video.evaluate((v) => { (v as HTMLVideoElement).muted = true; return (v as HTMLVideoElement).play(); });
    await until(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime > 0), 'the video plays', 20000);
    assert.ok(seen.some((r) => r.url.includes('clip.mp4') && r.status === 206 && r.range), `the video was read in parts: ${JSON.stringify(seen.filter((r) => r.url.includes('clip.mp4')))}`);

    // a scene: a box first, with the size the real hub's HEAD told; then Enable, then Disable all
    await call('splat').scrollIntoViewIfNeeded();
    const box = call('splat').locator('[data-pp-disabled]');
    await until(async () => /^splat\.ply\s*\d+(\.\d+)? kB\s*Enable$/.test(flat(await box.textContent())), 'the box names the file and its size');
    assert.ok(seen.some((r) => r.url.includes('splat.ply') && r.method === 'HEAD' && r.status === 200));
    assert.ok(!seen.some((r) => r.url.includes('splat.ply') && r.method === 'GET'), 'nothing of the scene is read before Enable');
    await box.locator('button', { hasText: 'Enable' }).click();
    // it draws once it is near the screen: what stands above it (the video) may take its size late and move it away,
    // so it is brought into view until it is drawn, as master would scroll to it
    await until(async () => {
      await call('splat').scrollIntoViewIfNeeded();
      return (await call('splat').locator('[data-pp-state]').first().getAttribute('data-pp-state')) === 'ready';
    }, 'the scene is drawn', 60000);
    assert.equal(await call('splat').locator('canvas').count(), 1);
    await page.locator('button[data-act="disable-all"]').click();
    await until(async () => (await call('splat').locator('[data-pp-disabled]').count()) === 1, 'Disable all brings the box back');
    assert.equal(await call('splat').locator('canvas').count(), 0);
    assert.ok(seen.every((r) => r.status < 400), JSON.stringify(seen.filter((r) => r.status >= 400)));
  });
});

test('the Progress view of the real hub lists the merged page and draws it; the worktree\'s page is not among them', { skip }, async () => {
  await withPage(real(), ['#/progress'] as const, async (o) => {
    const page = o.page;
    const view = page.locator('.view');
    await until(async () => flat(await view.textContent()).includes('26-12-14'), 'the merged page is listed', 20000);
    assert.doesNotMatch(flat(await view.textContent()), /26-12-21/, 'a page that is not merged is not listed');
    await view.locator('a', { hasText: '26-12-14' }).first().click();
    const body = page.locator('.progress-page .doc-body');
    await body.locator('h1').waitFor({ timeout: 15000 });
    assert.equal(flat(await body.locator('h1').textContent()), '26-12-14 Depth');
    await body.locator('.doc-call[data-call="chart"] .js-plotly-plot .main-svg').first().waitFor({ timeout: 30000 });
    assert.equal(await page.locator('.progress-page[data-ro]').count(), 1);
  });
});
