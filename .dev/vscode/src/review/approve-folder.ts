// Approve every waiting file of a folder, or of the whole worktree, after one confirmation, in one
// request: the hub's approval of many items, all or nothing. No VS Code here.

import { isGone } from '../hub/facts.ts';
import type { Item } from '../hub/types.ts';
import { filesInOrder, type Folder } from './files.ts';
import { splitItem } from './place.ts';
import { count } from './sent.ts';

/** The most items one request approves (the hub's limit). */
export const APPROVE_AT_ONCE = 200;

/** A file the confirmation names, bound to the hash its row had when it was shown. */
export interface ToApprove {
  rel: string;
  hash: string;
  gone: boolean;
  /** No clean check stands on it: approved, it is approved without a check. Never so for a deletion. */
  unchecked: boolean;
  /** Master's comments on it not sent yet: they go with the next Send. */
  unsent: number;
}

export interface FolderPlan {
  files: ToApprove[];
  /** Waiting files left out, with why. */
  left: Array<{ rel: string; why: string }>;
}

/** What the plan needs to know of the window beside the items. */
export interface PlanLocal {
  /** A reject of master's waits to be sent on the file. */
  rejected(rel: string): boolean;
  /** How many of master's comments on it wait to be sent. */
  unsent(rel: string): number;
  /** The file a key is deciding on at this moment, if any. */
  deciding?: string;
}

/**
 * The waiting files under the folder, however deep, in the tree's order: every file in review that
 * waits for master, a deletion among them (hash `gone`). Left out, and named: a file rejected and
 * not sent, a file that cannot be read now, a file a key is deciding on. A decided file does not
 * wait, and is not named.
 */
export function folderApproval(folder: Folder, items: readonly Item[], local: PlanLocal): FolderPlan {
  const byRel = new Map(items.map((i) => [splitItem(i.item).rel, i]));
  const plan: FolderPlan = { files: [], left: [] };
  for (const rel of filesInOrder(folder)) {
    const item = byRel.get(rel);
    if (!item || item.state !== 'needs_review') continue;
    if (local.rejected(rel)) plan.left.push({ rel, why: 'rejected, not sent' });
    else if (!item.hash) plan.left.push({ rel, why: 'cannot be read now' });
    else if (local.deciding === rel) plan.left.push({ rel, why: 'being decided now' });
    else {
      const gone = isGone(item);
      // (The approval of a deletion is never unchecked: no checker reads a file that is gone.)
      const unchecked = !gone && !item.check;
      plan.files.push({ rel, hash: item.hash, gone, unchecked, unsent: local.unsent(rel) });
    }
  }
  return plan;
}

/** The confirmation: its question, the lines under it, and its button. `where` is the folder (`src/model/`) or the worktree. */
export function confirmationWords(where: string, plan: FolderPlan): { question: string; detail: string; button: string } {
  const n = plan.files.length;
  const names = plan.files.slice(0, 10).map((f) => f.rel);
  if (n > names.length) names.push(`and ${n - names.length} more`);
  const deletions = plan.files.filter((f) => f.gone).length;
  const unchecked = plan.files.filter((f) => f.unchecked).length;
  const withComments = plan.files.filter((f) => f.unsent > 0).length;
  const notes = [
    deletions && `${deletions === 1 ? '1 is a deletion' : `${deletions} are deletions`}.`,
    unchecked && `${unchecked === 1 ? '1 has' : `${unchecked} have`} no check: ${unchecked === 1 ? 'it is' : 'they are'} approved without a check.`,
  ]
    .filter(Boolean)
    .join(' ');
  const lines = [
    names.join('\n'),
    notes,
    withComments ? `Comments not sent on ${withComments} of them go with your next Send.` : '',
    plan.left.length ? `Not included: ${plan.left.map((l) => `${l.rel} (${l.why})`).join(', ')}.` : '',
  ].filter(Boolean);
  return { question: `Approve ${count(n, 'file')} in ${where}?`, detail: lines.join('\n\n'), button: `Approve ${n === 1 ? '1 File' : `${n} Files`}` };
}

/** The plan's files in requests of APPROVE_AT_ONCE, in the tree's order. */
export function inParts<T>(files: readonly T[], size = APPROVE_AT_ONCE): T[][] {
  const parts: T[][] = [];
  for (let i = 0; i < files.length; i += size) parts.push(files.slice(i, i + size));
  return parts;
}
