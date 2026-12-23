// A markdown doc under review: drawn with its formula, diagram, table and picture; its own markup is
// text; one column, with what changed since an approval drawn in place, shown or hidden by the
// head's button (kept over a reload), stepped through with ↑ ↓, the reader's place kept, and the
// same anchors in both modes; comments on words selected with the mouse, on the whole doc, sent
// together with the top bar's Send the feedback; a comment sent is shown nowhere on the page any
// more (no card, no mark, no count, also after a reload) while the hub keeps it for the worktree's
// holder; a new review of the agent shown live; a change on disk while a comment is unsent; Approve
// with a comment, which goes with the Send. The doc's pictures come through the hub's `asset`
// request, named by the item and the path as the doc writes it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, selectWords, until, withPage, type StandIn } from '../harness.ts';
import { PNG, SAMPLE_DOC } from '../sample.ts';

let h: Hub, cc: StandIn;
const WT = 'add-depth';
/** A doc of the worktree's change, by its name there; `SHORT`: as the page says it, from the `openspec` folder. */
const SHORT = 'changes/add-depth/proposal.md', ITEM = doc(WT, SHORT);
const at = itemAt('demo', ITEM);
const item = () => h.item('demo', ITEM);
/** A doc approved as SAMPLE_DOC, then changed: a word in two places, a paragraph added, a table row taken out. */
const NEW = doc(WT, 'changes/add-depth/related.md'), CH = doc(WT, 'changes/add-depth/changed.md'), atCh = itemAt('demo', CH);
/** A doc that is merged, with its picture, and stands unchanged in the worktree: in review in neither place. */
const SPEC = 'specs/depth/spec.md';
const CHANGED = SAMPLE_DOC.replace('two losses', 'three losses').replace('# Depth proposal', '# Depth proposal\n\nA new opening line.')
  .replace('| L1 | 0.112 |\n', '').replace('for 20 epochs', 'for 30 epochs');

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', doc('', SPEC), '# Depth\n\nWhat is merged.\n\n![the curve](figures/loss.png)\n');
  h.write('demo', doc('', 'specs/depth/figures/loss.png'), PNG);
  h.write('demo', ITEM, SAMPLE_DOC + '\nA line with <script>window.__pwned=1</script> in it.\n');
  h.write('demo', doc(WT, 'changes/add-depth/figures/loss.png'), PNG);
  cc = await h.agent('demo', WT, 'cc');
  await cc.review(ITEM);
  await cc.review(h.write('demo', NEW, '# Related\n\nNever approved.\n'));
  await cc.review(h.write('demo', CH, SAMPLE_DOC));
  await h.http('POST', '/v1/projects/demo/approve', { item: CH, hash: await h.hash('demo', CH) });
  await cc.review(h.write('demo', CH, CHANGED));
});
after(async () => { await closeChrome(); await h.stop(); });

test('the doc is drawn: heading, formula, diagram, table and picture; its markup is text; no diff before a first approval', () => withPage(h, [at] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  await body.locator('h1').waitFor();
  assert.equal(flat(await body.locator('h1').textContent()), 'Depth proposal');
  await body.locator('.math-block .katex').waitFor();
  await page.locator('.doc-diagram-view svg').waitFor({ timeout: 10000 });
  assert.equal(await body.locator('table td').first().textContent(), 'L1');
  const img = body.locator('img[alt="loss curve"]');
  await until(() => img.evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth === 40), 'the picture is drawn through the asset request');
  assert.equal(await img.getAttribute('src'), `${h.url}/v1/projects/demo/asset?item=${encodeURIComponent(ITEM)}&path=figures%2Floss.png`, 'the item in review, and the path as the doc writes it');
  assert.match(flat(await body.textContent()), /A line with <script>window\.__pwned=1<\/script> in it\./);
  assert.equal(await body.locator('script').count(), 0);
  assert.equal(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? null), null);
  const box = page.locator('.review .diffbox[data-state="first"]');
  await box.waitFor();
  assert.equal(flat(await box.locator('button').textContent()), 'New file', 'never approved, and what is merged holds no file at its place');
  assert.equal(await box.locator('button').isDisabled(), true);
  assert.equal(await box.locator('button').getAttribute('title'), `${SHORT} is new: what is merged holds no file at its place, so it is shown whole.`);
  assert.equal(await page.locator('.review ins.df, .review del.df-x').count(), 0);
  assert.equal(await page.locator('.rv-split, .diffpane').count(), 0, 'one column, no pane beside');
}));

