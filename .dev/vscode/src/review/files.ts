// The files of a review as folders hold them, in the order an explorer has, and what lies under
// each folder. No file is read here: the names are the items' paths.

import type { Item } from '../hub/types.ts';
import { splitItem } from './place.ts';
import { markOf, WAITING_MARKS, type FolderCount } from './signs.ts';

export interface Folder {
  /** From the worktree's top, with forward slashes; '' for the top itself. */
  path: string;
  name: string;
  folders: Folder[];
  /** The paths of the files directly in it. */
  files: string[];
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The folder a file or folder of the tree lies in: '' for what lies at the top. */
export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** The folders that hold these files: folders first, then files, each by name. A path named twice is one file. */
export function folderTree(paths: Iterable<string>): Folder {
  const root: Folder = { path: '', name: '', folders: [], files: [] };
  const folders = new Map<string, Folder>([['', root]]);
  const folder = (path: string): Folder => {
    let f = folders.get(path);
    if (!f) {
      f = { path, name: nameOf(path), folders: [], files: [] };
      folders.set(path, f);
      folder(parentOf(path)).folders.push(f);
    }
    return f;
  };
  for (const path of new Set(paths)) folder(parentOf(path)).files.push(path);
  for (const f of folders.values()) {
    f.folders.sort((a, b) => byName.compare(a.name, b.name) || (a.name < b.name ? -1 : 1));
    f.files.sort((a, b) => byName.compare(nameOf(a), nameOf(b)) || (a < b ? -1 : 1));
  }
  return root;
}

/** Every file of the tree, in the order the tree shows them. */
export function* filesInOrder(folder: Folder): Generator<string> {
  for (const f of folder.folders) yield* filesInOrder(f);
  yield* folder.files;
}

/** These paths in the order the tree shows them; a path the tree does not hold comes last. */
export function inTreeOrder(tree: Folder, paths: readonly string[]): string[] {
  const places = new Map<string, number>();
  let n = 0;
  for (const p of filesInOrder(tree)) places.set(p, n++);
  return [...paths].sort((a, b) => (places.get(a) ?? n) - (places.get(b) ?? n));
}

/**
 * The next (or previous) file of `order` seen from a file of the tree; the first (or last) when
 * there is no such file, and round again past the end.
 */
export function nextToReview(order: readonly string[], tree: Folder, from: string | undefined, step: 1 | -1): string | undefined {
  if (!order.length) return undefined;
  const at = from === undefined ? -1 : order.indexOf(from);
  if (at >= 0) return order[(at + step + order.length) % order.length];
  // From a file that is not in the order: the nearest one after (before) it in the tree.
  const places = new Map<string, number>();
  let n = 0;
  for (const p of filesInOrder(tree)) places.set(p, n++);
  const here = from === undefined ? undefined : places.get(from);
  if (here === undefined) return step === 1 ? order[0] : order[order.length - 1];
  const after = order.filter((p) => places.get(p)! > here);
  const before = order.filter((p) => places.get(p)! < here);
  return step === 1 ? (after[0] ?? order[0]) : (before[before.length - 1] ?? order[order.length - 1]);
}

/** The folder of that path in the tree, if it has one. */
export function findFolder(tree: Folder, path: string): Folder | undefined {
  let at: Folder | undefined = tree;
  for (const name of path ? path.split('/') : []) at = at?.folders.find((f) => f.name === name);
  return at;
}

/**
 * The row a folder is shown in. As in the Explorer, a folder that holds nothing but one folder is
 * shown in one row with it ("src/main/java"): the row is of the innermost of them, `top` is the
 * outermost, and the label names them all. With `compact` off every folder has a row of its own.
 */
export function rowOfFolder(tree: Folder, path: string, compact: boolean): { folder: Folder; top: string; label: string } | undefined {
  const one = (f: Folder | undefined): boolean => !!f && f.path !== '' && f.folders.length === 1 && f.files.length === 0;
  let folder = findFolder(tree, path);
  if (!folder || folder.path === '') return undefined;
  if (!compact) return { folder, top: folder.path, label: folder.name };
  while (one(folder)) folder = folder.folders[0];
  let top = folder.path;
  while (one(findFolder(tree, parentOf(top)))) top = parentOf(top);
  return { folder, top, label: parentOf(top) === '' ? folder.path : folder.path.slice(parentOf(top).length + 1) };
}

/**
 * What lies under each folder of the rows, however deep, by mark: every folder above a
 * row, keyed by its path ('' for the top). A reject not sent
 * (`rejected`) moves a file from waiting to back with the agent. The rows only: no other file of
 * the worktree is read.
 */
export function folderMarks(items: readonly Item[], rejected: (rel: string) => boolean = () => false): Map<string, FolderCount> {
  const out = new Map<string, FolderCount>();
  for (const item of items) {
    const { rel } = splitItem(item.item);
    const mark = markOf(item, { rejected: rejected(rel) });
    if (!mark) continue;
    for (let folder = parentOf(rel); ; folder = parentOf(folder)) {
      const c = out.get(folder) ?? { waiting: 0, back: 0, approved: 0, total: 0 };
      c.total++;
      if (WAITING_MARKS.has(mark)) c.waiting++;
      else if (mark === 'back') c.back++;
      else if (mark === 'approved') c.approved++;
      out.set(folder, c);
      if (folder === '') break;
    }
  }
  return out;
}

/** How many of the files under a folder, however deep, wait for master: a folder row's "2 to review". */
export function waitingUnder(folder: Folder, waiting: ReadonlySet<string>): number {
  let n = 0;
  for (const p of filesInOrder(folder)) if (waiting.has(p)) n++;
  return n;
}
