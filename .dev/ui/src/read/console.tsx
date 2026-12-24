// Console: the tasks of the library's upkeep, from the papers service the hub passes `/v1/papers` on to. Master starts
// a task from its card ("Search for papers", "Check Gmail subscriptions", the venue tasks, "Sync the library";
// read/console-form.tsx); the service tells the library project's coordinator by one line through the hub, and the
// coordinator starts the task's agent. A task the coordinator's session made shows here as well. The list shows the
// open tasks first, those that wait for master before the rest, then the ended ones; `?state=` narrows it (Open, Waits
// for you, Ended). A task says its state, its agent's last line while it runs, when it was asked, started and ended,
// and, while its line waits because no coordinator was reached, that the coordinator is not told yet. Unfolded, it
// shows what was asked, Stop (asked again in place), and, while it waits for master, its preview: the rows its agent
// would write, each ticked or not, Approve ticked or Drop all. Nothing of a preview is written before master approves
// it. What master decided ("Approved 6 of 40 rows") is kept in the tab. An ended task shows its report: its words as
// markdown, its links, what failed. No task repeats: one that should come again is started again.
//
// A task has an address, `#/read/console/<id>`: it is unfolded and focused, also when the state filter would hide it.
// The tasks belong to the library project; while the hub lists none the Console says so.
//
// Keys, while the focus is in the list (read/work-list.tsx): `j` `k` ↑ ↓ through the tasks or a preview's rows, `[` `]`
// or Alt+↑ Alt+↓ to the previous or next task from anywhere in one, Enter or Space folds and unfolds the focused task,
// Space ticks the focused preview row and Shift+Space a range, F2 and Shift+F2 walk the focused row's controls, Tab
// enters and leaves the tasks and a preview's rows, Esc closes the open card.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiFailure } from '../api.ts';
import { renderBody } from '../markdown.ts';
import { drawMath } from '../math.ts';
import { sanitize } from '../sanitize.ts';
import type { Store } from '../store.ts';
import { clock, plural } from '../text.ts';
import { Words } from '../ui/parts.tsx';
import { problem } from './api.ts';
import { ReadHead, ReadProblem, ReadStatus, readApi, useLoad, usePapersEvents } from './common.tsx';
import { useNarrow } from '../ui/size.ts';
import { ConsoleCard, consoleCardKey } from './console-form.tsx';
import { coordinatorWords } from './coordinator.ts';
import { LIBRARY, libraryThere, obsidianLink, takerName } from './data.ts';
import type { ReadProps } from './entries.tsx';
import { focusHandoff } from './focus.ts';
import { pokeJobRows, untoldJobs } from './follow-jobs.ts';
import { useLibraryProject } from './follow.ts';
import { jobDecisionKey, previewWords, pruneJobDecisions, readJobDecision, saveJobDecision, type PreviewCounts } from './job-decisions.ts';
import { readStyle } from './style.ts';
import { readStorageFailure } from './tab-storage.ts';
import type { Collection, Job, JobKind, JobReport, Paper, Papers } from './types.ts';
import { candidatesHref, consoleFilter, consoleHref, CONSOLE_FILTERS, inFilter, JOB_STATES, jobOpen, MAKE_LIBRARY, routeJob, taskTitle, tickRange } from './work-data.ts';
import { useReadTabStop, useWorkList } from './work-list.tsx';
import { fieldEditing, rowControls, TickBox, WorkConfirm, WorkExcerpt, WorkLink } from './work-ui.tsx';
import { readWikiPath, workerLink } from './worker-links.ts';

readStyle();

