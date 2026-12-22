// The inbox (contract, "Inbox", "Things done"): its sections (Questions, then To review, then Things
// done), each across projects in master's priority order and oldest first; one VS Code row per
// worktree for its code; approve and reject from the list with their refusals; what agents do shown
// live; a question answered in place; a "things done" notice with its one button, I know. An approval
// is final at once and held by the hub; a reject waits in this browser; both reach the worktree's
// holder at master's Send.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage, type StandIn } from '../harness.ts';

let h: Hub, head: StandIn, losses: StandIn, glaze: StandIn, table: StandIn;
const A = doc('add-head', 'changes/add-head/proposal.md'), C = doc('add-head', 'changes/add-head/design.md');
const B = doc('glaze', 'changes/glaze/notes.md'), LATE = doc('glaze', 'changes/glaze/late.md');
const T = doc('loss-table', 'changes/loss-table/proposal.md');
const TRAIN = 'compare-losses:src/train.py', LOSS = 'compare-losses:src/loss.py', HEAD = 'add-head:src/head.py';
const inbox = '.view[aria-label="Inbox"]';
const sec = (id: string) => `${inbox} .inbox-sec[data-sec="${id}"]`;
const row = (item: string) => `.row[data-type="item"][data-item="${item}"]`;
const codeRow = (worktree: string) => `.row[data-type="code"][data-worktree="${worktree}"]`;
const approve = async (project: string, item: string) => h.http('POST', `/v1/projects/${project}/approve`, { item, hash: await h.hash(project, item) });

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.project('kiln');
  h.project('mdq');
  head = await h.agent('demo', 'add-head', 'cc');
  losses = await h.agent('demo', 'compare-losses', 'cx');
  glaze = await h.agent('kiln', 'glaze', 'cc');
  table = await h.agent('mdq', 'loss-table', 'cx');
  // put in review one after the other: the inbox lists them oldest first
  for (const [agent, item, content] of [[head, A, '# A\n'], [losses, TRAIN, 'print(1)\n'], [glaze, B, '# B\n'], [losses, LOSS, 'print(2)\n'], [head, HEAD, 'print(3)\n']] as const) {
    h.write(agent.project, item, content);
    await agent.review(item);
  }
  await glaze.ask({ question: 'Which split?', options: [{ label: 'Indoor', detail: 'Only indoor scenes.' }, { label: 'All', detail: 'Every scene.' }] });
});
after(async () => { await closeChrome(); await h.stop(); });

test('Questions, then To review, each oldest first across projects; the code of a worktree is one row, at its oldest file\'s place', () => withPage(h, [] as const, async (o) => {
  const rows = o.page.locator(`${inbox} .rows > *`);
  await until(async () => (await rows.count()) === 5, 'five rows');
  const kinds = await rows.evaluateAll((els) => els.map((x) => `${x.getAttribute('data-type')}:${x.getAttribute('data-project') ?? ''}:${x.getAttribute('data-worktree') ?? ''}`));
  assert.deepEqual(kinds, ['question::', 'item:demo:', 'code:demo:compare-losses', 'item:kiln:', 'code:demo:add-head']);
  assert.deepEqual(await o.page.locator(`${inbox} .inbox-sec`).evaluateAll((els) => els.map((x) => `${x.getAttribute('data-sec')}: ${x.querySelector('.list-head')?.textContent}`)),
    ['questions: Questions · 1', 'review: To review · 4']);
  assert.equal(flat(await o.page.locator('.inbox-count').textContent()), '5 things need you');
  // a document's row names its path inside the openspec folder, its project, its worktree and who marked it
  assert.equal(flat(await o.page.locator(`${row(A)} .nm`).textContent()), 'changes/add-head/proposal.md');
  assert.match(flat(await o.page.locator(`${row(A)} .sub`).textContent()), /^demo · add-head · Markdown · by Claude Code · /);
  // a worktree's code is one row, which opens VS Code on the worktree's folder
  const code = o.page.locator(codeRow('compare-losses'));
  assert.equal(flat(await code.locator('.nm').textContent()), 'compare-losses · 2 code files');
  const wt = (await h.worktrees('demo')).find((x) => x.name === 'compare-losses');
  await until(async () => (await code.getAttribute('href')) === `vscode://file${wt.path}`, 'the code row opens VS Code on the worktree\'s folder');
  assert.equal(await code.locator('img.vscode-icon').getAttribute('src'), 'assets/vscode.svg');
  assert.equal(await code.locator('button').count(), 0, 'no Approve or Reject on a code row');
  assert.equal(flat(await o.page.locator(`${codeRow('add-head')} .nm`).textContent()), 'add-head · 1 code file');
  await until(async () => (await o.page.title()) === '(5) Cortex', 'the title counts five');
  assert.equal(flat(await o.page.locator('.side .needs-link .need').textContent()), '5');
  assert.equal(flat(await o.page.locator('.side .proj-item[data-project="demo"] .need').textContent()), '3');
  assert.match(flat(await o.page.locator('.row-q .sub').textContent()), /^kiln · glaze · Claude Code asks · Choose one · /);
}));

