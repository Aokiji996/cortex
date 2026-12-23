// Where a comment points (the contract's "A comment's anchor"): a passage of a text, a region of a
// PDF page, or a region of a picture. Here: the shapes read back defensively, the words said beside
// a comment, the region a drag makes, and the lines of a LaTeX source where the words under a region
// of its PDF stand. Pure: no DOM.
import type { Anchor, Kind, Passage, PictureRegion, Region } from './types.ts';

/** How long a quote may be, in characters. */
export const QUOTE_MAX = 2000;
/** A drag smaller than this, in pixels along both sides, is a click: a point. */
export const POINT_PX = 4;

const unit = (v: number) => Math.min(1, Math.max(0, v));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The region from one point of a page to another, both as fractions of the page from its upper left, on a page drawn
 *  `width` by `height` pixels: [x, y, w, h] clamped to the page, 4 decimals; a drag under POINT_PX both ways is a point
 *  at its start, w = h = 0. */
export function rectFrom(a: { fx: number; fy: number }, b: { fx: number; fy: number }, width: number, height: number): Region['rect'] {
  const x0 = unit(a.fx), y0 = unit(a.fy), x1 = unit(b.fx), y1 = unit(b.fy);
  if (Math.abs(x1 - x0) * width < POINT_PX && Math.abs(y1 - y0) * height < POINT_PX) return [r4(x0), r4(y0), 0, 0];
  const x = Math.min(x0, x1), y = Math.min(y0, y1);
  return [r4(x), r4(y), r4(Math.min(Math.abs(x1 - x0), 1 - x)), r4(Math.min(Math.abs(y1 - y0), 1 - y))];
}

export const isPoint = (rect: Region['rect']): boolean => rect[2] === 0 && rect[3] === 0;

const pc = (v: number) => `${Math.round(v * 100)}%`;
/** Where on a page a point lies, in words: its third across and its third down. */
function placeWords(fx: number, fy: number): string {
  const across = fx < 1 / 3 ? 'left' : fx > 2 / 3 ? 'right' : '', down = fy < 1 / 3 ? 'upper' : fy > 2 / 3 ? 'lower' : '';
  if (!across && !down) return 'the centre';
  if (!across) return down === 'upper' ? 'the top' : 'the bottom';
  if (!down) return `the ${across}`;
  return `the ${down} ${across}`;
}

/** A region in a few words: "box at the upper left, 20% × 15% of the page", "point at the centre". */
export function regionWords(rect: Region['rect']): string {
  const [x, y, w, h] = rect;
  if (isPoint(rect)) return `point at ${placeWords(x, y)}`;
  return `box at ${placeWords(x + w / 2, y + h / 2)}, ${pc(w)} × ${pc(h)} of the page`;
}

export const linesWords = (l: [number, number]): string => (l[0] === l[1] ? `Line ${l[0]}` : `Lines ${l[0]}–${l[1]}`);

/** A passage of a paper's source in a few words: its file's own name and its lines, "main.tex · lines 14–16". */
export const fileLinesWords = (file: string, l: [number, number]): string => `${file.slice(file.lastIndexOf('/') + 1)} · ${linesWords(l).toLowerCase()}`;

export const isRegion = (a: Anchor): a is Region => 'page' in a;
/** A region of a picture: a rectangle and the picture's size, no page. */
export const isPictureRegion = (a: Anchor): a is PictureRegion => !('page' in a) && 'size' in a && 'rect' in a;

/** The third of a picture a point lies in, as the hub names it for agents: "upper left", "centre", "lower right". */
export function thirdOf(cx: number, cy: number): string {
  const third = (c: number, low: string, mid: string, high: string) => (c < 1 / 3 ? low : c < 2 / 3 ? mid : high);
  const v = third(cy, 'upper', 'middle', 'lower'), h = third(cx, 'left', 'centre', 'right');
  return v === 'middle' && h === 'centre' ? 'centre' : `${v} ${h}`;
}

/** A region of a picture in a few words, as the hub says it to agents: "the region at the upper left, 20% × 15%",
 *  "the point at the centre (50% across, 40% down)". */
