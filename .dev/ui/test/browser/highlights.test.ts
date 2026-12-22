// The highlights written in a document (`<mark style="background: #FFD40080;">`, Zotero's eight colours at half
// strength, as a paper's read writes them) are drawn strong, in the page's own colour for each, in both
// themes, with near-black text on them; a mark of no colour is the yellow. A comment's passage is drawn otherwise: a
// line in two bands under it, an edge of the sheet's colour and the comment's line, which stands apart from each of
// the eight highlights (broken while the comment is not sent), never a fill a highlight could be taken for; a highlight
// under it keeps its own colour.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { closeChrome, doc, Hub, itemAt, selectWords, until, withPage } from '../harness.ts';

let h: Hub;
const P = 'depth', W = 'read', ITEM = doc(W, 'notes/paper.md');
const WRITTEN = { yellow: 'FFD400', red: 'FF6666', green: '5FB236', blue: '2EA8E5', purple: 'A28AE5', magenta: 'E56EEE', orange: 'F19837', grey: 'AAAAAA' };
const STRONG = {
  light: { yellow: [255, 230, 62], red: [255, 150, 147], green: [164, 232, 109], blue: [121, 208, 253], purple: [191, 172, 250], magenta: [243, 152, 235], orange: [255, 177, 96], grey: [202, 202, 202] },
  dark: { yellow: [238, 209, 51], red: [246, 132, 130], green: [140, 213, 94], blue: [100, 188, 237], purple: [173, 152, 235], magenta: [223, 134, 215], orange: [245, 157, 79], grey: [177, 177, 177] },
};
const TEXT = `# A paper\n\n${Object.entries(WRITTEN).map(([k, v]) => `Before <mark style="background: #${v}80;">the ${k} words marked here</mark> after.`).join('\n\n')}\n\nAnd <mark>a mark of no colour</mark> too.\n`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  const a = await h.agent(P, W, 'cc');
  h.write(P, ITEM, TEXT);
  await a.review(ITEM);
});
after(async () => { await closeChrome(); await h.stop(); });

