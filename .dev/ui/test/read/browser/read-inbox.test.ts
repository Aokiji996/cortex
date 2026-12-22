// The read views' rows of the inbox (src/read/follow-jobs.ts, needs.ts, entries.tsx `ReadInbox`) on the page's
// stand-in hub and the real papers service: a task whose preview waits for master's decision, a task that failed, a
// task the coordinator could not be told of, and, while master is away, a task done since. Each is counted in the side
// menu and the page's title, and leads to its task in the Console. A page that never showed a read view asks the
// papers service nothing.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, flat, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack;
const skip = papersBin() ? false : NO_PAPERS;
before(async () => { if (!skip) s = await ReadStack.start({ zotero: false }); });
after(async () => { await closeChrome(); await s?.stop(); });

const HEARD = 'localStorage.setItem("cortex-ui-papers", "1")';
const rows = (page: Page) => page.locator('.inbox-sec[data-sec="read"] .row.read-row .nm').evaluateAll((xs) => xs.map((x) => (x.textContent ?? '').replace(/\s+/g, ' ').trim()));
const count = (page: Page) => page.locator('.side .needs-link').evaluate((a) => a.querySelector('.need')?.textContent ?? '');
const search = (guidance: string) => s.call('POST', '/v1/papers/projects/library/jobs', { kind: 'search', input: { guidance } });

test('a page that showed no read view asks the papers service nothing', { skip }, () => withPage(s.hub, [] as const, async (o) => {
  const page = o.page, asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/v1/papers')) asked.push(r.url()); });
  await page.locator('.empty-box').getByText('Nothing waits for you').waitFor();
  await page.waitForTimeout(400);
  assert.deepEqual(asked, []);
}));

test('a preview that waits, a failed task and a task done while away are rows of the inbox, counted and linked', { skip }, async () => {
  s.coordinator('term-1');
  const waits = await search('a preview that waits'), failed = await search('a task that fails'), done = await search('a task done while away');
  await s.work(waits.id, { state: 'running' });
  await s.work(waits.id, { state: 'waiting', preview: [{ id: 'a', text: 'Row a' }, { id: 'b', text: 'Row b' }, { id: 'c', text: 'Row c' }] });
  await s.work(failed.id, { state: 'running' });
  await s.work(failed.id, { state: 'failed', report: { text: 'The search service refused.', links: [], failed: [] } });
  await withPage(s.hub, ['', undefined, HEARD] as const, async (o) => {
    const page = o.page;
    await until(async () => (await rows(page)).length === 2, 'the two rows are drawn');
    assert.deepEqual((await rows(page)).sort(), ['library · Search for papers failed', 'library · Search for papers waits for your decision on 3 rows']);
    assert.equal(await count(page), '2');
    assert.equal(await page.title(), '(2) Cortex');
    assert.equal(flat(await page.locator('.inbox-count').textContent()), '2 things need you');
    assert.equal(flat(await page.locator('.inbox-sec[data-sec="read"] h2').textContent()), 'From Read · 2');

    // master goes away; a task of the same kind ends done meanwhile: it is a row, and the failed one before it is none
    assert.equal(await page.locator('#away').getAttribute('data-tone'), 'off');
    await s.hub.http('PUT', '/v1/away', { away: true });
    await until(async () => (await page.locator('#away').getAttribute('data-tone')) !== 'off', 'the page knows master is away');
    await s.work(done.id, { state: 'running' });
    await s.work(done.id, { state: 'done', report: { text: 'Filed nothing.', links: [], failed: [] } });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await until(async () => (await rows(page)).includes('library · Search for papers done while you were away'), 'the task done while away is a row');
    await until(async () => (await rows(page)).length === 2, 'a newer task of its kind ended done: the failed one is no row');
    assert.deepEqual((await rows(page)).sort(), ['library · Search for papers done while you were away', 'library · Search for papers waits for your decision on 3 rows']);
    assert.equal(await count(page), '2');
    await s.hub.http('PUT', '/v1/away', { away: false });
    await until(async () => (await rows(page)).length === 1, 'back: the done task is no row');

    // the row of the waiting preview leads to its task; the decision takes the row away
    await page.locator('.row.read-row').filter({ hasText: 'waits for your decision' }).click();
    assert.equal(new URL(page.url()).hash, `#/read/console/${waits.id}`);
    const job = page.locator(`.work-job[data-read-row="${waits.id}"]`);
    await job.locator('button[data-preview-approve]').click();
    await job.locator('.work-state').filter({ hasText: /^Running$/ }).waitFor();
    await until(async () => (await count(page)) === '', 'the decided preview is no row any more');
    await until(async () => (await page.title()) === 'Cortex', 'the title counts nothing');
  });
});

test('a task the coordinator could not be told of is a row, until a coordinator takes its line', { skip }, async () => {
  s.coordinator('');
  const job = await search('nobody to tell');
  await withPage(s.hub, ['#/read/console', undefined, HEARD] as const, async (o) => {
    const page = o.page, row = page.locator(`.work-job[data-read-row="${job.id}"]`);
    await row.locator('.work-state').filter({ hasText: /^Asked for$/ }).waitFor();
    assert.equal(await row.locator('[data-untold]').count(), 0, 'a line that waits a moment is no need yet');
    // after a quarter of a minute the service says the need, and the page reads it at its next look
    await until(async () => (await s.needs()).needs.some((n) => n.kind === 'job_untold' && n.job === job.id), 'the service says the line waits', 30000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await row.locator('[data-untold]').getByText('the coordinator is not told yet', { exact: true }).waitFor();
    await page.evaluate(() => { location.hash = '#/inbox'; });
    await until(async () => (await rows(page)).includes('library · Search for papers: the coordinator is not told yet'), 'the untold task is a row of the inbox');
    // a coordinator comes and takes the lines that waited: the row goes
    s.coordinator('term-2');
    assert.deepEqual((await s.look()).lines.filter((l) => l.includes(`Console job ${job.id} `)).length + s.lines.filter((l) => l.includes(`Console job ${job.id} `)).length, 1, 'the line reached the coordinator once');
    await until(async () => !(await rows(page)).some((r) => r.includes('not told yet')), 'the told task is no row any more', 20000);
  });
});
