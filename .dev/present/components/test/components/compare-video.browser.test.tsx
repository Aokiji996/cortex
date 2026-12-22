// CC-16 the image comparison, CC-17 video and synced video (its layouts: wipe, side, grid). A comparison's items are the Image
// elements the reading rules place for the image lines inside the block, and the calls written inside it.
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { Compare } from '../../src/components/Compare';
import { Image } from '../../src/components/Image';
import { Video } from '../../src/components/Video';
import { HostContext } from '../../src/host/context';
import { area, fig, makeHost, renderIn, until } from './harness';
import aPng from './fixtures/a.png?url';
import bPng from './fixtures/b.png?url';
import cPng from './fixtures/c.png?url';
import dPng from './fixtures/d.png?url';
import clipHevc from './fixtures/clip-hevc.mp4?url';
import clipLong from './fixtures/clip-long.mp4?url';
import clipShort from './fixtures/clip-short.mp4?url';

const videos = () => [...document.querySelectorAll('video')] as HTMLVideoElement[];
const button = (label: RegExp) =>
  [...document.querySelectorAll('button')].find((b) => label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')) as HTMLButtonElement;
const FRAME = 1 / 30;

// Moves a range input as a person does: through the value setter React watches, then input.
function setRange(input: HTMLInputElement, value: number) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
});

