// CC-10 never blank, CC-18 deck guards and fullscreen, CC-9/5 the theme follows the host.
import type { ReactElement } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { HostContext } from '../../src/host/context';
import { Chart } from '../../src/components/Chart';
import { Compare } from '../../src/components/Compare';
import { Diagram } from '../../src/components/Diagram';
import { Html } from '../../src/components/Html';
import { Image } from '../../src/components/Image';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { Svg } from '../../src/components/Svg';
import { Video } from '../../src/components/Video';
import { area, fig, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import bPng from './fixtures/b.png?url';
import cPng from './fixtures/c.png?url';
import chartJson from './fixtures/chart.json?url';
import clipLong from './fixtures/clip-long.mp4?url';
import clipShort from './fixtures/clip-short.mp4?url';
import cloudPcd from './fixtures/cloud.pcd?url';
import splatPly from './fixtures/splat.ply?url';
import figureSvg from './fixtures/figure.svg?url';
import widgetHtml from './fixtures/widget.html?url';

const KEY = '0123456789abcdef';
// A still path whose picture does not exist, named by its key as the reading rules name it.
const NO_STILL = `/cache/t/stills/${KEY}.png`;

const realFetch = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = realFetch;
  if (document.fullscreenElement) await document.exitFullscreen();
});

// Answers one address with the given response; every other request goes to the network.
function answer(url: string, response: () => Response) {
  globalThis.fetch = (input, init) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return u.endsWith(url) ? Promise.resolve(response()) : realFetch(input, init);
  };
}

