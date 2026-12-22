// The chart's toolbar is buttons inside the plot, and the drawing area holds the drawing only:
// it stays off whatever the figure file's own settings say.
import { describe, expect, test } from 'vitest';
import { Chart } from '../../src/components/Chart';
import { area, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import chartJson from './fixtures/chart.json?url';

const realFetch = globalThis.fetch;

describe('the chart toolbar', () => {
  test('stays off when the figure turns it on', async () => {
    const figure = await (await realFetch(chartJson)).json();
    const own = { ...figure, config: { displayModeBar: true, displaylogo: true } };
    const t = makeHost({ auto: true });
    await renderIn(t, <Chart src={own} height="300" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the chart');
    expect(document.querySelector('.js-plotly-plot .modebar')).toBeNull();
    expect(document.querySelector('.modebar-btn--logo')).toBeNull();
  });
});
