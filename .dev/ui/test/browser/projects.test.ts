// The projects (contract, "Projects"): the hub finds them and the page makes none; the list names
// each one's folder, its priority and what waits there, higher priority first; one project's page
// lists its questions and its items by state, a worktree's code as one row; a project whose folder
// is gone says so and can be forgotten (asked first, and refused by the hub when the folder is there
// again), while a project that is there has no such button; a forgotten project's page is left for
// the inbox.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeChrome, doc, flat, Hub, itemAt, until, withPage } from '../harness.ts';

let h: Hub;
const A = doc('wt', 'changes/wt/a.md'), B = doc('wt', 'changes/wt/b.md'), C = doc('wt', 'changes/wt/c.md');
const listed = async () => (await h.http<{ id: string }[]>('GET', '/v1/projects')).map((p) => p.id);

before(async () => { h = await Hub.start(); });
after(async () => { await closeChrome(); await h.stop(); });

test('the list is empty until the hub finds a project; one it finds shows without a reload, and the page offers to make none', () => withPage(h, ['#/projects'] as const, async (o) => {
  const page = o.page, view = page.locator('.view[aria-label="Projects"]');
  await view.locator('.empty-note').waitFor();
  assert.equal(flat(await view.locator('.list-head').textContent()), 'No project yet');
  assert.match(flat(await view.locator('.empty-note').textContent()), /^The hub finds the projects of the workspace by itself/);
  assert.equal(await view.locator('form, input').count(), 0, 'no form makes a project');
  h.project('atlas');
  const row = view.locator('.row-p[data-project="atlas"]');
  await row.waitFor();
  assert.equal(flat(await view.locator('.list-head').textContent()), '1 project');
  const repo = (await h.http<{ id: string; repo: string }[]>('GET', '/v1/projects'))[0]!.repo;
  assert.equal(flat(await row.locator('.path').textContent()), `repo ${repo}`);
  assert.equal(await row.locator('.path').getAttribute('title'), repo);
  assert.equal(await row.locator('a.row-open').getAttribute('href'), '#/p/atlas');
  await page.locator('.side .proj-item[data-project="atlas"]').waitFor();
  assert.equal(flat(await page.locator('.side .tree-label').textContent()), 'Projects · 1');
}));

test('one project\'s view: its questions, then its items under Needs review, Commented and Approved, code per worktree', () => withPage(h, ['#/p/atlas'] as const, async (o) => {
  const w = await h.agent('atlas', 'wt', 'cc');
  for (const f of [A, B, C]) { h.write('atlas', f, `# ${f}\n`); await w.review(f); }
  for (const [f, text] of [['wt:src/x.py', '1\n'], ['wt:src/y.py', '2\n']] as const) { h.write('atlas', f, text); await w.review(f); }
  await h.http('POST', '/v1/projects/atlas/comments', { item: B, text: 'shorter', hash: await h.hash('atlas', B) });
  await h.http('POST', '/v1/projects/atlas/approve', { item: C, hash: await h.hash('atlas', C) });
  await w.ask({ question: 'Go on?', options: [{ label: 'Yes', detail: 'It goes on.' }, { label: 'No', detail: 'It stops.' }] });
  const group = (g: string) => o.page.locator(`.group[data-group="${g}"]`);
  await until(async () => (await group('approved').locator('.row').count()) === 1, 'the approved item');
  await group('questions').locator('.row-q').waitFor();
  assert.deepEqual(await o.page.locator('.view .pv-main > .group').evaluateAll((els) => els.map((x) => x.getAttribute('data-group') ?? x.getAttribute('aria-label'))),
    ['worktrees', 'questions', 'needs_review', 'commented', 'approved', 'Merged docs'], 'the lists of the page, in their order');
  assert.equal(flat(await group('questions').locator('.list-head').textContent()), 'Questions · 1');
  assert.equal(flat(await group('needs_review').locator('.list-head').textContent()), 'Needs review · 2');
  assert.deepEqual(await group('needs_review').locator('.rows > *').evaluateAll((els) => els.map((x) => x.getAttribute('data-item') ?? x.getAttribute('data-worktree'))), [A, 'wt']);
  assert.match(flat(await group('needs_review').locator(`.row[data-item="${A}"] .sub`).textContent()), /^wt · Markdown · by Claude Code · /, 'a row names its worktree, not its project');
  assert.equal(flat(await group('needs_review').locator('.row[data-type="code"] .nm').textContent()), 'wt · 2 code files');
  const wt = (await h.worktrees('atlas')).find((x) => x.name === 'wt');
  assert.equal(await group('needs_review').locator('.row[data-type="code"]').getAttribute('href'), `vscode://file${wt.path}`);
  assert.ok(flat(await group('commented').textContent()).includes('Commented (waits for the agent)'));
  assert.equal((await h.item('atlas', B))?.comments?.length, 1, 'the hub keeps the comment for the agent');
  assert.doesNotMatch(flat(await group('commented').locator(`.row[data-item="${B}"]`).textContent()), /comment|shorter/, 'a row says nothing of a sent comment');
  assert.equal(await group('approved').locator(`.row[data-item="${C}"]`).count(), 1);
}));

