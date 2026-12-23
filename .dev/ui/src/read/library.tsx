// Library: every paper of Zotero, from the papers service the hub passes `/v1/papers` on to, joined with the reads of
// the library project (`openspec/papers/` of its main checkout). Search over title, authors, venue, press, year and
// citekey; Status; Note; Flags; the Collections tree with counts beside the table, or the same as a graph (read/graph.tsx); sort; the columns Name, Press, Year, Core
// components, AI score, Code (with the project page's link beside the code's), Note and Status; cards when the window is narrow; every filter in the address. A paper's
// entry (`#/read/library/<key>`) opens its PDF in Zotero, its note (the merged read), its code, its project page, its core components, and
// its review when its read waits in a worktree. The index is read again when the service says it changed.
//
// A paper's state is where its note stands: No note; Has note when its merged read's Contents is filled, Empty note when
// it is not; Being written while a worktree of its read is there; In review or Sent back from its read's item in that
// worktree; Asked for while this tab remembers that master asked for it. Whether master has read the paper is
// its Status: No read, Reading or Read, master's own word, set in the list and in the entry, where master's Rate and
// Interest are set too; all three stand in the paper's note in the vault (read/status.tsx). On a paper with a PDF and a citekey,
// Ask for a note (Ask for a new note once it has one) sends the project's coordinator one line through the hub; the
// coordinator starts the reader. The hub keeps no line: when no coordinator
// is reached, the page says so and nothing is asked.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Store } from '../store.ts';
import { formatRoute } from '../route.ts';
import { noCoordinator, problem } from './api.ts';
import { forgetAsked, markAsked, useAsked } from './asked.ts';
import { ReadHead, ReadProblem, ReadStatus, ReadTree, readApi, useLoad, usePapersEvents, type Branch } from './common.tsx';
import { isLoose, libraryGraph, LOOSE, LOOSE_NAME } from './graph-data.ts';
import { GraphPage, graphShown, ViewSwitch } from './graph.tsx';
import { coordinatorWords, notSentWords, readLine } from './coordinator.ts';
import {
  components, descendants, FLAGS, LIBRARY, libraryHref, libraryThere, ownDoi, paperLink, paperSearch, paperState, press, RATE_WORDS, ratesLine, readHref, readItem, readWorktree, restPath,
  STATE_WORDS, STATUS_WORDS, webLink, type FlagKey, type PaperState,
} from './data.ts';
import type { ReadProps } from './entries.tsx';
import { useLibraryProject, type Library } from './follow.ts';
import { useFirstRow, useReadList } from './list.tsx';
import { Icon } from '../ui/icons.tsx';
import { RateBox, StatusBox, StatusButtons } from './status.tsx';
import { readStyle } from './style.ts';
import type { Collection, Paper, Papers } from './types.ts';

readStyle();

const SORTS = { name: 'Name', press: 'Press', year: 'Year', score: 'AI score' } as const;
type SortKey = keyof typeof SORTS;
const sortValue: Record<SortKey, (p: Paper) => string | number | undefined> = {
  name: (p) => p.title, press: (p) => press(p).name, year: (p) => p.year, score: (p) => p.read?.ai_score,
};
const collator = new Intl.Collator(undefined, { numeric: true });

/** A paper as the list shows it: `item` the name of its read's item in review or sent back, `worktree` the worktree
 *  its read is written in. */
interface Row { paper: Paper; state: PaperState; item: string; worktree: string }

/** The key a paper's asking is remembered by in this tab (read/asked.ts). */
const askedKey = (paper: Pick<Paper, 'key'>): string => `paper:${paper.key}`;

/** Said where a read cannot be asked because the hub lists no library project. */
const NO_LIBRARY = 'The hub lists no project `library`: its reads are not shown, and none can be asked.';

