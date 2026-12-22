// Explain and Approve on a passage (15): words selected offer Comment, Explain and Approve; Alt+A on
// a selected proposal adds one unsent `approve` with its passage, marked with a green double line,
// however fast it is pressed; Explain may be sent with no words ("Explain this passage"); Alt+E in
// the box of a new comment makes it an Explain; a region drawn on a PDF offers the same three; the
// hub keeps each comment's kind and gives it to the worktree's holder, and the page shows none of
// them once sent.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { pdfOf } from '../sample.ts';

let h: Hub, cc: StandIn;
const DOC = doc('add-head', 'changes/add-head/proposal.md'), PDF = doc('add-head', 'changes/add-head/fig.pdf');
const at = (item: string) => itemAt('demo', item);
const item = (name: string) => h.item('demo', name);
const ready = (page: Page, name: string) => page.locator(`.view.review[data-item="${name}"][data-ready]`).waitFor();

before(async () => {
  h = await Hub.start();
  h.project('demo');
  cc = await h.agent('demo', 'add-head', 'cc');
  h.write('demo', DOC, '# Proposal\n\nFirst proposal: use the scale-invariant loss.\n\nSecond proposal: freeze the encoder for five epochs.\n\nThird proposal: train on the indoor split.\n');
  await cc.review(DOC);
  h.write('demo', PDF, pdfOf([['Results', 'The scale-invariant loss is lower on every split.', 'Indoor scenes gain the most.']]));
  await cc.review(PDF);
});
after(async () => { await closeChrome(); await h.stop(); });

test('words selected offer Comment, Explain and Approve; Alt+A adds one Approve on the passage, however fast it is pressed; Explain goes with no words', () => withPage(h, [at(DOC)] as const, async (o) => {
  const page = o.page;
  await ready(page, DOC);
  await selectWords(page, '.review .doc-body', 'Second proposal', 'epochs.');
  const menu = page.locator('.sel-menu');
  await menu.waitFor();                                  // the menu comes a moment after the mouse is let go
  assert.deepEqual((await menu.locator('button').allTextContents()).map(flat), ['Comment', 'Explain', 'Approve']);
  await page.keyboard.down('Alt');
  for (let i = 0; i < 4; i++) await page.keyboard.press('a');
  await page.keyboard.up('Alt');
  await page.locator('.cmt[data-draft][data-kind="approve"]').waitFor();
  assert.equal(await page.locator('.cmt[data-draft]').count(), 1, 'rapid presses add once');
  assert.match(flat(await page.locator('.cmt[data-draft]').textContent()), /^Approve/);
  assert.match(flat(await page.locator('.cmt[data-draft] .cmt-quote').textContent()), /Second proposal: freeze the encoder for five epochs\./);
  await page.locator('mark.hl[data-draft][data-kind="approve"]').first().waitFor();
  assert.equal(await page.locator('mark.hl[data-kind="approve"]').first().evaluate((el) => getComputedStyle(el).borderBottomStyle), 'double', 'a green double line');
  // Explain from the menu, with no words
  await selectWords(page, '.review .doc-body', 'Third proposal', 'split.');
  await menu.locator('button', { hasText: 'Explain' }).click();
  const box = page.locator('.composer textarea');
  assert.equal(await box.getAttribute('placeholder'), 'What is unclear here? (optional)');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.cmt[data-draft][data-kind="explain"]', { hasText: 'Explain this passage' }).waitFor();
  // Alt+E inside the box of a new comment makes it an Explain, its words kept
  await selectWords(page, '.review .doc-body', 'First proposal', 'loss.');
  await menu.locator('button', { hasText: 'Comment' }).click();
  await box.fill('Why this one?');
  await box.press('Alt+e');
  await page.locator('.composer[data-kind="explain"]').waitFor();
  assert.equal(await box.inputValue(), 'Why this one?');
  await box.press('Control+Enter');
  assert.deepEqual(await page.locator('.cmt[data-draft]').evaluateAll((els) => els.map((x) => x.getAttribute('data-kind'))), ['approve', 'explain', 'explain']);
  assert.equal((await item(DOC)).comments.length, 0, 'nothing reached the hub');
  await page.locator('.topbar button[data-act="send"]').click();
  await until(async () => (await item(DOC))?.comments?.length === 3, 'the hub holds the three');
  const kept = (await item(DOC)).comments.map((c: { kind: string; text: string; anchor: { quote: string } }) => [c.kind, c.text, c.anchor.quote]);
  assert.deepEqual(kept, [
    ['approve', 'Approve', 'Second proposal: freeze the encoder for five epochs.'],
    ['explain', 'Explain this passage', 'Third proposal: train on the indoor split.'],
    ['explain', 'Why this one?', 'First proposal: use the scale-invariant loss.'],
  ]);
  await noCommentShown(page, 'demo', DOC, 3);          // sent: neither a card nor a mark of any of the three
  // the worktree's holder reads each with its kind and its passage
  const got = await cc.read();
  assert.deepEqual(got.comments.map((x: { item: string }) => x.item), [DOC]);
  assert.deepEqual(got.comments[0].comments.map((c: { kind: string; anchor: { lines: number[] } }) => [c.kind, c.anchor.lines]), [['approve', [5, 5]], ['explain', [7, 7]], ['explain', [3, 3]]]);
}));

test('a region drawn on a PDF opens the same menu where the drawing ended; Approve adds an unsent Approve on the region', () => withPage(h, [at(PDF)] as const, async (o) => {
  const page = o.page;
  const pg = page.locator('.pdf-sheet[data-at="0"] .pdf-pg');
  await pg.locator('.textLayer').waitFor();
  const b = (await pg.boundingBox())!;
  await page.locator('.pdf-mark').click();
  await page.mouse.move(b.x + 0.08 * b.width, b.y + 0.08 * b.height);
  await page.mouse.down();
  await page.mouse.move(b.x + 0.7 * b.width, b.y + 0.14 * b.height, { steps: 6 });
  await page.mouse.up();
  const menu = page.locator('.sel-menu[data-region]');
  await menu.waitFor();
  assert.deepEqual((await menu.locator('button').allTextContents()).map(flat), ['Comment', 'Explain', 'Approve']);
  const box = (await menu.boundingBox())!;
  assert.ok(Math.abs(box.x - (b.x + 0.7 * b.width)) < 320 && box.y >= b.y, 'the menu stands where the drawing ended');
  await menu.locator('button', { hasText: 'Approve' }).click();
  await page.locator('.cmt[data-draft][data-kind="approve"]').waitFor();
  await page.locator('.pdf-region[data-draft][data-kind="approve"]').waitFor();
  assert.match(flat(await page.locator('.cmt[data-draft] .cmt-where').textContent()), /^ApprovePage 1/);
  await page.locator('.cmt[data-draft] button[data-act="remove"]').click();
}));