test('a doc that is not in review draws its pictures too: named by its path, with its worktree when it lies in one', () => withPage(h, [itemAt('demo', doc('', SPEC))] as const, async (o) => {
  const page = o.page, asset = `${h.url}/v1/projects/demo/asset?item=${encodeURIComponent(SPEC)}`;
  for (const [worktree, src] of [['', `${asset}&path=figures%2Floss.png`], [WT, `${asset}&worktree=${WT}&path=figures%2Floss.png`]] as const) {
    const name = doc(worktree, SPEC);
    assert.equal(await h.item('demo', name), undefined, 'not in review');
    await page.goto(`${h.url}/${itemAt('demo', name)}`);
    const img = page.locator(`.review[data-ro][data-item="${name}"] .doc-body img[alt="the curve"]`);
    await until(() => img.evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth === 40), 'the picture is drawn through the asset request');
    assert.equal(await img.getAttribute('src'), src);
  }
}));

test('words selected with the mouse, Comment, Add, and a comment on the whole doc: Send sends both together, with their anchors, and the page shows them no more', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body h1').waitFor();
  await selectWords(page, '.review .doc-body', 'compare two losses');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Which split?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.margin button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Shorter, please.');
  await page.locator('.composer textarea').press('Control+Enter');
  assert.equal(await page.locator('.cmt[data-draft]').count(), 2);
  assert.match(flat(await page.locator('.cmt[data-draft]').first().textContent()), /^CommentLine 3not sent/);
  assert.equal(await page.locator('mark.hl[data-draft]').count(), 1, 'the unsent passage is marked in the doc');
  assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve with 2 comments');
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item())?.comments?.length === 2, 'the hub holds both comments');
  const it = await item();
  assert.equal(it.state, 'commented');
  assert.deepEqual(it.comments.map((c: { text: string }) => c.text), ['Which split?', 'Shorter, please.']);
  assert.deepEqual(it.comments[0].anchor.lines, [3, 3]);
  assert.equal(it.comments[0].anchor.quote, 'compare two losses');
  assert.equal(it.comments[1].anchor, undefined, 'a comment on the whole doc has no anchor');
  // master: "the comments will be cleaned when it was sent to the agent", "no need to keep it until the docs approve"
  await page.locator('.toast', { hasText: 'Sent to demo: 2 comments.' }).waitFor();
  await noCommentShown(page, 'demo', ITEM, 2);
  assert.equal(flat(await page.locator('.review .titlerow .pill.state').textContent()), 'Commented', 'the head still says where the item stands');
  assert.doesNotMatch(flat(await page.locator('.review').textContent()), /Which split\?|Shorter, please\./, 'no word of a sent comment is on the page');
  assert.doesNotMatch(flat(await page.locator('button[data-act="approve"]').textContent()), /comment/, 'the button counts no sent comment');
  const read = await cc.read();
  assert.deepEqual(read.comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[ITEM, ['Which split?', 'Shorter, please.']]], 'the worktree\'s holder reads the round');
  assert.deepEqual((await cc.read()).comments, [], 'once');
  // a reload reads the item with its comments from the hub, and draws none of them
  await page.reload();
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await noCommentShown(page, 'demo', ITEM, 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-drafts')), '{}', 'this browser keeps none of them either');
  assert.doesNotMatch(flat(await page.locator('.review').textContent()), /Which split\?|Shorter, please\./);
  const kept = await item();
  assert.deepEqual([kept.state, kept.comments.length], ['commented', 2], 'the hub keeps both for the agent');
}));

test('the agent puts the doc in review again: the review follows without a reload, with no comment as before', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await noCommentShown(page, 'demo', ITEM, 2);
  await cc.review(h.write('demo', ITEM, SAMPLE_DOC.replace('two losses', 'three losses')));
  await page.locator('.review .titlerow .pill.state[data-state="needs_review"]').waitFor();
  await until(async () => flat(await page.locator('.review .doc-body').textContent()).includes('three losses'), 'the doc as it is now is shown');
  await noCommentShown(page, 'demo', ITEM, 0);
}));