export function pictureWords(rect: PictureRegion['rect']): string {
  const [x, y, w, h] = rect;
  if (isPoint(rect)) return `the point at the ${thirdOf(x, y)} (${pc(x)} across, ${pc(y)} down)`;
  return `the region at the ${thirdOf(x + w / 2, y + h / 2)}, ${pc(w)} × ${pc(h)}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The line beside a comment: where it points, or that it is on the whole item. */
export function anchorWords(anchor: Anchor | null, kind: Kind): string {
  if (!anchor) return kind === 'outer' ? 'The whole thing' : kind === 'pdf' ? 'The whole PDF' : kind === 'image' ? 'The whole picture' : 'The whole doc';
  if (isPictureRegion(anchor)) return cap(pictureWords(anchor.rect));
  // words selected on a page: the lines they cover; a drawn region: its box or its point
  const what = (r: Region) => (r.bands?.length ? `words on ${r.bands.length === 1 ? 'one line' : `${r.bands.length} lines`}` : regionWords(r.rect));
  if (isRegion(anchor)) return `Page ${anchor.page} · ${what(anchor)}${anchor.lines ? ` · ${linesWords(anchor.lines).toLowerCase()} of the source` : ''}`;
  const p = anchor as Passage;
  return p.file ? fileLinesWords(p.file, p.lines) : linesWords(p.lines);
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lineRange = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) && v[0] >= 1 && v[1] >= v[0] ? [Math.floor(v[0]), Math.floor(v[1])] : null;
const str = (v: unknown, most = QUOTE_MAX): string | undefined => (typeof v === 'string' ? v.slice(0, most) : undefined);

/** What the hub kept as an anchor, read defensively: a passage, a region of a PDF page or of a picture, or nothing (the
 *  whole item). VS Code's `{lines}` without a quote is a passage with an empty quote. */
export function readAnchor(raw: unknown): Anchor | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  if (a.page === undefined && Array.isArray(a.rect) && a.rect.length === 4 && a.rect.every(num) && Array.isArray(a.size) && a.size.length === 2 && a.size.every(num)) {
    const [w, h] = a.size as number[];
    return { rect: (a.rect as number[]).map(unit) as PictureRegion['rect'], size: [Math.max(0, Math.round(w!)), Math.max(0, Math.round(h!))] };
  }
  if (num(a.page) && a.page >= 1 && Array.isArray(a.rect) && a.rect.length === 4 && a.rect.every(num)) {
    const rect = (a.rect as number[]).map(unit) as Region['rect'];
    const r: Region = { page: Math.floor(a.page), rect };
    const quote = str(a.quote), lines = lineRange(a.lines);
    if (quote) r.quote = quote;
    if (lines) r.lines = lines;
    if (Array.isArray(a.bands)) {
      const bands = a.bands.filter((b): b is number[] => Array.isArray(b) && b.length === 4 && b.every(num)).slice(0, 24).map((b) => b.map(unit) as Region['rect']);
      if (bands.length) r.bands = bands;
    }
    return r;
  }
  const lines = lineRange(a.lines);
  if (!lines) return null;
  const p: Passage = { lines, quote: str(a.quote) ?? '' };
  const prefix = str(a.prefix, 200), suffix = str(a.suffix, 200);
  if (prefix !== undefined) p.prefix = prefix;
  if (suffix !== undefined) p.suffix = suffix;
  if (num(a.nth) && a.nth >= 1) p.nth = Math.floor(a.nth);
  // a passage of a paper's source, on its PDF: a plain path from the worktree's top
  if (typeof a.file === 'string' && a.file && !a.file.split('/').some((x) => !x || x === '.' || x === '..')) p.file = a.file;
  return p;
}

// ---- the lines of a LaTeX source where some words of its PDF stand ----
interface Word { w: string; line: number }

/** A LaTeX source as its words with their lines: comments dropped, command names dropped with their arguments' words
 *  kept, the signs {}[]$~^_& dropped, lower case. */
export function texWords(source: string): Word[] {
  const out: Word[] = [];
  source.split('\n').forEach((raw, i) => {
    const line = raw.replace(/(^|[^\\])%.*$/, '$1')            // a comment, not an escaped \%
      .replace(/\\[a-zA-Z@]+\*?/g, ' ')                          // a command's name
      .replace(/\\./g, ' ');                                    // an escaped sign
    for (const m of line.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) out.push({ w: m[0], line: i + 1 });
  });
  return out;
}

const quoteWords = (quote: string): string[] => [...quote.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);

/** The first and last line of the source where the words of `quote` stand, or null when they are not found. Every run
 *  of three quote words that stands in the source votes for where the quote lies; the place with the most votes wins
 *  when it has two or more (one is enough for a quote of three or four words whose run stands once). */
export function texLines(source: string, quote: string): [number, number] | null {
  const src = texWords(source), q = quoteWords(quote);
  if (q.length < 3 || src.length < 3) return null;
  const at = new Map<string, number[]>();
  for (let j = 0; j + 2 < src.length; j++) {
    const k = `${src[j]!.w} ${src[j + 1]!.w} ${src[j + 2]!.w}`;
    const list = at.get(k);
    if (list) list.push(j); else at.set(k, [j]);
  }
  const votes = new Map<number, number[]>();                 // offset (source index − quote index) → the quote indexes that voted
  let once = false;
  for (let i = 0; i + 2 < q.length; i++) {
    const hits = at.get(`${q[i]} ${q[i + 1]} ${q[i + 2]}`) ?? [];
    if (hits.length === 1) once = true;
    for (const j of hits) {
      const d = j - i, list = votes.get(d);
      if (list) list.push(i); else votes.set(d, [i]);
    }
  }
  let best: [number, number[]] | null = null;
  for (const v of votes) if (!best || v[1].length > best[1].length || (v[1].length === best[1].length && v[0] < best[0])) best = v;
  if (!best) return null;
  const [d, voters] = best;
  if (voters.length < 2 && !(q.length <= 4 && once && votes.size === 1)) return null;
  const first = src[voters[0]! + d]!.line, last = src[voters[voters.length - 1]! + d + 2]!.line;
  return [Math.min(first, last), Math.max(first, last)];
}
