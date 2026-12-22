// The words of what waits to be sent and of what a Send carried. No VS Code here.

import type { Sent, Waiting } from './model.ts';

/** "1 comment", "3 comments". */
export const count = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What waits to be sent, as the view's description says it: `3 comments, 1 reject, 2 approvals`; '' when nothing. */
export function waitingWords(w: Waiting): string {
  return [w.comments && count(w.comments, 'comment'), w.rejects && count(w.rejects, 'reject'), w.approvals && count(w.approvals, 'approval')].filter(Boolean).join(', ');
}

/**
 * What stays not sent after a refused Send, as a sentence: `Nothing was sent: your 4 comments on 3
 * files and 4 approvals stay not sent.` A reject is one of the comments here, as the hub keeps it.
 */
export function stayWords(w: Waiting): string {
  const comments = w.comments + w.rejects;
  const parts = [comments && `${count(comments, 'comment')} on ${count(w.files, 'file')}`, w.approvals && count(w.approvals, 'approval')].filter(Boolean);
  if (!parts.length) return 'Nothing was sent.';
  const one = parts.length === 1 && (comments === 1 || w.approvals === 1);
  return `Nothing was sent: your ${parts.join(' and ')} ${one ? 'stays' : 'stay'} not sent.`;
}

/**
 * The notice after a Send: `Sent to the code review of add-head: 4 comments on 3 files (1 reject, 1
 * explain) and 4 approvals. Its holder, cx, is told once.` `where` names the worktree; `told` says
 * who it reaches (src/review/worktree.ts).
 */
export function sentWords(where: string, sent: Sent, told: string): string {
  const kinds = [
    sent.rejects && count(sent.rejects, 'reject'),
    sent.explains && count(sent.explains, 'explain'),
    sent.approves && (sent.approves === 1 ? '1 passage approved' : `${sent.approves} passages approved`),
  ].filter(Boolean);
  const comments = sent.comments ? `${count(sent.comments, 'comment')} on ${count(sent.files, 'file')}${kinds.length ? ` (${kinds.join(', ')})` : ''}` : '';
  const parts = [comments, sent.approvals && count(sent.approvals, 'approval')].filter(Boolean);
  return `Sent to ${where}: ${parts.join(' and ') || 'nothing new'}. ${told}`;
}
