// The switch of the 3D viewers: a viewer starts as a box naming its file and its size, loads
// only once enabled, and frees its 3D surface, its workers and its scene when disabled.
import { act } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { disableAllViewers, enabledViewers, onViewersChange } from '../../src/components';
import { sizeInWords } from '../../src/components/three/switch';
import { area, drawnPixels, enableViewers, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import cloudPcd from './fixtures/cloud.pcd?url';
import splatPly from './fixtures/splat.ply?url';

const canvases = () => [...document.querySelectorAll('canvas')];
const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-pp-disabled]')];
// A button by its name: the words on it (Enable), or its label where it shows a picture alone (a figure's tools).
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);
const states = () => [...document.querySelectorAll<HTMLElement>('[data-pp-content]')].map((a) => a.dataset.ppState);
const press = (name: string) => act(() => button(name)!.click());

/** Records every request the page makes while a test runs, by method. */
function watchFetch() {
  const original = window.fetch;
  const seen: { method: string; url: string }[] = [];
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ method: (init?.method ?? 'GET').toUpperCase(), url: String(input instanceof Request ? input.url : input) });
    return original(input, init);
  };
  return { seen, restore: () => void (window.fetch = original) };
}

let fetches: ReturnType<typeof watchFetch> | undefined;
afterEach(() => {
  fetches?.restore();
  fetches = undefined;
});

