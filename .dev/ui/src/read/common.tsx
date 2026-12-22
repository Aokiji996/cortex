// What the read views share: the head of a view, its words, the tree beside its list (the Library's Collections, Math's
// folders, Learn's topics: every branch folded until master unfolds it, kept in this browser, and the branches down to
// what is shown unfolded by themselves), and the way a view reads what it shows and reads it again when the hub's
// stream or the papers service's says it changed. What only the Console and Candidates share stands in work-ui.tsx,
// work-list.tsx and work-data.ts.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ApiFailure } from '../api.ts';
import { compositionKey } from '../keys.ts';
import type { State, Store } from '../store.ts';
import { Icon } from '../ui/icons.tsx';
import { PAPERS_EVENTS, PAPERS_STREAM, problem, ReadApi } from './api.ts';
import { LIBRARY } from './data.ts';
import { branchUnfolded, keepTreeFold, pruneKeptTreeFolds, pruneTreeFolds, readTreeFolds, rootUnfolded, wayTo, type ReadTreeKind } from './tree-folds.ts';

const apis = new WeakMap<Store, ReadApi>();
/** The read views' requests of a store's hub. */
export function readApi(store: Store): ReadApi {
  let a = apis.get(store);
  if (!a) { a = new ReadApi(store.api); apis.set(store, a); }
  return a;
}

export function ReadStatus({ children }: { children: ComponentChildren }) {
  return <p class="read-status cap muted" role="status">{children}</p>;
}
export function ReadProblem({ children }: { children: ComponentChildren }) {
  return <p class="read-problem" role="alert">{children}</p>;
}

/** A view's head: Read / its title (or its entry's title before it, `back`), and what stands beside it. */
export function ReadHead({ title, back, children }: { title: string; back?: { label: string; href: string }; children?: ComponentChildren }) {
  return <div class="titlerow read-head"><div class="crumb">
    <a class="crumb-link" href="#/read">Read</a><span>/</span>
    {back && <><a class="crumb-link" href={back.href}>{back.label}</a><span>/</span></>}
    <b role="heading" aria-level={1} title={title}>{title}</b>
  </div>{children}</div>;
}

/** What a view read: its value (kept while it is read again), or the words of why it could not be read. */
export interface Loaded<T> { value?: T; error?: string; failure?: ApiFailure; reload(): void }

/** Reads `load` once the page is live, again whenever `key` changes, at every `reload`, and when the page is live again
 *  after a break. A later read supersedes an earlier one; a failure keeps the value read before. */
export function useLoad<T>(conn: State['conn'], key: string, load: () => Promise<T>): Loaded<T> {
  const [got, set] = useState<{ key: string; value?: T; error?: string; failure?: ApiFailure }>({ key: '' });
  const seq = useRef(0), loader = useRef(load), again = useRef(() => undefined as void);
  loader.current = load;
  useEffect(() => {
    if (!key || conn !== 'live') return;
    let live = true;
    const read = () => {
      const n = ++seq.current;
      loader.current().then((value) => { if (live && n === seq.current) set({ key, value }); },
        (e: unknown) => {
          if (!live || n !== seq.current) return;
          set((old) => ({ key, ...(old.key === key && old.value !== undefined ? { value: old.value } : {}), error: problem(e), ...(e instanceof ApiFailure ? { failure: e } : {}) }));
        });
    };
    again.current = read;
    read();
    return () => { live = false; again.current = () => undefined; };
  }, [key, conn]);
  const mine = got.key === key ? got : { key };
  return { ...(mine.value !== undefined ? { value: mine.value } : {}), ...(mine.error ? { error: mine.error } : {}),
    ...(mine.failure ? { failure: mine.failure } : {}), reload: () => again.current() };
}

/** Calls `fn` at each event of the hub's stream named `type` whose data `match` takes. */
export function useEngineEvent(store: Store, type: string, match: (data: unknown) => boolean, fn: () => void): void {
  const now = useRef({ match, fn });
  now.current = { match, fn };
  useEffect(() => store.onEvent(type, (d) => { if (now.current.match(d)) now.current.fn(); }), [store, type]);
}

/** An event of the hub's stream that names the library project. */
export const ofLibrary = (d: unknown): boolean => (d as { project?: unknown } | null)?.project === 'library';

/** Reads again when the library project's merged docs may have changed: a merge changes its items (`items.changed`),
 *  and a worktree ends with it (`worktrees.changed`). */
export function useDocsChanged(store: Store, fn: () => void): void {
  useEngineEvent(store, 'items.changed', ofLibrary, fn);
  useEngineEvent(store, 'worktrees.changed', ofLibrary, fn);
  useEngineEvent(store, 'projects.changed', () => true, fn);
}

