/**
 * A Plotly chart from a figure file, live in the browser for hover and zoom.
 *
 * Plotly is loaded by a dynamic import only once the chart goes live: it cannot even load on a
 * server, and a page without charts never fetches it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { fileAddress, useHost } from '../host/context';
import { readProps } from '../registry';
import styles from './Chart.module.css';
import { chartTemplate, readChartTokens } from './chart-look';
import { chartBehaviour, wholeRanges, zoomRange, type AxisSpan, type ChartBehaviour } from './chart-view';
import { Enlarged } from './Enlarged';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure, ToolButton } from './Figure';
import { onPhone, usePhone, wheelPixels } from './phone';
import { shownWhenIdle, useLiveComponent, type Attr, type CallExtras } from './live';
import { Still } from './Still';

/** A Plotly figure, as a figure file holds it. */
export interface PlotlyFigure {
  data: unknown[];
  layout?: Record<string, unknown>;
  config?: Record<string, unknown>;
}

/** Props of Chart: its `chart` attributes, read through readProps('chart', …). */
export interface ChartProps extends CallExtras {
  /**
   * The figure file (JSON with `data`, `layout`, optional `config`): its parsed content when the
   * build packed it, or its served path or web address to fetch.
   */
  src: PlotlyFigure | string;
  /** Height in layout pixels; 420. */
  height?: Attr<number>;
  caption?: string;
}

/**
 * Renders the lifecycle: not live → Still (enlargeable; with no still picture, outside an export,
 * the card of a failure the last grant met while src is the same, shownWhenIdle); live → the
 * figure (fetched when src is a path) and plotly.js-dist-min imported, then drawn by Plot; revoked
 * → Plotly.purge. The root carries deckGuards (no key list: a chart takes none, only drags).
 *
 * How it is looked at (chartBehaviour): a chart on plain x and y axes moves under a drag
 * (`dragmode: 'pan'`), zooms at the pointer under the wheel, goes back to the whole on a double
 * click, and shows the values under the pointer (`x unified` for series over one shared x, else
 * the nearest point); its tools, among the figure's: Zoom in, Zoom out, Show the whole, Select a
 * region to zoom (a switch: the drag then draws the region, as before), Enlarge. Any other chart
 * (3D, a map, a pie, polar) keeps Plotly's own drag and hover and has Enlarge alone. A `dragmode`
 * or `hovermode` the figure sets is kept. Enlarge opens the same chart Enlarged over the page, at
 * the same ranges, with the same tools.
 */
export function Chart(props: ChartProps) {
  const { src, height, caption } = readProps('chart', props) as {
    src: PlotlyFigure | string;
    height: number;
    caption?: string;
  };
  const { still, line } = props;
  const host = useHost();
  const lifecycle = useLiveComponent(still);
  const { ref, live, state, failure, marks, ready, fail } = lifecycle;
  // The figure and Plotly once both are had, for this grant.
  const [got, setGot] = useState<{ figure: PlotlyFigure; plotly: PlotlyApi }>();
  const [api, setApi] = useState<PlotView>();
  const [region, setRegion] = useState(false);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!live) return;
    let torn = false;
    void (async () => {
      const figure = await loadFigure(src, (path) => fileAddress(host, path));
      if (torn) return;
      if ('reason' in figure) return fail(figure.reason, typeof src === 'string' ? src : undefined);
      const plotly = await importPlotly();
      if (torn) return;
      setGot({ figure, plotly });
    })();
    return () => {
      torn = true;
      setGot(undefined);
      setApi(undefined);
      setOpen(false);
    };
  }, [live, src, host.assetUrl, fail]);

  const behaviour = useMemo(() => got && chartBehaviour(got.figure.data, got.figure.layout), [got]);
  const idleFailure = shownWhenIdle(lifecycle, typeof src === 'string' ? [src] : [], host.exporting);
  const enlarge = () => {
    opener.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  };
  return (
    <Figure
      component="chart"
      guardKeys={[]}
      caption={caption}
      height={height}
      line={line}
      contentRef={ref}
      contentProps={marks}
      actions={
        live && api && behaviour ? (
          <ChartTools view={api} behaviour={behaviour} region={region} onRegion={setRegion} onEnlarge={enlarge} />
        ) : undefined
      }
    >
      {!live ? (
        <Still still={still} alt={caption} reason={idleFailure?.reason} detail={idleFailure?.detail} enlargeable />
      ) : state === 'failed' && failure ? (
        <FailureCard reason={failure.reason} detail={failure.detail} />
      ) : got && behaviour ? (
        <Plot
          figure={got.figure}
          plotly={got.plotly}
          behaviour={behaviour}
          theme={host.theme}
          region={region}
          onDrawn={(view) => {
            setApi(view);
            ready();
          }}
        />
      ) : (
        <div className={styles.plot} />
      )}
      {open && got && behaviour && (
        <EnlargedChart
          label={caption || (typeof src === 'string' ? src : 'The chart')}
          figure={got.figure}
          plotly={got.plotly}
          behaviour={behaviour}
          theme={host.theme}
          start={api?.ranges()}
          returnFocus={opener}
          onClose={() => setOpen(false)}
        />
      )}
    </Figure>
  );
}

