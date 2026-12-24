// A review in a phone's window (src/ui/phone-review.tsx, src/phone-tap.ts): comments made by taps alone, master's decision
// in the foot, the comments and what the file says each in a view of its own. The taps are Orca's (test/phone.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';
import { ON_ITS_SIDE, onPhone, PHONE, tap, tapAt, tapWord, tooSmall, write } from '../phone.ts';

let h: Hub, cc: StandIn;
const P = 'depth', W = 'add-head';
const file = async (name: string, text: string) => { h.write(P, doc(W, `changes/add-head/${name}`), text); await cc.review(doc(W, `changes/add-head/${name}`)); return doc(W, `changes/add-head/${name}`); };
const FILL = Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1} of what the head is trained on, and why it waits.`).join('\n\n');
const TEXT = `# Design

${FILL}

A second head beside the first, read in [the notes](notes.md) and in [the plan](plan.md), waits for the depth head.

- one item
  - an item inside it
- two items

| Loss | AbsRel |
|---|---|
| L1 | 0.112 |

深度头先训练，再训练法线头。

The last words.
`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  cc = await h.agent(P, W, 'cc');
});
after(async () => { await closeChrome(); await h.stop(); });

const ready = (page: Page) => page.locator('.view.review[data-ready]').waitFor();
const seen = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible');
/** Which of the three views is seen: exactly one, whatever is open. */
const view = async (page: Page) => {
  const on = (await Promise.all((['.rv-main', '.margin', '.ph-file'] as const).map(async (sel) => ((await page.locator(sel).count()) && await seen(page, sel) ? sel : '')))).filter(Boolean);
  assert.equal(on.length, 1, `one view at a time: ${on.join(', ')}`);
  return on[0];
};
const says = async (page: Page) => flat(await page.locator('.ph-foot .ph-says').textContent());
const comments = async (item: string) => ((await h.item(P, item)).comments as { text: string; kind?: string; anchor: { lines: [number, number]; quote: string } }[]);

test('a comment by taps: a paragraph, Comment, the words, Add; back at the same place of the text; then Send', async () => {
  const item = await file('design.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page, pane = page.locator('.rv-main .pane-scroll');
    await ready(page);
    assert.equal(await view(page), '.rv-main');
    // the tap lands on the paragraph's own words, though a link stands near them
    await tapWord(page, '.doc-body', 'waits for the depth');
    await page.locator('[data-tap]').waitFor();
    assert.equal(await says(page), 'This paragraph · line 51');
    assert.equal(await page.locator('[data-act="approve"], [data-act="reject"]').count(), 0, 'the decision has left its place to what is picked');
    const top = await pane.evaluate((el) => el.scrollTop);
    await tap(page, '[data-act="sel-comment"]');
    await until(async () => (await view(page)) === '.margin', 'the comments fill the window');
    await until(() => page.evaluate(() => document.activeElement?.matches('.composer textarea')), 'the box has the focus: what is typed goes into it');
    const box = (await page.locator('.composer textarea').boundingBox())!;
    assert.ok(box.y + box.height < 330, `the box stands in the upper half, over a phone's keys: ${box.y + box.height}`);
    assert.match(flat(await page.locator('.composer .cmt-quote').textContent()), /^A second head beside the first, read in the notes/);
    assert.deepEqual(await tooSmall(page), []);
    await write(page, 'Say which split.');
    await tap(page, '.composer .btn-primary');
    assert.equal(await view(page), '.rv-main');
    assert.equal(await pane.evaluate((el) => el.scrollTop), top, 'the text stands where it was left');
    assert.match(flat(await page.locator('.toast').textContent()), /waits for the Send/);
    assert.equal(flat(await page.locator('.ph-count').textContent()), '1');
    assert.ok(await page.locator('.doc-body mark.hl[data-draft]').count() > 0, 'its words are marked');
    await tap(page, '.send-btn[data-n="1"]');
    await until(async () => (await comments(item)).length === 1, 'the hub has it');
  });
  const [c] = await comments(item);
  assert.equal(c!.text, 'Say which split.');
  assert.deepEqual(c!.anchor.lines, [51, 51]);
  assert.equal(c!.anchor.quote, 'A second head beside the first, read in the notes and in the plan, waits for the depth head.');
});