/** What a task was asked: an import's rows and collection, or the fields of its kind that were given. */
function JobInput({ job, kind, papers, collections }: { job: Job; kind?: JobKind; papers: ReadonlyMap<string, string>; collections: ReadonlyMap<string, string> }) {
  if (job.kind === 'import') {
    const candidates = Array.isArray(job.input.candidates) ? job.input.candidates : [], collection = String(job.input.collection ?? '');
    return <p data-job-input="">Import of {plural(candidates.length, 'candidate')} into {collections.get(collection) ?? collection} · <WorkLink row href={candidatesHref()}>Candidates</WorkLink></p>;
  }
  const fields = kind?.fields.filter((f) => Object.hasOwn(job.input, f.name)) ?? [];
  if (!fields.length) return null;
  return <dl class="work-input-summary" data-job-input="">{fields.map((field) => {
    const value = job.input[field.name];
    return <div key={field.name}><dt>{field.label}</dt><dd>{field.type === 'long_text' && typeof value === 'string' ? <WorkExcerpt row text={value} />
      : Array.isArray(value) ? value.map((v) => (field.type === 'papers' ? papers.get(String(v)) ?? String(v) : String(v))).join(', ') || (field.type === 'papers' ? 'All watched papers' : 'None')
      : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value || 'None')}</dd></div>;
  })}</dl>;
}

const REPORT_DOC = { path: 'report.md', files: new Set<string>(), assetUrl: () => '', routeTo: () => '' };
const DEAD = 'Not an item in review: ', VAULT_PAGE = 'A page of the vault, not in review: ';

/** A report's words as markup: the page's own markdown and its guard, then the Read link policy (worker-links.ts) on
 *  every link of it: a web address, an item or a PDF in Zotero and a place of the page stay links; a note in Obsidian
 *  the agent wrote as a link, and a wiki link to a page of the vault, become links to the note in Obsidian; any other
 *  address (a mail address, a file, another action of Obsidian or Zotero) stays words, with the address beside them. */
function reportMarkup(text: string, vault: string): string {
  const box = document.createElement('template');
  box.innerHTML = sanitize(renderBody(text, REPORT_DOC), '');
  const words = (a: Element, address: string) => {
    const span = document.createElement('span');
    span.append(...a.childNodes);
    if (address) { const shown = document.createElement('span'); shown.className = 'work-link-address'; shown.textContent = ` (${address})`; span.append(shown); }
    a.replaceWith(span);
  };
  for (const a of box.content.querySelectorAll<HTMLAnchorElement>('a')) {
    const title = a.getAttribute('title') ?? '', dead = a.classList.contains('dead');
    const address = dead ? (title.startsWith(DEAD) ? title.slice(DEAD.length) : '') : a.getAttribute('href') ?? '';
    const link = workerLink(address, a.textContent ?? '');
    if (!link.href) { words(a, link.address ?? ''); continue; }
    if (dead) { a.setAttribute('href', link.href); a.className = link.external ? 'ext' : 'in'; }
    if (dead || !link.external) a.setAttribute('title', link.title);
    if (link.external) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
  }
  for (const span of box.content.querySelectorAll<HTMLElement>('span.wiki-out')) {
    const title = span.getAttribute('title') ?? '', path = title.startsWith(VAULT_PAGE) ? readWikiPath(title.slice(VAULT_PAGE.length)) : undefined;
    if (!vault || !path) continue;
    const a = document.createElement('a');
    a.setAttribute('href', obsidianLink(vault, path)); a.setAttribute('title', `Opens in Obsidian: ${path}`); a.className = 'in';
    a.append(...span.childNodes);
    span.replaceWith(a);
  }
  return box.innerHTML;
}

function JobResult({ report, vault }: { report: JobReport; vault: string }) {
  const html = useMemo(() => reportMarkup(report.text, vault), [report.text, vault]);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = body.current;
    if (!root) return;
    root.innerHTML = html;
    for (const el of root.querySelectorAll('a[href]')) { el.setAttribute('tabindex', '-1'); el.setAttribute('data-row-control', ''); }
    return drawMath(root);
  }, [html]);
  return <section class="work-report" aria-label="Report">
    <h3>Report</h3>
    <div ref={body} class="doc-body" />
    {!!report.links?.length && <ul class="work-report-links">{report.links.map((link, i) => <li key={i}><WorkLink row href={link.url}>{link.label}</WorkLink></li>)}</ul>}
    {!!report.failed?.length && <><h4>Failed</h4><ul class="work-report-failed">{report.failed.map((failure, i) => <li key={i}><Words text={failure} /></li>)}</ul></>}
  </section>;
}

/** The ticks of a preview as last drawn, kept by the task while its preview is not drawn (the task folded). */
interface PreviewTicks { stamp: string; kept: Set<string>; ids: Set<string>; added: Set<string> }
type Change = (action: () => Promise<Job>, changed?: (latest: Job) => void, saved?: (job: Job) => void) => Promise<boolean>;
const outcome = (job: Job, total: number): PreviewCounts => ({ approved: job.preview.length, total });

