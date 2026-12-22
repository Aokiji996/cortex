// Which review a window shows: the worktree its folder lies in. A worktree's folder lies anywhere
// (the hub reads git, and Orca makes worktrees outside the workspace), so the place is found by
// asking the hub for every project's worktrees and matching the window's folder against each
// worktree's `path`, links resolved on both sides. A project's main checkout is never reviewed.
// Nothing is stored: the place is found again from the window's folders and the hub's lists.

import fs from 'node:fs';
import path from 'node:path';
import type { Project, Worktree } from '../hub/types.ts';

export interface Place {
  project: string;
  /** The worktree's name. */
  worktree: string;
  /** The worktree's folder, spelled as the hub spells it: the item paths are from it. */
  root: string;
  /** The window's folder, spelled as the window spells it: the worktree's top, or a folder inside it. */
  opened: string;
  /** Where the window's folder lies in the worktree, with forward slashes; '' for the worktree's top. */
  inside: string;
}

/** What a window's folders are to the hub: a worktree's review, a main checkout (never reviewed), or nothing it knows. */
export type Found = { is: 'worktree'; place: Place } | { is: 'main'; project: string; folder: string } | { is: 'none' };

/** A project with its worktrees, as the hub lists them. */
export interface Listed {
  project: Project;
  worktrees: readonly Worktree[];
}

/**
 * `full` as a path from `root`, with forward slashes; undefined when it is the folder itself
 * or lies outside it. (A name may begin with two dots, as `..notes` does: only a `..` step leads out.)
 */
export function within(root: string, full: string): string | undefined {
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return undefined;
  return rel.split(path.sep).join('/');
}

/** `full` as a path from `root`, '' for the folder itself; undefined when it lies outside it. */
const inOrAt = (root: string, full: string): string | undefined => (path.relative(root, full) === '' ? '' : within(root, full));

/** A code item `<worktree>:<path>`, cut at its first colon. */
export function splitItem(item: string): { worktree: string; rel: string } {
  const at = item.indexOf(':');
  return at < 0 ? { worktree: '', rel: item } : { worktree: item.slice(0, at), rel: item.slice(at + 1) };
}

/** The item of a file of a place. */
export const itemOf = (place: Pick<Place, 'worktree'>, rel: string): string => `${place.worktree}:${rel}`;

/**
 * The folder a path leads to, every link resolved and every name as the disk holds it (Windows has
 * short names, `RUNNER~1`, and there and on macOS a name may be written in another case); undefined
 * when nothing is there.
 */
export const real = (p: string): string | undefined => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return undefined;
  }
};

/**
 * What the window's folders are: the first of them that is a worktree's top or lies inside a
 * worktree is that worktree's review (of two worktrees that hold it, the inner one). When none is,
 * a folder that is a project's main checkout, or lies inside one, says so. Links are resolved on
 * both sides: the window may name the folder through a link, and so may the hub.
 */
export function findPlace(folders: readonly string[], listed: readonly Listed[]): Found {
  let main: Found | undefined;
  for (const opened of folders) {
    const folder = real(opened);
    if (!folder) continue;
    let best: { place: Place; depth: number } | undefined;
    for (const { project, worktrees } of listed) {
      for (const w of worktrees) {
        const top = real(w.path);
        const inside = top === undefined ? undefined : inOrAt(top, folder);
        if (top === undefined || inside === undefined) continue;
        if (!best || top.length > best.depth) best = { place: { project: project.id, worktree: w.name, root: w.path, opened, inside }, depth: top.length };
      }
    }
    if (best) return { is: 'worktree', place: best.place };
    if (main) continue;
    for (const { project } of listed) {
      const repo = real(project.repo);
      if (repo !== undefined && inOrAt(repo, folder) !== undefined && !inCheckoutBelow(repo, folder)) {
        main = { is: 'main', project: project.id, folder: opened };
        break;
      }
    }
  }
  return main ?? { is: 'none' };
}

/**
 * Does `folder`, which lies in the repository `repo`, lie in a checkout of its own below it (a
 * folder with a `.git` of its own, such as a worktree the hub does not list)? Then it is no part
 * of the main checkout.
 */
function inCheckoutBelow(repo: string, folder: string): boolean {
  for (let at = folder; at !== repo && within(repo, at) !== undefined; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return true;
  }
  return false;
}

export const samePlace = (a: Place | undefined, b: Place | undefined): boolean =>
  a === b || (!!a && !!b && a.project === b.project && a.worktree === b.worktree && a.root === b.root && a.opened === b.opened && a.inside === b.inside);

/**
 * The file of a path from the worktree's top, on disk: spelled as the window spells it where it
 * lies under the window's folder (VS Code's Explorer names it so), else under the worktree's folder.
 */
export function fileOf(place: Pick<Place, 'root' | 'opened' | 'inside'>, rel: string): string {
  const under = place.inside === '' ? rel : rel.startsWith(place.inside + '/') ? rel.slice(place.inside.length + 1) : undefined;
  return under === undefined ? path.join(place.root, rel) : path.join(place.opened, under);
}

/**
 * A file on disk as a path from the worktree's top: under the window's folder, under the
 * worktree's folder as the hub spells it, or under that folder with its links resolved; undefined
 * for the top itself and for a file outside the worktree.
 */
export function relOf(place: Pick<Place, 'root' | 'opened' | 'inside'>, file: string): string | undefined {
  const under = within(place.opened, file);
  if (under !== undefined) return place.inside === '' ? under : `${place.inside}/${under}`;
  if (path.relative(place.opened, file) === '' && place.inside !== '') return place.inside;
  const top = real(place.root);
  return within(place.root, file) ?? (top === undefined ? undefined : within(top, file));
}
