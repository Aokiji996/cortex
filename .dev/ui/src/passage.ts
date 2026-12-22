// A passage of a drawn text: what a selection covers, as the file's lines and the words marked
// (the contract's passage anchor), and the marks of comments on the text. In a drawn doc the lines
// are those of the block or blocks the words stand in (each block carries `data-l`); in a plain
// text (a `<pre>`), the lines themselves. What the page draws besides the doc's own text (a
// formula's drawing, a diagram, its buttons: `[data-nodiff]`) is never part of a passage, nor is
// what was removed since the approval and is shown struck where it stood (`.df-x`, diff.ts and
// source.tsx): a passage is the same whether the changes are shown or hidden. DOM only.
import { QUOTE_MAX } from './anchor.ts';
import type { Passage } from './types.ts';

/** Text that is not part of the doc as it is: the page's own chrome, and what was removed since the approval. */
export const skipped = (n: Node): boolean => !!n.parentElement?.closest('.df-x,[data-nodiff]');

function textNodes(root: HTMLElement): Text[] {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out: Text[] = [];
  let n: Node | null;
  while ((n = w.nextNode())) if (!skipped(n)) out.push(n as Text);
  return out;
}

/** The text as master reads it, spaces evened out (`flat`), with each of its characters' place in the full text (`back`)
 *  and where each text node starts in the full text (`starts`). */
interface Flat { nodes: Text[]; flat: string; back: number[]; starts: number[]; full: string }

function flatten(root: HTMLElement): Flat {
  const nodes = textNodes(root), back: number[] = [], starts: number[] = [];
  let flat = '', full = '', pos = 0, space = true;
  for (const n of nodes) {
    starts.push(pos);
    for (let i = 0; i < n.data.length; i++) {
      const ch = n.data[i]!, sp = /\s/.test(ch);
      if (!(sp && space)) { flat += sp ? ' ' : ch; back.push(pos + i); }
      space = sp;
    }
    pos += n.data.length;
    full += n.data;
  }
  return { nodes, flat, back, starts, full };
}

/** The file lines a place of the text stands on: in a doc, those of the smallest block around it; in a plain text, its
 *  own line. Null where the drawing does not know. */
function linesAt(root: HTMLElement, f: Flat, at: number): { start: number; end: number } | null {
  if (root.tagName === 'PRE') { const line = f.full.slice(0, at).split('\n').length; return { start: line, end: line }; }
  let i = f.starts.length - 1;
  while (i > 0 && f.starts[i]! > at) i--;
  const el = f.nodes[i]?.parentElement?.closest<HTMLElement>('[data-l]');
  const m = el && root.contains(el) ? /^(\d+)-(\d+)$/.exec(el.dataset.l ?? '') : null;
  return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
}

/** Every place the words stand in the evened-out text. */
function places(f: Flat, want: string): number[] {
  const out: number[] = [];
  for (let i = f.flat.indexOf(want); i >= 0; i = f.flat.indexOf(want, i + 1)) out.push(i);
  return out;
}

/** How many characters of surroundings a passage carries on each side. */
const AROUND = 32;

/** The passage a selection covers and where it is: its lines, its words, what stands around it, and which of several
 *  equal passages in those lines it is. Null when it covers none of the text, or its lines are not known. */
export function anchorOf(picked: Range, root: HTMLElement): Passage | null {
  const range = picked.cloneRange(), unit = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest('.math') ?? null;
  const a = unit(range.startContainer), b = unit(range.endContainer);      // a formula is one unit: a selection that starts or ends in its drawing takes all of it
  if (a && root.contains(a)) range.setStartBefore(a);
  if (b && root.contains(b)) range.setEndAfter(b);
  const f = flatten(root);
  let text = '', first = -1, last = -1;
  f.nodes.forEach((n, i) => {
    if (!range.intersectsNode(n)) return;
    const s = n === range.startContainer ? range.startOffset : 0, e = n === range.endContainer ? range.endOffset : n.data.length;
    if (e <= s) return;
    text += n.data.slice(s, e);
    if (first < 0) first = f.starts[i]! + s;
    last = f.starts[i]! + e - 1;
  });
  const quote = text.replace(/\s+/g, ' ').trim();
  if (!quote) return null;
  while (first < last && /\s/.test(f.full[first]!)) first++;
  while (last > first && /\s/.test(f.full[last]!)) last--;
  const from = linesAt(root, f, first), to = linesAt(root, f, last);
  if (!from || !to) return null;
  const lines: [number, number] = [Math.min(from.start, to.start), Math.max(from.end, to.end)];
  const hit = f.back.findIndex((p) => p >= first);
  const out: Passage = { lines, quote: quote.slice(0, QUOTE_MAX) };
  if (hit < 0 || !f.flat.startsWith(quote, hit)) return out;
  out.prefix = f.flat.slice(Math.max(0, hit - AROUND), hit);
  out.suffix = f.flat.slice(hit + quote.length, hit + quote.length + AROUND);
  const inLines = (p: number) => { const l = linesAt(root, f, f.back[p]!); return !!l && l.start >= lines[0] && l.start <= lines[1]; };
  const nth = places(f, quote).filter((p) => p <= hit && inLines(p)).length;
  if (nth > 1) out.nth = nth;
  return out;
}

