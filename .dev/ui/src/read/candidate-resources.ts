// What Candidates reads from the papers service, and when it reads it again: the runs that filed candidates, a hundred
// at a time, and the rows of each run that is shown, at most four runs at once, a run with no answer yet before one
// that is only read again. A `candidate.changed` of the papers service's stream names the run that changed (that run
// alone is read again) or none (every run is); `papers.changed` (the library read Zotero, so "in the library" may have
// moved) and a return of the hub after a break read every run again. A row that did not change keeps its object, so
// a list of a thousand rows draws only what moved.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { State, Store } from '../store.ts';
import { problem } from './api.ts';
import { readApi, usePapersEvents } from './common.tsx';
import { pokeJobRows } from './follow-jobs.ts';
import type { Candidate, CandidateBatch, CandidateBatchDetail, CandidateBatches, CandidateChanged, LibraryKnown, ProjectCandidate } from './types.ts';

/** What changed since the view was drawn: `heads` counts every change, `all` the last one that named no run, `batch` the
 *  last one of each run named. */
export interface Changes { all: number; heads: number; batch: Map<number, number> }
export const PAGE_SIZE = 100;
const pageDepth = new WeakMap<Store, Map<string, number>>();

/** Follows the candidates of a project: the changes the papers service says, and how to read every run again. */
export function useCandidateChanges(store: Store, conn: State['conn'], project: string): { version: Changes; reload(): void } {
  const [version, setVersion] = useState<Changes>(() => ({ all: 0, heads: 0, batch: new Map() }));
  const connected = useRef(false);
  const refresh = (id: number | null) => setVersion((earlier) => {
    const heads = earlier.heads + 1;
    return id === null ? { all: heads, heads, batch: new Map() } : { ...earlier, heads, batch: new Map(earlier.batch).set(id, heads) };
  });
  useEffect(() => {
    if (conn !== 'live') return;
    if (connected.current) refresh(null);
    connected.current = true;
  }, [conn]);
  usePapersEvents(store, true, (type, data) => {
    if (type === 'papers.changed') { refresh(null); return; }
    if (type === 'job.changed' && (data as { project?: unknown } | null)?.project === project) { pokeJobRows(store); return; }
    if (type !== 'candidate.changed') return;
    const change = data as Partial<CandidateChanged> | null;
    if (change?.project === project) refresh(typeof change.batch === 'number' ? change.batch : null);
  });
  return { version, reload: () => refresh(null) };
}

/** A list with the rows of `before` that did not change kept as they were; `before` itself when nothing changed. */
export function reuseRows<T extends { id: number }>(before: readonly T[] | undefined, rows: T[]): T[] {
  if (!before?.length) return rows;
  const old = new Map(before.map((row) => [row.id, row]));
  const kept = rows.map((row) => {
    const previous = old.get(row.id);
    return previous && JSON.stringify(previous) === JSON.stringify(row) ? previous : row;
  });
  return kept.length === before.length && kept.every((row, index) => row === before[index]) ? (before as T[]) : kept;
}

/** The runs of a project, newest first: as many pages of a hundred as master asked for with "Show older runs" (kept
 *  for the life of the page). `more`: the last page was full; `noOlder`: an asked page came back empty. */
export function useCandidateHeads(store: Store, conn: State['conn'], project: string, revision: number) {
  const [pages, setPages] = useState(() => pageDepth.get(store)?.get(project) ?? 1);
  const [value, setValue] = useState<CandidateBatches>();
  const [more, setMore] = useState(false), [noOlder, setNoOlder] = useState(false);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const refresh = useRef<() => void>(undefined);
  useEffect(() => {
    if (conn !== 'live') return;
    let live = true, busy = false, again = false;
    const load = async () => {
      if (!live) return;
      if (busy) { again = true; return; }
      busy = true;
      setLoading(true);
      const batches: CandidateBatch[] = [];
      let library: LibraryKnown = 'unknown', before: number | undefined;
      try {
        let lastSize = 0, emptyTail = false;
        for (let i = 0; i < pages; i++) {
          const answer = await readApi(store).batches(project, PAGE_SIZE, before);
          if (!live) return;
          library = answer.library;
          const got = answer.batches ?? [];
          batches.push(...got);
          lastSize = got.length;
          before = got.at(-1)?.id ?? before;
          emptyTail = i > 0 && lastSize === 0;
          if (lastSize < PAGE_SIZE) break;
        }
        setValue((previous) => ({ library, batches: reuseRows(previous?.batches, batches) }));
        setMore(lastSize === PAGE_SIZE); setNoOlder(emptyTail); setError('');
      } catch (e) { if (live) setError(problem(e)); }
      finally {
        busy = false;
        if (live) {
          if (again) { again = false; void load(); }
          else setLoading(false);
        }
      }
    };
    refresh.current = () => void load();
    return () => { live = false; refresh.current = undefined; };
  }, [store, conn, project, pages]);
  useEffect(() => { refresh.current?.(); }, [store, conn, project, pages, revision]);
  const older = () => {
    let depth = pageDepth.get(store);
    if (!depth) pageDepth.set(store, depth = new Map());
    depth.set(project, pages + 1);
    setPages(pages + 1);
  };
  return { value, more, noOlder, loading, error, older };
}

