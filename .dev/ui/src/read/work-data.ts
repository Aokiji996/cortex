// What the Console and Candidates show, worked out from the answers alone: their addresses, a task's states, a card's
// input from its form and its draft, a range of ticks, a run's counts, a candidate's link, why an action on
// the ticked candidates cannot be taken, what a refusal names, and the filters of the address. No DOM: the rules are
// unit-tested (test/read/unit/read-work.test.ts).
import { libraryHref, webLink } from './data.ts';
import type { Candidate, CandidateBatch, CandidateState, Job, JobField, JobKind, JobState, LibraryKnown } from './types.ts';

// ---- addresses ----
/** The Console, one task of it (`job`), with the query of the address (`state`). */
export const consoleHref = (job?: number | string, query?: URLSearchParams): string =>
  `#/read/console${job !== undefined && job !== '' ? `/${job}` : ''}${query?.size ? `?${query.toString()}` : ''}`;
/** Candidates, with the filters of the address (`state`, `source`, `q`). */
export const candidatesHref = (query?: URLSearchParams): string => `#/read/candidates${query?.size ? `?${query.toString()}` : ''}`;
/** The task an address of the Console names after the entry (`rest`): its number, or null for anything else. */
export const routeJob = (rest: string | undefined): number | null => (rest && /^[1-9]\d{0,14}$/.test(rest) ? Number(rest) : null);

/** Said where the Console and Candidates have no project to work in. */
export const MAKE_LIBRARY = 'The hub lists no project `library`: the Console and Candidates work in it. Make it in `01-projects/library`, a git repository with an `openspec` folder.';

// ---- tasks ----
export const JOB_STATES: Record<JobState, string> = {
  asked: 'Asked for', running: 'Running', waiting: 'Waits for you', done: 'Done', failed: 'Failed', stopped: 'Stopped',
};
export const jobOpen = (job: Pick<Job, 'state'>): boolean => job.state === 'asked' || job.state === 'running' || job.state === 'waiting';
/** A kind's title from the registry; before it is read, the kind's name in words. */
export const taskTitle = (kind: string, registry?: readonly Pick<JobKind, 'kind' | 'title'>[]): string =>
  registry?.find((k) => k.kind === kind)?.title ?? kind.replaceAll('_', ' ');

export const CONSOLE_FILTERS = { all: 'All', open: 'Open', waiting: 'Waits for you', ended: 'Ended' } as const;
export type ConsoleFilter = keyof typeof CONSOLE_FILTERS;
export const consoleFilter = (state: string | null): ConsoleFilter => (state === 'open' || state === 'waiting' || state === 'ended' ? state : 'all');
export const inFilter = (job: Pick<Job, 'state'>, filter: ConsoleFilter): boolean =>
  filter === 'all' || (filter === 'open' && jobOpen(job)) || (filter === 'waiting' && job.state === 'waiting') || (filter === 'ended' && !jobOpen(job));

// ---- a card's form ----
export type CardValue = string | boolean | string[];
export type CardValues = Record<string, CardValue>;
export interface CardDraft { values: CardValues }

/** A field's value as its type takes it: '' for a text or a choice, false for a switch, [] for anchors or papers;
 *  undefined for a type this page does not know. */
export function fieldValue(field: Pick<JobField, 'type'>, value?: CardValue): CardValue | undefined {
  switch (field.type) {
    case 'text': case 'long_text': case 'choice': return typeof value === 'string' ? value : '';
    case 'bool': return value === true;
    case 'anchors': case 'papers': return Array.isArray(value) ? value : [];
    default: return undefined;
  }
}