describe('CC-16 the image comparison', () => {
  test('CC-16/1 the divider lands where clicked, inside a slide zoomed to 0.64', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true, scale: 0.64 });
    await renderIn(t, (
      <div style={{ transform: 'scale(0.64)', transformOrigin: '0 0', width: 800 }}>
        <Compare mode="slider" position="50">
          <Image src={aPng} alt="A" />
          <Image src={bPng} alt="B" />
        </Compare>
      </div>
    ));
    await until(() => !!area()?.dataset.ppPosition, 5000, 'the slider');
    const box = area().getBoundingClientRect();
    await userEvent.click(area(), { position: { x: box.width * 0.25, y: box.height / 2 } } as any);
    await until(() => Math.abs(Number(area().dataset.ppPosition) - 25) < 0.5, 5000, 'the divider at 25 %');
  });

  test('CC-16/2 the start position', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="slider" position="30">
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
      </Compare>
    ));
    await until(() => !!area()?.dataset.ppPosition, 5000, 'the slider');
    expect(Number(area().dataset.ppPosition)).toBe(30);
  });

  test('CC-16/3 pictures side by side or in a grid: each in a cell of its own, labelled, no card', async () => {
    const t = makeHost({ auto: true });
    const side = await renderIn(t, (
      <Compare mode="side">
        <Image src={aPng} alt="Baseline" />
        <Image src={bPng} alt="Ours" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'side by side, ready');
    expect([...document.querySelectorAll('[data-kind="image"] img')].length).toBe(2);
    expect([...document.querySelectorAll('[data-kind] button')].map((b) => b.textContent)).toEqual(['Baseline', 'Ours']);
    await side.screen.unmount();

    await renderIn(t, (
      <Compare mode="grid">
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
        <Image src={cPng} alt="C" />
        <Image src={dPng} alt="D" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the grid, ready');
    expect(document.querySelectorAll('[data-kind="image"] img').length).toBe(4);
    expect(area().dataset.ppReason).toBeUndefined();
  });

  test('CC-16 pasted items show the card, with its reason, and the comparison is finished', async () => {
    const t = makeHost({ auto: true });
    // As the reading rules leave pasted HTML: plain elements, their address already written.
    await renderIn(t, (
      <Compare mode="side" still={aPng}>
        <video src="/talks/demo/media/v0.mp4" />
        <video src="/talks/demo/media/v1.mp4" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the comparison finished, failed');
    expect(document.body.textContent).toMatch(/write each item as an image line/);
    expect(area().dataset.ppReason).toMatch(/write each item as an image line/);
    expect(document.querySelectorAll('video').length).toBe(0);
  });

  test('CC-16 a pasted picture the page draws through its own picture component is pasted too', async () => {
    const t = makeHost({ auto: true });
    // The page maps a pasted <img> to the site's own picture component, not the library's Image.
    const SiteImg = (props: { src: string }) => <img src={props.src} alt="" />;
    await renderIn(t, (
      <Compare still={aPng}>
        <SiteImg src="/talks/demo/a.png" />
        <SiteImg src="/talks/demo/b.png" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the comparison finished, failed');
    expect(document.body.textContent).toMatch(/write each item as an image line/);
  });

  test('CC-16 an image line the reading rules leave a plain picture (a web address, a file outside talks/) shows the card', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare still={aPng}>
        <img src="https://example.org/a.png" alt="A" />
        <img src="../../b.png" alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the comparison finished, failed');
    expect(area().dataset.ppReason).toMatch(/not as a web address/);
    expect(document.querySelectorAll('img').length).toBe(0);
  });

  test('CC-16 a call inside a comparison is one of its items: two videos written as calls play in step', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="side" still={aPng}>
        <Video src={clipLong}>Long</Video>
        <Video src={clipShort}>Short</Video>
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 10_000, 'the videos ready');
    expect(videos().length).toBe(2);
    expect([...document.querySelectorAll('[data-kind] button')].map((b) => b.textContent)).toEqual(['Long', 'Short']);
    expect(button(/^Play$/)).toBeTruthy();
  });

  test('CC-16 a card is cleared once the items fit again in place (an edit in the live preview)', async () => {
    const t = makeHost({ auto: true });
    const ui = (mode: 'slider' | 'grid') => (
      <Compare mode={mode} still={aPng}>
        <Image src={clipLong} alt="A" />
        <Image src={clipShort} alt="B" />
        <Image src={clipShort} alt="C" />
      </Compare>
    );
    const { screen } = await renderIn(t, ui('slider'));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the card');
    await screen.rerender(<HostContext.Provider value={t.host}>{ui('grid')}</HostContext.Provider>);
    await until(() => area()?.dataset.ppState === 'ready', 10_000, 'the videos ready');
    expect(area().dataset.ppReason).toBeUndefined();
    expect(videos().length).toBe(3);
  });

  test('CC-16 a picture of the comparison that is not found shows its card, and the comparison is finished', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare still={aPng}>
        <Image src={aPng} alt="A" />
        <Image src="/talks/demo/missing.png" alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the comparison finished, failed');
    expect(area().dataset.ppReason).toBe('File not found: /talks/demo/missing.png');
    expect(document.body.textContent).toMatch(/File not found/);
  });

  test('CC-10 a comparison whose picture was not found keeps that card once it stops running (scrolled away on a page), not one asking for a build', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare still="/no/still.png">
        <Image src={aPng} alt="A" />
        <Image src="/talks/demo/missing.png" alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the not-found card');
    t.revokeAll();
    await until(() => area()?.dataset.ppState === 'idle', 5000, 'the comparison stopped');
    await new Promise((r) => setTimeout(r, 300));
    expect(document.body.textContent).toContain('File not found: /talks/demo/missing.png');
    expect(document.body.textContent).not.toMatch(/Not drawn yet/);
  });

  test('CC-16 a not-found card is cleared once its picture is no longer among the items (renamed in the live preview)', async () => {
    const t = makeHost({ auto: true });
    const ui = (second: string) => (
      <Compare still={aPng}>
        <Image src={aPng} alt="A" />
        <Image src={second} alt="B" />
      </Compare>
    );
    const { screen } = await renderIn(t, ui('/talks/demo/missing.png'));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the not-found card');
    await screen.rerender(<HostContext.Provider value={t.host}>{ui(bPng)}</HostContext.Provider>);
    await until(() => area()?.dataset.ppState === 'ready', 10_000, 'the pictures ready');
    expect(area().dataset.ppReason).toBeUndefined();
    expect(document.body.textContent).not.toMatch(/File not found/);
  });

  test('CC-17 a video of the comparison that is not found shows the not-found card, not a format the browser cannot play', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="side" still={aPng}>
        <Image src={clipShort} alt="A" />
        <Image src="/talks/demo/missing.mp4" alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 15_000, 'the comparison finished, failed');
    expect(area().dataset.ppReason).toBe('File not found: /talks/demo/missing.mp4');
  });

  test('CC-16/4 a card marks the comparison finished, with its reason, not loading', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="wipe" still={aPng}>
        <Image src={aPng} alt="A" />
        <Image src={clipShort} alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'failed', 5000, 'the comparison finished, failed');
    expect(area().dataset.ppReason).toMatch(/A divider compares two pictures or two videos; this one has a picture and a video\./);
  });

  test('CC-16/4 items that do not fit the mode', async () => {
    const t = makeHost();
    await renderIn(t, (
      <Compare mode="slider">
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
        <Image src={cPng} alt="C" />
      </Compare>
    ));
    await until(() => /divider compares/.test(document.body.textContent ?? ''), 5000, 'the card');
    expect(document.body.textContent).toMatch(/A divider compares two pictures or two videos; this one has three pictures\./);
  });

  test('CC-16/5 the divider follows a drag', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <div style={{ width: 800 }}>
        <Compare mode="slider" position="50">
          <Image src={aPng} alt="A" />
          <Image src={bPng} alt="B" />
        </Compare>
      </div>
    ));
    await until(() => !!area()?.dataset.ppPosition, 5000, 'the slider');
    const box = area().getBoundingClientRect();
    await userEvent.dragAndDrop(area(), area(), {
      sourcePosition: { x: box.width * 0.5, y: box.height / 2 },
      targetPosition: { x: box.width * 0.7, y: box.height / 2 },
    } as any);
    await until(() => Math.abs(Number(area().dataset.ppPosition) - 70) < 0.5, 5000, 'the divider at 70 %');
  });

  test('CC-16/7 three pictures with no mode: a grid of three cells', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare>
        <Image src={aPng} alt="A" />
        <Image src={bPng} alt="B" />
        <Image src={cPng} alt="C" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 5000, 'the grid');
    expect(document.querySelectorAll('[data-kind="image"] img').length).toBe(3);
    expect(area().dataset.ppPosition).toBeUndefined();
  });

  test('CC-16/6 a picture and a video share a grid', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare>
        <Image src={aPng} alt="A" />
        <Image src={clipLong} alt="B" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 10_000, 'the grid');
    expect(document.querySelectorAll('[data-kind="image"] img').length).toBe(1);
    expect(videos().length).toBe(1);
  });
});