test('the file changes on disk while a comment is unsent: the review says so, offers Reload, and keeps the comment', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body h1').waitFor();
  await selectWords(page, '.review .doc-body', 'run both for 20 epochs');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Why 20?');
  await page.locator('.composer textarea').press('Control+Enter');
  h.write('demo', ITEM, SAMPLE_DOC.replace('two losses', 'three losses').replace('# Depth proposal', '# Depth proposal\n\nA new opening line.'));
  await page.locator('.line-stale', { hasText: 'This file changed since it was shown' }).waitFor({ timeout: 15000 });
  assert.equal(await page.locator('.cmt[data-draft]').count(), 1);
  assert.doesNotMatch(flat(await page.locator('.review .doc-body').textContent()), /A new opening line/, 'what master reads stays until Reload');
  await page.locator('.line-stale button', { hasText: 'Reload' }).click();
  await until(async () => flat(await page.locator('.review .doc-body').textContent()).includes('A new opening line'), 'the reload shows the file as it is now');
  assert.equal(await page.locator('.line-stale').count(), 0);
  await until(async () => /^CommentLine 20/.test(flat(await page.locator('.cmt[data-draft] .cmt-where').textContent())), 'the unsent passage is found again, two lines lower (18 to 20)');
  assert.equal(await page.locator('mark.hl[data-draft]').count(), 1);
  // the reload kept the comment; the approval is final at once, and the comment goes with it at the Send
  await page.locator('button[data-act="approve"]', { hasText: 'Approve with 1 comment' }).click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  await page.locator('.toast', { hasText: `${SHORT} was approved; its comment goes with the Send.` }).waitFor();
  assert.equal((await item()).state, 'approved');
  assert.deepEqual((await item()).comments, [], 'the comment waits in the page');
  await until(async () => /^1 comment · 1 approval waiting in demo/.test(flat(await page.locator('.topbar .send-count').textContent())), 'the bar counts the comment and the approval');
  await page.locator('.topbar button[data-act="send"]').click();
  await until(async () => (await item())?.comments?.length === 1, 'the Send carries the comment with the approval');
  const it = await item();
  assert.equal(it.state, 'approved');
  assert.deepEqual(it.comments.map((c: { text: string }) => c.text), ['Why 20?']);
  assert.equal(it.comments[0].anchor.quote, 'run both for 20 epochs');
}));

test('after an approval, an edit and a new review: one column, what changed drawn in place', () => withPage(h, [at] as const, async (o) => {
  // the doc approved above, with one word changed since
  await cc.review(h.write('demo', ITEM, SAMPLE_DOC.replace('two losses', 'three losses').replace('# Depth proposal', '# Depth proposal\n\nA new opening line.').replace('for 20 epochs', 'for 30 epochs')));
  const page = o.page, body = page.locator('.review .doc-body');
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), '1 change since your approval');
  assert.deepEqual([await body.locator('del.df-x').allTextContents(), await body.locator('ins.df').allTextContents()], [['20'], ['30']]);
  assert.equal(await body.locator('.df-bar').count(), 1);
  assert.equal(await body.locator('.df-bar').getAttribute('data-bar'), 'changed');
  // a doc with more changes
  await page.goto(`${h.url}/${atCh}`);
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  assert.equal(await page.locator('.rv-split, .diffpane, .rv-switch').count(), 0, 'one column');
  assert.match(flat(await page.locator('.diffbox .dfn').textContent()), /^\d+ changes? since your approval$/);
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'on', 'shown by default');
  const struck = await body.locator('del.df-x').allTextContents(), added = await body.locator('ins.df').allTextContents();
  assert.ok(struck.includes('two') && struck.includes('20'), `struck: ${struck}`);
  assert.ok(added.includes('three') && added.includes('30'), `added: ${added}`);
  assert.equal(await body.locator('p', { hasText: 'A new opening line.' }).getAttribute('data-df'), 'added');
  assert.match(flat(await body.locator('tr.df-del, .df-del tr').first().textContent()), /L1 0\.112/, 'the removed row is back in its place, struck');
  assert.equal(await body.locator('.df-bar[data-bar="added"]').count() > 0, true, 'a bar beside the added paragraph');
  // no word of the old version leaks into the text as it is
  const nowText = await body.evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll('.df-x,[data-nodiff]')) x.remove(); return c.textContent; });
  assert.doesNotMatch(flat(nowText), /two losses|20 epochs|0\.112/);
  assert.match(flat(nowText), /three losses.*30 epochs/);
}));