test('the list stands in master\'s priority order, and says what waits in each project and what is not sent', () => withPage(h, ['#/projects'] as const, async (o) => {
  const page = o.page, rows = page.locator('.view[aria-label="Projects"] .row-p');
  h.project('kiln', { priority: 2 });
  await until(async () => (await rows.count()) === 2, 'two projects');
  assert.deepEqual(await rows.evaluateAll((els) => els.map((x) => x.getAttribute('data-project'))), ['kiln', 'atlas'], 'the higher priority first');
  assert.equal(flat(await rows.nth(0).locator('.sub:not(.path)').textContent()), 'priority 2');
  // atlas: the question, a.md and the worktree's code row wait; the approval of c.md is not sent
  assert.equal(flat(await rows.nth(1).locator('.sub:not(.path)').textContent()), 'priority 0 · 3 waiting · 1 approval not sent');
  assert.equal(await rows.locator('button').count(), 0, 'a project that is there has no Forget, and nothing else to press');
  await h.http('PATCH', '/v1/projects/atlas', { priority: 5 });
  await until(async () => (await rows.first().getAttribute('data-project')) === 'atlas', 'atlas at priority 5 comes first, without a reload');
  assert.deepEqual(await page.locator('.side .proj-item').evaluateAll((els) => els.map((x) => x.getAttribute('data-project'))), ['atlas', 'kiln'], 'the side menu follows');
  await h.http('PATCH', '/v1/projects/atlas', { priority: 0 });
}));