describe('the switch of the 3D viewers', () => {
  test('a viewer starts as a box with the file name, its size and Enable, and loads nothing', async () => {
    fetches = watchFetch();
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatPly} height={300} still={aPng} caption="A scene" />, { enable: false });
    const [box] = boxes();
    expect(box).toBeTruthy();
    expect(box.textContent).toContain('splat.ply');
    // The size comes from a HEAD request: no byte of the scene is read for it.
    const bytes = (await (await fetch(splatPly)).arrayBuffer()).byteLength;
    fetches.seen.length = 0;
    await until(() => box.textContent!.includes(sizeInWords(bytes)), 5000, 'the size of the file');
    expect(button('Enable')).toBeTruthy();
    expect(button('Disable')).toBeUndefined();
    expect(button('Reset view')).toBeUndefined();
    expect(canvases().length).toBe(0);
    expect(area().dataset.ppState).toBe('idle');
    // A disabled viewer asks the host for nothing, so it takes no place in the live budget.
    await new Promise((r) => setTimeout(r, 300));
    expect(t.requests).toBe(0);
    expect(enabledViewers()).toBe(0);
    expect(fetches.seen.filter((f) => f.method !== 'HEAD')).toEqual([]);
    expect(document.querySelector('img')).toBeNull();
  });

  test('Enable draws the scene; Disable frees its 3D surface and its worker and brings the box back', async () => {
    const terminated: Worker[] = [];
    const terminate = Worker.prototype.terminate;
    Worker.prototype.terminate = function (this: Worker) {
      terminated.push(this);
      return terminate.call(this);
    };
    try {
      const t = makeHost({ auto: true });
      const changes: number[] = [];
      const stop = onViewersChange(() => changes.push(enabledViewers()));
      await renderIn(t, <Splat src={splatPly} height={300} still={aPng} />, { enable: false });
      await press('Enable');
      await until(() => area().dataset.ppState === 'ready', 30_000, 'the viewer ready');
      expect(boxes().length).toBe(0);
      expect(enabledViewers()).toBe(1);
      expect(t.requests).toBe(1);
      const [canvas] = canvases();
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
      expect(gl.isContextLost()).toBe(false);
      expect(drawnPixels(canvas)).toBeGreaterThan(500);
      expect(button('Reset view')).toBeTruthy();

      await press('Disable');
      await until(() => boxes().length === 1, 5000, 'the box back');
      // The surface is given back at once, not when the canvas is collected.
      expect(gl.isContextLost()).toBe(true);
      expect(canvas.isConnected).toBe(false);
      expect(canvases().length).toBe(0);
      // Spark's sort worker of this scene is ended.
      expect(terminated.length).toBeGreaterThan(0);
      expect(t.withdrawn).toBe(1);
      expect(enabledViewers()).toBe(0);
      expect(area().dataset.ppState).toBe('idle');
      expect(button('Disable')).toBeUndefined();
      expect(button('Reset view')).toBeUndefined();
      expect(changes).toEqual([1, 0]);
      stop();

      // Enabled again, it draws again on a new surface.
      await press('Enable');
      await until(() => area().dataset.ppState === 'ready', 30_000, 'the viewer ready again');
      const again = canvases()[0];
      expect(again).not.toBe(canvas);
      expect((again.getContext('webgl2') as WebGL2RenderingContext).isContextLost()).toBe(false);
      expect(drawnPixels(again)).toBeGreaterThan(500);
      await press('Disable');
    } finally {
      Worker.prototype.terminate = terminate;
    }
  });

  test('Disable while the scene is still loading stops the load, with no error and no worker left running', async () => {
    const unhandled: unknown[] = [];
    const note = (e: PromiseRejectionEvent) => unhandled.push(e.reason);
    window.addEventListener('unhandledrejection', note);
    const made: Worker[] = [];
    const ended = new Set<Worker>();
    const RealWorker = window.Worker;
    const terminate = RealWorker.prototype.terminate;
    window.Worker = class extends RealWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        made.push(this);
      }
    };
    RealWorker.prototype.terminate = function (this: Worker) {
      ended.add(this);
      return terminate.call(this);
    };
    try {
      const t = makeHost({ auto: true });
      // At several moments of the load: before the file arrived, while Spark reads it, while it sorts.
      for (const wait of [0, 15, 40, 90, 200]) {
        const { screen } = await renderIn(t, <Splat src={splatPly} height={300} still={aPng} />, { enable: false });
        await press('Enable');
        expect(button('Disable')).toBeTruthy();
        await new Promise((r) => setTimeout(r, wait));
        await press('Disable');
        expect(boxes().length).toBe(1);
        await until(() => canvases().length === 0, 5000, `the canvas gone (disabled after ${wait} ms)`);
        expect(area().dataset.ppState).toBe('idle');
        await screen.unmount();
      }
      for (const src of [cloudPcd]) {
        const { screen } = await renderIn(t, <PointCloud src={src} height={300} still={aPng} />, { enable: false });
        await press('Enable');
        await press('Disable');
        await until(() => canvases().length === 0, 5000, 'the canvas gone');
        await screen.unmount();
      }
      // Every worker made for a scene is ended, but the readers Spark keeps for the page's next scene.
      await until(() => made.filter((w) => !ended.has(w)).length <= 4, 12_000, 'the scenes\' workers ended');
      await new Promise((r) => setTimeout(r, 300));
      expect(unhandled).toEqual([]);
    } finally {
      window.removeEventListener('unhandledrejection', note);
      window.Worker = RealWorker;
      RealWorker.prototype.terminate = terminate;
    }
  });

  test('one call disables every enabled viewer of the page', async () => {
    const t = makeHost({ auto: true });
    await renderIn(
      t,
      <>
        <Splat src={splatPly} height={250} still={aPng} />
        <PointCloud src={cloudPcd} height={250} still={aPng} />
        <PointCloud src={cloudPcd} height={250} still={aPng} />
      </>,
      { enable: false },
    );
    expect(boxes().length).toBe(3);
    // Two of the three are enabled.
    const [first, second] = boxes();
    await enableViewers(first.parentElement!);
    await enableViewers(second.parentElement!);
    await until(() => states().filter((s) => s === 'ready').length === 2, 30_000, 'two viewers ready');
    expect(enabledViewers()).toBe(2);
    const contexts = canvases().map((c) => c.getContext('webgl2') as WebGL2RenderingContext);
    await act(() => disableAllViewers());
    await until(() => boxes().length === 3, 5000, 'every box back');
    expect(contexts.map((gl) => gl.isContextLost())).toEqual([true, true]);
    expect(canvases().length).toBe(0);
    expect(enabledViewers()).toBe(0);
  });

  test('an unmounted viewer is no longer counted', async () => {
    const t = makeHost({ auto: true });
    const { screen } = await renderIn(t, <PointCloud src={cloudPcd} height={250} still={aPng} />);
    await until(() => area().dataset.ppState === 'ready', 30_000, 'the viewer ready');
    expect(enabledViewers()).toBe(1);
    await screen.unmount();
    expect(enabledViewers()).toBe(0);
  });

  test('an export shows the still picture, never the box', async () => {
    const t = makeHost({ auto: true, exporting: true });
    await renderIn(t, <Splat src={splatPly} height={300} still={aPng} />, { enable: false });
    expect(boxes().length).toBe(0);
    expect(document.querySelector('img')?.getAttribute('src')).toBe(aPng);
    expect(button('Enable')).toBeUndefined();
  });

  test('a size in words', () => {
    expect([0, 812, 1000, 34_512, 12_345_678, 287_000_000, 1_240_000_000].map(sizeInWords)).toEqual([
      '0 B',
      '812 B',
      '1.00 kB',
      '34.5 kB',
      '12.3 MB',
      '287 MB',
      '1.24 GB',
    ]);
  });
});
