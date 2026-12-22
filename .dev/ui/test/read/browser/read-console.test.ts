// Console (src/read/console.tsx, console-form.tsx) on the page's stand-in hub and the real papers service: the cards
// of the kinds the Console starts, with no repeat; a task started from its card reaches the coordinator as one line
// through the hub; its agent takes it, says its progress and sends a preview; master unticks a row and approves, and
// the coordinator is told how many rows; the agent's report is shown; Drop all and Stop each tell the coordinator; a
// task made in the coordinator's session shows as Asked for and tells no line; with no coordinator a task stays Asked
// for, its line waits in the service, and the coordinator's look takes it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { closeChrome, flat, until, withPage } from '../../harness.ts';
import type { Job } from '../../../src/read/types.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  s.anchor('Geometric priors', 'Compare geometry across several cameras.');
  await s.library([{ key: 'COLL0001', name: '3DV' }], [{ key: 'DEPTH001', title: 'Multi-view depth', citekey: 'depth2025', pdf: 'PDF00001', collections: ['COLL0001'] }]);
});
after(async () => { await closeChrome(); await s?.stop(); });

const CONSOLE = '#/read/console';
const jobRow = (page: Page, id: number): Locator => page.locator(`.work-job[data-read-row="${id}"]`);
const status = (page: Page, id: number, text: string) => jobRow(page, id).locator('.work-job-head .work-state').filter({ hasText: new RegExp(`^${text}$`) }).waitFor();
const card = (page: Page, title: string) => page.locator('.work-card').filter({ has: page.locator('summary b').getByText(title, { exact: true }) });
async function openCard(page: Page, title: string): Promise<Locator> {
  const c = card(page, title);
  if (!(await c.evaluate((el) => (el as HTMLDetailsElement).open))) await c.locator('summary').click();
  const form = c.getByRole('form', { name: `Start ${title}`, exact: true });
  await form.waitFor();
  return form;
}
/** Starts a search from its card and answers the task the service made. */
async function startSearch(page: Page, guidance: string): Promise<Job> {
  const had = new Set((await s.jobs()).map((j) => j.id));
  const form = await openCard(page, 'Search for papers');
  await form.getByRole('textbox', { name: 'Guidance', exact: true }).fill(guidance);
  await form.getByRole('button', { name: 'Start', exact: true }).click();
  const job = await until(async () => (await s.jobs()).find((j) => !had.has(j.id)), 'the service made the task');
  await status(page, job.id, 'Asked for');
  return job;
}

test('with no coordinator a task stays Asked for and its line waits; the coordinator\'s look takes it', { skip }, () => withPage(s.hub, [CONSOLE] as const, async (o) => {
  const page = o.page;
  await page.locator('.work-card').nth(6).waitFor();
  assert.deepEqual(await page.locator('.work-card summary b').allTextContents(),
    ['Search for papers', 'Check Gmail subscriptions', 'Check watched venues', 'Set venue watch state', 'Resolve venues', 'Undo venue resolution', 'Sync the library'], 'every kind the Console starts, and not the import');
  assert.equal(flat(await page.locator('[data-coordinator="none"]').textContent()).startsWith('No coordinator is named: a task you start waits until one is.'), true);
  const form = await openCard(page, 'Search for papers');
  assert.equal(await form.locator('[data-repeat], [data-days]').count(), 0, 'no task repeats');
  await form.getByText('Compare geometry across several cameras.', { exact: true }).waitFor();
  const job = await startSearch(page, 'monocular depth without a coordinator');
  assert.deepEqual(job.input, { guidance: 'monocular depth without a coordinator', anchors: [] });
  assert.equal(job.told, '');
  assert.deepEqual(s.lines, [], 'no coordinator: the hub carried nothing');
  // the line is kept: the coordinator, once there, finds it in its look, and takes it
  const look = await s.look();
  assert.deepEqual(look.lines, [`Console job ${job.id} · Search for papers: monocular depth without a coordinator · asked`]);
  assert.deepEqual((await s.look()).lines, [], 'a line taken is not given again');
  assert.deepEqual(look.jobs.map((j) => [j.id, j.state]), [[job.id, 'asked']]);
  // the coordinator cannot start an agent: it ends the task as failed, with why
  await s.work(job.id, { state: 'failed', report: { text: 'No agent could be started.', links: [], failed: [] } }, 'library/coordinator');
  await status(page, job.id, 'Failed');
}));

