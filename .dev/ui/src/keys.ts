// The page's keys, the part that only reads: how a press reads as a key, whether a key may act where
// master is (the guards), the list the ? key opens, the order j, k, [ and ] walk, and the words a
// key says when it cannot act. Nothing here acts: src/ui/keys.tsx does, through the store.
//
// An input method (fcitx, Sogou, IBus, in its Chinese mode) can take a letter before the page sees
// it: the browser then reports the press as "Process" (key code 229), not as the letter, even where
// no box is open. Caps Lock makes "a" read "A". Either way the keys would do nothing. A press is read
// here by the key itself where the browser names it, and by the place of the key on the keyboard
// (`code`) where an input method hid it; a capital typed under Caps Lock (the browser says Caps Lock
// is on, and Shift is not held) reads as its small letter, while any other capital stays a capital.
import { buildTree, isDocItem, ordered } from './tree.ts';
import type { Item, Kind, TreeFile } from './types.ts';

/** The press is the input method's: it chooses, confirms or cancels the text being composed. */
export function compositionKey(e: { key: string; keyCode?: number; isComposing?: boolean }): boolean {
  return !!e.isComposing || e.keyCode === 229 || e.key === 'Process';
}

export interface Press { key: string; code: string; keyCode?: number; isComposing?: boolean; shiftKey?: boolean; getModifierState?: (key: string) => boolean }

const capsLock = (e: Press): boolean => !!e.getModifierState?.('CapsLock');

/** Keys the page reads, by their place on the keyboard, for a press an input method hid (without and with Shift). */
const PLACE: Record<string, readonly [string, string]> = {
  BracketLeft: ['[', '{'], BracketRight: [']', '}'], Minus: ['-', '_'], Equal: ['=', '+'], Slash: ['/', '?'],
  NumpadAdd: ['+', '+'], NumpadSubtract: ['-', '-'], Escape: ['Escape', 'Escape'], Enter: ['Enter', 'Enter'],
};

/** The key as the page reads it: the letter or sign, lower case for a letter typed under Caps Lock; '' when nothing
 *  tells it, and for an Enter or Escape the input method takes. */
export function pageKey(e: Press): string {
  if (e.isComposing || (compositionKey(e) && ['Enter', 'NumpadEnter', 'Escape'].some((k) => k === e.code || k === e.key))) return '';
  const hidden = compositionKey(e) || e.key === 'Unidentified';
  if (!hidden) return /^[A-Z]$/.test(e.key) && !e.shiftKey && capsLock(e) ? e.key.toLowerCase() : e.key;
  const letter = /^Key([A-Z])$/.exec(e.code);
  if (letter) return e.shiftKey ? letter[1]! : letter[1]!.toLowerCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
  if (digit) return e.shiftKey && e.code.startsWith('Digit') ? '' : digit[1]!;
  const sign = PLACE[e.code];
  return sign ? sign[e.shiftKey ? 1 : 0] : '';
}

/** Where a press lands, for the guards. `mod`: Ctrl, Alt or Meta is held. `field`: the focus is in a box master types
 *  in. `card`: the focus is in a question card, whose keys are its own. `writing`: a comment is being written.
 *  `marking`: a region is being drawn on a PDF. `pop`: the list of keys or the settings is open. */
export interface Where { key: string; mod: boolean; field: boolean; card: boolean; writing: boolean; marking: boolean; pop: boolean }

/** What the page does with a press: nothing (`skip`), open or close the list of keys, close what is open, or `act`. */
export function gate(p: Where): 'skip' | 'toggle-list' | 'close-list' | 'act' {
  if (p.mod || !p.key) return 'skip';
  if (p.pop) return p.key === 'Escape' ? 'close-list' : p.key === '?' && !p.field ? 'toggle-list' : 'skip';
  if (p.field || p.card || p.writing || p.marking) return 'skip';
  if (p.key === '?') return 'toggle-list';
  if (p.key === 'Escape') return 'skip';                // the composer and the drawing of a region close by their own Escape
  return 'act';
}

