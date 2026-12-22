// A comparison of any items and any number of them (master: "make all components support the comparision, not 2
// comparisions, any numbers comparision"): pictures, charts and scenes in a grid, their views linked; an item shown alone
// in place and the items swapped by keys at the same view; the scenes drawn together behind one Enable, in one canvas;
// the comparison enlarged over the page as one.
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Chart } from '../../src/components/Chart';
import { Compare } from '../../src/components/Compare';
import { Html } from '../../src/components/Html';
import { Video } from '../../src/components/Video';
import { Image } from '../../src/components/Image';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { Svg } from '../../src/components/Svg';
import { area, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import bPng from './fixtures/b.png?url';
import cPng from './fixtures/c.png?url';
import chartJson from './fixtures/chart.json?url';
import clipShort from './fixtures/clip-short.mp4?url';
import cloudPcd from './fixtures/cloud.pcd?url';
import figureSvg from './fixtures/figure.svg?url';
import splatPly from './fixtures/splat.ply?url';
import widgetHtml from './fixtures/widget.html?url';

const ports = () => [...document.querySelectorAll<HTMLElement>('[aria-roledescription="zoomable picture"]')].filter((p) => p.offsetParent !== null);
const layerOf = (port: HTMLElement) => port.firstElementChild as HTMLElement;
const labels = () => [...document.querySelectorAll('[data-kind] > button')].map((b) => b.textContent);
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const frame = () => document.querySelector('[aria-roledescription="comparison"]') as HTMLElement;
const line = (x: number[], y: number[], name: string) => ({ type: 'scatter', mode: 'lines', name, x, y });
const STEPS = [0, 1, 2, 3, 4, 5];

afterEach(() => {
  for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
});

describe('a grid of pictures', () => {
  test('three pictures stand in a grid, labelled; zooming one zooms all to the same place, and link=false frees them', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const grid = (link?: string) => (
      <Compare caption="Three pictures" link={link}>
        <Image src={aPng} alt="Magenta" />
        <Image src={bPng} alt="Blue" />
        <Image src={cPng} alt="Third" />
      </Compare>
    );
    const { screen } = await renderIn(t, grid());
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the grid');
    expect(labels()).toEqual(['Magenta', 'Blue', 'Third']);
    expect(getComputedStyle(document.querySelector('[data-kind]')!.parentElement!).gridTemplateColumns.split(' ').length).toBe(2);
    await until(() => ports().every((p) => p.hasAttribute('data-pp-shown')), 5000, 'the pictures placed');
    const [one, two, three] = ports();
    const r = one!.getBoundingClientRect();
    one!.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true, cancelable: true, clientX: r.left + r.width * 0.3, clientY: r.top + r.height * 0.4 }));
    // Each picture is drawn at the same place of its own: the same scale over its fit, the same point at its centre.
    const place = (p: HTMLElement) => {
      const box = p.getBoundingClientRect();
      const l = layerOf(p).getBoundingClientRect();
      return { k: l.width / box.width, cx: (box.left + box.width / 2 - l.left) / l.width, cy: (box.top + box.height / 2 - l.top) / l.height };
    };
    await until(() => place(two!).k > 1.5, 2000, 'the second picture zoomed with the first');
    for (const p of [two!, three!]) {
      expect(place(p).k).toBeCloseTo(place(one!).k, 2);
      expect(place(p).cx).toBeCloseTo(place(one!).cx, 2);
      expect(place(p).cy).toBeCloseTo(place(one!).cy, 2);
    }
    await screen.rerender(<></>);
    const free = await renderIn(t, grid('false'));
    await until(() => area()?.dataset.ppState === 'ready' && ports().every((p) => p.hasAttribute('data-pp-shown')), 5000, 'the free grid');
    const [f1, f2] = ports();
    const before = layerOf(f2!).getBoundingClientRect().width;
    const b = f1!.getBoundingClientRect();
    f1!.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }));
    await until(() => layerOf(f1!).getBoundingClientRect().width > before * 1.5, 2000, 'the first zoomed');
    expect(layerOf(f2!).getBoundingClientRect().width).toBeCloseTo(before, 0);
    await free.screen.unmount();
  });

  test('a click shows one alone in the frame; 1 to 9 and the arrows swap the items at the same view, "2 of 3" said; Escape goes back', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare caption="Three pictures">
        <Image src={aPng} alt="Magenta" />
        <Image src={bPng} alt="Blue" />
        <Svg src={figureSvg}>Arrow</Svg>
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready' && ports().every((p) => p.hasAttribute('data-pp-shown')), 5000, 'the grid');
    const heightBefore = frame().getBoundingClientRect().height;
    // A click on the second picture (not a drag) shows it alone.
    const second = ports()[1]!;
    const s = second.getBoundingClientRect();
    const at = { clientX: s.left + s.width / 2, clientY: s.top + s.height / 2, bubbles: true, button: 0, pointerId: 3 };
    second.dispatchEvent(new PointerEvent('pointerdown', at));
    second.dispatchEvent(new PointerEvent('pointerup', at));
    await until(() => frame().hasAttribute('data-alone'), 2000, 'alone');
    expect(document.querySelector('[data-pp-alone]')?.textContent).toMatch(/Blue\s*· 2 of 3/);
    expect(ports().length).toBe(1);
    expect(Math.abs(frame().getBoundingClientRect().height - heightBefore)).toBeLessThan(60);
    // Zoomed alone, then swapped by a key: the next one stands at the same place.
    const alone = ports()[0]!;
    const r = alone.getBoundingClientRect();
    alone.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true, cancelable: true, clientX: r.left + r.width * 0.25, clientY: r.top + r.height * 0.25 }));
    await until(() => layerOf(ports()[0]!).getBoundingClientRect().width > r.width * 1.5, 2000, 'zoomed alone');
    const zoomed = layerOf(ports()[0]!).getBoundingClientRect();
    press(ports()[0]!, '1');
    await until(() => /Magenta\s*· 1 of 3/.test(document.querySelector('[data-pp-alone]')?.textContent ?? ''), 2000, 'the first by 1');
    await until(() => ports()[0]!.hasAttribute('data-pp-shown'), 2000, 'the first placed');
    const swapped = layerOf(ports()[0]!).getBoundingClientRect();
    expect(swapped.left).toBeCloseTo(zoomed.left, 0);
    expect(swapped.width).toBeCloseTo(zoomed.width, 0);
    press(ports()[0]!, 'ArrowLeft');
    await until(() => /Arrow\s*· 3 of 3/.test(document.querySelector('[data-pp-alone]')?.textContent ?? ''), 2000, 'around the start to the last');
    press(ports()[0]!, 'ArrowRight');
    await until(() => /Magenta\s*· 1 of 3/.test(document.querySelector('[data-pp-alone]')?.textContent ?? ''), 2000, 'the next, around the end');
    press(frame(), 'Escape');
    await until(() => !frame().hasAttribute('data-alone') && ports().length === 3, 2000, 'all again');
  });

  test('Enlarge moves the comparison over the page as it stands; alone there, Escape goes back to all of them, and again closes it', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare caption="Three pictures">
        <Image src={aPng} alt="Magenta" />
        <Image src={bPng} alt="Blue" />
        <Image src={cPng} alt="Third" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the grid');
    const imgs = [...document.querySelectorAll('[data-kind="image"] img')];
    const enlarge = [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].find((b) => b.getAttribute('aria-label') === 'Enlarge')!;
    enlarge.focus();
    enlarge.click();
    const dialog = () => document.querySelector('dialog[open]') as HTMLDialogElement | null;
    await until(() => !!dialog()?.querySelector('[aria-roledescription="comparison"]'), 2000, 'moved into the view');
    // The same pictures, not loaded again.
    expect([...dialog()!.querySelectorAll('[data-kind="image"] img')]).toEqual(imgs);
    expect(frame().getBoundingClientRect().height).toBeGreaterThan(700);
    press(frame(), '2');
    await until(() => frame().hasAttribute('data-alone'), 2000, 'alone in the view');
    await userEvent.keyboard('{Escape}');
    await until(() => !frame().hasAttribute('data-alone'), 2000, 'all again');
    expect(dialog()).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    await until(() => !dialog(), 2000, 'closed');
    expect(area().contains(imgs[0]!)).toBe(true);
    expect(document.activeElement).toBe(enlarge);
  });
});

