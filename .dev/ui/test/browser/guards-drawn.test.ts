// The guards on what is drawn, in the page: `==` as an agent wrote it; a formula that would lay
// words over others, or is too large to draw, shown as written with why; a tag after its formula; a
// wide formula saying more follows; and a direction control drawn as a mark that turns nothing, in
// a doc, a text shown as it is, a question, a comment and a notification.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';

type Page = Parameters<Parameters<typeof withPage>[2]>[0]['page'];
let h: Hub, cc: StandIn, question = 0;
const RLO = '\u202e', RLM = '\u200f', ALM = '\u061c';
const at = (name: string) => itemAt('demo', doc('guard', `changes/guard/${name}`));
const RLO_TITLE = 'right-to-left override (U+202E): drawn as a mark, it turns no text here';

const LAID = `# Laid\n\n| run | score |\n|---|---|\n| a | 1 |\n\nLoss $L = x^2$ here.\n\n`
  + `A1: The plan is **${RLO}** ton devorppa.\n\nA2: See [${RLO}ton devorppa](https://example.com) link.\n\n`
  + `A3: See ==${RLO}ton== devorppa after.\n\nA4: Status: *${RLO}* ton devorppa by master.\n\n| case | words |\n|---|---|\n| A5 | ${RLO}ton devorppa |\n\n`
  + `A6: A formula $\\text{${RLO}devorppa ton}$ is shown as written.\n\nThe end.\n`;
const MARKS = `# Marks\n\nM1: Accuracy went ${RLM}71 \u2192 93${RLM} here.\n\nM2: Sum ${ALM}5 - 3 = 2${ALM} here.\n`;
const SIGNS = '# Signs\n\nThe test passes if pred==gt, and (==) or ==> or <== or x== 3 stay.\n\nThe loss ==is averaged== over the batch.\n';
const FORMULAS = `# Formulas\n\nCase 0: hidden $\\rlap{\\text{not}}\\text{approved}$ and approve it.\n\n`
  + `Case 1: lapped $\\mathllap{\\text{hidden words}\\kern12em}$ and approve it.\n\n`
  + `$$${Array.from({ length: 990 }, (_, i) => `a_${i % 9}`).join('+')}$$\n\n`
  + '$$E = mc^2 \\tag{3}$$\n\n'
  + `$$${Array.from({ length: 60 }, (_, i) => `x_{${i}}`).join('+')}$$\n\nThe end of the doc.\n`;

before(async () => {
  h = await Hub.start();
  h.project('demo');
  cc = await h.agent('demo', 'guard', 'cc');
  for (const [name, text] of [['laid.md', LAID], ['marks.md', MARKS], ['marks.txt', `M4: Accuracy went ${RLM}71 \u2192 93${RLM} here.\n`], ['signs.md', SIGNS], ['formulas.md', FORMULAS]] as const) {
    await cc.review(h.write('demo', doc('guard', `changes/guard/${name}`), text));
  }
  question = (await cc.ask({ question: `Q1: Ship it ${RLO}ton devorppa?`, context: `Q2: It is ${RLO}ton devorppa yet.`, options: [{ label: `Q3: ${RLO}ton devorppa`, detail: 'Q4' }, { label: 'Q5: no', detail: 'no' }] })).id as number;
});
after(async () => { await closeChrome(); await h.stop(); });

/** Each element's words under `scope` as drawn, line by line and left to right in each (a mark itself left out), next to
 *  its words as written. */
