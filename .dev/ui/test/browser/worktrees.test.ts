// Worktrees (contract, "Worktrees", "Holders", "What master sent reaches the holder"): a project's
// page lists its worktrees with their holder, their OpenSpec changes and what waits; worktrees that
// share a change are a race, side by side under that change's name; a worktree nobody holds says so;
// what master sent and the holder has not read is shown with since when, and leaves at the holder's
// read; a worktree has its own page with its items, its questions and its "things done"; the page
// follows `worktrees.changed`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn, cx: StandIn, solo: StandIn;
const P = 'depth';
const A = doc('add-head-cc', 'changes/add-head/proposal.md'), A2 = doc('add-head-cc', 'changes/add-head/design.md');
const B = doc('add-head-cx', 'changes/add-head/proposal.md');
const S = doc('tune-loss', 'changes/tune-loss/proposal.md');
const card = (wt: string) => `.wt-card[data-worktree="${wt}"]`;

before(async () => {
  h = await Hub.start();
  h.project(P);
  h.write(P, doc('', 'specs/method/spec.md'), '# Method\n\nWhat is merged.\n');
  h.write(P, A, '# Add a head\n\nClaude\'s take.\n');
  h.write(P, A2, '# Design\n\nOne head.\n');
  h.write(P, B, '# Add a head\n\nCodex\'s take.\n');
  h.write(P, S, '# Tune the loss\n');
  h.write(P, doc('orphan', 'changes/orphan/proposal.md'), '# Nobody works here\n');
  cc = await h.agent(P, 'add-head-cc', 'cc');
  cx = await h.agent(P, 'add-head-cx', 'cx');
  solo = await h.agent(P, 'tune-loss', 'ag');
  await cc.review(A);
  await cx.review(B);
  await solo.review(S);
});
after(async () => { await closeChrome(); await h.stop(); });

test('"Code in VS Code" stands inside its card, in a race and outside one', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  await o.page.locator(card('tune-loss')).waitFor();
  for (const wt of ['tune-loss', 'orphan', 'add-head-cc']) {
    const [link, box] = await o.page.locator(card(wt)).evaluate((c) => {
      const a = c.querySelector('.wt-vscode')!, r = document.createRange();
      r.selectNodeContents(a);
      return [r, c].map((x) => { const b = x.getBoundingClientRect(); return { left: b.left, right: b.right }; });
    });
    assert.ok(link!.left >= box!.left && link!.right <= box!.right, `${wt}: ${link!.left} to ${link!.right} in ${box!.left} to ${box!.right}`);
  }
}));

test('a project\'s page lists its worktrees: the race first, its worktrees side by side under the change they share; then the others', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, sec = page.locator('.worktrees');
  await sec.locator(card('tune-loss')).waitFor();
  assert.equal(flat(await sec.locator('.list-head').first().textContent()), 'Worktrees · 4');
  const race = sec.locator('.race');
  assert.equal(await race.count(), 1, 'one race');
  assert.equal(await race.getAttribute('data-race'), 'add-head');
  assert.equal(flat(await race.locator('.race-name').textContent()), 'add-head');
  assert.deepEqual(await race.locator('.wt-card').evaluateAll((els) => els.map((x) => x.getAttribute('data-worktree'))), ['add-head-cc', 'add-head-cx']);
  // side by side: the two cards stand on one row, the first left of the second
  const boxes = await race.locator('.wt-card').evaluateAll((els) => els.map((x) => { const r = x.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) }; }));
  assert.equal(boxes[0]!.top, boxes[1]!.top, 'the race\'s cards stand on one row');
  assert.ok(boxes[0]!.right <= boxes[1]!.left, 'one beside the other');
  // each card of the race lists the files of the change in that worktree, with their marks, so master reads across
  assert.deepEqual(await race.locator(`${card('add-head-cc')} .wt-files a`).evaluateAll((els) => els.map((x) => `${x.textContent}:${x.getAttribute('data-mark')}`)), ['design.md:review', 'proposal.md:review']);
  assert.deepEqual(await race.locator(`${card('add-head-cx')} .wt-files a`).evaluateAll((els) => els.map((x) => `${x.textContent}:${x.getAttribute('data-mark')}`)), ['proposal.md:review']);
  assert.equal(await race.locator(`${card('add-head-cx')} .wt-files a`).getAttribute('href'), itemAt(P, B));
  // the worktrees that race with none stand after, by name
  assert.deepEqual(await sec.locator('.wt-single .wt-card').evaluateAll((els) => els.map((x) => x.getAttribute('data-worktree'))), ['orphan', 'tune-loss']);
  // a card says who holds the worktree, by the agent's type, and what waits
  assert.match(flat(await sec.locator(`${card('add-head-cx')} .wt-holder-line`).textContent()), /^cx Codex/);
  assert.match(flat(await sec.locator(`${card('tune-loss')} .wt-holder-line`).textContent()), /^ag Antigravity/);
  assert.equal(flat(await sec.locator(`${card('add-head-cc')} .wt-counts`).textContent()), '2 to review');
  // a worktree nobody holds says so
  assert.equal(await sec.locator(card('orphan')).getAttribute('data-holder'), '');
  assert.equal(flat(await sec.locator(`${card('orphan')} .wt-holder-line`).textContent()), 'Nobody holds it');
  // its code review opens VS Code on the worktree's folder
  const wt = (await h.worktrees(P)).find((x) => x.name === 'tune-loss');
  assert.equal(await sec.locator(`${card('tune-loss')} .wt-vscode`).getAttribute('href'), `vscode://file${wt.path}`);
}));

