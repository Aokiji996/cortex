// What changed in a drawn doc since master last approved it, drawn in place: the approved text is
// drawn too and compared with the doc as drawn now, block by block (paragraphs, headings, list
// items, table rows, code, diagrams), then word by word inside a changed block. The doc as it is now
// is marked where it stands (`ins.df`, `[data-df]`); what was removed is put back where it stood,
// as elements of class `df-x`, which every walk over the doc's text skips (passage.ts), so a
// comment's anchor is the same whether the changes are shown or hidden. Also: the steps through the
// changes (n, p), and the reader's place kept when they are shown or hidden. DOM only.
import { lcs } from './difftext.ts';

// A removed Dataview block keeps its disclosure around the source, just as a current one does.
const SEL = 'p,h1,h2,h3,h4,h5,h6,li,tr,pre:not([data-diagram-source],.dataview-source pre),dt,dd,figcaption,blockquote,hr,[data-diagram],.dataview-source';
const BLOCK = /^(P|H[1-6]|LI|TR|PRE|DT|DD|FIGCAPTION|BLOCKQUOTE|HR)$/;

/** `form`: what a block is beyond its words and its inline elements (a table row: which cells are empty, and in the
 *  heading row how each column is aligned; a block with no words: what it holds; a code block: its language; a
 *  callout: its kind; a diagram: its source). `place`: what the block stands in (a quote, a list and how deep). */
interface Block { el: HTMLElement; nodes: Text[]; text: string; form: string; place: string; key: string }
/** `m`: a formula's source, one token whole. */
interface Tok { t: string; s: number; e: number; sp: boolean; m?: boolean }
type Step = { b: Block; a?: Block; add?: boolean; same?: boolean } | { rm: Block };

const all = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(SEL)];
const isDiagram = (el: Element) => el.hasAttribute('data-diagram');

/** The text nodes of a block that belong to it and not to a block inside it. */
function own(el: HTMLElement): Text[] {
  const out: Text[] = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) {
    let p = n.parentNode, mine = true;
    while (p && p !== el) {
      if ((p as Element).matches?.('.df-x,[data-nodiff],[data-diagram],.dataview-source') ||
        (BLOCK.test(p.nodeName) && !(p as Element).matches('[data-diagram-source],.dataview-source pre'))) { mine = false; break; }
      p = p.parentNode;
    }
    if (mine) out.push(n as Text);
  }
  return out;
}