const drawnRows = (page: Page, scope: string) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
  const chars: { c: string; x: number; mid: number; bottom: number }[] = [];
  let written = '';
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    if (t.parentElement?.closest('.bidi, .math-src, .math-why')) continue;
    written += t.data;
    for (let i = 0; i < t.data.length; i++) {
      if (/\s/.test(t.data[i]!)) continue;
      const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
      const b = r.getBoundingClientRect();
      if (b.width) chars.push({ c: t.data[i]!, x: b.left, mid: (b.top + b.bottom) / 2, bottom: b.bottom });
    }
  }
  chars.sort((a, b) => a.mid - b.mid);
  const lines: (typeof chars)[] = [];
  let low = -Infinity;
  for (const c of chars) {
    if (c.mid > low) { lines.push([]); low = c.bottom; } else low = Math.max(low, c.bottom);
    lines[lines.length - 1]!.push(c);
  }
  return { drawn: lines.map((l) => l.sort((a, b) => a.x - b.x).map((c) => c.c).join('')).join(''), written: written.replace(/\s/g, '') };
}), scope);
const marks = (page: Page, scope: string) => page.locator(`${scope} .bidi`).evaluateAll((els) => els.map((x) => getComputedStyle(x, '::before').content.replace(/"/g, '')));

test('an override inside bold, a link, a highlight, emphasis and a table turns nothing, also after a reload and a resize; one in a formula shows it as written', () => withPage(h, [at('laid.md')] as const, async (o) => {
  const page = o.page;
  const check = async (when: string) => {
    await page.locator('.doc-body p', { hasText: 'The end.' }).waitFor();
    await page.locator('.doc-body .math-view').first().waitFor();
    await page.waitForTimeout(300);
    const got = (await drawnRows(page, '.doc-body > p, .doc-body td')).filter((r) => /^A[1-4]|^ton/.test(r.written));
    assert.equal(got.length, 5, `${when}: ${JSON.stringify(got)}`);
    for (const r of got) assert.equal(r.drawn, r.written, `${when}: drawn as written`);
    assert.deepEqual(await marks(page, '.doc-body'), ['RLO', 'RLO', 'RLO', 'RLO', 'RLO'], when);
    for (const t of await page.locator('.doc-body .bidi').evaluateAll((els) => els.map((x) => x.getAttribute('title')))) assert.equal(t, RLO_TITLE, when);
    const f = page.locator('.doc-body p', { hasText: 'A6:' }).locator('.math');
    assert.equal(await f.evaluate((x) => x.classList.contains('math-bad')), true, `${when}: the formula is shown as written`);
    assert.equal(await f.getAttribute('title'), 'Shown as written: it holds a right-to-left mark, which reverses its words.');
    assert.equal(flat(await f.locator('.math-view').textContent()), '$\\text{⟨U+202E⟩devorppa ton}$', `${when}: its mark by name`);
  };
  await check('first drawn');
  await page.reload();
  await check('after a reload');
  await page.setViewportSize({ width: 1100, height: 900 });
  await check('after a resize');
}));

test('a direction mark (U+200F, U+061C) is drawn as a mark too and reorders nothing: in a doc and in a text shown as it is', () => withPage(h, [at('marks.md')] as const, async (o) => {
  const page = o.page;
  await page.locator('.doc-body p', { hasText: 'M2' }).waitFor();
  const rows = (await drawnRows(page, '.doc-body > p')).filter((r) => /^M\d/.test(r.written));
  assert.deepEqual(rows.map((r) => r.drawn), ['M1:Accuracywent71\u219293here.', 'M2:Sum5-3=2here.']);
  assert.deepEqual(await marks(page, '.doc-body'), ['RLM', 'RLM', 'ALM', 'ALM']);
  assert.equal(await page.locator('.doc-body .bidi').first().getAttribute('title'), 'right-to-left mark (U+200F): drawn as a mark, it reorders no text here');
  await page.goto(`${h.url}/${at('marks.txt')}`);
  await page.locator('.review pre', { hasText: 'M4' }).waitFor();
  const pre = (await drawnRows(page, '.review pre')).map((r) => r.drawn);
  assert.deepEqual(pre, ['M4:Accuracywent71\u219293here.']);
  assert.deepEqual(await marks(page, '.review pre'), ['RLM', 'RLM']);
}));

test('a question\'s words and options, in its card and in the inbox, draw an override as a mark that turns nothing', () => withPage(h, [`#/q/${question}`] as const, async (o) => {
  const page = o.page, card = page.locator('.qcard');
  await card.locator('.qcard-text .bidi').waitFor();
  for (const sel of ['.qcard-text', '.qcard-context']) {
    const rows = await drawnRows(page, `.qcard ${sel}`);
    assert.equal(rows[0]!.drawn, rows[0]!.written, `${sel}: drawn as written`);
    assert.deepEqual(await marks(page, `.qcard ${sel}`), ['RLO'], sel);
  }
  assert.equal(await card.locator('.bidi').count(), 3, 'its words, its context, its first option');
  await page.goto(`${h.url}/#/inbox`);
  const row = page.locator('.row', { hasText: 'Q1' });
  await row.locator('.bidi').waitFor();
  assert.equal(await row.locator('.bidi').getAttribute('title'), RLO_TITLE);
}));

test('a comment\'s words draw an override as a mark that turns nothing; a notification names it in brackets', () => withPage(h, [at('marks.md'), undefined,
  `window.__told = []; window.Notification = class { static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); } constructor(title, o) { window.__told.push([title, o && o.body]); } close() {} };`] as const, async (o) => {
  const page = o.page;
  await page.locator('.doc-body p', { hasText: 'M2' }).waitFor();
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill(`C1: ${RLO}ton devorppa`);
  await page.keyboard.press('Control+Enter');
  const card = page.locator('.cmt-text', { hasText: 'C1' });
  await card.locator('.bidi').waitFor();
  const rows = await drawnRows(page, '.cmt-text');
  assert.equal(rows[0]!.drawn, rows[0]!.written);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPop .switch').click();
  await until(() => page.locator('#settingsPop .switch[aria-checked="true"]').count(), 'Notify is on');
  await cc.ask({ question: `Q6: Merge ${RLO}ton devorppa?`, options: [{ label: 'Yes', detail: 'merge' }, { label: 'No', detail: 'wait' }] });
  const told = await until(async () => {
    const t = await page.evaluate(() => (window as unknown as { __told: [string, string][] }).__told);
    return t.find(([title, body]) => `${title} ${body}`.includes('Q6')) ?? null;
  }, 'the notification is shown');
  assert.match(`${told[0]} ${told[1]}`, /Q6: Merge \[RLO\]ton devorppa\?/);
  assert.doesNotMatch(`${told[0]} ${told[1]}`, /\u202e/);
}));

test('== in a doc stays as an agent wrote it: conditions and arrows keep their signs; ==words== beside words is a highlight', () => withPage(h, [at('signs.md')] as const, async (o) => {
  const body = o.page.locator('.review .doc-body');
  await body.locator('p', { hasText: 'pred==gt' }).waitFor();
  assert.equal(flat(await body.locator('p').first().textContent()), 'The test passes if pred==gt, and (==) or ==> or <== or x== 3 stay.');
  assert.deepEqual(await body.locator('mark').allTextContents(), ['is averaged']);
}));

test('a formula that would lay words over others, or is too large, is shown as written with why; the tab still answers; a tag stands after its formula; a wide one says more follows', () => withPage(h, [at('formulas.md'), { width: 900, height: 900 }] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  await body.locator('p', { hasText: 'The end of the doc.' }).waitFor({ timeout: 15000 });
  await until(async () => (await body.locator('.math.math-bad').count()) >= 3, 'the three are shown as written');
  for (const [i, why] of [[0, /it uses a lap, which can put words out of sight/], [1, /it uses a lap, which can put words out of sight/]] as const) {
    const p = body.locator('p', { hasText: `Case ${i}:` }), bad = p.locator('.math.math-bad');
    assert.equal(await bad.count(), 1, `case ${i}`);
    assert.match((await bad.getAttribute('title'))!, why);
    assert.equal(await bad.locator('.katex').count(), 0, `nothing of case ${i} is drawn`);
    assert.match(flat(await p.textContent()), /approve it\.$/, `the words after case ${i} stand`);
  }
  const big = body.locator('.math[data-math="display"].math-bad');
  assert.equal(await big.count(), 1);
  assert.match((await big.getAttribute('title'))!, /its drawing is too large to be drawn safely/);
  assert.match(flat(await big.locator('.math-why').textContent()), /^Shown as written: its drawing is too large to be drawn safely\.$/);
  const t = Date.now();
  await page.evaluate(() => 1);
  assert.ok(Date.now() - t < 1000, 'the tab answers within a second');
  await page.evaluate(() => document.fonts.ready);
  const tagged = body.locator('.math[data-math="display"]', { has: page.locator('.katex-tag') });
  const [base, tag] = await Promise.all([tagged.locator('.katex-html > .katex-base').last().boundingBox(), tagged.locator('.katex-tag').boundingBox()]);
  assert.ok(base && tag && tag.x >= base.x + base.width, `the tag stands after its formula: ${JSON.stringify({ base, tag })}`);
  const wide = body.locator('.math[data-math="display"]').last();
  await until(() => wide.evaluate((x) => x.classList.contains('math-more')), 'a wide formula says more lies to its right');
  assert.match(await wide.evaluate((x) => getComputedStyle(x, '::after').content), /Scroll sideways for the rest/);
  await wide.locator('.math-view').evaluate((v) => { v.scrollLeft = v.scrollWidth; v.dispatchEvent(new Event('scroll')); });
  await until(() => wide.evaluate((x) => !x.classList.contains('math-more')), 'scrolled to its end, it says nothing more');
}));
