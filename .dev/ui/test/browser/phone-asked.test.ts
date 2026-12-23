// The width the address asks for (`?phone=380`, what `cortex phone` opens): a tab of more px than the phone has, shown as
// a phone's, is filled by a phone's layout enlarged. That is how Orca's moving pictures of the page come out sharp.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { chrome, closeChrome, doc, Hub, itemAt } from '../harness.ts';
import { pdfOf } from '../sample.ts';

const PDF = doc('add-head', 'changes/add-head/fig.pdf');
let h: Hub;
before(async () => {
  h = await Hub.start();
  h.project('demo');
  const cc = await h.agent('demo', 'add-head', 'cc');
  h.write('demo', PDF, pdfOf([['Results', 'The scale-invariant loss is lower on every split.', 'Indoor scenes gain the most.']]));
  await cc.review(PDF);
});
after(async () => { await closeChrome(); await h.stop(); });

/** Opens the page in a tab of these px. `mobile`: shown as a phone's, as Orca's `viewport --mobile` does. */
async function tab(at: string, width: number, height: number, mobile: boolean, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await (await chrome()).newContext({ viewport: null });
  try {
    const page = await context.newPage(), s = await context.newCDPSession(page);
    await s.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await page.goto(`${h.url}/${at}`);
    await page.locator('.app[data-conn="live"]').waitFor();
    await run(page);
  } finally { await context.close(); }
}
const seen = () => ({ w: innerWidth, h: innerHeight, zoom: visualViewport!.scale, phone: document.documentElement.hasAttribute('data-phone'), over: document.documentElement.scrollWidth });

test('a tab of twice the phone\'s px is laid out as the phone, drawn twice as large, also after a reload', () => tab('?phone=380#/inbox', 760, 1348, true, async (page) => {
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-phone'));
  assert.deepEqual(await page.evaluate(seen), { w: 380, h: 674, zoom: 2, phone: true, over: 380 });
  await page.reload();
  await page.locator('.app[data-conn="live"]').waitFor();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-phone'));
  assert.deepEqual(await page.evaluate(seen), { w: 380, h: 674, zoom: 2, phone: true, over: 380 });
}));

test('a PDF there is drawn for the pixels it is seen with', () => tab(`?phone=380${itemAt('demo', PDF)}`, 760, 1348, true, async (page) => {
  const drawn = () => { const c = document.querySelector<HTMLCanvasElement>('.pdf-pages canvas'); return c ? c.width / c.getBoundingClientRect().width : 0; };
  await page.waitForFunction(() => { const c = document.querySelector<HTMLCanvasElement>('.pdf-pages canvas'); return !!c && c.width / c.getBoundingClientRect().width > 1.9; }, null, { timeout: 8000 })
    .catch(async () => assert.fail(`drawn with ${await page.evaluate(drawn)} pixels a px, not 2`));
}));

test('a desk\'s window passes the asked width over: the wide layout stays', () => tab('?phone=380#/inbox', 1280, 800, false, async (page) => {
  assert.deepEqual(await page.evaluate(seen), { w: 1280, h: 800, zoom: 1, phone: false, over: 1280 });
}));
