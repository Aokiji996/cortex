// Every export is still pictures: while the host exports, no component shows a button (CC-8).
import type { ReactElement } from 'react';
import { describe, expect, test } from 'vitest';
import { Chart } from '../../src/components/Chart';
import { Diagram } from '../../src/components/Diagram';
import { Html } from '../../src/components/Html';
import { Image } from '../../src/components/Image';
import { PointCloud } from '../../src/components/PointCloud';
import { Splat } from '../../src/components/Splat';
import { Svg } from '../../src/components/Svg';
import { Video } from '../../src/components/Video';
import { makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import bPng from './fixtures/b.png?url';
import chartJson from './fixtures/chart.json?url';
import clipLong from './fixtures/clip-long.mp4?url';
import cloudPly from './fixtures/cloud.ply?url';
import figureSvg from './fixtures/figure.svg?url';
import splatPly from './fixtures/splat.ply?url';
import widgetHtml from './fixtures/widget.html?url';

describe('exporting shows no buttons', () => {
  const calls: [string, ReactElement][] = [
    ['image', <Image src={aPng} title="A picture" />],
    ['diagram', <Diagram lang="d2" light={aPng} dark={bPng} />],
    ['chart', <Chart src={chartJson} height="300" still={aPng} caption="A chart" />],
    ['svg', <Svg src={figureSvg} caption="A drawing" />],
    ['html', <Html src={widgetHtml} height="200" caption="A widget" />],
    ['video', <Video src={clipLong} still={aPng} caption="A clip" />],
    ['splat', <Splat src={splatPly} height="300" still={aPng} caption="A scene" />],
    ['pointcloud', <PointCloud src={cloudPly} height="300" still={aPng} caption="A cloud" />],
  ];
  for (const [name, ui] of calls) {
    test(`${name}: no button while exporting`, async () => {
      const t = makeHost({ exporting: true, auto: true });
      await renderIn(t, ui);
      await until(() => !!document.querySelector(`[data-component="${name}"]`), 10_000, name);
      await new Promise((r) => setTimeout(r, 300));
      expect(document.querySelectorAll(`[data-component="${name}"] button`).length).toBe(0);
    });
  }

  test('not exporting, the figure still offers fullscreen', async () => {
    const t = makeHost();
    await renderIn(t, <Image src={aPng} title="A picture" />);
    await until(() => !!document.querySelector('[data-component="image"] button'), 10_000, 'the button');
  });
});
