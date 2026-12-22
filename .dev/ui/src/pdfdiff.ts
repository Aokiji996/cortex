// A PDF compared with the version master approved, page by page: by the words each page reads, then
// by the pictures of the pages. Pure, no DOM: the PDF viewer (src/ui/viewers/pdfcompare.ts) hands in
// each page's text items as pdf.js reads them and the pixels of two drawn pages. From the old page's
// pdftext.ts and pdfbands.ts, without the cards' passages.
import { lcs } from './difftext.ts';
import { plural } from './text.ts';

/** One run of text of a page, in the order the PDF draws it; `eol`: the last of its line. */
export interface Item { str: string; eol?: boolean }

export interface PdfText {
  /** Every item's text in order, a line break after the last item of a line and after each page. */
  full: string;
  /** Where each page starts in `full`, and one more: where the text ends. */
  pages: number[];
  /** Where each item's text stands in `full`, page by page: [start, end). */
  spans: [number, number][][];
}

export function textOf(pages: Item[][]): PdfText {
  let full = '';
  const starts: number[] = [], spans: [number, number][][] = [];
  for (const items of pages) {
    starts.push(full.length);
    spans.push(items.map((it) => { const s = full.length; full += it.str + (it.eol ? '\n' : ''); return [s, s + it.str.length]; }));
    full += '\n';
  }
  starts.push(full.length);
  return { full, pages: starts, spans };
}

/** A page's words, white space evened: what two builds' pages are compared by. */
export const pageWords = (t: PdfText, page: number): string => t.full.slice(t.pages[page], t.pages[page + 1]).replace(/\s+/g, ' ').trim();

/** The parts of items that the text from `start` to `end` (in `full`) covers: page, item, and from where to where in its text. */
export function pieces(t: PdfText, start: number, end: number): { page: number; item: number; a: number; b: number }[] {
  const out: { page: number; item: number; a: number; b: number }[] = [];
  t.spans.forEach((items, page) => {
    if (t.pages[page + 1]! <= start || t.pages[page]! >= end) return;
    items.forEach(([s, e], item) => {
      const a = Math.max(start, s), b = Math.min(end, e);
      if (b > a) out.push({ page, item, a: a - s, b: b - s });
    });
  });
  return out;
}

// ---- two builds, page by page ----

/** A page of the PDF as it is now against the version master approved: `now` and `was` count pages from 0. A page
 *  removed stands in the order where it was, before the page that follows it; a page that moved stands where it is now. */
export type Step =
  | { kind: 'same' | 'changed' | 'moved'; now: number; was: number }
  | { kind: 'added'; now: number }
  | { kind: 'removed'; was: number };

