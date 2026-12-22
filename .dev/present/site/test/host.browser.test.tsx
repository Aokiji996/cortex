// The site's host in Chrome: the facts every component on a page is told and the page's live
// budget.
import { useContext, useEffect, useRef, useState } from 'react';
import { beforeEach, describe, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { HostContext, type Host } from '@present/components';
import { PointCloud } from '../../components/src/components/PointCloud';
import { enableViewers } from '../../components/test/components/harness';
import { DocsHost, docsAssetUrl } from '../src/host/DocsHost';
import cloudPly from '../../components/test/components/fixtures/cloud.ply?url';

/** A component that asks to run live, and shows whether it may as `data-live`. */
function LiveProbe({ id, height = 20 }: { id: string; height?: number }) {
  const host = useContext(HostContext);
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const requestLive = host?.requestLive;
  useEffect(() => {
    if (!requestLive || !ref.current) return undefined;
    return requestLive(ref.current, setLive);
  }, [requestLive]);
  return <div ref={ref} data-probe={id} data-live={String(live)} style={{ height }} />;
}

/** A component that hands the host it is given to the test. */
function FactsProbe({ onHost }: { onHost: (host: Host | undefined) => void }) {
  const host = useContext(HostContext);
  onHost(host);
  return null;
}

const liveIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-live="true"]')).map((el) => el.dataset.probe);

