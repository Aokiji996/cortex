/**
 * A Plotly chart from a figure file, live in the browser for hover and zoom.
 *
 * Plotly is loaded by a dynamic import only once the chart goes live: it cannot even load on a
 * server, and a page without charts never fetches it.
 */
import { useEffect, useRef } from 'react';
import { fileAddress, useHost } from '../host/context';
import { readProps } from '../registry';
import styles from './Chart.module.css';
import { chartTemplate, readChartTokens } from './chart-look';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure } from './Figure';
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
 * Renders the lifecycle: not live → Still (with no still picture, outside an export, the card
 * of a failure the last grant met while src is the same, shownWhenIdle); live → the figure (fetched when src is a path), import
 * plotly.js-dist-min, Plotly.newPlot with the figure's layout over chartTemplate, config
 * the figure's own with `{ displaylogo: false, displayModeBar: false, scrollZoom: true }` over it and
 * `responsive: true` under it (Plotly's toolbar is buttons inside the plot, and the drawing area holds the drawing
 * only; drag zooms, a double click resets) and `scrollZoom: true` (the mouse wheel zooms in and
 * out, master's answer to content-components S4); resize when the
 * box becomes visible (a chart drawn hidden keeps a wrong width); revoked → Plotly.purge.
 * The root carries deckGuards (no key list: a chart takes none, only drags).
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
  const plot = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = plot.current;
    if (!live || !el) return;
    let torn = false;
    let plotly: PlotlyApi | undefined;
    let observer: ResizeObserver | undefined;
    void (async () => {
      const figure = await loadFigure(src, (path) => fileAddress(host, path));
      if (torn) return;
      if ('reason' in figure) return fail(figure.reason, typeof src === 'string' ? src : undefined);
      const m = await import('plotly.js-dist-min');
      if (torn) return;
      plotly = ((m as { default?: PlotlyApi }).default ?? m) as PlotlyApi;
      // The drawing area sets the size, so the figure's own width and height give way to it,
      // and the shared look replaces any template the figure was saved with.
      const { width: _w, height: _h, ...layout } = figure.layout ?? {};
      await plotly.newPlot(
        el,
        figure.data,
        { ...layout, autosize: true, template: chartTemplate(readChartTokens(el)) },
        // The figure's own settings come first, so they can never turn the toolbar back on.
        { responsive: true, ...figure.config, displaylogo: false, displayModeBar: false, scrollZoom: true },
      );
      if (torn) return;
      // A chart drawn while hidden keeps Plotly's default width until its box gets a size.
      // Plotly refuses to resize a hidden plot, so the zero-size reports are skipped.
      observer = new ResizeObserver(() => {
        if (el.clientWidth > 0) void plotly?.Plots.resize(el);
      });
      observer.observe(el);
      ready();
    })();
    return () => {
      torn = true;
      observer?.disconnect();
      plotly?.purge(el);
    };
  }, [live, src, host.theme, host.assetUrl, ready, fail]);

  const idleFailure = shownWhenIdle(lifecycle, typeof src === 'string' ? [src] : [], host.exporting);
  return (
    <Figure
      component="chart"
      guardKeys={[]}
      caption={caption}
      height={height}
      line={line}
      contentRef={ref}
      contentProps={marks}
    >
      {!live ? (
        <Still still={still} alt={caption} reason={idleFailure?.reason} detail={idleFailure?.detail} />
      ) : state === 'failed' && failure ? (
        <FailureCard reason={failure.reason} detail={failure.detail} />
      ) : (
        <div ref={plot} className={styles.plot} />
      )}
    </Figure>
  );
}

/** The part of Plotly the chart uses. */
interface PlotlyApi {
  newPlot(el: HTMLElement, data: unknown[], layout: object, config: object): Promise<unknown>;
  purge(el: HTMLElement): void;
  Plots: { resize(el: HTMLElement): Promise<unknown> };
}

/**
 * Returns the figure: packed content as it is, a served path fetched and parsed.
 *
 * @param src - The packed figure or its served path.
 * @param assetUrl - The address a file is loaded from (fileAddress).
 * @returns The figure, or why it cannot be had: `not-found` when the file is missing,
 *   `unreadable` when it is not JSON or holds no `data` list.
 */
async function loadFigure(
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