/** Every key the page's dispatch takes (src/ui/keys.tsx). */
export const ACTS = ['a', 'r', 's', 'j', 'k', ']', '[', 'h', 'n', 'p', 'f', 'i', '+', '=', '-', '0', '1', 'l', 'u', '?', 'Escape'] as const;
/** Keys that act once however long they are held: a key's repeats decide, send, flip or go up nothing more. */
export const ONCE = new Set(['a', 'r', 's', 'u', 'h', 'f']);

/** The rows of the list of keys: the keys each row names (as the dispatch reads them), how the row shows them, what they do. */
export const KEYS: readonly { keys: readonly string[]; shown: string; what: string }[] = [
  { keys: ['a'], shown: 'a', what: 'Approve the open item as shown, final at once; its unsent comments go with the Send; then the next item waiting for you' },
  { keys: ['r'], shown: 'r', what: 'Reject the open item, with no words, waiting for the Send (unsent comments send it back as they are); then the next item waiting for you' },
  { keys: ['s'], shown: 's', what: 'Send the feedback of this project, or of every project' },
  { keys: [], shown: 'Alt+A', what: 'On selected words or a drawn region: approve that passage alone' },
  { keys: [], shown: 'Alt+E', what: 'On selected words or a drawn region: ask for that passage to be explained' },
  { keys: ['j', 'k'], shown: 'j / k', what: 'The next / previous item of this project that waits for you; from a worktree’s page, the worktree’s first / last' },
  { keys: [']', '['], shown: '] / [', what: 'The next / previous file of the tree the file shown lies in' },
  { keys: ['h'], shown: 'h', what: 'Show or hide what changed since your approval' },
  { keys: ['n', 'p'], shown: 'n / p', what: 'The next / previous change' },
  { keys: ['f'], shown: 'f', what: 'On a changed PDF page, or a changed picture in Blink: flip between the version you approved and now' },
  { keys: ['i'], shown: 'i', what: 'The PDF’s changes since your approval, as a list' },
  { keys: ['+', '=', '-'], shown: '+ / −', what: 'Zoom the PDF or the picture in / out' },
  { keys: ['0'], shown: '0', what: 'Fit the PDF to the width, or the picture to the pane' },
  { keys: ['1'], shown: '1', what: 'The PDF or the picture at 100%, its own size' },
  { keys: ['l'], shown: 'l', what: 'On a LaTeX source: both columns, the source alone, or the PDF alone, in turn' },
  { keys: ['u'], shown: 'u', what: 'Up one level: a file to its worktree, a worktree to its project, a project to the inbox' },
  { keys: ['?'], shown: '?', what: 'Open or close this list' },
  { keys: ['Escape'], shown: 'Esc', what: 'Close this list or the settings; also the comment being written and the drawing of a region' },
  { keys: [], shown: 'Ctrl+Enter', what: 'Add the comment being written, or send the answer being written' },
  { keys: [], shown: 'A B… 1–9', what: 'In a question card: choose or unchoose that option' },
];

/** Every place of a project j and k walk: worktree by worktree, by name, each one's documents in the order its tree
 *  draws them; then the outer things, oldest first (no tree draws them). Code is VS Code's and is never among them.
 *  `filesOf`: the files of a worktree's tree as the page holds them (none for a tree it has not read: the worktree's
 *  items then stand in the order of their paths). */
export function placeOrder(items: readonly Item[], filesOf: (worktree: string) => readonly TreeFile[]): string[] {
  const worktrees = [...new Set(items.filter(isDocItem).map((x) => x.worktree))].sort();
  const docs = worktrees.flatMap((wt) => treeFiles(filesOf(wt), items, wt));
  const outer = items.filter((x) => x.kind === 'outer').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.item < b.item ? -1 : 1)).map((x) => x.item);
  return [...docs, ...outer];
}

/** The files of one tree (a worktree's, or with '' the merged docs'), by their names, in its order: what [ and ] walk. */
export const treeFiles = (files: readonly TreeFile[], items: readonly Item[], worktree: string): string[] => ordered(buildTree(files, items, worktree)).map((e) => e.name);