test('the changes are hidden and shown again by the head\'s button; the place on the page stays; the choice is kept over a reload', () => withPage(h, [atCh, { width: 1440, height: 360 }] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body'), btn = page.locator('.diffbox button[data-act="diff"]');
  await btn.waitFor();
  const scroller = page.locator('.rv-doc .pane-scroll');
  await scroller.evaluate((el) => { el.scrollTop = 150; });
  assert.ok(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop > 120), 'room below, so the hidden lines are not taken from the end');
  const topBlock = async () => page.evaluate(() => {
    const sc = document.querySelector('.rv-doc .pane-scroll')!, top = sc.getBoundingClientRect().top;
    const blocks = [...document.querySelectorAll<HTMLElement>('.doc-body :is(p,h1,h2,h3,li,tr,pre,[data-diagram])')];
    const el = blocks.find((x) => !x.closest('.df-x') && x.getBoundingClientRect().bottom > top + 4)!;
    return { l: `${el.tagName} ${el.textContent}`, y: el.getBoundingClientRect().top };
  });
  const was = await topBlock();
  await btn.click();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off');
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  assert.match(flat(await btn.textContent()), /^Changes hidden\s*h$/);
  assert.equal(await body.locator('del.df-x').first().isVisible(), false, 'the struck words are gone');
  assert.equal(await body.locator('.df-del').first().isVisible(), false, 'the removed row is gone');
  const now = await topBlock();
  assert.equal(now.l, was.l, 'the same block is at the top');
  assert.ok(Math.abs(now.y - was.y) < 4, `it stays where it stood: ${was.y} then ${now.y}`);
  await page.reload();
  await page.locator('.diffbox button[data-act="diff"]').waitFor();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off', 'still hidden after a reload');
  assert.equal(await page.locator('.diffbox button[data-act="diff"]').getAttribute('aria-pressed'), 'false');
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'on');
  assert.equal(await page.locator('.review .doc-body del.df-x').first().isVisible(), true);
}));

test('the key h hides and shows the changes; on a doc never approved it says why and flips nothing', () => withPage(h, [atCh] as const, async (o) => {
  const page = o.page;
  await page.locator('.diffbox button[data-act="diff"]').waitFor();
  await page.keyboard.press('h');
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off');
  await page.keyboard.press('h');
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'on');
  await page.goto(`${h.url}/${itemAt('demo', NEW)}`);
  await page.locator('.diffbox[data-state="first"]').waitFor();
  await page.keyboard.press('h');
  await page.locator('.toast', { hasText: 'changes/add-depth/related.md was never approved: there is no earlier version to compare it with.' }).waitFor();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'on', 'nothing flipped');
}));

test('↓ and ↑ step through the changes and wrap around; from hidden, ↓ shows them first', () => withPage(h, [atCh] as const, async (o) => {
  const page = o.page, dfn = page.locator('.diffbox .dfn');
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  const n = Number(/^(\d+)/.exec(flat(await dfn.textContent()))![1]);
  assert.ok(n >= 3, `several changes: ${n}`);
  await page.locator('.diffbox .dfa[aria-label="Next change"]').click();
  assert.equal(flat(await dfn.textContent()), `1 of ${n} changes`);
  const cur = page.locator('.review .doc-body .df-cur').first();
  await cur.waitFor();
  await until(() => cur.evaluate((el) => { const r = el.getBoundingClientRect(), sc = document.querySelector('.rv-doc .pane-scroll')!.getBoundingClientRect(); return r.bottom > sc.top && r.top < sc.bottom; }), 'the change is in view');
  await page.locator('.diffbox .dfa[aria-label="Previous change"]').click();
  assert.equal(flat(await dfn.textContent()), `${n} of ${n} changes`, 'back from the first wraps to the last');
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off');
  await page.locator('.diffbox .dfa[aria-label="Next change"]').click();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'on', 'the next change shows the changes again');
  assert.equal(flat(await dfn.textContent()), `1 of ${n} changes`);
}));