test('a project whose folder is gone says so and offers Forget, which asks first; forgotten, it is gone from the hub and the page', () => withPage(h, ['#/projects'] as const, async (o) => {
  const page = o.page, row = page.locator('.row-p[data-project="atlas"]');
  await row.waitFor();
  assert.equal(await row.getByRole('button', { name: 'Forget' }).count(), 0, 'no Forget while its folder is there');
  await assert.rejects(h.http('DELETE', '/v1/projects/atlas'), /409/, 'the hub forgets no project that is there');
  h.fake.there('atlas', false);
  await row.getByRole('button', { name: 'Forget' }).waitFor();
  assert.equal(await row.getAttribute('data-gone'), '');
  assert.match(flat(await row.locator('.sub:not(.path)').textContent()), /^Its folder is gone: nothing of it is watched/);
  assert.equal(await page.locator('.row-p[data-project="kiln"] button').count(), 0, 'the project that is there has no such button');
  await page.locator('.side .proj-item[data-project="atlas"][data-gone]').waitFor();
  // its own page says it too, and where to forget it
  await page.goto(`${h.url}/#/p/atlas`);
  assert.equal(flat(await page.locator('.view .pv-side .pv-gone').textContent()), 'Its folder is gone: nothing of it is watched. Forget it from Projects.');
  await page.goto(`${h.url}/#/projects`);
  await row.getByRole('button', { name: 'Forget' }).click();
  const ask = row.locator('.confirm');
  assert.equal(flat(await ask.locator('.confirm-text').textContent()),
    'Forget atlas? What the hub kept of it is removed: its items in review, their comments, its questions, checks and notices. Its folder and its git history are not touched.');
  await ask.getByRole('button', { name: 'Keep' }).click();
  assert.equal(await row.locator('.confirm').count(), 0);
  assert.deepEqual(await listed(), ['kiln', 'atlas'], 'Keep forgets nothing');
  await row.getByRole('button', { name: 'Forget' }).click();
  await row.getByRole('button', { name: 'Forget atlas' }).click();
  await row.waitFor({ state: 'detached' });
  await page.locator('.toast', { hasText: 'atlas was forgotten.' }).waitFor();
  await page.locator('.side .proj-item[data-project="atlas"]').waitFor({ state: 'detached' });
  assert.deepEqual(await listed(), ['kiln']);
  assert.ok(!(await h.inbox()).some((e) => (e.item ?? e.question).project === 'atlas'), 'nothing of it waits any more');
  await page.goto(`${h.url}/#/p/atlas`);
  await page.locator('.empty-box h1', { hasText: 'No such project' }).waitFor();
  await page.goto(`${h.url}/${itemAt('atlas', 'w1:openspec/changes/x/a.md')}`);
  await page.locator('.titlerow button', { hasText: 'Back' }).waitFor();
  await page.locator('.empty-box h1', { hasText: 'No such project' }).waitFor();         // a kept address of one of its files says so too
}));

test('a Forget the hub refuses, the folder being there again: its words stand under the row, and nothing is forgotten', () => withPage(h, ['#/projects'] as const, async (o) => {
  const page = o.page, row = page.locator('.row-p[data-project="kiln"]');
  h.fake.there('kiln', false);
  await row.getByRole('button', { name: 'Forget' }).waitFor();
  // the list the page holds stays the one it read while the folder comes back
  let frozen = true;
  const before = await (await fetch(`${h.url}/v1/projects`)).text();
  await page.route(`${h.url}/v1/projects`, (r) => (frozen && r.request().method() === 'GET' ? r.fulfill({ contentType: 'application/json', body: before }) : r.continue()));
  h.fake.there('kiln', true);
  o.expect.push(/\/v1\/projects\/kiln$/);
  await row.getByRole('button', { name: 'Forget' }).click();
  await row.getByRole('button', { name: 'Forget kiln' }).click();
  await row.locator('.refused').waitFor();
  assert.equal(flat(await row.locator('.refused').textContent()), 'kiln is there: only a project whose folder is gone is forgotten');
  assert.deepEqual(await listed(), ['kiln'], 'nothing was forgotten');
  // the list read again: the project is there, and Forget is offered no more
  frozen = false;
  await row.locator('.confirm').getByRole('button', { name: 'Keep' }).click();
  h.fake.emit('projects.changed');
  await until(async () => (await row.getAttribute('data-gone')) === null, 'the row says it is there again');
  assert.equal(await row.getByRole('button', { name: 'Forget' }).count(), 0);
}));

test('a forgotten project\'s view is left for the inbox', () => withPage(h, ['#/p/kiln'] as const, async (o) => {
  await o.page.locator('.view[aria-label="Project kiln"]').waitFor();
  h.fake.there('kiln', false);
  await o.page.locator('.view .pv-side .pv-gone').waitFor();
  await h.http('DELETE', '/v1/projects/kiln');
  await o.page.locator('.view[aria-label="Inbox"]').waitFor();
  assert.equal(new URL(o.page.url()).hash, '#/inbox');
  assert.deepEqual(await listed(), []);
}));
