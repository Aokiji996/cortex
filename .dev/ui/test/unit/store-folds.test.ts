// The folds of a tree as the store keeps them (R3-10): every folder folded until master unfolds it; what he
// unfolded stays unfolded and what he folded again stays folded, kept in this browser across a reload; the folders
// down to the place shown are unfolded by the tree itself and stay unfolded afterwards, kept as the ones master
// unfolded; one of them master folded stays folded until he goes to another place. Each tree of a project (the merged
// docs, each worktree) keeps its own folds, and so does its own row.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

// the few parts of a browser the store touches, before it is loaded
const kept = new Map<string, string>();
const location = { hash: '' };
Object.assign(globalThis, {
  window: globalThis,
  location,
  history: { replaceState() {} },
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  document: { visibilityState: 'visible', body: { dataset: {} }, addEventListener() {}, baseURI: 'http://hub.test/' },
});
const { Api } = await import('../../src/api.ts');
const { Store } = await import('../../src/store.ts');
const { docName, docPathOf, worktreeOf } = await import('../../src/names.ts');
const { dirUnfolded, foldKey, wayTo } = await import('../../src/tree.ts');
type Store = InstanceType<typeof Store>;

/** A fake hub that knows no project: nothing is read. */
class Quiet extends Api {
  constructor() { super('http://hub.test/'); }
  override async projects(): Promise<never[]> { return []; }
  override async inbox(): Promise<never[]> { return []; }
}

const WT = 'add-head';
/** A file of the worktree's `openspec` folder, by the page's name of it. */
const doc = (path: string): string => docName(WT, path);
/** A page loaded at an address, with what this browser keeps. */
const load = (hash = ''): Store => { location.hash = hash; return new Store(new Quiet()); };
/** The tree of `demo` the place shown lies in (its worktree, '' for the merged docs; null for a place of no tree), and
 *  the folders of that tree on the way to it, as src/ui/tree.tsx asks. */
const place = (s: Store): { worktree: string | null; way: Set<string> } => {
  const r = s.state.route;
  if (r.view === 'item' && r.project === 'demo') return { worktree: worktreeOf(r.item), way: wayTo({ doc: docPathOf(r.item) }) };
  if (r.view === 'grid' && r.project === 'demo') return { worktree: r.worktree, way: wayTo({ grid: r.folder }) };
  if (r.view === 'worktree' && r.project === 'demo') return { worktree: r.worktree, way: new Set() };
  return { worktree: null, way: new Set() };
};
/** Whether the tree draws a row of `demo` unfolded: a folder of one tree, or with no path the tree's own row. */
const unfolded = (s: Store, path: string, worktree = WT): boolean => {
  const at = place(s), k = foldKey('demo', worktree, path);
  return dirUnfolded(!!s.state.dirs[k], at.worktree === worktree && (path === '' || at.way.has(path)), !!s.state.shut[k]);
};
const press = (s: Store, path: string, worktree = WT): void => s.toggleFolder('demo', worktree, path, unfolded(s, path, worktree));
/** What the tree does once it drew the place shown (src/ui/tree.tsx): the tree's own row and the folders on the way
 *  to it are kept unfolded. */
const shown = (s: Store): Store => {
  const at = place(s);
  if (at.worktree !== null) { s.keepWay('demo', at.worktree, ['']); if (at.way.size) s.keepWay('demo', at.worktree, [...at.way]); }
  return s;
};
const go = (s: Store, r: Parameters<Store['go']>[0]): void => { s.go(r); shown(s); };
const keptPrefs = (): Record<string, unknown> => JSON.parse(kept.get('hub-ui') ?? '{}') as Record<string, unknown>;
const keys = (worktree: string, ...paths: string[]): Record<string, true> => Object.fromEntries(paths.map((p) => [foldKey('demo', worktree, p), true as const]));

beforeEach(() => { kept.clear(); location.hash = ''; });