test('a comment on words with a struck word inside: the same anchor with the changes shown and hidden', () => withPage(h, [atCh] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body del.df-x', { hasText: '20' }).waitFor();
  const pick = async () => {
    await selectWords(page, '.review .doc-body', 'run both', 'epochs.');
    await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
    const quote = flat(await page.locator('.composer .cmt-quote').textContent());
    await page.locator('.composer textarea').fill('Why this many?');
    await page.locator('.composer button', { hasText: 'Add' }).click();
    return quote;
  };
  assert.equal(await pick(), 'run both for 30 epochs.');
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('.review').getAttribute('data-diff'), 'off');
  assert.equal(await pick(), 'run both for 30 epochs.');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hub-ui-drafts') ?? '{}'));
  const list = (Object.values(kept)[0] as { v: { list: { anchor: unknown }[] } }).v.list;
  assert.equal(list.length, 2);
  assert.deepEqual(list[0]!.anchor, list[1]!.anchor, 'the two anchors are the same');
  assert.doesNotMatch(JSON.stringify(list[0]!.anchor), /20/, 'no removed word is part of the anchor');
  assert.equal(await page.locator('mark.hl[data-draft]').count() >= 2, true);
  await page.locator('.diffbox button[data-act="diff"]').click();
  assert.equal(await page.locator('mark.hl[data-draft]').count() >= 2, true, 'the marks stand on the same words with the changes shown');
}));

test('an unsent comment is kept in this browser over a reload; Remove drops it', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body h1').waitFor();
  await page.locator('.margin button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Kept over a reload.');
  await page.locator('.composer textarea').press('Control+Enter');
  await page.reload();
  await page.locator('.cmt[data-draft]', { hasText: 'Kept over a reload.' }).waitFor();
  assert.match(flat(await page.locator('.topbar .send-count').textContent()), /^1 comment waiting in demo/);
  await page.locator('.cmt[data-draft] button', { hasText: 'Remove' }).click();
  assert.equal(await page.locator('.cmt[data-draft]').count(), 0);
  assert.equal(await page.locator('.topbar .send-count').count(), 0);
  assert.equal(await page.locator('button[data-act="send"]').isDisabled(), true, 'nothing waits to be sent');
  assert.equal(await page.locator('button[data-act="reject"]').count(), 1, 'Reject is offered again once nothing is unsent');
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  await page.locator('.cmt[data-draft]', { hasText: 'Kept over a reload.' }).waitFor();
  await page.locator('.cmt[data-draft] button', { hasText: 'Remove' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-drafts')), '{}', 'nothing is kept once removed');
}));

test('comments the hub stored before the tab lost its answer are not offered again after a reload', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await cc.review(ITEM);                                // the earlier comments are dealt with
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await selectWords(page, '.review .doc-body', 'Depth', 'proposal');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Stored, then the tab went.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await page.locator('.margin button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('The second of the round.');
  await page.locator('.composer textarea').press('Control+Enter');
  // the round reaches the hub, and its answer never reaches the page, as when the tab closes or reloads meanwhile
  await page.route('**/v1/projects/demo/send', async (r) => { await r.fetch(); /* the answer never comes */ });
  o.quiet.on = true;
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await item())?.comments?.length === 2, 'the hub holds the round');
  assert.equal(await page.locator('.cmt[data-draft]').count(), 2, 'the page has no answer yet');
  await page.reload();                                   // the request stays held: unrouting it would let it go on to the hub
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await until(async () => (await page.locator('.cmt[data-draft]').count()) === 0, 'no sent comment is offered as unsent');
  await noCommentShown(page, 'demo', ITEM, 2);
  assert.equal(await page.locator('button[data-act="send"]').isDisabled(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('hub-ui-drafts')), '{}');
  assert.equal((await item())?.comments?.length, 2, 'nothing was sent twice');
  o.quiet.on = false;
}));

