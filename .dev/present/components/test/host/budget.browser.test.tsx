// CC-4 the page's live budget, on a real scrolled area with the browser's IntersectionObserver.
import { afterEach, describe, expect, test } from 'vitest';
import { createLiveBudget } from '../../src/host/budget';
import { until } from '../components/harness';

const PITCH = 300; // each box 250 px tall, 50 px apart

let area: HTMLDivElement | undefined;
afterEach(() => area?.remove());

// A scrolled area of `height` px holding 24 boxes, and the grant state of each box.
function page(height: number) {
  area = document.createElement('div');
  area.style.cssText = `height:${height}px;overflow:auto;position:relative`;
  const boxes = Array.from({ length: 24 }, (_, i) => {
    const b = document.createElement('div');
    b.style.cssText = `position:absolute;left:0;top:${i * PITCH}px;width:100px;height:250px`;
    area!.appendChild(b);
    return b;
  });
  const spacer = document.createElement('div');
  spacer.style.cssText = `position:absolute;top:${24 * PITCH + 2000}px;height:1px;width:1px`;
  area.appendChild(spacer);
  document.body.appendChild(area);
  const granted = boxes.map(() => false);
  const revokes = boxes.map(() => 0);
  return { area, boxes, granted, revokes, live: () => granted.flatMap((g, i) => (g ? [i] : [])) };
}

function ask(requestLive: ReturnType<typeof createLiveBudget>, p: ReturnType<typeof page>, order: number[]) {
  return Object.fromEntries(order.map((i) => [i, requestLive(p.boxes[i], (live) => {
    if (!live && p.granted[i]) p.revokes[i]++;
    p.granted[i] = live;
  })]));
}

const settle = () => new Promise((r) => setTimeout(r, 300));

describe('CC-4 the page\'s live budget', () => {
  test('CC-4/1 near the screen only', async () => {
    const p = page(500);
    const budget = createLiveBudget({ root: p.area });
    ask(budget, p, [...Array(24).keys()]);
    await until(() => p.live().length === 3, 5000, 'three live');
    await settle();
    expect(p.live()).toEqual([0, 1, 2]);
  });

  test('CC-4/2 the cap: 8 of 15 near, the first 8 to ask', async () => {
    const p = page(4300);
    const budget = createLiveBudget({ root: p.area });
    ask(budget, p, [...Array(24).keys()].reverse());
    await until(() => p.live().length === 8, 5000, 'eight live');
    await settle();
    expect(p.live()).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
  });

  test('CC-4/3 leaving frees a grant for the longest-waiting near one', async () => {
    const p = page(500);
    const budget = createLiveBudget({ root: p.area, max: 2 });
    ask(budget, p, [...Array(24).keys()]);
    await until(() => p.live().length === 2, 5000, 'two live');
    expect(p.live()).toEqual([0, 1]);
    p.area.scrollTop = 460;
    await until(() => !p.granted[0], 5000, 'box 0 revoked');
    await until(() => p.granted[2], 5000, 'box 2 granted');
    await settle();
    expect(p.live()).toEqual([1, 2]);
    expect(p.revokes[0]).toBe(1);
  });

  test('CC-4/4 withdrawing frees a grant', async () => {
    const p = page(500);
    const budget = createLiveBudget({ root: p.area, max: 2 });
    const withdraw = ask(budget, p, [...Array(24).keys()]);
    await until(() => p.live().length === 2, 5000, 'two live');
    withdraw[0]();
    await until(() => p.granted[2], 5000, 'box 2 granted');
    expect(p.granted.filter((g, i) => g && i !== 0).length).toBe(2);
  });

  test('CC-4/5 one that runs is let go only beyond a wider band, 500 px, than it was granted in', async () => {
    const p = page(500);
    ask(createLiveBudget({ root: p.area }), p, [0]);
    await until(() => p.granted[0], 5000, 'box 0 live');
    p.area.scrollTop = 250 + 480; // its lower edge 480 px over the area
    await settle();
    expect(p.granted[0]).toBe(true);
    p.area.scrollTop = 250 + 520;
    await until(() => !p.granted[0], 5000, 'box 0 let go');
    p.area.scrollTop = 250 + 480; // inside the wider band is not near enough to be granted
    await settle();
    expect(p.granted[0]).toBe(false);
  });

  test('CC-4/6 near counts from an area that scrolls inside the window too', async () => {
    const p = page(300);
    ask(createLiveBudget(), p, [...Array(24).keys()]);
    await until(() => p.live().length === 2, 5000, 'the one in sight and the one 200 px under it');
    await settle();
    expect(p.live()).toEqual([0, 1]);
  });

  test('CC-4 the cap is 8 by default', async () => {
    const p = page(8000);
    const budget = createLiveBudget({ root: p.area });
    ask(budget, p, [...Array(24).keys()]);
    await until(() => p.live().length === 8, 5000, 'eight live');
    await settle();
    expect(p.live().length).toBe(8);
  });
});
