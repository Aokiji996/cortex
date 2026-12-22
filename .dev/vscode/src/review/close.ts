// Whether the window closes after `s` sent the worktree's feedback, ported from the older Hub
// Review 0.13.8 (`src/review/send-feedback.ts`, `windowStaysOpen` and `shellHasChildren`). The
// window closes, as the old one did, only when nothing of the worktree is left to review, and
// nothing else of master's could be lost or cut short by closing it. No VS Code here.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { count } from './sent.ts';

/** Why the window stays open when files still wait after a Send. */
export function waitingToCloseWords(waiting: number, backWithAgents: boolean): string {
  return backWithAgents ? 'there is still code waiting for your review' : `${count(waiting, 'file')} still ${waiting === 1 ? 'waits' : 'wait'} for your review`;
}

/** What runs in the window: the name of a terminal whose program runs, a debug session, a task. */
export interface Activity {
  terminal?: string;
  debug: boolean;
  task: boolean;
}

/**
 * Why the window stays open after a Send, in words that end "The window stays open: …"; undefined
 * when it may close. `root` is the worktree's folder; `folders` the window's folders;
 * `openedForReview` whether a link or the picker opened this window for the review.
 */
export function windowStaysOpen(
  root: string,
  folders: readonly { uri: { scheme: string; fsPath: string } }[] | undefined,
  openedForReview: boolean,
  dirty: boolean,
  activity?: Activity,
): string | undefined {
  if (dirty) return 'an editor has unsaved changes';
  if (activity?.terminal) return `a program is running in the terminal ${activity.terminal}`;
  if (activity?.debug) return 'a debug session is running';
  if (activity?.task) return 'a task is running';
  const alone = folders?.length === 1 && folders[0].uri.scheme === 'file' && path.relative(root, folders[0].uri.fsPath) === '';
  if (!alone || !openedForReview) return 'this window was not opened for the review';
  return undefined;
}

/** Does a terminal's shell have a program running under it? A terminal whose process cannot be read counts as one that may. */
export async function shellHasChildren(pid: number | undefined, read = (file: string) => readFile(file, 'utf8')): Promise<boolean> {
  if (!pid) return true;
  try {
    return !!(await read(`/proc/${pid}/task/${pid}/children`)).trim();
  } catch {
    return true;
  }
}
