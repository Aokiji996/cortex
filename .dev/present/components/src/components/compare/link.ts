/**
 * The charts of a comparison, linked: a move or a zoom of one sets the same ranges on the others,
 * and the pointer over one shows the values of every chart at the same x. A double click on one,
 * which Plotly answers by going back to that chart's own ranges, takes all of them back to the
 * ranges they share (`PlotView.setWhole`, the comparison's common ranges) where they have them.
 *
 * Browser-only; works on the plots Plot drew (PlotView), through Plotly's own events.
 */
import type { PlotlyApi, PlotView } from '../Chart';

/** A plot element as Plotly makes it: an event emitter. */
interface Emitter {
  on(event: string, listener: (e: any) => void): void;
  removeListener(event: string, listener: (e: any) => void): void;
}

/**
 * The ranges a `plotly_relayout` event sets, as layout keys another chart takes: every axis's
 * `range`, its ends and `autorange` (a double click back to the whole). Nothing else is shared:
 * a chart's drag mode or title stays its own.
 */
export function sharedRanges(update: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(update)) {
    if (/^[xy]axis\d*\.(range(\[[01]\])?|autorange)$/.test(key)) out[key] = value;
  }
  return out;
}

/**
 * Links the charts.
 *
 * @param plotly - Plotly.
 * @param views - The drawn charts, in order.
 * @returns What unlinks them.
 */
export function linkCharts(plotly: PlotlyApi, views: readonly PlotView[]): () => void {
  // The charts a range is being set on by the link: their own relayout is not passed on again.
  const setting = new Set<HTMLElement>();
  // The charts double clicked: the relayout Plotly makes next is its way back to their own ranges.
  const reset = new Set<HTMLElement>();
  let hovering = false;
  const shown = (el: HTMLElement) => el.offsetParent !== null && el.clientWidth > 0;
  const off: (() => void)[] = [];
  for (const view of views) {
    const el = view.el as HTMLElement & Emitter;
    const relayout = (update: Record<string, unknown>) => {
      if (setting.has(el)) return;
      if (reset.delete(el) && views.some((v) => v.hasWhole())) {
        // Back to the whole of all of them, the shared ranges, this one too.
        for (const other of views) {
          if (!(other.el as unknown as { _fullLayout?: unknown })._fullLayout) continue;
          setting.add(other.el);
          void other.whole().finally(() => setting.delete(other.el));
        }
        return;
      }
      const ranges = sharedRanges(update ?? {});
      if (!Object.keys(ranges).length) return;
      for (const other of views) {
        if (other === view || !(other.el as unknown as { _fullLayout?: unknown })._fullLayout) continue;
        setting.add(other.el);
        void plotly.relayout(other.el, ranges).finally(() => setting.delete(other.el));
      }
    };
    const hover = (e: { points?: { x?: unknown; xaxis?: { d2c(v: unknown): number } }[] }) => {
      if (hovering) return;
      const point = e?.points?.[0];
      if (!point || point.x === undefined) return;
      const xval = point.xaxis ? point.xaxis.d2c(point.x) : point.x;
      hovering = true;
      try {
        for (const other of views) if (other !== view && shown(other.el)) plotly.Fx.hover(other.el, { xval }, 'xy', true);
      } finally {
        hovering = false;
      }
    };
    const unhover = () => {
      if (hovering) return;
      hovering = true;
      try {
        for (const other of views) if (other !== view && shown(other.el)) plotly.Fx.unhover(other.el);
      } finally {
        hovering = false;
      }
    };
    const doubleclick = () => {
      reset.add(el);
    };
    el.on('plotly_doubleclick', doubleclick);
    el.on('plotly_relayout', relayout);
    el.on('plotly_hover', hover);
    el.on('plotly_unhover', unhover);
    off.push(() => {
      el.removeListener('plotly_doubleclick', doubleclick);
      el.removeListener('plotly_relayout', relayout);
      el.removeListener('plotly_hover', hover);
      el.removeListener('plotly_unhover', unhover);
    });
  }
  return () => off.forEach((f) => f());
}
