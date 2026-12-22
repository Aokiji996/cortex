// Deciding and Send (contract, "Send", "What master sent reaches the holder"): an approval is final at
// once and held by the hub, says "not sent yet", and reaches the worktree's holder only at master's
// Send; what the Send carried is what the holder's next read answers, and the worktree counts it as
// unread until then; the top bar counts what waits and follows a Send made in another tab; s on the
// inbox sends each project, higher priority first, one notice line each; a Send refused because a
// file changed sends nothing and keeps the comments; Approve with n comments keeps them as comments
// for the Send; Approve with a note, and the agent's settle; Reject waits for Send; Remove and Undo;
// a comment on a file that left review is held back while the rest goes; a comment on an item
// approved and sent goes with the Send, and the item stays approved.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, noCommentShown, selectWords, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn, cx: StandIn;
const P = 'vggt_any', WT = 'depth';
const file = (name: string) => doc(WT, `changes/depth/${name}`);
const PLAN = file('plan.md'), PROPOSAL = file('proposal.md'), T1 = file('t1.md'), EVAL = file('eval.md'), NOTES = file('notes.md');
const QA = doc('queue', 'changes/queue/a.md');
/** A document's name as the page says it: its path inside the openspec folder. */
const short = (item: string) => item.slice(item.indexOf(':') + 'openspec/'.length + 1);
const at = (item: string, project = P) => itemAt(project, item);
const item = (name: string, project = P) => h.item(project, name);
const worktree = async (name = WT, project = P) => (await h.worktrees(project)).find((w) => w.name === name);
const ready = (page: Page, name: string) => page.locator(`.view.review[data-item="${name}"][data-ready]`).waitFor();
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text }).waitFor();
const bar = (page: Page) => page.locator('.topbar .send');
const barWords = async (page: Page) => flat(await bar(page).locator('.send-count').textContent().catch(() => ''));
const comment = async (page: Page, words: string) => {
  await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
  await page.locator('.composer textarea').fill(words);
  await page.locator('.composer button', { hasText: 'Add' }).click();
};
/** The POSTs the page makes, by their path. */
const posts = (page: Page): string[] => {
  const out: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') out.push(new URL(r.url()).pathname); });
  return out;
};

before(async () => {
  h = await Hub.start();
  h.project(P, { priority: 5 });
  cc = await h.agent(P, WT, 'cc');
  for (const [name, text] of [[PLAN, '# Plan\n\nRun both losses.\n'], [PROPOSAL, '# Proposal\n\nTwo losses.\n'],
    [T1, '# T1\n\nThe first task.\n'], [EVAL, '# Eval\n\nIndoor only.\n'], [NOTES, '# Notes\n\nKept.\n']] as const) {
    h.write(P, name, text);
    await cc.review(name);
  }
  h.project('mdq');
  cx = await h.agent('mdq', 'queue', 'cx');
  h.write('mdq', QA, '# A\n');
  await cx.review(QA);
});
after(async () => { await closeChrome(); await h.stop(); });

