// A host for the browser tests: the Host contract with every fact under the test's control.
// Served paths in these tests are fixture addresses, so assetUrl passes them through.
import { act, type ReactNode } from 'react';
import { render } from 'vitest-browser-react';
import { HostContext, type Host } from '../../src/host/context';
import '../../src/theme.css';

/** What a test controls and observes of its host. */
export interface TestHost {
  host: Host;
  /** Grants every request made so far, and every later one while `auto` is on. */
  grantAll(): void;
  revokeAll(): void;
  /** Requests made, withdrawn so far. */
  requests: number;
  withdrawn: number;
  /** Files written through saveFile: served path → text. */
  saved: Map<string, string>;
}

export interface TestHostOptions {
  /** Grant each request as it arrives. */
  auto?: boolean;
  exporting?: boolean;
  theme?: 'light' | 'dark';
  scale?: number;
  /** Provide saveFile, as a preview that can write does. */
  canSave?: boolean;
  /** The host draws the captions itself, as the hub's page does. */
  drawsCaptions?: boolean;
  /** Use this requestLive instead (the live budget). */
  requestLive?: Host['requestLive'];
}

export function makeHost(options: TestHostOptions = {}): TestHost {
  const listeners = new Set<(live: boolean) => void>();
  let auto = options.auto ?? false;
  const t: TestHost = {
    requests: 0,
    withdrawn: 0,
    saved: new Map(),
    grantAll() {
      auto = true;
      listeners.forEach((l) => l(true));
    },
    revokeAll() {
      auto = false;
      listeners.forEach((l) => l(false));
    },
    host: {
      target: 'docs',
      exporting: options.exporting ?? false,
      theme: options.theme ?? 'light',
      scale: () => options.scale ?? 1,
      assetUrl: (p) => p,
      requestLive:
        options.requestLive ??
        ((_el, onChange) => {
          t.requests++;
          listeners.add(onChange);
          if (auto) queueMicrotask(() => onChange(true));
          return () => {
            t.withdrawn++;
            listeners.delete(onChange);
          };
        }),
      ...(options.drawsCaptions ? { drawsCaptions: true } : {}),
      ...(options.canSave
        ? {
            saveFile: async (path: string, text: string) => {
              t.saved.set(path, text);
            },
          }
        : {}),
    },
  };
  return t;
}

/**
 * Presses "Enable" on every disabled 3D viewer under `container`, as master would: a viewer
 * starts disabled, and asks its host to be live only once enabled.
 */
export async function enableViewers(container: Element = document.body): Promise<void> {
  for (const button of container.querySelectorAll<HTMLButtonElement>('[data-pp-disabled] button')) await act(() => button.click());
}

/**
 * Renders ui inside the host, and enables its 3D viewers unless `enable` is false; `withHost`
 * swaps the host's facts (a theme switch).
 */
export async function renderIn(t: TestHost, ui: ReactNode, options: { enable?: boolean } = {}) {
  const screen = await render(<HostContext.Provider value={t.host}>{ui}</HostContext.Provider>);
  if (options.enable !== false) await enableViewers();
  return {
    screen,
    async withHost(change: Partial<Host>) {
      t.host = { ...t.host, ...change };
      await screen.rerender(<HostContext.Provider value={t.host}>{ui}</HostContext.Provider>);
    },
  };
}

/** Waits until check returns true. */
export async function until(check: () => boolean, timeout = 15_000, what = 'the condition'): Promise<void> {
  const end = performance.now() + timeout;
  while (!check()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** The drawing area of the first component: its lifecycle's marks and deck guards. */
export function area(container: Element = document.body): HTMLElement {
  return container.querySelector('[data-pp-content]') as HTMLElement;
}

/** The first figure's root: its theme and line. */
export function fig(container: Element = document.body): HTMLElement {
  return container.querySelector('figure, [role="figure"]') as HTMLElement;
}

/**
 * Counts WebGL draw calls made from now on, and the points drawn by POINTS draws.
 * Draws are observed at the browser's own API, so nothing inside the components is assumed.
 */
export function countDraws() {
  const g = WebGL2RenderingContext.prototype as any;
  const originals = { drawArrays: g.drawArrays, drawElements: g.drawElements, drawArraysInstanced: g.drawArraysInstanced, drawElementsInstanced: g.drawElementsInstanced };
  const c = { draws: 0, points: 0, restore() { Object.assign(g, originals); } };
  for (const name of Object.keys(originals) as (keyof typeof originals)[]) {
    g[name] = function (this: WebGL2RenderingContext, ...args: any[]) {
      c.draws++;
      if (name === 'drawArrays' && args[0] === this.POINTS) c.points = Math.max(c.points, args[2]);
      return (originals[name] as any).apply(this, args);
    };
  }
  return c;
}

/** Non-background pixels of a canvas drawn with preserveDrawingBuffer, read through a 2D copy. */
export function drawnPixels(canvas: HTMLCanvasElement): number {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext('2d')!;
  g.drawImage(canvas, 0, 0);
  const d = g.getImageData(0, 0, copy.width, copy.height).data;
  const [r0, g0, b0] = [d[0], d[1], d[2]];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 30) n++;
  return n;
}
