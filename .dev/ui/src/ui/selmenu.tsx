// What a selection of words, a region drawn on a PDF, or a click on a part of a drawn diagram offers (15): Comment, Explain and Approve.
// Comment and Explain open the composer on that place (Explain's words may be left out: "Explain this
// passage"); Approve adds at once an unsent comment of kind `approve` on it: the agent takes that
// passage alone, such as one proposal of a doc. Alt+E and Alt+A do the same, also from inside the box
// (src/keys-comment.ts). A region drawn on a PDF opens the same menu where the drawing ended.
import { anchorWords } from '../anchor.ts';
import { byFinger, rootZoom } from '../layout.ts';
import type { Block } from '../phone-tap.ts';
import type { Anchor, Kind } from '../types.ts';
import { Icon } from './icons.tsx';

/** Words selected, a region drawn, or a part of a drawn diagram clicked (`part`: its words in the diagram's source):
 *  where on the screen, and their anchor. `tap`: picked by taps in a phone's window (ui/phone-review.tsx): the block, or
 *  the words. `finger`: selected with a finger: the place is the end of the words, since the browser's own menu lies over them, and `head` is where they begin. */
export interface Picked { anchor: Anchor; x: number; y: number; region?: boolean; finger?: boolean; head?: number; part?: boolean; tap?: Block }

/** The menu at a selection of words or a drawn region. `sel` is in the screen's px; above 120em the root is
 *  zoomed (src/layout.ts), so the menu's place, and the window it keeps inside, are divided by that zoom. */
export function SelMenu({ sel, kind, onComment, onExplain, onApprove }: { sel: Picked; kind: Kind; onComment(): void; onExplain(): void; onApprove(): void }) {
  const where = anchorWords(sel.anchor, kind);
  const z = rootZoom(), x = sel.x / z, y = sel.y / z, wide = sel.finger ? 360 : 300, high = sel.finger ? 64 : 48;
  // under a finger's words, past the browser's handles; at the window's foot over them, past the browser's menu
  const under = y + 30, over = (sel.head ?? 0) / z - high - 60;
  const top = sel.region ? y + 8 : !sel.finger ? y - 44 : under + high > window.innerHeight / z && over > 8 ? over : under;
  return <div class="sel-menu" role="toolbar" aria-label={sel.region ? 'The region drawn' : sel.part ? 'The part of the diagram' : 'The selected text'} data-region={sel.region ? '' : undefined}
    style={`left:${Math.max(8, Math.min(window.innerWidth / z - wide, x))}px;top:${Math.max(8, Math.min(window.innerHeight / z - high, top))}px`}>
    <button type="button" class="btn btn-ghost" data-act="sel-comment" onMouseDown={(e) => e.preventDefault()} onClick={onComment} title={where}><Icon n="comment" />Comment</button>
    <button type="button" class="btn btn-ghost" data-act="sel-explain" onMouseDown={(e) => e.preventDefault()} onClick={onExplain} title={`Ask for this passage to be explained  (Alt+E) · ${where}`}><Icon n="choose" />Explain</button>
    <button type="button" class="btn btn-ghost" data-act="sel-approve" onMouseDown={(e) => e.preventDefault()} onClick={onApprove} title={`Approve this passage alone  (Alt+A) · ${where}`}><Icon n="check" />Approve</button>
  </div>;
}

/** Where the menu of selected words opens: over their start, or for a finger's under their end. */
export function selectedAt(r: Range): Pick<Picked, 'x' | 'y' | 'finger' | 'head'> {
  const all = r.getClientRects(), first = all[0] ?? r.getBoundingClientRect();
  return byFinger() ? { x: first.left, y: (all[all.length - 1] ?? first).bottom, head: first.top, finger: true } : { x: first.left, y: first.top };
}

/** A region a viewer drew, at `point` on the screen (where the drawing ended): its menu opens there. Without a point,
 *  the comment on it opens at once. */
export function regionDrawn(anchor: Anchor, point: { x: number; y: number } | null, pick: (p: Picked) => void, comment: (a: Anchor) => void): void {
  if (point) pick({ anchor, x: point.x, y: point.y, region: true });
  else comment(anchor);
}
