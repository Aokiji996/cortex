// What master was writing and has not sent yet: an answer to a question, the comments and rejects on
// an item (until master's Send carries them), the comment a tab is writing (src/composing.ts).
// Kept in this browser, so a reload or a crash of the tab loses none of it. It stays until it is
// sent or dropped; the hub holds none of it, and nothing here is sent anywhere.
const KEY = 'hub-ui-drafts';
/** How many are kept: the oldest go first, so what was forgotten long ago does not fill the browser's storage. */
export const KEPT_MAX = 60;

export interface Kept { at: number; v: unknown }
export type KeptMap = Record<string, Kept>;

/** The key of an answer being written to a question. */
export const answerKey = (id: number): string => `q:${id}`;
/** The key of the unsent comments on an item. */
export const itemDraftKey = (project: string, item: string): string => `${project}\u001f${item}`;
/** The items of a project that hold something under `itemDraftKey`, as a map of kept things lists them. */
export function itemsKept(all: KeptMap, project: string): string[] {
  const head = `${project}\u001f`;
  return Object.keys(all).filter((k) => k.startsWith(head)).map((k) => k.slice(head.length));
}

/** What the storage holds, read defensively: anything that is not a map of kept things is nothing. */
export function parseDrafts(text: string | null): KeptMap {
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: KeptMap = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const e = x as Partial<Kept> | null;
      if (e && typeof e === 'object' && typeof e.at === 'number' && e.v !== undefined && e.v !== null) out[k] = { at: e.at, v: e.v };
    }
    return out;
  } catch {
    return {};
  }
}

/** The map with one thing kept under its key, or taken out (`v` null). Beyond the limit the oldest go. */
export function withDraft(all: KeptMap, key: string, v: unknown, now: number): KeptMap {
  const next: KeptMap = { ...all };
  if (v === null || v === undefined) delete next[key]; else next[key] = { at: now, v };
  const keys = Object.keys(next);
  if (keys.length > KEPT_MAX) for (const k of keys.sort((a, b) => next[a]!.at - next[b]!.at).slice(0, keys.length - KEPT_MAX)) delete next[k];
  return next;
}

export const drafts = {
  /** The storage key, for a `storage` event of another tab. */
  KEY,
  read<T>(key: string): T | null {
    try { return (parseDrafts(localStorage.getItem(KEY))[key]?.v as T | undefined) ?? null; } catch { return null; }
  },
  write(key: string, v: unknown): void {
    try { localStorage.setItem(KEY, JSON.stringify(withDraft(parseDrafts(localStorage.getItem(KEY)), key, v, Date.now()))); } catch { /* nothing is kept */ }
  },
  /** Everything kept. */
  all(): KeptMap {
    try { return parseDrafts(localStorage.getItem(KEY)); } catch { return {}; }
  },
};
