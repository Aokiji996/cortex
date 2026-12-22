// How an item is seen at a glance: six marks on files and three on folders, and the short text
// behind a name. No VS Code here: the view draws a mark as an icon, and where only a badge and a
// colour can be shown (VS Code's own Explorer) as one character. A mark is read from the item's
// facts.

import { comparedOf, isBackWithAgent, isGone, lastDecision, noteWaiting } from '../hub/facts.ts';
import type { Item } from '../hub/types.ts';
import { count } from './sent.ts';
import { when } from './worktree.ts';

/** The worktree's review count and feedback waiting to be sent, in the view's title. */
export function reviewView(waiting: number, backWithAgent: boolean, toSend: string): { description?: string; badge?: { value: number; tooltip: string } } {
  const review = backWithAgent ? 'sent back · with the agent' : waiting ? `${waiting} to review` : '';
  return {
    description: [review, toSend && `${toSend} not sent`].filter(Boolean).join(' · ') || undefined,
    badge: waiting && !backWithAgent ? { value: waiting, tooltip: `${count(waiting, 'file')} to review` } : undefined,
  };
}

/** Where one worktree's code stands, in the picker beside its project's name. */
export function worktreePickerWords(items: readonly Item[]): string {
  if (!items.length) return 'no code in review';
  if (isBackWithAgent(items)) return 'sent back, with the agent';
  const waiting = items.filter((item) => item.state === 'needs_review').length;
  return waiting ? `${waiting} to review` : `${items.length} in review, none waiting for you`;
}

export interface Look {
  /** The name of the icon (one of VS Code's own). */
  icon: string;
  /** The name of the colour in VS Code's themes. */
  color: string;
  /** The same mark as one character. */
  badge: string;
  says: string;
}

/** The six marks of a file. */
export type Mark = 'waits' | 'checked' | 'changed' | 'deleted' | 'approved' | 'back';

const YELLOW = 'list.warningForeground';
const GREEN = 'gitDecoration.addedResourceForeground';
const RED = 'list.errorForeground';

/** The look of each mark, in the order the legend lists them. */
export const SIGNS: Record<Mark, Look> = {
  waits: { icon: 'circle-large-filled', color: YELLOW, badge: '●', says: 'Needs your review' },
  checked: { icon: 'pass-filled', color: YELLOW, badge: '◎', says: 'Needs your review; an agent of another type checked it as it is now' },
  changed: { icon: 'record', color: YELLOW, badge: '◉', says: 'Changed since your decision: needs your review again' },
  deleted: { icon: 'trash', color: YELLOW, badge: '✕', says: 'Deleted: approve the deletion or comment on what it held' },
  approved: { icon: 'check', color: GREEN, badge: '✓', says: 'Approved' },
  back: { icon: 'arrow-left', color: RED, badge: '←', says: 'Back with the agent: commented or rejected' },
};

/** The marks that wait for master: a folder counts them. */
export const WAITING_MARKS: ReadonlySet<Mark> = new Set<Mark>(['waits', 'checked', 'changed', 'deleted']);

/** The last comment the hub holds is master's quick reject, sent: no words, no anchor. Where the file stands: its row says `rejected` by it. */
export const isRejected = (item: Item): boolean => {
  const last = item.comments.at(-1);
  return item.state === 'commented' && !!last && last.text === 'rejected' && !last.anchor;
};

/** What of a file waits in the window, not sent: how many comments (Explains and Approves on lines among them), and whether a reject. */
export interface Local {
  unsent?: number;
  rejected?: boolean;
}

const localOf = (local: number | Local): Local => (typeof local === 'number' ? { unsent: local } : local);

/**
 * The mark of an item, in this order: approved, back with the agent (commented, or a reject not
 * sent), deleted, changed since master's decision, checked, waits. Undefined for a state the
 * plugin does not know.
 */
export function markOf(item: Item, local: number | Local = 0): Mark | undefined {
  if (item.state === 'approved') return 'approved';
  if (item.state === 'commented' || localOf(local).rejected) return 'back';
  if (item.state !== 'needs_review') return undefined;
  if (isGone(item)) return 'deleted';
  if (lastDecision(item)) return 'changed';
  if (item.check) return 'checked';
  return 'waits';
}

/** The look of a row: its mark's. */
export const lookOf = (item: Item, local: number | Local = 0): Look | undefined => {
  const mark = markOf(item, local);
  return mark && SIGNS[mark];
};

/**
 * What a row says beside its name: mostly what the icon does not. `local` is what of the file
 * waits in the window: how many of master's comments on it wait to be sent, and whether a reject.
 *
 * - `new`: it stands nowhere in what it is compared with;
 * - `deleted` (`deleted, approved` once master approved the deletion);
 * - a reject: `rejected · not sent`, or `rejected` once sent;
 * - an approval: `approved · not sent` while the hub holds it, with its note, `approved without a
 *   check` when no clean check stood on it, and once sent the note until the agent settles it;
 * - a file that waits: `changed since your approval` (or `your comments`) when it came back,
 *   `no agent marked it`, or `changed since cc marked it`; then `checked by cx`, or `not checked`;
 * - master's comments on it not sent (`2 not sent`); `cannot be read now`.
 *
 * A comment master sent is said nowhere on the row ("the comments will be cleaned when it was sent
 * to the agent"): the hub keeps it for the worktree's holder, and the row says only where the file
 * stands (back with the agent, `rejected`, `changed since your comments`).
 */