test('an approval is final at once and says "not sent yet"; the holder hears of it only at the Send, whose whole load its next read answers once', () => withPage(h, [at(PLAN)] as const, async (o) => {
  const page = o.page, sent = posts(page);
  await ready(page, PLAN);
  await page.locator('button[data-act="approve"]').click();
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  await toast(page, `${short(PLAN)} was approved: not sent yet.`);
  assert.equal((await item(PLAN)).state, 'approved');
  assert.equal((await item(PLAN)).held, true);
  await page.locator(`.row[data-item="${PLAN}"]`).waitFor({ state: 'detached' });      // it left the inbox
  await page.goto(`${h.url}/${at(PLAN)}`);
  await page.locator('.review .pill.said', { hasText: 'Approved · not sent yet' }).waitFor();
  assert.equal(await page.locator('button[data-act="reject"]').count(), 0, 'an approved item offers no Reject');
  assert.equal(await page.locator('button[data-act="approve"]').isDisabled(), true);
  assert.deepEqual([(await worktree()).held, (await worktree()).unread], [1, 0], 'held by the hub: nothing reached the holder');
  assert.deepEqual(await cc.read(), { comments: [], approved: [], answers: [], settled: false }, 'the holder reads nothing of it');
  // a comment on another item, then one Send for both
  await page.goto(`${h.url}/${at(PROPOSAL)}`);
  await ready(page, PROPOSAL);
  await comment(page, 'Name the second loss.');
  await until(async () => (await barWords(page)).startsWith(`1 comment · 1 approval waiting in ${P}`), 'the bar counts both');
  sent.length = 0;
  await page.keyboard.press('s');
  await toast(page, `Sent to ${P}: 1 comment, 1 approval.`);
  assert.deepEqual(sent, [`/v1/projects/${P}/send`], 'one request');
  await until(async () => (await bar(page).getAttribute('data-count')) === '0', 'nothing waits to be sent');
  assert.equal(await page.locator('.topbar button[data-act="send"]').isDisabled(), true);
  assert.equal((await item(PLAN)).held, false);
  // what the Send carried waits for the holder: the worktree counts it as unread, and the page says so
  const w = await worktree();
  assert.deepEqual([w.held, w.unread], [0, 2]);
  assert.ok(w.unread_since, 'since when');
  await page.goto(`${h.url}/#/p/${P}/w/${WT}`);
  await page.locator('.wt-view .wt-unread-line[data-unread="2"]').waitFor();
  assert.match(flat(await page.locator('.wt-view .wt-unread-line').textContent()), /^2 things you sent are not read by Claude Code yet · since /);
  const read = await cc.read();
  assert.deepEqual(read.comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[PROPOSAL, ['Name the second loss.']]]);
  assert.deepEqual(read.approved, [{ item: PLAN }]);
  assert.deepEqual([read.answers, read.settled], [[], false]);
  await page.locator('.wt-view .wt-unread-line').waitFor({ state: 'detached' });
  assert.equal((await worktree()).unread, 0);
  assert.deepEqual(await cc.read(), { comments: [], approved: [], answers: [], settled: false }, 'read once: a second read answers nothing');
}));

test('the bar follows a Send made in another tab; a Send refused because a file changed sends nothing and keeps the comments', () => withPage(h, [at(T1)] as const, async (o) => {
  const page = o.page, other = await o.context.newPage();
  await ready(page, T1);
  await comment(page, 'Split it in two.');
  await other.goto(`${h.url}/#/inbox`);
  await other.locator('.app[data-conn="live"]').waitFor();
  await until(async () => (await barWords(other)).startsWith(`1 comment waiting in ${P}`), 'the other tab counts the comment');
  // the file changes behind master's comment: the Send is refused whole, the approval held stays held
  await h.http('POST', `/v1/projects/${P}/approve`, { item: NOTES, hash: await h.hash(P, NOTES) });
  h.write(P, T1, '# T1\n\nThe first task, rewritten.\n');
  o.expect.push(/\/send$/);
  await until(async () => /approval/.test(await barWords(page)), 'the approval is counted');
  await bar(page).locator('button[data-act="send"]').click();
  await toast(page, `${short(T1)} changed since your comment was written: open it, look again, then Send.`);
  assert.equal((await item(T1)).comments.length, 0, 'nothing was written');
  assert.equal((await item(NOTES)).held, true, 'the approval was not sent either');
  assert.equal((await worktree()).unread, 0, 'nothing reached the holder');
  await page.locator('.cmt[data-draft] .cmt-pill', { hasText: 'the file changed' }).waitFor();
  // master looks again, then the other tab sends: this tab's bar and margin follow
  await page.locator('.line-stale button', { hasText: 'Reload' }).click();
  await until(async () => flat(await page.locator('.review .doc-body').textContent()).includes('rewritten'), 'the file as it is now');
  await page.locator('.cmt[data-draft] .cmt-pill', { hasText: 'not sent' }).waitFor();
  await other.reload();
  await other.locator('.app[data-conn="live"]').waitFor();
  await until(async () => (await barWords(other)).startsWith(`1 comment · 1 approval waiting in ${P}`), 'the other tab counts both');
  await bar(other).locator('button[data-act="send"]').click();
  await toast(other, `Sent to ${P}: 1 comment, 1 approval.`);
  await until(async () => (await page.locator('.cmt[data-draft]').count()) === 0, 'this tab\'s margin follows');
  await noCommentShown(page, P, T1, 1);      // sent from the other tab: this tab shows it no more
  await until(async () => (await bar(page).getAttribute('data-count')) === '0', 'this tab\'s bar follows');
  const read = await cc.read();
  assert.deepEqual([read.comments.map((x: { item: string }) => x.item), read.approved], [[T1], [{ item: NOTES }]]);
}));

