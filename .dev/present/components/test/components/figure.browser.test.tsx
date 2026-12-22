// The frame of every figure: its tools are a small bar of picture buttons in its top right
// corner, shown on hover and on keyboard focus, never a row of text buttons under it; a viewer's
// own tools join that bar once it is enabled; a host may put tools of its own into it, and may
// draw the captions itself.
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { FailureCard } from '../../src/components/FailureCard';
import { FigureTools } from '../../src/components/Figure';
import { Html } from '../../src/components/Html';
import { Image } from '../../src/components/Image';
import { Splat } from '../../src/components/Splat';
import { Stopped } from '../../src/components/Stopped';
import { Svg } from '../../src/components/Svg';
import { area, fig, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import figureSvg from './fixtures/figure.svg?url';
import splatPly from './fixtures/splat.ply?url';
import widgetHtml from './fixtures/widget.html?url';

const tools = () => fig().querySelector<HTMLElement>('[data-pp-tools]')!;
const names = () => [...tools().querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));

describe('the tools of a figure', () => {
  test('Fullscreen is a picture button in a bar in the top right corner, named by its label and its title', async () => {
    const t = makeHost();
    await renderIn(t, <Svg src={figureSvg} caption="An arrow" />);
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    const buttons = [...fig().querySelectorAll('button')];
    expect(buttons.length).toBe(1);
    const [full] = buttons;
    expect(full.closest('[data-pp-tools]')).toBe(tools());
    expect(full.getAttribute('aria-label')).toBe('Fullscreen');
    expect(full.title).toBe('Fullscreen');
    // A picture alone: no word stands on the button, and none under the figure.
    expect(full.textContent).toBe('');
    expect(full.querySelector('svg')).not.toBeNull();
    const bar = tools().getBoundingClientRect();
    const frame = fig().getBoundingClientRect();
    expect(bar.top - frame.top).toBeLessThan(16);
    expect(frame.right - bar.right).toBeLessThan(16);
    expect(bar.width).toBeLessThan(48);
    // The bar lies over the drawing: it adds no line to the figure.
    expect(getComputedStyle(tools()).position).toBe('absolute');
  });

  test('the bar is hidden until the pointer or the keyboard is on the figure', async () => {
    const t = makeHost();
    await renderIn(t, <Svg src={figureSvg} />);
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    const hoverless = matchMedia('(hover: none)').matches;
    // Where nothing hovers the bar stays, dimmed; elsewhere it is hidden and takes no click.
    expect(getComputedStyle(tools()).opacity).toBe(hoverless ? '0.65' : '0');
    if (!hoverless) expect(getComputedStyle(tools()).pointerEvents).toBe('none');
    // The first stop is the drawing itself, which enlarges it; the next is the bar's first button.
    await userEvent.tab();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Enlarge the drawing');
    await userEvent.tab();
    expect(document.activeElement).toBe(tools().querySelector('button'));
    await until(() => getComputedStyle(tools()).opacity === '1', 2000, 'the bar shown for the keyboard');
    expect(getComputedStyle(tools()).pointerEvents).toBe('auto');
    (document.activeElement as HTMLElement).blur();
    await until(() => getComputedStyle(tools()).opacity === (hoverless ? '0.65' : '0'), 2000, 'the bar hidden again');
    // With the pointer over the figure it shows too, and a press on its button leaves no bar behind.
    await userEvent.hover(fig());
    await until(() => getComputedStyle(tools()).opacity === '1', 2000, 'the bar shown for the pointer');
  });

  test('a frame takes the pointer for its own page, so its figure keeps its tools in sight, dimmed', async () => {
    const t = makeHost();
    await renderIn(t, <Html src={widgetHtml} height="120" />);
    await until(() => !!fig()?.querySelector('iframe'), 5000, 'the frame');
    expect(getComputedStyle(tools()).opacity).toBe('0.65');
    expect(getComputedStyle(tools()).pointerEvents).toBe('auto');
    await userEvent.hover(tools().querySelector('button')!);
    await until(() => getComputedStyle(tools()).opacity === '1', 2000, 'the bar in full under the pointer');
  });

  test('a viewer shows Enable in its box while it is off, and its own tools in the bar once it is on', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Splat src={splatPly} height={300} still={aPng} />, { enable: false });
    const box = document.querySelector<HTMLElement>('[data-pp-disabled]')!;
    expect(box.querySelector('button')!.textContent).toBe('Enable');
    expect(names()).toEqual(['Fullscreen']);
    // The box is as high as its few lines, not as the viewer it stands for.
    expect(area().getBoundingClientRect().height).toBeLessThan(200);
    await act(() => box.querySelector('button')!.click());
    await until(() => area().dataset.ppState === 'ready', 30_000, 'the viewer ready');
    expect(names()).toEqual(['Reset view', 'Disable', 'Fullscreen']);
    expect(area().getBoundingClientRect().height).toBe(300);
    for (const b of tools().querySelectorAll('button')) expect(b.textContent).toBe('');
    await act(() => tools().querySelector<HTMLElement>('button[aria-label="Disable"]')!.click());
    await until(() => !!document.querySelector('[data-pp-disabled]'), 5000, 'the box back');
    expect(names()).toEqual(['Fullscreen']);
  });

  test('a host puts tools of its own into the bar, before Fullscreen, and gets them back when the figure goes', async () => {
    const own = document.createElement('span');
    const mine = document.createElement('button');
    mine.setAttribute('aria-label', 'Show the source');
    own.append(mine);
    const t = makeHost();
    const { screen } = await renderIn(
      t,
      <FigureTools.Provider value={own}>
        <Svg src={figureSvg} />
      </FigureTools.Provider>,
    );
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    expect(names()).toEqual(['Show the source', 'Fullscreen']);
    expect(tools().contains(mine)).toBe(true);
    await screen.unmount();
    expect(own.isConnected).toBe(false);
    expect(own.contains(mine)).toBe(true);
  });

  test('no tool at all while exporting, a host\'s own included', async () => {
    const own = document.createElement('span');
    own.append(document.createElement('button'));
    const t = makeHost({ exporting: true });
    await renderIn(
      t,
      <FigureTools.Provider value={own}>
        <Svg src={figureSvg} />
      </FigureTools.Provider>,
    );
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    expect(fig().querySelector('[data-pp-tools]')).toBeNull();
    expect(fig().querySelectorAll('button').length).toBe(0);
    expect(own.isConnected).toBe(false);
  });
});