/** A draft as the tab kept it, when it still fits the form's fields and their types; undefined for any other. */
export function readCardDraft(raw: string, fields: readonly JobField[]): CardDraft | undefined {
  try {
    const draft = JSON.parse(raw) as { values?: unknown } | null;
    if (!draft || Object.keys(draft).length !== 1 || !draft.values || typeof draft.values !== 'object' || Array.isArray(draft.values)) return undefined;
    const entries = Object.entries(draft.values as Record<string, CardValue>);
    const valid = entries.every(([name, value]) => {
      const field = fields.find((f) => f.name === name);
      return field && fieldValue(field, value) === value && (!Array.isArray(value) || value.every((key) => typeof key === 'string'));
    });
    if (valid) return { values: Object.fromEntries(entries) };
  } catch { /* a draft that does not read is none */ }
  return undefined;
}

/** The input a card sends, by its fields' names, and why it cannot be sent yet ('' when it can). `paperKeys`: the
 *  library's papers, once read. */
export function cardInput(fields: readonly JobField[], values: CardValues, paperKeys?: ReadonlySet<string>): { input: CardValues; reason: string } {
  const input: CardValues = Object.create(null) as CardValues;
  let reason = '';
  for (const field of fields) {
    const raw = fieldValue(field, Object.hasOwn(values, field.name) ? values[field.name] : undefined);
    const value = typeof raw === 'string' && (field.type === 'text' || field.type === 'long_text') ? raw.trim() : raw;
    if (value === undefined) return { input, reason: `This page does not know the field type ${field.type}` };
    if (field.type === 'anchors' && Array.isArray(value) && value.some((name) => !field.options.some((o) => typeof o !== 'string' && o.name === name))) {
      reason = 'Untick the anchors that are no longer there';
    }
    if (field.type === 'papers' && paperKeys && Array.isArray(value) && value.some((key) => !paperKeys.has(key))) {
      reason ||= 'Remove the papers that are no longer in Zotero';
    }
    const present = typeof value === 'string' ? !!value.trim() : Array.isArray(value) ? !!value.length : value;
    if (field.required && !present && !reason) reason = `Fill in ${field.label} first.`;
    if (typeof value !== 'string' || present || (field.type === 'choice' && field.options.includes(''))) input[field.name] = value;
  }
  return { input, reason };
}

// ---- ticks ----
/** The ticks after ticking or unticking `end`, and with `anchor` every row between the two, in the order shown. */
export function tickRange<T>(ordered: readonly T[], kept: ReadonlySet<T>, end: T, anchor: T | undefined, checked: boolean): Set<T> {
  const next = new Set(kept);
  const to = ordered.indexOf(end), from = anchor === undefined ? to : ordered.indexOf(anchor);
  for (const id of to < 0 || from < 0 ? [end] : ordered.slice(Math.min(from, to), Math.max(from, to) + 1)) {
    if (checked) next.add(id); else next.delete(id);
  }
  return next;
}

// ---- candidates ----
export const CANDIDATE_STATES: Record<CandidateState, string> = { new: 'new', dropped: 'dropped', imported: 'imported', in_library: 'in the library' };

/** A run's counts in words: its rows by state, and what its agent gave. */
export function batchCounts(batch: Pick<CandidateBatch, 'counts' | 'given' | 'known' | 'merged'>): { rows: string; given: string } {
  const { counts, given, known, merged } = batch;
  return {
    rows: `${counts.rows} rows: ${counts.new} new, ${counts.dropped} dropped, ${counts.imported} imported, ${counts.in_library} in the library`,
    given: `${given} given, ${known} known from earlier runs, ${merged} repeats merged`,
  };
}

const idPath = (id: string) => id.split('/').map(encodeURIComponent).join('/');
export const doiLink = (doi: string): string => (doi ? `https://doi.org/${idPath(doi)}` : '');
export const arxivLink = (id: string): string => (id ? `https://arxiv.org/abs/${idPath(id)}` : '');

/** Where a candidate's title leads: its entry in the Library once the library holds it, else the address its run gave,
 *  its DOI or its arXiv page; '' for none. */