test('Approve from the list: the row leaves and the hub holds it approved; the worktree\'s holder reads it only after Send', () => withPage(h, [] as const, async (o) => {
  await o.page.locator(`${row(A)} button`, { hasText: 'Approve' }).click();
  await o.page.locator(row(A)).waitFor({ state: 'detached' });
  const it = await h.item('demo', A);
  assert.equal(it.state, 'approved');
  assert.equal(it.held, true, 'held until the Send');
  assert.deepEqual((await head.read()).approved, [], 'nothing reaches the holder before the Send');
  const bar = o.page.locator('.topbar .send');
  await until(async () => flat(await bar.locator('.send-count').textContent()).startsWith('1 approval waiting in demo'), 'the bar counts the approval');
  await bar.locator('button[data-act="send"]').click();
  await o.page.locator('.toast', { hasText: 'Sent to demo: 1 approval.' }).waitFor();
  assert.deepEqual((await head.read()).approved.map((x: { item: string }) => x.item), [A], 'the holder\'s read brings the approval');
  await until(async () => (await bar.getAttribute('data-count')) === '0', 'nothing waits to be sent');
  assert.equal((await h.item('demo', A)).held, false);
}));

test('Reject from the list waits for Send: the row says so and offers Remove; at Send the hub holds one comment, "rejected"', () => withPage(h, [] as const, async (o) => {
  const r = o.page.locator(row(B));
  await r.locator('button', { hasText: 'Reject' }).click();
  await r.locator('.row-said', { hasText: 'Rejected · waits for Send' }).waitFor();
  assert.equal((await h.item('kiln', B)).state, 'needs_review', 'nothing reached the hub');
  await r.locator('button[data-act="remove"]').click();
  await o.page.locator('.toast', { hasText: 'Reject removed.' }).waitFor();
  assert.equal(await r.locator('.row-said').count(), 0);
  await o.page.locator('.toast button', { hasText: 'Undo' }).click();
  await r.locator('.row-said', { hasText: 'Rejected · waits for Send' }).waitFor();
  await o.page.keyboard.press('s');
  await r.waitFor({ state: 'detached' });
  const it = await h.item('kiln', B);
  assert.equal(it.state, 'commented');
  assert.deepEqual(it.comments.map((c: { text: string }) => c.text), ['rejected']);
  assert.deepEqual((await glaze.read()).comments.map((x: { item: string; comments: { text: string }[] }) => [x.item, x.comments.map((c) => c.text)]), [[B, ['rejected']]], 'the holder reads the reject');
}));

test('a file changed after the list was read: Approve is refused, the row stands and says so; a second press approves', () => withPage(h, [] as const, async (o) => {
  h.write('demo', C, '# C\n\nfirst\n');
  await head.review(C);
  await o.page.locator(row(C)).waitFor();
  // the list the page holds stays the one it read, until master presses Approve
  let frozen = true;
  const before = await (await fetch(`${h.url}/v1/inbox`)).text();
  await o.page.route(`${h.url}/v1/inbox`, (r) => (frozen ? r.fulfill({ contentType: 'application/json', body: before }) : r.continue()));
  await o.page.route(`${h.url}/v1/projects/demo/approve`, (r) => { frozen = false; return r.continue(); });
  const was = await h.hash('demo', C);
  h.write('demo', C, '# C\n\nsecond\n');
  assert.notEqual(await h.hash('demo', C), was, 'the hub sees the change');
  o.expect.push(/\/v1\/projects\/demo\/approve$/);
  await o.page.locator(`${row(C)} button`, { hasText: 'Approve' }).click();
  await o.page.locator(`${row(C)} .refused`, { hasText: 'It changed since this list was read' }).waitFor();
  assert.equal((await h.item('demo', C)).state, 'needs_review');
  await o.page.locator(`${row(C)} button`, { hasText: 'Approve' }).click();
  await o.page.locator(row(C)).waitFor({ state: 'detached' });
  const it = await h.item('demo', C);
  assert.equal(it.state, 'approved');
  assert.equal(it.base, await h.hash('demo', C));
}));