/** What is known of one run's rows: read for the filters of `query`, at the change `revision`. */
export interface Detail { query: string; revision: number; value?: CandidateBatchDetail; error?: string; retrying?: true }
interface Flight { query: string; revision: number; all: number; stop: { stopped: boolean }; restarted: boolean }

/** The rows of the runs `ids`, narrowed by `query`, read again as `revision` says. `receive` is told the rows of a run
 *  as they arrive. `sources`: every source a row named so far. `replaceRows`: rows as an answer of the service gave
 *  them, set at once; `retry`: reads a run that failed again. */
export function useCandidateDetails(store: Store, conn: State['conn'], ids: number[], query: string, revision: Changes, receive: (rows: Candidate[], batch: number) => void) {
  const [details, setDetails] = useState(() => new Map<number, Detail>());
  const [sources, setSources] = useState(() => new Set<string>());
  const cache = useRef(details), flights = useRef(new Map<number, Flight>());
  const pump = useRef<() => void>(() => undefined);
  const wanted = ids.join(',');
  pump.current = () => {
    if (conn !== 'live') return;
    const needed = new Set(ids), restarted = new Set<number>();
    const versionOf = (id: number) => revision.batch.get(id) ?? revision.all;
    for (const [id, flight] of flights.current) {
      const freshScope = needed.has(id) && flight.query === query && flight.all === revision.all;
      if (freshScope && (flight.revision === versionOf(id) || flight.restarted)) continue;
      flight.stop.stopped = true;
      flights.current.delete(id);
      if (freshScope) restarted.add(id);
    }
    // a run without an answer gets a lane before one that is drawn already and only read again
    const current = (id: number) => cache.current.get(id)?.query === query;
    const todo = ids.filter((id) => !flights.current.has(id) && (!current(id) || cache.current.get(id)?.revision !== versionOf(id)))
      .sort((a, b) => Number(current(a)) - Number(current(b)));
    for (const id of todo.slice(0, 4 - flights.current.size)) {
      const stop = { stopped: false }, rev = versionOf(id);
      // a second change named while its run is read again waits for that read, so the read can end
      flights.current.set(id, { query, revision: rev, all: revision.all, stop, restarted: restarted.has(id) || current(id) });
      const commit = (entry: Detail) => {
        cache.current = new Map(cache.current).set(id, entry);
        setDetails(cache.current);
      };
      void readApi(store).batch(id, query).then((value) => {
        if (stop.stopped) return;
        value.candidates = reuseRows(cache.current.get(id)?.value?.candidates, value.candidates ?? []);
        const found = new Set(value.candidates.flatMap((row) => row.sources ?? []));
        setSources((old) => {
          const fresh = [...found].filter((source) => source && !old.has(source));
          return fresh.length ? new Set([...old, ...fresh]) : old;
        });
        receive(value.candidates, id);
        commit({ query, revision: rev, value });
      }, (e: unknown) => {
        if (!stop.stopped) commit({ query, revision: rev, error: problem(e) });
      }).finally(() => {
        if (!stop.stopped) { flights.current.delete(id); pump.current(); }
      });
    }
  };
  useEffect(() => () => {
    for (const flight of flights.current.values()) flight.stop.stopped = true;
    flights.current.clear();
  }, [store, conn]);
  useEffect(() => { pump.current(); }, [store, conn, wanted, query, revision]);
  const retry = (id: number) => {
    const previous = cache.current.get(id);
    if (!previous?.error) return;
    cache.current = new Map(cache.current).set(id, { query: previous.query, revision: -1, retrying: true });
    setDetails(cache.current);
    pump.current();
  };
  const replaceRows = (rows: readonly ProjectCandidate[]) => {
    const byBatch = new Map<number, Map<number, Candidate>>();
    for (const { batch, ...row } of rows) {
      const replacements = byBatch.get(batch) ?? new Map<number, Candidate>();
      replacements.set(row.id, row);
      byBatch.set(batch, replacements);
    }
    const next = new Map(cache.current);
    for (const [id, replacements] of byBatch) {
      const detail = next.get(id);
      if (detail?.value) {
        const candidates = detail.value.candidates.map((row) => replacements.get(row.id) ?? row);
        next.set(id, { ...detail, value: { ...detail.value, candidates } });
      }
    }
    cache.current = next;
    setDetails(next);
  };
  return { details, sources, replaceRows, retry };
}