/** The index's own words: stale, no index yet, off; or its problem. */
function IndexWords({ index }: { index: Papers }) {
  if (index.state === 'off') return <ReadStatus>The papers index is off: the papers service was started without Zotero.</ReadStatus>;
  if (index.state === 'stale') return <ReadStatus>The library index is stale. {index.problem || 'Showing the last whole read of Zotero.'}</ReadStatus>;
  if (index.state === 'none') return <ReadStatus>The library has no index yet. {index.problem || 'Open Zotero and check that its local API is on.'}</ReadStatus>;
  return index.problem ? <ReadStatus>{index.problem}</ReadStatus> : null;
}

/** The library's three answers, read again together when the papers service says the index changed. */
function useLibrary(store: Store, conn: ReadProps['s']['conn']) {
  const api = readApi(store);
  const index = useLoad<Papers>(conn, 'papers', () => api.papers());
  const answering = !!index.value;
  const collections = useLoad<Collection[]>(conn, answering ? 'collections' : '', () => api.collections());
  const items = useLoad<Paper[]>(conn, answering ? 'items' : '', () => api.items());
  usePapersEvents(store, answering, (type) => { if (type === 'papers.changed') { index.reload(); collections.reload(); items.reload(); } });
  return { index, collections, items };
}

/** Goes to the Library with another address, without a step in the browser's history for each letter of a search. */
function goLibrary(store: Store, q: URLSearchParams, key?: string, replace = true): void {
  const query = q.toString();
  store.go({ view: 'entry', entry: 'library', ...(key ? { rest: encodeURIComponent(key) } : {}), ...(query ? { query } : {}) }, replace);
}

function Flags({ paper, reads }: { paper: Paper; reads: boolean }) {
  // a paper without a note says so by its state
  return <span class="read-flags">{FLAGS.filter((f) => f.key !== 'read' && (reads || f.key === 'pdf' || f.key === 'citekey') && f.has(paper)).map((f) =>
    <span class="pill" key={f.key} data-flag={f.key}>{f.label}</span>)}</span>;
}

function PaperRow({ store, row, reads, query, open }: { store: Store; row: Row; reads: boolean; query: URLSearchParams; open: boolean }) {
  const p = row.paper, read = p.read, venue = press(p), entry = libraryHref(query, p.key);
  const parts = components(read?.core_components), code = webLink(read?.code_url), page = webLink(read?.project_url);
  return <tr tabIndex={-1} data-read-row={p.key} data-state={row.state} onClick={(e) => {
    if (!(e.target as Element).closest('a,button,label') && !getSelection()?.toString()) location.hash = entry;
  }}>
    <td data-cell="Name"><a tabIndex={-1} data-read-row-link="" class="read-paper-name" href={paperLink(p)} title={p.title}>{p.title || p.key}</a>
      <small class="read-author">{[p.authors.join(', '), p.year].filter(Boolean).join(' · ')}</small>
      <Flags paper={p} reads={reads} /></td>
    <td data-cell="Press" title={venue.title}>{venue.name}</td>
    <td data-cell="Year">{p.year}</td>
    {reads && <>
      <td data-cell="Core components">{parts.length > 0 && (open ? <ul class="read-components-all">{parts.map((c, i) => <li key={i}>{c}</li>)}</ul>
        : <div class="read-components" title={parts.join('\n')}><span>{parts.join(' · ')}</span></div>)}</td>
      <td data-cell="AI score">{read ? read.ai_score : ''}</td>
      <td data-cell="Code">{code && <a tabIndex={-1} data-read-row-link="" data-link="code" href={code} target="_blank" rel="noopener noreferrer">Code</a>}
        {page && <a tabIndex={-1} data-read-row-link="" data-link="project" href={page} target="_blank" rel="noopener noreferrer">Page</a>}</td>
    </>}
    <td data-cell="Note">{read ? <a tabIndex={-1} class="pill" data-read-row-link="" data-link="read" href={readHref(read)}>{STATE_WORDS[row.state]}</a> : <span class="pill">{STATE_WORDS[row.state]}</span>}
      <a tabIndex={-1} class="read-row-entry" data-read-open="" href={entry} aria-label={`Open ${p.title}`}>Open entry</a></td>
    <td data-cell="Status"><StatusBox store={store} paper={p} />{ratesLine(p) && <small class="read-author">{ratesLine(p)}</small>}</td>
  </tr>;
}

