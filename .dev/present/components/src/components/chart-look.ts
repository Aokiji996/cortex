/**
 * The shared chart look: the academic white style master approved for charts, built from the
 * theme's tokens so a chart follows light and dark like everything else.
 */

/** The theme tokens a chart needs, as computed CSS values. */
export interface ChartTokens {
  bg: string;
  fg: string;
  muted: string;
  border: string;
  highlight: string;
  fontBody: string;
  /** --pp-chart-1 … --pp-chart-5, in order. */
  palette: readonly string[];
}

/**
 * Reads the chart tokens from the computed style of an element inside the themed root.
 *
 * @param el - An element under the component's root (which carries data-theme).
 */
export function readChartTokens(el: Element): ChartTokens {
  const style = getComputedStyle(el);
  const token = (name: string) => style.getPropertyValue(`--pp-${name}`).trim();
  return {
    bg: token('bg'),
    fg: token('fg'),
    muted: token('muted'),
    border: token('border'),
    highlight: token('highlight'),
    fontBody: token('font-body'),
    palette: [1, 2, 3, 4, 5].map((n) => token(`chart-${n}`)),
  };
}

/**
 * Returns the Plotly layout template of the shared look.
 *
 * @param tokens - The theme's tokens.
 * @returns A `layout.template` object: paper and plot background `bg`, font `fontBody` in `fg`,
 *   colorway `palette`, light grid lines in `border`, axis lines in `muted`, no zero line
 *   emphasis, roomy margins.
 */
export function chartTemplate(tokens: ChartTokens): { layout: Record<string, unknown> } {
  // The simple_white shape: plain paper and plot, ticks outside, no mirror axes.
  // A fresh object per axis: Plotly may write into the layout it is given.
  const axis = () => ({
    showline: true,
    linecolor: tokens.muted,
    ticks: 'outside',
    tickcolor: tokens.muted,
    mirror: false,
    showgrid: true,
    gridcolor: tokens.border,
    zeroline: false,
    title: { standoff: 12 },
  });
  return {
    layout: {
      paper_bgcolor: tokens.bg,
      plot_bgcolor: tokens.bg,
      font: { family: tokens.fontBody, color: tokens.fg },
      colorway: [...tokens.palette],
      xaxis: axis(),
      yaxis: axis(),
      legend: { bgcolor: tokens.bg, bordercolor: tokens.border },
      hoverlabel: { bgcolor: tokens.bg, bordercolor: tokens.border, font: { color: tokens.fg } },
      margin: { l: 64, r: 24, t: 48, b: 56 },
    },
  };
}
