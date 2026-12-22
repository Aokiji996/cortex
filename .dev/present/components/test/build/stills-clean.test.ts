// A still picture is the component's drawing alone: never covered by the deck's own controls,
// slide number or progress bar, and a video's still is its frame without the browser's player bar.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { afterEach, expect, test } from 'vitest';
import { takeStills } from '../../src/build';
import { makeTalk, type TalkRoot } from './talk-fixture';

const CHROME = process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';

let t: TalkRoot | undefined;
let server: Server | undefined;
let clipDir: string | undefined;
const requested: string[] = [];

afterEach(async () => {
  t?.remove();
  if (clipDir) rmSync(clipDir, { recursive: true, force: true });
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

// A one-second video of plain red, 400 by 200.
function redClip(): Buffer {
  clipDir = mkdtempSync(join(tmpdir(), 'pp-clip-'));
  const file = join(clipDir, 'red.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=400x200:d=1:r=25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  return readFileSync(file);
}

// A stand-in deck in Reveal's layout: one slide holding a red block and a red video in the
// browser's own player, with Reveal's controls, slide number and progress bar laid over them
// the way Reveal places them (fixed, over the slide), unless the address turns them off.
function deckPage(): string {
  return `<!doctype html><html><body style="margin:0;background:#fff">
<div class="reveal">
  <div class="slides"><section>
    <div data-pp-call="kblockaaaaaaaaaa" data-pp-state="loading" style="position:fixed;left:0;top:0;width:400px;height:200px;background:rgb(255,0,0)"></div>
    <div data-pp-call="kvideoaaaaaaaaaa" data-pp-state="loading" style="position:fixed;left:0;top:300px;width:400px;height:200px">
      <video controls muted preload="auto" src="/red.mp4" style="display:block;width:400px;height:200px"></video>
    </div>
  </section></div>
  <aside class="controls" style="position:fixed;left:300px;top:100px;width:200px;height:100px;background:rgb(0,0,255)"></aside>
  <div class="progress" style="position:fixed;left:0;top:190px;width:1920px;height:10px;background:rgb(0,0,255)"></div>
  <div class="slide-number" style="position:fixed;left:0;top:0;width:60px;height:40px;background:rgb(0,0,255)"></div>
</div>
<script>
  const sections = [...document.querySelectorAll('.reveal .slides > section')];
  sections[0].classList.add('present');
  const params = new URLSearchParams(location.search);
  if (params.get('controls') === 'false') document.querySelector('.controls').remove();
  if (params.get('progress') === 'false') document.querySelector('.progress').remove();
  if (params.get('slideNumber') === 'false') document.querySelector('.slide-number').remove();
  setTimeout(() => (document.querySelector('[data-pp-call="kblockaaaaaaaaaa"]').dataset.ppState = 'ready'), 200);
  const v = document.querySelector('video');
  v.addEventListener('seeked', () => (v.parentElement.dataset.ppState = 'ready'), { once: true });
  v.addEventListener('loadedmetadata', () => (v.currentTime = 0.5));
</script></body></html>`;
}

async function serve(html: string, clip: Buffer): Promise<string> {
  requested.length = 0;
  server = createServer((req, res) => {
    requested.push(req.url ?? '');
    if (req.url?.startsWith('/red.mp4')) {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': clip.length });
      res.end(clip);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/deck/`;
}

// The colours of some pixels of a PNG, read by Chrome.
async function pixels(file: string, points: [number, number][]): Promise<[number, number, number][]> {
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const page = await browser.newPage();
    const data = `data:image/png;base64,${readFileSync(file).toString('base64')}`;
    return await page.evaluate(async ({ data, points }) => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      return points.map(([x, y]) => {
        const d = g.getImageData(x, y, 1, 1).data;
        return [d[0], d[1], d[2]] as [number, number, number];
      });
    }, { data, points });
  } finally {
    await browser.close();
  }
}

const red = ([r, g, b]: [number, number, number]) => r > 200 && g < 50 && b < 50;
// Corners, edges and the middle, where a player bar, a slide number or an arrow would sit.
const POINTS: [number, number][] = [[5, 5], [30, 20], [200, 100], [395, 5], [5, 195], [20, 185], [200, 192], [380, 185], [350, 150]];

async function stillPixels(key: string): Promise<[number, number, number][]> {
  t = makeTalk('---\ntitle: T\n---\n');
  const url = await serve(deckPage(), redClip());
  const report = await takeStills({ root: t.root, talk: t.talk }, url);
  expect(report.problems).toEqual([]);
  return pixels(join(t.root, '.cache', t.talk, 'stills', `${key}.png`), POINTS);
}

test('a still is never covered by the deck\'s controls, slide number or progress bar', async () => {
  const seen = await stillPixels('kblockaaaaaaaaaa');
  seen.forEach((rgb, i) => expect(red(rgb), `at ${POINTS[i]}: ${rgb}`).toBe(true));
}, 120_000);

test('a video\'s still is its frame alone, without the browser\'s player bar', async () => {
  const seen = await stillPixels('kvideoaaaaaaaaaa');
  seen.forEach((rgb, i) => expect(red(rgb), `at ${POINTS[i]}: ${rgb}`).toBe(true));
}, 120_000);