test('Approve with n comments approves at once and keeps them as comments; the Send carries both, no note', () => withPage(h, [at(EVAL)] as const, async (o) => {
  const page = o.page;
  let body: { rounds?: { item: string; comments: { text: string }[] }[] } | null = null;
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/send')) body = r.postDataJSON(); });
  await ready(page, EVAL);
  await comment(page, 'Add the outdoor split.');
  await comment(page, 'And the timings.');
  await page.locator('button[data-act="approve"]', { hasText: 'Approve with 2 comments' }).click();
  await toast(page, `${short(EVAL)} was approved; its 2 comments go with the Send.`);
  const now = await item(EVAL);
  assert.deepEqual([now.state, now.held, now.note ?? '', now.comments.length], ['approved', true, '', 0]);
  await page.goto(`${h.url}/${at(EVAL)}`);
  await page.locator('.review .pill.said', { hasText: 'Approved · 2 comments go with the Send: it comes back to you once they are worked in' }).waitFor();
  await bar(page).locator('button[data-act="send"]').click();
  await toast(page, `Sent to ${P}: 2 comments, 1 approval.`);
  assert.deepEqual(body!.rounds!.map((r) => [r.item, r.comments.map((c) => c.text)]), [[EVAL, ['Add the outdoor split.', 'And the timings.']]]);
  const it = await item(EVAL);
  assert.deepEqual([it.state, it.note ?? '', it.comments.map((c: { text: string }) => c.text)], ['approved', '', ['Add the outdoor split.', 'And the timings.']]);
  // the holder reads the approval and the comments it is to work in; the worktree is not settled while they stand
  const read = await cc.read();
  assert.deepEqual(read.comments.map((x: { item: string; comments: unknown[] }) => [x.item, x.comments.length]), [[EVAL, 2]]);
  assert.deepEqual([read.approved, read.settled], [[{ item: EVAL }], false]);
}));

