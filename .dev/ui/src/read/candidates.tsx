// Candidates: the papers a search or the mail check found, from the papers service the hub passes `/v1/papers` on
// to. They stand by run, the newest run first and open, a hundred runs at a
// time ("Show older runs"); a run's rows are read when it is opened. The address holds the filters: `?state=` (new,
// dropped, imported, in the library), `?source=` and `?q=` (title, author, venue), under which every run is searched
// and only the runs with a match are shown.
//
// Master ticks rows (a click, Space, a range with Shift, all shown rows of a run) and then drops them, restores dropped
// ones, or imports them into a collection of Zotero: Drop and Restore are taken at once and offer Undo; Import into…
// asks for the collection and starts an `import` task, which holds the rows ("importing") until master decided its
// preview in the Console and it wrote them. A row held by an import cannot be ticked. A tick is let go, and said, when
// its row is taken by an import, its run is folded, or the filters hide it. What the service refuses is said with the
// rows it names, each marked. The candidates belong to the library project; while the hub lists none the
// view says so.
//
// Keys, while the focus is in the list (read/work-list.tsx): `j` `k` ↑ ↓ through a run's rows, Tab into and out of a
// run, Enter opens the focused row's paper, Space ticks it and Shift+Space a range, `x` drops, `u` restores and `i`
// imports the ticked rows or the focused one, `/` goes to the search and Esc out of it, Esc clears the ticks, F2 and
// Shift+F2 walk the focused row's controls.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiFailure } from '../api.ts';
import type { Store } from '../store.ts';
import { plural } from '../text.ts';
import { problem } from './api.ts';
import { CandidateImport } from './candidate-import.tsx';
import { useCandidateChanges, useCandidateDetails, useCandidateHeads } from './candidate-resources.ts';
import { CandidateRun, CandidateTicks } from './candidate-rows.tsx';
import { CandidateSelection, revealCandidate } from './candidate-sticky.tsx';
import { ReadHead, ReadProblem, ReadStatus, readApi, useLoad, usePapersEvents } from './common.tsx';
import { useNarrow } from '../ui/size.ts';
import { LIBRARY, libraryThere } from './data.ts';
import type { ReadProps } from './entries.tsx';
import { focusHandoff } from './focus.ts';
import { pokeJobRows } from './follow-jobs.ts';
import { readStyle } from './style.ts';
import type { Candidate, CandidateBatches, Job, JobKind, Papers, ProjectCandidate } from './types.ts';
import { candidateFilters, candidateQuery, candidateRefusals, CANDIDATE_STATES, candidatesHref, consoleHref, MAKE_LIBRARY, selectionReason, taskTitle, tickRange,
  type CandidateAction } from './work-data.ts';
import { useWorkList } from './work-list.tsx';
import { fieldEditing, rowControls, WorkLink } from './work-ui.tsx';

readStyle();

const noRows: Candidate[] = [];
const noTicks = new Set<number>();
const candidateControl = (node: Element) => (node instanceof HTMLElement && node.hasAttribute('data-candidate') ? node : null);
/** Which runs master folded or opened, by project and address, for the life of the page. */
const disclosures = new WeakMap<Store, Map<string, Map<number, boolean>>>();

function rememberedRuns(store: Store, place: string): Map<number, boolean> {
  let lists = disclosures.get(store);
  if (!lists) disclosures.set(store, lists = new Map());
  let runs = lists.get(place);
  if (!runs) lists.set(place, runs = new Map());
  return runs;
}

/** The search of the address: the first letter typed leaves the place before it in the browser's history, the letters
 *  after it none, so Back leaves the search in one step. */
function useSearchAddress(go: (query: URLSearchParams, replace: boolean) => void) {
  const typed = useRef<string | undefined>(undefined);
  const end = () => { typed.current = undefined; };
  useLayoutEffect(() => {
    const changed = () => { if (location.hash !== typed.current) end(); };
    window.addEventListener('hashchange', changed);
    window.addEventListener('popstate', end);
    return () => { window.removeEventListener('hashchange', changed); window.removeEventListener('popstate', end); };
  }, []);
  return { end, type(query: URLSearchParams) {
    const hash = candidatesHref(query);
    if (hash === location.hash) return;
    go(query, location.hash === typed.current);
    typed.current = hash;
  } };
}