test('what master sent and the holder has not read is shown on the worktree, with since when; the holder\'s read takes it away', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, c = page.locator(card('add-head-cx'));
  await c.waitFor();
  assert.equal(await c.locator('.wt-unread-line').count(), 0, 'nothing unread yet');
  await h.http('POST', `/v1/projects/${P}/send`, { rounds: [{ item: B, hash: await h.hash(P, B), comments: [{ text: 'Name the head.' }] }] });
  await c.locator('.wt-unread-line').waitFor();
  assert.match(flat(await c.locator('.wt-unread-line').textContent()), /^1 thing you sent is not read by Codex yet · since just now$/);
  assert.equal(await c.getAttribute('data-unread'), '1');
  assert.equal(flat(await c.locator('.wt-counts').textContent()), '1 commented');
  // the side menu marks the worktree too
  await page.locator(`.side .ft-wt[data-worktree="add-head-cx"] .wt-unread`).waitFor();
  // the holder reads: nothing is unread any more, without a reload
  const got = await cx.read();
  assert.deepEqual(got.comments.map((x: { item: string }) => x.item), [B]);
  await c.locator('.wt-unread-line').waitFor({ state: 'detached' });
  assert.equal(await page.locator(`.side .ft-wt[data-worktree="add-head-cx"] .wt-unread`).count(), 0);
}));

test('a worktree nobody holds keeps what master sent for the agent that takes it, and says so', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page, O = doc('orphan', 'changes/orphan/proposal.md'), c = page.locator(card('orphan'));
  await c.waitFor();
  await h.http('POST', `/v1/projects/${P}/send`, { rounds: [{ item: O, hash: await h.hash(P, O), comments: [{ text: 'Who takes this?' }] }] });
  await c.locator('.wt-unread-line').waitFor();
  assert.match(flat(await c.locator('.wt-unread-line').textContent()), /^1 thing you sent waits for an agent to take it · since just now$/);
  await page.locator('.side .ft-wt[data-worktree="orphan"] .wt-nobody').waitFor();
  // an agent takes it: the card names its type, and what was sent still waits to be read
  const taker = await h.agent(P, 'orphan', 'cx');
  await until(async () => /^cx Codex/.test(flat(await c.locator('.wt-holder-line').textContent())), 'the card names the new holder');
  assert.match(flat(await c.locator('.wt-unread-line').textContent()), /is not read by Codex yet/);
  await taker.read();
  await c.locator('.wt-unread-line').waitFor({ state: 'detached' });
}));