/** Whether an item waits for master's decision: in review, and not code. `unsent`: master's comments or reject on it
 *  that wait for the Send, which decide it already: j and k pass over it. */
export const waits = (it: Item | undefined, unsent = 0): boolean => !!it && it.state === 'needs_review' && it.kind !== 'code' && !unsent;

/** j and k: the next (1) or previous (-1) place that waits, around the ends, passing the current one; from a place not in
 *  the order (a project's page: ''), the first or the last that waits. Null when no other place waits. */
export function nextWaiting(order: readonly string[], waiting: (path: string) => boolean, current: string, by: 1 | -1): string | null {
  const n = order.length, i = order.indexOf(current);
  let at = i >= 0 ? i : by > 0 ? -1 : n;
  for (let step = 0; step < n; step++) {
    at = ((at + by) % n + n) % n;
    const p = order[at]!;
    if (p !== current && waiting(p)) return p;
  }
  return null;
}

/** [ and ]: the next or previous file, with no wrap; from a place not in the list, the first (1) or the last (-1). */
export function neighbour(files: readonly string[], current: string, by: 1 | -1): string | null {
  const i = files.indexOf(current);
  if (i < 0) return (by > 0 ? files[0] : files[files.length - 1]) ?? null;
  return files[i + by] ?? null;
}

/** What a decision key looks at: the item shown (its kind and state) and how far it was read. */
export interface Shown { item: string; kind: Kind; state: Item['state']; ro: boolean; status: 'loading' | 'ready' | 'failed' | 'none' }

/** Why a or r cannot act on the item shown, in words; '' when it may. `unsent`: the comments not sent yet. */
export function decideWhy(act: 'approve' | 'reject', it: Shown, unsent: number): string {
  if (it.kind === 'code') return 'Code is reviewed in VS Code.';
  if (it.state === 'evidence') return `${it.item} is evidence: you read it and decide nothing on it.`;
  if (it.state === 'standing') return `${it.item} is open for your comments and waits for no decision: comment on it, and Send.`;
  if (it.ro) return `${it.item} is not in review: there is nothing to decide on.`;
  if (it.status === 'none' || it.status === 'loading') return `${it.item} is still being read: press the key again once it is shown.`;
  if (it.status === 'failed') return `${it.item} cannot be read now, so it cannot be decided: reload it.`;
  if (act === 'approve') return it.state === 'approved' ? `${it.item} is approved already${unsent ? `: ${unsent === 1 ? 'its comment goes' : `its ${unsent} comments go`} with the Send` : ''}.` : '';
  if (it.state === 'approved') return `${it.item} is approved: nothing waits to be rejected.`;
  return '';
}

/** The words after a decision by key, when no other item of the project waits. */
export const nothingLeft = (project: string): string => `Nothing is left to decide in ${project}.`;
/** j or k with no other item waiting. */
export const onlyLeft = (item: string, project: string): string => `${item} is the only item left to decide in ${project}.`;

/** Why h, n or p cannot act on the review shown, in words; '' when its diff can be switched. `state`: what the head's diff
 *  box says (`changed`, `first`, `same`, `none`, `ro`, `stale`, `reading`); `why`: the viewer's reason for `none`. */
export function noDiffWhy(kind: Kind, item: string, state: string | undefined, why = ''): string {
  if (kind === 'outer') return `${item} is an outer thing: it has no diff.`;
  if (kind === 'code') return 'Code is reviewed in VS Code: h switches its diff there.';
  switch (state) {
    case 'changed': return '';
    case 'first': return `${item} was never approved: there is no earlier version to compare it with.`;
    case 'same': return kind === 'pdf' ? `Every page of ${item} reads as in the version you approved.`
      : kind === 'latex' ? `${item} and its PDF read as you approved them.` : `${item} reads as you approved it.`;
    case 'none': return why;
    case 'ro': return `${item} is not in review: there is no approved version to compare it with.`;
    case 'stale': return 'The changes do not fit the text shown: reload it.';
    default: return kind === 'pdf' ? 'The pages are still being compared.' : 'The changes are still being read.';
  }
}
