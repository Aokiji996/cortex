// The read views (Library, Math, Candidates, Console, Learn): their entries of the side menu, the frame their views
// stand on, and their rows of the inbox. Each view is loaded on first use as a part of its own (a chunk, as pdf.js is),
// so the page stays small for a visit that shows none of them.
//
// What a view gets: the store (its `api` with the generic request, its `onEvent` listeners), the state, and the entry's
// address (`rest`, `query`). Its list keys go through `useReadList` (read/list.tsx) and read/viewkeys.ts; its rows of
// the inbox through `readRows` (read/rows.ts). The page follows the library project from its start (read/follow.ts).
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { lostPart } from '../parts.ts';
import type { Route } from '../route.ts';
import type { State, Store } from '../store.ts';
import { Icon, type IconName } from '../ui/icons.tsx';
import { Empty, href } from '../ui/parts.tsx';
import { followReadRows } from './follow.ts';
import { readKeySections } from './keys-list.ts';
import { readRows } from './rows.ts';
import { watchViewKeys } from './viewkeys.ts';

export type EntryId = 'library' | 'math' | 'candidates' | 'console' | 'learn';

/** One of the read views' entries: its words and its icon. */
export interface ReadEntryWords { id: EntryId; label: string; icon: IconName; says: string }

/** The entries, in the order of the side menu. */
export const ENTRIES: readonly ReadEntryWords[] = [
  { id: 'library', label: 'Library', icon: 'book', says: 'All the papers show here.' },
  { id: 'math', label: 'Math', icon: 'cube', says: 'All the math chapters show here, in the same structure tree as the papers have.' },
  { id: 'candidates', label: 'Candidates', icon: 'pin', says: 'The papers waiting to enter the library.' },
  { id: 'console', label: 'Console', icon: 'code', says: 'Do some tasks here, such as searching for the papers on a topic in recent years, or checking Gmail for the papers of the authors you subscribe to.' },
  { id: 'learn', label: 'Learn', icon: 'book-open', says: "The topics you learn, level by level: the aim, the outline, every chapter's points, then each chapter's text when you ask for it, with your questions on any line." },
];

export const entryOf = (id: string): ReadEntryWords | undefined => ENTRIES.find((e) => e.id === id);

/** What a read view is given. */
export interface ReadProps { store: Store; s: State; route: Extract<Route, { view: 'entry' }> }
/** A read view's module: its view as the default export. */
export interface ReadModule { default: ComponentType<ReadProps> }

/** How each entry's view is loaded. */
export const VIEWS: Record<EntryId, () => Promise<ReadModule>> = {
  library: () => import('./library.tsx'),
  math: () => import('./math.tsx'),
  candidates: () => import('./candidates.tsx'),
  console: () => import('./console.tsx'),
  learn: () => import('./learn.tsx'),
};

const loaded = new Map<EntryId, ComponentType<ReadProps>>();

/** The read views' part of the page's start: the library project and the Console's rows are followed, and the views'
 *  keys heard. Called once the page is drawn; a second call does nothing. */
export function startRead(store: Store): void {
  followReadRows(store);
  watchViewKeys(store);
}

/** How many rows the read views add to the inbox now. */
export const readRowCount = (s: State): number => (s.listed ? readRows(s).length : 0);

/** One of the entries: its view, loaded on first use; until it comes, or when its part cannot be loaded, words. */
export function ReadEntry({ route, s, store }: ReadProps) {
  const id = route.entry, [View, setView] = useState<ComponentType<ReadProps> | null>(() => loaded.get(id) ?? null), [failed, setFailed] = useState('');
  useEffect(() => { startRead(store); }, [store]);
  useEffect(() => {
    if (loaded.has(id)) { setView(() => loaded.get(id)!); return; }
    let live = true;
    setView(null); setFailed('');
    VIEWS[id]().then((m) => { loaded.set(id, m.default); if (live) setView(() => m.default); },
      (e: unknown) => { lostPart(e); if (live) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [id]);
  const e = entryOf(id)!;
  if (failed) return <section class="view" aria-label={e.label} data-entry={e.id}>
    <div class="titlerow"><div class="crumb"><span>Read</span><span>/</span><b>{e.label}</b></div></div>
    <Empty icon={e.icon} title={e.label} text={e.says}><p class="cap muted entry-stage">This view could not be loaded: {failed}</p></Empty>
  </section>;
  if (!View) return <section class="view" aria-label={e.label} data-entry={id} data-loading=""><p class="cap muted rv-loading" role="status">Loading {e.label}…</p></section>;
  return <View route={route} s={s} store={store} />;
}

/** The read views' entries of the side menu, under their own label. */
export function ReadSide({ s }: { s: State }) {
  const r = s.route;
  return <>
    <span class="eyebrow" data-side="read" style="display:block;margin-top:var(--s-3);padding:8px 8px 4px;color:var(--ink-3)">Read</span>
    {ENTRIES.map((e) => <a key={e.id} class="tree-item side-entry" data-entry={e.id} href={href({ view: 'entry', entry: e.id })}
      aria-current={r.view === 'entry' && r.entry === e.id ? 'true' : undefined} title={e.says}><Icon n={e.icon} /><span class="nm">{e.label}</span></a>)}
  </>;
}

/** The read views' rows of the inbox, in a section of their own; nothing while there is none. */
export function ReadInbox({ s }: { s: State }) {
  const own = s.listed ? readRows(s) : [];
  if (!own.length) return null;
  return <section class="group inbox-sec" data-sec="read" aria-label="From Read">
    <div class="sec-head"><h2 class="eyebrow list-head">From Read · {own.length}</h2><span class="cap muted sec-note">the Console's tasks</span></div>
    <div class="rows">{own.map((r) => <a class="row read-row" key={r.key} data-type="read" data-key={r.key} data-project={r.project} href={r.href}>
      <span class="kind-icon"><Icon n="book" /></span>
      <div class="row-main"><span class="nm">{r.words}</span></div>
      <span class="row-go"><Icon n="arrow" /></span>
    </a>)}</div>
  </section>;
}

/** The read views' part of the list of keys: the keys of the view that is open, under the page's own. */
export function ReadKeys() {
  return <>{readKeySections(location.hash).map((x) => <div key={x.title} class="keys-section" data-section={x.title}>
    <h3 class="eyebrow">{x.title}</h3>
    <dl>{x.rows.map((row) => <div key={row.shown}><dt><kbd>{row.shown}</kbd></dt><dd>{row.what}</dd></div>)}</dl>
  </div>)}</>;
}
