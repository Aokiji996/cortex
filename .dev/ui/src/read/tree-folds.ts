// The folds of the read views' trees (the Library's Collections, Math's folders, Learn's topics), as master said of
// every tree on the page: every branch stands folded until master unfolds it; what he unfolded stays unfolded and what he
// folded again stays folded, kept in this browser. The branches down to what is shown are unfolded by the tree itself
// and stay unfolded afterwards: the view keeps them as the ones master unfolded; one of them master folds stays folded
// until he goes to another place (the view's own, never kept). The tree's root stands open until master folds it, which is kept too.
//
// One record for the three trees (`cortex-ui-read-tree-open`): per tree the branches master unfolded, and under `roots`
// the trees whose root he folded. It is read again before each change, so a fold made in another tab is not lost. A
// browser that keeps nothing still folds and unfolds the tree shown.
export const READ_TREE_KEY = 'cortex-ui-read-tree-open';
export type ReadTreeKind = 'library' | 'math' | 'learn';
const KINDS: readonly ReadTreeKind[] = ['library', 'math', 'learn'];

type FoldStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** What is kept of one tree: the branches master unfolded, and whether he folded its root. */
export interface TreeFolds { open: Set<string>; rootShut: boolean }

/** The kept record, read defensively: anything that does not read keeps nothing unfolded, and every root open. */
export function parseTreeFolds(raw: string | null): Record<ReadTreeKind, TreeFolds> {
  const keys = (value: unknown) => new Set<string>(Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string' && k !== '') : []);
  let saved: Partial<Record<ReadTreeKind | 'roots', unknown>> | null = null;
  try { saved = JSON.parse(raw ?? 'null') as Partial<Record<ReadTreeKind | 'roots', unknown>> | null; } catch { /* nothing usable was kept */ }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = null;
  const roots = keys(saved?.roots);
  return { library: { open: keys(saved?.library), rootShut: roots.has('library') }, math: { open: keys(saved?.math), rootShut: roots.has('math') }, learn: { open: keys(saved?.learn), rootShut: roots.has('learn') } };
}

const storage = (given?: FoldStorage): FoldStorage => given ?? localStorage;

/** What is kept of one tree. */
export function readTreeFolds(tree: ReadTreeKind, given?: FoldStorage): TreeFolds {
  try { return parseTreeFolds(storage(given).getItem(READ_TREE_KEY))[tree]; } catch { return { open: new Set(), rootShut: false }; }
}

function changeTreeFolds(tree: ReadTreeKind, change: (kept: TreeFolds) => TreeFolds, given?: FoldStorage): void {
  try {
    const local = storage(given), all = parseTreeFolds(local.getItem(READ_TREE_KEY)), next = change(all[tree]);
    if (next === all[tree]) return;
    all[tree] = next;
    local.setItem(READ_TREE_KEY, JSON.stringify({
      library: [...all.library.open], math: [...all.math.open], learn: [...all.learn.open], roots: KINDS.filter((k) => all[k].rootShut),
    }));
  } catch { /* folding still works in the tree shown */ }
}

/** Keeps one branch unfolded (`open`) or no longer; the root's key is '': it is kept folded, or no longer. */
export function keepTreeFold(tree: ReadTreeKind, key: string, open: boolean, given?: FoldStorage): void {
  changeTreeFolds(tree, (kept) => {
    if (key === '') return kept.rootShut === !open ? kept : { open: kept.open, rootShut: !open };
    if (kept.open.has(key) === open) return kept;
    const next = new Set(kept.open);
    if (open) next.add(key); else next.delete(key);
    return { open: next, rootShut: kept.rootShut };
  }, given);
}

/** The unfolded branches that are still there; the same set when none went. */
export function pruneTreeFolds(open: Set<string>, branches: ReadonlySet<string>): Set<string> {
  const next = new Set([...open].filter((key) => branches.has(key)));
  return next.size === open.size ? open : next;
}

/** Forgets what is kept of branches that are gone. */
export function pruneKeptTreeFolds(tree: ReadTreeKind, branches: ReadonlySet<string>, given?: FoldStorage): void {
  changeTreeFolds(tree, (kept) => {
    const open = pruneTreeFolds(kept.open, branches);
    return open === kept.open ? kept : { open, rootShut: kept.rootShut };
  }, given);
}

/** The branches the tree unfolds by itself for what is shown (`current`), so that its own row is seen: every branch
 *  above it. `parentOf` answers a branch's parent ('' at the top), undefined for one not there. None with nothing
 *  shown, or for something that is no branch of the tree. */
export function wayTo(current: string, parentOf: (key: string) => string | undefined): Set<string> {
  const out = new Set<string>();
  if (!current) return out;
  for (let k = parentOf(current); k && !out.has(k); k = parentOf(k)) out.add(k);
  return out;
}

/** Whether a branch is drawn unfolded: master unfolded it (`kept`), or it stands on the way to what is shown (`way`)
 *  and master has not folded it since he came there (`shut`). */
export const branchUnfolded = (kept: boolean, way: boolean, shut: boolean): boolean => kept || (way && !shut);

/** Whether the root is drawn unfolded: it stands open until master folds it (`rootShut`, kept). */
export const rootUnfolded = (rootShut: boolean): boolean => !rootShut;
