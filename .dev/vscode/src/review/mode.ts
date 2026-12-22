// How a code file of the review is shown, master's choice: the diff against what the file is
// compared with (what master approved, or, never approved, the start of its branch), or the file as
// it is now, alone and whole. h (or Alt+H) switches it. A new file has no diff and is always shown
// alone; a deleted one is shown as what it held. No VS Code here: the choice is kept in VS Code's
// globalState, one for every window (src/extension.ts).

import type { Compared } from '../hub/facts.ts';

export type CodeMode = 'diff' | 'now';

/** The globalState key the choice is kept under. */
export const MODE_KEY = 'hubReview.codeMode';

/** The choice kept; the diff when nothing (or nothing known) was kept. */
export function modeOf(kept: unknown): CodeMode {
  return kept === 'now' ? 'now' : 'diff';
}

export function flip(mode: CodeMode): CodeMode {
  return mode === 'diff' ? 'now' : 'diff';
}

/** What a file is opened as: a new file (compared with nothing) is shown now, whatever the choice. */
export function openAs(mode: CodeMode, compared: Compared): 'diff' | 'now' {
  return compared === 'new' ? 'now' : mode;
}

/** What the diff is against, in words: `what you approved`, `the start of its branch`. */
export function against(compared: Compared | undefined): string {
  return compared === 'baseline' ? 'the start of its branch' : 'what you approved';
}

/** The title of a diff's tab: `loss.py (approved ↔ now)`, `loss.py (start of the branch ↔ now)`. */
export function diffTitle(name: string, compared: Compared): string {
  return `${name} (${compared === 'baseline' ? 'start of the branch' : 'approved'} ↔ now)`;
}
