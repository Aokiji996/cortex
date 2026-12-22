// What the review of a LaTeX source says of its document's build. The hub builds a document's PDF by
// itself whenever a file it is built from changes (contract, "Builds") and answers the build's
// state: `built`, `waiting`, `building` or `failed`. A built document needs no word: its PDF is
// shown. Pure: no state, no request.
import { shortName } from './names.ts';
import type { Build } from './types.ts';

/** The words for a build that is not `built`. `state`: `building` for a build that waits or runs, `failed` for one
 *  that failed. `errors`: a failed build's error lines, as the hub took them from the log. */
export interface BuildSays { state: 'building' | 'failed'; text: string; errors: string[] }

/** What the review says of the build of the document a latex item belongs to. `shown`: a PDF is shown beside the
 *  source (the one from before this build). Null: nothing to say: the document is built, or the hub builds none. */
export function buildSays(b: Build | null, shown: boolean): BuildSays | null {
  if (!b || b.state === 'built') return null;
  const name = (path: string) => shortName(`${b.worktree}:${path}`);
  if (b.state === 'failed') {
    return {
      state: 'failed',
      text: `The build of ${name(b.document)} failed. ${shown ? 'The PDF shown is the last good one.' : 'There is no PDF yet.'}`,
      errors: (b.errors ?? []).filter((line) => typeof line === 'string'),
    };
  }
  if (b.state !== 'waiting' && b.state !== 'building') return null;      // a state this page does not know: no word
  return {
    state: 'building',
    text: shown ? 'This PDF is being built anew. The one shown is from before the last change.' : `${name(b.pdf)} is being built. There is no PDF yet.`,
    errors: [],
  };
}

/** Whether two answers of the hub say the same of a build: nothing is drawn anew for the same words. */
export function sameBuild(a: Build | null, b: Build | null): boolean {
  if (!a || !b) return a === b;
  return a.worktree === b.worktree && a.document === b.document && a.pdf === b.pdf && a.state === b.state && a.since === b.since
    && (a.errors ?? []).join('\n') === (b.errors ?? []).join('\n');
}

/** The build among a hub's answer that is a build at all; null for none, or for an answer of another shape. */
export function firstBuild(list: unknown): Build | null {
  if (!Array.isArray(list)) return null;
  for (const x of list) {
    const b = x as Partial<Build> | null;
    if (b && typeof b.document === 'string' && typeof b.pdf === 'string' && typeof b.state === 'string') {
      return { worktree: typeof b.worktree === 'string' ? b.worktree : '', document: b.document, pdf: b.pdf, state: b.state, since: typeof b.since === 'string' ? b.since : '',
        ...(Array.isArray(b.errors) ? { errors: b.errors } : {}), ...(Array.isArray(b.undefined) ? { undefined: b.undefined } : {}) };
    }
  }
  return null;
}