/** The chart over the page: the same figure drawn anew, as large as the window allows, at the ranges it was left at. */
function EnlargedChart(props: {
  label: string;
  figure: PlotlyFigure;
  plotly: PlotlyApi;
  behaviour: ChartBehaviour;
  theme: 'light' | 'dark';
  start?: Record<string, unknown>;
  returnFocus: { current: HTMLElement | null };
  onClose(): void;
}) {
  const [api, setApi] = useState<PlotView>();
  const [region, setRegion] = useState(false);
  return (
    <Enlarged
      label={props.label}
      theme={props.theme}
      onClose={props.onClose}
      returnFocus={props.returnFocus}
      tools={api && <ChartTools view={api} behaviour={props.behaviour} region={region} onRegion={setRegion} />}
    >
      <Plot
        figure={props.figure}
        plotly={props.plotly}
        behaviour={props.behaviour}
        theme={props.theme}
        region={region}
        start={props.start}
        fill
        over
        onDrawn={setApi}
      />
    </Enlarged>
  );
}

/** A chart's own tools, as ToolButtons: the zoom of a cartesian chart, and Enlarge where it can be. */
export function ChartTools(props: {
  view: PlotView;
  behaviour: ChartBehaviour;
  region: boolean;
  onRegion(on: boolean): void;
  onEnlarge?(): void;
}) {
  const { view, behaviour, region, onRegion, onEnlarge } = props;
  return (
    <>
      {behaviour.cartesian && (
        <>
          <ToolButton label="Zoom in" icon="zoomIn" onClick={() => view.zoom(0.5)} />
          <ToolButton label="Zoom out" icon="zoomOut" onClick={() => view.zoom(2)} />
          <ToolButton label="Show the whole (double click)" icon="reset" onClick={() => void view.whole()} />
          <ToolButton label="Select a region to zoom" icon="region" pressed={region} onClick={() => onRegion(!region)} />
        </>
      )}
      {onEnlarge && <ToolButton label="Enlarge" icon="enlarge" onClick={onEnlarge} />}
    </>
  );
}

/** What a drawn chart offers its tools. */
export interface PlotView {
  /** Zooms every free axis about its middle: below 1 in, above 1 out. */
  zoom(factor: number): void;
  /**
   * Back to the whole: the ranges `setWhole` gave (a comparison's common ranges), else the figure's
   * own, else ranged from the data. Answers when it is drawn so.
   */
  whole(): Promise<unknown>;
  /** What `whole` goes back to, axis by axis, as layout keys (`xaxis.range`); undefined: the figure's own. */
  setWhole(ranges: Record<string, unknown> | undefined): void;
  /** True while `setWhole` gave it ranges of its own to go back to. */
  hasWhole(): boolean;
  /** The ranges its axes took by themselves when this drawing began, before any range was set on it. */
  own: readonly AxisSpan[];
  /** Moves what is drawn by dx, dy pixels, as a drag does. */
  move(dx: number, dy: number): void;
  /** The ranges of its axes now, as layout keys (`xaxis.range`). */
  ranges(): Record<string, unknown>;
  /** The plot's element, which Plotly drew into. */
  el: HTMLElement;
}

/**
 * Draws one figure into its element: Plotly.newPlot with the figure's layout over chartTemplate
 * and behaviour.layout (dragmode `zoom` while `region`), config the figure's own with
 * `{ displaylogo: false, displayModeBar: false, scrollZoom: true }` over it (Plotly's grey bar
 * never shows: the tools are the figure's) and `responsive: true` under it; `start` ranges set
 * after; resized when its box changes (a chart drawn hidden keeps a wrong width); drawn anew on a
 * theme change at the ranges it had; purged when it goes.
 *
 * In a phone's window (phone.ts) a chart in the page takes no wheel, and one on plain axes no drag
 * (`dragmode: false`), so a swipe over it scrolls the page: its buttons zoom it. Over the page
 * (`over`) a swipe moves it, as a drag does.
 */