// ---- the papers service's stream: one for every view that follows it ----
type Hear = (type: string, data: unknown) => void;
const followers = new Map<Store, { stop: () => void; fns: Set<Hear> }>();
/** How long a tab is hidden before it lets the papers service's stream go. */
const HIDDEN_PAPERS_MS = 5_000;

/** The papers service's stream while the tab is seen. A browser holds six connections to one address and every tab's own
 *  stream takes one, so a tab nobody sees lets this second one go; shown again, it opens it and says that the papers and
 *  the jobs may have changed. Answers how to stop. */
function followPapers(store: Store, tell: Hear): () => void {
  let stop: (() => void) | null = null, late = 0, missed = false;
  const look = () => {
    window.clearTimeout(late);
    if (document.visibilityState === 'hidden') { late = window.setTimeout(() => { stop?.(); stop = null; missed = true; }, stop ? HIDDEN_PAPERS_MS : 0); return; }
    stop ??= readApi(store).events(PAPERS_STREAM, tell, PAPERS_EVENTS);
    if (missed) { missed = false; tell('papers.changed', {}); tell('job.changed', { project: LIBRARY }); }
  };
  document.addEventListener('visibilitychange', look);
  look();
  return () => { document.removeEventListener('visibilitychange', look); window.clearTimeout(late); stop?.(); };
}

/** Follows the papers service's stream (through the hub) while `on`; `fn` hears its events. The stream is opened
 *  once for every view of a store and closed when the last one leaves. */
export function usePapersEvents(store: Store, on: boolean, fn: Hear): void {
  const now = useRef(fn);
  now.current = fn;
  useEffect(() => {
    if (!on) return;
    let f = followers.get(store);
    if (!f) {
      const fns = new Set<Hear>();
      const stop = followPapers(store, (type, data) => { for (const g of fns) { try { g(type, data); } catch { /* a view's own */ } } });
      f = { stop, fns };
      followers.set(store, f);
    }
    const mine: Hear = (type, data) => now.current(type, data);
    f.fns.add(mine);
    return () => {
      const g = followers.get(store);
      if (!g) return;
      g.fns.delete(mine);
      if (!g.fns.size) { g.stop(); followers.delete(store); }
    };
  }, [store, on]);
}

/** Whether the window is narrower than `width` pixels, followed as it changes. */
export function useNarrow(width: number): boolean {
  const at = `(width < ${width}px)`;
  const [narrow, set] = useState(() => { try { return matchMedia(at).matches; } catch { return false; } });
  useLayoutEffect(() => {
    let q: MediaQueryList;
    try { q = matchMedia(at); } catch { return; }
    const change = () => set(q.matches);
    change();
    q.addEventListener('change', change);
    return () => q.removeEventListener('change', change);
  }, [at]);
  return narrow;
}

// ---- the tree beside a list ----
/** A branch of the tree: its key ('' is the root), its parent's key, its name, what it counts, and words for its title. */
export interface Branch { key: string; parent: string; name: string; count: number | string; title?: string; planned?: boolean }

const childrenOf = <T extends { parent: string }>(branches: readonly T[]): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const b of branches) out.set(b.parent, [...(out.get(b.parent) ?? []), b]);
  return out;
};

const TREE_LABEL: Record<ReadTreeKind, string> = { library: 'Collections', math: 'Folders', learn: 'Topics' };

const NONE_SHUT: ReadonlySet<string> = new Set();

/** The tree beside a list: the root (`root`, with `total`), then its branches, each a link (`link`), folded with its
 *  chevron, ← and →. Every branch stands folded until master unfolds it, and what he unfolded or folded again is kept in
 *  this browser (read/tree-folds.ts); the branches down to the one shown (`current`) are unfolded by the tree itself
 *  and stay unfolded afterwards, kept as the ones he unfolded; one of them master folds stays folded until he goes to
 *  another place. ↑ ↓ move among its links. A
 *  folded branch that holds the one shown is marked. `control`: what stands after a branch's link. On a narrow window the tree is a button that opens it. */
