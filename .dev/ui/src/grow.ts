// A box of words that grows with them, however long (19): every line is in sight and none scrolls
// inside it. A textarea marked `data-grow` grows as master types (one listener for the whole page,
// src/main.tsx); one whose words the page put in (kept from before a reload) is grown by whoever puts
// them in. A box that gets narrower or wider wraps its words into another number of lines, and is
// grown again. Ported from the old page's grow.ts.
import { watchViewport } from './layout.ts';

const measured = new WeakMap<HTMLTextAreaElement, { width: number; text: string; rows: number; fontSize: string; lineHeight: string }>();
let seen: ResizeObserver | null = null;

/** Makes `el` as tall as its words. A box that is not laid out (hidden, or not in the page yet) keeps its rows. */
export function grow(el: HTMLTextAreaElement): void {
  const width = el.offsetWidth;
  if (!el.isConnected || !width) return;
  const text = el.value || el.placeholder, last = measured.get(el);
  const { fontSize, lineHeight } = getComputedStyle(el);
  if (last?.width === width && last.text === text && last.rows === el.rows && last.fontSize === fontSize && last.lineHeight === lineHeight) return;
  // measuring at the intrinsic height can briefly shorten what holds it enough to clamp its scroll
  const pane = el.closest<HTMLElement>('.margin, .scroll'), top = pane?.scrollTop ?? 0;
  el.style.height = 'auto';
  const edge = el.offsetHeight - el.clientHeight;      // its borders
  el.style.height = `${el.scrollHeight + edge}px`;
  if (pane && pane.scrollTop !== top) pane.scrollTop = top;
  measured.set(el, { width, text, rows: el.rows, fontSize, lineHeight });
  if (!seen && typeof ResizeObserver !== 'undefined') seen = new ResizeObserver((all) => { for (const e of all) grow(e.target as HTMLTextAreaElement); });
  seen?.observe(el);
}

/** The page's one listener: a growing box grows at each word typed into it, wherever it stands, and every one is
 *  measured again when the window changes. */
export function growAsTyped(doc: Document): void {
  watchViewport(() => {
    for (const el of doc.querySelectorAll<HTMLTextAreaElement>('textarea[data-grow]')) { measured.delete(el); grow(el); }
  });
  doc.addEventListener('input', (e) => { const t = e.target; if (t instanceof HTMLTextAreaElement && t.dataset.grow !== undefined) grow(t); }, true);
  doc.addEventListener('focusin', (e) => { const t = e.target; if (t instanceof HTMLTextAreaElement && t.dataset.grow !== undefined) grow(t); }, true);
}
