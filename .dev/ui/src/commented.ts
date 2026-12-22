// The text master was shown when the comments on an item were sent, kept in this browser, so the
// item's next round is compared with it (src/compare.ts): a note sent back with comments comes again
// with only what changed since marked, not whole. The Send of comments calls `rememberCommented`
// (src/store-decide.ts), for an item never approved; every approval calls `forgetCommented`.
//
// Kept in IndexedDB (`hub-ui-commented`), one record per project and item, the last 200 by when
// they were kept: every tab of this browser reads the same. Where IndexedDB cannot be opened (a
// private window that refuses it, a test outside a browser), the records live in this tab alone.

/** What master was shown of an item when its comments were sent. */
export interface Commented { text: string; hash: string }

interface Kept extends Commented { key: string; project: string; item: string; at: number }

/** How many items' texts are kept; the oldest go first. */
export const KEEP_MOST = 200;
const DB = 'hub-ui-commented', STORE = 'texts';

const keyOf = (project: string, item: string): string => `${project}\u001f${item}`;

/** The records of this tab when IndexedDB is not there. */
const memory = new Map<string, Kept>();
let opened: Promise<IDBDatabase | null> | null = null;

/** How long the page waits for IndexedDB to open before it keeps the texts in this tab alone: a review never waits on it. */
const OPEN_MS = 1500;

function db(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    const late = setTimeout(() => resolve(null), OPEN_MS);
    const done = (d: IDBDatabase | null) => { clearTimeout(late); resolve(d); };
    try {
      if (typeof indexedDB === 'undefined') { done(null); return; }
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE, { keyPath: 'key' }); s.createIndex('at', 'at'); };
      r.onsuccess = () => done(r.result);
      r.onerror = () => done(null);
      r.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
  return opened;
}

const done = (r: IDBRequest | IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  if ('oncomplete' in r) { r.oncomplete = () => resolve(); r.onerror = () => reject(r.error); r.onabort = () => reject(r.error); }
  else { r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); }
});

/** Drops the oldest records past `KEEP_MOST`. */
function prune(all: Kept[]): string[] {
  return all.length <= KEEP_MOST ? [] : [...all].sort((a, b) => a.at - b.at).slice(0, all.length - KEEP_MOST).map((x) => x.key);
}

/** Keeps the text and hash master was shown when the comments on `item` were sent. */
export async function rememberCommented(project: string, item: string, text: string, hash: string): Promise<void> {
  const rec: Kept = { key: keyOf(project, item), project, item, text, hash, at: Date.now() };
  const d = await db();
  if (!d) {
    memory.set(rec.key, rec);
    for (const k of prune([...memory.values()])) memory.delete(k);
    return;
  }
  try {
    const t = d.transaction(STORE, 'readwrite'), s = t.objectStore(STORE);
    s.put(rec);
    const keys = s.index('at').getAllKeys();
    keys.onsuccess = () => {
      const all = keys.result as string[];
      for (const k of all.slice(0, Math.max(0, all.length - KEEP_MOST))) s.delete(k);      // the index holds them oldest first
    };
    await done(t);
  } catch { /* nothing kept: the next round is compared with the merge base */ }
}

/** The text and hash kept at the last Send of comments on `item`; null when none is kept. */
export async function commentedOf(project: string, item: string): Promise<Commented | null> {
  const key = keyOf(project, item), d = await db();
  if (!d) { const m = memory.get(key); return m ? { text: m.text, hash: m.hash } : null; }
  try {
    const r = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    await done(r);
    const m = r.result as Kept | undefined;
    return m && typeof m.text === 'string' && typeof m.hash === 'string' ? { text: m.text, hash: m.hash } : null;
  } catch {
    return null;
  }
}

/** Drops what was kept of `item`: master approved it. */
export async function forgetCommented(project: string, item: string): Promise<void> {
  const key = keyOf(project, item), d = await db();
  if (!d) { memory.delete(key); return; }
  try {
    const t = d.transaction(STORE, 'readwrite');
    t.objectStore(STORE).delete(key);
    await done(t);
  } catch { /* gone already */ }
}