test('a round whose answer is lost on the way: the page reads the item and offers none of what the hub holds', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await cc.review(ITEM);
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await page.locator('.margin button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Stored, the answer lost.');
  await page.locator('.composer textarea').press('Control+Enter');
  await page.route('**/v1/projects/demo/send', async (r) => { await r.fetch(); await r.abort(); });
  o.quiet.on = true;
  await page.locator('button[data-act="send"]').click();
  await until(async () => (await page.locator('.cmt[data-draft]').count()) === 0, 'the sent comment is not offered as unsent');
  await noCommentShown(page, 'demo', ITEM, 1);
  assert.equal((await item())?.comments?.length, 1);
  await page.unroute('**/v1/projects/demo/send');
  o.quiet.on = false;
}));

test('a round the hub never stored stays unsent over a reload', () => withPage(h, [at] as const, async (o) => {
  const page = o.page;
  await cc.review(ITEM);
  await page.locator('.review[data-ready] .doc-body h1').waitFor();
  await page.locator('.margin button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill('Never reached the hub.');
  await page.locator('.composer textarea').press('Control+Enter');
  await page.route('**/v1/projects/demo/send', (r) => r.abort());
  o.quiet.on = true;
  await page.locator('button[data-act="send"]').click();
  await page.locator('.toast-err').waitFor();
  await page.unroute('**/v1/projects/demo/send');
  await page.reload();
  await page.locator('.cmt[data-draft]', { hasText: 'Never reached the hub.' }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.cmt[data-draft]').count(), 1);
  assert.match(flat(await page.locator('.topbar .send-count').textContent()), /^1 comment waiting in demo/);
  assert.equal((await item())?.comments?.length ?? 0, 0);
  await page.locator('.cmt[data-draft] button', { hasText: 'Remove' }).click();
  o.quiet.on = false;
}));

test('in a narrower window the doc stays one column, its changes in place', () => withPage(h, [atCh, { width: 1000, height: 800 }] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body ins.df').first().waitFor();
  assert.equal(await page.locator('.rv-switch, .rv-diff').count(), 0);
  const [doc, main] = await page.evaluate(() => ['.rv-doc', '.rv-main'].map((s) => document.querySelector(s)!.getBoundingClientRect().width));
  assert.ok(Math.abs(doc! - main!) < 2, `the doc is as wide as the main column: ${doc} of ${main}`);
}));

test('a wiki embed\'s picture is found at the openspec folder\'s top or in an attachments folder; one the hub has not is named, not broken', () => withPage(h, [itemAt('demo', doc(WT, 'notes/my doc #1.md'))] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  o.expect.push(/\/asset\?/);                             // the places a picture is not at answer 404, as the hub says
  h.write('demo', doc(WT, 'top plot.png'), PNG);
  h.write('demo', doc(WT, 'attachments/kept.png'), PNG);
  await cc.review(h.write('demo', doc(WT, 'notes/my doc #1.md'), '# Pictures\n\n![[top plot.png]]\n\n![[kept.png]]\n\n![[figures/elsewhere.png]]\n\n![missing](figures/none.png)\n\nThe end.\n'));
  await body.locator('h1').waitFor();
  const drawn = (alt: string) => until(() => body.locator(`img[alt="${alt}"]`).evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth === 40), `${alt} is drawn`);
  await drawn('top plot.png');
  await drawn('kept.png');
  assert.match((await body.locator('img[alt="top plot.png"]').getAttribute('src')) ?? '', /path=\.\.%2Ftop%20plot\.png$/);
  assert.match((await body.locator('img[alt="kept.png"]').getAttribute('src')) ?? '', /path=\.\.%2Fattachments%2Fkept\.png$/);
  await until(async () => (await body.locator('.img-off').count()) === 2, 'the two pictures not found are named in their place');
  assert.deepEqual(await body.locator('.img-off').evaluateAll((els) => els.map((x) => [x.textContent, x.hasAttribute('data-nodiff')])),
    [['image not loaded: figures/elsewhere.png', true], ['image not loaded: missing', true]]);
  assert.match((await body.locator('.img-off').first().getAttribute('title')) ?? '', /^Not in the openspec folder at figures\/elsewhere\.png, \.\.\/figures\/elsewhere\.png$/);
  assert.equal(await body.locator('img').count(), 2, 'no broken picture is left');
}));

