// What a tap on a text takes in a phone's window, where no words can be selected (ui/phone.tsx): the block it lands on (a
// paragraph, a heading, a list's item without the list inside it, a table's row; in a plain text its line), or, while
// master picks words, the word under it. Each answers a range, which becomes a comment's anchor the way a selection
// does (`anchorOf`, src/passage.ts). DOM only.
import { lineAt, lineRange, skipped } from './passage.ts';

/** What is pressed inside a text, or drawn there and worked by itself: a tap on it is its own. */
const ITS_OWN = 'a[href], button, input, select, textarea, summary, label, video, canvas, iframe, img, [role="button"], .cbx';
export const ownPress = (el: Element): boolean => !!el.closest(ITS_OWN);

/** The place in the text under a point of the window. */
export function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null; caretRangeFromPoint?(x: number, y: number): Range | null };
  const p = d.caretPositionFromPoint?.(x, y);
  if (p) return { node: p.offsetNode, offset: p.offset };
  const r = d.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

export interface Block { el: HTMLElement | null; range: Range; words: string }

const NAMES: Record<string, string> = { LI: 'This item', TR: 'This row', PRE: 'This code', H1: 'This heading', H2: 'This heading', H3: 'This heading', H4: 'This heading', H5: 'This heading', H6: 'This heading' };

/** The block a tap on `el` takes, at the point where there is one (a tap in Orca on something pressed has none). */
export function blockAt(el: Element, root: HTMLElement, x: number, y: number): Block | null {
  if (root.tagName === 'PRE') {
    const at = caretAt(x, y), line = at && lineAt(root, at.node, at.offset), range = line ? lineRange(root, line) : null;
    return range ? { el: null, range, words: 'This line' } : null;
  }
  if (root.classList.contains('pdf-pages')) { const range = pdfLine(root, x, y); return range ? { el: null, range, words: 'This line' } : null; }
  const block = el.closest<HTMLElement>('[data-l]');
  if (!block || block === root || !root.contains(block) || block.closest('.df-x')) return null;
  const inner = block.querySelector('[data-l]');
  if (inner && !block.matches('li, tr, p, pre')) return null;      // pressed between the items of a list or the rows of a table
  const range = document.createRange(), list = block.matches('li') ? block.querySelector(':scope > ul, :scope > ol') : null;
  range.selectNodeContents(block);
  if (list) range.setEndBefore(list);
  return { el: block, range, words: NAMES[block.tagName] ?? (block.closest('td, th') ? 'This cell' : 'This paragraph') };
}

/** The line of a PDF's page a tap lands on or just beside: from the run of text under it, the runs before and after it in
 *  the text's own order for as long as they go on to the right, none more than a line above or below it (a formula's
 *  fractions and limits stand off its middle). The order keeps a line of one column from taking the other column's,
 *  however close the two stand. */
function pdfLine(root: HTMLElement, x: number, y: number): Range | null {
  let hit: HTMLElement | null = null;
  for (const dy of [0, -7, 7, -14, 14]) {
    const e = document.elementFromPoint(x, y + dy)?.closest<HTMLElement>('.textLayer > span, .textLayer > :not(.endOfContent) span');
    if (e && root.contains(e) && e.textContent?.trim()) { hit = e; break; }
  }
  const layer = hit?.closest('.textLayer');
  if (!hit || !layer) return null;
  const runs = [...layer.querySelectorAll<HTMLElement>('span')].filter((s) => s.textContent?.trim() && !s.querySelector('span'));
  const at = runs.findIndex((s) => s === hit || hit!.contains(s));
  if (at < 0) return null;
  const on = runs[at]!.getBoundingClientRect(), mid = (on.top + on.bottom) / 2;
  const heights = runs.slice(Math.max(0, at - 40), at + 40).map((s) => s.getBoundingClientRect().height).sort((p, q) => p - q);
  const h = Math.max(on.height, heights[heights.length >> 1]!);      // the text's own height about here: what was tapped may be an index
  const follows = (l: DOMRect, r: DOMRect, n: DOMRect) => Math.abs((n.top + n.bottom) / 2 - mid) < h && r.left - l.right > -h * 1.2 && r.left - l.right < h * 4;
  let a = at, b = at;
  for (let r = on; a > 0; a--) { const l = runs[a - 1]!.getBoundingClientRect(); if (!follows(l, r, l)) break; r = l; }
  for (let l = on; b < runs.length - 1; b++) { const r = runs[b + 1]!.getBoundingClientRect(); if (!follows(l, r, r)) break; l = r; }
  const range = document.createRange(), end = runs[b]!;
  range.setStart(runs[a]!.firstChild ?? runs[a]!, 0);
  range.setEnd(end, end.childNodes.length);
  return range;
}

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;

/** The first and the last character of the word at a place of a line of text: between spaces, without the marks around it;
 *  in a text written without spaces, the word the language has there. Null on a space with no word beside it. */
export function wordIn(text: string, at: number): [number, number] | null {
  const seen = (i: number) => i >= 0 && i < text.length && /\S/.test(text[i]!);
  let i = seen(at) ? at : seen(at - 1) ? at - 1 : -1;
  if (i < 0) return null;
  if (CJK.test(text[i]!)) {
    const Seg = (Intl as typeof Intl & { Segmenter?: typeof Intl.Segmenter }).Segmenter;
    if (!Seg) return [i, i + 1];
    const s = new Seg('zh', { granularity: 'word' }).segment(text).containing(i);
    return s ? [s.index, s.index + s.segment.length] : [i, i + 1];
  }
  let a = i, b = i + 1;
  while (seen(a - 1) && !CJK.test(text[a - 1]!)) a--;
  while (seen(b) && !CJK.test(text[b]!)) b++;
  const lead = /^[^\p{L}\p{N}]*/u.exec(text.slice(a, b))![0].length, trail = /[^\p{L}\p{N}]*$/u.exec(text.slice(a, b))![0].length;
  return lead + trail < b - a ? [a + lead, b - trail] : [a, b];
}

/** The word under a point of `root`; a formula is one word. */
export function wordAt(root: HTMLElement, x: number, y: number): Range | null {
  const at = caretAt(x, y), range = document.createRange();
  const math = (at?.node instanceof Element ? at.node : at?.node.parentElement)?.closest('.math') ?? document.elementFromPoint(x, y)?.closest('.math');
  if (math && root.contains(math)) { range.selectNode(math); return range; }
  if (!at || !(at.node instanceof Text) || !root.contains(at.node) || skipped(at.node)) return null;
  const w = wordIn(at.node.data, at.offset);
  if (!w) return null;
  range.setStart(at.node, w[0]);
  range.setEnd(at.node, w[1]);
  return range;
}

/** From the first of two words to the last, whichever was tapped first. */
export function between(a: Range, b: Range): Range {
  const out = a.cloneRange();
  if (b.compareBoundaryPoints(Range.START_TO_START, a) < 0) out.setStart(b.startContainer, b.startOffset);
  if (b.compareBoundaryPoints(Range.END_TO_END, a) > 0) out.setEnd(b.endContainer, b.endOffset);
  return out;
}

/** Draws what is picked, as a selection is drawn (`::highlight(picked)`, styles/phone.css): the text itself is not
 *  touched, so nothing of it is drawn anew. Null takes it away. */
export function drawPicked(range: Range | null): void {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return;
  if (range) CSS.highlights.set('picked', new Highlight(range)); else CSS.highlights.delete('picked');
}
