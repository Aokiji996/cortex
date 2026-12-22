// What master decided on a task's preview ("Approved 6 of 40 rows", "Dropped"), kept in the tab so the Console still
// says it after the task ran on: the service keeps only the rows that stayed. At most 200 decisions are kept, the
// newest; those of tasks the project no longer lists are let go. No DOM: unit-tested (test/read/unit/read-work.test.ts).
import type { Job } from './types.ts';

export interface PreviewCounts { approved: number; total: number }

const prefix = 'cortex-ui-job-decision:', orderKey = 'cortex-ui-job-decision-order';
const limit = 200;
export const jobDecisionKey = (job: Pick<Job, 'project' | 'id' | 'created_at'>): string => `${prefix}${job.project}:${job.id}:${job.created_at}`;
export const previewWords = ({ approved, total }: PreviewCounts): string => (approved ? `Approved ${approved} of ${total} rows` : 'Dropped');

function counts(raw: string | null): PreviewCounts | undefined {
  try {
    const value = JSON.parse(raw ?? 'null') as { approved?: unknown; total?: unknown } | null;
    if (Number.isSafeInteger(value?.approved) && (value!.approved as number) >= 0 &&
        Number.isSafeInteger(value!.total) && (value!.total as number) >= (value!.approved as number)) {
      return { approved: value!.approved as number, total: value!.total as number };
    }
  } catch { /* an entry that does not read is none */ }
  return undefined;
}

export function readJobDecision(key: string, storage?: Storage): PreviewCounts | undefined {
  try { return counts((storage ?? sessionStorage).getItem(key)); } catch { return undefined; }
}

function decisionOrder(storage: Storage): string[] {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key): key is string => !!key?.startsWith(prefix));
  let old: unknown;
  try { old = JSON.parse(storage.getItem(orderKey) ?? 'null'); } catch { /* the order is made anew */ }
  const known = new Set(keys);
  const ordered = new Set(Array.isArray(old) ? old.filter((key): key is string => typeof key === 'string' && known.has(key)) : []);
  // an entry with no place in the order (the order was lost) goes first, by its task's making
  const lost = keys.filter((key) => !ordered.has(key)).sort((a, b) => a.split(':').slice(3).join(':').localeCompare(b.split(':').slice(3).join(':')));
  return [...lost, ...ordered];
}

function trimOrder(storage: Storage, keys: string[]): void {
  for (const key of keys.splice(0, Math.max(0, keys.length - limit))) storage.removeItem(key);
}

function saveOrder(storage: Storage, keys: string[]): void {
  if (!keys.length) { storage.removeItem(orderKey); return; }
  const next = JSON.stringify(keys);
  if (storage.getItem(orderKey) !== next) storage.setItem(orderKey, next);
}

export function saveJobDecision(key: string, value: PreviewCounts, storage: Storage = sessionStorage): void {
  const keys = decisionOrder(storage).filter((entry) => entry !== key);
  keys.push(key);
  trimOrder(storage, keys);
  storage.setItem(key, JSON.stringify(value));
  saveOrder(storage, keys);
}

/** Lets go the decisions of a project's tasks that are no longer listed, and every entry that does not read. */
export function pruneJobDecisions(project: string, jobs: readonly Pick<Job, 'project' | 'id' | 'created_at'>[], storage: Storage = sessionStorage): void {
  const listed = new Set(jobs.map(jobDecisionKey));
  const keys = decisionOrder(storage).filter((key) => {
    if (!key.startsWith(prefix + project + ':') || listed.has(key)) return true;
    storage.removeItem(key);
    return false;
  });
  trimOrder(storage, keys);
  for (const key of keys) if (!counts(storage.getItem(key))) storage.removeItem(key);
  saveOrder(storage, keys.filter((key) => storage.getItem(key) !== null));
}