describe('CC-10 never blank', () => {
  test('CC-10/1 the still picture when not live', async () => {
    const t = makeHost();
    await renderIn(t, <Chart src={chartJson} height="300" still={aPng} />);
    await until(() => !!area()?.querySelector('img'), 5000, 'the still picture');
    expect(area().querySelector('img')?.getAttribute('src')).toBe(aPng);
    expect(area().dataset.ppState).toBe('idle');
    expect(document.querySelector('.js-plotly-plot')).toBeNull();
  });

  test('CC-10/2 a card when there is no still picture', async () => {
    const t = makeHost();
    await renderIn(t, <Splat src={splatPly} height="300" still={NO_STILL} />);
    // As long as its neighbours wait: under a loaded machine the card has taken over 5 s.
    await until(() => /Not drawn yet/.test(document.body.textContent ?? ''), 20_000, 'the card');
    expect(document.body.textContent).toMatch(/it draws once it is near the screen/);
  }, 30_000);

  test('CC-10/3 exporting shows the still picture, even when granted', async () => {
    const t = makeHost({ exporting: true, auto: true });
    await renderIn(t, <Chart src={chartJson} height="300" still={aPng} />);
    t.grantAll();
    await until(() => !!area()?.querySelector('img'), 5000, 'the still picture');
    await new Promise((r) => setTimeout(r, 500));
    expect(document.querySelector('.js-plotly-plot')).toBeNull();
    expect(area().querySelector('img')?.getAttribute('src')).toBe(aPng);
  });

  test('CC-10/4 its marks: the still key from the still path, ready once drawn', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={chartJson} height="300" still={NO_STILL} line="12" />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'ready');
    expect(area().dataset.ppCall).toBe(KEY);
    expect(fig().dataset.line).toBe('12');
    // The marked area holds the drawing only: the caption and the buttons sit outside it.
    expect(area().querySelector('button')).toBeNull();
  });

  test('CC-10/4 its marks: failed, with the reason in plain words', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src="/no/such/figure.json" height="300" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
    expect(area().dataset.ppReason).toMatch(/not found/i);
  });

  test('CC-10/6 an image comparison shows its still picture while exporting', async () => {
    const t = makeHost({ exporting: true, auto: true });
    await renderIn(t, (
      <Compare mode="slider" position="50" still={cPng}>
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
      </Compare>
    ));
    await until(() => area()?.querySelector('img')?.getAttribute('src') === cPng, 5000, 'the still picture');
    await new Promise((r) => setTimeout(r, 300));
    expect(area().dataset.ppPosition).toBeUndefined();
    expect([...document.querySelectorAll('img')].some((i) => i.getAttribute('src') === aPng)).toBe(false);
  });

  test('CC-10/9 an image comparison: its still picture until granted, the slider once granted', async () => {
    const t = makeHost();
    await renderIn(t, (
      <Compare mode="slider" position="50" still={cPng}>
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
      </Compare>
    ));
    await until(() => area()?.querySelector('img')?.getAttribute('src') === cPng, 5000, 'the still picture');
    await new Promise((r) => setTimeout(r, 300));
    expect(t.requests).toBe(1);
    expect(area().dataset.ppState).toBe('idle');
    expect(area().dataset.ppPosition).toBeUndefined();
    t.grantAll();
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'ready once both images loaded');
    const shown = [...area().querySelectorAll('img')];
    expect(shown.map((i) => i.getAttribute('src')).sort()).toEqual([aPng, bPng].sort());
    expect(shown.every((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    expect(area().dataset.ppPosition).toBe('50');
    t.revokeAll();
    await until(() => area()?.querySelector('img')?.getAttribute('src') === cPng && area().dataset.ppState === 'idle', 5000, 'the still picture again');
  });

  test('CC-10/7 a file too large: the card says so, naming it', async () => {
    answer('/huge/cloud.pcd', () => new Response('x', { headers: { 'content-length': String(300 * 2 ** 20) } }));
    const t = makeHost({ auto: true });
    await renderIn(t, <PointCloud src="/huge/cloud.pcd" height="300" still={NO_STILL} />);
    await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
    await until(() => /File too large to show: .*huge\/cloud\.pcd/.test(document.body.textContent ?? ''), 5000, 'the card');
  });

  test('CC-10 a component that failed keeps its card once it stops running, not one asking for a build', async () => {
    // A single video whose file was missing showed "File not found" on its slide, then asked
    // for a build once its slide was left or it was scrolled past, which no build can help.
    answer('/bad/cloud.ply', () => new Response('this is not a point cloud\n'));
    const cases: [ReactElement, RegExp][] = [
      [<Video src="/talks/demo/missing.mp4" still={NO_STILL} />, /File not found: \/talks\/demo\/missing\.mp4/],
      [<Chart src="/talks/demo/missing.json" height="300" still={NO_STILL} />, /File not found: \/talks\/demo\/missing\.json/],
      [<PointCloud src="/bad/cloud.ply" height="300" still={NO_STILL} />, /This file cannot be read: .*bad\/cloud\.ply/],
    ];
    for (const [ui, card] of cases) {
      const t = makeHost({ auto: true });
      const { screen } = await renderIn(t, ui);
      await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
      t.revokeAll();
      await until(() => area()?.dataset.ppState === 'idle', 5000, 'stopped');
      await new Promise((r) => setTimeout(r, 300));
      expect(document.body.textContent).toMatch(card);
      expect(document.body.textContent).not.toMatch(/Not drawn yet/);
      await screen.unmount();
    }
  });

  test('CC-10 a component that failed and stopped running shows the still picture the build made, not its card', async () => {
    // The kept card stands in for a missing still picture only.
    const cases: ReactElement[] = [
      <Video src="/talks/demo/missing.mp4" still={aPng} />,
      <Chart src="/talks/demo/missing.json" height="300" still={aPng} />,
      <PointCloud src="/talks/demo/missing.ply" height="300" still={aPng} />,
    ];
    for (const ui of cases) {
      const t = makeHost({ auto: true });
      const { screen } = await renderIn(t, ui);
      await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
      expect(document.body.textContent).toMatch(/File not found/);
      t.revokeAll();
      await until(() => area()?.dataset.ppState === 'idle', 5000, 'stopped');
      const still = () => area().querySelector('img');
      await until(() => still()?.getAttribute('src') === aPng && still()!.complete, 5000, 'the still picture');
      expect(still()!.naturalWidth).toBeGreaterThan(0);
      expect(document.body.textContent).not.toMatch(/File not found|Not drawn yet/);
      await screen.unmount();
    }
  }, 60_000);

  test('CC-10 exporting, a component that failed shows its still picture or the card asking for one, as before', async () => {
    const t = makeHost({ auto: true });
    const { withHost } = await renderIn(t, <Video src="/talks/demo/missing.mp4" still={NO_STILL} />);
    await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
    await withHost({ exporting: true });
    await until(() => area()?.dataset.ppState === 'idle', 5000, 'stopped');
    await until(() => /Not drawn yet/.test(document.body.textContent ?? ''), 5000, 'the card asking for a build');
    expect(document.body.textContent).not.toMatch(/File not found/);
  });

  test('CC-10/8 a file that cannot be read: the card says so, naming it', async () => {
    answer('/bad/cloud.ply', () => new Response('this is not a point cloud\n'));
    const t = makeHost({ auto: true });
    await renderIn(t, <PointCloud src="/bad/cloud.ply" height="300" still={NO_STILL} />);
    await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
    await until(() => /This file cannot be read: .*bad\/cloud\.ply/.test(document.body.textContent ?? ''), 5000, 'the card');
  });
});