function JobPreview({ job, store, busy, change, focusJob, record, ticks }: {
  job: Job; store: Store; busy: boolean; change: Change; focusJob(): void; record(outcome: PreviewCounts): void; ticks: { current: PreviewTicks | undefined };
}) {
  const ids = useMemo(() => job.preview.map((row) => row.id), [job.preview]);
  const [kept, setKept] = useState(() => ticks.current?.kept ?? new Set(ids));
  const [added, setAdded] = useState(() => ticks.current?.added ?? new Set<string>());
  const selected = useMemo(() => new Set(ids.filter((id) => kept.has(id))), [ids, kept]);
  const anchor = useRef<string | undefined>(undefined), active = useRef<string | undefined>(undefined);
  const tabStop = useReadTabStop<HTMLUListElement>();
  // a preview its agent sent again keeps the ticks of the rows that stayed; its new rows are not ticked, and said so
  useLayoutEffect(() => {
    const previous = ticks.current;
    const changed = previous?.stamp !== job.stamp;
    const all = changed ? new Set(ids) : previous!.ids;
    const fresh = changed ? new Set(previous ? ids.filter((id) => !previous.ids.has(id)) : []) : previous!.added;
    ticks.current = { stamp: job.stamp, kept: selected, ids: all, added: fresh };
    if (!changed) return;
    setAdded(fresh);
    setKept(selected);
    if (!ids.includes(anchor.current ?? '')) anchor.current = undefined;
    if (active.current && !ids.includes(active.current) && document.activeElement === document.body) {
      const first = tabStop.ref.current?.firstElementChild;
      if (first instanceof HTMLElement) first.focus({ preventScroll: true }); else focusJob();
    }
  }, [job.stamp, ids, selected]);
  const reason = !selected.size ? 'Tick at least one row, or drop the preview' : '';
  const untickedNew = [...added].filter((id) => !selected.has(id)).length;
  const decide = (decision: 'approved' | 'dropped') => {
    const rows = decision === 'approved' ? ids.filter((id) => selected.has(id)) : [];
    if (decision === 'approved' && reason) { store.notify('ok', reason); return Promise.resolve(false); }
    return change(() => readApi(store).decide(job.id, decision, rows, job.stamp),
      (latest) => {
        if (latest.state === 'waiting') { store.notify('ok', 'The preview changed: look again.'); return; }
        if (latest.state === 'stopped') { store.notify('ok', 'The task was stopped; nothing was decided.'); return; }
        const decided = outcome(latest, ids.length);
        record(decided);
        store.notify('ok', `Already decided in another window: ${previewWords(decided)}.`);
      }, (updated) => {
        ticks.current = undefined;
        record(outcome(updated, ids.length));
        focusJob();
      });
  };
  const tick = (id: string, checked: boolean, range: boolean) => {
    setKept(tickRange(ids, selected, id, range ? anchor.current : undefined, checked));
    anchor.current = id;
  };
  return <div class="work-preview" onKeyDown={(e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.repeat) return;
    const focused = e.target as HTMLElement;
    if (e.code === 'Space' && focused.dataset.previewId) {
      e.preventDefault(); tick(focused.dataset.previewId, !selected.has(focused.dataset.previewId), e.shiftKey);
    }
  }}>
    <div class="work-actions work-preview-head">
      <TickBox row label="Tick all preview rows" checked={selected.size === ids.length} mixed={selected.size > 0 && selected.size < ids.length}
        onTick={(checked) => { setKept(new Set(checked ? ids : [])); anchor.current = undefined; }} />
      <span data-ticked="">{selected.size} of {ids.length} ticked</span>
      {untickedNew > 0 && <span role="status">{plural(untickedNew, 'new row')} {untickedNew === 1 ? 'is' : 'are'} not ticked</span>}
      <button type="button" class="btn btn-primary btn-sm" data-row-control="" data-preview-approve="" tabIndex={-1} disabled={busy}
        aria-disabled={reason || busy ? 'true' : undefined} title={reason || undefined} onClick={() => void decide('approved')}>Approve ticked</button>
      <WorkConfirm action="Drop all" words="Nothing of this preview is written." busy={busy} run={() => decide('dropped')} />
    </div>
    <ul class="work-preview-rows" aria-label="Preview rows" data-read-group="" ref={tabStop.ref} onFocusIn={(e) => {
      tabStop.onFocusIn(e);
      active.current = (e.target as Element).closest<HTMLElement>('[data-preview-id]')?.dataset.previewId;
    }}>
      {job.preview.map((row) => <li key={row.id} tabIndex={-1} data-read-row={`preview-${job.id}-${row.id}`} data-preview-id={row.id}>
        <TickBox row label={`Tick ${row.text}`} checked={selected.has(row.id)} onTick={(checked, range) => tick(row.id, checked, range)} />
        <span class="work-preview-label"><WorkLink row href={row.link ?? ''}>{row.text}</WorkLink></span>
      </li>)}
    </ul>
  </div>;
}