export function shortRow(item: Item, local: number | Local = 0): string {
  const { unsent = 0, rejected = false } = localOf(local);
  const parts: string[] = [];
  const gone = isGone(item);
  if (comparedOf(item) === 'new' && !gone) parts.push('new');
  if (gone) parts.push(item.state === 'approved' ? 'deleted, approved' : 'deleted');
  if (rejected) parts.push('rejected · not sent');
  else if (isRejected(item)) parts.push('rejected');
  const noteOpen = item.state === 'approved' && !!noteWaiting(item);
  if (item.state === 'approved') {
    const approved = item.unchecked ? 'approved without a check' : 'approved';
    if (item.held) {
      parts.push(gone && approved === 'approved' ? 'not sent' : `${approved} · not sent`);
      if (item.note) parts.push(`note: ${item.note}`);
    } else if (noteOpen) {
      parts.push(item.hash && item.hash !== item.base ? `${approved} · changed as your note asked` : `${approved} · note waits for the agent`);
    } else if (item.unchecked) parts.push(approved);
  }
  if (item.state === 'needs_review' && !gone && !rejected) {
    const last = lastDecision(item);
    if (last) parts.push(last === 'approved' ? 'changed since your approval' : 'changed since your comments');
    else if (!item.marked) parts.push(item.by ? `changed since ${item.by} marked it` : 'no agent marked it');
    parts.push(item.check ? `checked by ${item.check.by}` : 'not checked');
  }
  if (unsent) parts.push(`${unsent} not sent`);
  if (!item.hash) parts.push('cannot be read now');
  else if (item.state === 'approved' && !gone && item.hash !== item.base && !noteOpen) parts.push('changed since your approval');
  return parts.join(' · ');
}

/** The tooltip of a row: the item, its mark in words, the row's words, who put it in review, and when it last changed. */
export function describe(item: Item, local: number | Local = 0): string {
  const lines = [item.item, lookOf(item, local)?.says ?? item.state];
  const row = shortRow(item, local);
  if (row) lines.push(row);
  lines.push(item.by ? `Put in review by ${item.by}; last change ${when(item.at)}` : `Changed with no agent's mark; last change ${when(item.at)}`);
  return lines.join('\n');
}

// ---- folders --------------------------------------------------------------------------------

/** What lies under a folder, however deep, by mark. */
export interface FolderCount {
  /** Files that wait for master: waits, checked, changed, deleted. */
  waiting: number;
  /** Files back with the agent: commented, or rejected and not sent. */
  back: number;
  approved: number;
  /** Every file under it. */
  total: number;
}

/** The most a folder's badge says: VS Code's badges are two characters. */
export const FOLDER_MAX = 99;

/** The three marks of a folder, for the legend. */
export const FOLDER_SIGNS = {
  waiting: { color: YELLOW, says: 'How many files under it wait for your review (up to 99)' },
  back: { icon: 'arrow-left', color: RED, badge: '←', says: 'None waits; a file under it is back with the agent', description: 'sent back' },
  approved: { icon: 'check', color: GREEN, badge: '✓', says: 'None waits; every file under it is approved', description: 'all approved' },
} as const;

/**
 * A folder's mark and row words. While the worktree is back with its agent, only the marks of
 * folders where none waits are shown.
 */
export function folderSign(c: FolderCount | undefined, backWithAgent = false): (Look & { description: string }) | undefined {
  if (!c) return undefined;
  if (c.waiting) {
    if (backWithAgent) return undefined;
    const n = Math.min(c.waiting, FOLDER_MAX);
    return {
      icon: 'folder',
      color: YELLOW,
      badge: String(n),
      says: c.waiting === 1 ? '1 file under it waits for your review' : `${c.waiting} files under it wait for your review`,
      description: `${c.waiting} to review`,
    };
  }
  if (c.back) return { ...FOLDER_SIGNS.back };
  if (c.total && c.approved === c.total) return { ...FOLDER_SIGNS.approved };
  return undefined;
}

/** The words of the command What the Marks Mean: the six marks of a file and the three of a folder. */
export function legend(): { files: string[]; folders: string[] } {
  return {
    files: (Object.keys(SIGNS) as Mark[]).map((m) => `${SIGNS[m].badge}  ${SIGNS[m].says}`),
    folders: [`3  ${FOLDER_SIGNS.waiting.says}`, `${FOLDER_SIGNS.back.badge}  ${FOLDER_SIGNS.back.says}`, `${FOLDER_SIGNS.approved.badge}  ${FOLDER_SIGNS.approved.says}`],
  };
}