test('the default: every folder is folded, and every tree\'s own row, in a browser that keeps nothing and in one that kept folded folders before', () => {
  const s = load('#/p/demo');
  for (const p of ['', 'specs', 'changes', 'changes/add-head', 'paper']) for (const wt of [WT, '']) assert.equal(unfolded(s, p, wt), false, `${wt}:${p}`);
  kept.set('hub-ui', JSON.stringify({ theme: 'light', open: { demo: true }, folded: { [foldKey('demo', WT, 'paper')]: true } }));
  const old = load('#/p/demo');
  for (const p of ['', 'specs', 'changes', 'changes/add-head', 'paper']) assert.equal(unfolded(old, p), false, `${p}: the old record unfolds nothing`);
  assert.deepEqual(old.state.dirs, {});
});

test('what master unfolded stays unfolded and what he folded again stays folded, across a reload', () => {
  const s = load('#/p/demo');
  press(s, 'changes');
  press(s, 'changes/add-head');
  press(s, 'paper');
  assert.deepEqual(['changes', 'changes/add-head', 'paper', 'specs'].map((p) => unfolded(s, p)), [true, true, true, false]);
  assert.deepEqual(keptPrefs().dirs, keys(WT, 'changes', 'changes/add-head', 'paper'));
  press(s, 'paper');                                       // folded again
  assert.equal(unfolded(s, 'paper'), false);
  const again = load('#/p/demo');                          // the page is loaded anew
  assert.deepEqual(['changes', 'changes/add-head', 'paper', 'specs'].map((p) => unfolded(again, p)), [true, true, false, false]);
  assert.equal('folded' in keptPrefs(), false, 'no record of folded folders is kept');
  // another project's folder of the same name is its own
  assert.equal(dirUnfolded(!!again.state.dirs[foldKey('kiln', WT, 'changes')], false, false), false);
});

test('each tree of a project keeps its own folds: the same folder of the merged docs and of two worktrees, and each tree\'s own row', () => {
  const s = load('#/p/demo');
  press(s, 'specs');                                       // the worktree's specs/
  assert.deepEqual([unfolded(s, 'specs', WT), unfolded(s, 'specs', ''), unfolded(s, 'specs', 'add-tail')], [true, false, false]);
  press(s, 'specs', '');                                   // the merged docs' specs/
  press(s, 'specs', WT);
  assert.deepEqual([unfolded(s, 'specs', WT), unfolded(s, 'specs', ''), unfolded(s, 'specs', 'add-tail')], [false, true, false]);
  press(s, '', 'add-tail');                                // a worktree's own row
  press(s, '', '');                                        // the merged docs' own row
  assert.deepEqual([unfolded(s, '', WT), unfolded(s, '', 'add-tail'), unfolded(s, '', '')], [false, true, true]);
  assert.deepEqual(keptPrefs().dirs, { ...keys('', 'specs', ''), ...keys('add-tail', '') });
  const again = load('#/p/demo');
  assert.deepEqual([unfolded(again, '', WT), unfolded(again, '', 'add-tail'), unfolded(again, '', ''), unfolded(again, 'specs', '')], [false, true, true, true], 'over a reload');
});