function JobEntry({ job, kind, store, select, refresh, papers, collections, vault, untold, expanded, toggle }: {
  job: Job; kind?: JobKind; store: Store; select(job: Job): void; refresh(): void;
  papers: ReadonlyMap<string, string>; collections: ReadonlyMap<string, string>; vault: string; untold: boolean; expanded: boolean; toggle(): void;
}) {
  const root = useRef<HTMLElement>(null), pending = useRef(false), lastFocus = useRef<HTMLElement | null>(null);
  const ticks = useRef<PreviewTicks | undefined>(undefined);
  const observed = useRef<{ stamp: string; total: number } | undefined>(undefined);
  const decisionKey = jobDecisionKey(job);
  const [decision, setDecision] = useState(() => readJobDecision(decisionKey));
  const [error, fail] = useState(''), [busy, work] = useState(false);
  const record = (saved: PreviewCounts) => {
    setDecision(saved);
    try { saveJobDecision(decisionKey, saved); } catch (e) { readStorageFailure(store, e); }
  };
  // a preview that waits anew forgets the last decision; one decided in another window is counted from what was seen here
  useEffect(() => {
    if (job.state === 'waiting') {
      if (observed.current?.stamp === job.stamp) return;
      observed.current = { stamp: job.stamp, total: job.preview.length };
      setDecision(undefined);
      try { sessionStorage.removeItem(decisionKey); } catch { /* the page works without the tab's storage */ }
    } else if (observed.current && job.state !== 'stopped' && job.state !== 'asked') {
      const { total } = observed.current;
      observed.current = undefined;
      if (ticks.current) record(outcome(job, total));
    } else if (job.state === 'stopped') observed.current = undefined;
  }, [job]);
  const focusJob = () => root.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    if (lastFocus.current && !lastFocus.current.isConnected && document.activeElement === document.body) focusJob();
  }, [job, expanded]);
  const change: Change = async (action, changed, saved) => {
    if (pending.current) return false;
    pending.current = true; fail('');
    work(true);
    try {
      const updated = await action();
      saved?.(updated);
      focusJob();
      select(updated);
      refresh();
      return true;
    } catch (e) {
      if (changed && e instanceof ApiFailure && e.status === 409 && e.code === 'changed') {
        try {
          const latest = await readApi(store).job(job.id);
          changed(latest);
          select(latest);
          return true;
        } catch (readError) {
          fail(problem(readError));
          return false;
        } finally { refresh(); focusJob(); }
      }
      refresh();
      fail(problem(e)); focusJob();
      return false;
    } finally { work(false); pending.current = false; }
  };
  const title = kind?.title ?? taskTitle(job.kind);
  const preview = job.preview;

  return <article ref={root} class="work-job" data-read-row={job.id} data-state={job.state} tabIndex={-1} aria-label={`${title}, task ${job.id}`}
    onFocusIn={(e) => { lastFocus.current = e.target as HTMLElement; }}
    onKeyDown={(e) => {
      if (e.target !== root.current || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      if (e.key === 'Enter' || e.code === 'Space') { e.preventDefault(); toggle(); }
    }}>
    <div class="work-job-head">
      <button type="button" class="work-job-toggle" tabIndex={-1} aria-expanded={expanded} aria-controls={`job-panel-${job.id}`}
        onClick={() => { toggle(); focusJob(); }}><strong>{title}</strong><span class="pill work-state" data-state={job.state}>{JOB_STATES[job.state] ?? job.state}</span></button>
      <WorkLink href={consoleHref(job.id)} row>Task {job.id}</WorkLink>
    </div>
    <div class="work-job-facts">
      {job.state === 'running' && job.line && <p data-line=""><Words text={job.line} /></p>}
      <div class="work-job-times muted">
        {job.started_at ? <span>Started <time dateTime={job.started_at}>{clock(job.started_at)}</time></span> : <span>Asked <time dateTime={job.created_at}>{clock(job.created_at)}</time></span>}
        {job.ended_at && <span>Ended <time dateTime={job.ended_at}>{clock(job.ended_at)}</time></span>}
        {job.holder && jobOpen(job) && <span data-holder="">worked by {takerName(job.holder)}</span>}
        {untold && <span data-untold="">the coordinator is not told yet</span>}
      </div>
    </div>
    {(expanded || job.state === 'waiting') && <div id={`job-panel-${job.id}`} class="work-job-panel" hidden={!expanded}>
      <JobInput job={job} kind={kind} papers={papers} collections={collections} />
      {jobOpen(job) && <div class="work-actions">
        <WorkConfirm action="Stop" words="What it wrote stays, and its report says what that is." busy={busy}
          run={() => change(() => readApi(store).stopJob(job.id))} />
      </div>}
      {job.state === 'waiting' && <JobPreview job={job} store={store} busy={busy} change={change} focusJob={focusJob} record={record} ticks={ticks} />}
      {job.state !== 'waiting' && (decision || (job.state !== 'stopped' && preview.length > 0)) && <div data-decision="">
        <p>{decision ? previewWords(decision) : `Approved ${plural(preview.length, 'row')}`}</p>
        {!!preview.length && <details><summary tabIndex={-1} data-row-control="">Kept rows</summary>
          <ul>{preview.map((row) => <li key={row.id}><WorkLink row href={row.link ?? ''}>{row.text}</WorkLink></li>)}</ul>
        </details>}
      </div>}
      {!jobOpen(job) && job.report && <JobResult report={job.report} vault={vault} />}
      {job.state === 'stopped' && !job.report && <ReadStatus>{job.started_at ? 'Stopped: its report is still to come.' : 'Stopped before an agent took it.'}</ReadStatus>}
    </div>}
    {error && <ReadProblem>{error}</ReadProblem>}
  </article>;
}