describe('a comparison of charts', () => {
  test('their ranges and their hover are shared: a move of one moves all, the pointer over one shows the values of all at that x', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const figures = [
      { data: [line(STEPS, [5, 4, 3.2, 2.8, 2.6, 2.5], 'baseline')], layout: { title: { text: 'A' } } },
      { data: [line(STEPS, [5, 3.5, 2.5, 2.1, 1.9, 1.8], 'ours')], layout: { title: { text: 'B' } } },
      { data: [line(STEPS, [5, 3, 2, 1.6, 1.4, 1.3], 'ours, long')], layout: { title: { text: 'C' } } },
    ];
    await renderIn(t, (
      <Compare caption="Three runs" height="300">
        {figures.map((f, i) => (
          <Chart key={i} src={f as never}>{`Run ${i + 1}`}</Chart>
        ))}
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the charts');
    expect(labels()).toEqual(['Run 1', 'Run 2', 'Run 3']);
    const plots = [...document.querySelectorAll('.js-plotly-plot')] as (HTMLElement & { _fullLayout: any })[];
    expect(plots.length).toBe(3);
    // Zoomed by the wheel on one, all three show the same range.
    const span = (p: HTMLElement & { _fullLayout: any }) => p._fullLayout.xaxis.range[1] - p._fullLayout.xaxis.range[0];
    const whole = span(plots[2]!);
    const drag = plots[0]!.querySelector('.nsewdrag') as SVGElement;
    const d = drag.getBoundingClientRect();
    drag.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true, clientX: d.left + d.width * 0.4, clientY: d.top + d.height / 2 }));
    await until(() => span(plots[2]!) < whole * 0.95, 5000, 'the third zoomed with the first');
    for (const p of plots.slice(1)) {
      expect(p._fullLayout.xaxis.range[0]).toBeCloseTo(plots[0]!._fullLayout.xaxis.range[0], 6);
      expect(p._fullLayout.xaxis.range[1]).toBeCloseTo(plots[0]!._fullLayout.xaxis.range[1], 6);
    }
    // The pointer over step 3 of the second shows each chart's value at step 3.
    const second = plots[1]!;
    const ax = second._fullLayout.xaxis;
    const box = second.getBoundingClientRect();
    const sd = second.querySelector('.nsewdrag') as SVGElement;
    const sb = sd.getBoundingClientRect();
    await userEvent.hover(sd, { position: { x: box.left + ax.l2p(3) + ax._offset - sb.left, y: sb.height / 2 } } as any);
    // A chart of one series says the x, then its value: "3", "2.1".
    const said = (p: HTMLElement) => (p.querySelector('.hoverlayer')?.textContent ?? '').replace(/\s+/g, '');
    await until(() => said(second) === '32.1', 5000, 'the second\'s value');
    await until(() => said(plots[0]!) === '32.8', 5000, 'the first\'s value at the same x');
    await until(() => said(plots[2]!) === '31.6', 5000, 'the third\'s value at the same x');
    // The pointer gone, every label goes.
    await userEvent.unhover(sd);
    await until(() => plots.every((p) => said(p) === ''), 5000, 'the labels gone');
  });
});