test('Pick words: the first and the last word tapped, in any order, are the passage; a link among them leads nowhere meanwhile; Explain and Approve take them', async () => {
  const item = await file('words.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page;
    await ready(page);
    await tapWord(page, '.doc-body', 'waits for the depth');
    await tap(page, '[data-act="pick-words"]');
    assert.equal(await says(page), 'Tap the first word');
    await tapWord(page, '.doc-body', 'plan');
    assert.equal(await says(page), 'Tap the last word');
    await tapWord(page, '.doc-body', 'first');
    assert.equal(await says(page), '“first, read in the notes and in the plan”');
    assert.equal(new URL(page.url()).hash, itemAt(P, item), 'no link was followed');
    await tap(page, '[data-act="sel-explain"]');
    await tap(page, '.composer .btn-primary');                 // Explain needs no words
    // words of a text written without spaces
    await tapWord(page, '.doc-body', '深度');
    await tap(page, '[data-act="pick-words"]');
    await tapWord(page, '.doc-body', '深度');
    await tapWord(page, '.doc-body', '训练');
    await tap(page, '[data-act="sel-approve"]');
    assert.equal(await view(page), '.rv-main');
    await tap(page, '.ph-comments');
    assert.deepEqual((await page.locator('.cmt .cmt-kind').allTextContents()), ['Explain', 'Approve']);
    await tap(page, '.margin .ph-back');
    await tap(page, '.send-btn');
    await until(async () => (await comments(item)).length === 2, 'the hub has both');
  });
  const all = await comments(item);
  assert.deepEqual(all.map((c) => [c.kind, c.anchor.quote]), [['explain', 'first, read in the notes and in the plan'], ['approve', '深度头先训练']]);
});

test('what a tap takes: an item without the list inside it, a row of a table; the same tap again, or one beside the text, lets go', async () => {
  const item = await file('blocks.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page, quote = async () => { await tap(page, '[data-act="sel-comment"]'); const q = flat(await page.locator('.composer .cmt-quote').textContent()); await tap(page, '.composer .btn-ghost'); return q; };
    await ready(page);
    await tapWord(page, '.doc-body', 'one item');
    assert.equal(await says(page), 'This item · lines 53–54');
    assert.equal(await quote(), 'one item');
    assert.equal(await view(page), '.rv-main', 'Cancel leads back to the text');
    await tapWord(page, '.doc-body', '0.112');
    assert.match(await says(page), /^This row · line 59$/);
    await tapWord(page, '.doc-body', '0.112');
    assert.equal(await page.locator('[data-foot="picked"]').count(), 0, 'the same tap again lets go');
    await tapWord(page, '.doc-body', 'The last words');
    await tap(page, '[data-act="pick-none"]');
    assert.equal(await page.locator('[data-tap]').count(), 0);
    assert.equal(await page.locator('.ph-foot').getAttribute('data-foot'), 'decide');
  });
});

test('a comment left half written stays: the foot says so, and Go on leads back to it', async () => {
  const item = await file('half.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page;
    await ready(page);
    await tapWord(page, '.doc-body', 'The last words');
    await tap(page, '[data-act="sel-comment"]');
    await write(page, 'Half of');
    await tap(page, '.margin .ph-back');
    assert.equal(await says(page), 'A comment is being written');
    await tapWord(page, '.doc-body', 'two items');
    assert.equal(await says(page), 'A comment is being written', 'nothing else is picked meanwhile');
    await tap(page, '[data-act="go-on"]');
    assert.equal(await view(page), '.margin');
    assert.equal(await page.locator('.composer textarea').inputValue(), 'Half of');
    await until(() => page.evaluate(() => document.activeElement?.matches('.composer textarea')), 'the box has the focus again');
    await tap(page, '.composer .btn-ghost');
    // a comment on the whole doc is made and stays in the comments' view
    await tap(page, '.ph-comments');
    await tap(page, '.margin-head .btn');
    await write(page, 'A good plan.');
    await tap(page, '.composer .btn-primary');
    assert.equal(await view(page), '.margin');
    await tap(page, '.cmt [data-act="remove"]');
    await until(async () => (await page.locator('.cmt').count()) === 0, 'removed');
    await tap(page, '.margin .ph-back');
    // a card leads to the place it points at
    await tapWord(page, '.doc-body', 'one item');
    await tap(page, '[data-act="sel-approve"]');
    await page.locator('.rv-main .pane-scroll').evaluate((el) => { el.scrollTop = 0; });
    await tap(page, '.ph-comments');
    await page.locator('.margin .cmt-text').evaluate((e) => (e as HTMLElement).click());
    assert.equal(await view(page), '.rv-main');
    await until(() => page.locator('.doc-body mark.hl').first().evaluate((m) => { const r = m.getBoundingClientRect(); return r.top > 52 && r.bottom < innerHeight - 100; }), 'its words are brought into sight');
  });
});