export function Plot(props: {
  figure: PlotlyFigure;
  plotly: PlotlyApi;
  behaviour: ChartBehaviour;
  theme: 'light' | 'dark';
  region: boolean;
  start?: Record<string, unknown>;
  /** It fills the enlarged view, and takes the focus there. */
  fill?: boolean;
  /** It stands in the enlarged view, alone or in a comparison. */
  over?: boolean;
  onDrawn(view: PlotView): void;
}) {
  const { figure, plotly, behaviour, theme, region } = props;
  const el = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  // The ranges the plot had when it was last taken down (a theme change), to draw it again there.
  const kept = useRef<Record<string, unknown> | undefined>(props.start);
  const phone = usePhone();
  const inPage = phone && !props.over;
  const drag = () => (inPage && behaviour.cartesian ? false : latest.current.region ? 'zoom' : behaviour.drag);

  useEffect(() => {
    const node = el.current!;
    let torn = false;
    let observer: ResizeObserver | undefined;
    let view: PlotView | undefined;
    void (async () => {
      // The drawing area sets the size, so the figure's own width and height give way to it,
      // and the shared look replaces any template the figure was saved with. Plotly writes into
      // what it is given (an axis's range after a move), so it is given a copy: the figure stays
      // as the file says, for "Show the whole" and for the enlarged view.
      const { width: _w, height: _h, ...layout } = structuredClone(figure.layout ?? {});
      const mode = drag();
      let size = { w: node.clientWidth, h: node.clientHeight };      // the box the chart is drawn into
      await plotly.newPlot(
        node,
        structuredClone(figure.data),
        {
          ...layout,
          ...behaviour.layout,
          ...(mode !== undefined ? { dragmode: mode } : {}),
          autosize: true,
          template: chartTemplate(readChartTokens(node)),
        },
        // The figure's own settings come first, so they can never turn the toolbar back on.
        { responsive: true, ...figure.config, displaylogo: false, displayModeBar: false, scrollZoom: !(phone && (inPage || behaviour.cartesian)) },
      );
      if (torn) return;
      // What the figure takes by itself (its own ranges, else ranged from its data), before the ranges it was left at.
      const own = spansOf(node);
      if (kept.current && Object.keys(kept.current).length) await plotly.relayout(node, kept.current);
      if (torn) return;
      // A chart drawn while hidden keeps Plotly's default width until its box gets a size.
      // Plotly refuses to resize a hidden plot, so the zero-size reports are skipped. So is the
      // report every observer makes at its start: the chart drawn again at the size it has would
      // lose the drag of a pointer pressed on it by then.
      observer = new ResizeObserver(() => {
        const { clientWidth: w, clientHeight: h } = node;
        if (w === 0 || (w === size.w && h === size.h)) return;
        size = { w, h };
        void plotly.Plots.resize(node);
      });
      observer.observe(node);
      view = plotView(plotly, node, figure, own);
      latest.current.onDrawn(view);
    })();
    return () => {
      torn = true;
      if (view) kept.current = view.ranges();
      observer?.disconnect();
      plotly.purge(node);
    };
  }, [figure, plotly, behaviour, theme, phone, inPage]);

  // Over the page in a phone's window: a swipe moves it.
  useEffect(() => {
    const node = el.current!;
    if (!phone || inPage || !behaviour.cartesian) return;
    const wheel = (e: WheelEvent) => {
      if (!onPhone()) return;
      e.preventDefault();
      const by = wheelPixels(e);
      plotView(plotly, node, figure).move(-by.x, -by.y);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [figure, plotly, behaviour, phone, inPage]);

  // "Select a region to zoom" switched: the drag's mode changes, the view stays.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const node = el.current!;
    const mode = drag();
    if ((node as { _fullLayout?: unknown })._fullLayout && mode !== undefined) void plotly.relayout(node, { dragmode: mode });
  }, [region]);

  return (
    <div
      ref={el}
      className={props.fill ? styles.fill : styles.plot}
      {...(props.fill ? { tabIndex: -1, 'data-pp-enlarged-focus': '' } : {})}
    />
  );
}

/** The axes of a drawn plot, as Plotly keeps them: its layout name, its range and how to read it linearly. */
interface Axis {
  _name: string;
  /** `linear`, `log`, `date`, `category`, `multicategory`. */
  type?: string;
  /** A category axis's categories, in order. */
  _categories?: unknown[];
  range?: unknown[];
  fixedrange?: boolean;
  /** Its length in pixels. */
  _length: number;
  r2l(v: unknown): number;
  l2r(v: number): unknown;
}

/** The axes Plotly drew on a plot, with a range. */
function axesOf(el: HTMLElement): Axis[] {
  const full = ((el as { _fullLayout?: Record<string, unknown> })._fullLayout ?? {}) as Record<string, Axis>;
  return Object.keys(full)
    .filter((k) => /^[xy]axis\d*$/.test(k))
    .map((k) => full[k]!)
    .filter((ax) => ax && Array.isArray(ax.range));
}