function ProjectCandidates({ store, s, route, project }: ReadProps & { project: string }) {
  const api = readApi(store);
  const { version, reload } = useCandidateChanges(store, s.conn, project);
  const heads = useCandidateHeads(store, s.conn, project, version.heads);
  const registry = useLoad<JobKind[]>(s.conn, 'kinds', () => api.jobKinds());
  const narrow = useNarrow();
  const query = useMemo(() => new URLSearchParams(route.query ?? ''), [route.query]);
  const place = candidatesHref(query);
  const filters = candidateFilters(query);
  const { state, q, source } = filters;
  const filtered = !!(state || q.trim() || source);
  const serviceQuery = new URLSearchParams();
  if (state) serviceQuery.set('state', state);
  if (q.trim()) serviceQuery.set('q', q.trim());
  const requestQuery = serviceQuery.toString();
  const batches = heads.value?.batches ?? [];
  const folds = rememberedRuns(store, project + '/' + place);
  const newest = batches[0]?.id;
  const [foldRevision, updateFolds] = useState(0);
  const isOpen = (id: number) => folds.get(id) ?? (filtered || id === newest);
  useLayoutEffect(() => {
    if (!filtered && newest !== undefined && !folds.has(newest)) folds.set(newest, true);
  }, [folds, newest, filtered]);

  const go = (next: URLSearchParams, replace = false) =>
    store.go({ view: 'entry', entry: 'candidates', ...(next.size ? { query: next.toString() } : {}) }, replace);
  const [filterOpen, showFilters] = useState(false);
  const list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null), searchAddress = useSearchAddress(go);
  const [selected, select] = useState<Map<number, ProjectCandidate>>(() => new Map());
  const [refused, mark] = useState<ReturnType<typeof candidateRefusals>>();
  const [actionError, fail] = useState('');
  const [importing, openImport] = useState<ProjectCandidate[]>();
  const [importJob, setImportJob] = useState<number>();
  const [busy, work] = useState(false);
  const pending = useRef(false);
  const heading = useRef<HTMLDivElement>(null);
  const lastRow = useRef<{ element: HTMLElement; handoff: ReturnType<typeof focusHandoff> } | undefined>(undefined);
  const opener = useRef<HTMLElement | undefined>(undefined);
  const fetchingOlder = useRef<{ ids: Set<number>; handoff: ReturnType<typeof focusHandoff>; previous: CandidateBatches | undefined; loading: boolean } | undefined>(undefined);
  const rangeAnchor = useRef<Map<number, number>>(new Map());

  const requested = batches.filter((batch) => filtered || isOpen(batch.id)).map((batch) => batch.id);
  const { details, sources, replaceRows, retry } = useCandidateDetails(store, s.conn, requested, requestQuery, version, (rows, batch) => {
    select((previous) => {
      if (!previous.size) return previous;
      let next: Map<number, ProjectCandidate> | undefined;
      for (const row of rows) {
        const old = previous.get(row.id);
        if (old && (old.state !== row.state || old.import_job !== row.import_job)) (next ??= new Map(previous)).set(row.id, { ...row, batch });
      }
      return next ?? previous;
    });
    openImport((previous) => {
      if (!previous) return previous;
      const byId = new Map(rows.map((row) => [row.id, row]));
      return previous.map((row) => {
        const update = byId.get(row.id);
        return update ? { ...update, batch } : row;
      });
    });
  });
  const previousRows = useRef(new Map<number, Candidate[]>());
  const shownByBatch = useMemo(() => {
    const visible = new Map<number, Candidate[]>();
    for (const [id, detail] of details) {
      if (detail.query !== requestQuery || !detail.value) continue;
      const rows = detail.value.candidates;
      const shown = source || state ? rows.filter((row) => (!source || (row.sources ?? []).includes(source)) && (!state || row.state === state)) : rows;
      const previous = previousRows.current.get(id);
      visible.set(id, previous?.length === shown.length && shown.every((row, i) => row === previous[i]) ? previous : shown);
    }
    previousRows.current = visible;
    return visible;
  }, [details, requestQuery, source, state]);
  const currentDetail = (id: number) => {
    const detail = details.get(id);
    return detail?.query === requestQuery ? detail : undefined;
  };
  const settled = !!heads.value && requested.every((id) => {
    const detail = currentDetail(id);
    return detail && !detail.retrying;
  });
  const shownBatches = filtered ? batches.filter((batch) => {
    const detail = currentDetail(batch.id);
    return shownByBatch.get(batch.id)?.length || detail?.error || detail?.retrying;
  }) : batches;
  const visibleTotal = shownBatches.reduce((total, batch) => total + (shownByBatch.get(batch.id)?.length ?? 0), 0);
  const failedRuns = requested.filter((id) => currentDetail(id)?.error).length;
  const library = heads.value?.library ?? 'unknown';

  const visibleRows = useMemo(() => {
    const rows = new Map<number, Candidate>();
    for (const batch of batches) {
      if (isOpen(batch.id)) for (const row of shownByBatch.get(batch.id) ?? noRows) rows.set(row.id, row);
    }
    return rows;
  }, [batches, shownByBatch, folds, filtered, foldRevision]);
  const { selection, held, folded, hidden } = useMemo(() => {
    const selection: ProjectCandidate[] = [], held: number[] = [], folded: number[] = [], hidden: number[] = [];
    for (const row of selected.values()) {
      const visible = visibleRows.get(row.id);
      if (row.import_job !== null || (visible && visible.import_job !== null)) held.push(row.id);
      else if (folds.get(row.batch) === false) folded.push(row.id);
      else if (!visible) hidden.push(row.id);
      else selection.push(row);
    }
    return { selection, held, folded, hidden };
  }, [selected, visibleRows, folds, foldRevision]);
  useLayoutEffect(() => {
    const cleared = [...held, ...folded, ...(settled ? hidden : [])];
    if (!cleared.length) return;
    select((previous) => {
      const next = new Map(previous);
      for (const id of cleared) next.delete(id);
      return next;
    });
    const notices = [
      held.length && `${plural(held.length, 'tick')} cleared: ${held.length === 1 ? 'that row is' : 'those rows are'} held by an import.`,
      folded.length && `${plural(folded.length, 'tick')} cleared: that run is folded.`,
      settled && filtered && hidden.length && `${plural(hidden.length, 'tick')} cleared: ${hidden.length === 1 ? 'that row is' : 'those rows are'} not shown under this filter.`,
    ].filter(Boolean);
    if (notices.length) store.notify('ok', notices.join(' '));
  }, [settled, held, folded, hidden, filtered, store]);
  const [ticks] = useState(() => new CandidateTicks());
  const countsByBatch = useMemo(() => {
    const counts = new Map<number, number>();
    for (const { batch } of selection) counts.set(batch, (counts.get(batch) ?? 0) + 1);
    return counts;
  }, [selection]);
  useLayoutEffect(() => ticks.update(new Set(selection.map((row) => row.id))), [ticks, selection]);

  const shownRef = useRef(shownByBatch), visibleRef = useRef(visibleRows);
  shownRef.current = shownByBatch;
  visibleRef.current = visibleRows;
  const controls = useRef({ folds, isOpen, retry });
  controls.current = { folds, isOpen, retry };
  const toggleRun = useCallback((id: number) => {
    const { folds, isOpen, retry } = controls.current;
    const open = !isOpen(id);
    if (open) retry(id);
    folds.set(id, open); updateFolds((n) => n + 1);
  }, []);
  const retryRun = useCallback((id: number) => controls.current.retry(id), []);
  const tick = useCallback((batch: number, id: number, checked: boolean, range: boolean) => {
    const row = visibleRef.current.get(id);
    if (!row) return;
    if (row.import_job !== null) { store.notify('ok', `Task ${row.import_job} is importing this candidate.`); return; }
    const anchor = range ? rangeAnchor.current.get(batch) : undefined;
    rangeAnchor.current.set(batch, id);
    select((previous) => {
      const next = new Map(previous);
      if (anchor === undefined) {
        if (checked) next.set(id, { ...row, batch }); else next.delete(id);
        return next;
      }
      const eligible = (shownRef.current.get(batch) ?? noRows).filter((r) => r.import_job === null);
      const ticked = tickRange(eligible.map((r) => r.id), new Set(previous.keys()), id, anchor, checked);
      for (const r of eligible) {
        if (!ticked.has(r.id)) next.delete(r.id);
        else if (!next.has(r.id)) next.set(r.id, { ...r, batch });
      }
      return next;
    });
  }, [store]);
  const tickAll = useCallback((batch: number, checked: boolean) => {
    rangeAnchor.current.delete(batch);
    select((previous) => {
      const next = new Map(previous);
      for (const row of shownRef.current.get(batch) ?? noRows) {
        if (!checked) next.delete(row.id);
        else if (row.import_job === null) next.set(row.id, { ...row, batch });
      }
      return next;
    });
  }, []);

  /** The first row in sight below the bar and its run's head; else the first row; else the filters' head. */
  const firstUsableRow = () => {
    const listNode = list.current;
    if (!listNode) return;
    const frame = listNode.getBoundingClientRect();
    const barBottom = listNode.querySelector('.work-selection')?.getBoundingClientRect().bottom ?? frame.top;
    const rows = [...listNode.querySelectorAll<HTMLElement>('[data-candidate]')];
    return rows.find((row) => {
      const rect = row.getBoundingClientRect();
      const head = row.closest('.work-run')?.firstElementChild?.getBoundingClientRect();
      return rect.top >= Math.max(frame.top, head?.bottom ?? frame.top, barBottom) && rect.top < frame.bottom;
    }) ?? rows[0] ?? heading.current;
  };
  const returnToList = () => {
    const last = lastRow.current;
    const focus = focusHandoff(last?.element, undefined, candidateControl);
    const fallback = focusHandoff(undefined, firstUsableRow);
    return () => focus(last?.element) || !!last?.handoff() || fallback();
  };
  const clear = () => {
    const handoff = returnToList();
    rangeAnchor.current.clear();
    select(new Map());
    requestAnimationFrame(() => handoff());
  };
  const closeImport = () => {
    const handoff = focusHandoff(undefined);
    const toRow = returnToList();
    const target = opener.current;
    openImport(undefined);
    requestAnimationFrame(() => { if (!handoff(target)) toRow(); });
  };
  const showRefusal = (error: unknown, ids: number[], action: string) => {
    const message = problem(error);
    if (error instanceof ApiFailure && error.status === 409) {
      const refusal = candidateRefusals(message, ids);
      if (refusal.rows.size) {
        mark(refusal);
        fail(`Could not ${action} the candidates.`);
        return;
      }
    }
    fail(message);
  };
  const submit = async (action: 'drop' | 'restore', rows: ProjectCandidate[]) => {
    if (pending.current) return;
    pending.current = true; work(true); fail(''); mark(undefined);
    const ids = rows.map((row) => row.id), next = action === 'drop' ? 'dropped' : 'new';
    try {
      const answer = await api.setCandidates(project, ids, next);
      replaceRows(answer.candidates ?? []);
      clear();
      store.notify('ok', `${action === 'drop' ? 'Dropped' : 'Restored'} ${plural(ids.length, 'candidate')}`, { label: 'Undo', run: () => {
        const handoff = returnToList();
        fail(''); mark(undefined);
        void api.setCandidates(project, ids, action === 'drop' ? 'new' : 'dropped').then((reverted) => {
          replaceRows(reverted.candidates ?? []);
          store.notify('ok', `${action === 'drop' ? 'Restored' : 'Dropped'} ${plural(ids.length, 'candidate')}`);
        }, (error: unknown) => {
          showRefusal(error, ids, 'undo the change to');
          store.notify('err', 'Could not undo the change.');
        }).finally(() => requestAnimationFrame(() => handoff()));
      } });
    } catch (error) {
      showRefusal(error, ids, action);
    } finally { pending.current = false; work(false); }
  };
  const reason = (action: CandidateAction, rows: ProjectCandidate[], focused = false) =>
    (pending.current ? 'A candidate action is in progress.' : selectionReason(action, rows, 'current', focused));
  const act = (action: CandidateAction, row?: HTMLElement | null) => {
    const id = Number(row?.dataset.candidate), batch = Number(row?.dataset.batch);
    const candidate = shownByBatch.get(batch)?.find((c) => c.id === id);
    const rows = selection.length ? selection : candidate ? [{ ...candidate, batch }] : [];
    const why = reason(action, rows, !selection.length && !!candidate);
    if (why) { store.notify('ok', why); return; }
    if (action === 'import') {
      opener.current = (document.activeElement as HTMLElement | null) ?? undefined;
      openImport(rows);
    } else void submit(action, rows);
  };
  const onImport = (job: Job, rows: ProjectCandidate[]) => {
    const cleared = rows.filter((row) => selected.has(row.id)).length;
    replaceRows(rows.map((row) => ({ ...row, import_job: job.id })));
    openImport(undefined); setImportJob(job.id); clear(); reload(); pokeJobRows(store);
    if (cleared) store.notify('ok', `${plural(cleared, 'tick')} cleared: ${cleared === 1 ? 'that row is' : 'those rows are'} held by an import.`);
  };
  const setFilter = (key: keyof typeof filters, value: string) => {
    searchAddress.end();
    go(candidateQuery(query, key, value));
  };
  useWorkList(list, (p, row, target) => {
    const key = p.key;
    if (p.alt || (key === 'Escape' && target.closest('.work-run-disclosure[open], .work-selection[data-menu-open]'))) return false;
    if (key === 'Escape' && target === search.current) {
      searchAddress.end(); search.current?.blur();
      if (narrow) showFilters(false);
      returnToList()();
      return true;
    }
    if (fieldEditing(target)) return false;
    if (rowControls(key, p.shift, target, row, true)) return true;
    if (key === '/') {
      if (narrow && !filterOpen) showFilters(true);
      requestAnimationFrame(() => search.current?.focus());
      return true;
    }
    if (key === 'Escape' && selection.length) { clear(); return true; }
    const action = key === 'x' ? 'drop' : key === 'u' ? 'restore' : key === 'i' ? 'import' : undefined;
    if (action) { if (!p.repeat) act(action, row); return true; }
    if ((key === ' ' || p.event?.code === 'Space') && row && row === target && row.dataset.candidate) {
      const id = Number(row.dataset.candidate);
      if (!p.repeat) tick(Number(row.dataset.batch), id, !selected.has(id), p.shift);
      return true;
    }
    return false;
  }, { preventScroll: true });
  // a focused row that left the list (dropped under a filter, its run folded) hands the focus to its neighbour
  useLayoutEffect(() => {
    const last = lastRow.current;
    if (last && !last.element.isConnected && document.activeElement === document.body && settled) last.handoff();
  }, [shownByBatch, settled]);
  // older runs arrived: the focus goes to the first of them
  useLayoutEffect(() => {
    const request = fetchingOlder.current;
    if (!request) return;
    if (heads.loading) { request.loading = true; return; }
    if (!settled || (!request.loading && heads.value === request.previous)) return;
    const batch = shownBatches.find((item) => !request.ids.has(item.id));
    fetchingOlder.current = undefined;
    const first = batch && list.current?.querySelector<HTMLButtonElement>(`[data-run="${batch.id}"] .work-fold`);
    request.handoff(first, false);
  }, [heads.value, heads.loading, settled, shownBatches]);
  usePapersEvents(store, true, (type) => { if (type === 'papers.changed') registry.reload(); });

  const actions = [['drop', 'Drop'], ['restore', 'Restore'], ['import', 'Import into…']] as const;
  const filterCount = Number(!!state) + Number(!!source) + Number(!!q.trim());
  const sourceValues = [...new Set(source ? [...sources, source] : sources)].sort((a, b) => a.localeCompare(b));
  return <div class="scroll read-page read-work read-candidates" ref={list} tabIndex={-1} onFocusIn={(e) => {
    const row = (e.target as Element).closest<HTMLElement>('[data-candidate]');
    if (row) {
      lastRow.current = { element: row, handoff: focusHandoff(row, firstUsableRow, candidateControl) };
      revealCandidate(row);
    }
  }} onClickCapture={(e) => {
    const row = (e.target as Element).closest<HTMLElement>('[data-candidate]');
    if (!row) return;
    if (!row.contains(document.activeElement)) row.focus({ preventScroll: true });
    else revealCandidate(row);
  }}>
    {!!selection.length && <CandidateSelection count={selection.length}>
      {actions.map(([action, label]) => {
        const why = busy ? 'A candidate action is in progress.' : reason(action, selection);
        return <button key={action} type="button" class="btn btn-secondary btn-sm" data-action={action}
          aria-disabled={why ? 'true' : undefined} title={why || undefined} onClick={() => act(action)}>{label}</button>;
      })}
      <button type="button" class="btn btn-ghost btn-sm" onClick={clear}>Clear</button>
    </CandidateSelection>}
    <div ref={heading} class="work-list-head work-candidate-filters" tabIndex={-1}>
      {narrow && <button type="button" class="btn btn-secondary btn-sm" aria-expanded={filterOpen} aria-controls="candidate-filters"
        onClick={() => showFilters(!filterOpen)}>Filter{filterCount ? ` (${filterCount})` : ''}</button>}
      <div class="work-actions" id="candidate-filters" hidden={narrow && !filterOpen}>
        <label class="work-field">State<select class="input" value={state} onChange={(e) => setFilter('state', e.currentTarget.value)}>
          <option value="">All</option>{Object.entries(CANDIDATE_STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label class="work-field">Source<select class="input" value={source} onChange={(e) => setFilter('source', e.currentTarget.value)}>
          <option value="">All</option>{sourceValues.map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <form role="search" onSubmit={(e) => { e.preventDefault(); searchAddress.end(); search.current?.blur(); }}>
          <label class="work-field">Search<input ref={search} class="input" type="search" placeholder="Title, author, venue" value={q}
            onInput={(e) => searchAddress.type(candidateQuery(query, 'q', e.currentTarget.value))} onBlur={searchAddress.end} /></label>
        </form>
      </div>
      {filtered && <span role="status" data-matches="">{settled ? `${plural(visibleTotal, 'row')} in ${plural(shownBatches.filter((batch) => shownByBatch.get(batch.id)?.length).length, 'run')} match` : 'Finding matching candidates…'}
        {failedRuns > 0 && ` · ${plural(failedRuns, 'run')} could not be read`}</span>}
    </div>
    {heads.value?.library === 'unknown' && <ReadStatus>The library index is not current: which candidates are in the library cannot be told now.</ReadStatus>}
    {actionError && <ReadProblem>{actionError}
      {refused?.imported ? ` ${refused.imported} imported: an imported candidate stays imported.` : ''}
      {refused?.held ? <> {refused.held} held by an import ({refused.imports.map((job, index) =>
        <span key={job}>{index > 0 && ', '}<WorkLink href={consoleHref(job)}>Task {job}</WorkLink></span>)}).</> : null}
      {refused?.outside ? ` ${refused.outside} not in this project.` : ''}
    </ReadProblem>}
    {importJob !== undefined && <ReadStatus><WorkLink href={consoleHref(importJob)}>Import task started</WorkLink>: it shows what it would make in the Console, and runs at your word.</ReadStatus>}
    {heads.error && <ReadProblem>{heads.error}</ReadProblem>}
    {!heads.value && !heads.error && <ReadStatus>Reading the runs…</ReadStatus>}
    {heads.value && !batches.length && <ReadStatus>No run has found a paper yet. A search or the Gmail check in the <WorkLink href={consoleHref()}>Console</WorkLink> files its papers here.</ReadStatus>}
    {shownBatches.map((batch) => {
      const current = currentDetail(batch.id);
      return <CandidateRun key={batch.id} batch={batch} title={taskTitle(batch.kind, registry.value)}
        rows={shownByBatch.get(batch.id) ?? noRows} open={isOpen(batch.id)} ready={!!current?.value}
        error={current?.error} count={countsByBatch.get(batch.id) ?? 0} refused={refused?.rows ?? noTicks} ticks={ticks} tick={tick} tickAll={tickAll}
        toggle={toggleRun} retry={retryRun} />;
    })}
    {heads.more && <button class="btn btn-secondary" type="button" data-older="" aria-disabled={heads.loading ? 'true' : undefined} onClick={(e) => {
      if (heads.loading || fetchingOlder.current) return;
      const button = e.currentTarget;
      fetchingOlder.current = { ids: new Set(batches.map((batch) => batch.id)), previous: heads.value, loading: false,
        handoff: focusHandoff(button, () => (button.isConnected ? button : heading.current)) };
      heads.older();
    }}>Show older runs</button>}
    {heads.noOlder && <ReadStatus>No older runs.</ReadStatus>}
    {importing && <CandidateImport store={store} conn={s.conn} project={project} library={library} rows={importing} close={closeImport} started={onImport} />}
  </div>;
}

export default function CandidatesView({ store, s, route }: ReadProps) {
  const index = useLoad<Papers>(s.conn, 'papers', () => readApi(store).papers());
  const there = libraryThere(s.projects);
  return <section class="view read-view" aria-label="Candidates" data-entry="candidates">
    <ReadHead title="Candidates" />
    {index.value && there ? <ProjectCandidates key={LIBRARY} store={store} s={s} route={route} project={LIBRARY} />
      : <div class="scroll read-page">
        {index.error && !index.value ? <ReadProblem>{index.error}</ReadProblem>
          : !index.value || !s.projectsListed ? <ReadStatus>Reading the papers service…</ReadStatus>
          : <ReadStatus>{MAKE_LIBRARY}</ReadStatus>}
      </div>}
  </section>;
}