export default function LibraryView({ store, s, route }: ReadProps) {
  const query = useMemo(() => new URLSearchParams(route.query ?? ''), [route.query]);
  const key = restPath(route.rest) ?? '';
  const { index, collections, items } = useLibrary(store, s.conn);
  const papers = index.value, reads = !!papers?.folder;
  const there = libraryThere(s.projects);
  useEffect(() => { if (there && !(LIBRARY in s.items)) store.want(`items:${LIBRARY}`); }, [there]);
  const lib = useLibraryProject(store), asked = useAsked();
  const projectItems = there ? s.items[LIBRARY] : undefined;
  const rowsAll: Row[] = useMemo(() => (items.value ?? []).map((paper) => {
    const item = readItem(paper.citekey, projectItems ?? []), worktree = readWorktree(paper.citekey, lib.worktrees ?? []);
    return { paper, state: paperState(paper, item, !!worktree, askedKey(paper) in asked), item: item?.item ?? '', worktree };
  }), [items.value, projectItems, lib.worktrees, JSON.stringify(Object.keys(asked))]);
  // what was asked shows by itself once its worktree is there: the tab forgets that it asked
  const shown = rowsAll.filter((r) => r.state !== 'asked' && askedKey(r.paper) in asked && (r.worktree || r.item)).map((r) => askedKey(r.paper)).join(' ');
  useEffect(() => { if (shown) forgetAsked(...shown.split(' ')); }, [shown]);
  const list = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState('');
  useReadList(list, (p, row) => {
    if (!row || p.alt) return false;
    if (p.key === 'c') { setOpened((o) => (o === row.dataset.readRow ? '' : row.dataset.readRow ?? '')); return true; }
    if (p.key === 'ArrowLeft' || p.key === 'ArrowRight') {
      const links = [...row.querySelectorAll<HTMLAnchorElement>('[data-read-row-link]')];
      if (!links.length) return false;
      const at = links.indexOf(document.activeElement as HTMLAnchorElement);
      const next = at < 0 ? (p.key === 'ArrowRight' ? 0 : links.length - 1) : (at + (p.key === 'ArrowRight' ? 1 : links.length - 1)) % links.length;
      links[next]!.focus();
      return true;
    }
    return false;
  });
  useFirstRow(list);

  const failed = index.error && !papers ? index.error : '';
  const known = useMemo(() => new Set((collections.value ?? []).map((c) => c.key)), [collections.value]);
  const asGraph = !key && graphShown('library', query);
  const graph = useMemo(() => (asGraph && collections.value && items.value ? libraryGraph(collections.value, items.value, query) : null), [asGraph, collections.value, items.value, route.query]);
  if (key) return <PaperEntry store={store} row={rowsAll.find((r) => r.paper.key === key)} papers={papers} query={query} keyOf={key}
    reading={!papers && !failed || (!!papers && !items.value && !items.error)} failed={failed || items.error || ''} there={there} lib={lib} reads={reads}
    collections={collections.value ?? []} />;

  const coll = query.get('c') ?? '', state = query.get('state') ?? '', status = query.get('status') ?? '', words = query.get('q') ?? '', flags = query.getAll('flag');
  const sort = query.get('sort') as SortKey | null, desc = query.get('direction') === 'desc';
  const setQuery = (change: (q: URLSearchParams) => void, replace = false) => { const q = new URLSearchParams(query); change(q); goLibrary(store, q, undefined, replace); };
  const inColl = descendants(coll, collections.value ?? []);
  const wanted = FLAGS.filter((f) => flags.includes(f.key) && (reads || f.key === 'pdf' || f.key === 'citekey'));
  let rows = rowsAll.filter((r) => (!coll || (coll === LOOSE ? isLoose(r.paper, known) : r.paper.collections.some((c) => inColl.has(c)))) && (!state || r.state === state) && (!status || r.paper.status === status) &&
    (!words.trim() || paperSearch(r.paper, words)) && wanted.every((f) => f.has(r.paper)));
  if (sort && Object.hasOwn(SORTS, sort)) {
    const by = sortValue[sort], dir = desc ? -1 : 1;
    rows = rows.map((r) => ({ r, v: by(r.paper) })).sort(({ v: x }, { v: y }) => {
      if (x === undefined || x === '') return y === undefined || y === '' ? 0 : 1;
      if (y === undefined || y === '') return -1;
      return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)));
    }).map(({ r }) => r);
  }
  const sortBy = (k: SortKey) => setQuery((q) => { q.set('sort', k); q.set('direction', sort === k && !desc ? 'desc' : 'asc'); });
  const sortButton = (k: SortKey) => <button type="button" class="btn-link" aria-pressed={sort === k} onClick={() => sortBy(k)}>
    {SORTS[k]}{sort === k && <span aria-hidden="true">{desc ? ' ↓' : ' ↑'}</span>}</button>;
  const head = (k: SortKey) => <th scope="col" data-column={k} aria-sort={sort === k ? (desc ? 'descending' : 'ascending') : undefined}>{sortButton(k)}</th>;
  const loose = collections.value ? rowsAll.filter((r) => isLoose(r.paper, known)).length : 0;
  const branches: Branch[] = [...(collections.value ?? []).map((c) => ({ key: c.key, parent: c.parent, name: c.name, count: c.total, title: c.path })),
    ...(loose ? [{ key: LOOSE, parent: '', name: LOOSE_NAME, count: loose, title: 'The papers that lie in no collection' }] : [])];
  const atColl = (k: string) => { const q = new URLSearchParams(query); if (k) q.set('c', k); else q.delete('c'); return libraryHref(q); };
  const marks = rowsAll.some((r) => r.paper.status), has = (s: string) => rowsAll.filter((r) => r.paper.status === s).length;
  const bare = rowsAll.filter((r) => !r.paper.read).length, noPdf = rowsAll.filter((r) => !r.paper.pdf).length;
  const coordinator = there && !lib.coordinator?.terminal ? coordinatorWords(lib.coordinator, 'notes') : '';
  if (asGraph) return <section class="view read-view" aria-label="Library" data-entry="library">
    <ReadHead title="Library"><ViewSwitch store={store} kind="library" route={route} graph /></ReadHead>
    <div class="read-page read-graph-page" ref={list} tabIndex={-1}>
      {failed || collections.error || items.error ? <ReadProblem>{failed || collections.error || items.error}</ReadProblem>
        : !graph ? <ReadStatus>Reading the library…</ReadStatus>
        : <GraphPage store={store} kind="library" top="All papers" find="Search papers and collections" graph={graph} root={coll} query={query} link={atColl}
          words={marks ? { hub: 'Collections', none: 'No read', under: 'Reading', done: 'Read' } : { hub: 'Collections', none: 'Papers' }} />}
    </div>
  </section>;
  return <section class="view read-view" aria-label="Library" data-entry="library">
    <ReadHead title="Library"><ViewSwitch store={store} kind="library" route={route} graph={false} /></ReadHead>
    <div class="scroll read-page read-library-list" ref={list} tabIndex={-1}>
      {failed ? <ReadProblem>{failed}</ReadProblem>
        : !papers ? <ReadStatus>Reading the library…</ReadStatus>
        : <div class="read-layout">
          <ReadTree tree="library" root="All papers" branches={branches} current={coll} total={papers.items} link={atColl} />
          <section class="read-main" aria-label="Papers">
            <IndexWords index={papers} />
            {(collections.error || items.error) && <ReadProblem>{collections.error || items.error}</ReadProblem>}
            {!there && s.projectsListed && <ReadStatus>{NO_LIBRARY}</ReadStatus>}
            {papers.unkeyed.length > 0 && <ReadStatus><span title={papers.unkeyed.join('\n')}>{papers.unkeyed.length === 1 ? '1 read names' : `${papers.unkeyed.length} reads name`} no paper of Zotero</span></ReadStatus>}
            <div class="read-counts"><span data-counts="">{`${rowsAll.length} papers · ${marks ? `${has('reading')} reading · ${has('finished')} read · ` : ''}${bare} without a note · ${noPdf} without a PDF`}{rows.length !== rowsAll.length ? ` · ${rows.length} shown` : ''}</span>
              {coordinator && <span class="cap muted" data-coordinator="none">{coordinator}</span>}</div>
            <div class="read-filters">
              <label class="read-search"><span>Search</span><input class="input" type="search" value={words} aria-label="Search the papers"
                onInput={(e) => { const v = e.currentTarget.value; setQuery((q) => { if (v) q.set('q', v); else q.delete('q'); }, true); }} /></label>
              {marks && <label><span>Status</span><select class="input" aria-label="Status" value={status} onChange={(e) => { const v = e.currentTarget.value; setQuery((q) => { if (v) q.set('status', v); else q.delete('status'); }); }}>
                <option value="">All</option>{Object.entries(STATUS_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
              </select></label>}
              <label><span>Note</span><select class="input" aria-label="Note" value={state} onChange={(e) => { const v = e.currentTarget.value; setQuery((q) => { if (v) q.set('state', v); else q.delete('state'); }); }}>
                <option value="">All</option>{Object.entries(STATE_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
              </select></label>
              <details class="read-filter-flags"><summary>Flags{flags.length ? ` (${flags.length})` : ''}</summary>
                {FLAGS.filter((f) => reads || f.key === 'pdf' || f.key === 'citekey').map((f) => <label key={f.key}><input type="checkbox" checked={flags.includes(f.key)} data-flag={f.key}
                  onChange={(e) => { const on = e.currentTarget.checked; setQuery((q) => { const keep = q.getAll('flag').filter((x) => x !== f.key) as FlagKey[]; q.delete('flag'); for (const x of on ? [...keep, f.key] : keep) q.append('flag', x); }); }} />{f.label}</label>)}
              </details>
            </div>
            {rows.length > 0 && <div class="read-card-sort" role="group" aria-label="Sort the papers">
              {(reads ? (Object.keys(SORTS) as SortKey[]) : (['name', 'press', 'year'] as SortKey[])).map((k) => <span key={k}>{sortButton(k)}</span>)}</div>}
            {!items.value ? (!items.error && <ReadStatus>Reading the papers…</ReadStatus>)
              : !rows.length ? <ReadStatus>{rowsAll.length ? 'No paper matches these filters.' : 'No paper is in the library yet.'}</ReadStatus>
              : <table class="read-table read-paper-table" aria-label="Papers">
                <thead><tr>{head('name')}{head('press')}{head('year')}
                  {reads && <><th scope="col" data-column="components">Core components</th>{head('score')}<th scope="col" data-column="code">Code</th></>}
                  <th scope="col" data-column="state">Note</th>{marks && <th scope="col" data-column="status">Status</th>}</tr></thead>
                <tbody>{rows.map((r) => <PaperRow key={r.paper.key} store={store} row={r} reads={reads} query={query} open={opened === r.paper.key} />)}</tbody>
              </table>}
          </section>
        </div>}
    </div>
  </section>;
}

/** What the note's card says of each state. */
const NOTE_WORDS: Record<PaperState, string> = {
  no_note: 'An agent reads the paper and writes its note. You review it before it is merged.',
  asked: 'Asked from this tab. It shows as Being written once an agent has started.',
  reading: 'An agent is reading the paper and writing its note.',
  review: 'The note is written and waits for your review.',
  sent_back: 'You sent the note back. The agent is working on your comments.',
  empty: 'The note is there, but its Contents holds no text.',
  read: 'The note is written and merged.',
};

/** A paper's note: where it stands, and the line that asks the coordinator for one. While it is being written, waits in
 *  review or was sent back, nothing more is asked: its worktree or its review is linked. */
function NoteCard({ store, row, there, lib }: { store: Store; row: Row; there: boolean; lib: Library }) {
  const paper = row.paper, state = row.state, read = paper.read;
  const [busy, work] = useState(false), [error, fail] = useState(''), lock = useRef(false);
  const ask = async () => {
    if (lock.current || !there) return;
    lock.current = true; work(true); fail('');
    try {
      await readApi(store).tell(LIBRARY, readLine(paper, !!read));
      markAsked(askedKey(paper), paper.title || paper.key);
      store.notify('ok', `The coordinator was asked for a note on ${paper.title || paper.key}.`);
    } catch (e) { fail(notSentWords(noCoordinator(e), problem(e))); }
    finally { lock.current = false; work(false); }
  };
  const open = state === 'reading' || state === 'review' || state === 'sent_back';
  const none = !!lib.coordinator && !lib.coordinator.terminal;
  const can = there && !!paper.pdf && !!paper.citekey && !none;
  // what keeps a note from being asked for, one reason at a time: the one to mend first
  const why = open ? '' : !there ? NO_LIBRARY
    : !paper.pdf ? 'No PDF in Zotero: attach one to have a note written.'
    : !paper.citekey ? 'No citekey in Zotero: a note is named by it. Give the paper one (Better BibTeX) to have a note written.'
    : none ? coordinatorWords(lib.coordinator, 'notes') : '';
  return <section class="entry-note" aria-label="Note" data-state={state}>
    <div class="entry-note-head"><h2>Note</h2><span class="pill" data-paper-state={state}>{STATE_WORDS[state]}</span>
      {read && read.ai_score > 0 && <span class="entry-score">AI score <b>{read.ai_score}</b> of 10</span>}</div>
    <p>{NOTE_WORDS[state]}</p>
    {why && <p class="read-status" role="status" data-coordinator={there && paper.pdf && paper.citekey && none ? 'none' : undefined}>{why}</p>}
    <div class="read-entry-actions">
      {read && <a class="btn btn-secondary btn-sm" data-link="read" href={readHref(read)}>Open note</a>}
      {row.item ? <a class="btn btn-primary btn-sm" data-link="review" href={formatRoute({ view: 'item', project: LIBRARY, item: row.item })}>Open its review</a>
        : row.worktree && <a class="btn btn-secondary btn-sm" data-link="worktree" href={formatRoute({ view: 'worktree', project: LIBRARY, worktree: row.worktree })}>Open its worktree</a>}
      {!open && <button type="button" class="btn btn-secondary btn-sm" data-read="" disabled={!can || busy} onClick={() => void ask()}>
        {state === 'asked' ? 'Ask again' : read ? 'Ask for a new note' : 'Ask for a note'}</button>}
    </div>
    {lib.error && <ReadProblem>{lib.error}</ReadProblem>}
    {error && <ReadProblem>{error}</ReadProblem>}
  </section>;
}

/** The day a paper came into Zotero, in words. */
const day = (at: string): string => (Number.isNaN(Date.parse(at)) ? '' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));

function PaperEntry({ store, row, papers, query, keyOf, reading, failed, there, lib, reads, collections }: {
  store: Store; row?: Row; papers?: Papers; query: URLSearchParams; keyOf: string; reading: boolean; failed: string;
  there: boolean; lib: Library; reads: boolean; collections: readonly Collection[];
}) {
  const p = row?.paper, back = { label: 'Library', href: libraryHref(query) };
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [p?.key]);
  const venue = p && press(p), code = webLink(p?.read?.code_url), project = webLink(p?.read?.project_url);
  const parts = components(p?.read?.core_components);
  const homes = p ? collections.filter((c) => p.collections.includes(c.key)) : [], doi = p ? ownDoi(p) : '';
  return <section class="view read-view" aria-label={p?.title ?? 'Paper'} data-entry="library" data-paper={keyOf}>
    <ReadHead title={p?.citekey || keyOf} back={back} />
    <div class="scroll read-page"><article class="read-entry">
      {failed && <ReadProblem>{failed}</ReadProblem>}
      {!p ? <>
        {papers && <IndexWords index={papers} />}
        {reading ? <ReadStatus>Reading the paper…</ReadStatus> : !failed && <ReadStatus>No paper {keyOf} is in the library's index.</ReadStatus>}
      </> : <>
        <header class="entry-top">
          {(venue?.name || p.year) && <p class="entry-kicker" title={venue?.title}>{[venue?.name, venue?.name.includes(p.year) ? '' : p.year].filter(Boolean).join(' · ')}</p>}
          <h1 ref={heading} tabIndex={-1}>{p.title || p.key}</h1>
          {p.authors.length > 0 && <p class="read-meta">{p.authors.join(', ')}</p>}
          <Flags paper={p} reads={reads} />
          <StatusButtons store={store} paper={p} />
          <div class="read-links">
            <a class="btn btn-primary" data-link="paper" href={paperLink(p)}><Icon n="pdf" />{p.pdf ? 'Open PDF' : 'Show in Zotero'}</a>
            {webLink(p.url) && <a class="btn btn-secondary" data-link="page" href={webLink(p.url)} target="_blank" rel="noopener noreferrer"><Icon n="external" />Paper page</a>}
            {code && <a class="btn btn-secondary" data-link="code" href={code} target="_blank" rel="noopener noreferrer"><Icon n="code" />Code</a>}
            {project && <a class="btn btn-secondary" data-link="project" href={project} target="_blank" rel="noopener noreferrer"><Icon n="external" />Project page</a>}
          </div>
        </header>
        <div class="entry-body">
          <div class="entry-main">
            <NoteCard store={store} row={row!} there={there} lib={lib} />
            {parts.length > 0 && <section class="entry-core"><h2>Core components</h2><ul class="read-core">{parts.map((c, i) => <li key={i}>{c}</li>)}</ul></section>}
          </div>
          <dl class="read-facts">
            {p.rate !== undefined && (['rate', 'interesting_rate'] as const).map((f) => <div key={f}><dt>{RATE_WORDS[f]}</dt><dd><RateBox store={store} paper={p} field={f} /></dd></div>)}
            {homes.length > 0 && <div><dt>{homes.length > 1 ? 'Collections' : 'Collection'}</dt>{homes.map((c) => {
              const q = new URLSearchParams(query); q.set('c', c.key);
              return <dd key={c.key}><a href={libraryHref(q)}>{(c.path || c.name).split('/').join(' / ')}</a></dd>;
            })}</div>}
            {p.arxiv && <div><dt>arXiv</dt><dd><a href={`https://arxiv.org/abs/${encodeURI(p.arxiv)}`} target="_blank" rel="noopener noreferrer">{p.arxiv}</a></dd></div>}
            {doi && <div><dt>DOI</dt><dd><a href={`https://doi.org/${encodeURI(doi)}`} target="_blank" rel="noopener noreferrer">{doi}</a></dd></div>}
            {venue?.title && <div><dt>Venue</dt><dd>{venue.name}<small>{venue.title}</small></dd></div>}
            {p.citekey && <div><dt>Citekey</dt><dd class="entry-key">{p.citekey}</dd></div>}
            {day(p.added) && <div><dt>Added</dt><dd>{day(p.added)}</dd></div>}
          </dl>
        </div>
      </>}
    </article></div>
  </section>;
}
