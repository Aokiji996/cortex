// CC-8 still pictures, taken from a stand-in deck that honours the deck contract of takeStills:
// Reveal.js's `#/<n>` and `fragments=false`, and components marked with data-pp-call and
// data-pp-state. The real deck is proven by the deck change's own export test.
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { afterEach, describe, expect, test } from 'vitest';
import { takeStills } from '../../src/build';
import { makeTalk, type TalkRoot } from './talk-fixture';

const CHROME = process.env.PRESENT_CHROME ?? '/usr/bin/google-chrome';

interface Block {
  key: string;
  colour: string;
  /** What the component reports after 200 ms, once it is shown. */
  ends: 'ready' | 'failed' | 'loading';
  reason?: string;
  /** Inside a step: hidden, and so never drawn, unless every step is shown. */
  step?: boolean;
  /** The call's line in the talk, on its figure, as the library's figure carries it. */
  line?: number;
}

// One section per slide, Reveal's layout; the script shows the slide the hash names, shows the
// steps only under `fragments=false`, as Reveal does, and reports the window's size.
function deckPage(slides: Block[][]): string {
  const block = (b: Block) => `<div data-pp-call="${b.key}" data-pp-state="loading" data-ends="${b.ends}" data-reason="${b.reason ?? ''}"
           style="width:400px;height:200px;margin:10px;background:${b.colour}"></div>`;
  const placed = (b: Block) => (b.line === undefined ? block(b) : `<figure data-line="${b.line}">${block(b)}</figure>`);
  const sections = slides
    .map((blocks) => `<section>${blocks
      .map((b) => (b.step ? `<div class="fragment">${placed(b)}</div>` : placed(b)))
      .join('')}</section>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#fff">
<div class="reveal"><div class="slides">${sections}</div></div>
<script>
  const sections = [...document.querySelectorAll('.reveal .slides > section')];
  const every = new URLSearchParams(location.search).get('fragments') === 'false';
  document.querySelectorAll('.fragment').forEach((f) => { f.style.display = every ? 'block' : 'none'; });
  fetch('/size?w=' + innerWidth + '&h=' + innerHeight);
  function show() {
    const n = Number((location.hash.match(/^#\\/(\\d+)/) || [0, 0])[1]);
    sections.forEach((s, i) => { s.classList.toggle('present', i === n); s.style.display = i === n ? 'block' : 'none'; });
    setTimeout(() => sections[n].querySelectorAll('[data-pp-call]').forEach((el) => {
      if (el.dataset.ends === 'loading' || el.offsetParent === null) return;
      el.dataset.ppState = el.dataset.ends;
      if (el.dataset.reason) el.dataset.ppReason = el.dataset.reason;
    }), 200);
  }
  addEventListener('hashchange', show); show();
</script></body></html>`;
}

let t: TalkRoot | undefined;
let server: Server | undefined;
const requested: string[] = [];

async function serve(html: string): Promise<string> {
  requested.length = 0;
  server = createServer((req, res) => {
    requested.push(req.url ?? '');
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/deck/`;
}

afterEach(async () => {
  t?.remove();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = undefined;
});

// The colour of one pixel of a PNG, read by Chrome.
async function pixel(file: string, x: number, y: number): Promise<[number, number, number]> {
  const browser = await chromium.launch({ executablePath: CHROME });
  try {
    const page = await browser.newPage();
    const data = `data:image/png;base64,${readFileSync(file).toString('base64')}`;
    return await page.evaluate(async ({ data, x, y }) => {
      const img = new Image();
      img.src = data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(x, y, 1, 1).data;
      return [d[0], d[1], d[2]] as [number, number, number];
    }, { data, x, y });
  } finally {
    await browser.close();
  }
}

// A PNG's width and height, from its header.
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

const still = (t: TalkRoot, key: string) => join(t.root, '.cache', t.talk, 'stills', `${key}.png`);

describe('CC-8 still pictures', () => {
  test('CC-8/1 one picture per component, every step shown, in a 1920x1080 window', async () => {
    t = makeTalk('---\ntitle: T\n---\n');
    const url = await serve(deckPage([
      [{ key: 'k1aaaaaaaaaaaaaa', colour: 'rgb(255,0,0)', ends: 'ready' }, { key: 'k2aaaaaaaaaaaaaa', colour: 'rgb(0,255,0)', ends: 'ready', step: true }],
      [{ key: 'k3aaaaaaaaaaaaaa', colour: 'rgb(0,0,255)', ends: 'ready' }],
    ]));
    const report = await takeStills({ root: t.root, talk: t.talk }, url);
    expect(report.problems).toEqual([]);
    expect(requested.some((u) => /fragments=false/.test(u))).toBe(true);
    expect(requested).toContain('/size?w=1920&h=1080');
    for (const [key, rgb] of [['k1aaaaaaaaaaaaaa', [255, 0, 0]], ['k2aaaaaaaaaaaaaa', [0, 255, 0]], ['k3aaaaaaaaaaaaaa', [0, 0, 255]]] as const) {
      expect(existsSync(still(t, key)), key).toBe(true);
      expect(pngSize(still(t, key)), key).toEqual([400, 200]);
      expect(await pixel(still(t, key), 200, 100), key).toEqual(rgb);
      expect(report.index.stills[key]).toBe(`cache/t/stills/${key}.png`);
    }
  }, 120_000);

  test('CC-8/2 a component that fails is reported with its slide; the others are taken', async () => {
    t = makeTalk('---\ntitle: T\n---\n');
    const url = await serve(deckPage([
      [{ key: 'k1aaaaaaaaaaaaaa', colour: 'rgb(255,0,0)', ends: 'ready' }],
      [{ key: 'k3aaaaaaaaaaaaaa', colour: 'rgb(0,0,255)', ends: 'failed', reason: 'file not found' }],
    ]));
    const report = await takeStills({ root: t.root, talk: t.talk }, url);
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/slide 2/);
    expect(report.problems[0]).toMatch(/file not found/);
    expect(existsSync(still(t, 'k1aaaaaaaaaaaaaa'))).toBe(true);
    expect(existsSync(still(t, 'k3aaaaaaaaaaaaaa'))).toBe(false);
  }, 120_000);

  test('CC-8 a component that fails or never finishes is reported with its slide and its line', async () => {
    t = makeTalk('---\ntitle: T\n---\n');
    const url = await serve(deckPage([
      [{ key: 'k1aaaaaaaaaaaaaa', colour: 'rgb(0,0,255)', ends: 'failed', reason: 'A grid compares three or four items; this one has two.', line: 9 }],
      [{ key: 'k3aaaaaaaaaaaaaa', colour: 'rgb(0,0,255)', ends: 'loading', line: 14 }],
    ]));
    const report = await takeStills({ root: t.root, talk: t.talk, timeoutMs: 1500 }, url);
    expect(report.problems).toEqual([
      'slide 1 (line 9): A grid compares three or four items; this one has two.',
      'slide 2 (line 14): a component did not finish drawing within 1.5 s',
    ]);
  }, 120_000);

  test('CC-8/3 a component that never finishes is reported with its slide', async () => {
    t = makeTalk('---\ntitle: T\n---\n');
    const url = await serve(deckPage([
      [{ key: 'k1aaaaaaaaaaaaaa', colour: 'rgb(255,0,0)', ends: 'ready' }],
      [{ key: 'k3aaaaaaaaaaaaaa', colour: 'rgb(0,0,255)', ends: 'loading' }],
    ]));
    const report = await takeStills({ root: t.root, talk: t.talk, timeoutMs: 1500 }, url);
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toMatch(/slide 2/);
    expect(report.problems[0]).toMatch(/did not finish drawing/);
    expect(existsSync(still(t, 'k1aaaaaaaaaaaaaa'))).toBe(true);
  }, 120_000);
});
