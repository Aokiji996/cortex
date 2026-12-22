// How the page names a file. The hub names an item `<worktree>:<path>`, the path as git writes it
// from the worktree's top (`add-head:openspec/changes/add-head/proposal.md`,
// `add-head:src/loss.py`), or `<worktree>:<name>` for an outer thing. The page names every file it
// opens the same way, in review or not: a file of a worktree's `openspec` folder by the name its item
// has or would have, and a file of the merged docs (the main checkout's `openspec` folder, which is
// no worktree and holds no item) with nothing before the colon (`:openspec/specs/depth/spec.md`).
// A worktree's name never holds a colon and is never empty, so the first colon parts the two.
// The hub's `tree` and `doc` name a file by its path from the `openspec` folder (`docPathOf`).
// Pure: no state, no request.

/** The folder of a worktree, and of the main checkout, whose files are documents. */
export const DOCS = 'openspec/';

/** The two parts of a name: the worktree ('' for the merged docs) and the path from its top. A name with no colon is a
 *  path of the merged docs. */
export function partsOf(item: string): { worktree: string; path: string } {
  const at = item.indexOf(':');
  return at < 0 ? { worktree: '', path: item } : { worktree: item.slice(0, at), path: item.slice(at + 1) };
}

/** The worktree a name lies in; '' for the merged docs. */
export const worktreeOf = (item: string): string => partsOf(item).worktree;

/** The name of a file of an `openspec` folder, from the worktree ('' for the merged docs) and the path `tree` lists. */
export const docName = (worktree: string, docPath: string): string => `${worktree}:${DOCS}${docPath}`;

/** The path `tree` and `doc` name a file by: from the `openspec` folder. Null for a name outside that folder (code, an
 *  outer thing). */
export function docPathOf(item: string): string | null {
  const { path } = partsOf(item);
  return path.startsWith(DOCS) && path.length > DOCS.length ? path.slice(DOCS.length) : null;
}

/** A name as master reads it in a list or a head: the path inside the `openspec` folder for a document, else the path
 *  from the worktree's top; the worktree is said beside it. */
export function shortName(item: string): string {
  return docPathOf(item) ?? partsOf(item).path;
}

/** The last part of a name: the file's own name. */
export const fileName = (item: string): string => { const p = partsOf(item).path; return p.slice(p.lastIndexOf('/') + 1); };

/** The key of one `openspec` folder among the trees the page holds: a project's merged docs, or one of its worktrees'. */
export const treeKey = (project: string, worktree: string): string => `${project}\u001f${worktree}`;

/** A name of the same folder from a path a doc writes relative to itself, already resolved from the `openspec` folder. */
export const beside = (item: string, docPath: string): string => docName(worktreeOf(item), docPath);
