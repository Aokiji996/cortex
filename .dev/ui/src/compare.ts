// What a review compares the file shown with. One place decides it, so the approved version (a
// file master approved before), the baseline (what a file never approved is compared with: its
// content at the merge base, what is merged) and the text this browser kept at the Send of
// comments (src/commented.ts) meet here:
//
// | The item | Compared with |
// |---|---|
// | approved before (`base` set) | what master approved |
// | never approved, with a text kept at the Send of comments on it, and another hash now | that text: "since your comments" |
// | never approved, otherwise | the baseline (`file?base=1` answering `X-Hub-Base: baseline`); 404: a new file, shown whole |
// | never approved, and the hub says it is not in the baseline (`baseline: false`) | nothing: a new file, shown whole, with no request |
// | evidence | nothing: read, never decided on, shown whole |
// | a paper's PDF open for comments (`standing`), with a PDF kept at the Send of comments on it, and another hash now | that PDF: "since your comments" (store-open.ts, `pdfBaseOf`) |
import { commentedOf } from './commented.ts';
import type { Item } from './types.ts';

/** What the file shown is compared with:
 *  - `approved`: the bytes master last approved (`file?base=1`, or the hub's `diff`);
 *  - `baseline`: for a file never approved, what the hub compares it with (`file?base=1` answering
 *    `X-Hub-Base: baseline`; 404 when the file is new, and it is shown whole);
 *  - `commented`: the text master was shown when the comments on it were sent, and its hash;
 *  - `new`: never approved, and not in the baseline: a new file, shown whole;
 *  - `none`: nothing; the file is shown whole. */
export type Against =
  | { against: 'approved' }
  | { against: 'baseline' }
  | { against: 'commented'; text: string; hash: string }
  | { against: 'new' }
  | { against: 'none' };

/** What the review of `item` compares it with. */
export async function compareWith(item: Pick<Item, 'project' | 'item' | 'base' | 'hash'> & Partial<Pick<Item, 'kind' | 'state' | 'baseline'>>): Promise<Against> {
  if (item.state === 'evidence') return { against: 'none' };
  if (item.base) return { against: 'approved' };
  if (item.kind === 'markdown' || item.kind === 'latex' || item.kind === 'text' || item.kind === undefined) {
    // a review never waits long on this browser's storage: past a second it compares with the merge base
    const kept = await Promise.race([commentedOf(item.project, item.item).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1000))]);
    if (kept && item.hash && kept.hash !== item.hash) return { against: 'commented', text: kept.text, hash: kept.hash };
  }
  return item.baseline === false ? { against: 'new' } : { against: 'baseline' };
}