const WORD = /[\p{L}\p{N}_]+(?:[.,'’:/-][\p{L}\p{N}_]+)*|[^\s\p{L}\p{N}_]/gu;
const words = (s: string): { t: string; s: number; e: number }[] => [...s.matchAll(WORD)].map((m) => ({ t: m[0], s: m.index, e: m.index + m[0].length }));

/** How many pages of the earlier build ahead a page of the newer one is looked for, between two pages that read the
 *  same: it keeps the comparison growing with the pages, not with their square, however many pages differ. */
const LOOK = 8;

/** The pages of two builds, each by its words (pageWords): the same pages first, then between them a page that reads
 *  at least half like one of the next few of the earlier build is that page changed; a page that reads exactly as a
 *  page of the earlier build elsewhere moved; the others are added or removed. Run in steps: it yields after each
 *  pair of pages it compares word by word, so the page can run it in slices and keep answering master (`sliced`);
 *  comparePages runs it at once. */
export function* comparing(was: string[], now: string[]): Generator<void, Step[], void> {
  const ids = new Map<string, string>(), id = (p: string) => { let k = ids.get(p); if (k === undefined) ids.set(p, (k = String(ids.size))); return k; };
  const pairs = lcs(was.map(id), now.map(id));          // the pages that read the same, compared by a short name each
  const wordsOf = new Map<string, string[]>(), bagOf = new Map<string, Map<string, number>>();
  const ws = (p: string) => { let w = wordsOf.get(p); if (!w) wordsOf.set(p, (w = words(p).map((x) => x.t))); return w; };
  const bag = (p: string) => { let b = bagOf.get(p); if (!b) { b = new Map(); for (const w of ws(p)) b.set(w, (b.get(w) ?? 0) + 1); bagOf.set(p, b); } return b; };
  /** At least half alike, the share of their words that stand in both, in order; the counts of the words first, which
   *  rule out most pairs without the comparison in order. */
  function* half(a: string, b: string): Generator<void, boolean, void> {
    const x = ws(a), y = ws(b);
    if (!x.length && !y.length) return true;
    if (4 * Math.min(x.length, y.length) < x.length + y.length) return false;
    let both = 0;
    const [small, big] = x.length <= y.length ? [bag(a), bag(b)] : [bag(b), bag(a)];
    for (const [w, n] of small) both += Math.min(n, big.get(w) ?? 0);
    if (4 * both < x.length + y.length) return false;
    yield;
    return 4 * lcs(x, y).length >= x.length + y.length;
  }
  const out: Step[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [was.length, now.length] as [number, number]]) {
    let ai = i;
    for (let y = j; y < pj; y++) {
      let hit = -1;
      for (let x = ai; x < Math.min(pi, ai + LOOK); x++) if (yield* half(was[x]!, now[y]!)) { hit = x; break; }
      if (hit < 0) { out.push({ kind: 'added', now: y }); continue; }
      for (let x = ai; x < hit; x++) out.push({ kind: 'removed', was: x });
      out.push({ kind: 'changed', now: y, was: hit });
      ai = hit + 1;
    }
    for (let x = ai; x < pi; x++) out.push({ kind: 'removed', was: x });
    if (pj < now.length) out.push({ kind: 'same', now: pj, was: pi });
    i = pi + 1; j = pj + 1;
  }
  const gone = new Map<string, number[]>();             // a page added that reads exactly as one removed: that page moved
  out.forEach((s, k) => { if (s.kind === 'removed' && ws(was[s.was]!).length) { const l = gone.get(was[s.was]!) ?? []; l.push(k); gone.set(was[s.was]!, l); } });
  const drop = new Set<number>();
  out.forEach((s, k) => {
    if (s.kind !== 'added') return;
    const k2 = gone.get(now[s.now]!)?.shift();
    if (k2 === undefined) return;
    out[k] = { kind: 'moved', now: s.now, was: (out[k2] as { was: number }).was };
    drop.add(k2);
  });
  return out.filter((_, k) => !drop.has(k));
}

/** The comparison at once. */
export function comparePages(was: string[], now: string[]): Step[] {
  const run = comparing(was, now);
  for (;;) { const r = run.next(); if (r.done) return r.value; }
}

/** What the comparison counts as master sees it: the pages of the newer build that differ (changed, added or moved),
 *  and the pages of the earlier build that were removed, apart. */
export function counts(steps: Step[]): { differ: number; removed: number } {
  let differ = 0, removed = 0;
  for (const s of steps) if (s.kind === 'removed') removed++; else if (s.kind !== 'same') differ++;
  return { differ, removed };
}

/** Page numbers as a short list: at most ten, then how many more. */
const list = (ns: number[]): string => ns.slice(0, 10).join(', ') + (ns.length > 10 ? ` and ${ns.length - 10} more` : '');

/** The comparison in one line, pages counted from 1: "3 pages differ: 1, 2, 4; 1 removed: page 3 of the version you
 *  approved". '' when nothing differs. */
export function summary(steps: Step[]): string {
  const differ = steps.flatMap((s) => (s.kind !== 'same' && s.kind !== 'removed' ? [s.now + 1] : []));
  const gone = steps.flatMap((s) => (s.kind === 'removed' ? [s.was + 1] : []));
  const parts: string[] = [];
  if (differ.length) parts.push(`${plural(differ.length, 'page')} ${differ.length === 1 ? 'differs' : 'differ'}: ${list(differ)}`);
  if (gone.length) parts.push(`${gone.length} removed: ${gone.length === 1 ? 'page' : 'pages'} ${list(gone)} of the version you approved`);
  return parts.join('; ');
}

/** On a page that changed: where the words that are new stand in `now` ([start, end), a run of new words together),
 *  and the runs of words that were taken out of `was`. White space alone changes nothing. */
export function wordChanges(was: string, now: string): { added: [number, number][]; removed: string[] } {
  const a = words(was), b = words(now), pairs = lcs(a.map((w) => w.t), b.map((w) => w.t));
  const kept = new Set(pairs.map(([, y]) => y)), had = new Set(pairs.map(([x]) => x));
  const added: [number, number][] = [], removed: string[] = [];
  let run: [number, number] | null = null;
  b.forEach((w, y) => {
    if (kept.has(y)) { run = null; return; }
    if (run) run[1] = w.e; else added.push((run = [w.s, w.e]));
  });
  let gone: string[] = [];
  a.forEach((w, x) => {
    if (!had.has(x)) { gone.push(w.t); return; }
    if (gone.length) removed.push(gone.join(' '));
    gone = [];
  });
  if (gone.length) removed.push(gone.join(' '));
  return { added, removed };
}

/** The words of two builds compared: the steps, and on each changed page (by its number now) the new words' places in
 *  the newer build's `full` and the runs of words taken out. */
export interface Words { steps: Step[]; added: Map<number, [number, number][]>; removed: Map<number, string[]> }

/** The comparison of the two builds' pages, then the words of each changed page, as steps for `sliced`. */
export function* compareAll(was: PdfText, now: PdfText): Generator<void, Words, void> {
  const pagesOf = (t: PdfText) => t.pages.slice(0, -1).map((_, i) => pageWords(t, i));
  const steps = yield* comparing(pagesOf(was), pagesOf(now));
  const added = new Map<number, [number, number][]>(), removed = new Map<number, string[]>();
  for (const s of steps) {
    if (s.kind !== 'changed') continue;
    yield;
    const c = wordChanges(was.full.slice(was.pages[s.was], was.pages[s.was + 1]), now.full.slice(now.pages[s.now], now.pages[s.now + 1]));
    added.set(s.now, c.added.map(([a, b]) => [a + now.pages[s.now]!, b + now.pages[s.now]!]));
    removed.set(s.now, c.removed);
  }
  return { steps, added, removed };
}

/** Runs a comparison in slices of a few milliseconds, the page's own work between them, so the page answers master at
 *  once whatever the number of pages; null when it was let go meanwhile. */
export async function sliced<T>(run: Generator<void, T, void>, alive: () => boolean, slice = 12): Promise<T | null> {
  let since = performance.now();
  for (;;) {
    const r = run.next();
    if (r.done) return r.value;
    if (performance.now() - since < slice) continue;
    await new Promise((go) => setTimeout(go, 0));
    if (!alive()) return null;
    since = performance.now();
  }
}

// ---- the pictures of two pages ----

/** A grey difference up to this is none: the smoothing of edges. */
export const TOLERANCE = 8;
/** Rows of changed pixels this close are one band: a changed line or paragraph is one outline. */
export const GAP = 3;
/** A page is drawn for the comparison at most this many pixels on its long side: about 2.4 million pixels a page. */
export const MAX_RASTER_SIDE = 1536;

export const rasterScale = (width: number, height: number): number => Math.min(1, MAX_RASTER_SIDE / Math.max(width, height));

/** A band of changed pixels as fractions of the page, from its upper left. */
export interface Box { x: number; y: number; w: number; h: number }
interface Pixels { width: number; height: number; data: Uint8ClampedArray }

/** The page pairs whose pictures are compared: a page that reads the same or moved, against the page it was; a page
 *  whose words changed, against the approved page of the same number where there is one (its text may have flowed).
 *  An added page is framed whole, and a removed one said apart: neither is compared by its picture. */
export function bandPairs(earlierPages: number, steps: Step[]): { was: number; now: number }[] {
  return steps.flatMap((s) => {
    if (s.kind === 'same' || s.kind === 'moved') return [{ now: s.now, was: s.was }];
    if (s.kind === 'changed') return s.now < earlierPages ? [{ now: s.now, was: s.now }] : [];
    return [];
  });
}

/** The bands of two drawings of a page where their grey differs; pages of another size differ whole. */
export function pixelBands(was: Pixels, now: Pixels, pageWidth = now.width, pageHeight = now.height): Box[] {
  const { width, height, data } = now, before = was.data;
  if (was.width !== width || was.height !== height) return [{ x: 0, y: 0, w: 1, h: 1 }];
  const bands: Box[] = [];
  let top = -1, bottom = -1, left = width, right = -1;
  const finish = () => {
    if (top >= 0) bands.push({
      x: left / pageWidth, y: top / pageHeight,
      w: (Math.min(right + 1, pageWidth) - left) / pageWidth,
      h: (Math.min(bottom + 1, pageHeight) - top) / pageHeight,
    });
  };
  for (let y = 0, i = 0; y < height; y++) {
    let lo = width, hi = -1;
    for (let x = 0; x < width; x++, i += 4) {
      const difference = (data[i]! - before[i]!) * 299 + (data[i + 1]! - before[i + 1]!) * 587 + (data[i + 2]! - before[i + 2]!) * 114;
      if (Math.abs(difference) > TOLERANCE * 1000) { lo = Math.min(lo, x); hi = x; }
    }
    if (hi < 0) continue;
    if (top < 0 || y - bottom - 1 > GAP) {
      finish();
      top = y; left = lo; right = hi;
    } else {
      left = Math.min(left, lo); right = Math.max(right, hi);
    }
    bottom = y;
  }
  finish();
  return bands;
}

/** The steps with the pictures' word: a page that reads the same but whose picture differs changed (not its words). */
export function withBands(steps: Step[], bands: Map<number, Box[]>): Step[] {
  return steps.map((s) => (s.kind === 'same' && bands.get(s.now)?.length ? { kind: 'changed', now: s.now, was: s.was } : s));
}
