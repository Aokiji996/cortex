// The Console's rows of the inbox, followed once for the whole page (read/needs.ts has their words): the papers
// service's needs of the library project (a preview that waits, a failed task, a task the coordinator could not be told
// of), and, while master's away switch is on (the store's `away`), the tasks that ended done since it was turned on.
// They are read when the project is first listed, at each hello, at each `coordinator.changed` of the project (a line
// that waited may have gone), when the away switch changes, when a view that follows the papers service's stream says a
// task changed (`pokeJobRows`), and every 15 s while the page is shown, since a preview is sent by an agent and no
// event of the hub says so.
//
// The papers service is asked only once this browser heard it answer (read/api.ts `papersHeard`: a read view that
// reads the papers service was shown, now or on an earlier visit), so a hub that names no papers service is never asked
// by a page that shows none of those views. The hub's "the papers service is off" stops the asking again. Notify sends
// none of these rows.
import { ApiFailure } from '../api.ts';
import type { Store } from '../store.ts';
import { onPapersHeard, papersHeard, heardPapers, papersOff, ReadApi } from './api.ts';
import { LIBRARY } from './data.ts';
import { doneAwayRows, doneSince, needRow } from './needs.ts';
import { addReadRows, type ReadRow } from './rows.ts';
import type { Job, JobKind, JobNeed } from './types.ts';

interface Kept { needs: JobNeed[]; done: Pick<Job, 'id' | 'kind' | 'state' | 'ended_at'>[] }
const NONE: Kept = { needs: [], done: [] };
const POLL_MS = 15_000;
/** The tasks done are read with every fourth look of the clock (a minute), and at every other reason to look. */
const DONE_EVERY = 4;

class JobFollower {
  private readonly kept = new Map<string, Kept>();
  private readonly seq = new Map<string, number>();
  /** How many rows a waiting preview holds, by the need's ident (it names the preview's revision). */
  private readonly previewRows = new Map<string, number>();
  private away: { away: boolean; since: string } | null = null;
  private kinds: JobKind[] | undefined;
  private readingKinds = false;
  private ticks = 0;
  private readonly api: ReadApi;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.api = new ReadApi(store.api);
    onPapersHeard(() => { if (papersHeard()) this.sync(); else this.drop(); });
    store.onEvent('hello', () => this.readAll(true));
    store.onEvent('coordinator.changed', (d) => {
      const p = (d as { project?: unknown } | null)?.project;
      if (typeof p === 'string' && this.kept.has(p)) void this.read(p, true);
    });
    store.subscribe(() => { this.sync(); this.seeAway(); });
    window.setInterval(() => {
      if (document.visibilityState !== 'visible' || this.store.state.conn !== 'live') return;
      this.readAll(++this.ticks % DONE_EVERY === 0);
    }, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.store.state.conn === 'live') this.readAll(true); });
    addReadRows(() => this.rows());
    this.sync();
    this.seeAway();
  }

  /** Reads every followed project again, now. `done`: the tasks done while away too. */
  readAll(done: boolean): void { for (const p of this.kept.keys()) void this.read(p, done); }

  /** The library project is followed once the hub lists it with its folder there and the papers service was heard; it
   *  is let go when the hub lists it no longer. */
  private sync(): void {
    const st = this.store.state;
    if (!st.projectsListed || !papersHeard()) return;
    const read = new Set(st.projects.filter((p) => p.id === LIBRARY && p.there).map((p) => p.id));
    let gone = false;
    for (const p of [...this.kept.keys()]) if (!read.has(p)) { this.kept.delete(p); gone = true; }
    for (const p of read) if (!this.kept.has(p)) { this.kept.set(p, NONE); void this.read(p, true); }
    if (gone) this.changed();
  }

  /** The papers service is off: nothing is followed until it is heard again. */
  private drop(): void {
    if (!this.kept.size) return;
    this.kept.clear();
    this.changed();
  }

  /** The away switch as the store read it: when it changed, the tasks done are read again. */
  private seeAway(): void {
    const a = this.store.state.away, next = a ? { away: !!a.away, since: a.since ?? '' } : null;
    if (JSON.stringify(next) === JSON.stringify(this.away)) return;
    this.away = next;
    if (papersHeard()) this.readAll(true);
  }

  /** Reads a project's needs, the rows of each preview that waits, and, with `done` while away, its tasks done. A later
   *  read supersedes an earlier one; a read the service does not answer keeps what was read before. */
  private async read(project: string, done: boolean): Promise<void> {
    const n = (this.seq.get(project) ?? 0) + 1;
    this.seq.set(project, n);
    const before = this.kept.get(project) ?? NONE;
    let next: Kept;
    try {
      const needs = (await this.api.jobNeeds(project)).needs ?? [];
      for (const need of needs) {
        if (need.kind !== 'job_waiting' || this.previewRows.has(need.ident)) continue;
        try { this.previewRows.set(need.ident, (await this.api.job(need.job)).preview.length); } catch { /* the row says no count */ }
      }
      next = { needs, done: before.done };
      if (this.away?.away && done) {
        const since = this.away.since;
        next.done = (await this.api.jobs(project, 'done')).filter((j) => doneSince(j, since)).map((j) => ({ id: j.id, kind: j.kind, state: j.state, ended_at: j.ended_at }));
        if (next.done.length) this.wantKinds();
      } else if (!this.away?.away) next.done = [];
    } catch (e) {
      if (papersOff(e)) { heardPapers(false); return; }
      if (!(e instanceof ApiFailure) || e.status < 400 || e.status >= 500) return;       // not answered, or the service is down: as read before
      next = NONE;                                          // the service refuses the project (the hub lists it no longer)
    }
    if (this.seq.get(project) !== n || !this.kept.has(project)) return;
    if (JSON.stringify(before) === JSON.stringify(next)) return;
    this.kept.set(project, next);
    this.changed();
  }

  /** The kinds' titles, read once a task done is to be named. */
  private wantKinds(): void {
    if (this.kinds || this.readingKinds) return;
    this.readingKinds = true;
    this.api.jobKinds().then((kinds) => { this.kinds = kinds; this.changed(); }, () => undefined).finally(() => { this.readingKinds = false; });
  }

  /** The tasks whose line waits for the coordinator (the service's `job_untold`). */
  untold(): Set<number> {
    const out = new Set<number>();
    for (const k of this.kept.values()) for (const need of k.needs) if (need.kind === 'job_untold') out.add(need.job);
    return out;
  }

  private changed(): void { this.store.set({}); }           // the page is drawn again: the inbox counts the rows

  private rows(): ReadRow[] {
    const out: ReadRow[] = [];
    for (const [project, k] of this.kept) {
      for (const need of k.needs) { const row = needRow(need, this.previewRows.get(need.ident)); if (row) out.push(row); }
      out.push(...doneAwayRows(project, k.done, this.away, this.kinds));
    }
    return out;
  }
}

const followers = new WeakMap<Store, JobFollower>();

/** Follows the Console's rows of a store, once for the life of the page (read/follow.ts starts it beside its own). */
export function followJobRows(store: Store): void {
  if (!followers.has(store)) followers.set(store, new JobFollower(store));
}

/** A view heard that a task changed: the job rows are read again now. */
export function pokeJobRows(store: Store): void { followers.get(store)?.readAll(true); }

/** The tasks of which the coordinator could not be told yet, as the rows were last read. */
export function untoldJobs(store: Store): ReadonlySet<number> { return followers.get(store)?.untold() ?? new Set(); }
