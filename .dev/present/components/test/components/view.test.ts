// The maths of a picture looked at closely (view.ts) and of a chart's drag, hover and zoom
// (chart-view.ts).
import { describe, expect, test } from 'vitest';
import { chartBehaviour, commonRanges, wholeRanges, zoomRange, type AxisSpan } from '../../src/components/chart-view';
import {
  actualAt,
  clampView,
  fitScale,
  fitView,
  flipAt,
  MAX_SCALE,
  panBy,
  percent,
  pixelAt,
  scaleBounds,
  sharp,
  wheelFactor,
  zoomAt,
} from '../../src/components/view';
import { svgSize } from '../../src/components/Zoomable';

const small = { w: 320, h: 180 };
const large = { w: 4000, h: 3000 };
const port = { w: 1200, h: 800 };

describe('a picture looked at closely', () => {
  test('fits its box as large as the box allows, a small picture blown up, centred', () => {
    expect(fitScale(small, port)).toBeCloseTo(1200 / 320);
    expect(fitScale(large, port)).toBeCloseTo(800 / 3000);
    const v = fitView(small, port);
    expect(v.x).toBeCloseTo(0);
    expect(v.y).toBeCloseTo((800 - 180 * v.s) / 2);
    expect(percent(v)).toBe(375);
  });

  test('zooms about a point, which stays under it', () => {
    const v = fitView(large, port);
    const at = { x: 300, y: 200 };
    const before = { x: (at.x - v.x) / v.s, y: (at.y - v.y) / v.s };
    const z = zoomAt(v, 3, large, port, at);
    expect(z.s).toBeCloseTo(v.s * 3);
    expect((at.x - z.x) / z.s).toBeCloseTo(before.x);
    expect((at.y - z.y) / z.s).toBeCloseTo(before.y);
  });

  test('goes in well past the picture\'s own pixels, out to half the fit, never beyond', () => {
    expect(scaleBounds(large, port).max).toBe(MAX_SCALE);
    expect(scaleBounds(small, port).max).toBe(MAX_SCALE);
    expect(scaleBounds({ w: 4, h: 4 }, port).max).toBe(800);
    expect(zoomAt(fitView(large, port), 1e6, large, port).s).toBe(MAX_SCALE);
    expect(zoomAt(fitView(large, port), 1e-6, large, port).s).toBeCloseTo(fitScale(large, port) / 2);
  });

  test('moves, but never leaves an empty edge where the picture is larger than the box, and centres it where smaller', () => {
    const v = actualAt(fitView(large, port), large, port);
    expect(v.s).toBe(1);
    const left = panBy(v, 1e5, 0, large, port);
    expect(left.x).toBe(0);
    const right = panBy(v, -1e5, 0, large, port);
    expect(right.x).toBe(1200 - 4000);
    const fitted = fitView(large, port);
    expect(panBy(fitted, 0, 500, large, port).y).toBeCloseTo(fitted.y);
    expect(clampView({ s: 1, x: 999, y: -999 }, small, port)).toEqual({ s: 1, x: (1200 - 320) / 2, y: (800 - 180) / 2 });
  });

  test('a double click: from the whole to 1:1 at the point (four times the fit for a small picture), and back', () => {
    const v = fitView(large, port);
    const close = flipAt(v, large, port, { x: 100, y: 100 });
    expect(close.s).toBe(1);
    expect(flipAt(close, large, port, { x: 100, y: 100 })).toEqual(v);
    expect(flipAt(fitView(small, port), small, port, { x: 600, y: 400 }).s).toBeCloseTo(fitScale(small, port) * 4);
  });

  test('names the pixel under a point in the picture\'s own pixels, and none off it', () => {
    const v = { s: 10, x: 50, y: 20 };
    expect(pixelAt(v, small, { x: 50, y: 20 })).toEqual({ x: 0, y: 0 });
    expect(pixelAt(v, small, { x: 59.9, y: 29.9 })).toEqual({ x: 0, y: 0 });
    expect(pixelAt(v, small, { x: 60, y: 30 })).toEqual({ x: 1, y: 1 });
    expect(pixelAt(v, small, { x: 49, y: 30 })).toBeNull();
    expect(pixelAt(v, small, { x: 50 + 3200, y: 30 })).toBeNull();
  });

  test('sharp pixels only past 1:1; the wheel zooms in on a turn up, by lines and pages more, at most twice', () => {
    expect(sharp({ s: 1, x: 0, y: 0 })).toBe(false);
    expect(sharp({ s: 1.01, x: 0, y: 0 })).toBe(true);
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    expect(wheelFactor(-3, 1)).toBeGreaterThan(wheelFactor(-3, 0));
    expect(wheelFactor(-1e5)).toBe(2);
    expect(wheelFactor(1e5)).toBe(0.5);
  });

  test('an SVG\'s size is its viewBox, else its width and height, else 300 × 150', () => {
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 5 200 100" width="20">')).toEqual({ size: { w: 200, h: 100 }, origin: { x: -10, y: 5 } });
    expect(svgSize('<svg width="64px" height="32">')).toEqual({ size: { w: 64, h: 32 }, origin: { x: 0, y: 0 } });
    expect(svgSize('<svg width="50%">')).toEqual({ size: { w: 300, h: 150 }, origin: { x: 0, y: 0 } });
  });
});

