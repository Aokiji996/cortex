// What an item's facts say of its file, in the words the review uses.

import type { Item } from './types.ts';

/** Master's note on the approval, while the agent has not made it; '' when none waits. */
export const noteWaiting = (item: Pick<Item, 'note' | 'note_done'>): string => (item.note && !item.note_done ? item.note : '');

/** The file was deleted: a deletion master decides. The hash `gone` says it too. */
export const isGone = (item: Pick<Item, 'gone' | 'hash'>): boolean => item.gone === true || item.hash === 'gone';

/** How master last decided on an item that waits again after a change; '' when it did not. */
export const lastDecision = (item: Pick<Item, 'last'>): 'approved' | 'commented' | '' => (item.last === 'approved' || item.last === 'commented' ? item.last : '');

/** What a file is compared with: what master approved, the merge base of its worktree and the main checkout (never approved), or nothing (new). */
export type Compared = 'approved' | 'baseline' | 'new';

export function comparedOf(item: Pick<Item, 'base' | 'baseline'>): Compared {
  if (item.base) return 'approved';
  return item.baseline ? 'baseline' : 'new';
}

/** Is any of this worktree's code back with its agent after a Send? */
export function isBackWithAgent(items: readonly Item[]): boolean {
  return items.some((item) => item.kind === 'code' && item.state === 'commented');
}
