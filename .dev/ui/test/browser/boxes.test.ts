// Comments and boxes (19, 46, 47): every box grows with its words and none scrolls inside; a comment
// card says its kind, its age (the date and time on hover) and two lines of its passage, the whole on
// hover, with "Show the passage" when it is longer; two tabs on one file each keep the comment they
// are writing, a reload keeps it, the top bar says "Your words on plan.md · Show" while this tab
// writes on a file it does not show, and the words a closed tab left are taken by the next tab that
// opens the file.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const PLAN = doc('add-head', 'changes/add-head/plan.md'), LONG = doc('add-head', 'changes/add-head/long.md');
const at = (item: string) => itemAt('demo', item);
const ready = (page: Page, name: string) => page.locator(`.view.review[data-item="${name}"][data-ready]`).waitFor();
const LONG_LINE = 'This paragraph is long on purpose: it runs on about the encoder, the decoder, the losses, the splits, the timings and the hardware, so that its passage takes more than two lines in a comment card of the margin.';

before(async () => {
  h = await Hub.start();
  h.project('demo');
  cc = await h.agent('demo', 'add-head', 'cc');
  h.write('demo', PLAN, '# Plan\n\nRun both losses.\n');
  await cc.review(PLAN);
  h.write('demo', LONG, `# Long\n\n${LONG_LINE}\n`);
  await cc.review(LONG);
});
after(async () => { await closeChrome(); await h.stop(); });

test('a box grows with its words: thirty lines, no scroll inside; the note\'s box too', () => withPage(h, [at(PLAN)] as const, async (o) => {
  const page = o.page;
  await ready(page, PLAN);
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  const box = page.locator('.composer textarea');
  const short = (await box.boundingBox())!.height;
  await box.fill(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));
  const [sh, ch] = await box.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  assert.ok(sh <= ch + 1, `no scroll inside: ${sh} of ${ch}`);
  assert.ok((await box.boundingBox())!.height > short * 3, 'it grew');
  await page.locator('.composer button', { hasText: 'Cancel' }).click();
  await page.locator('button[data-act="approve-note"]').click();
  const note = page.locator('.note-box textarea');
  await note.fill(Array.from({ length: 12 }, (_, i) => `step ${i + 1}`).join('\n'));
  const [nh, nc] = await note.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  assert.ok(nh <= nc + 1, `the note's box has no scroll inside: ${nh} of ${nc}`);
  await note.press('Escape');
  await page.locator('.note-box').waitFor({ state: 'detached' });
}));

test('a comment card: its kind, its age with the date and time on hover, two lines of a long passage, the whole on hover, and Show the passage', () => withPage(h, [at(LONG)] as const, async (o) => {
  const page = o.page;
  await ready(page, LONG);
  await selectWords(page, '.review .doc-body', 'This paragraph', 'margin.');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Cut it.');
  await page.locator('.composer textarea').press('Control+Enter');
  const card = page.locator('.cmt[data-draft]');
  assert.equal(flat(await card.locator('.cmt-kind').textContent()), 'Comment');
  assert.equal(flat(await card.locator('.cmt-age').textContent()), 'just now');
  assert.ok(((await card.locator('.cmt-age').getAttribute('title')) ?? '').length > 8, 'the date and time on hover');
  const quote = card.locator('.cmt-quote');
  assert.equal(await quote.getAttribute('title'), LONG_LINE, 'the whole passage on hover');
  const lines = await quote.evaluate((el) => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
  assert.ok(lines <= 2, `two lines shown: ${lines}`);
  await card.locator('button', { hasText: 'Show the passage' }).click();
  assert.ok(await quote.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'the whole passage shown');
  await card.locator('button', { hasText: 'Show less' }).waitFor();
}));

test('two tabs on one file each keep the comment they write; a reload keeps it; the bar names words on a file not shown', () => withPage(h, [at(PLAN)] as const, async (o) => {
  const a = o.page, b = await o.context.newPage();
  await ready(a, PLAN);
  await a.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await a.locator('.composer textarea').fill('From tab A');
  await b.goto(`${h.url}/${at(PLAN)}`);
  await ready(b, PLAN);
  await b.waitForTimeout(300);
  assert.equal(await b.locator('.composer').count(), 0, 'tab B takes nothing of the open tab A');
  await b.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await b.locator('.composer textarea').fill('From tab B');
  await a.reload();
  await ready(a, PLAN);
  await until(async () => (await a.locator('.composer textarea').inputValue().catch(() => '')) === 'From tab A', 'tab A keeps its words over a reload');
  assert.equal(await b.locator('.composer textarea').inputValue(), 'From tab B');
  // tab A goes to another file: the bar names its words; Show brings them back
  await a.goto(`${h.url}/${at(LONG)}`);
  await ready(a, LONG);
  await a.locator('.writing-row', { hasText: 'Your words on plan.md' }).waitFor();
  await a.locator('.writing-row button', { hasText: 'Show' }).click();
  await until(async () => (await a.locator('.composer textarea').inputValue().catch(() => '')) === 'From tab A', 'Show opens the file with the words');
  assert.equal(await a.locator('.writing-row').count(), 0);
  // tab B closes with its words: the next tab to open the file takes them
  await b.close();
  const c = await o.context.newPage();
  await c.goto(`${h.url}/${at(PLAN)}`);
  await ready(c, PLAN);
  await until(async () => (await c.locator('.composer textarea').inputValue().catch(() => '')) === 'From tab B', 'a closed tab\'s words are taken');
  await c.locator('.composer button', { hasText: 'Cancel' }).click();
  await a.locator('.composer button', { hasText: 'Cancel' }).click();
}));
