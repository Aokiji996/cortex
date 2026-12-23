// CC-11 the diagram, CC-12 the chart (hover and zoom under the deck's zoom, fit when shown, a
// packed figure), CC-13/3 the equation in the browser.
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Chart } from '../../src/components/Chart';
import { Diagram } from '../../src/components/Diagram';
import { Math as MathComponent } from '../../src/components/Math';
import { area, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import bPng from './fixtures/b.png?url';
import chartBad from './fixtures/chart-bad.json?url';
import chartJson from './fixtures/chart.json?url';

const img = () => document.querySelector('figure img') as HTMLImageElement | null;
// A chart's still picture, inside its drawing area.
const stillImg = () => area()?.querySelector('img') as HTMLImageElement | null;

// The theme's palette colour n, as the browser computes it under a light root.
function palette(n: number): string {
  const probe = document.createElement('div');
  probe.dataset.theme = 'light';
  probe.style.color = `var(--pp-chart-${n})`;
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('CC-11 the diagram', () => {
  test('CC-11/1 the light picture, then the dark one when the host switches', async () => {
    const t = makeHost({ theme: 'light' });
    const { withHost } = await renderIn(t, <Diagram lang="d2" light={aPng} dark={bPng} />);
    await until(() => img()?.getAttribute('src') === aPng, 5000, 'the light picture');
    await withHost({ theme: 'dark' });
    await until(() => img()?.getAttribute('src') === bPng, 5000, 'the dark picture');
  });

  test('CC-11/2 not drawn yet', async () => {
    const t = makeHost();
    await renderIn(t, <Diagram lang="mermaid" light="/no/such.light.svg" dark="/no/such.dark.svg" />);
    await until(() => /Diagram not drawn yet/.test(document.body.textContent ?? ''), 5000, 'the card');
    expect(document.body.textContent).toMatch(/its picture is made when the pages are built/);
  });
});

describe('CC-12 the chart', () => {
  test('CC-12/1 drawn live, two traces in the palette\'s first two colours', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={chartJson} height="360" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    const bars = [...document.querySelectorAll('.js-plotly-plot .trace.bars')];
    expect(bars.length).toBe(2);
    const fill = (trace: Element) => getComputedStyle(trace.querySelector('.point path')!).fill;
    expect(fill(bars[0])).toBe(palette(1));
    expect(fill(bars[1])).toBe(palette(2));
    expect(document.querySelector('.modebar-btn--logo')).toBeNull();
    expect((document.querySelector('.js-plotly-plot') as HTMLElement).getBoundingClientRect().height).toBeCloseTo(360, -1);
  });

  test('CC-12/3 nothing loaded before it is live', async () => {
    const t = makeHost();
    await renderIn(t, <Chart src={chartJson} height="360" still={aPng} />);
    await until(() => !!area(), 5000, 'the chart\'s drawing area');
    await new Promise((r) => setTimeout(r, 500));
    expect(document.querySelector('.js-plotly-plot')).toBeNull();
  });

  test('CC-12/4 an unreadable figure', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={chartBad} height="360" still="/no/still.png" />);
    await until(() => area()?.dataset.ppState === 'failed', 20_000, 'failed');
    await until(() => /cannot be read/.test(document.body.textContent ?? ''), 5000, 'the card');
  });

  test('CC-12/5 torn down when revoked', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={chartJson} height="360" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    t.revokeAll();
    await until(() => !document.querySelector('.js-plotly-plot'), 5000, 'the chart removed');
    await until(() => stillImg()?.getAttribute('src') === aPng, 5000, 'the still picture');
  });

  test('CC-12/6 hover and a drag inside an area zoomed to 0.64', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true, scale: 0.64 });
    await renderIn(t, (
      <div style={{ transform: 'scale(0.64)', transformOrigin: '0 0', width: 900 }}>
        <Chart src={chartJson} height="400" still={aPng} />
      </div>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    // The first trace's second bar is 5 high. Plotly's drag layer lies over the bars and takes
    // the pointer, as it does for a person, so the pointer rests on it above the bar's centre.
    const bar = document.querySelectorAll('.js-plotly-plot .trace.bars')[0].querySelectorAll('.point')[1] as SVGElement;
    const drag = document.querySelector('.js-plotly-plot .nsewdrag') as SVGElement;
    const b = bar.getBoundingClientRect();
    const box = drag.getBoundingClientRect();
    await userEvent.hover(drag, { position: { x: b.left + b.width / 2 - box.left, y: b.top + b.height / 2 - box.top } } as any);
    // The values of both series at that x, in one label (x unified): "baseline : 5", "ours : 3".
    await until(() => /baseline\s*:\s*5(?!\d)/.test(document.querySelector('.hoverlayer')?.textContent ?? ''), 5000, 'the hover label of the bar');
    const plot = document.querySelector('.js-plotly-plot') as any;
    const before = [...plot._fullLayout.xaxis.range];
    // Plotly covers the page while a drag is held (its drag cover), so the pointer's release is
    // forced: the check that the rectangle itself receives it would always find the cover.
    await userEvent.dragAndDrop(drag, drag, {
      force: true,
      sourcePosition: { x: box.width * 0.2, y: box.height / 2 },
      targetPosition: { x: box.width * 0.6, y: box.height / 2 },
    } as any);
    // A drag moves the plot (master: "it should support the move"): the range shifts, its span stays.
    await until(() => plot._fullLayout.xaxis.range[0] < before[0] - 0.1, 5000, 'the plot moved');
    expect(plot._fullLayout.xaxis.range[1] - plot._fullLayout.xaxis.range[0]).toBeCloseTo(before[1] - before[0], 5);
  });

  test('CC-12/9 the mouse wheel zooms the chart in and out (content-components S4)', async () => {
    // Master found a chart could only be zoomed in: a drag zooms in, and nothing on screen says a
    // double click resets it.
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={chartJson} height="400" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    const plot = document.querySelector('.js-plotly-plot') as any;
    const drag = document.querySelector('.js-plotly-plot .nsewdrag') as SVGElement;
    const span = () => plot._fullLayout.xaxis.range[1] - plot._fullLayout.xaxis.range[0];
    const wheel = (deltaY: number) => {
      const box = drag.getBoundingClientRect();
      const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      drag.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...at }));
    };
    const start = span();
    wheel(-200);
    await until(() => span() < start * 0.95, 5000, 'the chart zoomed in');
    const zoomed = span();
    wheel(200);
    wheel(200);
    await until(() => span() > zoomed * 1.05, 5000, 'the chart zoomed out');
  });

  test('CC-12/7 a chart drawn hidden fits its box once shown', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <div id="pp-box" style={{ display: 'none', width: 600 }}>
        <Chart src={chartJson} height="300" still={aPng} />
      </div>
    ));
    await new Promise((r) => setTimeout(r, 1000));
    (document.getElementById('pp-box') as HTMLElement).style.display = 'block';
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    // Drawn hidden, Plotly takes its own 700 px; fitted, the chart takes its drawing area's width.
    const svgWidth = () => (document.querySelector('.js-plotly-plot .main-svg') as SVGElement | null)?.getBoundingClientRect().width ?? 0;
    const areaWidth = () => area().getBoundingClientRect().width;
    await until(() => svgWidth() > 0 && svgWidth() <= 600 && Math.abs(svgWidth() - areaWidth()) <= 2, 5000, 'the chart at its area\'s width');
  });

  test('CC-12/10 a chart is drawn once: again only when its box changes its size, so a drag begun at once is not lost', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <div id="box" style={{ width: 700 }}>
        <Chart src={chartJson} height="360" />
      </div>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    const plot = document.querySelector('.js-plotly-plot') as HTMLElement & { on(event: string, f: () => void): void; _fullLayout: { width: number } };
    let again = 0;
    plot.on('plotly_afterplot', () => again++);
    // Plotly answers a new size 100 ms later.
    await new Promise((r) => setTimeout(r, 500));
    expect(again).toBe(0);
    const was = plot._fullLayout.width;
    document.getElementById('box')!.style.width = '500px';
    await until(() => plot._fullLayout.width < was - 100, 5000, 'the chart fitted to its narrower box');
    expect(again).toBeGreaterThan(0);
  });

  test('CC-12/8 a figure packed into the page draws without a fetch', async () => {
    const figure = await (await realFetch(chartJson)).json();
    const fetched: string[] = [];
    globalThis.fetch = (input, init) => {
      fetched.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return realFetch(input, init);
    };
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={figure} height="360" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    expect(document.querySelectorAll('.js-plotly-plot .trace.bars').length).toBe(2);
    expect(fetched.filter((u) => /\.json(\?|$)/.test(u))).toEqual([]);
  });
});

describe('CC-13 the equation', () => {
  test('CC-13/3 the component shows the typeset equation', async () => {
    const t = makeHost();
    await renderIn(t, <MathComponent tex="\frac{a}{b}" display />);
    await until(() => !!document.querySelector('.katex-display'), 5000, 'the equation');
    expect(document.querySelector('.katex-display .mfrac')).not.toBeNull();
  });
});
