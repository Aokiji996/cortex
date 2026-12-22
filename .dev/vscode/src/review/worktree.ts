// What the view says of the worktree itself, from its entry in the hub's list (`GET …/worktrees`):
// the agent that holds it and since when, how many things master sent that its holder has not
// read, and whether it is settled. And what a window's folder is when it is no worktree. No VS
// Code here.

import type { Holder, Worktree } from '../hub/types.ts';
import type { Found } from './place.ts';
import { count } from './sent.ts';

/** The CLI behind an agent's type. */
const CLIS: Record<string, string> = { cc: 'Claude Code', cx: 'Codex', ag: 'Antigravity' };

/** An agent's type with the CLI it names: `cx (Codex)`; a type this plugin does not know as it is. */
export const typeWords = (client: string): string => (CLIS[client] ? `${client} (${CLIS[client]})` : client);

/** A time as master reads it; as it was written when it is no time. */
export const when = (at: string): string => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString();
};

/** Who holds the worktree: `Held by cx (Codex) since …`, or that no agent does. */
export function holderWords(holder: Holder | null): string {
  if (!holder) return 'No agent holds it';
  return `Held by ${typeWords(holder.client)}${holder.since ? ` since ${when(holder.since)}` : ''}`;
}

/** What master sent and the holder has not read: `3 things you sent are not read yet (since …)`; that nothing is, when none. */
export function unreadWords(w: Pick<Worktree, 'unread' | 'unread_since' | 'holder'>): string {
  if (!w.unread) return 'nothing you sent is unread';
  const since = w.unread_since ? ` (since ${when(w.unread_since)})` : '';
  const things = `${count(w.unread, 'thing')} you sent`;
  if (!w.holder) return `${things} ${w.unread === 1 ? 'waits' : 'wait'} for the agent that takes it${since}`;
  return `${things} ${w.unread === 1 ? 'is' : 'are'} not read yet${since}`;
}

/** Whether the worktree is settled: every item of it approved and sent, none holding comments, none whose note waits. */
export const settledWords = (settled: boolean): string => (settled ? 'settled: all approved and sent' : 'not settled');

/** The line of the worktree in the view: its holder, what its holder has not read, and whether it is settled. */
export function worktreeLine(w: Pick<Worktree, 'holder' | 'unread' | 'unread_since' | 'settled'>): string {
  return `${[holderWords(w.holder), unreadWords(w), settledWords(w.settled)].join(' · ')}.`;
}

/** The notice after a Send that left the worktree settled: the coordinator merges it then, with no other word of master's. */
export const settledNotice = (worktree: string): string => `${worktree}: all approved and sent: the coordinator merges it.`;

/** Who a Send of the worktree reaches, as its notice ends: the holder is woken once, or what was sent waits for the agent that takes the worktree. */
export function toldWords(holder: Holder | null | undefined): string {
  if (holder === null) return 'No agent holds it: what you sent waits for the one that takes it.';
  return holder ? `Its holder, ${holder.client}, is told once.` : 'Its holder is told once.';
}

/** Why a window shows no review, in a sentence; undefined when it shows one. */
export function noReviewWords(found: Found, folders: number): string | undefined {
  if (found.is === 'worktree') return undefined;
  if (found.is === 'main') return `This window's folder is the main checkout of ${found.project}: the main checkout is not reviewed; open a worktree.`;
  return folders ? "This window's folder is no worktree of any project." : 'This window has no folder open.';
}