export function ReadTree({ tree, root, branches, current, total, link, control, before }: {
  tree: ReadTreeKind; root: string; branches: readonly Branch[]; current: string; total: number | string; link(key: string): string;
  control?(b: Branch): ComponentChildren; before?: ComponentChildren;
}) {
  const [kept, setKept] = useState(() => readTreeFolds(tree));
  /** The branches on the way to `at` that master folded since he came there; they hold for that place alone. */
  const [shut, setShut] = useState<{ at: string; keys: ReadonlySet<string> }>({ at: current, keys: NONE_SHUT });
  const [open, setOpen] = useState(false);
  const keys = JSON.stringify(branches.map((b) => b.key));
  useEffect(() => {
    if (!branches.length) return;
    const there = new Set<string>(JSON.parse(keys) as string[]);
    pruneKeptTreeFolds(tree, there);
    setKept((k) => { const left = pruneTreeFolds(k.open, there); return left === k.open ? k : { open: left, rootShut: k.rootShut }; });
  }, [tree, keys]);
  const label = TREE_LABEL[tree], children = childrenOf(branches), byKey = new Map(branches.map((b) => [b.key, b]));
  const selected = current ? byKey.get(current) : undefined;
  const way = wayTo(selected ? current : '', (k) => byKey.get(k)?.parent), shutHere = shut.at === current ? shut.keys : NONE_SHUT;
  const unfolded = (key: string): boolean => (key === '' ? rootUnfolded(kept.rootShut) : branchUnfolded(kept.open.has(key), way.has(key), shutHere.has(key)));
  // a branch the place shown unfolded stays unfolded when master goes on: it is kept as one he unfolded himself
  const wayKept = JSON.stringify([...way].filter((k) => !shutHere.has(k)));
  useEffect(() => {
    const on = JSON.parse(wayKept) as string[];
    if (!on.length) return;
    for (const k of on) keepTreeFold(tree, k, true);
    setKept((k) => (on.every((x) => k.open.has(x)) ? k : { open: new Set([...k.open, ...on]), rootShut: k.rootShut }));
  }, [tree, wayKept]);
  let holder: string | undefined;
  if (selected) for (let k = selected.parent, seen = new Set<string>(); k && !seen.has(k); k = byKey.get(k)?.parent ?? '') { seen.add(k); if (!unfolded(k)) holder = k; }
  const row = (b: Branch, depth: number) => {
    const nested = children.get(b.key), shut = !unfolded(b.key);
    const fold = () => {
      // unfolded, it is folded: kept unfolded no longer, and on the way to what is shown it stays folded for this place
      setKept((k) => {
        if (b.key === '') return { open: k.open, rootShut: !shut };
        const next = new Set(k.open);
        if (shut) next.add(b.key); else next.delete(b.key);
        return { open: next, rootShut: k.rootShut };
      });
      keepTreeFold(tree, b.key, shut);
      if (b.key !== '') {
        const now = new Set(shutHere);
        if (shut) now.delete(b.key); else if (way.has(b.key)) now.add(b.key);
        setShut({ at: current, keys: now });
      }
    };
    return <li key={b.key || '/'} style={`--depth:${depth}`}>
      <div class="read-tree-row" data-planned={b.planned ? '' : undefined} style={`--depth:${depth}`}>
        {nested?.length ? <button type="button" class="icon-btn" aria-label={`${shut ? 'Unfold' : 'Fold'} ${b.name}`} aria-expanded={!shut} onClick={fold}><Icon n="chev" cls="chev" /></button> : <span />}
        <a class="tree-item" href={link(b.key)} aria-current={b.key === current ? 'page' : undefined} data-branch={b.key}
          data-holds-current={b.key === holder ? '' : undefined} title={b.key === holder ? `Holds ${selected!.name}` : b.title}
          onClick={(e) => { if (open && !e.ctrlKey && !e.metaKey) setOpen(false); }}
          onKeyDown={(e) => { if (nested?.length && ((e.key === 'ArrowLeft' && !shut) || (e.key === 'ArrowRight' && shut))) { e.preventDefault(); e.stopPropagation(); fold(); } }}>
          <span>{b.name}</span><small>{b.count}</small></a>
        {control?.(b) ?? <span />}
      </div>
      {nested?.length && !shut ? <ul>{nested.map((n) => row(n, depth + 1))}</ul> : null}
    </li>;
  };
  return <aside class="read-tree" data-tree={tree} data-open={open ? '' : undefined}
    onKeyDown={(e) => { if (open && e.key === 'Escape' && !compositionKey(e)) { e.preventDefault(); e.stopPropagation(); setOpen(false); } }}>
    <button type="button" class="btn btn-secondary btn-sm read-tree-toggle" aria-expanded={open} onClick={() => setOpen(!open)}><Icon n="menu" />{label}</button>
    {before}
    <nav aria-label={label} onKeyDown={(e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>('a.tree-item')], at = links.indexOf(document.activeElement as HTMLAnchorElement);
      if (at < 0) return;
      e.preventDefault(); e.stopPropagation();
      links[Math.max(0, Math.min(links.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    }}><ul>{row({ key: '', parent: '', name: root, count: total }, 0)}</ul></nav>
  </aside>;
}