test('what an agent puts in review appears without a reload, and a code row leaves when its files are approved', () => withPage(h, [] as const, async (o) => {
  h.write('kiln', LATE, '# Late\n');
  await glaze.review(LATE);
  await o.page.locator(row(LATE)).waitFor();
  assert.equal(await o.page.locator(row(LATE)).getAttribute('data-project'), 'kiln');
  const code = o.page.locator(codeRow('compare-losses'));
  await code.waitFor();
  await approve('demo', TRAIN);
  await until(async () => flat(await code.locator('.nm').textContent()) === 'compare-losses · 1 code file', 'one file left');
  await approve('demo', LOSS);
  await code.waitFor({ state: 'detached' });
  await o.page.locator(codeRow('add-head')).waitFor();
  await o.page.locator(row(LATE)).click();
  await until(() => new URL(o.page.url()).hash === itemAt('kiln', LATE), 'a click on the row opens the review');
}));

test('things done: the holder\'s words with I know, in the last section; the notice leaves and the hub knows it', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  await page.locator(`${inbox} .inbox-count`).waitFor();
  assert.equal(await page.locator(sec('done')).count(), 0, 'no section while no notice stands');
  // a holder's done is refused while something of its worktree waits for master
  h.write('mdq', T, '# The loss table\n');
  await table.review(T);
  await page.locator(row(T)).waitFor();
  assert.match(await table.done('Too early.').then(() => '', (err: Error) => err.message), /409/, 'done is refused while an item of the worktree waits');
  await page.locator(`${row(T)} button`, { hasText: 'Approve' }).click();
  await page.locator(row(T)).waitFor({ state: 'detached' });
  await table.done('The loss table is in.\nThe plots follow tomorrow.');
  const n = page.locator(`${sec('done')} .row.done-notice[data-project="mdq"]`);
  await n.waitFor();
  assert.equal(flat(await page.locator(`${sec('done')} .list-head`).textContent()), 'Things done · 1');
  assert.equal(flat(await n.locator('.nm').textContent()), 'mdq / loss-table · things done');
  assert.equal(await n.locator('.done-text').evaluate((el) => (el as HTMLElement).innerText), 'The loss table is in.\nThe plots follow tomorrow.');
  assert.match(flat(await n.locator('.sub').textContent()), /^Codex says · /);
  assert.deepEqual(await n.locator('button').allTextContents(), ['I know'], 'the one button');
  // the sections stand in this order, and every row is counted: the question, add-head's code, late.md and the notice
  assert.deepEqual(await page.locator(`${inbox} .inbox-sec`).evaluateAll((els) => els.map((x) => x.getAttribute('data-sec'))), ['questions', 'review', 'done']);
  assert.equal(flat(await page.locator('.inbox-count').textContent()), '4 things need you');
  await until(async () => (await page.title()) === '(4) Cortex', 'the title counts the notice');
  assert.equal(flat(await page.locator('.side .needs-link .need').textContent()), '4');
  assert.equal(flat(await page.locator('.side .proj-item[data-project="mdq"] .need').textContent()), '1');
  const id = Number(await n.getAttribute('data-id'));
  const held = (await h.inbox()).find((x) => x.type === 'notice');
  assert.deepEqual([held.notice.id, held.notice.kind, held.notice.agent, held.notice.worktree], [id, 'done', 'cx', 'loss-table'], 'the card is the hub\'s notice');
  await n.locator('button[data-act="known"]').click();
  await n.waitFor({ state: 'detached' });
  assert.equal(await page.locator(sec('done')).count(), 0, 'its section leaves with it');
  assert.ok(!(await h.inbox()).some((x) => x.type === 'notice'), 'the hub lists it no more');
  assert.equal(await page.locator('.side .proj-item[data-project="mdq"] .need').count(), 0);
  await until(async () => (await page.title()) === '(3) Cortex', 'the title counts it no more');
}));

