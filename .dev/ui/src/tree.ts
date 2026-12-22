// One `openspec` folder as the page draws it: a project's merged docs (the main checkout's, read
// only), or one worktree's, where the files in review carry their marks. In each folder its files
// first, then its folders. Files: the one named like its folder (`encoder/encoder.md`), then
// `proposal.md`, `design.md` and `tasks.md`, then by name with numbers in order (`02-` before
// `10-`). Folders by name, the folders of evidence (`experiments/`, `findings/`, `records/`) and
// `archive/` last; at the top `changes/` first, then `specs/`, then `ideas/`. A module of `specs/`
// is a page (`specPages`): its row opens the module's doc. A worktree's tree is the union of the
// hub's `tree` (the files on disk) and the worktree's document items (an item in review whose file
// is gone for a moment still stands). Pure: no state, no request.
import { docName, docPathOf, worktreeOf } from './names.ts';
import type { Item, Kind, TreeFile, TreeType } from './types.ts';

const KIND_OF: Record<string, Kind> = {
  md: 'markdown', markdown: 'markdown', txt: 'markdown', bib: 'markdown', yaml: 'markdown', yml: 'markdown', tex: 'latex', pdf: 'pdf',
};

/** How the page draws a file of the `openspec` folder that is not in review, by its ending; null for any other ending. */
export function kindOfPath(path: string): Kind | null {
  const m = /\.([^./]+)$/.exec(path);
  return m ? KIND_OF[m[1]!.toLowerCase()] ?? null : null;
}

/** One file of the tree: its path from the `openspec` folder, its name as the page names it (src/names.ts), what the
 *  disk holds of it (`file`) and what the hub reviews of it (`item`), either or both. */
export interface Entry { path: string; name: string; file?: TreeFile; item?: Item }
export interface TreeNode { name: string; path: string; files: Entry[]; dirs: TreeNode[] }

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const stem = (name: string) => name.replace(/\.[^.]*$/, '');
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
/** Folders that hold evidence, and what was archived, come after the folders that hold the work. */
const LATE: Record<string, number> = { experiments: 1, findings: 2, records: 3, archive: 4 };
/** At the top of an `openspec` folder, `changes/` first, then `specs/`, then `ideas/`, before every other folder. */
const EARLY: Record<string, number> = { changes: -3, specs: -2, ideas: -1 };
/** The files of a folder that are read first, in this order, after the one named like the folder. */
const FIRST: Record<string, number> = { 'proposal.md': 1, 'idea.md': 1, 'spec.md': 1, 'design.md': 2, 'tasks.md': 3 };

/** The items of a project that live in its `openspec` folder: code and outer things are not files of it. */
export const isDocItem = (it: Item): boolean => it.kind !== 'code' && it.kind !== 'outer';

/** What a file of the tree is, to draw its row: by the hub's `type`, else by its item's kind, else by its ending. */
export function typeOf(e: { path: string; file?: TreeFile; item?: Item }): TreeType {
  if (e.file?.type) return e.file.type;
  const k = e.item?.kind;
  if (k === 'image' || k === 'text' || k === 'markdown' || k === 'latex' || k === 'pdf') return k;
  if (/\.(png|jpe?g|gif|webp)$/i.test(e.path)) return 'image';
  const k2 = kindOfPath(e.path);
  return k2 === 'markdown' || k2 === 'latex' || k2 === 'pdf' ? k2 : 'other';
}

/** The tree of one `openspec` folder. `worktree`: the worktree it is of ('' for the merged docs, which hold no item);
 *  of `items`, the documents of that worktree stand in it. */
