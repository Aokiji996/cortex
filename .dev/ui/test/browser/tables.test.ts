// A table's width (styles/layout.css, "tables"; styles/doc.css): never wider than the text, nor than `--table-share` of
// it; a narrow table keeps to its content's width at the text's left edge (`--table-fit: content`, the default), a wide
// one takes the width and scrolls inside itself. The gear's Layout part tries the two live (src/tune.ts): kept in this
// browser over a reload, and Reset gives the built-in values back.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, Hub, itemAt, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'depth', W = 'tables', ITEM = doc(W, 'changes/tables/results.md');
const PROSE = 'The runs below were trained on the indoor split for one hundred and twenty epochs each, with the same seed, and are compared on the depth error and on the error of the normals.';
const WIDE = `| Run | Encoder | Decoder | Loss weights | Augmentation | Best epoch | Depth error | Normal error | Notes |\n|---|---|---|---|---|---|---|---|---|\n| r-01 | ViT-B/16 pretrained on ImageNet-21k | DPT head with four stages | 1.0 depth, 0.5 normals | flips, colour jitter | 87 | 0.091 | 17.4 | The first run, slow at first |\n`;
const TEXT = `# Results\n\n${PROSE}\n\n| Setting | Value |\n|---|---|\n| Learning rate | 3e-4 |\n| Batch size | 64 |\n\n${PROSE}\n\n${WIDE}\n${PROSE}\n`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  const a = await h.agent(P, W, 'cc');
  h.write(P, ITEM, TEXT);
  await a.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

/** The text's width and left edge (a paragraph's), and each table's width, left edge and whether it scrolls. */
const measure = (page: Page) => page.locator('.review[data-ready] .doc-body').evaluate((body) => {
  const p = body.querySelector(':scope > p')!.getBoundingClientRect();
  const [narrow, wide] = [...body.querySelectorAll<HTMLElement>('.table-wrap')].map((t) => {
    const r = t.getBoundingClientRect();
    return { w: Math.round(r.width), left: Math.round(r.left - p.left), scrolls: t.scrollWidth > t.clientWidth + 1 };
  });
  return { text: Math.round(p.width), narrow: narrow!, wide: wide! };
});
const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
const near = (a: number, b: number, by = 2) => Math.abs(a - b) <= by;

test('by default a narrow table keeps to its content\'s width at the text\'s left edge, and a wide one is the text\'s width and scrolls inside itself', () => withPage(h, [itemAt(P, ITEM), { width: 1920, height: 900 }] as const, async (o) => {
  const page = o.page;
  for (const width of [1920, 1280, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await settle(page);
    const m = await measure(page);
    assert.ok(m.narrow.w < m.text * 0.5 && m.narrow.w >= 2 * 150, `at ${width} px the narrow table keeps to its content: ${m.narrow.w} of ${m.text}`);
    assert.deepEqual({ left: m.narrow.left, scrolls: m.narrow.scrolls }, { left: 0, scrolls: false }, `at ${width} px`);
    assert.ok(near(m.wide.w, m.text) && m.wide.left === 0 && m.wide.scrolls, `at ${width} px the wide table: ${JSON.stringify(m.wide)} in ${m.text}`);
  }
}));

test('the table\'s width follows its variables: a share of the text\'s width, and every table at it when they stretch', () => withPage(h, [itemAt(P, ITEM), { width: 1920, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body .table-wrap').first().waitFor();
  const text = (await measure(page)).text;
  await page.evaluate(() => document.documentElement.style.setProperty('--table-share', '0.6'));
  await settle(page);
  let m = await measure(page);
  assert.ok(near(m.wide.w, text * 0.6) && m.wide.scrolls, `the wide table at 60% of the text: ${m.wide.w} of ${text}`);
  assert.ok(m.narrow.w < text * 0.5, 'the narrow one still keeps to its content');
  await page.evaluate(() => document.documentElement.style.setProperty('--table-fit', 'stretch'));
  await settle(page);
  m = await measure(page);
  assert.ok(near(m.narrow.w, text * 0.6) && near(m.wide.w, text * 0.6), `stretched, both at 60%: ${m.narrow.w}, ${m.wide.w}`);
  await page.evaluate(() => { document.documentElement.style.setProperty('--table-share', '1'); });
  await settle(page);
  m = await measure(page);
  assert.ok(near(m.narrow.w, text) && near(m.wide.w, text), `stretched at the full width: ${m.narrow.w}, ${m.wide.w} of ${text}`);
}));

test('the gear\'s Layout part: the table\'s width from 50% to 100% and the narrow table\'s fit, live, kept in this browser over a reload, and Reset gives the built-in values back', () => withPage(h, [itemAt(P, ITEM), { width: 1920, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body .table-wrap').first().waitFor();
  const first = await measure(page), text = first.text;
  await page.locator('#settingsBtn').click();
  const pop = page.locator('#settingsPop'), share = pop.locator('#tuneShare'), fit = pop.getByRole('checkbox', { name: 'A narrow table keeps to its content' }), reset = pop.getByRole('button', { name: 'Reset' });
  assert.deepEqual(await pop.locator('.pop-row .lbl b').allTextContents(), ['Notify', 'Theme', 'Layout', 'Keys']);
  assert.deepEqual(await share.evaluate((x: HTMLInputElement) => [x.min, x.max, x.step, x.value]), ['50', '100', '5', '100']);
  assert.equal(await pop.locator('.tune-val').textContent(), '100%');
  assert.equal(await fit.isChecked(), true);
  assert.equal(await reset.isDisabled(), true, 'nothing tried: nothing to reset');
  await share.fill('70');
  assert.equal(await pop.locator('.tune-val').textContent(), '70%');
  let m = await measure(page);
  assert.ok(near(m.wide.w, text * 0.7), `the wide table at once at 70%: ${m.wide.w} of ${text}`);
  assert.ok(m.narrow.w < text * 0.5);
  await fit.uncheck();
  m = await measure(page);
  assert.ok(near(m.narrow.w, text * 0.7), `the narrow table stretched to 70%: ${m.narrow.w}`);
  assert.deepEqual(JSON.parse((await page.evaluate(() => localStorage.getItem('hub-ui-layout')))!), { tableShare: 0.7, tableFit: 'stretch' });
  // the keyboard moves the slider by its steps
  await share.focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await pop.locator('.tune-val').textContent(), '65%');
  await page.reload();
  await page.locator('.review[data-ready] .doc-body .table-wrap').first().waitFor();
  m = await measure(page);
  assert.ok(near(m.narrow.w, text * 0.65) && near(m.wide.w, text * 0.65), `kept over a reload: ${m.narrow.w}, ${m.wide.w}`);
  await page.locator('#settingsBtn').click();
  await reset.click();
  m = await measure(page);
  assert.deepEqual(m, first, 'Reset: the built-in values');
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-layout')), null);
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--table-share')), '');
  assert.equal(await share.inputValue(), '100');
  assert.equal(await fit.isChecked(), true);
  // a kept value the page cannot read is nothing tried
  await page.evaluate(() => localStorage.setItem('hub-ui-layout', '{"tableShare":"wide","tableFit":7}'));
  await page.reload();
  await page.locator('.review[data-ready] .doc-body .table-wrap').first().waitFor();
  await until(async () => JSON.stringify(await measure(page)) === JSON.stringify(first), 'the built-in widths');
}));
