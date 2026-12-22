// Candidates (src/read/candidates.tsx) on the page's stand-in hub and the real papers service: the papers a search
// filed, by run; a paper the library holds already is "in the library"; ticked rows are dropped and restored; and an
// import from ticked rows into a collection of Zotero: an `import` task the coordinator is told of, the rows held
// ("importing") until master approved its preview in the Console and its agent handed in the receipts.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { closeChrome, flat, until, withPage } from '../../harness.ts';
import { NO_PAPERS, papersBin, ReadStack } from '../stack.ts';

let s: ReadStack, search = 0;
const skip = papersBin() ? false : NO_PAPERS;
const PAN = 'Panoptic depth from one image', FLOW = 'Temporal flow fields', HELD = 'Multi-view depth', STEREO = 'Stereo without calibration';

before(async () => {
  if (skip) return;
  s = await ReadStack.start();
  await s.library([{ key: 'COLL0001', name: '3DV' }, { key: 'COLL0002', name: 'Depth', parent: 'COLL0001' }],
    [{ key: 'DEPTH001', title: HELD, citekey: 'depth2025', doi: '10.1000/held', pdf: 'PDF00001', collections: ['COLL0002'] }]);
  s.coordinator('term-1');
  // a search's agent files one run of four papers, one of which the library holds
  const job = await s.call('POST', '/v1/papers/projects/library/jobs', { kind: 'search', input: { guidance: 'depth from few views' } });
  search = job.id;
  await s.work(search, { state: 'running' });
  await s.work(search, { batch: { queries: ['depth from few views'], done: true, candidates: [
    { title: PAN, authors: ['A. Pan'], year: 2026, venue: 'CVPR', arxiv_id: '2601.00001', relevance: 0.9, why: 'One image, metric depth.', sources: ['arXiv'] },
    { title: FLOW, authors: ['B. Flow'], year: 2025, doi: '10.1000/flow', relevance: 0.7, sources: ['Semantic Scholar'] },
    { title: HELD, doi: '10.1000/held', year: 2025 },
    { title: STEREO, year: 2024, url: 'https://example.org/stereo' },
  ] } });
  await s.work(search, { state: 'done', report: { text: 'Filed 4 candidates.', links: [], failed: [] } });
});
after(async () => { await closeChrome(); await s?.stop(); });

const row = (page: Page, title: string): Locator => page.locator('.work-candidate').filter({ has: page.getByText(title, { exact: true }) });
const stateOf = async (page: Page, title: string) => flat(await row(page, title).locator('.work-candidate-state').textContent());
const bar = (page: Page) => page.getByRole('group', { name: 'Ticked candidates' });
const jobRow = (page: Page, id: number): Locator => page.locator(`.work-job[data-read-row="${id}"]`);
const status = (page: Page, id: number, text: string) => jobRow(page, id).locator('.work-job-head .work-state').filter({ hasText: new RegExp(`^${text}$`) }).waitFor();