describe('an item\'s label', () => {
  /** Each shown cell: its label's box, and the box of what it holds under the label. */
  const cellBoxes = () =>
    [...document.querySelectorAll<HTMLElement>('[data-kind]')].filter((c) => c.offsetParent !== null).map((cell) => {
      const label = cell.querySelector<HTMLElement>(':scope > button');
      const item = [...cell.children].find((c) => c.tagName !== 'BUTTON') as HTMLElement;
      return { kind: cell.dataset.kind, cell: cell.getBoundingClientRect(), label: label?.getBoundingClientRect(), item: item.getBoundingClientRect() };
    });
  /** True when every label is a line of its own over its item, inside its cell, and the item fills the rest. */
  const apart = () =>
    cellBoxes().every(({ cell, label, item }) =>
      !!label && label.height > 0 && label.top >= cell.top - 0.5 && label.bottom <= item.top + 0.5 && item.bottom <= cell.bottom + 0.5 && item.height > cell.height - label.height - 2);

  test('a chart, an SVG, an HTML file and a video: each label on a line over its item, never on it; one row\'s cells of one height; none alone; the same enlarged and in a phone\'s window', async () => {
    await page.viewport(1440, 900);
    const t = makeHost({ auto: true });
    const { screen } = await renderIn(t, (
      <Compare caption="Four kinds" height="240" columns="4">
        <Chart src={chartJson}>The chart</Chart>
        <Svg src={figureSvg}>The SVG</Svg>
        <Html src={widgetHtml}>The page</Html>
        <Video src={clipShort}>The clip</Video>
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the four items');
    expect(labels()).toEqual(['The chart', 'The SVG', 'The page', 'The clip']);
    expect(apart()).toBe(true);
    const boxes = cellBoxes();
    expect(new Set(boxes.map((b) => Math.round(b.cell.height))).size).toBe(1);
    // The item keeps the height written; the label's line is added to the cell.
    for (const b of boxes) expect(Math.round(b.item.height)).toBe(240);
    // The chart's title is not under a label: the plot starts under it.
    const title = document.querySelector('.js-plotly-plot .gtitle')?.getBoundingClientRect();
    if (title) expect(title.top).toBeGreaterThanOrEqual(boxes[0]!.label!.bottom - 0.5);
    // Alone: no label over the item, which takes the frame; the bar names it.
    frame().focus();
    press(frame(), '2');
    await until(() => frame().hasAttribute('data-alone'), 2000, 'alone');
    const alone = cellBoxes();
    expect(alone.length).toBe(1);
    expect(alone[0]!.label).toBeUndefined();
    expect(alone[0]!.item.height).toBeCloseTo(alone[0]!.cell.height, 0);
    press(frame(), 'Escape');
    await until(() => !frame().hasAttribute('data-alone'), 2000, 'all again');
    // Enlarged over the page: the same lines.
    [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].find((b) => b.getAttribute('aria-label') === 'Enlarge')!.click();
    await until(() => !!document.querySelector('dialog[open] [aria-roledescription="comparison"]'), 5000, 'enlarged');
    await new Promise((r) => setTimeout(r, 300));
    expect(apart()).toBe(true);
    (document.querySelector('dialog[open]') as HTMLDialogElement).close();
    // A phone's window: all of them one under another, each label a finger's line over its item.
    await page.viewport(390, 844);
    await until(() => !!document.querySelector('[aria-label="Show"]'), 5000, 'the phone\'s names');
    [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Show"] button')].at(-1)!.click();
    await until(() => cellBoxes().length === 4, 5000, 'all of them');
    await new Promise((r) => setTimeout(r, 300));
    expect(apart()).toBe(true);
    for (const b of cellBoxes()) expect(Math.round(b.label!.height)).toBe(44);
    await page.viewport(1200, 900);
    await screen.unmount();
  });

  test('scenes: each drawn under its label, in its own part of the cell; under the divider the labels stay over the two pictures', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const scenes = await renderIn(t, (
      <Compare caption="Two scenes" height="240">
        <Splat src={splatPly}>Splat</Splat>
        <PointCloud src={cloudPcd}>Cloud</PointCloud>
      </Compare>
    ), { enable: false });
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the boxes');
    expect(apart()).toBe(true);
    await userEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Enable')!);
    await until(() => !!document.querySelector('canvas[data-pp-group]') && document.querySelectorAll('[data-pp-scene]').length === 2, 20_000, 'the scenes enabled');
    await until(() => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].some((b) => b.getAttribute('aria-label') === 'Reset view'), 30_000, 'drawn');
    expect(apart()).toBe(true);
    await scenes.screen.unmount();
    const pair = await renderIn(t, (
      <Compare caption="Two pictures">
        <Image src={aPng} alt="Magenta" />
        <Image src={bPng} alt="Blue" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the divider');
    const marks = [...document.querySelectorAll<HTMLElement>('figure span')].filter((s) => s.textContent === 'Magenta' || s.textContent === 'Blue');
    expect(marks.length).toBe(2);
    for (const m of marks) expect(getComputedStyle(m).position).toBe('absolute');
    await pair.screen.unmount();
  });
});

describe('charts that stand on one range', () => {
  type Plot = HTMLElement & { _fullLayout: any };
  const bars = (y: number[], name: string) => ({ type: 'bar', name, x: ['a', 'b', 'c'], y });
  const runs = (y: number[], name: string) => ({ type: 'scatter', mode: 'lines', name, x: STEPS, y });
  const plots = () => [...document.querySelectorAll('.js-plotly-plot')] as Plot[];
  const range = (p: Plot, axis: string) => (p._fullLayout[axis].range as number[]).map((v) => Math.round(v * 1000) / 1000);
  const ranges = (axis: string) => plots().map((p) => range(p, axis));
  const one = (axis: string) => ranges(axis).every((r) => JSON.stringify(r) === JSON.stringify(ranges(axis)[0]));

  test('from the first draw: the union of the ranges each takes by itself, a range a file sets among them; the whole, by a double click or Reset view, is that range in all', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const figures = [
      { data: [runs([5, 4, 3.2, 2.8, 2.6, 2.5], 'baseline')], layout: { title: { text: 'A' } } },
      { data: [runs([4, 3.5, 2.5, 2.1, 1.9, 1.8], 'ours')], layout: { title: { text: 'B' } } },
      { data: [runs([5, 3, 2, 1.6, 1.4, 1.3], 'long')], layout: { title: { text: 'C' }, xaxis: { range: [0, 8] } } },
    ];
    const { screen } = await renderIn(t, (
      <Compare caption="Three runs" height="300">
        {figures.map((f, i) => (
          <Chart key={i} src={f as never}>{`Run ${i + 1}`}</Chart>
        ))}
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 3, 20_000, 'the charts');
    await until(() => one('xaxis') && one('yaxis'), 5000, 'one range per axis from the first draw');
    expect(ranges('xaxis')[0]).toEqual([0, 8]);
    // Each alone would take the top of its own data, 5 or 4 and a margin; together they take the highest.
    const [lo, hi] = ranges('yaxis')[0]!;
    expect(hi).toBeGreaterThan(5);
    expect(lo).toBeLessThan(1.3);
    // A zoom moves them all; a double click on one takes all back to the common range.
    const drag = plots()[1]!.querySelector('.nsewdrag') as SVGElement;
    const d = drag.getBoundingClientRect();
    drag.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true, clientX: d.left + d.width * 0.4, clientY: d.top + d.height / 2 }));
    await until(() => ranges('xaxis')[1]![1]! < 7.95, 5000, 'zoomed');
    await new Promise((r) => setTimeout(r, 300));
    expect(ranges('xaxis')).toEqual([ranges('xaxis')[1], ranges('xaxis')[1], ranges('xaxis')[1]]);
    await userEvent.dblClick(drag);
    await until(() => ranges('xaxis').every((r) => r[0] === 0 && r[1] === 8) && ranges('yaxis').every((r) => r[0] === lo && r[1] === hi), 5000, 'back to the common range in all');
    // Moved again, and back by the comparison's Reset view in a phone's window.
    drag.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true, clientX: d.left + d.width * 0.4, clientY: d.top + d.height / 2 }));
    await until(() => ranges('xaxis')[1]![1]! < 7.95, 5000, 'zoomed again');
    await page.viewport(390, 844);
    await until(() => !!document.querySelector('[data-pp-tools] button[aria-label="Reset view"]'), 5000, 'the phone\'s Reset view');
    document.querySelector<HTMLButtonElement>('[data-pp-tools] button[aria-label="Reset view"]')!.click();
    await until(() => ranges('xaxis').every((r) => r[0] === 0 && r[1] === 8) && ranges('yaxis').every((r) => r[0] === lo && r[1] === hi), 5000, 'Reset view: the common range in all');
    await page.viewport(1200, 900);
    await screen.unmount();
  });

  test('with link="false" each keeps its own; bars of the same categories share them; a chart among items of other kinds keeps its own', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const pair = (link?: string) => (
      <Compare caption="Two bar charts" height="260" link={link}>
        <Chart src={{ data: [bars([3, 5, 4], 'A')] } as never}>A</Chart>
        <Chart src={{ data: [bars([2, 4, 3], 'B')] } as never}>B</Chart>
      </Compare>
    );
    const linked = await renderIn(t, pair());
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 2, 20_000, 'the linked bars');
    await until(() => one('yaxis') && ranges('yaxis')[1]![1]! > 5, 5000, 'the lower bars on the higher range');
    expect(one('xaxis')).toBe(true);
    await linked.screen.unmount();
    const free = await renderIn(t, pair('false'));
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 2, 20_000, 'the free bars');
    await new Promise((r) => setTimeout(r, 300));
    expect(ranges('yaxis')[1]![1]!).toBeLessThan(ranges('yaxis')[0]![1]!);
    await free.screen.unmount();
    // Bars of other categories: the value axis is shared, the category axis each one's own.
    const other = await renderIn(t, (
      <Compare caption="Other categories" height="260">
        <Chart src={{ data: [bars([3, 5, 4], 'A')] } as never}>A</Chart>
        <Chart src={{ data: [{ type: 'bar', x: ['d', 'e'], y: [1, 2] }] } as never}>B</Chart>
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 2 && one('yaxis'), 20_000, 'the value axis shared');
    expect(ranges('xaxis')[0]).not.toEqual(ranges('xaxis')[1]);
    await other.screen.unmount();
    // Dates with dates: the union of the two spans of days.
    const days = await renderIn(t, (
      <Compare caption="Two spans of days" height="260">
        <Chart src={{ data: [{ type: 'scatter', mode: 'lines', x: ['2026-01-01', '2026-01-05'], y: [1, 2] }] } as never}>Early</Chart>
        <Chart src={{ data: [{ type: 'scatter', mode: 'lines', x: ['2026-01-03', '2026-01-20'], y: [1, 2] }] } as never}>Late</Chart>
      </Compare>
    ));
    const dateRanges = () => plots().map((p) => (p._fullLayout.xaxis.range as string[]).map((v) => String(v).slice(0, 10)));
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 2 && JSON.stringify(dateRanges()[0]) === JSON.stringify(dateRanges()[1]), 20_000, 'one span of days');
    expect(plots()[0]!._fullLayout.xaxis.type).toBe('date');
    expect(dateRanges()[0]![0]! <= '2026-01-01' && dateRanges()[0]![1]! >= '2026-01-20').toBe(true);
    await days.screen.unmount();
    const mixed = await renderIn(t, (
      <Compare caption="A chart and a picture" height="260">
        <Chart src={{ data: [bars([2, 4, 3], 'B')] } as never}>B</Chart>
        <Image src={aPng} alt="Magenta" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready' && plots().length === 1, 20_000, 'the chart and the picture');
    expect(ranges('yaxis')[0]![1]!).toBeLessThan(5);
    await mixed.screen.unmount();
  });
});