/** A block's words; a formula is one token, compared whole by its source (math.ts draws a changed one anew, on green). */
function tokens(nodes: Text[]): Tok[] {
  const toks: Tok[] = [];
  let pos = 0;
  for (const n of nodes) {
    if (n.parentElement?.closest('span.math[data-math]')) {
      if (n.data.trim()) toks.push({ t: n.data, s: pos, e: pos + n.data.length, sp: false, m: true });
      pos += n.data.length;
      continue;
    }
    const re = /\s+|[\p{L}\p{N}_]+(?:[.,'’:/-][\p{L}\p{N}_]+)*|[^\s\p{L}\p{N}_]/gu;
    let m: RegExpExecArray | null;
    while ((m = re.exec(n.data))) toks.push({ t: m[0], s: pos + m.index, e: pos + m.index + m[0].length, sp: !m[0].trim() });
    pos += n.data.length;
  }
  return toks;
}

const INLINE = 'a,strong,em,s,code,img,sup,sub,span.cbx,br,mark:not(.hl)';
const blockOf = (el: Element): Element | null => el.parentElement?.closest(SEL) ?? null;
/** What an inline element of a block is, beyond its words: its kind, where it leads, whether it is ticked. */
const shape = (x: Element): string => `${x.nodeName}|${x.getAttribute('href') ?? x.getAttribute('src') ?? ''}|${x.hasAttribute('data-on') ? 'on' : ''}|${x.matches('mark') ? x.className : ''}|${(x.textContent ?? '').replace(/\s+/g, ' ').trim()}`;
const inline = (el: HTMLElement): Element[] => [...el.querySelectorAll(INLINE)].filter((x) => blockOf(x) === el && !x.closest('.df-x'));

function blocks(root: ParentNode): Block[] {
  const out: Block[] = [];
  for (const el of all(root)) {
    if (el.closest('.df-x,[data-nodiff]')) continue;
    const nodes = own(el), text = nodes.map((n) => n.data).join('').replace(/\s+/g, ' ').trim();
    let form = '';
    if (el.nodeName === 'TR') {                          // an empty cell is a cell: a row of them is a row
      const head = !!el.closest('thead');
      form = [...(el as HTMLTableRowElement).cells].map((c) => (c.textContent!.trim() ? 'x' : '-') + (head ? c.style.textAlign : '')).join(',');
    } else if (isDiagram(el)) form = nodes.map((n) => n.data).join('');                    // a diagram is compared whole, by its source
    else if (!text) form = el.nodeName === 'HR' ? 'rule' : inline(el).map(shape).join(',');   // no words: a picture, a box, a rule
    else if (el.nodeName === 'PRE') form = el.dataset.lang ?? '';
    else if (el.matches('.dataview-source')) form = el.querySelector('pre')?.dataset.lang ?? '';
    else if (el.nodeName === 'BLOCKQUOTE') form = el.className;                                // a callout's kind
    if (!text && !form) continue;
    let place = '';
    for (let up = el.parentElement; up && up !== root; up = up.parentElement) if (/^(BLOCKQUOTE|UL|OL|LI)$/.test(up.nodeName)) place = `${up.nodeName}>${place}`;
    out.push({ el, nodes, text, form, place, key: el.nodeName + '|' + text + '|' + form + '|' + place });
  }
  return out;
}

/** How alike two blocks are, by their words: 0 to 1. */
function alike(a: Block, b: Block): number {
  const re = /[\p{L}\p{N}]+/gu, wa = a.text.toLowerCase().match(re) ?? [], wb = b.text.toLowerCase().match(re) ?? [];
  if (!wa.length || !wb.length) return 0;
  const c = new Map<string, number>();
  for (const w of wa) c.set(w, (c.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) { const k = c.get(w); if (k) { common++; c.set(w, k - 1); } }
  return (2 * common) / (wa.length + wb.length);
}

/** The text node and local offset of a position in the block's own text. */
function at(el: HTMLElement, off: number): [Text, number] | null {
  let pos = 0, last: Text | null = null;
  for (const n of own(el)) {
    const L = n.data.length;
    if (!/^(TR|TBODY|THEAD|TABLE|UL|OL)$/.test(n.parentNode!.nodeName)) {
      if (off <= pos + L) return [n, Math.max(0, off - pos)];
      last = n;
    }
    pos += L;
  }
  return last ? [last, last.data.length] : null;
}

/** Marks the block as it is now (b) against the block as it was (a); true when their words differ. */
function words(a: Block, b: Block): boolean {
  const ta = tokens(a.nodes), tb = tokens(b.nodes), key = (t: Tok) => (t.sp ? ' ' : t.m ? `\u0001${t.t}` : t.t);
  const pairs = lcs(ta.map(key), tb.map(key)), runs: { a0: number; a1: number; b0: number; b1: number }[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [ta.length, tb.length] as [number, number]]) {
    if (pi > i || pj > j) runs.push({ a0: i, a1: pi, b0: j, b1: pj });
    i = pi + 1; j = pj + 1;
  }
  for (let k = 0; k < runs.length - 1;) {              // two changes with only a space between them are one
    const r = runs[k]!, r2 = runs[k + 1]!;
    if (tb.slice(r.b1, r2.b0).every((t) => t.sp) && ta.slice(r.a1, r2.a0).every((t) => t.sp)) { r.a1 = r2.a1; r.b1 = r2.b1; runs.splice(k + 1, 1); } else k++;
  }
  const end = tb.length ? tb[tb.length - 1]!.e : 0;
  let changed = false;
  for (const r of runs) {
    // a formula changed is drawn as it is now, without the old one: the old source is not put back beside it
    const anew = tb.slice(r.b0, r.b1).some((t) => t.m);
    const was = ta.slice(r.a0, r.a1).filter((t) => !(anew && t.m)).map((t) => t.t).join(''), now = tb.slice(r.b0, r.b1).map((t) => t.t).join('');
    const s = r.b0 < tb.length ? tb[r.b0]!.s : end, e = r.b1 > r.b0 ? tb[r.b1 - 1]!.e : s;
    if (!was.trim() && !now.trim()) continue;
    changed = true;
    if (now.trim()) {
      let pos = 0;
      for (const n of own(b.el)) {
        const L = n.data.length, x = Math.max(s, pos) - pos, y = Math.min(e, pos + L) - pos;
        pos += L;
        if (y <= x || !n.data.slice(x, y).trim()) continue;
        let t = n;
        if (x > 0) t = t.splitText(x);
        if (y - x < t.data.length) t.splitText(y - x);
        const ins = document.createElement('ins');
        ins.className = 'df';
        t.replaceWith(ins);
        ins.appendChild(t);
      }
    }
    if (was.trim()) {                                   // the removed words, struck, where they stood
      const where = at(b.el, s);
      if (where) {
        const [n, k] = where, del = document.createElement('del');
        del.className = 'df-x';
        del.textContent = was;
        const rest = k < n.data.length ? n.splitText(k) : n.nextSibling;
        n.parentNode!.insertBefore(del, rest);
      }
    }
  }
  return changed;
}

/** A block whose words may be the same and which still changed: a box ticked, a link led elsewhere, bold or code put on
 *  or taken off. Answers the inline elements of the block as it is now that it did not have before, and whether
 *  anything of this kind differs at all. */
function formOf(a: Block, b: Block): { fresh: Element[]; changed: boolean } {
  const had = new Map<string, number>();
  for (const x of inline(a.el)) had.set(shape(x), (had.get(shape(x)) ?? 0) + 1);
  const fresh: Element[] = [];
  for (const x of inline(b.el)) { const k = shape(x), n = had.get(k) ?? 0; if (n > 0) had.set(k, n - 1); else fresh.push(x); }
  return { fresh, changed: fresh.length > 0 || [...had.values()].some((n) => n > 0) };
}

/** A removed block, put back: it stands on no line of the file as it is (no `data-l`, inside or on it), and a removed
 *  diagram stays its struck source (no `data-diagram`, so it is not drawn). */
function removedCopy(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  for (const x of all(c)) x.remove();                 // a block inside it is compared on its own
  for (const x of [c, ...c.querySelectorAll<HTMLElement>('[data-l],[data-diagram],[id]')]) { x.removeAttribute('data-l'); x.removeAttribute('data-diagram'); x.removeAttribute('id'); }
  c.classList.add('df-x', 'df-del');
  return c;
}

const FORMER = new WeakMap<HTMLElement, string>();
/** The source of a changed diagram block as it was when master approved it; undefined for a block that did not change. */
export const formerSource = (block: HTMLElement): string | undefined => FORMER.get(block);

interface Hunks { hunks: HTMLElement[][]; at: number; cur: HTMLElement[] }
const HUNKS = new WeakMap<HTMLElement, Hunks>();

/** Sets the changes `root` holds, as lists of elements to show; when they are as many as before, n and p go on from
 *  where master was. */
export function setHunks(root: HTMLElement, hunks: HTMLElement[][]): void {
  const was = HUNKS.get(root);
  HUNKS.set(root, { hunks, at: was && was.hunks.length === hunks.length ? was.at : -1, cur: [] });
}

/** Marks `root` (the doc as drawn now) against `before` (the approved text's sanitized markup); answers the number of
 *  changes. `extra`: the properties line (propertyChanges), put on top and counted. */
export function markChanges(root: HTMLElement, before: string, extra: HTMLElement | null = null): number {
  const t = document.createElement('template');
  t.innerHTML = before;                                // inert: the approved doc's pictures are not fetched
  const A = blocks(t.content), B = blocks(root), pairs = lcs(A.map((x) => x.key), B.map((x) => x.key)), seq: Step[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [A.length, B.length] as [number, number]]) {
    let ai = i;
    for (let y = j; y < pj; y++) {
      const b = B[y]!;
      let hit = -1;
      for (let x = ai; x < pi; x++) {
        const a = A[x]!;
        if (a.el.nodeName === b.el.nodeName && isDiagram(a.el) === isDiagram(b.el) && (isDiagram(b.el) || alike(a, b) >= 0.5)
          && !(b.el.nodeName === 'TR' && (a.el as HTMLTableRowElement).cells.length !== (b.el as HTMLTableRowElement).cells.length)) { hit = x; break; }
      }
      if (hit >= 0) { for (let x = ai; x < hit; x++) seq.push({ rm: A[x]! }); seq.push({ b, a: A[hit]! }); ai = hit + 1; } else seq.push({ b, add: true });
    }
    for (let x = ai; x < pi; x++) seq.push({ rm: A[x]! });
    if (pj < B.length) seq.push({ b: B[pj]!, a: A[pi]!, same: true });
    i = pi + 1; j = pj + 1;
  }
  const top = (el: HTMLElement): HTMLElement => { while (el.parentElement && el.parentElement !== root) el = el.parentElement; return el; };
  let after: HTMLElement | null = null;
  const copies = new Map<HTMLElement, HTMLElement>();   // the copy put back for each removed block
  seq.forEach((it, k) => {
    if ('b' in it) {
      if (it.add) it.b.el.dataset.df = 'added';
      else if (it.a) {
        // a diagram is one change, whatever changed in it; in its source, as in a component call's, the words that
        // changed are marked, and the source as it was is kept for the drawing's own marks (diagram.ts)
        const form = formOf(it.a, it.b), worded = !it.same && words(it.a, it.b);
        if (isDiagram(it.b.el) && it.a.form !== it.b.form) FORMER.set(it.b.el, it.a.form);
        for (const x of form.fresh) x.classList.add('df-form');
        if (worded || form.changed || it.a.form !== it.b.form || it.a.place !== it.b.place) it.b.el.dataset.df = 'changed';
      }
      after = it.b.el;
      return;
    }
    const c = removedCopy(it.rm.el);                   // a removed block is put back where it was, marked as removed
    copies.set(it.rm.el, c);
    // a block inside a removed diagram or component call (its caption) goes back into its place in that block's copy
    const within = it.rm.el.parentElement?.closest<HTMLElement>('[data-diagram]'), home = within ? copies.get(within) : undefined;
    if (within && home) {
      const parent = it.rm.el.parentElement!, into = parent === within ? home : home.querySelector(`:scope > ${parent.nodeName.toLowerCase()}`);
      if (into) {
        c.classList.remove('df-del');                 // its block is marked as removed, once
        into.insertBefore(c, into.children[[...parent.children].indexOf(it.rm.el)] ?? null);
        return;
      }
    }
    let next: HTMLElement | null = null;
    for (let q = k + 1; q < seq.length && !next; q++) { const s = seq[q]!; if ('b' in s) next = s.b.el; }
    if (after && after.nodeName === c.nodeName) after.after(c);
    else if (next && next.nodeName === c.nodeName) next.before(c);
    else {
      let w: HTMLElement = c;
      if (c.nodeName === 'LI') { w = document.createElement('ul'); w.appendChild(c); }
      else if (c.nodeName === 'TR') {
        w = document.createElement('div'); w.className = 'table-wrap';
        const tb = document.createElement('table'), body = document.createElement('tbody');
        body.appendChild(c); tb.appendChild(body); w.appendChild(tb);
      }
      if (w !== c) { c.classList.remove('df-del'); w.classList.add('df-x', 'df-del'); }
      if (after) top(after).after(w); else if (next) top(next).before(w); else root.prepend(w);
    }
    after = c;
  });
  if (extra) root.prepend(extra);
  // one change = a block whose words changed, or a run of added and removed blocks next to each other
  const hunks: HTMLElement[][] = [];
  let cur: HTMLElement[] | null = null, kind = '';
  for (const el of all(root)) {
    if (el.closest('[data-nodiff]')) continue;
    if (el.dataset.df || el.closest('.df-x')) {
      const k = el.dataset.df === 'changed' ? 'changed' : 'swap';
      if (!cur || k === 'changed' || kind === 'changed') hunks.push((cur = []));
      cur.push(el);
      kind = k;
    } else if (el.nodeName === 'HR' || own(el).some((n) => n.data.trim())) cur = null;
  }
  // a bar in the left gutter beside each top-level block that holds a change
  for (const el of root.children) {
    if (!(el instanceof HTMLElement)) continue;
    const marks = [el, ...el.querySelectorAll<HTMLElement>('[data-df],.df-x')].filter((x) => x.dataset.df || x.classList.contains('df-x'));
    if (!marks.length) continue;
    const gone = marks.some((x) => x.classList.contains('df-x')), come = marks.some((x) => x.dataset.df === 'added'), changed = marks.some((x) => x.dataset.df === 'changed');
    el.classList.add('df-bar');
    el.dataset.bar = changed || (gone && come) ? 'changed' : gone ? 'removed' : 'added';
  }
  setHunks(root, hunks);
  return hunks.length;
}

/** Scrolls to the next (1) or previous (-1) change, outlines it for a moment, and answers its number from 1; 0 when
 *  there is none. Wraps around the ends. */
export function stepChange(root: HTMLElement, dir: 1 | -1): number {
  const d = HUNKS.get(root);
  if (!d || !d.hunks.length) return 0;
  d.at = d.at < 0 ? (dir > 0 ? 0 : d.hunks.length - 1) : (d.at + dir + d.hunks.length) % d.hunks.length;
  for (const e of d.cur) e.classList.remove('df-cur');
  const els = d.hunks[d.at]!.filter((e) => e.getClientRects().length);
  d.cur = els;
  if (els.length) {
    els[0]!.scrollIntoView({ block: 'center' });
    for (const e of els) e.classList.add('df-cur');
    window.setTimeout(() => { for (const e of els) e.classList.remove('df-cur'); }, 1400);
  }
  return d.at + 1;
}

/** The change n or p went to last: its elements, or none. */
export function currentHunk(root: HTMLElement): HTMLElement[] {
  const d = HUNKS.get(root);
  return d && d.at >= 0 ? d.hunks[d.at] ?? [] : [];
}

/** The blocks of a drawn doc as it is now, outside what was removed: where the reader's place is taken. */
export const placeBlocks = (root: HTMLElement): HTMLElement[] => all(root).filter((e) => !e.closest('.df-x,[data-nodiff]'));

/** Runs `change` (a show or a hide) and keeps the first of `els` that is in view where it stood on the screen. */
export function keepPlace(scroller: HTMLElement, els: HTMLElement[], change: () => void): void {
  const top = scroller.getBoundingClientRect().top;
  const el = els.find((e) => e.getClientRects().length && e.getBoundingClientRect().bottom > top + 4);
  const y = el?.getBoundingClientRect().top;
  change();
  if (!el || y === undefined) return;
  const hold = () => { if (el.isConnected) scroller.scrollTop += el.getBoundingClientRect().top - y; };
  hold();
  requestAnimationFrame(hold);                         // the browser's own scroll anchoring may move it once more at the next frame
}

/** The doc's properties that changed since the approval, as a line on top of the doc; null when none did. Not part of
 *  the doc's text (`df-x`): no passage is looked for in it. */
export function propertyChanges(was: [string, string][], now: [string, string][]): HTMLElement | null {
  const old = new Map(was), cur = new Map(now), keys = [...new Set([...old.keys(), ...cur.keys()])].filter((k) => old.get(k) !== cur.get(k));
  if (!keys.length) return null;
  const p = document.createElement('p');
  p.className = 'fm-diff df-x';
  p.dataset.df = 'changed';
  const add = (tag: string, cls: string, words: string) => { const el = document.createElement(tag); el.className = cls; el.textContent = words; p.append(el, ' '); };
  add('span', 'fm-diff-l', keys.length === 1 ? 'Property changed:' : 'Properties changed:');
  for (const k of keys) {
    add('span', 'k', `${k}:`);
    if (old.has(k)) add('del', 'df-x', old.get(k) || '(empty)');
    if (cur.has(k)) add('ins', 'df', cur.get(k) || '(empty)');
  }
  return p;
}