test('a run\'s rows by state; ticked rows are dropped and restored', { skip }, () => withPage(s.hub, ['#/read/candidates'] as const, async (o) => {
  const page = o.page;
  await row(page, STEREO).waitFor();
  assert.deepEqual(await page.locator('.work-candidate').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-label'))), [PAN, FLOW, HELD, STEREO]);
  assert.deepEqual(await Promise.all([PAN, FLOW, HELD, STEREO].map((t) => stateOf(page, t))), ['new', 'new', 'in the library', 'new']);
  assert.equal(await row(page, HELD).locator('.work-candidate-title a').getAttribute('href'), '#/read/library/DEPTH001', 'a paper the library holds leads to its entry');
  assert.equal(await row(page, PAN).locator('.work-candidate-title a').getAttribute('href'), 'https://arxiv.org/abs/2601.00001');
  await row(page, STEREO).getByRole('checkbox').check();
  await row(page, FLOW).getByRole('checkbox').check();
  assert.equal(flat(await bar(page).locator('strong').textContent()), '2 ticked');
  await bar(page).locator('button[data-action="drop"]').click();
  await until(async () => (await stateOf(page, STEREO)) === 'dropped' && (await stateOf(page, FLOW)) === 'dropped', 'both rows are dropped');
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click();
  await until(async () => (await stateOf(page, STEREO)) === 'new' && (await stateOf(page, FLOW)) === 'new', 'Undo restores them');
  // dropped for good, then restored from the ticks
  await row(page, STEREO).getByRole('checkbox').check();
  await bar(page).locator('button[data-action="drop"]').click();
  await until(async () => (await stateOf(page, STEREO)) === 'dropped', 'the row is dropped');
  await row(page, STEREO).getByRole('checkbox').check();
  await bar(page).locator('button[data-action="restore"]').click();
  await until(async () => (await stateOf(page, STEREO)) === 'new', 'the row is restored');
}));

test('an import from ticked rows: the collection, the task, its preview decided in the Console, the rows imported', { skip }, () => withPage(s.hub, ['#/read/candidates'] as const, async (o) => {
  const page = o.page;
  await row(page, PAN).getByRole('checkbox').check();
  await row(page, FLOW).getByRole('checkbox').check();
  await bar(page).locator('button[data-action="import"]').click();
  const dialog = page.locator('dialog.work-dialog');
  await dialog.getByText('2 candidates · The task shows a preview in the Console.', { exact: true }).waitFor();
  await dialog.getByRole('searchbox', { name: 'Search collections' }).fill('depth');
  await until(async () => (await dialog.locator('.work-collections label').allTextContents()).join('|') === '3DV/Depth', 'the search leaves the one collection');
  await dialog.getByRole('radio', { name: '3DV/Depth' }).check();
  await dialog.getByRole('button', { name: 'Start import', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const job = await until(async () => (await s.jobs()).find((j) => j.kind === 'import'), 'the service made the import');
  const ids = (job.input as { candidates: number[] }).candidates;
  assert.deepEqual([ids.length, (job.input as { collection: string }).collection], [2, 'COLL0002']);
  await until(() => s.lines.some((l) => l.startsWith(`Console job ${job.id} · Import candidates`) && l.endsWith('· asked')), 'the coordinator is told of the import');
  await row(page, PAN).locator('.work-candidate-state').getByText('importing', { exact: true }).waitFor();
  assert.equal(await row(page, PAN).getByRole('checkbox').isDisabled(), true, 'a row held by an import cannot be ticked');
  assert.equal(await row(page, PAN).locator('.work-candidate-state a').getAttribute('href'), `#/read/console/${job.id}`);

  // the import's agent takes it, previews one row per paper; master approves one of the two in the Console
  const took = await s.work(job.id, { state: 'running' }) as unknown as { candidates: { id: number; title: string }[] };
  assert.deepEqual(took.candidates.map((c) => c.title).sort(), [PAN, FLOW].sort(), 'the agent gets the rows to import');
  const idOf = (title: string) => took.candidates.find((c) => c.title === title)!.id;
  await s.work(job.id, { state: 'waiting', preview: [{ id: String(idOf(PAN)), text: `Add ${PAN} to 3DV/Depth` }, { id: String(idOf(FLOW)), text: `Add ${FLOW} to 3DV/Depth` }] });
  await row(page, PAN).locator('.work-candidate-state a').click();
  await status(page, job.id, 'Waits for you');
  const entry = jobRow(page, job.id);
  assert.equal(flat(await entry.locator('[data-job-input]').textContent()), 'Import of 2 candidates into 3DV/Depth · Candidates');
  await entry.getByRole('checkbox', { name: `Tick Add ${FLOW} to 3DV/Depth`, exact: true }).uncheck();
  await entry.locator('button[data-preview-approve]').click();
  await status(page, job.id, 'Running');
  await until(() => s.lines.at(-1)!.endsWith('· preview approved, 1 row'), 'the coordinator is told of the decision');
  const decided = await s.work(job.id, { state: 'running' });
  assert.deepEqual(decided.decision?.rows, [String(idOf(PAN))]);
  // the agent wrote the approved paper to Zotero and hands in its receipt, then its report
  await s.work(job.id, { imported: [{ candidate: idOf(PAN), key: 'NEWPAN01' }] });
  await s.work(job.id, { state: 'done', report: { text: 'Imported 1 paper into 3DV/Depth.', links: [{ label: PAN, url: 'zotero://select/library/items/NEWPAN01' }], failed: [] } });
  await status(page, job.id, 'Done');
  await entry.locator('.work-report').getByText('Imported 1 paper into 3DV/Depth.').waitFor();
  await entry.locator('[data-job-input] a').click();
  await until(async () => (await stateOf(page, PAN)) === 'imported', 'the approved row is imported');
  assert.equal(await stateOf(page, FLOW), 'new', 'the row master unticked is free again');
  assert.equal(await row(page, FLOW).getByRole('checkbox').isDisabled(), false);
}));
