// The words and marks of an item, from the hub's facts: who put it in review ("Marked by Codex", or
// "No agent marked it: the file changed"), "Changed since you approved it", a deletion that waits,
// evidence ("Read, not decided on"), a check ("Checked by Claude Code · 3 min ago", or, where the
// hub's gate stands, "No check stands on it"), "Approved without a check". Read by the review's head,
// the tree and the inbox. Plain: an item in, words out.
import { clientName } from './inbox.ts';
import { docPathOf } from './names.ts';
import { ago } from './text.ts';
import type { Item } from './types.ts';

/** One fact of an item: `mark` names it (the tree's mark and the head's pill read it), `words` say it, `long` says it
 *  whole, for a title. */
export interface Fact { mark: FactMark; words: string; long?: string }
export type FactMark = 'changed' | 'gone' | 'evidence' | 'standing' | 'checked' | 'nocheck' | 'unchecked';

/** The words for a version no check stands on. */
export const NO_CHECK_LONG = 'No check stands on this version: no agent checked the file as it is now, and you have not approved it as it is.';

/** No agent put the item in review as it is now: the file changed by itself (every changed file waits). */
export const unmarked = (it: Item): boolean => it.state === 'needs_review' && (!it.by || it.marked === false);

/** Who put the item in review, for its head: "Marked by Codex", or "No agent marked it: the file changed"; for an item
 *  that left review, "by Codex", or nothing when no agent is named. */
export function byWords(it: Item): string {
  if (unmarked(it)) return 'No agent marked it: the file changed';
  if (!it.by) return '';
  return it.state === 'needs_review' ? `Marked by ${clientName(it.by)}` : `by ${clientName(it.by)}`;
}

/** The same, short, for a row of a list: "by Codex", or "no agent marked it". */
export const byShort = (it: Item): string => (unmarked(it) ? 'no agent marked it' : it.by ? `by ${clientName(it.by)}` : '');

/** Whether the hub's gate stands on the item (contract, "Checks"): code, and a file under `openspec/experiments/`. An
 *  agent's mark of such an item needs a clean check of another type; master is never gated. */
export const gated = (it: Pick<Item, 'item' | 'kind'>): boolean => it.kind === 'code' || !!docPathOf(it.item)?.startsWith('experiments/');

/** Whether the warning "No check stands on it" stands on the item: a gated document in review as a file, and no check
 *  stands on it as it is now. */
export const noCheckStands = (it: Item): boolean =>
  gated(it) && it.state === 'needs_review' && !it.check && !it.gone && it.kind !== 'outer' && it.kind !== 'code';

/** What a paper's PDF open for comments is, in a sentence. */
export const STANDING_LONG = 'The paper\'s PDF is open for your comments at any time, and waits for no approval: the writer works each comment into its section, and puts the PDF in review when the paper is done.';

/** The facts of an item, in the order the head shows them. `now`: the clock, for a test. */
export function factsOf(it: Item, now: number = Date.now()): Fact[] {
  const out: Fact[] = [];
  if (it.state === 'evidence') {
    out.push({ mark: 'evidence', words: 'Read, not decided on', long: 'Evidence: a record of an experiment or a finding. You read it and comment on it; you decide nothing on it.' });
    return out;
  }
  if (it.state === 'standing') {
    out.push({ mark: 'standing', words: 'Waits for no approval', long: STANDING_LONG });
    return out;
  }
  if (it.gone && it.state === 'needs_review') out.push({ mark: 'gone', words: 'Deleted · waits for you', long: 'The file was deleted: approve the deletion, or comment on what it held.' });
  else if (it.state === 'needs_review' && it.last === 'approved') out.push({ mark: 'changed', words: 'Changed since you approved it' });
  else if (it.state === 'needs_review' && it.last === 'commented') out.push({ mark: 'changed', words: 'Changed since you sent it back' });
  if (it.check) { const by = clientName(it.check.by); out.push({ mark: 'checked', words: `Checked by ${by} · ${ago(it.check.at, now)}`, long: `${by} checked the file as it is now, ${ago(it.check.at, now)}.` }); }
  else if (noCheckStands(it)) out.push({ mark: 'nocheck', words: 'No check stands on it', long: NO_CHECK_LONG });
  if (it.state === 'approved' && it.unchecked) out.push({ mark: 'unchecked', words: 'Approved without a check', long: 'You approved it while no check stood on it.' });
  return out;
}