test('a task from its card to its report: the line, the agent\'s progress, the preview\'s ticks and the decision', { skip }, () => withPage(s.hub, [CONSOLE] as const, async (o) => {
  const page = o.page;
  s.coordinator('term-1');
  await page.locator('[data-coordinator="named"]').getByText('Coordinator: named, at terminal term-1', { exact: true }).waitFor();
  const job = await startSearch(page, 'monocular depth');
  const title = `Console job ${job.id} · Search for papers: monocular depth`;
  await until(() => s.lines.at(-1) === `${title} · asked`, 'the hub carried the line');
  assert.deepEqual(s.hub.fake.lines.at(-1), { project: 'library', terminal: 'term-1', line: `${title} · asked` });
  await until(async () => (await s.job(job.id)).told !== '', 'the task says when the coordinator was told');
  await page.locator('.toast').getByText('Task started: Search for papers', { exact: true }).waitFor();

  // the agent the coordinator started takes the job and says where it stands
  await s.work(job.id, { state: 'running' });
  await status(page, job.id, 'Running');
  await s.work(job.id, { line: '3 alert mails, 41 papers' });
  const row = jobRow(page, job.id);
  await row.locator('[data-line]').getByText('3 alert mails, 41 papers', { exact: true }).waitFor();
  assert.equal(flat(await row.locator('[data-holder]').textContent()), `worked by j-${job.id}`);

  // its preview waits for master: three rows, all ticked; master unticks one and approves
  await s.work(job.id, { state: 'waiting', preview: [{ id: 'a', text: 'Set Venue: CVPR 2025 on Multi-view depth', link: 'zotero://select/library/items/DEPTH001' }, { id: 'b', text: 'Set Venue: ICCV 2025 on Temporal flow' }, { id: 'c', text: 'Set Venue: NeurIPS 2025 on Sparse views' }] });
  await status(page, job.id, 'Waits for you');
  assert.equal(flat(await row.locator('[data-ticked]').textContent()), '3 of 3 ticked');
  assert.equal(await row.locator('.work-preview-rows li a').getAttribute('href'), 'zotero://select/library/items/DEPTH001');
  await row.getByRole('checkbox', { name: 'Tick Set Venue: ICCV 2025 on Temporal flow', exact: true }).uncheck();
  assert.equal(flat(await row.locator('[data-ticked]').textContent()), '2 of 3 ticked');
  await row.locator('button[data-preview-approve]').click();
  await status(page, job.id, 'Running');
  await until(() => s.lines.at(-1) === `${title} · preview approved, 2 rows`, 'the coordinator is told of the decision');
  assert.equal(flat(await row.locator('[data-decision] p').textContent()), 'Approved 2 of 3 rows');
  // the agent reads the decision: exactly the ticked rows
  const told = await s.work(job.id, { state: 'running' });
  assert.deepEqual([told.decision?.decision, told.decision?.rows], ['approved', ['a', 'c']]);

  // its report ends the task
  await s.work(job.id, { state: 'done', report: { text: 'Wrote **2** Venue lines.\n\nSee [[02-papers/library/3DV]].', links: [{ label: 'Multi-view depth', url: 'zotero://select/library/items/DEPTH001' }], failed: ['Sparse views: Zotero refused the write'] } });
  await status(page, job.id, 'Done');
  const report = row.locator('.work-report');
  await report.locator('strong').getByText('2', { exact: true }).waitFor();
  assert.equal(await report.getByRole('link', { name: '02-papers/library/3DV' }).getAttribute('href'), 'obsidian://open?vault=00-brain&file=02-papers%2Flibrary%2F3DV', 'a page of the vault opens in Obsidian');
  await report.getByText('Sparse views: Zotero refused the write').waitFor();
  assert.equal(await report.getByRole('link', { name: 'Multi-view depth' }).getAttribute('href'), 'zotero://select/library/items/DEPTH001');
}));

test('Drop all, Stop and a task made in the coordinator\'s session', { skip }, () => withPage(s.hub, [CONSOLE] as const, async (o) => {
  const page = o.page;
  s.coordinator('term-1');
  // a preview dropped: nothing is written, and the coordinator is told
  const dropped = await startSearch(page, 'a preview to drop');
  await s.work(dropped.id, { state: 'running' });
  await s.work(dropped.id, { state: 'waiting', preview: [{ id: 'a', text: 'One row' }] });
  await status(page, dropped.id, 'Waits for you');
  const row = jobRow(page, dropped.id);
  await row.locator('button[data-action="Drop all"]').click();
  await row.getByRole('button', { name: 'Confirm drop all', exact: true }).click();
  await status(page, dropped.id, 'Running');
  await until(() => s.lines.at(-1) === `Console job ${dropped.id} · Search for papers: a preview to drop · preview dropped`, 'the coordinator is told of the drop');
  assert.equal(flat(await row.locator('[data-decision] p').textContent()), 'Dropped');
  await s.work(dropped.id, { state: 'done', report: { text: 'Nothing was written.', links: [], failed: [] } });
  await status(page, dropped.id, 'Done');

  // a task stopped while it runs: the coordinator is told, and the agent hands in its one report
  const stopped = await startSearch(page, 'a task to stop');
  await s.work(stopped.id, { state: 'running' });
  await status(page, stopped.id, 'Running');
  const second = jobRow(page, stopped.id);
  await second.locator('.work-job-toggle').click();
  await second.locator('button[data-action="Stop"]').click();
  await second.getByRole('button', { name: 'Confirm stop', exact: true }).click();
  await status(page, stopped.id, 'Stopped');
  await until(() => s.lines.at(-1) === `Console job ${stopped.id} · Search for papers: a task to stop · stopped`, 'the coordinator is told of the stop');
  await second.locator('.read-status').getByText('Stopped: its report is still to come.', { exact: true }).waitFor();
  await s.work(stopped.id, { report: { text: 'Stopped after 12 of 40 lookups; nothing was written.', links: [], failed: [] } });
  await second.locator('.work-report').getByText('Stopped after 12 of 40 lookups; nothing was written.').waitFor();

  // a task asked for in words: the coordinator makes the job, it shows here, and no line tells of it
  const before = s.lines.length;
  const chat = await s.ask('gmail_check', {});
  await status(page, chat.id, 'Asked for');
  assert.equal(flat(await jobRow(page, chat.id).locator('.work-job-toggle strong').textContent()), 'Check Gmail subscriptions');
  assert.equal(s.lines.length, before, 'its maker is the one a line would tell');
  await s.work(chat.id, { state: 'failed', report: { text: 'Gmail is not set up.', links: [], failed: [] } }, 'library/coordinator');
  await status(page, chat.id, 'Failed');
  // the address of a task unfolds and focuses it, also under a filter that would hide it
  await page.evaluate((id) => { location.hash = `#/read/console/${id}?state=open`; }, dropped.id);
  await until(() => jobRow(page, dropped.id).evaluate((el) => el === document.activeElement), 'the addressed task has the focus');
  await jobRow(page, dropped.id).locator('.work-report').getByText('Nothing was written.').waitFor();
}));