export function buildTree(files: readonly TreeFile[], items: readonly Item[], worktree = ''): TreeNode {
  const root: TreeNode = { name: '', path: '', files: [], dirs: [] };
  const at = (parts: string[]): TreeNode => {
    let node = root;
    parts.forEach((part, i) => {
      let next = node.dirs.find((d) => d.name === part);
      if (!next) { next = { name: part, path: parts.slice(0, i + 1).join('/'), files: [], dirs: [] }; node.dirs.push(next); }
      node = next;
    });
    return node;
  };
  const all = new Map<string, Entry>();
  for (const f of files) all.set(f.path, { path: f.path, name: docName(worktree, f.path), file: f });
  for (const it of worktree ? items : []) {
    const path = isDocItem(it) && worktreeOf(it.item) === worktree ? docPathOf(it.item) : null;
    if (!path || path.split('/').some((p) => !p || p === '.' || p === '..')) continue;
    const had = all.get(path);
    all.set(path, had ? { ...had, item: it } : { path, name: it.item, item: it });
  }
  for (const e of all.values()) at(e.path.split('/').slice(0, -1)).files.push(e);
  const sort = (n: TreeNode) => {
    const first = (e: Entry) => { const nm = nameOf(e.path); return n.name && stem(nm) === n.name ? 0 : FIRST[nm] ?? 4; };
    n.files.sort((a, b) => first(a) - first(b) || byName(nameOf(a.path), nameOf(b.path)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const rank = (d: TreeNode) => (n.path === '' ? EARLY[d.name] ?? 0 : 0) + (LATE[d.name] ?? 0);
    n.dirs.sort((a, b) => rank(a) - rank(b) || byName(a.name, b.name) || (a.name < b.name ? -1 : 1));
    n.dirs.forEach(sort);
  };
  sort(root);
  return root;
}

/** The modules of `specs/` (`specs/<module>/`), each with the doc its row opens: `specs/<module>/<module>.md`, else the
 *  module's first file in the tree's order. By the folder's path; the doc by its name. */
export function specPages(root: TreeNode): Map<string, string> {
  const spec = new Map<string, string>();
  const first = (n: TreeNode): string | undefined => n.files[0]?.name ?? n.dirs.map(first).find(Boolean);
  for (const m of root.dirs.find((d) => d.name === 'specs')?.dirs ?? []) {
    const doc = m.files.find((e) => e.path === `${m.path}/${m.name}.md`)?.name ?? first(m);
    if (doc) spec.set(m.path, doc);
  }
  return spec;
}

/** The files in the tree's order: what "next file" and "previous file" walk. */
export function ordered(root: TreeNode): Entry[] {
  const out: Entry[] = [];
  const walk = (n: TreeNode) => { out.push(...n.files); n.dirs.forEach(walk); };
  walk(root);
  return out;
}

export type Mark = 'review' | 'commented' | 'approved' | 'none';

/** The mark of a file by the hub's state of its item; `words` for its title, `settled` dims its row. */
export function markOf(item: Item | undefined): { mark: Mark; words: string; waits: boolean; settled: boolean } {
  if (!item) return { mark: 'none', words: 'not in review', waits: false, settled: false };
  if (item.gone && item.state === 'needs_review') return { mark: 'review', words: 'deleted: waits for you', waits: true, settled: false };
  if (item.state === 'needs_review') return { mark: 'review', words: 'needs review', waits: true, settled: false };
  if (item.state === 'commented') return { mark: 'commented', words: 'commented: waits for the agent', waits: false, settled: false };
  // a paper's PDF, open for master's comments: it waits for no decision, so it carries no mark
  if (item.state === 'standing') return { mark: 'none', words: 'open for your comments: it waits for no decision', waits: false, settled: false };
  const moved = !!item.hash && !!item.base && item.hash !== item.base;
  return { mark: 'approved', words: moved ? 'approved; changed since' : 'approved', waits: false, settled: true };
}

/** How many files inside wait for master (`needs_review`), through every folder below. */
export const waitingIn = (n: TreeNode): number =>
  n.files.filter((e) => e.item?.state === 'needs_review').length + n.dirs.reduce((a, d) => a + waitingIn(d), 0);

/** Whether the tree holds no file at all. */
export const emptyTree = (n: TreeNode): boolean => !n.files.length && !n.dirs.length;

/** The folders on the way to a path: `a/b/c.md` → `['a', 'a/b']`. */
export function ancestors(path: string): string[] {
  const parts = path.split('/').slice(0, -1), out: string[] = [];
  parts.forEach((_, i) => out.push(parts.slice(0, i + 1).join('/')));
  return out;
}

/** The PDF of the same name beside a LaTeX source: its path, whether the tree lists it, and whether it was built before
 *  the source's last change. */
export function besidePdf(files: readonly TreeFile[], texPath: string): { path: string; listed: boolean; older: boolean } {
  const path = texPath.replace(/\.[^./]*$/, '') + '.pdf';
  const pdf = files.find((f) => f.path === path), tex = files.find((f) => f.path === texPath);
  return { path, listed: !!pdf, older: !!pdf && !!tex && pdf.modified_at < tex.modified_at };
}

/** The key under which this browser keeps a folder master unfolded: a folder of a project's merged docs (`worktree`
 *  ''), or of one of its worktrees; with no `path`, the tree's own row (a worktree's row, or the merged docs'). */
export const foldKey = (project: string, worktree: string, path = ''): string => `${project}\u001f${worktree}\u001f${path}`;

/** The folders a tree unfolds by itself for the place shown, so that the place's own row is seen: every folder down
 *  to the open file (`doc`, its path in the tree); the folders above the one whose pictures are shown as a grid
 *  (`grid`). */
export function wayTo(place: { doc?: string | null; grid?: string | null }): Set<string> {
  const out = new Set<string>();
  if (place.doc) for (const a of ancestors(place.doc)) out.add(a);
  if (place.grid) for (const a of ancestors(place.grid)) out.add(a);
  return out;
}

/** Whether a folder is drawn unfolded. Every folder stands folded until master unfolds it (`kept`: he did, and this
 *  browser keeps it), save the folders on the way to the place shown (`way`), which stand unfolded, and are kept so
 *  by the tree, until master folds one of them (`shut`: he did, since he came to this place). */
export const dirUnfolded = (kept: boolean, way: boolean, shut: boolean): boolean => kept || (way && !shut);

/** Does this worktree still have code with its agent after a Send? */
export function isBackWithAgents(items: readonly Item[], worktree: string): boolean {
  return items.some((it) => it.kind === 'code' && it.state === 'commented' && it.worktree === worktree);
}

export type WorktreeWaits = ReadonlyMap<string, number | null>;

/** How many code files of each worktree wait for master, or null while the worktree's code is back with its agent.
 *  Includes every worktree with a code item and every one the hub names (`listed`). */
export function worktreeWaits(items: readonly Item[] | undefined, listed: readonly string[] = []): Map<string, number | null> {
  const wts = new Map<string, Item[]>(listed.map((w) => [w, []]));
  for (const it of items ?? []) {
    if (it.kind !== 'code') continue;
    const files = wts.get(it.worktree);
    if (files) files.push(it);
    else wts.set(it.worktree, [it]);
  }
  return new Map([...wts].map(([wt, files]) => [wt, isBackWithAgents(files, wt) ? null : files.filter((it) => it.state === 'needs_review').length]));
}

/** Whether a code item belongs to a worktree whose code was sent back to its agent. */
export const codeIsBack = (it: Item, waits: WorktreeWaits): boolean => it.kind === 'code' && waits.get(it.worktree) === null;

/** The files of a folder, at any depth, that master may approve at once: in review (a deletion too), neither code nor
 *  evidence, with no comment or reject of master's waiting for the Send (`unsent`, by the file's name). */
export function approvableIn(n: TreeNode, unsent: (path: string) => number): Item[] {
  const out: Item[] = [];
  const walk = (d: TreeNode) => {
    for (const e of d.files) if (e.item && e.item.state === 'needs_review' && e.item.kind !== 'code' && e.item.kind !== 'outer' && !unsent(e.name)) out.push(e.item);
    d.dirs.forEach(walk);
  };
  walk(n);
  return out;
}
