// What master last read of each chapter, kept in this browser (IndexedDB `cortex-ui-learn-readings`):
// the chapter's text as it was shown, for the last 200 chapters read, so the next reading marks what changed since. A
// browser that keeps nothing still shows the chapters, with nothing marked.
const LIMIT = 200;
const DB = 'cortex-ui-learn-readings';
const TABLE = 'chapters';
const READ_TIMEOUT = 500;

/** How many readings are past the limit when `count` are kept. */
export const readingOverflow = (count: number): number => Math.max(0, count - LIMIT);

let opened: Promise<IDBDatabase | null> | undefined;
function database(): Promise<IDBDatabase | null> {
  return opened ??= new Promise<IDBDatabase | null>((done) => {
    if (typeof indexedDB === 'undefined') { done(null); return; }
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore(TABLE).createIndex('seen', 'seen'); };
    open.onsuccess = () => done(open.result);
    open.onerror = open.onblocked = () => done(null);
  }).catch(() => null);
}

const keyOf = (vault: string, path: string) => [vault, path];

async function kept(vault: string, path: string): Promise<string | null> {
  try {
    const db = await database();
    if (!db) return null;
    return await new Promise<string | null>((done) => {
      const get = db.transaction(TABLE).objectStore(TABLE).get(keyOf(vault, path));
      get.onsuccess = () => done((get.result as { text?: string } | undefined)?.text ?? null);
      get.onerror = () => done(null);
    });
  } catch { return null; }
}

/** The text of the chapter as master last read it in this browser; null when none is kept (or the browser is slow). */
export async function lastReading(vault: string, path: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([kept(vault, path), new Promise<null>((done) => { timer = setTimeout(() => done(null), READ_TIMEOUT); })]);
  } finally { clearTimeout(timer); }
}

/** Keeps the text of the chapter as it is shown now; the oldest readings past 200 are dropped. */
export async function keepReading(vault: string, path: string, text: string): Promise<void> {
  try {
    const db = await database();
    if (!db) return;
    await new Promise<void>((done) => {
      const tx = db.transaction(TABLE, 'readwrite'), table = tx.objectStore(TABLE), seen = table.index('seen');
      tx.oncomplete = tx.onabort = tx.onerror = () => done();
      const newest = seen.openKeyCursor(null, 'prev');
      newest.onsuccess = () => {
        const stamp = Math.max(Date.now(), Number(newest.result?.key ?? 0) + 1);
        table.put({ text, seen: stamp }, keyOf(vault, path));
        const count = table.count();
        count.onsuccess = () => {
          let excess = readingOverflow(count.result);
          if (!excess) return;
          const oldest = seen.openKeyCursor();
          oldest.onsuccess = () => {
            const c = oldest.result;
            if (!c || !excess) return;
            table.delete(c.primaryKey);
            excess--;
            if (excess) c.continue();
          };
        };
      };
    });
  } catch { /* reading works when nothing can be kept */ }
}