describe('how a chart is looked at', () => {
  test('lines and bars over one x move under a drag and are read together at one x', () => {
    const b = chartBehaviour([{ type: 'bar', x: [1] }, { type: 'scatter', mode: 'lines+markers' }, { x: [1] }]);
    expect(b).toEqual({ cartesian: true, layout: { dragmode: 'pan', hovermode: 'x unified' }, drag: 'pan' });
  });

  test('a scatter of markers, two x axes, a heatmap or bars lying and standing: the nearest point', () => {
    expect(chartBehaviour([{ type: 'scatter', mode: 'markers' }]).layout.hovermode).toBe('closest');
    expect(chartBehaviour([{ type: 'scatter' }, { type: 'scatter', xaxis: 'x2' }]).layout.hovermode).toBe('closest');
    expect(chartBehaviour([{ type: 'heatmap' }]).layout.hovermode).toBe('closest');
    expect(chartBehaviour([{ type: 'bar', orientation: 'h' }, { type: 'bar' }]).layout.hovermode).toBe('closest');
    expect(chartBehaviour([{ type: 'bar', orientation: 'h' }, { type: 'bar', orientation: 'h' }]).layout.hovermode).toBe('y unified');
  });

  test('a figure\'s own drag and hover are kept', () => {
    const b = chartBehaviour([{ type: 'bar' }], { dragmode: 'select', hovermode: false });
    expect(b.layout).toEqual({});
    expect(b.drag).toBe('select');
  });

  test('3D, a map, a pie, a polar plot, a mix with them, or nothing: Plotly\'s own behaviour', () => {
    for (const data of [[{ type: 'scatter3d' }], [{ type: 'scattergeo' }], [{ type: 'pie' }], [{ type: 'scatterpolar' }], [{ type: 'bar' }, { type: 'pie' }], []]) {
      expect(chartBehaviour(data)).toEqual({ cartesian: false, layout: {}, drag: undefined });
    }
  });

  test('a zoom halves or doubles a range about its middle', () => {
    expect(zoomRange([0, 10], 0.5)).toEqual([2.5, 7.5]);
    expect(zoomRange([2.5, 7.5], 2)).toEqual([0, 10]);
  });

  test('the whole is the figure\'s own range where it gives one, else ranged anew from the data', () => {
    expect(wholeRanges(['xaxis', 'yaxis', 'yaxis2'], { xaxis: { range: [0, 5] }, yaxis2: { autorange: 'reversed' } })).toEqual({
      'xaxis.range': [0, 5],
      'yaxis.autorange': true,
      'yaxis2.autorange': 'reversed',
    });
  });

  const axis = (name: string, type: string, lo: number, hi: number, more: Partial<AxisSpan> = {}): AxisSpan => ({ name, type, lo, hi, reversed: false, ...more });

  test('linked charts stand on one range per axis: the union of the ranges each takes by itself, each one\'s direction kept', () => {
    const common = commonRanges([
      [axis('xaxis', 'linear', 0, 5), axis('yaxis', 'linear', 0, 5.2)],
      [axis('xaxis', 'linear', 0, 5), axis('yaxis', 'linear', 0.5, 4.2)],
      [axis('xaxis', 'linear', -1, 4), axis('yaxis', 'linear', 0, 5.2, { reversed: true })],
    ]);
    expect(common).toEqual([
      { 'xaxis.range': [-1, 5], 'yaxis.range': [0, 5.2] },
      { 'xaxis.range': [-1, 5], 'yaxis.range': [0, 5.2] },
      { 'xaxis.range': [-1, 5], 'yaxis.range': [5.2, 0] },
    ]);
  });

  test('dates with dates and logs with logs; axes of two kinds, categories that differ, or an axis of one chart alone stay each chart\'s own', () => {
    const day = 86_400_000;
    expect(commonRanges([[axis('xaxis', 'date', 0, 2 * day)], [axis('xaxis', 'date', day, 5 * day)]])).toEqual([{ 'xaxis.range': [0, 5 * day] }, { 'xaxis.range': [0, 5 * day] }]);
    expect(commonRanges([[axis('yaxis', 'log', 0, 2)], [axis('yaxis', 'log', -1, 1)]])).toEqual([{ 'yaxis.range': [-1, 2] }, { 'yaxis.range': [-1, 2] }]);
    expect(commonRanges([[axis('xaxis', 'linear', 0, 5)], [axis('xaxis', 'date', 0, 5)]])).toEqual([{}, {}]);
    expect(commonRanges([[axis('yaxis', 'linear', 0, 5)], [axis('yaxis', 'log', 0, 1)]])).toEqual([{}, {}]);
    const cats = (c: string[]) => axis('xaxis', 'category', -0.5, c.length - 0.5, { categories: c });
    expect(commonRanges([[cats(['a', 'b', 'c'])], [cats(['a', 'b', 'c'])]])).toEqual([{ 'xaxis.range': [-0.5, 2.5] }, { 'xaxis.range': [-0.5, 2.5] }]);
    expect(commonRanges([[cats(['a', 'b', 'c'])], [cats(['a', 'b'])]])).toEqual([{}, {}]);
    expect(commonRanges([[axis('xaxis', 'multicategory', 0, 3)], [axis('xaxis', 'multicategory', 0, 4)]])).toEqual([{}, {}]);
    expect(commonRanges([[axis('yaxis2', 'linear', 0, 3)], [axis('yaxis', 'linear', 0, 4)]])).toEqual([{}, {}]);
    expect(commonRanges([[axis('yaxis', 'linear', 0, Number.NaN)], [axis('yaxis', 'linear', 0, 4)]])).toEqual([{}, {}]);
  });
});
