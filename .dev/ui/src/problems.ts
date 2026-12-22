// A project's problems, in master's word: "manytimes I dont know it have the questions need to
// answer when review the project docs, add 'problem N' to show how many problmes this project
// have". A problem is a question of the project that master has not answered, as the inbox lists
// it; nothing else is one (no file to review, no notice). The chip that says it is ui/problems.tsx.
// A question belongs to the worktree it was asked from: it counts on that worktree's row and page,
// and on the project's row. Pure: no state, no request.
import { plural } from './text.ts';
import type { InboxEntry, Question } from './types.ts';

/** A project's problems: its questions not answered, in the inbox's own order (the hub's: oldest first), so the first
 *  is the one to answer first. With `worktree`, those asked from that worktree alone. */
export function problemsOf(inbox: readonly InboxEntry[], project: string, worktree?: string): Question[] {
  const out: Question[] = [];
  for (const e of inbox) {
    if (e.type !== 'question' || e.question.project !== project || e.question.answer) continue;
    if (worktree === undefined || e.question.worktree === worktree) out.push(e.question);
  }
  return out;
}

/** What the chip reads: master's wording, also for more than one. */
export const problemLabel = (n: number): string => `problem ${n}`;

/** The chip in a sentence, for its title: "2 questions of mdq wait for your answer"; on a worktree's row, "1 question of
 *  mdq from add-head waits for your answer". */
export function problemWords(n: number, project: string, worktree = ''): string {
  return `${plural(n, 'question')} of ${project}${worktree ? ` from ${worktree}` : ''} wait${n === 1 ? 's' : ''} for your answer`;
}
