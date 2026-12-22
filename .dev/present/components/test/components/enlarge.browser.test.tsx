// A figure enlarged over the page (master: "when I click the image, it will be enlarge and I can
// focus on any points"; on a chart: "enlarge and focus conveniently, not like this only choose the
// region. it should support the move, show value"): the picture and the SVG open on a click into a
// dialog where the wheel, a drag, a double click and the keys zoom and move, with the zoom and the
// pixel under the pointer said; the chart moves under a drag, shows the values under the pointer,
// has its zoom tools and opens enlarged too.
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Chart } from '../../src/components/Chart';
import { Image } from '../../src/components/Image';
import { Svg } from '../../src/components/Svg';
import { area, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import chartJson from './fixtures/chart.json?url';
import figureSvg from './fixtures/figure.svg?url';

const realFetch = globalThis.fetch;
const dialog = () => document.querySelector('dialog[open]') as HTMLDialogElement | null;
const port = () => dialog()?.querySelector('[aria-roledescription="zoomable picture"]') as HTMLElement | null;
const shown = () => !!port()?.hasAttribute('data-pp-shown');
const zoom = () => Number(dialog()?.querySelector('[data-pp-zoom]')?.textContent?.replace('%', ''));
const layer = () => port()?.firstElementChild as HTMLElement | null;
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
});

async function openPicture() {
  await page.viewport(1200, 800);
  const t = makeHost();
  await renderIn(t, <p>Words before. <Image src={aPng} alt="the magenta box" title="The sample picture" /> Words after.</p>);
  const button = await (async () => {
    await until(() => !!document.querySelector('button[aria-label^="Enlarge the picture"]'), 5000, 'the picture');
    return document.querySelector('button[aria-label^="Enlarge the picture"]') as HTMLButtonElement;
  })();
  return button;
}

