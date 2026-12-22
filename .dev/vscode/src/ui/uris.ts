// Which document shows which side of a file of the review (the shape is in src/review/page.ts).
// Every side is a page of a read-only file system (src/ui/content.ts): nothing can be typed
// into it, so the review's letter keys can act there.

import * as vscode from 'vscode';
import { pagePath, pageQuery, parsePage, type Page, type Side } from '../review/page.ts';
import type { Place } from '../review/place.ts';

export const SCHEME = 'hub-review';
export type { Side };

export function sideUri(place: Pick<Place, 'project' | 'worktree'>, rel: string, side: Side): vscode.Uri {
  return vscode.Uri.from({ scheme: SCHEME, path: pagePath(rel), query: pageQuery({ project: place.project, worktree: place.worktree, side }) });
}

/** The page a document is; undefined for any other document. */
export function pageOf(uri: vscode.Uri): Page | undefined {
  return uri.scheme === SCHEME ? parsePage(uri.path, uri.query) : undefined;
}

/** The file and side of a page of this window's place; undefined for a page of another place, and for any other document. */
export function pageHere(place: Place | undefined, uri: vscode.Uri): { rel: string; side: Side } | undefined {
  const page = pageOf(uri);
  if (!place || !page || page.project !== place.project || page.worktree !== place.worktree) return undefined;
  return { rel: page.rel, side: page.side };
}
