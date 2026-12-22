// The pages of the review: read-only documents that each show one side of a file of a worktree.
//   hub-review:/<path>?project=<id>&worktree=<name>&side=<side>
// The path ends in the file's own name, so the editor picks its language by the extension.
// No VS Code here: src/ui/uris.ts turns these into the editor's URIs.

import { isProject, isWorktree } from '../hub/types.ts';

/** `base`: what master last approved; `now`: the file as the hub serves it; `diff`: the hub's diff, when the base cannot be had. */
export type Side = 'base' | 'now' | 'diff';

export interface Page {
  project: string;
  worktree: string;
  /** The file's path from the worktree's folder, with forward slashes. */
  rel: string;
  side: Side;
}

const SIDES: readonly string[] = ['base', 'now', 'diff'];

/** A path inside the folder: no empty, `.` or `..` part. */
const isRel = (rel: string): boolean => !!rel && rel.split('/').every((p) => p !== '' && p !== '.' && p !== '..');

export function pagePath(rel: string): string {
  return '/' + rel;
}

export function pageQuery(p: Omit<Page, 'rel'>): string {
  return new URLSearchParams({ project: p.project, worktree: p.worktree, side: p.side }).toString();
}

/** The page a document's path and query name; undefined when they name none. */
export function parsePage(path: string, query: string): Page | undefined {
  if (!path.startsWith('/')) return undefined;
  const rel = path.slice(1);
  const q = new URLSearchParams(query);
  const project = q.get('project') ?? '';
  const worktree = q.get('worktree') ?? '';
  const side = q.get('side') ?? '';
  if (!isRel(rel) || !isProject(project) || !isWorktree(worktree) || !SIDES.includes(side)) return undefined;
  return { project, worktree, rel, side: side as Side };
}