const rgb = (c: number[]) => `rgb(${c.join(', ')})`;
const lum = (c: number[]) => { const v = c.map((x) => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!; };
const contrast = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const drawn = (page: Page) => page.locator('.review[data-ready] .doc-body').evaluate((body) => [...body.querySelectorAll('mark')].map((m) => {
  const cs = getComputedStyle(m), n = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  return { cls: m.className, bg: cs.backgroundColor, ink: n(cs.color), fill: n(cs.backgroundColor) };
}));
const theme = async (page: Page, to: 'Light' | 'Dark') => {
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPop').getByRole('button', { name: to }).click();
  await page.keyboard.press('Escape');
};

test(`the eight highlight colours are drawn at the page's strong values, in the light and the dark theme, the text on each at 7:1 or more; a mark of no colour is the yellow`, () => withPage(h, [itemAt(P, ITEM), { width: 1440, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body mark').first().waitFor();
  for (const t of ['light', 'dark'] as const) {
    if (t === 'dark') await theme(page, 'Dark');
    await until(async () => (await page.locator('body').getAttribute('data-theme')) === t, `the ${t} theme`);
    const marks = await drawn(page);
    assert.deepEqual(marks.map((m) => [m.cls, m.bg]), [...Object.entries(STRONG[t]).map(([k, c]) => [`hl-${k}`, rgb(c)]), ['', rgb(STRONG[t].yellow)]], `${t}: each colour its own strong value`);
    for (const m of marks) assert.ok(contrast(m.ink, m.fill) >= 7, `${t}: the text on ${m.cls || 'a plain mark'} at ${contrast(m.ink, m.fill).toFixed(1)}:1`);
  }
}));

/** The colours painted in a column of pixels under a comment's mark on the page: the highlight (or the ground) just
 *  above its line, the edge band and the line band, sampled on the first dash and read back through a canvas. */
const bands = async (page: Page, mark: Locator) => {
  await mark.scrollIntoViewIfNeeded();
  const r = (await mark.evaluate((m) => { const b = m.getClientRects()[0]!; return { x: b.left, bottom: b.bottom }; }));
  const clip = { x: Math.floor(r.x) + 1, y: Math.floor(r.bottom) - 9, width: 4, height: 9 };
  // (the letters are left out: in some fonts one reaches down to the row above the line)
  const png = (await page.screenshot({ clip, style: '.doc-body * { -webkit-text-fill-color: transparent !important; }' })).toString('base64');
  const rows = await page.evaluate(async (data) => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
    return [...Array(img.height).keys()].map((y) => [...g.getImageData(1, y, 1, 1).data].slice(0, 3));
  }, png);
  // from the foot up: rows 8..6 the line (3 px), 5..4 the edge (2 px), 2 the highlight above it (rounding spares a row)
  return { line: rows[7]!, edge: rows[4]!, above: rows[1]! };
};

test('a comment\'s passage: a line in two bands under it, told apart from each of the eight highlights and from plain words, in both themes, sent or not, never a fill', () => withPage(h, [itemAt(P, ITEM), { width: 1440, height: 900 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body mark').first().waitFor();
  for (const k of [...Object.keys(WRITTEN), 'no colour']) {
    await selectWords(page, '.review .doc-body', k === 'no colour' ? 'a mark of' : `${k} words`, k === 'no colour' ? 'colour' : 'marked');
    await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
    await page.locator('.composer textarea').fill(`On the ${k}.`);
    await page.locator('.composer textarea').press('Control+Enter');
  }
  await selectWords(page, '.review .doc-body', 'Before', 'Before');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('On plain words.');
  await page.locator('.composer textarea').press('Control+Enter');
  const marks = page.locator('.review .doc-body mark.hl[data-draft]');
  await until(async () => (await marks.count()) === 10, 'ten comments marked');
  for (const t of ['light', 'dark'] as const) {
    if (t === 'dark') await theme(page, 'Dark');
    await until(async () => (await page.locator('body').getAttribute('data-theme')) === t, `the ${t} theme`);
    for (const sent of [false, true]) {
      if (sent) await page.evaluate(() => { for (const m of document.querySelectorAll<HTMLElement>('.review .doc-body mark.hl')) delete m.dataset.draft; });
      for (let i = 0; i < 10; i++) {
        const mark = page.locator('.review .doc-body mark.hl').nth(i);
        const under = await mark.evaluate((m) => { const u = m.closest('mark:not(.hl)'); return u ? (u.className || 'plain mark') : 'plain words'; });
        const b = await bands(page, mark), on = `${t}, ${sent ? 'solid' : 'broken'}, on ${under}`;
        assert.ok(contrast(b.line, b.edge) >= 3, `${on}: the line against its edge at ${contrast(b.line, b.edge).toFixed(1)}:1 (${b.line} on ${b.edge})`);
        const apart = Math.max(contrast(b.line, b.above), contrast(b.edge, b.above));
        assert.ok(apart >= 3, `${on}: a band of the line stands 3:1 or more against what lies over it: ${apart.toFixed(1)}:1 (${b.line}, ${b.edge} under ${b.above})`);
      }
      const fill = await page.locator('.review .doc-body mark.hl-red mark.hl').evaluate((m) => getComputedStyle(m).backgroundColor);
      assert.equal(fill, 'rgba(0, 0, 0, 0)', `${t}: no fill a highlight could be taken for`);
    }
    // the highlight keeps its own colour under a comment, untinted
    const marks2 = await drawn(page);
    assert.deepEqual(marks2.filter((m) => m.cls.startsWith('hl-')).map((m) => [m.cls, m.bg]), Object.entries(STRONG[t]).map(([k, c]) => [`hl-${k}`, rgb(c)]));
    await page.evaluate(() => { for (const m of document.querySelectorAll<HTMLElement>('.review .doc-body mark.hl')) m.dataset.draft = ''; });
  }
  // unsent, the line is broken: along it the line's colour and the ground alternate
  const along = await page.locator('.review .doc-body mark.hl-orange mark.hl').evaluate((m) => getComputedStyle(m).backgroundImage);
  assert.match(along, /^repeating-linear-gradient\(to right, (rgb\([^)]+\)) 0px, \1 6px, rgba\(0, 0, 0, 0\) 0px, rgba\(0, 0, 0, 0\) 10px\)/, 'a broken line, 6 px on and 4 off');
}));
