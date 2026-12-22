/**
 * How a chart is looked at: which charts move under a drag and show the values of all series at
 * one x, and the ranges its zoom buttons set. Pure, so it is tested in Node; Chart.tsx applies it.
 */

/** A trace as a figure file holds it: only what is read here. */
interface Trace {
  type?: string;
  mode?: string;
  orientation?: string;
  xaxis?: string;
  yaxis?: string;
}

/** The trace types drawn on plain x and y axes: a drag moves them, the wheel zooms them. */
const CARTESIAN = new Set([
  'scatter',
  'scattergl',
  'bar',
  'histogram',
  'box',
  'violin',
  'heatmap',
  'heatmapgl',
  'contour',
  'histogram2d',
  'histogram2dcontour',
  'waterfall',
  'funnel',
  'candlestick',
  'ohlc',
  'image',
]);

/** The trace types whose points stand over shared positions of one axis: their values are read together at one x. */
const SHARED = new Set(['scatter', 'scattergl', 'bar', 'histogram', 'waterfall', 'candlestick', 'ohlc']);

/** What Chart sets on a figure, and whether it gives the chart its zoom buttons. */
export interface ChartBehaviour {
  /**
   * True when every trace is drawn on plain x and y axes: a drag moves, the zoom buttons and
   * "Select a region to zoom" are offered. False for a 3D scene, a map, a pie, a polar or
   * ternary plot and the like, which keep Plotly's own behaviour.
   */
  cartesian: boolean;
  /** The layout keys Chart sets where the figure sets none: `dragmode`, `hovermode`. */
  layout: Record<string, unknown>;
  /** The drag's mode when "Select a region to zoom" is off: the figure's own, else `pan`. */
  drag: unknown;
}

/**
 * Returns what a chart's drag and hover do.
 *
 * @param data - The figure's traces.
 * @param layout - The figure's layout: a `dragmode` or `hovermode` of its own is kept.
 * @returns For a cartesian chart: `dragmode: 'pan'`, and `hovermode` `x unified` when its traces
 *   share one x axis and stand over shared positions (lines, bars; a scatter of markers alone does
 *   not), `y unified` for horizontal bars sharing one y axis, else `closest`. For any other chart,
 *   nothing.
 */
export function chartBehaviour(data: readonly unknown[], layout: Record<string, unknown> = {}): ChartBehaviour {
  const traces = data.filter((t): t is Trace => !!t && typeof t === 'object');
  const typeOf = (t: Trace) => t.type ?? 'scatter';
  const cartesian = traces.length > 0 && traces.every((t) => CARTESIAN.has(typeOf(t)));
  if (!cartesian) return { cartesian, layout: {}, drag: layout.dragmode };
  const set: Record<string, unknown> = {};
  if (layout.dragmode === undefined) set.dragmode = 'pan';
  if (layout.hovermode === undefined) set.hovermode = hoverOf(traces);
  return { cartesian, layout: set, drag: layout.dragmode ?? 'pan' };
}

function hoverOf(traces: Trace[]): string {
  const shared = traces.every((t) => {
    const type = t.type ?? 'scatter';
    if (!SHARED.has(type)) return false;
    // A scatter is lines unless it says markers (or text) alone.
    return !(type === 'scatter' || type === 'scattergl') || t.mode === undefined || t.mode.includes('lines');
  });
  if (!shared) return 'closest';
  const flat = traces.every((t) => t.orientation === 'h');
  if (flat) return new Set(traces.map((t) => t.yaxis ?? 'y')).size === 1 ? 'y unified' : 'closest';
  if (traces.some((t) => t.orientation === 'h')) return 'closest';
  return new Set(traces.map((t) => t.xaxis ?? 'x')).size === 1 ? 'x unified' : 'closest';
}

/**
 * A range zoomed about its middle: `factor` below 1 zooms in (half the span at 0.5), above 1 out.
 *
 * @param range - The axis's range, in its linear units (Plotly's `r2l`: a log axis in powers of ten, a date in ms).
 */
export function zoomRange(range: readonly [number, number], factor: number): [number, number] {
  const mid = (range[0] + range[1]) / 2;
  const half = ((range[1] - range[0]) / 2) * factor;
  return [mid - half, mid + half];
}

/**
 * The layout keys that bring a chart's axes back to the whole: an axis whose figure gives a range
 * gets it back, any other is ranged anew from its data (its `autorange`, `reversed` kept).
 *
 * @param names - The axes' layout names (`xaxis`, `yaxis2`).
 * @param layout - The figure's own layout.
 */
export function wholeRanges(names: readonly string[], layout: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const own = (layout[name] ?? {}) as { range?: unknown[]; autorange?: unknown };
    if (Array.isArray(own.range) && own.autorange !== true && own.autorange !== 'reversed') {
      out[`${name}.range`] = [...own.range];
    } else {
      out[`${name}.autorange`] = own.autorange ?? true;
    }
  }
  return out;
}

/** One axis of a drawn chart: its layout name, its kind and its range in linear units (Plotly's `r2l`). */
export interface AxisSpan {
  /** `xaxis`, `yaxis2`. */
  name: string;
  /** Plotly's axis type: `linear`, `log`, `date`, `category`, `multicategory`. */
  type: string;
  lo: number;
  hi: number;
  /** Drawn from high to low. */
  reversed: boolean;
  /** A category axis's categories, in order. */
  categories?: readonly string[];
}

/** The kinds of axis whose ranges are joined: numbers on a linear scale, on a log scale, dates; categories only alike. */
const JOINED = new Set(['linear', 'log', 'date', 'category']);

/**
 * The one range per axis that linked charts stand on: for each axis name, the union of the ranges each chart takes
 * by itself (its file's own, else ranged from its data), when the charts that have that axis have it of one kind (a
 * linear one with linear ones, log with log, dates with dates; a category axis only when every one holds the same
 * categories in the same order). An axis of mixed kinds, a multicategory axis, or one that a single chart has, is left
 * as each chart has it.
 *
 * @param charts - Each chart's axes as it drew them by itself, in the comparison's order.
 * @returns For each chart, the layout keys that set it on the common ranges (`xaxis.range`), each chart's own
 *   direction kept (a reversed axis stays reversed); an empty object where nothing is joined.
 */
export function commonRanges(charts: readonly (readonly AxisSpan[])[]): Record<string, [number, number]>[] {
  const out = charts.map((): Record<string, [number, number]> => ({}));
  const names = [...new Set(charts.flatMap((axes) => axes.map((a) => a.name)))];
  for (const name of names) {
    const having = charts.flatMap((axes, i) => {
      const axis = axes.find((a) => a.name === name);
      return axis ? [{ i, axis }] : [];
    });
    if (having.length < 2) continue;
    const kind = having[0]!.axis.type;
    if (!JOINED.has(kind) || having.some(({ axis }) => axis.type !== kind)) continue;
    if (!having.every(({ axis }) => Number.isFinite(axis.lo) && Number.isFinite(axis.hi))) continue;
    if (kind === 'category') {
      const first = JSON.stringify(having[0]!.axis.categories ?? []);
      if (having.some(({ axis }) => JSON.stringify(axis.categories ?? []) !== first)) continue;
    }
    const lo = Math.min(...having.map(({ axis }) => axis.lo));
    const hi = Math.max(...having.map(({ axis }) => axis.hi));
    for (const { i, axis } of having) out[i]![`${name}.range`] = axis.reversed ? [hi, lo] : [lo, hi];
  }
  return out;
}