describe('the picture enlarged', () => {
  test('a click opens it over the page, as large as the window allows; the wheel zooms at the pointer; Escape closes and the focus comes back', async () => {
    const button = await openPicture();
    expect(button.getAttribute('aria-label')).toBe('Enlarge the picture: the magenta box');
    expect(getComputedStyle(button).cursor).toBe('zoom-in');
    await userEvent.click(button);
    await until(() => !!dialog() && shown(), 5000, 'the dialog');
    expect(dialog()!.getAttribute('aria-label')).toBe('The sample picture');
    expect(document.activeElement).toBe(port());
    // a.png is 320 × 180: fitted to a window of 1200 × 800 it is drawn larger than its own pixels.
    const fit = zoom();
    expect(fit).toBeGreaterThan(250);
    expect(document.documentElement.style.overflow).toBe('hidden');
    // The wheel zooms in about the pointer: the point under it stays put.
    const r = port()!.getBoundingClientRect();
    const at = { clientX: r.left + r.width * 0.3, clientY: r.top + r.height * 0.4 };
    const before = layer()!.getBoundingClientRect();
    const fx = (at.clientX - before.left) / before.width;
    port()!.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true, ...at }));
    await until(() => zoom() > fit * 1.3, 2000, 'zoomed in');
    const after = layer()!.getBoundingClientRect();
    expect(Math.abs((at.clientX - after.left) / after.width - fx)).toBeLessThan(0.01);
    // Past 1:1 the pixels are sharp.
    expect(getComputedStyle(layer()!).imageRendering).toBe('pixelated');
    // The pixel under the pointer, in the picture's own pixels.
    port()!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...at }));
    await until(() => /^x \d+, y \d+$/.test(dialog()!.querySelector('[data-pp-pixel]')!.textContent ?? ''), 2000, 'the pixel');
    const [, x, y] = /^x (\d+), y (\d+)$/.exec(dialog()!.querySelector('[data-pp-pixel]')!.textContent!)!.map(Number);
    expect(Math.abs(x! - Math.floor(fx * 320))).toBeLessThanOrEqual(1);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThan(180);
    await userEvent.keyboard('{Escape}');
    await until(() => !dialog(), 2000, 'the dialog closed');
    expect(document.activeElement).toBe(button);
    expect(document.documentElement.style.overflow).toBe('');
  });

  test('the keys zoom and move without a mouse; a double click flips between the whole and a close view; a drag moves it', async () => {
    const button = await openPicture();
    button.focus();
    await userEvent.keyboard('{Enter}');
    await until(() => !!dialog() && shown(), 5000, 'the dialog');
    const fit = zoom();
    press(port()!, '+');
    await until(() => zoom() > fit, 2000, '+');
    press(port()!, '1');
    await until(() => zoom() === 100, 2000, '1:1');
    press(port()!, '0');
    await until(() => zoom() === fit, 2000, 'fit');
    // A double click at a point: four times the fit for a picture smaller than the window, then back.
    const r = port()!.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2 + 40, clientY: r.top + r.height / 2 };
    port()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, ...at }));
    await until(() => Math.abs(zoom() - fit * 4) <= 4, 2000, `the close view (${zoom()}% from ${fit}%)`);
    // The arrows move it; a drag moves it.
    const x0 = layer()!.getBoundingClientRect().left;
    press(port()!, 'ArrowRight');
    await until(() => layer()!.getBoundingClientRect().left < x0 - 5, 2000, 'moved by the arrow');
    const x1 = layer()!.getBoundingClientRect().left;
    const p = { bubbles: true, pointerId: 7, button: 0, isPrimary: true };
    port()!.dispatchEvent(new PointerEvent('pointerdown', { ...p, ...at }));
    port()!.dispatchEvent(new PointerEvent('pointermove', { ...p, clientX: at.clientX + 60, clientY: at.clientY }));
    port()!.dispatchEvent(new PointerEvent('pointerup', { ...p, clientX: at.clientX + 60, clientY: at.clientY }));
    await until(() => Math.abs(layer()!.getBoundingClientRect().left - (x1 + 60)) < 2, 2000, 'moved by the drag');
    expect(dialog()).not.toBeNull();
    port()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, ...at }));
    await until(() => zoom() === fit, 2000, 'back to the whole');
    // The Close button closes too.
    await userEvent.click(dialog()!.querySelector('button[aria-label="Close (Esc)"]')!);
    await until(() => !dialog(), 2000, 'closed');
  });

  test('a click that ends a selection of words, or a drag, does not open it', async () => {
    const button = await openPicture();
    const caption = document.querySelector('[role="figure"]')!;
    // Words selected, then the button released over: no dialog.
    const words = caption.parentElement!.firstChild!;
    const range = document.createRange();
    range.setStart(words, 0);
    range.setEnd(words, 5);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
    const b = button.getBoundingClientRect();
    const mid = { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 };
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, button: 0, ...mid }));
    await new Promise((r) => setTimeout(r, 100));
    expect(dialog()).toBeNull();
    getSelection()!.removeAllRanges();
    // A press here and a release far away is a drag.
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: mid.clientX - 60, clientY: mid.clientY }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, button: 0, ...mid }));
    await new Promise((r) => setTimeout(r, 100));
    expect(dialog()).toBeNull();
    // A plain click opens it.
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ...mid }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, button: 0, ...mid }));
    await until(() => !!dialog(), 2000, 'opened');
  });

  test('no button while exporting: the picture is a picture', async () => {
    const t = makeHost({ exporting: true });
    await renderIn(t, <p><Image src={aPng} alt="a" /></p>);
    await until(() => !!document.querySelector('[role="figure"] img'), 5000, 'the image');
    expect(document.querySelector('[role="figure"] button')).toBeNull();
  });

  test('an SVG opens as a copy of its drawing, in the theme, its readout in its own units', async () => {
    await page.viewport(1200, 800);
    const t = makeHost({ theme: 'dark' });
    await renderIn(t, <Svg src={figureSvg} caption="An arrow" />);
    await until(() => !!document.querySelector('[data-pp-opens] svg'), 5000, 'the SVG');
    const drawing = document.querySelector('[data-pp-opens]') as HTMLElement;
    expect(drawing.getAttribute('role')).toBe('button');
    expect(drawing.getAttribute('aria-label')).toBe('Enlarge the drawing: An arrow');
    await userEvent.click(drawing);
    await until(() => !!dialog()?.querySelector('svg') && shown(), 5000, 'the dialog');
    expect(dialog()!.dataset.theme).toBe('dark');
    // Its ids are its own: no id of the copy is one of the page's drawing.
    const inPage = new Set([...drawing.querySelectorAll('[id]')].map((e) => e.id));
    for (const e of dialog()!.querySelectorAll('[id]')) expect(inPage.has(e.id)).toBe(false);
    await userEvent.keyboard('{Escape}');
    await until(() => !dialog(), 2000, 'closed');
    expect(document.activeElement).toBe(drawing);
  });
});