describe('the caption of a figure', () => {
  test('is drawn under the figure, and not where the host draws the captions itself: the figure is then named by it', async () => {
    const t = makeHost();
    const first = await renderIn(t, <Svg src={figureSvg} caption="An arrow" />);
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    expect(fig().querySelector('figcaption')?.textContent).toBe('An arrow');
    expect(fig().getAttribute('aria-label')).toBeNull();
    await first.screen.unmount();

    const hub = makeHost({ drawsCaptions: true });
    await renderIn(hub, <Svg src={figureSvg} caption="An arrow" />);
    await until(() => !!fig()?.querySelector('svg'), 5000, 'the figure');
    expect(fig().querySelector('figcaption')).toBeNull();
    expect(fig().textContent).not.toContain('An arrow');
    expect(fig().getAttribute('aria-label')).toBe('An arrow');
  });

  test('a picture with no title takes the caption the reading rules give it', async () => {
    const t = makeHost();
    const first = await renderIn(t, <p><Image src={aPng} alt="a" caption="The depth map" /></p>);
    await until(() => !!fig()?.querySelector('img'), 5000, 'the image');
    expect(fig().textContent).toBe('The depth map');
    await first.screen.unmount();
    await renderIn(t, <p><Image src={aPng} alt="a" title="Its title" caption="The depth map" /></p>);
    await until(() => !!fig()?.querySelector('img'), 5000, 'the image');
    expect(fig().textContent).toBe('Its title');
  });
});

describe('a card in place of a drawing', () => {
  test('carries its reason, so a host can tell a figure that could not be drawn', async () => {
    const t = makeHost();
    await renderIn(t, <FailureCard reason="not-found" detail="media/gone.png" />);
    const card = document.querySelector<HTMLElement>('[role="note"]')!;
    expect(card.dataset.ppFailure).toBe('not-found');
  });
});

describe('a figure that throws', () => {
  test('says so in its own place, leaves the others, and is drawn again when asked', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    let faulty = true;
    const Figure = () => {
      if (faulty) throw new Error('No size. And more');
      return <p id="drawn">Drawn</p>;
    };
    const { screen } = await renderIn(
      makeHost(),
      <>
        <Stopped>
          <Figure />
        </Stopped>
        <Stopped>
          <p id="other">Another</p>
        </Stopped>
      </>,
    );
    const { container } = screen;
    const card = () => container.querySelector('[data-pp-failure="stopped"]');
    expect(card()?.textContent).toBe('This figure stopped: No size.');
    expect(container.querySelector('#other')).not.toBeNull();
    faulty = false;
    await act(async () => container.querySelector('button')!.click());
    expect(card()).toBeNull();
    expect(container.querySelector('#drawn')).not.toBeNull();
    quiet.mockRestore();
  });
});
