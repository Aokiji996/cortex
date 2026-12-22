// CC-14 image, SVG and custom HTML.
import { describe, expect, test } from 'vitest';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { HostContext } from '../../src/host/context';
import { Html } from '../../src/components/Html';
import { Image } from '../../src/components/Image';
import { FIGURE_PENDING } from '../../src/components/Figure';
import { Svg } from '../../src/components/Svg';
import { fig, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import figureSvg from './fixtures/figure.svg?url';
import widgetHtml from './fixtures/widget.html?url';

// The theme's text colour under a root of the given theme.
function fg(theme: 'light' | 'dark'): string {
  const probe = document.createElement('div');
  probe.dataset.theme = theme;
  probe.style.color = 'var(--pp-fg)';
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color;
  probe.remove();
  return c;
}

describe('CC-14 image, SVG and custom HTML', () => {
  test('CC-14/1 an image loads when near, its title its caption, inline in its paragraph', async () => {
    const t = makeHost();
    await renderIn(t, <p><Image src={aPng} alt="a" title="The caption" line="4" /></p>);
    await until(() => !!fig()?.querySelector('img'), 5000, 'the image');
    expect(fig().querySelector('img')?.getAttribute('loading')).toBe('lazy');
    expect(fig().textContent).toContain('The caption');
    expect(fig().tagName).toBe('SPAN');
    // Only phrasing content inside the paragraph, so the page stays valid HTML.
    for (const el of fig().querySelectorAll('*')) expect(['SPAN', 'IMG', 'BUTTON', 'svg', 'path']).toContain(el.tagName);
    expect(fig().dataset.line).toBe('4');
  });

  test('CC-14/2 a missing image', async () => {
    const t = makeHost();
    await renderIn(t, <p><Image src="/no/such/plot.png" alt="plot" /></p>);
    await until(() => /File not found/.test(document.body.textContent ?? ''), 5000, 'the card');
    expect(document.body.textContent).toContain('/no/such/plot.png');
  });

  test('CC-14/3 two SVGs with the same internal names', async () => {
    const t = makeHost();
    await renderIn(t, <><Svg src={figureSvg} /><Svg src={figureSvg} /></>);
    await until(() => document.querySelectorAll('figure svg marker').length === 2, 5000, 'two SVGs');
    const ids = [...document.querySelectorAll('figure svg [id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const svg of document.querySelectorAll('figure [data-pp-content] svg')) {
      const ref = svg.querySelector('line')!.getAttribute('marker-end')!.match(/url\(#(.+)\)/)![1];
      expect(svg.querySelector(`[id="${ref}"]`)).not.toBeNull();
    }
  });

  test('CC-14/4 an SVG follows the theme', async () => {
    const t = makeHost({ theme: 'light' });
    const { withHost } = await renderIn(t, <Svg src={figureSvg} />);
    await until(() => !!document.querySelector('figure svg line'), 5000, 'the SVG');
    const stroke = () => getComputedStyle(document.querySelector('figure svg line')!).stroke;
    expect(stroke()).toBe(fg('light'));
    await withHost({ theme: 'dark' });
    await until(() => stroke() === fg('dark'), 5000, 'the dark colour');
    expect(fg('light')).not.toBe(fg('dark'));
  });

  test('CC-14 an SVG still on its way marks its drawing area pending, naming its file, until it arrives', async () => {
    // The fetch held until the test lets it go, so the pending state is seen for certain.
    const real = window.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    window.fetch = async (...args: Parameters<typeof fetch>) => (await held, real(...args));
    try {
      const t = makeHost();
      await renderIn(t, <Svg src={figureSvg} />);
      const area = () => fig().querySelector<HTMLElement>('[data-pp-content]')!;
      expect(area().getAttribute(FIGURE_PENDING)).toBe(figureSvg);
      release();
      await until(() => !!document.querySelector('figure svg line'), 5000, 'the SVG');
      expect(area().hasAttribute(FIGURE_PENDING)).toBe(false);
    } finally {
      window.fetch = real;
    }
  });

  test('CC-14 an SVG whose download breaks off shows a card and is no longer pending', async () => {
    const real = window.fetch;
    // An answer whose body fails partway, as a dropped connection gives.
    window.fetch = async () =>
      new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }), { status: 200 });
    try {
      const t = makeHost();
      await renderIn(t, <Svg src="/broken/figure.svg" />);
      await until(() => !fig().querySelector('[data-pp-content]')!.hasAttribute(FIGURE_PENDING), 5000, 'pending to end');
      expect(fig().querySelector('svg line')).toBeNull();
      expect(document.body.textContent).toContain('/broken/figure.svg');
    } finally {
      window.fetch = real;
    }
  });

  test('CC-14 a missing SVG is no longer pending once its card shows', async () => {
    const t = makeHost();
    await renderIn(t, <Svg src="/no/such/figure.svg" />);
    await until(() => /File not found/.test(document.body.textContent ?? ''), 5000, 'the card');
    expect(fig().querySelector('[data-pp-content]')!.hasAttribute(FIGURE_PENDING)).toBe(false);
  });

  test('CC-14/5 scripts run in an isolated frame', async () => {
    const t = makeHost();
    const got = new Promise<unknown>((resolve) => addEventListener('message', (e) => e.data === 'pp-widget-ran' && resolve(e.data)));
    await renderIn(t, <Html src={widgetHtml} height="240" />);
    await until(() => !!document.querySelector('figure iframe'), 5000, 'the frame');
    const frame = document.querySelector('figure iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(await got).toBe('pp-widget-ran');
    expect(frame.getBoundingClientRect().height).toBeCloseTo(240, 0);
  });

  test('CC-14/6 styles stay in the frame', async () => {
    const t = makeHost();
    const before = getComputedStyle(document.body).backgroundColor;
    await renderIn(t, <Html src={widgetHtml} height="240" />);
    await until(() => !!document.querySelector('figure iframe'), 5000, 'the frame');
    await new Promise((r) => setTimeout(r, 500));
    expect(getComputedStyle(document.body).backgroundColor).toBe(before);
    expect(getComputedStyle(document.body).backgroundColor).not.toBe('rgb(255, 0, 0)');
  });
});

describe('CC-14/2 a missing picture on a page drawn before it wakes', () => {
  test('CC-14/2 a picture that failed before the page woke still shows its not-found card', async () => {
    const t = makeHost();
    const ui = (
      <HostContext.Provider value={t.host}>
        <Image src="/talks/demo/gone.png" alt="gone" />
      </HostContext.Provider>
    );
    // As a built page arrives: its HTML first, the picture failing, then React waking on it.
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(ui);
    const img = container.querySelector('img')!;
    await until(() => img.complete, 15_000, 'the picture to fail');
    const root = hydrateRoot(container, ui);
    await until(() => /File not found: \/talks\/demo\/gone\.png/.test(container.textContent ?? ''), 5000, 'the not-found card');
    root.unmount();
    container.remove();
  });
});