describe('the chart', () => {
  const ready = async (src: unknown = chartJson) => {
    await page.viewport(1200, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={src as string} height="400" caption="Two series" />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    return document.querySelector('.js-plotly-plot') as HTMLElement & { _fullLayout: any };
  };

  test('a drag moves it; the hover reads every series at one x; its tools zoom in, out, to the whole and by a region', async () => {
    const plot = await ready();
    expect(plot._fullLayout.dragmode).toBe('pan');
    expect(plot._fullLayout.hovermode).toBe('x unified');
    const names = [...document.querySelectorAll('[data-pp-tools] button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Zoom in', 'Zoom out', 'Show the whole (double click)', 'Select a region to zoom', 'Enlarge', 'Fullscreen']);
    const span = () => plot._fullLayout.xaxis.range[1] - plot._fullLayout.xaxis.range[0];
    const whole = [...plot._fullLayout.xaxis.range];
    // A drag moves the plot: the range shifts, its span stays.
    const drag = plot.querySelector('.nsewdrag') as SVGElement;
    const box = drag.getBoundingClientRect();
    await userEvent.dragAndDrop(drag, drag, {
      force: true,
      sourcePosition: { x: box.width * 0.6, y: box.height / 2 },
      targetPosition: { x: box.width * 0.3, y: box.height / 2 },
    } as any);
    await until(() => plot._fullLayout.xaxis.range[0] > whole[0] + 0.1, 5000, 'the plot moved');
    expect(span()).toBeCloseTo(whole[1] - whole[0], 5);
    // The hover shows the values of both series at that x, in one label.
    const bar = plot.querySelectorAll('.trace.bars')[0]!.querySelectorAll('.point')[1] as SVGElement;
    const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')];
    await userEvent.click(tools()[2]!);
    await until(() => Math.abs(plot._fullLayout.xaxis.range[0] - whole[0]) < 1e-6, 5000, 'the whole');
    const b = bar.getBoundingClientRect();
    const d = drag.getBoundingClientRect();
    await userEvent.hover(drag, { position: { x: b.left + b.width / 2 - d.left, y: b.top + b.height / 2 - d.top } } as any);
    await until(() => /baseline/.test(plot.querySelector('.hoverlayer')?.textContent ?? ''), 5000, 'the hover label');
    const label = plot.querySelector('.hoverlayer')!.textContent!;
    expect(label).toMatch(/baseline\s*:\s*5/);
    expect(label).toMatch(/ours\s*:\s*3/);
    // Zoom in halves the span; zoom out doubles it back.
    const s0 = span();
    await userEvent.click(tools()[0]!);
    await until(() => Math.abs(span() - s0 / 2) < 1e-6, 5000, 'zoomed in');
    await userEvent.click(tools()[1]!);
    await until(() => Math.abs(span() - s0) < 1e-6, 5000, 'zoomed out');
    // The region switch: the drag draws a region again, until switched off.
    await userEvent.click(tools()[3]!);
    await until(() => plot._fullLayout.dragmode === 'zoom', 5000, 'the region mode');
    expect(tools()[3]!.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(tools()[3]!);
    await until(() => plot._fullLayout.dragmode === 'pan', 5000, 'the move mode');
  });

  test('Show the whole goes back to the ranges of the figure, after a move or a zoom, even where it names its axes', async () => {
    const plot = await ready({
      data: [
        { type: 'scatter', mode: 'lines', name: 'a', x: [0, 1, 2, 3], y: [3, 2, 1.5, 1.2] },
        { type: 'scatter', mode: 'lines', name: 'b', x: [0, 1, 2, 3], y: [2.5, 1.8, 1.2, 1] },
      ],
      layout: { xaxis: { title: { text: 'step' } }, yaxis: { title: { text: 'loss' }, range: [0, 4] } },
    });
    expect(plot._fullLayout.hovermode).toBe('x unified');
    const whole = [...plot._fullLayout.xaxis.range];
    const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')];
    tools()[0]!.click();
    await until(() => plot._fullLayout.xaxis.range[0] > whole[0] + 0.1, 5000, 'zoomed in');
    expect(plot._fullLayout.yaxis.range[1]).toBeLessThan(4);
    tools()[2]!.click();
    await until(() => Math.abs(plot._fullLayout.xaxis.range[0] - whole[0]) < 1e-9, 5000, 'the whole');
    expect([...plot._fullLayout.yaxis.range]).toEqual([0, 4]);
  });

  test('a figure that sets its own drag and hover keeps them', async () => {
    const figure = await (await realFetch(chartJson)).json();
    const plot = await ready({ ...figure, layout: { ...figure.layout, dragmode: 'select', hovermode: 'closest' } });
    expect(plot._fullLayout.dragmode).toBe('select');
    expect(plot._fullLayout.hovermode).toBe('closest');
  });

  test('a 3D chart keeps Plotly\'s own drag and has Enlarge alone', async () => {
    const plot = await ready({ data: [{ type: 'scatter3d', mode: 'markers', x: [0, 1], y: [0, 1], z: [0, 1] }] });
    const names = [...document.querySelectorAll('[data-pp-tools] button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Enlarge', 'Fullscreen']);
    expect(plot._fullLayout.scene.dragmode).not.toBe('pan');
  });

  test('Enlarge draws the same chart over the page at the same ranges, with the same tools; Escape closes it', async () => {
    const plot = await ready();
    const tools = () => [...document.querySelectorAll<HTMLButtonElement>('[data-pp-tools] button')];
    await userEvent.click(tools()[0]!);
    await until(() => plot._fullLayout.xaxis.range[1] - plot._fullLayout.xaxis.range[0] < 2, 5000, 'zoomed in');
    const range = [...plot._fullLayout.xaxis.range];
    await userEvent.click(tools()[4]!);
    await until(() => !!dialog()?.querySelector('.js-plotly-plot .nsewdrag'), 10_000, 'the enlarged chart');
    const big = dialog()!.querySelector('.js-plotly-plot') as HTMLElement & { _fullLayout: any };
    await until(() => Math.abs(big._fullLayout.xaxis.range[0] - range[0]) < 1e-6, 5000, 'the same range');
    expect(big.getBoundingClientRect().width).toBeGreaterThan(1000);
    expect(big._fullLayout.dragmode).toBe('pan');
    const names = [...dialog()!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Zoom in', 'Zoom out', 'Show the whole (double click)', 'Select a region to zoom', 'Close (Esc)']);
    // The drag moves the enlarged chart too, though the page behind is inert.
    const drag = big.querySelector('.nsewdrag') as SVGElement;
    const box = drag.getBoundingClientRect();
    await userEvent.dragAndDrop(drag, drag, {
      force: true,
      sourcePosition: { x: box.width * 0.6, y: box.height / 2 },
      targetPosition: { x: box.width * 0.3, y: box.height / 2 },
    } as any);
    await until(() => big._fullLayout.xaxis.range[0] > range[0] + 0.05, 5000, 'the enlarged chart moved');
    await userEvent.keyboard('{Escape}');
    await until(() => !dialog(), 2000, 'closed');
    expect(document.activeElement).toBe(tools()[4]);
  });
});