test('master\'s decision in the foot: the changes stepped through, a reject, an approval with a note from the file\'s own view', async () => {
  const item = await file('decide.md', '# Plan\n\nTrain for five epochs.\n\nThen stop.\n');
  await h.http('POST', `/v1/projects/${P}/approve`, { item, hash: await h.hash(P, item) });
  await h.http('POST', `/v1/projects/${P}/send`, {});
  h.write(P, item, '# Plan\n\nTrain for ten epochs.\n\nThen stop.\n\nMeasure it on the night split.\n');
  await cc.review(item);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page, strip = page.locator('.ph-strip .diffbox');
    await page.locator('.ph-strip .diffbox[data-state="changed"]').waitFor();
    assert.equal(flat(await strip.locator('.dfn').textContent()), '2 changes since your approval');
    await tap(page, '.ph-strip [aria-label="Next change"]');
    await until(async () => /^1 of 2/.test(flat(await strip.locator('.dfn').textContent())), 'the first change');
    await tap(page, '.ph-strip [data-act="diff"]');
    assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off');
    await tap(page, '.ph-strip [data-act="diff"]');
    assert.deepEqual(await tooSmall(page), []);
    const order = await page.locator('.ph-acts .btn:visible, .ph-acts .icon-btn:visible').evaluateAll((els) => els.map((e) => ({ x: e.getBoundingClientRect().x, n: (e.getAttribute('aria-label') || e.textContent)!.trim() })).sort((a, b) => a.x - b.x).map((e) => e.n));
    assert.deepEqual(order, ['Reject', 'Comments 0', 'More about this file', 'Approve']);
    await tap(page, '.ph-foot [data-act="reject"]');
    await until(() => page.evaluate((here) => location.hash !== here, itemAt(P, item)), 'the page goes on to the next item');
    await page.evaluate((here) => { location.hash = here; }, itemAt(P, item));
    await until(async () => /Rejected/.test(flat(await page.locator('.ph-name').textContent())), 'the bar says it is rejected');
    await tap(page, '.ph-comments');
    await tap(page, '.cmt [data-act="remove"]');
    await tap(page, '.margin .ph-back');
    await tap(page, '.ph-name');
    assert.equal(await view(page), '.ph-file');
    assert.equal(await page.locator('.ph-file .crumb-item').getAttribute('title'), 'changes/add-head/decide.md');
    assert.deepEqual(await tooSmall(page), []);
    await tap(page, '.ph-file [data-act="approve-note"]');
    await until(() => page.evaluate(() => document.activeElement?.id === 'noteText'), 'the note\'s box has the focus');
    await page.keyboard.insertText('Name the split.');
    await tap(page, '[data-act="approve-with-note"]');
    await until(async () => (await h.item(P, item)).state === 'approved', 'approved');
  });
  assert.equal((await h.item(P, item)).note, 'Name the split.');
});