describe('CC-17 video and synced video', () => {
  test('CC-17/1 a video stands at its start time once loaded', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Video src={clipLong} start="1.5" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 15_000, 'ready');
    const [v] = videos();
    expect(v.currentTime).toBeCloseTo(1.5, 1);
    expect(v.paused).toBe(true);
    expect(v.controls).toBe(true);
    expect(v.playsInline).toBe(true);
    expect(v.preload).toBe('metadata');
  });

  test('CC-17/2 autoplay written bare: muted and playing while live, paused after', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Video src={clipLong} autoplay="" loop="true" still={aPng} />);
    await until(() => !!videos()[0] && !videos()[0].paused, 15_000, 'playing');
    const v = videos()[0];
    expect(v.muted).toBe(true);
    expect(v.loop).toBe(true);
    t.revokeAll();
    await until(() => v.paused || !v.isConnected, 5000, 'paused');
  });

  test('CC-2/5 loop="false" written as text does not loop', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Video src={clipLong} loop="false" still={aPng} />);
    await until(() => area()?.dataset.ppState === 'ready', 15_000, 'ready');
    expect(videos()[0].loop).toBe(false);
  });

  test('CC-17/8 a format the browser cannot play', async () => {
    const t = makeHost({ auto: true });
    await renderIn(t, <Video src={clipHevc} still="/no/still.png" />);
    await until(() => area()?.dataset.ppState === 'failed', 15_000, 'failed');
    await until(() => /format does not play in the browser/.test(document.body.textContent ?? ''), 5000, 'the card');
  });

  async function comparison(mode: 'side' | 'slider' | 'wipe' = 'side', position?: string) {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    const r = await renderIn(t, (
      <Compare mode={mode} position={position} still={aPng}>
        <Image src={clipShort} alt="Short" />
        <Image src={clipLong} alt="Long" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the comparison ready');
    // The lead is the longest: the 3 s clip.
    const [short, long] = videos();
    expect(long.duration).toBeCloseTo(3, 1);
    return { t, r, short, long };
  }

  // Plays the comparison and samples how far every follower is from the lead.
  async function playAndMeasure(lead: HTMLVideoElement, followers: HTMLVideoElement[]): Promise<number> {
    await userEvent.click(button(/^play$/i));
    await until(() => !lead.paused && lead.currentTime > 0.3, 5000, 'playing');
    let worst = 0;
    for (let i = 0; i < 10 && lead.currentTime < 1.8; i++) {
      for (const f of followers) worst = Math.max(worst, Math.abs(f.currentTime - lead.currentTime));
      await new Promise((r) => setTimeout(r, 50));
    }
    return worst;
  }

  test('CC-17/3 a follower 0.7 s off is pulled back within one frame', async () => {
    const { long: lead, short: follower } = await comparison();
    await userEvent.click(button(/^play$/i));
    await until(() => !lead.paused && lead.currentTime > 0.2, 5000, 'playing');
    follower.currentTime = Math.min(lead.currentTime + 0.7, 1.9);
    await new Promise((r) => setTimeout(r, 1000));
    const offs: number[] = [];
    for (let i = 0; i < 10 && lead.currentTime < 1.8; i++) {
      offs.push(Math.abs(follower.currentTime - lead.currentTime));
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(offs.length).toBeGreaterThan(0);
    expect(Math.max(...offs)).toBeLessThanOrEqual(FRAME);
  });

  test('CC-17/12 a length the browser learns later picks the lead again', async () => {
    const { short } = await comparison();
    const scrub = () => document.querySelector('[aria-label="Position"]') as HTMLInputElement;
    expect(Number(scrub().max)).toBeCloseTo(3, 1);
    // The short clip now reports a 10 s length, as a stream whose end arrives late does.
    Object.defineProperty(short, 'duration', { configurable: true, get: () => 10 });
    short.dispatchEvent(new Event('durationchange'));
    await until(() => Number(scrub().max) === 10, 5000, 'the control bar following the new lead');
  });

  test('CC-17/5 one control bar drives all', async () => {
    const { long: lead, short } = await comparison();
    await userEvent.click(button(/^play$/i));
    await until(() => !lead.paused && lead.currentTime > 0.3, 5000, 'playing');
    await userEvent.click(button(/^pause$/i));
    await until(() => lead.paused && short.paused, 5000, 'all paused');
    const before = [lead.currentTime, short.currentTime];
    await userEvent.click(button(/next frame/i));
    await until(() => lead.currentTime > before[0], 5000, 'a step');
    expect(lead.currentTime - before[0]).toBeCloseTo(FRAME, 2);
    expect(short.currentTime - before[1]).toBeCloseTo(FRAME, 1);
    const scrub = document.querySelector('[aria-label="Position"]') as HTMLInputElement;
    setRange(scrub, lead.duration / 2);
    await until(() => Math.abs(lead.currentTime - 1.5) < 0.05, 5000, 'the lead at the middle');
    await until(() => Math.abs(short.currentTime - 1.5) < 0.05, 5000, 'the follower at the middle');
    setRange(scrub, lead.duration * 0.9);
    await until(() => Math.abs(lead.currentTime - 2.7) < 0.05, 5000, 'the lead near its end');
    await until(() => Math.abs(short.currentTime - short.duration) < 0.05, 5000, 'the follower at its own end');
  });

  test('CC-17 the control bar of a narrowed comparison stays inside it, each button on one line', async () => {
    const t = makeHost({ auto: true });
    // As the deck narrows a comparison under a slide's title: its text 32 px, its width 420 px.
    await renderIn(t, (
      <div data-testid="narrow" style={{ width: 420, fontSize: 32 }}>
        <Compare mode="wipe">
          <Image src={clipLong} alt="A" />
          <Image src={clipShort} alt="B" />
        </Compare>
      </div>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 10_000, 'the videos ready');
    const box = document.querySelector('[data-testid="narrow"]')!.getBoundingClientRect();
    const play = button(/^play$/i).getBoundingClientRect();
    const bar = button(/^play$/i).parentElement!.getBoundingClientRect();
    expect(bar.right).toBeLessThanOrEqual(box.right + 1);
    for (const label of [/previous frame/i, /next frame/i]) {
      expect(button(label).getBoundingClientRect().height, String(label)).toBeCloseTo(play.height, 0);
    }
  });

  test('CC-17/6 a shorter video holds its last frame', async () => {
    const { long: lead, short } = await comparison();
    await userEvent.click(button(/^play$/i));
    await until(() => lead.currentTime > 2.4, 8000, 'the lead past 2.4 s');
    expect(short.paused || short.ended).toBe(true);
    expect(short.currentTime).toBeGreaterThan(short.duration - 0.1);
    await new Promise((r) => setTimeout(r, 200));
    expect(short.currentTime).toBeGreaterThan(short.duration - 0.1);
  });

  test('CC-17/9 the wipe: two videos under one divider at `position`, in step', async () => {
    const { long: lead, short } = await comparison('wipe', '30');
    expect(Number(area().dataset.ppPosition)).toBe(30);
    expect(videos().length).toBe(2);
    expect(fig().textContent).toContain('Short');
    expect(fig().textContent).toContain('Long');
    expect(await playAndMeasure(lead, [short])).toBeLessThanOrEqual(FRAME);
  });

  test('CC-17/10 a grid of four videos, then three: two rows of two, labelled, in step', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    const sources = [clipLong, clipShort, clipLong, clipShort];
    for (const n of [4, 3]) {
      const { screen } = await renderIn(t, (
        <Compare mode="grid" still={aPng}>
          {sources.slice(0, n).map((src, i) => <Image key={i} src={src} alt={`V${i + 1}`} />)}
        </Compare>
      ));
      await until(() => area()?.dataset.ppState === 'ready', 20_000, `the grid of ${n} ready`);
      const vs = videos();
      expect(vs.length).toBe(n);
      const r = vs.map((v) => v.getBoundingClientRect());
      expect(new Set(r.map((x) => Math.round(x.top))).size).toBe(2);
      expect(Math.abs(r[0].top - r[1].top)).toBeLessThan(2);
      expect(r[2].top).toBeGreaterThan(r[0].bottom - 1);
      for (let i = 1; i <= n; i++) expect(fig().textContent).toContain(`V${i}`);
      // The first video is the longest (3 s), so it leads; the 2 s ones are still playing at 1.8 s.
      expect(await playAndMeasure(vs[0], vs.slice(1))).toBeLessThanOrEqual(FRAME);
      await screen.unmount();
    }
  });

  test('CC-17/11 speed for all, then one frame back', async () => {
    const { long: lead, short } = await comparison();
    const speed = document.querySelector('[aria-label="Speed"]') as HTMLSelectElement;
    await userEvent.selectOptions(speed, '0.5');
    await userEvent.click(button(/^play$/i));
    await until(() => !lead.paused && lead.currentTime > 0.3, 5000, 'playing');
    expect(lead.playbackRate).toBe(0.5);
    expect(Math.abs(short.playbackRate - 0.5)).toBeLessThanOrEqual(0.5 * 0.05 + 1e-9);
    await userEvent.click(button(/^pause$/i));
    await until(() => lead.paused && short.paused, 5000, 'all paused');
    const before = [lead.currentTime, short.currentTime];
    await userEvent.click(button(/previous frame/i));
    await until(() => lead.currentTime < before[0], 5000, 'a step back');
    expect(before[0] - lead.currentTime).toBeCloseTo(FRAME, 2);
    expect(before[1] - short.currentTime).toBeCloseTo(FRAME, 1);
  });

  test('CC-17/7 the comparison goes fullscreen as one, control bar included', async () => {
    await comparison('slider');
    const figure = fig();
    await userEvent.click(button(/fullscreen/i));
    await until(() => document.fullscreenElement === figure, 5000, 'fullscreen');
    expect(figure.contains(document.querySelector('[aria-label="Position"]'))).toBe(true);
    expect(videos().every((v) => figure.contains(v))).toBe(true);
  });

  test('CC-17/15 with sync=false side by side, each video plays on its own, with its own controls and no shared bar', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare mode="side" sync="false" still={aPng}>
        <Image src={clipShort} alt="Short" />
        <Image src={clipLong} alt="Long" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the comparison ready');
    const [first, second] = videos();
    expect(first.controls && second.controls).toBe(true);
    expect(document.querySelector('[aria-label="Video controls"]')).toBeNull();
    const at = second.currentTime;
    await first.play();
    await until(() => first.currentTime > 0.3, 5000, 'the first playing');
    expect(second.paused).toBe(true);
    expect(second.currentTime).toBe(at);
  });

  test('CC-17/16 sync=false under the divider stays synced, with its one control bar', async () => {
    await page.viewport(1280, 800);
    const t = makeHost({ auto: true });
    await renderIn(t, (
      <Compare sync="false" still={aPng}>
        <Image src={clipShort} alt="Short" />
        <Image src={clipLong} alt="Long" />
      </Compare>
    ));
    await until(() => area()?.dataset.ppState === 'ready', 20_000, 'the comparison ready');
    expect(document.querySelector('[aria-label="Video controls"]')).not.toBeNull();
    expect(videos().some((v) => v.controls)).toBe(false);
  });
});
