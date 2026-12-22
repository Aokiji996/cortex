// CC-15 the 3D viewers, drawn by the browser on the graphics card from real files (the million-
// splat scene is generated in Node by the build's conversion).
import { afterEach, describe, expect, test } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { createLiveBudget } from '../../src/host/budget';
import { area, countDraws, drawnPixels, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import cloudBig from './fixtures/cloud-big.ply?url';
import cloudPcd from './fixtures/cloud.pcd?url';
import cloudPly from './fixtures/cloud.ply?url';
import splatPly from './fixtures/splat.ply?url';
import splatSplat from './fixtures/splat.splat?url';
import viewJson from './fixtures/view.json?url';

const canvases = () => [...document.querySelectorAll('canvas')];
const glOf = (c: HTMLCanvasElement) => c.getContext('webgl2') as WebGL2RenderingContext;
const ready = () => until(() => area()?.dataset.ppState === 'ready', 30_000, 'the viewer ready');

let draws: ReturnType<typeof countDraws> | undefined;
afterEach(() => {
  draws?.restore();
  draws = undefined;
});

describe('CC-15 the 3D viewers', () => {
  test('CC-15/1 a splat drawn on the graphics card', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatPly} height={400} still={aPng} />);
    await ready();
    const [canvas] = canvases();
    expect(canvases().length).toBe(1);
    const gl = glOf(canvas);
    const info = gl.getExtension('WEBGL_debug_renderer_info')!;
    expect(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))).toMatch(/NVIDIA/);
    expect(drawnPixels(canvas)).toBeGreaterThan(500);
  });

  test('CC-15/1 a splat in the .splat layout is drawn too', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatSplat} height={400} still={aPng} />);
    await ready();
    expect(drawnPixels(canvases()[0])).toBeGreaterThan(500);
  });

  test('CC-15/2 point clouds drawn, PCD and PLY', async () => {
    const t = makeHost({ auto: true });
    for (const src of [cloudPcd, cloudPly]) {
      const { screen } = await renderIn(t, <PointCloud src={src} points={2_000_000} height={400} still={aPng} />);
      await ready();
      expect(drawnPixels(canvases()[0]), src).toBeGreaterThan(500);
      await screen.unmount();
    }
  });

  test('CC-15/3 no frame while idle, a drag draws again', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <PointCloud src={cloudPly} points={2_000_000} height={400} still={aPng} />);
    await ready();
    await new Promise((r) => setTimeout(r, 500));
    draws = countDraws();
    await new Promise((r) => setTimeout(r, 2000));
    expect(draws.draws).toBe(0);
    const canvas = canvases()[0];
    const box = canvas.getBoundingClientRect();
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: { x: box.width / 2, y: box.height / 2 },
      targetPosition: { x: box.width / 2 + 80, y: box.height / 2 },
    } as any);
    await until(() => draws!.draws > 0, 5000, 'a frame after the drag');
  });

  test('CC-15/4 the surface released at once when revoked', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatPly} height={400} still={aPng} />);
    await ready();
    const [canvas] = canvases();
    const gl = glOf(canvas);
    t.revokeAll();
    await until(() => canvases().length === 0, 5000, 'the canvas gone');
    expect(gl.isContextLost()).toBe(true);
    await until(() => area()?.querySelector('img')?.getAttribute('src') === aPng, 5000, 'the still picture');
  });

  test('CC-15/5 24 viewers on a page: at most 8 surfaces, none lost', async () => {
    await page.viewport(1280, 800);
    const area = document.createElement('div');
    area.style.cssText = 'height:4300px;overflow:auto';
    document.body.appendChild(area);
    const budget = createLiveBudget({ root: area });
    const made: WebGL2RenderingContext[] = [];
    const proto = HTMLCanvasElement.prototype as any;
    const getContext = proto.getContext;
    proto.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      const c = getContext.apply(this, args);
      if (args[0] === 'webgl2' && c && !made.includes(c)) made.push(c);
      return c;
    };
    let maxLive = 0;
    try {
      const t = makeHost({ requestLive: budget });
      const sources = [cloudPcd, cloudPly, splatPly, splatSplat];
      const { createPortal } = await import('react-dom');
      await renderIn(t, createPortal(
        <>{Array.from({ length: 24 }, (_, i) => (
          <div key={i} style={{ height: 300 }}>
            {i % 4 < 2
              ? <PointCloud src={sources[i % 4]} points={2_000_000} height={250} still={aPng} />
              : <Splat src={sources[i % 4]} height={250} still={aPng} />}
          </div>
        ))}</>,
        area,
      ));
      const end = performance.now() + 20_000;
      while (performance.now() < end && document.querySelectorAll('[data-pp-state="ready"]').length < 8) {
        maxLive = Math.max(maxLive, made.filter((g) => !g.isContextLost()).length);
        await new Promise((r) => setTimeout(r, 50));
      }
      maxLive = Math.max(maxLive, made.filter((g) => !g.isContextLost()).length);
      expect(document.querySelectorAll('[data-pp-state="ready"]').length).toBe(8);
      expect(maxLive).toBeLessThanOrEqual(8);
      expect(canvases().length).toBe(8);
      for (const c of canvases()) {
        expect(glOf(c).isContextLost()).toBe(false);
        expect(drawnPixels(c)).toBeGreaterThan(100);
      }
    } finally {
      proto.getContext = getContext;
      area.remove();
    }
  }, 60_000);

  test('CC-15/6 sharp under the deck\'s zoom', async () => {
    const t = makeHost({ auto: true, scale: 0.64 });
    await renderIn(t, (
      <div style={{ transform: 'scale(0.64)', transformOrigin: '0 0', width: 640 }}>
        <PointCloud src={cloudPly} points={2_000_000} height={400} still={aPng} />
      </div>
    ));
    await ready();
    const canvas = canvases()[0];
    const expected = canvas.clientWidth * devicePixelRatio * 0.64;
    expect(Math.abs(canvas.width - expected)).toBeLessThanOrEqual(1);
  });

  test('CC-15/7 at most `points` points drawn', async () => {
    draws = countDraws();
    const t = makeHost({ auto: true });
    await renderIn(t, <PointCloud src={cloudBig} points={10_000} height={400} still={aPng} />);
    await ready();
    expect(draws.points).toBeGreaterThan(0);
    expect(draws.points).toBeLessThanOrEqual(10_000);
  });

  test('CC-15/8 the starting view: the viewpoint file, else the whole scene framed', async () => {
    const t = makeHost({ auto: true, canSave: true });
    const view = await (await fetch(viewJson)).json();
    const save = () => [...document.querySelectorAll('button')].find((b) => /save this view/i.test(b.getAttribute('aria-label') ?? ''))!;

    const first = await renderIn(t, <PointCloud src={cloudPcd} view={viewJson} points={2_000_000} height={400} still={aPng} />);
    await ready();
    await userEvent.click(save());
    await until(() => t.saved.has(viewJson), 5000, 'the saved view');
    const saved = JSON.parse(t.saved.get(viewJson)!);
    for (const k of ['position', 'target'] as const) saved[k].forEach((x: number, i: number) => expect(x).toBeCloseTo(view[k][i], 4));
    await first.screen.unmount();

    t.saved.clear();
    await renderIn(t, <PointCloud src={cloudPcd} view="/no/such/view.json" points={2_000_000} height={400} still={aPng} />);
    await ready();
    await userEvent.click(save());
    await until(() => t.saved.has('/no/such/view.json'), 5000, 'the saved view');
    const framed = JSON.parse(t.saved.get('/no/such/view.json')!);
    // The cloud fills a box of side 2 centred on (10, 20, 30), in the file's coordinates.
    [10, 20, 30].forEach((x, i) => expect(framed.target[i]).toBeCloseTo(x, 1));
    expect(drawnPixels(canvases()[0])).toBeGreaterThan(500);
  });

  test('CC-15/11 saving the view writes the viewpoint shown after a turn', async () => {
    const t = makeHost({ auto: true, canSave: true });
    await renderIn(t, <Splat src={splatPly} view="talks/t/front.json" height={400} still={aPng} />);
    await ready();
    const canvas = canvases()[0];
    const box = canvas.getBoundingClientRect();
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: { x: box.width / 2, y: box.height / 2 },
      targetPosition: { x: box.width / 2 + 120, y: box.height / 2 },
    } as any);
    const save = [...document.querySelectorAll('button')].find((b) => /save this view/i.test(b.getAttribute('aria-label') ?? ''))!;
    await userEvent.click(save);
    await until(() => t.saved.has('talks/t/front.json'), 5000, 'the saved view');
    const v = JSON.parse(t.saved.get('talks/t/front.json')!);
    expect(v.position).toHaveLength(3);
    expect(v.target).toHaveLength(3);
    expect(v.up).toHaveLength(3);
    expect(typeof v.fov).toBe('number');
    // A turn moved the camera off the starting axis.
    expect(Math.abs(v.position[0] - v.target[0])).toBeGreaterThan(0.01);
  });

  test('CC-15/13 no "Save this view" where the host cannot save', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatPly} view="talks/t/front.json" height={400} still={aPng} />);
    await ready();
    expect([...document.querySelectorAll('button')].some((b) => /save this view/i.test(b.getAttribute('aria-label') ?? ''))).toBe(false);
  });

  test('CC-15/12 no 3D in the browser: the card says so', async () => {
    const proto = HTMLCanvasElement.prototype as any;
    const getContext = proto.getContext;
    proto.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: any[]) {
      return kind === 'webgl2' || kind === 'webgl' ? null : getContext.call(this, kind, ...rest);
    };
    try {
      const t = makeHost({ auto: true });
      await renderIn(t, <Splat src={splatPly} height={400} still="/no/still.png" />);
      await until(() => /This browser cannot draw 3D/.test(document.body.textContent ?? ''), 15_000, 'the card');
      expect(area().dataset.ppState).toBe('failed');
    } finally {
      proto.getContext = getContext;
    }
  });

  test('CC-15/20 no 3D in the browser and a still picture: the still picture shows, saying why it does not turn; with none made, the card alone', async () => {
    // A Chrome started with flags under which no 3D surface can be made (master's everyday
    // launcher) showed the card over a still picture the build had made.
    const proto = HTMLCanvasElement.prototype as any;
    const getContext = proto.getContext;
    proto.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: any[]) {
      return kind === 'webgl2' || kind === 'webgl' ? null : getContext.call(this, kind, ...rest);
    };
    try {
      for (const ui of [
        <Splat src={splatPly} height={400} still={aPng} />,
        <PointCloud src={cloudPly} height={400} still={aPng} />,
      ]) {
        const t = makeHost({ auto: true });
        const { screen } = await renderIn(t, ui);
        await until(() => area().dataset.ppState === 'failed', 15_000, 'the viewer failed');
        const img = area().querySelector('img');
        expect(img?.getAttribute('src')).toContain(aPng);
        await until(() => !!img?.complete && img.naturalWidth > 0, 5000, 'the still picture loaded');
        expect(area().textContent).toMatch(/still picture: this browser cannot draw 3D/i);
        expect(area().querySelector('canvas')).toBeNull();
        // And no card: neither its box nor its words.
        expect(area().querySelector('[role="note"]')).toBeNull();
        expect(area().textContent).not.toMatch(/This browser cannot draw 3D\./);
        await screen.unmount();
      }
      // No picture made: the card, and no label claiming a still picture.
      const t = makeHost({ auto: true });
      await renderIn(t, <Splat src={splatPly} height={400} still="/no/still.png" />);
      await until(() => /This browser cannot draw 3D\./.test(area().textContent ?? ''), 15_000, 'the card');
      expect(area().textContent).not.toMatch(/Still picture:/);
    } finally {
      proto.getContext = getContext;
    }
  });

  test('CC-15/16 uncoloured points: the theme\'s accent, else `color`', async () => {
    const t = makeHost({ auto: true });
    const first = await renderIn(t, <PointCloud src={cloudPcd} height={400} still={aPng} />);
    await ready();
    expect(near(dominant(canvases()[0]), rgbOf(accent()))).toBe(true);
    await first.screen.unmount();
    await renderIn(t, <PointCloud src={cloudPcd} color="#ff0000" height={400} still={aPng} />);
    await ready();
    expect(near(dominant(canvases()[0]), [255, 0, 0])).toBe(true);
  });

  test('CC-15 points the file colours are drawn in its colours', async () => {
    // The fixture's PLY gives every point the colour (230, 120, 30), as one byte per channel.
    const t = makeHost({ auto: true });
    await renderIn(t, <PointCloud src={cloudPly} size="6" height={400} still={aPng} />);
    await ready();
    expect(near(dominant(canvases()[0]), [230, 120, 30])).toBe(true);
  });

  test('CC-15/17 a point size in screen pixels', async () => {
    const t = makeHost({ auto: true });
    const covered: number[] = [];
    for (const size of ['1', '6']) {
      const { screen } = await renderIn(t, <PointCloud src={cloudPcd} size={size} height={400} still={aPng} />);
      await ready();
      covered.push(drawnPixels(canvases()[0]));
      await screen.unmount();
    }
    expect(covered[0]).toBeGreaterThan(0);
    expect(covered[1]).toBeGreaterThan(covered[0] * 3);
  });

  test('CC-15/18 a scene of a million splats, as the build shows it, is drawn within 30 s', async () => {
    // 1,000,000 splats as a PLY, converted to SOG by the build's own conversion in Node; the
    // SOG is written under the ignored fixtures/generated/ and removed after.
    const src = await commands.makeMillionSplatScene();
    try {
      const t = makeHost({ auto: true });
      const start = performance.now();
      await renderIn(t, <Splat src={src} height={400} still={aPng} />);
      await until(() => area()?.dataset.ppState === 'ready', 30_000, 'the million-splat scene ready');
      expect(performance.now() - start).toBeLessThan(30_000);
      expect(drawnPixels(canvases()[0])).toBeGreaterThan(500);
    } finally {
      await commands.removeMillionSplatScene();
    }
  }, 300_000);
});

// The theme's accent under a light root, as the browser computes it.
function accent(): string {
  const probe = document.createElement('div');
  probe.dataset.theme = 'light';
  probe.style.color = 'var(--pp-accent)';
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}

const rgbOf = (css: string): [number, number, number] => css.match(/\d+/g)!.slice(0, 3).map(Number) as [number, number, number];
const near = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]) <= 24);

// The most common colour of a canvas other than its background (its corner pixel).
function dominant(canvas: HTMLCanvasElement): [number, number, number] {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext('2d')!;
  g.drawImage(canvas, 0, 0);
  const d = g.getImageData(0, 0, copy.width, copy.height).data;
  const counts = new Map<string, number>();
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) <= 30) continue;
    const k = [d[i], d[i + 1], d[i + 2]].map((x) => x >> 3).join(',');
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best ? (best[0].split(',').map((x) => Number(x) * 8 + 4) as [number, number, number]) : [-999, -999, -999];
}