test('a file that is only read has its place among the files of its tree in the foot, and takes no comment', () => {
  h.write(P, doc('', 'specs/a/spec.md'), '# A\n\nOne encoder.\n');
  h.write(P, doc('', 'specs/b/spec.md'), '# B\n\nOne decoder.\n');
  return onPhone(h, itemAt(P, doc('', 'specs/a/spec.md')), async (o) => {
    const page = o.page;
    await ready(page);
    await tapWord(page, '.doc-body', 'encoder');
    assert.equal(await page.locator('.ph-foot').getAttribute('data-foot'), 'read');
    await tap(page, '.ph-foot [data-act="next-file"]');
    await page.locator('.ph-name:has-text("spec.md") >> text=specs/b').waitFor();
    assert.deepEqual(await tooSmall(page), []);
  });
});

test('a text as it is: its lines wrap in the window, each number beside its line, and a tap takes a line', async () => {
  const long = 'def loss(pred, target, mask, lam=0.85): return ((pred.log() - target.log())[mask] ** 2).mean() - lam * mean';
  const item = await file('loss.txt', `import torch\n\n${long}\n\nprint(loss)\n`);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page;
    await ready(page);
    const fit = await page.evaluate(() => {
      const pre = document.querySelector<HTMLElement>('.src .plain')!, nums = [...document.querySelectorAll('.src-nums span')].map((s) => s.getBoundingClientRect());
      const top = (word: string) => { const w = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT); for (let n = w.nextNode() as Text; n; n = w.nextNode() as Text) { const i = n.data.indexOf(word); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().top; } } return NaN; };
      return { wide: pre.scrollWidth <= pre.clientWidth, tall: nums[2]!.height > 2 * nums[0]!.height, off: [[0, 'import'], [2, 'def'], [4, 'print']].map(([i, w]) => Math.abs(nums[i as number]!.top - top(w as string))) };
    });
    assert.equal(fit.wide, true);
    assert.equal(fit.tall, true);
    assert.ok(fit.off.every((d) => d < 4), `the numbers stand beside their lines: ${fit.off}`);
    await tapWord(page, '.src .plain', 'target.log');
    assert.equal(await says(page), 'This line · line 3');
    await tap(page, '[data-act="sel-comment"]');
    await write(page, 'Clamp it.');
    await tap(page, '.composer .btn-primary');
    await tap(page, '.send-btn');
    await until(async () => (await comments(item)).length === 1, 'sent');
  });
  const [c] = await comments(item);
  assert.deepEqual([c!.anchor.lines, c!.anchor.quote], [[3, 3], long]);
});

test('on its side the strip and the buttons share one line, and the text keeps most of the window', async () => {
  const item = await file('side.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page;
    await ready(page);
    await tapWord(page, '.doc-body', 'The last words');
    const main = (await page.locator('.rv-main').boundingBox())!;
    assert.ok(main.height > ON_ITS_SIDE.height * 0.6, `the text's height: ${main.height}`);
    assert.deepEqual(await tooSmall(page), []);
  }, ON_ITS_SIDE);
});

test('under 840 px the comments are a drawer still, and Comment opens it on the box', async () => {
  const item = await file('drawer.md', TEXT);
  await withPage(h, [itemAt(P, item), { width: 800, height: 800 }] as const, async (o) => {
    const page = o.page;
    await ready(page);
    assert.equal(await page.locator('.ph-foot').count(), 0);
    await page.locator('.doc-body p').first().dblclick();
    await page.locator('.sel-menu [data-act="sel-comment"]').click();
    await page.locator('.margin[data-open] .composer textarea').waitFor();
    await until(() => page.evaluate(() => document.activeElement?.matches('.composer textarea')), 'the box has the focus');
  });
});

test('words selected with the handles of a phone\'s own browser come to the same foot', async () => {
  const item = await file('handles.md', TEXT);
  await onPhone(h, itemAt(P, item), async (o) => {
    const page = o.page;
    await ready(page);
    await page.locator('.doc-body p').first().evaluate((p) => { const t = p.firstChild as Text; getSelection()!.setBaseAndExtent(t, 0, t, 11); });
    await until(async () => (await page.locator('.ph-foot').getAttribute('data-foot')) === 'picked', 'the foot takes the words');
    assert.equal(await says(page), '“Paragraph 1”');
    await tapAt(page, PHONE.width / 2, 400);
  });
});