test('CC-10/2 a still picture that failed before the page woke still gives its card', async () => {
  const t = makeHost();
  const ui = (
    <HostContext.Provider value={t.host}>
      <Chart src={chartJson} height="300" still={NO_STILL} />
    </HostContext.Provider>
  );
  // As a built page arrives: its HTML first, the still picture failing, then React waking on it;
  // the chart is never let live, as one beyond the page's cap of live components.
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = renderToString(ui);
  const img = container.querySelector('img')!;
  await until(() => img.complete, 15_000, 'the still picture to fail');
  const root = hydrateRoot(container, ui);
  await until(() => /Not drawn yet/.test(container.textContent ?? ''), 5000, 'the card');
  root.unmount();
  container.remove();
});

test('CC-10/5 every component\'s root names it and its line', async () => {
  const t = makeHost();
  const cases: [string, ReactElement][] = [
    ['chart', <Chart src={chartJson} still={aPng} line="7" />],
    ['splat', <Splat src={splatPly} still={aPng} line="7" />],
    ['pointcloud', <PointCloud src={cloudPcd} still={aPng} line="7" />],
    ['video', <Video src={clipLong} still={aPng} line="7" />],
    ['compare', <Compare line="7"><Image src={aPng} alt="A" /><Image src={bPng} alt="B" /></Compare>],
    ['image', <p><Image src={aPng} alt="A" line="7" /></p>],
    ['diagram', <Diagram lang="d2" light={aPng} dark={bPng} line="7" />],
    ['svg', <Svg src={figureSvg} line="7" />],
    ['html', <Html src={widgetHtml} line="7" />],
  ];
  for (const [name, ui] of cases) {
    const { screen } = await renderIn(t, ui);
    await until(() => !!fig(), 5000, name);
    expect(fig().dataset.component, name).toBe(name);
    expect(fig().dataset.line, name).toBe('7');
    await screen.unmount();
  }
});