/** Records the largest number of live probes seen at once while it runs. */
function watchMaxLive(): { max: () => number; stop: () => void } {
  let max = liveIds().length;
  const observer = new MutationObserver(() => {
    max = Math.max(max, liveIds().length);
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-live'] });
  return { max: () => max, stop: () => observer.disconnect() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

beforeEach(() => {
  window.scrollTo(0, 0);
});

describe('the docs host facts', () => {
  test('DP-5/2 target docs, not exporting, scale 1', async () => {
    let host: Host | undefined;
    await render(
      <DocsHost theme="light" assetBase="/">
        <FactsProbe onHost={(h) => (host = h)} />
      </DocsHost>,
    );
    expect(host?.target).toBe('docs');
    expect(host?.exporting).toBe(false);
    expect(host?.scale()).toBe(1);
    // The page offers no "Save this view": saving is the deck preview's.
    expect(host?.saveFile).toBeUndefined();
  });

  test('DP-5/2 file addresses sit under the asset address, each segment encoded', async () => {
    let host: Host | undefined;
    await render(
      <DocsHost theme="light" assetBase="/">
        <FactsProbe onHost={(h) => (host = h)} />
      </DocsHost>,
    );
    expect(host?.assetUrl('talks/alpha/media/clip one.mp4')).toBe('/talks/alpha/media/clip%20one.mp4');
    expect(host?.assetUrl('cache/alpha/scene.sog')).toBe('/cache/alpha/scene.sog');
  });

  test('DP-5/2 a non-root asset address is put in front', () => {
    expect(docsAssetUrl('/present/', 'talks/鱼眼/media/a#1.mp4')).toBe(
      `/present/talks/${encodeURIComponent('鱼眼')}/media/${encodeURIComponent('a#1.mp4')}`,
    );
  });

  test('DP-5/2 a path outside talks/ and cache/ is refused', () => {
    expect(() => docsAssetUrl('/', 'media/a.mp4')).toThrow(/media\/a\.mp4/);
    expect(() => docsAssetUrl('/', '/talks/a/b.png')).toThrow(/\/talks\/a\/b\.png/);
    expect(() => docsAssetUrl('/', 'talks/a/../../etc/passwd')).toThrow(/\.\./);
    expect(() => docsAssetUrl('/', '')).toThrow(/talks\/.*cache\//);
  });

  test('DP-5/3 the theme follows the site switch', async () => {
    let host: Host | undefined;
    const tree = (theme: 'light' | 'dark') => (
      <DocsHost theme={theme} assetBase="/">
        <FactsProbe onHost={(h) => (host = h)} />
      </DocsHost>
    );
    const screen = await render(tree('dark'));
    expect(host?.theme).toBe('dark');
    await screen.rerender(tree('light'));
    expect(host?.theme).toBe('light');
  });

  test('DP-6/4 a theme switch keeps the file-address step, so a turned 3D scene is not restarted', async () => {
    // A 3D viewer starts again, at its first view, when the host's assetUrl changes.
    const seen: Host['assetUrl'][] = [];
    const tree = (theme: 'light' | 'dark') => (
      <DocsHost theme={theme} assetBase="/">
        <FactsProbe onHost={(h) => h && seen.push(h.assetUrl)} />
      </DocsHost>
    );
    const screen = await render(tree('light'));
    await screen.rerender(tree('dark'));
    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);
  });

  test('docs-style D26 a 3D scene turned on the page shows the same view after a light/dark switch', async () => {
    // The cloud's points carry their own colour and the drawing is transparent, so what the
    // canvas holds depends on the view alone, never on the theme.
    const src = new URL(cloudPly, location.href).href;
    const tree = (theme: 'light' | 'dark') => (
      <DocsHost theme={theme} assetBase="/">
        <PointCloud src={src} size="6" height={400} still="cache/t/stills/0123456789abcdef.png" />
      </DocsHost>
    );
    const screen = await render(tree('light'));
    // A 3D viewer starts as a box; Enable loads the scene.
    await enableViewers();
    const content = () => document.querySelector<HTMLElement>('[data-pp-content]');
    await expect.poll(() => content()?.dataset.ppState, { timeout: 30_000 }).toBe('ready');
    const canvas = content()!.querySelector('canvas')!;
    await settle();
    const first = pixelsOf(canvas);
    const box = canvas.getBoundingClientRect();
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: { x: box.width / 2, y: box.height / 2 },
      targetPosition: { x: box.width / 2 + 160, y: box.height / 2 + 40 },
    } as never);
    await settle();
    const turned = pixelsOf(canvas);
    expect(difference(first, turned), 'the drag turned the scene').toBeGreaterThan(0.01);

    await screen.rerender(tree('dark'));
    await settle();
    await settle();
    expect(content()?.dataset.ppState).toBe('ready');
    expect(content()!.querySelector('canvas'), 'the same drawing, not one started again').toBe(canvas);
    expect(difference(turned, pixelsOf(canvas)), 'the turned view kept').toBeLessThan(0.002);
    await screen.unmount();
  }, 60_000);
});

/** A canvas drawn with preserveDrawingBuffer, read through a 2D copy: its RGBA bytes. */
function pixelsOf(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const g = copy.getContext('2d')!;
  g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, copy.width, copy.height).data;
}

/** The share of pixels whose colour or coverage differs between two readings of one canvas. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
    if (d > 30) changed++;
  }
  return changed / (a.length / 4);
}

describe('the page live budget', () => {
  test('DP-6/1 twelve components near the screen, exactly eight live', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
    await render(
      <DocsHost theme="light" assetBase="/">
        {ids.map((id) => (
          <LiveProbe key={id} id={id} />
        ))}
      </DocsHost>,
    );
    const watch = watchMaxLive();
    await expect.poll(() => liveIds().length, { timeout: 5000 }).toBe(8);
    await settle();
    watch.stop();
    expect(liveIds()).toHaveLength(8);
    expect(watch.max()).toBe(8);
  });

  test('DP-6/2 leaving the screen stops a component and lets a waiting one run', async () => {
    const top = Array.from({ length: 8 }, (_, i) => `top${i}`);
    const bottom = Array.from({ length: 4 }, (_, i) => `bottom${i}`);
    await render(
      <DocsHost theme="light" assetBase="/">
        {top.map((id) => (
          <LiveProbe key={id} id={id} />
        ))}
        <div style={{ height: window.innerHeight * 5 }} />
        {bottom.map((id) => (
          <LiveProbe key={id} id={id} />
        ))}
      </DocsHost>,
    );
    await expect.poll(() => liveIds().sort(), { timeout: 5000 }).toEqual([...top].sort());
    const watch = watchMaxLive();
    window.scrollTo(0, document.documentElement.scrollHeight);
    await expect.poll(() => liveIds().sort(), { timeout: 5000 }).toEqual([...bottom].sort());
    window.scrollTo(0, 0);
    await expect.poll(() => liveIds().sort(), { timeout: 5000 }).toEqual([...top].sort());
    watch.stop();
    expect(watch.max()).toBeLessThanOrEqual(8);
  });

  test('DP-6/2 a component far below the screen is not live', async () => {
    await render(
      <DocsHost theme="light" assetBase="/">
        <div style={{ height: window.innerHeight * 5 }} />
        <LiveProbe id="far" />
      </DocsHost>,
    );
    await settle();
    expect(liveIds()).toEqual([]);
  });

  test('DP-6/3 unmounting a live component lets the ninth run', async () => {
    const ids = Array.from({ length: 9 }, (_, i) => `p${i}`);
    function Page({ without }: { without?: string }) {
      return (
        <DocsHost theme="light" assetBase="/">
          {ids
            .filter((id) => id !== without)
            .map((id) => (
              <LiveProbe key={id} id={id} />
            ))}
        </DocsHost>
      );
    }
    const screen = await render(<Page />);
    await expect.poll(() => liveIds().length, { timeout: 5000 }).toBe(8);
    const waiting = ids.find((id) => !liveIds().includes(id))!;
    const leaving = liveIds()[0]!;
    await screen.rerender(<Page without={leaving} />);
    await expect.poll(() => liveIds(), { timeout: 5000 }).toContain(waiting);
    expect(liveIds()).toHaveLength(8);
  });

  test('DP-6/4 a theme switch does not take live away', async () => {
    const ids = Array.from({ length: 3 }, (_, i) => `p${i}`);
    const tree = (theme: 'light' | 'dark') => (
      <DocsHost theme={theme} assetBase="/">
        {ids.map((id) => (
          <LiveProbe key={id} id={id} />
        ))}
      </DocsHost>
    );
    const screen = await render(tree('light'));
    await expect.poll(() => liveIds().length, { timeout: 5000 }).toBe(3);
    let dropped = false;
    const observer = new MutationObserver(() => {
      if (liveIds().length < 3) dropped = true;
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-live'] });
    await screen.rerender(tree('dark'));
    await settle();
    observer.disconnect();
    expect(dropped).toBe(false);
  });
});