test('a paper\'s note in review: its regions and hidden state are not shown, its fields keep their lines, a cited figure opens in Zotero', () => withPage(h, [itemAt('demo', doc(WT, 'papers/[arXiv - 2026 - 01]Depth.md'))] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  await cc.review(h.write('demo', doc(WT, 'papers/[arXiv - 2026 - 01]Depth.md'), '---\nzotero_item_key: "ABCD2345"\n---\n# Depth\n%% begin core_components %%\n%% end core_components %%\n%% begin review %%\n'
    + '### Method\n\nThe network, as [Fig. 1](zotero://open-pdf/library/items/PDFKEY12?page=1) shows; see [[05-math/Geometry/Scale Invariance]].\n\n'
    + '### Paper state\n\n> ai_score:: 7\n> code_url:: None\n\n- A loss.\n%% end review %%\n%% begin paper_state %%\n%%\n> status:: no read\n%%\n%% end paper_state %%\n'));
  await body.locator('h1').waitFor();
  const text = (await body.textContent()) ?? '';
  assert.doesNotMatch(text, /%%|begin|status::/);
  assert.equal(flat(await body.locator('li').last().textContent()), 'A loss.');
  assert.deepEqual((await body.locator('blockquote p').innerText()).split('\n'), ['ai_score:: 7', 'code_url:: None']);
  const fig = body.locator('a', { hasText: 'Fig. 1' });
  assert.equal(await fig.getAttribute('href'), 'zotero://open-pdf/library/items/PDFKEY12?page=1');
  assert.equal(await fig.getAttribute('target'), null);
  assert.equal(await body.locator('.wiki-out').textContent(), '05-math/Geometry/Scale Invariance');
}));

