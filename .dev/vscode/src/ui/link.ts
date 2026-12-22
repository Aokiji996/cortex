// The link that opens a worktree's review:
//   vscode://cortex.hub-review/review?project=<id>&worktree=<name>
// It names no folder and no hub: the folder is the one the hub lists for that worktree, the hub is
// this machine's. No VS Code here, so the tests read it as it is.

import { isProject, isWorktree } from '../hub/types.ts';

export interface ReviewLink {
  project: string;
  worktree: string;
}

export function parseReviewUri(path: string, query: string): ReviewLink {
  if (path !== '/review') throw new Error(`Cortex Review does not know the link "${path}": it opens /review?project=<project>&worktree=<worktree>`);
  const q = new URLSearchParams(query);
  const project = q.get('project') ?? '';
  const worktree = q.get('worktree') ?? '';
  if (!project || !worktree) throw new Error('The link must name a project and a worktree');
  if (!isProject(project)) throw new Error(`"${project}" is not the name of a project`);
  if (!isWorktree(worktree)) throw new Error(`"${worktree}" is not the name of a worktree`);
  return { project, worktree };
}