test('the folders down to the open file are unfolded by the tree and stay unfolded when master goes on, kept in this browser', () => {
  const s = shown(load('#/p/demo/i/' + encodeURIComponent(doc('changes/add-head/specs/depth/spec.md'))));
  assert.deepEqual(['', 'changes', 'changes/add-head', 'changes/add-head/specs', 'changes/add-head/specs/depth', 'changes/add-tail', 'paper'].map((p) => unfolded(s, p)), [true, true, true, true, true, false, false]);
  assert.deepEqual(['', 'changes', 'changes/add-head'].map((p) => unfolded(s, p, '')), [false, false, false], 'the same folders of the merged docs stand as they stood');
  const way = keys(WT, '', 'changes', 'changes/add-head', 'changes/add-head/specs', 'changes/add-head/specs/depth');
  assert.deepEqual(keptPrefs().dirs, way, 'the way, and the worktree\'s own row, are kept as what master unfolded');
  go(s, { view: 'item', project: 'demo', item: doc('paper/main.tex') });
  assert.deepEqual(['changes', 'changes/add-head', 'changes/add-head/specs', 'paper'].map((p) => unfolded(s, p)), [true, true, true, true], 'the way to the file before stays unfolded');
  go(s, { view: 'project', project: 'demo' });
  assert.deepEqual([unfolded(s, 'paper'), unfolded(s, '')], [true, true], 'and so does the last one, and the worktree\'s row');
  const again = load('#/p/demo');                          // the page is loaded anew
  assert.deepEqual(['', 'changes', 'changes/add-head', 'changes/add-head/specs', 'paper', 'changes/add-tail'].map((p) => unfolded(again, p)), [true, true, true, true, true, false], 'over a reload');
  go(s, { view: 'grid', project: 'demo', worktree: WT, folder: 'changes/add-head/figures' });
  assert.deepEqual(['changes', 'changes/add-head', 'changes/add-head/figures'].map((p) => unfolded(s, p)), [true, true, false], 'a grid: down to its folder\'s row');
  // a file of the merged docs: its way is of that tree, whose own row is unfolded with it
  go(s, { view: 'item', project: 'demo', item: ':openspec/specs/depth/spec.md' });
  assert.deepEqual(['', 'specs', 'specs/depth'].map((p) => unfolded(s, p, '')), [true, true, true]);
  assert.equal(unfolded(s, 'specs'), false, 'the worktree\'s specs/ is another tree\'s');
  // a worktree's page: its own row, and no folder
  go(s, { view: 'worktree', project: 'demo', worktree: 'add-tail' });
  assert.deepEqual([unfolded(s, '', 'add-tail'), unfolded(s, 'changes', 'add-tail')], [true, false]);
  // without the tree (a project folded in the menu), the store keeps nothing by itself
  kept.clear();
  const bare = load('#/p/demo/i/' + encodeURIComponent(doc('changes/add-head/proposal.md')));
  assert.deepEqual(bare.state.dirs, {});
});

test('a folder on the way that master folds stays folded until he goes to another place, and one he folds elsewhere stays folded', () => {
  const A = 'changes', B = 'changes/add-head';
  const s = shown(load('#/p/demo/i/' + encodeURIComponent(doc('changes/add-head/proposal.md'))));
  press(s, B);                                             // folded over the open file
  assert.deepEqual([A, B].map((p) => unfolded(s, p)), [true, false]);
  assert.deepEqual(keptPrefs().dirs, keys(WT, '', A), 'folded by master: no longer kept unfolded');
  go(s, { view: 'item', project: 'demo', item: doc('changes/add-head/proposal.md') });      // the same place: nothing changes
  assert.equal(unfolded(s, B), false);
  press(s, B);                                             // unfolded by master: kept
  assert.equal(unfolded(s, B), true);
  assert.deepEqual(keptPrefs().dirs, keys(WT, '', A, B));
  press(s, B);
  go(s, { view: 'item', project: 'demo', item: doc('changes/add-head/tasks.md') });         // another file of the folder: its way is unfolded, and kept again
  assert.equal(unfolded(s, B), true);
  assert.deepEqual(keptPrefs().dirs, keys(WT, '', A, B));
  go(s, { view: 'inbox' });
  assert.deepEqual([A, B].map((p) => unfolded(s, p)), [true, true], 'master went on: the way stays unfolded');
  // master folds changes/add-head from elsewhere: it stays folded wherever he goes, until a place in it is shown
  press(s, B);
  go(s, { view: 'project', project: 'demo' });
  assert.deepEqual([A, B].map((p) => unfolded(s, p)), [true, false]);
  assert.deepEqual(keptPrefs().dirs, keys(WT, '', A));
  // the worktree's own row, folded over the file shown, stays folded until he goes to another place
  go(s, { view: 'item', project: 'demo', item: doc('changes/add-head/proposal.md') });
  press(s, '');
  assert.equal(unfolded(s, ''), false);
  assert.deepEqual(keptPrefs().dirs, keys(WT, A, B));
  go(s, { view: 'item', project: 'demo', item: doc('changes/add-head/tasks.md') });
  assert.equal(unfolded(s, ''), true, 'the next place of the worktree unfolds it again');
  // showWay: the row of the page shown is pressed again
  press(s, B);
  assert.equal(unfolded(s, B), false);
  s.showWay();
  shown(s);
  assert.equal(unfolded(s, B), true);
  assert.deepEqual(keptPrefs().dirs, keys(WT, A, B, ''), 'and it is kept again');
});