describe('CC-18 deck guards and fullscreen', () => {
  const images = () => [<Image key="a" src={aPng} alt="A" />, <Image key="b" src={bPng} alt="B" />];

  test('CC-18/1 arrow keys stay in the component', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, <Compare mode="slider" position="50">{images()}</Compare>);
    await until(() => !!area()?.dataset.ppPosition, 5000, 'the slider');
    let reached = 0;
    const listener = () => reached++;
    document.addEventListener('keydown', listener);
    try {
      const handle = area().querySelector('[data-rcs="handle-root"], [role="slider"]') as HTMLElement;
      handle.focus();
      await userEvent.keyboard('{ArrowRight}');
      await until(() => Number(area().dataset.ppPosition) > 50, 5000, 'the divider to move');
      expect(reached).toBe(0);
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });

  test('CC-18/4 without focus a slider takes no key', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, <Compare mode="slider" position="50">{images()}</Compare>);
    await until(() => !!area()?.dataset.ppPosition, 5000, 'the slider');
    let reached = 0;
    const listener = () => reached++;
    document.addEventListener('keydown', listener);
    try {
      (document.activeElement as HTMLElement | null)?.blur();
      await userEvent.keyboard('{ArrowRight}');
      await new Promise((r) => setTimeout(r, 300));
      expect(Number(area().dataset.ppPosition)).toBe(50);
      expect(reached).toBe(1);
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });

  test('CC-18/5 space on the focused control bar plays, and stays in it', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="side" still={aPng}>
        <Image src={clipLong} alt="A" />
        <Image src={clipShort} alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the comparison ready');
    let reached = 0;
    const listener = (e: KeyboardEvent) => e.key === ' ' && reached++;
    document.addEventListener('keydown', listener);
    try {
      const play = [...document.querySelectorAll('button')].find((b) => /^play$/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!;
      play.focus();
      await userEvent.keyboard(' ');
      const vs = [...document.querySelectorAll('video')] as HTMLVideoElement[];
      await until(() => vs.every((v) => !v.paused), 5000, 'the videos playing');
      expect(reached).toBe(0);
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });

  test('CC-18 space on a focused video of an unsynced comparison plays it, and stays in it', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="side" sync="false" still={aPng}>
        <Image src={clipLong} alt="A" />
        <Image src={clipShort} alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the comparison ready');
    let reached = 0;
    const listener = (e: KeyboardEvent) => e.key === ' ' && reached++;
    document.addEventListener('keydown', listener);
    try {
      const [first, second] = [...document.querySelectorAll('video')] as HTMLVideoElement[];
      first.focus();
      await userEvent.keyboard(' ');
      await until(() => !first.paused, 5000, 'the focused video playing');
      expect(second.paused).toBe(true);
      expect(reached).toBe(0);
    } finally {
      document.removeEventListener('keydown', listener);
    }
  });

  test('CC-18/2 touch drags stay in the component', async () => {
    const t = makeHost();
    const cases = {
      chart: <Chart src={chartJson} height="300" still={aPng} />,
      splat: <Splat src={splatPly} height="300" still={aPng} />,
      pointcloud: <PointCloud src={cloudPcd} points="1000" height="300" still={aPng} />,
      compare: <Compare position="50">{images()}</Compare>,
      video: <Video src={clipLong} still={aPng} />,
    };
    for (const [name, ui] of Object.entries(cases)) {
      const { screen } = await renderIn(t, ui);
      await until(() => !!area(), 5000, name);
      expect(fig().hasAttribute('data-prevent-swipe'), name).toBe(true);
      await screen.unmount();
    }
    const live = makeHost({ auto: true });
    await renderIn(live, (
      <Compare mode="side" still={aPng}>
        <Image src={clipLong} alt="A" />
        <Image src={clipShort} alt="B" />
      </Compare>
    ));
    await until(() => !!document.querySelector('[aria-label="Position"]'), 20_000, 'the control bar');
    expect(document.querySelector('[aria-label="Position"]')!.closest('[data-prevent-swipe]')).not.toBeNull();
  });

  test('CC-18/3 fullscreen fits the figure to the screen', async () => {
    const t = makeHost();
    await renderIn(t, <p><Image src={aPng} alt="a" title="A picture" /></p>);
    await until(() => !!fig()?.querySelector('button'), 5000, 'the button');
    const figure = fig();
    const button = [...figure.querySelectorAll('button')].find((b) => /fullscreen/i.test(b.getAttribute('aria-label') ?? ''))!;
    // The tools show while the pointer is over the figure.
    await userEvent.hover(figure);
    await userEvent.click(button);
    await until(() => document.fullscreenElement === figure, 5000, 'fullscreen');
    expect(getComputedStyle(figure.querySelector('img')!).objectFit).toBe('contain');
  });
});

describe('CC-9/5 the theme follows the host', () => {
  test('CC-9/5 dark, then light', async () => {
    const t = makeHost({ theme: 'dark' });
    const { withHost } = await renderIn(t, <Diagram lang="mermaid" light={aPng} dark={bPng} />);
    await until(() => !!fig(), 5000, 'the diagram');
    expect(fig().dataset.theme).toBe('dark');
    await withHost({ theme: 'light' });
    await until(() => fig().dataset.theme === 'light', 5000, 'light');
  });
});