test('a worktree\'s own page: its holder, its changes, its items, its questions and its things done', () => withPage(h, [`#/p/${P}/w/tune-loss`] as const, async (o) => {
  const page = o.page, view = page.locator('.wt-view[data-worktree="tune-loss"]');
  await view.locator('.wt-head').waitFor();
  assert.equal(flat(await view.locator('.wt-title').textContent()), 'tune-loss');
  assert.match(flat(await view.locator('.wt-holder-pill').textContent()), /^Held by Antigravity · since /);
  assert.match(flat(await view.locator('.wt-places').textContent()), /branch tune-loss · [0-9a-f]{7}.*changes tune-loss/);
  assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 1');
  assert.equal(await view.locator(`[data-group="needs"] .row[data-item="${S}"]`).count(), 1);
  // a question asked from the worktree is answered in place
  await solo.ask({ question: 'Which loss first?', options: [{ label: 'L1', detail: 'The plain one.' }, { label: 'Huber', detail: 'The robust one.' }] });
  await view.locator('.wt-question .qcard').waitFor();
  assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 2');
  await page.locator('.side .ft-wt[data-worktree="tune-loss"] .problem').waitFor();      // problem 1 on its row
  await view.locator('.wt-question .opt').first().click();
  await view.locator('.wt-question button', { hasText: 'Answer' }).click();
  await view.locator('.wt-question').waitFor({ state: 'detached' });
  // answered, and not read by its holder yet: the page says so, and the worktree counts it as unread
  await view.locator('.wt-answered').waitFor();
  assert.match(flat(await view.locator('.wt-answered').textContent()), /Which loss first\?You answered L1 .* its holder has not read it yet/);
  await view.locator('.wt-unread-line').waitFor();
  assert.deepEqual((await solo.read()).answers.map((a: { labels: string[] }) => a.labels), [['L1']]);
  await view.locator('.wt-answered').waitFor({ state: 'detached' });
  // approve its one item from the page, send, then the holder says its things are done: the notice with I know
  await view.locator(`.row[data-item="${S}"] button`, { hasText: 'Approve' }).click();
  await view.locator('[data-group="approved"] .row').waitFor();
  await page.keyboard.press('s');
  await page.locator('.toast', { hasText: `Sent to ${P}: 1 approval.` }).waitFor();
  await until(async () => (await view.getAttribute('data-settled')) === '', 'the worktree is settled');
  assert.equal(flat(await view.locator('.wt-facts .wt-settled').textContent()), 'settled');
  await solo.read();
  await solo.done('The loss is tuned: L1 first, Huber after.');
  const notice = view.locator('.done-notice');
  await notice.waitFor();
  assert.match(flat(await notice.textContent()), /depth \/ tune-loss · things doneThe loss is tuned: L1 first, Huber after\.Antigravity says/);
  await notice.locator('button[data-act="known"]').click();
  await notice.waitFor({ state: 'detached' });
  assert.equal((await h.inbox()).filter((e) => e.type === 'notice').length, 0);
}));

test('what master sent and the holder did not pick up in time stands on the worktree\'s page until the holder reads', () => withPage(h, [`#/p/${P}/w/add-head-cc`] as const, async (o) => {
  const page = o.page, view = page.locator('.wt-view[data-worktree="add-head-cc"]');
  await view.locator('.wt-head').waitFor();
  assert.equal(await view.locator('[data-group="sent"]').count(), 0, 'nothing was sent yet');
  await h.http('POST', `/v1/projects/${P}/send`, { worktree: 'add-head-cc', rounds: [{ item: A2, hash: await h.hash(P, A2), comments: [{ text: 'Why one head?' }] }] });
  const id = h.fake.notPickedUp(P, 'add-head-cc', '1 comment on changes/add-head/design.md waits since 14:02.');
  const late = view.locator(`[data-group="sent"] .wt-late[data-id="${id}"]`);
  await late.waitFor();
  assert.equal(flat(await view.locator('[data-group="sent"] .list-head').textContent()), 'Sent, not read yet · 1');
  assert.equal(flat(await late.locator('.nm').textContent()), 'What you sent was not picked up');
  assert.match(flat(await late.locator('.sub').textContent()), /^1 comment on changes\/add-head\/design\.md waits since 14:02\. · just now$/);
  assert.equal(await late.locator('button').count(), 0, 'nothing to press: the holder\'s read settles it');
  assert.equal((await h.inbox()).filter((e) => e.type === 'notice').length, 0, 'it is no row of the inbox');
  await cc.read();
  await view.locator('[data-group="sent"]').waitFor({ state: 'detached' });
}));

test('a worktree that is not there says so; one that comes shows without a reload', () => withPage(h, [`#/p/${P}`] as const, async (o) => {
  const page = o.page;
  o.expect.push(/\/v1\/projects\/depth\/(worktrees\/late|tree\?worktree=late)$/);
  await page.evaluate((to) => { location.hash = to; }, `#/p/${P}/w/late`);
  await page.locator('.empty', { hasText: 'No such worktree' }).waitFor();
  h.write(P, doc('late', 'changes/late/proposal.md'), '# Late\n');
  await page.locator('.wt-view[data-worktree="late"] .wt-head').waitFor();
  assert.equal(flat(await page.locator('.wt-view .wt-holder-pill').textContent()), 'Nobody holds it');
  await page.goto(`${h.url}/#/p/${P}`);
  await page.locator(card('late')).waitFor();
  h.fake.removeWorktree(P, 'late');
  await page.locator(card('late')).waitFor({ state: 'detached' });
}));
