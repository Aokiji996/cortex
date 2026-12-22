// A review closes only what it opened. Preact runs the close of a review that is gone after the paint, and the next
// review may have opened its own item before that: the late close must leave it open and its read must land.
// A look at the file of the review before (is it still what was read?) that answers after master moved on never
// brings that file back over the one now shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// the few parts of a browser the store touches, before it is loaded
const kept = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  location: { hash: '' },
  history: { replaceState() {} },
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  document: { visibilityState: 'visible', body: { dataset: {} }, addEventListener() {}, baseURI: 'http://hub.test/' },
});
const { Api } = await import('../../src/api.ts');
const { Store } = await import('../../src/store.ts');
type Served = import('../../src/api.ts').Served;
type Item = import('../../src/types.ts').Item;

const T1 = 'add-head:openspec/changes/add-head/tasks.md', OTHER = 'add-head:openspec/changes/add-head/design.md';
const row = (item: string): Item => ({ project: 'atlas', worktree: 'add-head', item, kind: 'markdown', state: 'needs_review', by: 'cx', base: '', at: '2026-12-08T10:00:00Z', hash: 'h', comments: null });

/** Answers every file at once, with its name as its text. */
class Files extends Api {
  constructor() { super('http://hub.test/'); }
  override async fileBytes(_p: string, item: string): Promise<Served> {
    return { bytes: new TextEncoder().encode(`# ${item}\n`).buffer as ArrayBuffer, hash: `h-${item}`, type: 'text/plain', stale: false, base: '' };
  }
  override async diff(): Promise<string> { return ''; }
  /** The hash of a file as it is now; held back while `hold` is set, until `release()`. */
  hold = false;
  private waiting: (() => void)[] = [];
  release(): void { this.hold = false; for (const go of this.waiting.splice(0)) go(); }
  override async fileHash(_p: string, item: string): Promise<string> {
    if (this.hold) await new Promise<void>((go) => { this.waiting.push(go); });
    return `h-${item}`;
  }
}

const store = () => {
  const s = new Store(new Files());
  s.set({ items: { atlas: [row(T1), row(OTHER)] } });
  return s;
};

test('the late close of a review that is gone leaves the next review\'s item open, and its read lands', async () => {
  const s = store(), first = {}, next = {};
  await s.openItem('atlas', T1, false, first);
  assert.equal(s.state.open?.status, 'ready');
  const reading = s.openItem('atlas', OTHER, false, next);      // the next review opens before the first one's close runs
  s.closeItem(first);
  await reading;
  assert.equal(s.state.open?.item, OTHER);
  assert.equal(s.state.open?.status, 'ready', 'shown, not stuck on "Reading…"');
});

test('a review that is shown again of the same item is not closed by the close of the one before', async () => {
  const s = store(), before = {}, again = {};
  await s.openItem('atlas', T1, false, before);
  const reading = s.openItem('atlas', T1, false, again);
  s.closeItem(before);
  await reading;
  assert.equal(s.state.open?.status, 'ready');
});

test('a review closes what it opened, and a reload keeps it its own', async () => {
  const s = store(), mine = {};
  await s.openItem('atlas', T1, false, mine);
  await s.openItem('atlas', T1, true);                          // master pressed Reload, or the file changed
  s.closeItem(mine);
  assert.equal(s.state.open, null);
});

test('a look at the file of the review before, answered after master moved on, leaves the item now shown', async () => {
  const api = new Files(), s = new Store(api), mine = {};
  s.set({ items: { atlas: [row(T1), row(OTHER)] } });
  await s.openItem('atlas', T1, false, mine);
  // master approved tasks.md: the lists name its new base, and the page asks whether the file is still what was read
  s.set({ items: { atlas: [{ ...row(T1), state: 'approved', base: `h-${T1}` }, row(OTHER)] } });
  api.hold = true;
  const looking = s.checkOpen();
  // before the hub answers the page moves on: the same review closes tasks.md and opens the next item
  s.closeItem(mine);
  await s.openItem('atlas', OTHER, false, mine);
  assert.equal(s.state.open?.item, OTHER);
  api.release();
  await looking;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.state.open?.item, OTHER, 'the earlier item is not read back over it');
  assert.equal(s.state.open?.status, 'ready', 'shown, not stuck on "Reading…"');
});