test('Approve with a note: held like any approval, told with its note; the agent\'s settle makes it "changed as your note asked"', () => withPage(h, [at(PROPOSAL)] as const, async (o) => {
  const page = o.page;
  await cc.review(PROPOSAL);      // the comments of before are dealt with
  await ready(page, PROPOSAL);
  await page.locator('button[data-act="approve-note"]').click();
  const box = page.locator('.note-box textarea');
  await box.fill('merge the Discussion into the plan');
  await box.press('Control+Enter');
  await page.locator('.view[aria-label="Inbox"]').waitFor();
  await toast(page, `${short(PROPOSAL)} was approved with a note: not sent yet.`);
  const it = await item(PROPOSAL);
  assert.deepEqual([it.state, it.held, it.note], ['approved', true, 'merge the Discussion into the plan']);
  await page.keyboard.press('s');
  await toast(page, `Sent to ${P}: 1 approval.`);
  assert.deepEqual((await cc.read()).approved, [{ item: PROPOSAL, note: 'merge the Discussion into the plan' }]);
  await page.goto(`${h.url}/${at(PROPOSAL)}`);
  await page.locator('.review .pill.said', { hasText: 'Approved with a note · the agent makes the change your note asks' }).waitFor();
  // while the note stands a change of the file brings no new review; the agent says the change is made
  h.write(P, PROPOSAL, '# Proposal\n\nTwo losses.\n\n## Discussion\n\nMerged.\n');
  assert.equal((await item(PROPOSAL)).state, 'approved');
  await cc.call('review', { item: PROPOSAL, settle: true });
  await page.locator('.review .pill.said', { hasText: 'Approved with a note · changed as your note asked' }).waitFor();
  const settled = await item(PROPOSAL);
  assert.deepEqual([settled.state, settled.note_done, settled.base], ['approved', true, await h.hash(P, PROPOSAL)], 'never in review again: the file as it is now is its base');
}));

test('Reject waits for Send: r adds an unsent reject and moves on; r on an item with comments adds nothing; Remove and Undo reach nothing of the hub', () => withPage(h, [at(T1)] as const, async (o) => {
  const page = o.page, sent = posts(page), R1 = file('r1.md'), R2 = file('r2.md');
  await cc.review(T1);
  for (const n of ['r1.md', 'r2.md', 'r3.md']) { h.write(P, file(n), `# ${n}\n`); await cc.review(file(n)); }
  await page.goto(`${h.url}/${at(R1)}`);
  await ready(page, R1);
  await page.keyboard.press('r');
  await toast(page, `${short(R1)}: rejected · waits for Send.`);
  await until(async () => decodeURIComponent(new URL(page.url()).hash) !== decodeURIComponent(at(R1)), 'the page moves on');
  await page.goto(`${h.url}/${at(R1)}`);
  await page.locator('.review .pill.said', { hasText: 'Rejected · waits for Send' }).waitFor();
  await page.locator('.cmt[data-draft][data-kind="reject"]').waitFor();
  await page.locator('.cmt[data-draft] button[data-act="remove"]').click();
  await toast(page, 'Reject removed.');
  assert.equal(await page.locator('.cmt[data-draft]').count(), 0);
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  await page.locator('.cmt[data-draft][data-kind="reject"]').waitFor();
  await page.goto(`${h.url}/${at(R2)}`);
  await ready(page, R2);
  await comment(page, 'Shorter.');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('r');
  await until(async () => decodeURIComponent(new URL(page.url()).hash) !== decodeURIComponent(at(R2)), 'the page moves on');
  assert.deepEqual(sent, [], 'nothing reached the hub');
  assert.equal((await item(R1)).state, 'needs_review');
  await page.keyboard.press('s');
  await toast(page, `Sent to ${P}: 1 comment, 1 reject.`);
  assert.deepEqual((await item(R1)).comments.map((c: { text: string }) => c.text), ['rejected']);
  assert.deepEqual((await item(R2)).comments.map((c: { text: string }) => c.text), ['Shorter.'], 'nothing was added to the comment');
  assert.deepEqual([(await item(R1)).state, (await item(R2)).state], ['commented', 'commented']);
  // the holder reads the reject as a comment with no words of master's
  const read = await cc.read();
  assert.deepEqual(read.comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[R1, ['rejected']], [R2, ['Shorter.']]]);
}));

