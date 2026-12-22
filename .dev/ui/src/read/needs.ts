// The Console's rows of the inbox, worked out from the papers service's answers alone: a task whose preview waits for
// master's decision, a task that failed, a task the coordinator could not be told of (`GET
// /v1/papers/projects/{p}/needs`), and, while master's away switch is on, a task that ended done since it was turned on.
// Each leads to its task in the Console. No DOM: unit-tested (test/read/unit/needs.test.ts).
import { plural } from '../text.ts';
import type { ReadRow } from './rows.ts';
import type { Job, JobKind, JobNeed } from './types.ts';
import { consoleHref, taskTitle } from './work-data.ts';

/** The kind's title of a need: the service's title is the kind's, then `: ` and the first words of the task's input. */
export const needTitle = (title: string): string => { const at = title.indexOf(': '); return at < 0 ? title : title.slice(0, at); };

/** A need of the service as a row of the inbox; null for a kind this page does not know. `rows`: how many rows the
 *  waiting preview holds, when known. */
export function needRow(need: Pick<JobNeed, 'kind' | 'project' | 'ident' | 'job' | 'title'>, rows?: number): ReadRow | null {
  const title = needTitle(need.title) || `Task ${need.job}`;
  const says = need.kind === 'job_waiting' ? `${title} waits for your decision${rows === undefined ? '' : ` on ${plural(rows, 'row')}`}`
    : need.kind === 'job_failed' ? `${title} failed`
    : need.kind === 'job_untold' ? `${title}: the coordinator is not told yet`
    : '';
  if (!says) return null;
  return { key: `${need.kind}:${need.project}:${need.ident}`, project: need.project, words: `${need.project} · ${says}`, href: consoleHref(need.job) };
}

/** Whether a task ended done at or after `since` (the moment the away switch was turned on). */
export const doneSince = (job: Pick<Job, 'state' | 'ended_at'>, since: string): boolean => {
  const ended = Date.parse(job.ended_at), from = Date.parse(since);
  return job.state === 'done' && !Number.isNaN(ended) && !Number.isNaN(from) && ended >= from;
};

/** "A task done while you were away": one row per task of the project that ended done since the away switch was turned
 *  on; none while it is off. */
export function doneAwayRows(project: string, jobs: readonly Pick<Job, 'id' | 'kind' | 'state' | 'ended_at'>[], away: { away: boolean; since: string } | null,
  kinds?: readonly Pick<JobKind, 'kind' | 'title'>[]): ReadRow[] {
  if (!away?.away) return [];
  return jobs.filter((job) => doneSince(job, away.since)).map((job) => ({
    key: `job_done:${project}:job:${job.id}`, project, words: `${project} · ${taskTitle(job.kind, kinds)} done while you were away`, href: consoleHref(job.id),
  }));
}