/** A plot's axes as they stand: each one's kind and its range in linear units (a date in ms, a log axis in powers of ten). */
function spansOf(el: HTMLElement): AxisSpan[] {
  return axesOf(el).map((ax) => {
    const [a, b] = [ax.r2l(ax.range![0]), ax.r2l(ax.range![1])];
    return {
      name: ax._name,
      type: ax.type ?? 'linear',
      lo: Math.min(a, b),
      hi: Math.max(a, b),
      reversed: a > b,
      ...(ax.type === 'category' ? { categories: [...(ax._categories ?? [])].map(String) } : {}),
    };
  });
}

function plotView(plotly: PlotlyApi, el: HTMLElement, figure: PlotlyFigure, own: readonly AxisSpan[] = []): PlotView {
  const axes = () => axesOf(el);
  let given: Record<string, unknown> | undefined;
  return {
    el,
    own,
    setWhole(ranges) {
      // A copy: Plotly writes into the arrays it is given (a range, as the chart moves).
      given = ranges && Object.keys(ranges).length ? structuredClone(ranges) : undefined;
    },
    hasWhole: () => given !== undefined,
    zoom(factor) {
      const update: Record<string, unknown> = {};
      for (const ax of axes()) {
        if (ax.fixedrange) continue;
        const [a, b] = zoomRange([ax.r2l(ax.range![0]), ax.r2l(ax.range![1])], factor);
        update[`${ax._name}.range`] = [ax.l2r(a), ax.l2r(b)];
      }
      void plotly.relayout(el, update);
    },
    whole() {
      const names = axes()
        .filter((ax) => !ax.fixedrange)
        .map((ax) => ax._name);
      const update = wholeRanges(names, figure.layout);
      for (const name of names) {
        const range = given?.[`${name}.range`];
        if (range === undefined) continue;
        delete update[`${name}.autorange`];
        update[`${name}.range`] = structuredClone(range);
      }
      return plotly.relayout(el, update);
    },
    move(dx, dy) {
      const update: Record<string, unknown> = {};
      for (const ax of axes()) {
        if (ax.fixedrange || !(ax._length > 0)) continue;
        const [a, b] = [ax.r2l(ax.range![0]), ax.r2l(ax.range![1])];
        // To the right along x, down along y, whose values grow upwards.
        const by = ((b - a) / ax._length) * (ax._name.startsWith('x') ? -dx : dy);
        update[`${ax._name}.range`] = [ax.l2r(a + by), ax.l2r(b + by)];
      }
      if (Object.keys(update).length) void plotly.relayout(el, update);
    },
    ranges() {
      const out: Record<string, unknown> = {};
      for (const ax of axes()) out[`${ax._name}.range`] = [...ax.range!];
      return out;
    },
  };
}

/** The part of Plotly the chart uses. */
export interface PlotlyApi {
  newPlot(el: HTMLElement, data: unknown[], layout: object, config: object): Promise<unknown>;
  relayout(el: HTMLElement, update: object): Promise<unknown>;
  purge(el: HTMLElement): void;
  Plots: { resize(el: HTMLElement): Promise<unknown> };
  /** Hover drawn from outside (a comparison's linked charts): `noEvent` keeps it from telling its own listeners. */
  Fx: { hover(el: HTMLElement, at: object, subplot?: string, noEvent?: boolean): void; unhover(el: HTMLElement): void };
}

/** Imports Plotly, once it is needed. */
export async function importPlotly(): Promise<PlotlyApi> {
  const m = await import('plotly.js-dist-min');
  return ((m as { default?: PlotlyApi }).default ?? m) as PlotlyApi;
}

/**
 * Returns the figure: packed content as it is, a served path fetched and parsed.
 *
 * @param src - The packed figure or its served path.
 * @param assetUrl - The address a file is loaded from (fileAddress).
 * @returns The figure, or why it cannot be had: `not-found` when the file is missing,
 *   `unreadable` when it is not JSON or holds no `data` list.
 */
export async function loadFigure(
  src: PlotlyFigure | string,
  assetUrl: (servedPath: string) => string,
): Promise<PlotlyFigure | { reason: FailureReason }> {
  let content: unknown = src;
  if (typeof src === 'string') {
    let response: Response;
    try {
      response = await fetch(assetUrl(src));
    } catch {
      return { reason: 'not-found' };
    }
    if (response.status === 404) return { reason: 'not-found' };
    if (!response.ok) return { reason: 'unreadable' };
    try {
      content = JSON.parse(await response.text());
    } catch {
      return { reason: 'unreadable' };
    }
  }
  const data = (content as PlotlyFigure | null)?.data;
  return Array.isArray(data) ? (content as PlotlyFigure) : { reason: 'unreadable' };
}
