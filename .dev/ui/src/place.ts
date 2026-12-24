// The place master reads in a pane, kept while the pane's width changes: a tablet turned, a window dragged, the comments
// that stand beside the text and then slide over it, the menu's edge. The words wrap anew, so what stood at the top of the
// pane would move out of sight; the block at the top is noted at each scroll, and set again where it stood when the pane
// has another width. (A show or a hide of the changes keeps it by itself: diff.ts, `keepPlace`. A PDF keeps its page:
// ui/viewers/pdf.tsx.)
import { placeBlocks } from './diff.ts';
import { rootZoom } from './layout.ts';

/** How long a pane that took another width is held to its place: what is drawn anew at that width (a diagram, a picture,
 *  a source's numbers) comes in the frames after. */
const HOLD_MS = 500;
/** What of the block at the top stays in sight at least, so that it is still the block at the top. */
const LEAST = 20;

/** The block at the top of a drawn doc's pane: looked for where it is seen, and among all blocks only where something lies
 *  over the text there (a drawer's shade). */
export function topBlock(scroller: HTMLElement, root: HTMLElement): HTMLElement | null {
  const top = scroller.getBoundingClientRect().top, r = root.getBoundingClientRect(), x = r.left + r.width / 2;
  for (let y = top + 5; y < top + 60; y += 11) {
    const block = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-l]');
    if (block && root.contains(block) && block.getBoundingClientRect().bottom > top + 4) return block;
  }
  return placeBlocks(root).find((e) => e.getClientRects().length && e.getBoundingClientRect().bottom > top + 4) ?? null;
}

/** Keeps the block at the top of `scroller` there whenever the pane's width changes; `topOf` answers that block.
 *  Answers how to stop. */
export function keepTopBlock(scroller: HTMLElement, topOf: () => HTMLElement | null): () => void {
  let width = scroller.clientWidth, away = false, at: { el: HTMLElement; off: number; high: number } | null = null, until = 0, set = -1, frame = 0, end = 0;
  const holding = () => performance.now() < until;
  const letGo = () => { until = 0; window.clearTimeout(end); scroller.style.overflowAnchor = ''; };
  const note = () => {
    if (holding() || scroller.clientWidth !== width) return;      // the browser's own scroll, as the pane changes
    const el = scroller.scrollTop > 0 ? topOf() : null, r = el?.getBoundingClientRect();
    at = el && r ? { el, off: r.top - scroller.getBoundingClientRect().top, high: r.height } : null;
  };
  const put = () => {
    if (!at?.el.isConnected || !holding()) return;
    // somebody scrolled meanwhile (a comment's place is shown, a change stepped to): that place counts now
    if (set >= 0 && Math.abs(scroller.scrollTop - set) > 1 && scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight - 1) { letGo(); return; }
    const r = at.el.getBoundingClientRect();
    if (!r.height) return;
    // begun above the pane's top, the block keeps the part of it that was read; begun below, its distance
    const off = at.off >= 0 ? at.off : -Math.min(r.height * -at.off / at.high, r.height - Math.min(LEAST, at.high + at.off));
    scroller.scrollTop += (r.top - scroller.getBoundingClientRect().top - off) / rootZoom();
    set = scroller.scrollTop;
  };
  const seen = new ResizeObserver(() => {
    const now = scroller.clientWidth;
    if (!now) { away = true; return; }                   // out of sight: the place waits until it is shown again
    if (now !== width || away) {
      width = now; away = false; set = -1;
      until = performance.now() + HOLD_MS;
      window.clearTimeout(end);
      end = window.setTimeout(letGo, HOLD_MS);
      if (at) scroller.style.overflowAnchor = 'none';      // one of the two keeps the place, not both
    }
    if (!holding()) return;
    put();
    frame ||= requestAnimationFrame(() => { frame = 0; put(); });
  });
  seen.observe(scroller);
  for (const c of scroller.children) seen.observe(c);
  scroller.addEventListener('scroll', note, { passive: true });
  for (const k of ['wheel', 'touchmove', 'keydown'] as const) scroller.addEventListener(k, letGo, { passive: true });
  note();
  return () => {
    seen.disconnect();
    cancelAnimationFrame(frame);
    letGo();
    scroller.removeEventListener('scroll', note);
    for (const k of ['wheel', 'touchmove', 'keydown'] as const) scroller.removeEventListener(k, letGo);
  };
}