/** Wraps the characters from `start` up to `end` of the full text in marks carrying `data`. */
function wrap(f: Flat, start: number, end: number, data: Record<string, string>): HTMLElement[] {
  const made: HTMLElement[] = [];
  f.nodes.forEach((n, i) => {
    const pos = f.starts[i]!, L = n.data.length, a = Math.max(start, pos) - pos, b = Math.min(end, pos + L) - pos;
    if (b <= a) return;
    const seg = n.data.slice(a, b);
    if (/^(TABLE|THEAD|TBODY|TR|UL|OL)$/.test(n.parentNode!.nodeName) || (!seg.trim() && seg.includes('\n'))) return;
    let t = n;
    if (a > 0) t = t.splitText(a);
    if (b - a < t.data.length) t.splitText(b - a);
    const m = document.createElement('mark');
    m.className = 'hl';
    for (const [k, v] of Object.entries(data)) m.dataset[k] = v;
    t.replaceWith(m);
    m.appendChild(t);
    made.push(m);
  });
  return made;
}

/** Marks a passage in the text and answers the lines where it was marked, or null when its words are not there any more.
 *  Of several places the words stand, the one whose surroundings read most like the passage's; among equals, the one its
 *  lines and number name; when the lines moved, the one nearest to them. A passage without words (VS Code's lines alone)
 *  marks its lines. */
export function markPassage(root: HTMLElement, p: Passage, data: Record<string, string>): [number, number] | null {
  const want = p.quote.replace(/\s+/g, ' ').trim();
  if (!want) return markLines(root, p.lines[0], p.lines[1], data) ? p.lines : null;
  const f = flatten(root);
  let all = places(f, want);
  if (!all.length) return null;
  if (p.prefix !== undefined || p.suffix !== undefined) {
    const pre = p.prefix ?? '', post = p.suffix ?? '';
    const fits = (at: number) => {
      let n = 0, k = 0;
      while (n < pre.length && at - 1 - n >= 0 && f.flat[at - 1 - n] === pre[pre.length - 1 - n]) n++;
      while (k < post.length && f.flat[at + want.length + k] === post[k]) k++;
      return n + k;
    };
    const best = Math.max(...all.map(fits));
    all = all.filter((x) => fits(x) === best);
  }
  let hit = all[Math.min(p.nth ?? 1, all.length) - 1]!;
  const [a, b] = p.lines;
  const lined = all.map((x) => ({ x, line: linesAt(root, f, f.back[x]!)?.start ?? null })).filter((v): v is { x: number; line: number } => v.line !== null);
  const inside = lined.filter((v) => v.line >= a && v.line <= b);
  if (inside.length) hit = inside[Math.min(p.nth ?? 1, inside.length) - 1]!.x;
  else if (lined.length) hit = lined.reduce((best, v) => (Math.abs(v.line - a) < Math.abs(best.line - a) ? v : best)).x;
  const start = f.back[hit]!, end = f.back[hit + want.length - 1]! + 1;
  const from = linesAt(root, f, start), to = linesAt(root, f, end - 1);
  wrap(f, start, end, data);
  return from && to ? [Math.min(from.start, to.start), Math.max(from.end, to.end)] : p.lines;
}

/** Marks lines named without words: in a doc the blocks that stand on them, in a plain text the lines themselves. False
 *  when the text has no such lines. */
export function markLines(root: HTMLElement, start: number, end: number, data: Record<string, string>): boolean {
  if (root.tagName === 'PRE') {
    const f = flatten(root), rows = f.full.split('\n');
    if (start < 1 || start > rows.length) return false;
    const from = rows.slice(0, start - 1).reduce((n, r) => n + r.length + 1, 0), to = rows.slice(0, Math.min(end, rows.length)).reduce((n, r) => n + r.length + 1, 0) - 1;
    if (to > from) wrap(f, from, to, data);
    return to > from;
  }
  const on = (el: HTMLElement) => { const m = /^(\d+)-(\d+)$/.exec(el.dataset.l ?? ''); return !!m && Number(m[1]) <= end && Number(m[2]) >= start; };
  const hit = [...root.querySelectorAll<HTMLElement>('[data-l]')].filter((el) => on(el) && ![...el.querySelectorAll<HTMLElement>('[data-l]')].some(on));
  for (const el of hit) { el.classList.add('hl-lines'); for (const [k, v] of Object.entries(data)) el.dataset[k] = v; }
  return hit.length > 0;
}

/** The line of a plain text (a `<pre>`) a point stands on, from 1, by the text of the file as it is before it; a point in
 *  a removed line answers the line now after it. Null for a point outside `root`. */
export function lineAt(root: HTMLElement, node: Node, offset: number): number | null {
  if (!root.contains(node)) return null;
  const f = flatten(root), point = document.createRange();
  point.setStart(node, offset);
  let pos = 0;
  for (const n of f.nodes) {
    if (n === node) { pos += Math.min(offset, n.data.length); break; }
    if (point.comparePoint(n, 0) >= 0) break;
    pos += n.data.length;
  }
  const lines = f.full.split('\n').length - (f.full.endsWith('\n') ? 1 : 0);
  return Math.max(1, Math.min(f.full.slice(0, pos).split('\n').length, Math.max(1, lines)));
}

/** One line of a plain text (a `<pre>`), from 1, as the file has it now; null where it has no words. */
export function lineRange(root: HTMLElement, line: number): Range | null {
  const f = flatten(root), rows = f.full.split('\n');
  const text = rows[line - 1];
  if (!text?.trim()) return null;
  const from = rows.slice(0, line - 1).reduce((n, r) => n + r.length + 1, 0), to = from + text.trimEnd().length;
  const place = (at: number, end: boolean) => { let i = f.starts.length - 1; while (i > 0 && (end ? f.starts[i]! >= at : f.starts[i]! > at)) i--; return { node: f.nodes[i]!, offset: at - f.starts[i]! }; };
  const a = place(from + text.length - text.trimStart().length, false), b = place(to, true), range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  return range;
}