test('s on the inbox sends each project with something waiting, higher priority first, one notice line each', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, sent = posts(page), LATE = file('late.md');
  await h.http('POST', '/v1/projects/mdq/approve', { item: QA, hash: await h.hash('mdq', QA) });
  h.write(P, LATE, '# Late\n');
  await cc.review(LATE);
  await h.http('POST', `/v1/projects/${P}/approve`, { item: LATE, hash: await h.hash(P, LATE) });
  await until(async () => (await barWords(page)).startsWith('2 approvals waiting in 2 projects'), 'the bar counts both projects');
  sent.length = 0;
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 approval.` }).waitFor();
  assert.equal(flat(await page.locator('.toast .toast-words').textContent()), `Sent to ${P}: 1 approval. Sent to mdq: 1 approval.`);
  assert.deepEqual(sent, [`/v1/projects/${P}/send`, '/v1/projects/mdq/send'], 'the higher priority first');
  // each approval went to the holder of its own worktree; mdq's one worktree is settled by it
  assert.deepEqual(await cx.read(), { comments: [], approved: [{ item: QA }], answers: [], settled: true });
  assert.deepEqual((await cc.read()).approved, [{ item: LATE }]);
}));

test('one Send carries the other comment when a new file leaves review, and the held-back words survive Drop, Undo and reload', async () => {
  const project = 'demos', gone = doc('views', 'changes/views/demo.md'), stays = doc('views', 'changes/views/summary.md');
  h.project(project);
  const holder = await h.agent(project, 'views', 'cx');
  h.write(project, gone, '# Demo\n\nThe second view.\n');
  h.write(project, stays, '# Summary\n\nThe two views.\n');
  await holder.review(gone);
  await holder.review(stays);
  await withPage(h, [at(gone, project)] as const, async (o) => {
    const page = o.page, words = 'Show the second view at full size.';
    await ready(page, gone);
    await comment(page, words);
    await page.goto(`${h.url}/${at(stays, project)}`);
    await ready(page, stays);
    await comment(page, 'Compare the two views.');
    await until(async () => (await bar(page).getAttribute('data-count')) === '2', 'both comments wait');
    h.fake.remove(project, gone);
    assert.equal(await item(gone, project), undefined, 'the new file left review before any approval');

    o.expect.push(/\/send$/);
    const sent = posts(page), send = bar(page).locator('button[data-act="send"]');
    await send.click();
    await toast(page, `Sent to ${project}: 1 comment. Held back: 1 comment on ${short(gone)}, which is no longer in review.`);
    assert.deepEqual(sent, [`/v1/projects/${project}/send`, `/v1/projects/${project}/send`]);
    assert.deepEqual((await item(stays, project)).comments.map((c: { text: string }) => c.text), ['Compare the two views.']);
    assert.equal(await bar(page).getAttribute('data-count'), '0');
    assert.equal(await send.isDisabled(), true);
    const chip = bar(page).getByRole('button', { name: '1 held back' });
    const list = bar(page).getByRole('dialog', { name: 'Held back' });
    await chip.click();
    await list.getByText(words).waitFor();
    assert.ok(flat(await list.textContent()).includes(`${project} · no longer in review`));
    await list.getByText(short(gone)).waitFor();
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'hidden' });
    await chip.click();
    await list.getByRole('button', { name: 'Drop' }).click();
    await chip.waitFor({ state: 'detached' });
    await page.locator('.toast button', { hasText: 'Undo' }).click();
    await chip.waitFor();
    assert.equal(sent.length, 2, 'Drop and Undo stay in the browser');

    await page.reload();
    await page.locator('.app[data-conn="live"]').waitFor();
    await chip.click();
    await list.getByText(words).waitFor();
    assert.equal(await send.isDisabled(), true);
  });
  // the holder reads the one comment that went
  assert.deepEqual((await holder.read()).comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[stays, ['Compare the two views.']]]);
});

test('a comment on an item approved and sent is counted at once and goes with the Send; the approved item stays approved', async () => {
  const L = 'lessons', BANDS = doc('bands', 'changes/bands/bands.md');
  h.project(L);
  const reader = await h.agent(L, 'bands', 'ag');
  h.write(L, BANDS, '# Bands\n\nBand zero is one constant.\n\nBand one is three functions.\n');
  await reader.review(BANDS);
  const hash = await h.hash(L, BANDS);
  await h.http('POST', `/v1/projects/${L}/approve`, { item: BANDS, hash });
  await h.http('POST', `/v1/projects/${L}/send`, {});
  assert.deepEqual(await reader.read(), { comments: [], approved: [{ item: BANDS }], answers: [], settled: true });      // the approval is read: what comes next is the questions alone
  await withPage(h, [at(BANDS, L)] as const, async (o) => {
    const page = o.page, sent = posts(page);
    let body: { rounds?: { item: string; hash?: string; comments: { text: string; kind?: string; anchor?: unknown }[] }[] } | null = null;
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/send')) body = r.postDataJSON(); });
    await ready(page, BANDS);
    await until(async () => (await bar(page).getAttribute('data-count')) === '0', 'nothing waits to be sent');
    assert.equal(await page.locator('.topbar button[data-act="send"]').isDisabled(), true);
    // master asks on a passage of the approved doc
    await selectWords(page, '.review .doc-body', 'Band one', 'functions.');
    await page.locator('.sel-menu button', { hasText: 'Explain' }).click();
    await page.locator('.composer textarea').fill('Which three?');
    await page.locator('.composer textarea').press('Control+Enter');
    await until(async () => (await barWords(page)).startsWith(`1 comment waiting in ${L}`), 'the bar counts it at once');
    assert.equal(await page.locator('.topbar button[data-act="send"]').isDisabled(), false);
    await page.locator('.review .pill.said', { hasText: 'Approved · 1 comment waits for the Send' }).waitFor();
    assert.deepEqual(sent, [], 'nothing reached the hub before the Send');
    assert.deepEqual((await item(BANDS, L)).comments ?? [], []);
    await page.reload();                                   // kept in this browser
    await page.locator('.app[data-conn="live"]').waitFor();
    await until(async () => (await barWords(page)).startsWith(`1 comment waiting in ${L}`), 'the bar counts it after a reload');
    // a second one, with no words, then one Send for both
    await ready(page, BANDS);
    await selectWords(page, '.review .doc-body', 'Band zero', 'constant.');
    await page.locator('.sel-menu button', { hasText: 'Explain' }).click();
    await page.locator('.composer button', { hasText: 'Add' }).click();
    await until(async () => (await barWords(page)).startsWith(`2 comments waiting in ${L}`), 'the bar counts both');
    await bar(page).locator('button[data-act="send"]').click();
    await toast(page, `Sent to ${L}: 2 comments.`);
    assert.equal(body!.rounds!.length, 1);
    assert.deepEqual([body!.rounds![0]!.item, body!.rounds![0]!.hash], [BANDS, hash]);
    assert.deepEqual(body!.rounds![0]!.comments.map((c) => [c.kind, c.text, (c.anchor as { lines: number[]; quote: string }).lines, (c.anchor as { quote: string }).quote]), [
      ['explain', 'Which three?', [5, 5], 'Band one is three functions.'],
      ['explain', '', [3, 3], 'Band zero is one constant.'],
    ]);
    await until(async () => (await bar(page).getAttribute('data-count')) === '0', 'nothing waits to be sent');
    await noCommentShown(page, L, BANDS, 2);
  });
  const now = await item(BANDS, L);
  assert.deepEqual([now.state, now.base, now.held ?? false], ['approved', hash, false], 'the doc stays approved, as master approved it');
  assert.deepEqual(now.comments.map((c: { text: string; kind?: string }) => [c.kind, c.text]), [['explain', 'Which three?'], ['explain', 'Explain this passage']]);
  const read = await reader.read();
  assert.deepEqual(read.comments.map((x: { item: string; comments: unknown[] }) => [x.item, x.comments.length]), [[BANDS, 2]], 'the worktree\'s holder reads both questions');
  assert.deepEqual([read.approved, read.settled], [[], false], 'no approval is told again, and the worktree is no longer settled');
});
