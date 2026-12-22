// How a worktree's review is named to master: its view's title says `add-head: code review`, and
// every sentence that names it `the code review of add-head`. No VS Code here.

import type { Place } from './place.ts';

/** The view's title: `add-head: code review`. */
export const reviewTitle = (place: Pick<Place, 'worktree'>): string => `${place.worktree}: code review`;

/** The review in a sentence: `the code review of add-head`. */
export const reviewWhere = (place: Pick<Place, 'worktree'>): string => `the code review of ${place.worktree}`;