export function candidateTitleLink(row: Pick<Candidate, 'state' | 'library_key' | 'key' | 'url' | 'doi' | 'arxiv_id'>): string {
  const key = row.library_key || (row.state === 'imported' ? row.key : '');
  if (key && (row.state === 'in_library' || row.state === 'imported')) return libraryHref(undefined, key);
  return webLink(row.url) || doiLink(row.doi) || arxivLink(row.arxiv_id);
}

export type CandidateAction = 'drop' | 'restore' | 'import';
export const CANDIDATE_LIMITS = { drop: 2000, restore: 2000, import: 500 } as const;

/** Why an action cannot be taken on these rows ('' when it can). `focused`: the rows are the one focused row, not ticks. */
export function selectionReason(action: CandidateAction, rows: readonly Pick<Candidate, 'state' | 'import_job'>[], library: LibraryKnown, focused = false): string {
  if (!rows.length) return 'Tick at least one row.';
  const max = CANDIDATE_LIMITS[action];
  if (rows.length > max) return `A${action === 'import' ? 'n' : ''} ${action} takes up to ${max.toLocaleString('en-US')} rows at once`;
  const importing = rows.filter((r) => r.import_job !== null).length;
  if (importing && focused) return 'This row is held by an import.';
  if (importing) return `${importing} of the ticked rows ${importing === 1 ? 'is' : 'are'} held by an import.`;
  const imported = rows.filter((r) => r.state === 'imported').length;
  if (imported && focused) return 'This row is imported. An imported candidate stays imported.';
  if (imported) return `${imported} of the ticked rows ${imported === 1 ? 'is' : 'are'} imported: an imported candidate stays imported.`;
  const wrong = rows.filter((r) => (action === 'restore' ? r.state !== 'dropped' : r.state === 'dropped'));
  if (wrong.length && focused) return action === 'restore' ? 'This row is not dropped' : 'This row is already dropped.';
  if (wrong.length) {
    if (action === 'restore') return 'Restore applies to dropped rows. Tick only dropped rows.';
    if (action === 'drop') return 'Some ticked rows are already dropped. Tick rows that are still available.';
    return 'Some ticked rows are dropped. Restore them before importing.';
  }
  return action === 'import' && library === 'unknown' ? 'The library index is unavailable. Restore it before starting an import.' : '';
}

/** What a refusal of the service names among the rows asked: each row it names, the imports that hold some, and how
 *  many are imported, held, or of another project. */
export function candidateRefusals(message: string, ids: readonly number[]): { rows: Set<number>; imports: number[]; imported: number; held: number; outside: number } {
  const expected = new Set(ids), rows = new Set<number>(), imports = new Set<number>();
  let imported = 0, held = 0, outside = 0;
  for (const match of message.matchAll(/(?:^|[:,;\n])\s*(?:candidate\s+)?#?(\d+)\s+([^,;\n]+)/gi)) {
    const id = Number(match[1]), why = match[2]!;
    if (!expected.has(id) || rows.has(id)) continue;
    rows.add(id);
    const task = /\bheld by import(?: task)? #?(\d+)\b/i.exec(why);
    if (task) { held++; imports.add(Number(task[1])); }
    else if (/\bimported\b/i.test(why)) imported++;
    else if (/\bproject\b/i.test(why)) outside++;
  }
  return { rows, imports: [...imports], imported, held, outside };
}

/** The filters the address of Candidates holds. */
export function candidateFilters(query: URLSearchParams): { state: CandidateState | ''; q: string; source: string } {
  const state = query.get('state') ?? '';
  return { state: Object.hasOwn(CANDIDATE_STATES, state) ? (state as CandidateState) : '', q: query.get('q') ?? '', source: query.get('source') ?? '' };
}
/** The address's query with one filter set, or taken away when empty. */
export function candidateQuery(query: URLSearchParams, key: 'state' | 'q' | 'source', value: string): URLSearchParams {
  const next = new URLSearchParams(query);
  if (value) next.set(key, value); else next.delete(key);
  return next;
}
