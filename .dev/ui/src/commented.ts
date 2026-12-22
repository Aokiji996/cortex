// The text master was shown when the comments on an item were sent, kept in this browser, so the
// item's next round is compared with it (src/compare.ts): a note sent back with comments comes again
// with only what changed since marked, not whole. The Send of comments calls `rememberCommented`
// (src/store-decide.ts), for an item never approved; every approval calls `forgetCommented`.
//
// Kept in IndexedDB (`hub-ui-commented`), one record per project and item, the last 200 by when
// they were kept: every tab of this browser reads the same. Where IndexedDB cannot be opened (a
// private window that refuses it, a test outside a browser), the records live in this tab alone.
//
// A paper's PDF, open for comments at any time (state `standing`), is compared with the PDF master
// commented on: the Send of comments on it keeps its bytes (`rememberCommentedPdf`), in a store of
// their own (`pdfs`) that holds the last 6, for a PDF weighs far more than a text.

/** What master was shown of an item when its comments were sent. */
export interface Commented { text: string; hash: string }

interface Kept extends Commented { key: string; project: string; item: string; at: number }

/** How many items' texts are kept; the oldest go first. */
export const KEEP_MOST = 200;
const DB = 'hub-ui-commented', STORE = 'texts', PDFS = 'pdfs';
/** How many PDFs are kept; the oldest go first. */
export const KEEP_PDFS = 6;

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
      const r = indexedDB.open(DB, 2);
      r.onupgradeneeded = () => {
        for (const name of [STORE, PDFS]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: 'key' }).createIndex('at', 'at');
      };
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

/** The PDF master was shown when the comments on a paper's PDF were sent. */
export interface CommentedPdf { bytes: ArrayBuffer; hash: string }

interface KeptPdf extends CommentedPdf { key: string; at: number }

/** The PDFs of this tab when IndexedDB is not there. */
const memoryPdfs = new Map<string, KeptPdf>();

/** Keeps the bytes and hash of the paper's PDF master commented on, as the comments on it are sent. */
export async function rememberCommentedPdf(project: string, item: string, bytes: ArrayBuffer, hash: string): Promise<void> {
  const rec: KeptPdf = { key: keyOf(project, item), bytes, hash, at: Date.now() };
  const d = await db();
  if (!d) {
    memoryPdfs.delete(rec.key);
    memoryPdfs.set(rec.key, rec);
    while (memoryPdfs.size > KEEP_PDFS) memoryPdfs.delete(memoryPdfs.keys().next().value!);
    return;
  }
  try {
    const t = d.transaction(PDFS, 'readwrite'), s = t.objectStore(PDFS);
    s.put(rec);
    const keys = s.index('at').getAllKeys();
    keys.onsuccess = () => {
      const all = keys.result as string[];
      for (const k of all.slice(0, Math.max(0, all.length - KEEP_PDFS))) s.delete(k);
    };
    await done(t);
  } catch { /* nothing kept: the PDF is compared as any other */ }
}

/** The PDF kept at the last Send of comments on a paper's PDF; null when none is kept. */
export async function commentedPdfOf(project: string, item: string): Promise<CommentedPdf | null> {
  const key = keyOf(project, item), d = await db();
  if (!d) { const m = memoryPdfs.get(key); return m ? { bytes: m.bytes, hash: m.hash } : null; }
  try {
    const r = d.transaction(PDFS, 'readonly').objectStore(PDFS).get(key);
    await done(r);
    const m = r.result as KeptPdf | undefined;
    return m && m.bytes instanceof ArrayBuffer && typeof m.hash === 'string' ? { bytes: m.bytes, hash: m.hash } : null;
  } catch {
    return null;
  }
}