test('an Obsidian paper note draws its state, callouts and highlights, with comments at their source lines', async () => {
  const path = doc(WT, 'papers/obsidian-paper.md'), note = readFileSync(new URL('../fixtures/obsidian-paper.md', import.meta.url), 'utf8');
  await cc.review(h.write('demo', path, note + '\n```dataview\nLIST removed script\n```\n'));
  await h.http('POST', '/v1/projects/demo/approve', { item: path, hash: await h.hash('demo', path) });
  await cc.review(h.write('demo', path, note));
  await withPage(h, [itemAt('demo', path)] as const, async ({ page }) => {
    const body = page.locator('.review .doc-body'), title = body.locator(':scope > h1:first-child');
    const zotero = title.locator('a.zotero');
    await zotero.waitFor();
    assert.equal(await zotero.textContent(), '2D Gaussian Splatting');
    assert.equal(await zotero.getAttribute('href'), 'zotero://select/library/items/ABCD2345');
    await page.getByText('1 property', { exact: true }).waitFor();
    const card = body.locator(':scope > h1 + .paper-state');
    assert.equal(await card.locator('.paper-status').innerText(), 'no read');
    assert.deepEqual(await card.locator('.paper-stars').allTextContents(), ['★★☆☆☆', '★★★★☆']);
    assert.equal(await card.locator('dl > div', { hasText: 'AI score' }).locator('dd').innerText(), '10');
    assert.equal(await card.getByRole('link', { name: 'Open code' }).getAttribute('href'), 'https://github.com/hbb1/2d-gaussian-splatting');
    assert.equal(await card.locator('dl > div', { hasText: 'Project page' }).getByRole('link', { name: 'Open page' }).getAttribute('href'), 'https://surfsplatting.github.io/');
    assert.deepEqual(await card.locator('dl > div > dt').allTextContents(), ['Status', 'Rate', 'Interest', 'AI score', 'Code', 'Project page']);
    const removed = body.locator('details.dataview-source.df-x');
    await removed.waitFor();
    assert.equal(await removed.getAttribute('open'), null);
    assert.equal(flat(await removed.locator('pre').textContent()), 'LIST removed script');
    assert.doesNotMatch(await body.innerText(), /dv\.paragraph|LIST removed script|@inproceedings|preserve detail|status::|begin paper_state/);

    const source = card.locator('details.dataview-source'), script = source.locator('pre > code');
    assert.equal(await source.getAttribute('open'), null);
    await source.getByText('Dataview script · not run on this page', { exact: true }).click();
    await script.waitFor();
    assert.match(await script.innerText(), /dv\.paragraph/);
    await source.locator('summary').click();

    const bibtex = body.locator('.callout details').filter({ has: page.locator('summary', { hasText: /^BibTeX$/ }) });
    assert.equal(await bibtex.getAttribute('open'), null);
    await bibtex.locator('summary').click();
    assert.match(await bibtex.locator('pre[data-lang="text"]').innerText(), /@inproceedings\{example2026/);
    await bibtex.locator('summary').click();
    const abstract = body.locator('.callout details').filter({ has: page.locator('summary', { hasText: /^Abstract$/ }) });
    assert.equal(await abstract.getAttribute('open'), null);
    await abstract.locator('summary').click();
    await abstract.getByText('The oriented splats preserve detail across camera views.', { exact: true }).waitFor();
    const method = body.locator('.callout details').filter({ has: page.locator('summary', { hasText: /^Method notes$/ }) });
    assert.notEqual(await method.getAttribute('open'), null);
    await method.locator('.math .katex').waitFor();
    assert.equal(await method.locator('.wiki-out').innerText(), 'projective geometry');

    const highlights = body.locator('p', { has: page.locator('mark.hl-yellow') });
    const yellow = highlights.locator('mark.hl-yellow'), blue = highlights.locator('mark.hl-blue');
    const background = (el: Element) => getComputedStyle(el).backgroundColor;
    assert.equal(await yellow.innerText(), 'gap / missing');
    assert.equal(await blue.innerText(), 'measured on held-out views');
    assert.notEqual(await yellow.evaluate(background), 'rgba(0, 0, 0, 0)');
    assert.notEqual(await blue.evaluate(background), await yellow.evaluate(background));
    assert.equal(await highlights.locator('mark strong').innerText(), 'Follow up');
    assert.equal(await highlights.locator('br').count(), 2);

    const rows = note.split('\n'), lineOf = (words: string) => rows.findIndex((row) => row.includes(words)) + 1;
    const abstractWords = 'splats preserve detail', markedWords = 'gap / missing';
    for (const words of [abstractWords, markedWords]) {
      await body.getByText(words).scrollIntoViewIfNeeded();
      await selectWords(page, '.review .doc-body', words);
      await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
      await page.locator('.composer textarea').fill(`Comment on ${words}`);
      await page.locator('.composer button', { hasText: 'Add' }).click();
    }
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hub-ui-drafts') ?? '{}'));
    const list = (Object.values(kept)[0] as { v: { list: { anchor: { quote: string; lines: [number, number] } }[] } }).v.list;
    assert.deepEqual(list.map(({ anchor: { quote, lines } }) => ({ quote, lines })), [
      { quote: abstractWords, lines: [lineOf(abstractWords), lineOf(abstractWords)] },
      { quote: markedWords, lines: [lineOf(markedWords), lineOf('**Follow up**')] },
    ]);
  });
});

test('a changed formula, inline and display, is drawn as it is now on green, with no old source put back beside it', async () => {
  const M = doc(WT, 'changes/add-depth/math.md'), v1 = '# Loss\n\nThe loss $a+b$ is small.\n\n$$\nL = \\sum_i d_i^2\n$$\n\nEnd.\n';
  await cc.review(h.write('demo', M, v1));
  await h.http('POST', '/v1/projects/demo/approve', { item: M, hash: await h.hash('demo', M) });
  await cc.review(h.write('demo', M, v1.replace('$a+b$', '$a-b$').replace('d_i^2', 'd_i^3')));
  await withPage(h, [itemAt('demo', M)] as const, async (o) => {
    const page = o.page, body = page.locator('.review .doc-body');
    await page.locator('.diffbox[data-state="changed"]').waitFor();
    await until(async () => (await body.locator('.math .katex').count()) === 2, 'both formulas drawn');
    assert.equal(await body.locator('.math.df-math').count(), 2, 'both formulas drawn new, on green');
    assert.equal(await body.locator('del.df-x').count(), 0, 'no old source, struck, beside a formula');
    const p = body.locator('p', { hasText: 'The loss' });
    assert.equal(flat(await p.evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll('.math-view')) x.remove(); return c.textContent; })), 'The loss a-b is small.');
    assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), '2 changes since your approval');
  });
});