function ProjectConsole({ store, s, route, project }: ReadProps & { project: string }) {
  const api = readApi(store);
  // a report's wiki link to a page of the vault opens it in Obsidian: the vault by its folder's name
  const vault = (s.health?.vault ?? '').replace(/\/+$/, '').split('/').at(-1) ?? '';
  const registry = useLoad<JobKind[]>(s.conn, 'kinds', () => api.jobKinds());
  const jobs = useLoad<Job[]>(s.conn, `jobs:${project}`, () => api.jobs(project));
  const paperIndex = useLoad<Paper[]>(s.conn, 'items', () => api.items());
  const collectionIndex = useLoad<Collection[]>(s.conn, 'collections', () => api.collections());
  usePapersEvents(store, true, (type, data) => {
    if (type === 'job.changed' && (data as Job | null)?.project === project) { jobs.reload(); pokeJobRows(store); }
    if (type === 'papers.changed') { registry.reload(); paperIndex.reload(); collectionIndex.reload(); }
  });
  const lib = useLibraryProject(store);
  useEffect(() => {
    if (!jobs.value || jobs.error) return;
    try { pruneJobDecisions(project, jobs.value); } catch (e) { readStorageFailure(store, e); }
  }, [project, jobs.value, jobs.error, store]);
  const kinds = useMemo(() => new Map(registry.value?.map((kind) => [kind.kind, kind])), [registry.value]);
  const papers = useMemo(() => new Map(paperIndex.value?.map((p) => [p.key, p.title])), [paperIndex.value]);
  const collections = useMemo(() => new Map(collectionIndex.value?.map((c) => [c.key, c.path || c.name])), [collectionIndex.value]);
  const query = useMemo(() => new URLSearchParams(route.query ?? ''), [route.query]);
  const filter = consoleFilter(query.get('state'));
  const routeId = routeJob(route.rest);
  const go = (next: URLSearchParams, job?: number | null) => store.go({ view: 'entry', entry: 'console', ...(job ? { rest: String(job) } : {}), ...(next.size ? { query: next.toString() } : {}) });
  const setFilter = (state: string) => {
    const next = new URLSearchParams(query);
    if (state === 'all') next.delete('state'); else next.set('state', state);
    go(next, routeId);
  };
  const [folded, fold] = useState<Record<number, boolean>>({});
  const narrow = useNarrow(), [filterOpen, showFilter] = useState(false);
  const cardKey = consoleCardKey(project);
  const [card, setCard] = useState<string | undefined>(() => {
    try { return sessionStorage.getItem(cardKey) ?? undefined; } catch { return undefined; }
  });
  const openCard = (kind?: string) => {
    setCard(kind);
    try { if (kind) sessionStorage.setItem(cardKey, kind); else sessionStorage.removeItem(cardKey); } catch (e) { readStorageFailure(store, e); }
  };
  const list = useRef<HTMLDivElement>(null), cards = useRef<HTMLElement>(null);
  const [wanted, want] = useState<Job>();
  const opened = useRef<number | null>(null);
  const entries = useMemo(() => {
    const all = jobs.value ?? [];
    return wanted && !all.some((job) => job.id === wanted.id) ? [wanted, ...all] : all;
  }, [jobs.value, wanted]);
  const shown = entries.filter((job) => job.id === routeId || inFilter(job, filter));
  const open = shown.filter(jobOpen).sort((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting'));
  const ended = shown.filter((job) => !jobOpen(job));
  const tabStop = useReadTabStop<HTMLElement>();
  const addressed = routeId === null ? undefined : entries.find((job) => job.id === routeId);

  useWorkList(list, (p, row, target) => {
    if (fieldEditing(target) && p.key !== 'Escape') return false;
    const direction = p.key === ']' || (p.alt && p.key === 'ArrowDown') ? 1 : p.key === '[' || (p.alt && p.key === 'ArrowUp') ? -1 : 0;
    if (direction && row) {
      const sibling = direction > 0 ? 'nextElementSibling' : 'previousElementSibling';
      for (let next = row.closest<HTMLElement>('.work-job')?.[sibling]; next; next = next[sibling]) {
        if (next instanceof HTMLElement && next.matches('.work-job')) { next.focus(); break; }
      }
      return true;
    }
    if (p.alt) return false;
    if (p.key === 'Escape' && card) {
      const head = cards.current?.querySelector<HTMLElement>('.work-card[open] > summary');
      const handoff = head?.parentElement?.contains(target) ? focusHandoff(head.parentElement, () => head) : null;
      openCard();
      if (handoff) requestAnimationFrame(() => handoff());
      return true;
    }
    return rowControls(p.key, p.shift, target, row);
  });

  // a task that comes to wait is unfolded, once; master may fold it again
  useLayoutEffect(() => {
    fold((previous) => {
      let next: typeof previous | undefined;
      for (const job of jobs.value ?? []) if (job.state === 'waiting' && previous[job.id] === undefined) (next ??= { ...previous })[job.id] = true;
      return next ?? previous;
    });
  }, [jobs.value]);
  // the task the address names is unfolded and focused, once per address
  useLayoutEffect(() => {
    if (routeId === null) { opened.current = null; return; }
    if (opened.current === routeId || !addressed) return;
    const row = list.current?.querySelector<HTMLElement>(`.work-job[data-read-row="${addressed.id}"]`);
    if (!row) return;
    opened.current = routeId;
    fold((previous) => ({ ...previous, [addressed.id]: true }));
    row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' });
  }, [routeId, addressed]);
  useLayoutEffect(() => {
    if (!wanted) return;
    const row = list.current?.querySelector<HTMLElement>(`.work-job[data-read-row="${wanted.id}"]`);
    if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' }); }
  }, [wanted]);
  const start = (job: Job) => {
    if (routeId !== null || filter !== 'all') {
      const next = new URLSearchParams(query);
      next.delete('state');
      go(next);
    }
    want(job); jobs.reload(); pokeJobRows(store);
    store.notify('ok', `Task started: ${taskTitle(job.kind, registry.value)}`);
  };
  const untold = untoldJobs(store);
  const unfolded = (job: Job) => folded[job.id] ?? (job.id === routeId || job.state === 'waiting');
  const drawEntry = (job: Job) => <JobEntry job={job} kind={kinds.get(job.kind)} key={job.id} store={store} papers={papers} collections={collections}
    vault={vault} untold={untold.has(job.id)} expanded={unfolded(job)}
    toggle={() => fold((previous) => ({ ...previous, [job.id]: !(previous[job.id] ?? (job.id === routeId || job.state === 'waiting')) }))}
    select={(updated) => { if (wanted?.id === updated.id && !jobs.value?.some((j) => j.id === updated.id)) want(updated); }}
    refresh={() => { jobs.reload(); pokeJobRows(store); }} />;
  const startTasks = <aside key="start" ref={cards} class="work-cards" aria-labelledby="console-start-title">
    <h2 id="console-start-title">Start a task</h2>
    {registry.error && <ReadProblem>{registry.error}</ReadProblem>}
    {!registry.value && !registry.error && <ReadStatus>Reading the kinds of task…</ReadStatus>}
    {registry.value?.filter((kind) => kind.from_card).map((kind) => <ConsoleCard key={kind.kind}
      kind={kind} papers={paperIndex.value} store={store} project={project} open={card === kind.kind}
      toggle={() => openCard(card === kind.kind ? undefined : kind.kind)} started={start} />)}
  </aside>;
  return <div class="scroll read-page read-work read-console" ref={list} tabIndex={-1}>
    <section class="work-entries" aria-label="Tasks" style={`--entry-rows:${shown.length + 1}`} ref={tabStop.ref} onFocusIn={tabStop.onFocusIn}>
      <div>
        {lib.coordinator && <p class="work-reader cap muted" data-coordinator={lib.coordinator.terminal ? 'named' : 'none'}>{coordinatorWords(lib.coordinator, 'tasks')}</p>}
        <div class="work-list-head">
          <h2>Tasks</h2>
          {narrow && <button type="button" class="btn btn-secondary btn-sm" aria-expanded={filterOpen} aria-controls="console-state-filter"
            onClick={() => showFilter(!filterOpen)}>Filter{filter !== 'all' ? ' (1)' : ''}</button>}
          <label class="work-inline" id="console-state-filter" hidden={narrow && !filterOpen}>State <select class="input" aria-label="State" value={filter} onChange={(e) => setFilter(e.currentTarget.value)}>
            {Object.entries(CONSOLE_FILTERS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <span class="muted" data-count="">{plural(shown.length, 'task')}</span>
        </div>
        {jobs.error && <ReadProblem>{jobs.error}</ReadProblem>}
        {!jobs.value && !jobs.error && <ReadStatus>Reading the tasks…</ReadStatus>}
        {routeId !== null && jobs.value && !addressed && <ReadProblem>No task {routeId} in this project.</ReadProblem>}
        {jobs.value && !entries.some(jobOpen) ? <ReadStatus>No task is running or waiting.</ReadStatus>
          : !shown.length && jobs.value && routeId === null && <ReadStatus>No task is in this state.</ReadStatus>}
      </div>
      {[...open.map(drawEntry), startTasks, ...ended.map(drawEntry)]}
    </section>
  </div>;
}

export default function ConsoleView({ store, s, route }: ReadProps) {
  const index = useLoad<Papers>(s.conn, 'papers', () => readApi(store).papers());
  const there = libraryThere(s.projects);
  return <section class="view read-view" aria-label="Console" data-entry="console">
    <ReadHead title="Console" />
    {index.value && there ? <ProjectConsole key={LIBRARY} store={store} s={s} route={route} project={LIBRARY} />
      : <div class="scroll read-page">
        {index.error && !index.value ? <ReadProblem>{index.error}</ReadProblem>
          : !index.value || !s.projectsListed ? <ReadStatus>Reading the papers service…</ReadStatus>
          : <ReadStatus>{MAKE_LIBRARY}</ReadStatus>}
      </div>}
  </section>;
}
