// The Console's rows of the inbox, without a browser (src/read/needs.ts): a need of the papers service as a row with
// its words and its link to the task; the tasks done while master was away, from the away switch and the done tasks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneAwayRows, doneSince, needRow, needTitle } from '../../../src/read/needs.ts';

const need = (kind: string, title = 'Search for papers: depth from many views') => ({ kind, project: 'library', ident: 'job:7:2', job: 7, title });

test('a need of the service is a row of the inbox that says what waits and leads to its task', () => {
  assert.deepEqual(needRow(need('job_waiting'), 40), { key: 'job_waiting:library:job:7:2', project: 'library', words: 'library · Search for papers waits for your decision on 40 rows', href: '#/read/console/7' });
  assert.equal(needRow(need('job_waiting'), 1)!.words, 'library · Search for papers waits for your decision on 1 row');
  assert.equal(needRow(need('job_waiting'))!.words, 'library · Search for papers waits for your decision', 'before the preview\'s rows are counted');
  assert.equal(needRow(need('job_failed', 'Check watched venues'))!.words, 'library · Check watched venues failed');
  assert.equal(needRow(need('job_untold', 'Sync the library: collection pages'))!.words, 'library · Sync the library: the coordinator is not told yet');
  assert.equal(needRow(need('job_held_gone')), null, 'the earlier service\'s need of a holder that is gone is none of this page\'s');
  assert.equal(needRow(need('job_from_a_later_service')), null, 'a kind the page does not know is passed over');
  assert.equal(needRow(need('job_failed', ''))!.words, 'library · Task 7 failed');
  assert.deepEqual(['Search for papers: a: b', 'Check Gmail subscriptions', ''].map(needTitle), ['Search for papers', 'Check Gmail subscriptions', '']);
});

test('a task done while master was away is a row only while the away switch is on, for the tasks that ended done since it was turned on', () => {
  const since = '2026-12-08T10:00:00Z';
  const jobs = [
    { id: 1, kind: 'venue_watch', state: 'done' as const, ended_at: '2026-12-08T09:59:59Z' },
    { id: 2, kind: 'venue_watch', state: 'done' as const, ended_at: '2026-12-08T10:00:00Z' },
    { id: 3, kind: 'search', state: 'done' as const, ended_at: '2026-12-08T11:30:00+04:00' },
    { id: 4, kind: 'search', state: 'failed' as const, ended_at: '2026-12-08T12:00:00Z' },
    { id: 5, kind: 'sync', state: 'done' as const, ended_at: '2026-12-08T12:00:00Z' },
    { id: 6, kind: 'sync', state: 'done' as const, ended_at: '' },
  ];
  const kinds = [{ kind: 'venue_watch', title: 'Check watched venues' }, { kind: 'sync', title: 'Sync the library' }];
  assert.deepEqual(doneAwayRows('library', jobs, { away: true, since }, kinds), [
    { key: 'job_done:library:job:2', project: 'library', words: 'library · Check watched venues done while you were away', href: '#/read/console/2' },
    { key: 'job_done:library:job:5', project: 'library', words: 'library · Sync the library done while you were away', href: '#/read/console/5' },
  ], 'not the one that ended before, the one that ended at 07:30 UTC, the failed one, nor one with no end');
  assert.deepEqual(doneAwayRows('library', jobs, { away: false, since }, kinds), [], 'the switch off: no row');
  assert.deepEqual(doneAwayRows('library', jobs, null, kinds), [], 'the switch not read yet: no row');
  assert.deepEqual(doneAwayRows('library', jobs, { away: true, since: '' }, kinds), [], 'a switch that says no moment: no row');
  assert.equal(doneAwayRows('library', jobs.slice(1, 2), { away: true, since })[0]!.words, 'library · venue watch done while you were away', 'before the kinds are read');
  assert.equal(doneSince({ state: 'done', ended_at: since }, since), true);
});
