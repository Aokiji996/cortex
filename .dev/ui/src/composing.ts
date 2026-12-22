// The comment a tab is writing (47), kept in this browser per tab, so two tabs on one file each keep
// their own words, a reload keeps them, and a tab closed with words in its box leaves them for the
// next tab that opens the file. Ported from the old page's drafts.ts (`oneCard`, `newSlot`,
// `takeable`, `held`).
//
// | Where | Holds |
// |---|---|
// | the browser's drafts (`src/drafts.ts`), under `compose:<project>␟<item>#<tab>` | the words, the passage, the kind |
// | the tab's own storage (`hub-ui-tab`) | the tab's name, kept through a reload |
// | the tab's own storage (`hub-ui-writing`) | the files this tab writes on, to know when another tab took its words |
// | a Web Lock `hub-ui-tab:<name>`, held while the tab is open | which tabs are open: a slot of a tab that holds none is free to take |
//
// A tab made from another (Duplicate tab) starts with that tab's name while the other still holds
// its lock: it takes a new name and none of the other's words.
import { drafts, type KeptMap } from './drafts.ts';
import type { Anchor } from './types.ts';

/** What a tab writes on a file: the place, its words, its kind; `edit` names the unsent comment being changed. */
export interface Writing { anchor: Anchor | null; quote: string; text: string; kind?: 'explain'; edit?: string; at?: number }

const TAB = 'hub-ui-tab', MINE = 'hub-ui-writing', LOCK = 'hub-ui-tab:';
const HEAD = 'compose:';

/** The key of a tab's words on a file. */
export const slotKey = (project: string, item: string, tab: string): string => `${HEAD}${project}\u001f${item}#${tab}`;
/** The file part of a slot's key. */
const fileOf = (project: string, item: string): string => `${HEAD}${project}\u001f${item}#`;

/** A name for a new tab, never given twice. */
export const newName = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** The slots kept on a file, newest first, with the tab each is of. */
export function slotsOf(all: KeptMap, project: string, item: string): { key: string; tab: string; at: number }[] {
  const head = fileOf(project, item);
  return Object.keys(all).filter((k) => k.startsWith(head)).map((k) => ({ key: k, tab: k.slice(head.length), at: all[k]!.at })).sort((a, b) => b.at - a.at);
}

/** The slot a tab takes when it has none of its own on the file: the newest of a tab that is not open. */
export function takeable(all: KeptMap, project: string, item: string, open: ReadonlySet<string>, mine: string): string | null {
  return slotsOf(all, project, item).find((s) => s.tab !== mine && !open.has(s.tab))?.key ?? null;
}

/** What the storage holds as a tab's words, read defensively. */
export function readWriting(v: unknown): Writing | null {
  const w = v as Partial<Writing> | null;
  if (!w || typeof w !== 'object' || typeof w.text !== 'string') return null;
  const out: Writing = { anchor: (w.anchor ?? null) as Anchor | null, quote: typeof w.quote === 'string' ? w.quote : '', text: w.text };
  if (w.kind === 'explain') out.kind = 'explain';
  if (typeof w.edit === 'string') out.edit = w.edit;
  return out;
}

// ---- this tab ----
type Locks = { request(name: string, opts: { ifAvailable?: boolean }, run: (l: unknown) => Promise<void> | undefined): Promise<unknown>; query(): Promise<{ held?: { name?: string }[] }> };
const locks = (): Locks | null => { try { return (navigator as unknown as { locks?: Locks }).locks ?? null; } catch { return null; } };

let name = '';
/** The start of this tab, once `startTab` was called: what is taken waits for it. */
let started: Promise<void> = Promise.resolve();

function session<T>(key: string, fallback: T): T {
  try { const v = sessionStorage.getItem(key); return v === null ? fallback : JSON.parse(v) as T; } catch { return fallback; }
}
function keepSession(key: string, v: unknown): void { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* the tab keeps nothing */ } }

/** Holds the lock of `n` for the page's life; false when another open tab holds it. */
function hold(l: Locks, n: string): Promise<boolean> {
  return new Promise((done) => {
    l.request(LOCK + n, { ifAvailable: true }, (lock) => {
      if (lock === null) { done(false); return undefined; }
      done(true);
      return new Promise<void>(() => { /* held until the page goes */ });
    }).catch(() => done(false));
  });
}

/** This tab's name; made at the start (`startTab`). */
export const tabName = (): string => name || (name = session<string>(TAB, '') || newName());

/** At the page's start: the tab's name, kept through a reload, and its lock. A copy of an open tab takes a new name and
 *  none of its words. */
export function startTab(): Promise<void> {
  started = start();
  return started;
}

async function start(): Promise<void> {
  let n = session<string>(TAB, '');
  const l = locks();
  if (n && l && !(await hold(l, n))) { n = ''; keepSession(MINE, {}); }      // another open tab is this name: this is its copy
  if (!n) { n = newName(); if (l) void hold(l, n); }
  name = n;
  keepSession(TAB, n);
}

/** The tabs of this page open now in this browser, by their names; null when the browser cannot tell. */
async function openTabs(): Promise<Set<string> | null> {
  const l = locks();
  if (!l) return null;
  try {
    const q = await l.query();
    return new Set((q.held ?? []).map((x) => x.name ?? '').filter((x) => x.startsWith(LOCK)).map((x) => x.slice(LOCK.length)));
  } catch { return null; }
}

const mineOf = (): Record<string, true> => session<Record<string, true>>(MINE, {});

/** Keeps what this tab writes on a file; null drops it (added, cancelled). */
export function keepWriting(project: string, item: string, w: Writing | null): void {
  const key = slotKey(project, item, tabName()), mine = mineOf(), file = `${project}\u001f${item}`;
  drafts.write(key, w);
  if (w) mine[file] = true; else delete mine[file];
  keepSession(MINE, mine);
}

/** What this tab writes on a file, as it opens: its own words, or the newest a closed tab left there (taken now).
 *  `taken`: this tab was writing there and another tab took the words while this tab was away. */
export async function takeWriting(project: string, item: string): Promise<{ w: Writing | null; taken: boolean }> {
  await started;
  const all = drafts.all(), own = slotKey(project, item, tabName()), file = `${project}\u001f${item}`;
  const mine = readWriting(all[own]?.v);
  if (mine) return { w: mine, taken: false };
  const had = !!mineOf()[file];
  const open = await openTabs();
  const free = open ? takeable(drafts.all(), project, item, open, tabName()) : null;
  if (free) {
    const w = readWriting(drafts.all()[free]?.v);
    drafts.write(free, null);
    if (w) { keepWriting(project, item, w); return { w, taken: false }; }
  }
  if (had) { const m = mineOf(); delete m[file]; keepSession(MINE, m); }
  return { w: null, taken: had };
}

/** The files this tab writes on and keeps words for, other than `except`: for the top bar's "Your words on …". */
export function writingElsewhere(except: string): { project: string; item: string }[] {
  const all = drafts.all(), out: { project: string; item: string }[] = [];
  for (const file of Object.keys(mineOf())) {
    if (file === except) continue;
    const at = file.indexOf('\u001f');
    const project = file.slice(0, at), item = file.slice(at + 1);
    if (all[slotKey(project, item, tabName())]) out.push({ project, item });
  }
  return out;
}