describe('a comparison of scenes', () => {
  test('two splats and a point cloud wait behind one Enable, then draw in one canvas, each framed on its own and turned together', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const canvases = () => document.querySelectorAll('canvas').length;
    await renderIn(t, (
      <Compare caption="Three scenes" height="260">
        <Splat src={splatPly}>30k steps</Splat>
        <Splat src={splatPly}>60k steps</Splat>
        <PointCloud src={cloudPcd}>LiDAR</PointCloud>
      </Compare>
    ), { enable: false });
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the boxes');
    expect(document.querySelectorAll('[data-kind] [data-pp-disabled]').length).toBe(3);
    expect(canvases()).toBe(0);
    const enable = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Enable');
    expect(enable.length).toBe(1);
    expect(enable[0]!.closest('[data-pp-disabled]')?.textContent).toMatch(/3 3D scenes/);
    await userEvent.click(enable[0]!);
    await until(() => !!document.querySelector('canvas[data-pp-group]'), 20_000, 'the group canvas');
    await until(() => ![...document.querySelectorAll('[data-kind] [data-pp-disabled]')].length, 5000, 'the boxes gone');
    expect(canvases()).toBe(1);
    const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].map((b) => b.getAttribute('aria-label'));
    await until(() => tools().includes('Reset view'), 30_000, 'drawn');
    expect(tools()).toEqual(['Reset view', 'Disable', 'Enlarge', 'Fullscreen']);
    // Something is drawn in each cell's part of the one canvas.
    const canvas = document.querySelector('canvas[data-pp-group]') as HTMLCanvasElement;
    const painted = () => {
      const c = canvas.getBoundingClientRect();
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const g = copy.getContext('2d')!;
      g.drawImage(canvas, 0, 0);
      const k = canvas.width / c.width;
      return [...document.querySelectorAll('[data-kind] [data-pp-scene]')].map((cell) => {
        const r = cell.getBoundingClientRect();
        const data = g.getImageData((r.left - c.left) * k, (r.top - c.top) * k, r.width * k, r.height * k).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
        return n;
      });
    };
    await until(() => painted().every((n) => n > 50), 30_000, 'each scene drawn in its cell');
    // The sample splat lies at the origin, the scan elsewhere: each cell frames its own scene, which fills a good part of it.
    expect(canvas.dataset.ppFraming).toBe('own');
    const share = () => {
      const n = painted();
      return [...document.querySelectorAll('[data-kind] [data-pp-scene]')].map((cell, i) => {
        const r = cell.getBoundingClientRect();
        const k = canvas.width / canvas.getBoundingClientRect().width;
        return n[i]! / (r.width * r.height * k * k);
      });
    };
    // (before this framing, the three filled under 1% each: the union of a splat and a scan apart)
    expect(share().every((f) => f > 0.05), `${share()}`).toBe(true);
    // A drag in the first cell turns every camera alike, each about its own scene.
    const first = document.querySelectorAll('[data-kind] [data-pp-scene]')[0]!.parentElement!;
    const before = painted();
    const f = first.getBoundingClientRect();
    await userEvent.dragAndDrop(first, first, {
      sourcePosition: { x: f.width / 2, y: f.height / 2 },
      targetPosition: { x: f.width / 2 + 150, y: f.height / 2 },
    } as any);
    await until(() => {
      const now = painted();
      return now[2] !== before[2] && now[1] !== before[1];
    }, 10_000, 'the other cells turned too');
    // Disable frees the one surface.
    [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].find((b) => b.getAttribute('aria-label') === 'Disable')!.click();
    await until(() => canvases() === 0, 5000, 'the canvas freed');
    expect(document.querySelectorAll('[data-kind] [data-pp-disabled]').length).toBe(3);
  });

  test('two copies of one scene share the place: one framing on the union, in the files\' coordinates, the same view in both', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare caption="One scene twice" height="260">
        <Splat src={splatPly}>30k steps</Splat>
        <Splat src={splatPly}>60k steps</Splat>
      </Compare>
    ), { enable: false });
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the boxes');
    await userEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Enable')!);
    await until(() => !!document.querySelector('canvas[data-pp-group]'), 20_000, 'the group canvas');
    const canvas = document.querySelector('canvas[data-pp-group]') as HTMLCanvasElement;
    await until(() => !!canvas.dataset.ppFraming, 30_000, 'framed');
    expect(canvas.dataset.ppFraming).toBe('shared');
    // Both cells drawn alike, pixel for pixel, before and after a drag in the second.
    const pixels = () => {
      const c = canvas.getBoundingClientRect();
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const g = copy.getContext('2d')!;
      g.drawImage(canvas, 0, 0);
      const k = canvas.width / c.width;
      return [...document.querySelectorAll('[data-kind] [data-pp-scene]')].map((cell) => {
        const r = cell.getBoundingClientRect();
        return [...g.getImageData(Math.round((r.left - c.left) * k), Math.round((r.top - c.top) * k), Math.floor(r.width * k), Math.floor(r.height * k)).data];
      });
    };
    const alike = () => {
      const [a, b] = pixels();
      const lit = a!.filter((v, i) => i % 4 === 3 && v > 0).length;
      let differ = 0;
      for (let i = 3; i < a!.length; i += 4) if ((a![i]! > 0) !== (b![i]! > 0)) differ++;
      return { lit, differ };
    };
    await until(() => alike().lit > 50, 30_000, 'drawn');
    const before = alike();
    expect(before.differ / before.lit).toBeLessThan(0.02);
    const firstBefore = pixels()[0]!;
    const second = document.querySelectorAll('[data-kind] [data-pp-scene]')[1]!.parentElement!;
    const f = second.getBoundingClientRect();
    await userEvent.dragAndDrop(second, second, {
      sourcePosition: { x: f.width / 2, y: f.height / 2 },
      targetPosition: { x: f.width / 2 - 120, y: f.height / 2 + 40 },
    } as any);
    await new Promise((r) => setTimeout(r, 300));
    const after = alike();
    expect(after.lit).toBeGreaterThan(50);
    expect(after.differ / after.lit).toBeLessThan(0.02);
    // the first cell turned with the second
    const firstAfter = pixels()[0]!;
    expect(firstAfter.filter((v, i) => Math.abs(v - firstBefore[i]!) > 8).length).toBeGreaterThan(50);
  });

  test('twenty scenes, more than the sixteen WebGL contexts a browser keeps, all draw in the one canvas', async () => {
    await page.viewport(1200, 900);
    const t = makeHost({ auto: true });
    const names = Array.from({ length: 20 }, (_, i) => `Scene ${i + 1}`);
    await renderIn(t, (
      <Compare caption="Twenty scenes" height="160" columns="5">
        {names.map((n, i) => (i % 2 ? <PointCloud key={n} src={cloudPcd}>{n}</PointCloud> : <Splat key={n} src={splatPly}>{n}</Splat>))}
      </Compare>
    ), { enable: false });
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the boxes');
    const enable = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Enable');
    expect(enable.length).toBe(1);
    expect(enable[0]!.closest('[data-pp-disabled]')?.textContent).toMatch(/20 3D scenes/);
    await userEvent.click(enable[0]!);
    const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')].map((b) => b.getAttribute('aria-label'));
    await until(() => !!document.querySelector('canvas[data-pp-group]'), 30_000, 'the group canvas');
    await until(() => tools().includes('Reset view'), 60_000, 'drawn');
    expect(document.querySelectorAll('canvas').length).toBe(1);
    const canvas = document.querySelector('canvas[data-pp-group]') as HTMLCanvasElement;
    const gl = canvas.getContext('webgl2')!;
    expect(gl.isContextLost()).toBe(false);
    // Each of the twenty cells has something drawn in its part of the canvas (the frame scrolls: those shown).
    const c = canvas.getBoundingClientRect();
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const g = copy.getContext('2d')!;
    const k = canvas.width / c.width;
    const painted = () => {
      g.clearRect(0, 0, copy.width, copy.height);
      g.drawImage(canvas, 0, 0);
      return [...document.querySelectorAll('[data-kind] [data-pp-scene]')].flatMap((cell) => {
        const r = cell.getBoundingClientRect();
        if (r.top < c.top || r.bottom > c.bottom) return [];
        const data = g.getImageData((r.left - c.left) * k, (r.top - c.top) * k, r.width * k, r.height * k).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
        return [n];
      });
    };
    await until(() => { const p = painted(); return p.length >= 10 && p.every((n) => n > 20); }, 30_000, 'each scene shown drawn');
  });
});