test('a new things done takes the place of the worktree\'s older one master has not known; another worktree\'s stands beside it', () => withPage(h, [] as const, async (o) => {
  const page = o.page, notices = page.locator(`${sec('done')} .row.done-notice`);
  await table.done('The first pass is in.');
  await notices.waitFor();
  const first = Number(await notices.getAttribute('data-id'));
  assert.equal(flat(await notices.locator('.done-text').textContent()), 'The first pass is in.');
  await table.done('The second pass is in too.');
  await until(async () => flat(await notices.first().locator('.done-text').textContent()) === 'The second pass is in too.', 'the newer words stand');
  assert.equal(await notices.count(), 1, 'one notice for the worktree');
  assert.notEqual(Number(await notices.getAttribute('data-id')), first, 'it is a new notice');
  assert.deepEqual((await h.inbox()).filter((x) => x.type === 'notice').map((x) => x.notice.text), ['The second pass is in too.'], 'the hub keeps the newer one alone');
  // another worktree of the project says its own: both stand, each with its I know
  const plots = await h.agent('mdq', 'plots', 'ag');
  await plots.done('The plots are drawn.');
  await until(async () => (await notices.count()) === 2, 'two notices');
  assert.equal(flat(await page.locator(`${sec('done')} .list-head`).textContent()), 'Things done · 2');
  assert.deepEqual(await notices.locator('.nm').allTextContents(), ['mdq / loss-table · things done', 'mdq / plots · things done']);
  assert.match(flat(await notices.nth(1).locator('.sub').textContent()), /^Antigravity says · /);
  await notices.nth(0).locator('button[data-act="known"]').click();
  await until(async () => (await notices.count()) === 1, 'the one master knows leaves');
  assert.equal(flat(await notices.locator('.nm').textContent()), 'mdq / plots · things done', 'the other stands');
  await notices.locator('button[data-act="known"]').click();
  await page.locator(sec('done')).waitFor({ state: 'detached' });
  assert.ok(!(await h.inbox()).some((x) => x.type === 'notice'));
}));

test('a question is answered in place and goes at once', () => withPage(h, [] as const, async (o) => {
  const page = o.page, q = page.locator(`${sec('questions')} .row-q`);
  await q.waitFor();
  assert.equal(flat(await page.locator(`${sec('questions')} .list-head`).textContent()), 'Questions · 1');
  assert.equal(flat(await page.locator(`${sec('questions')} .sec-note`).textContent()), 'each answer goes at once');
  await q.locator('button.row').click();
  await q.locator('.opt', { hasText: 'All' }).first().click();
  await q.locator('button', { hasText: 'Answer' }).click();
  await page.locator(sec('questions')).waitFor({ state: 'detached' });
  assert.ok(!(await h.inbox()).some((x) => x.type === 'question'), 'the hub holds the answer: the question waits no more');
  assert.deepEqual((await glaze.read()).answers.map((a: { asked: string; labels: string[] }) => [a.asked, a.labels]), [['Which split?', ['All']]], 'the holder reads it with no Send');
}));

test('projects stand in master\'s priority order, without a reload', () => withPage(h, [] as const, async (o) => {
  const page = o.page, rows = page.locator(`${sec('review')} .rows > *`);
  await until(async () => (await rows.count()) === 2, 'two rows to review');
  const order = () => rows.evaluateAll((els) => els.map((x) => `${x.getAttribute('data-project')}:${x.getAttribute('data-type')}`));
  assert.deepEqual(await order(), ['demo:code', 'kiln:item'], 'both at priority 0: the oldest first');
  assert.equal(flat(await page.locator(`${inbox} .titlerow .crumb`).textContent()), 'Inboxover 2 projects');
  await h.http('PATCH', '/v1/projects/kiln', { priority: 3 });
  await until(async () => JSON.stringify(await order()) === JSON.stringify(['kiln:item', 'demo:code']), 'kiln at priority 3 comes first, without a reload');
  await h.http('PATCH', '/v1/projects/kiln', { priority: 0 });
  await until(async () => JSON.stringify(await order()) === JSON.stringify(['demo:code', 'kiln:item']), 'back at priority 0, the oldest first again');
}));
