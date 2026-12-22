// Where some lines of a LaTeX source stand in its PDF: the way back of `texLines` (anchor.ts). The
// PDF's words are read once with their page and their height on it; the source's words (`texWords`)
// of the lines master is at vote, run of three by run of three, for a place in the PDF's words, and
// the place with the most votes names the page and the band its words stand in. Pure, no DOM.
import { texWords } from './anchor.ts';

/** A run of text of a PDF page with its place: `top` and `h` as fractions of the page's height, from its top. */
export interface PlacedItem { str: string; eol?: boolean; top: number; h: number }

/** One word of the PDF, lower case, with its page (from 0) and its height on it. */
export interface PdfWord { w: string; page: number; top: number; bottom: number }

/** The PDF's words, and where each run of three of them stands. */
export interface PdfWords { words: PdfWord[]; runs: Map<string, number[]> }

const WORDS = /[\p{L}\p{N}]+/gu;

/** The words of a PDF's pages with their places, runs of three indexed. A word broken at a line's end (`estima-` /
 *  `tion`) is joined into one, at the place of its first part. */
export function pdfWordsOf(pages: PlacedItem[][]): PdfWords {
  const words: PdfWord[] = [];
  pages.forEach((items, page) => {
    let broken = false;                                  // the last word was cut by a hyphen at the end of its line
    items.forEach((it, k) => {
      const ms = [...it.str.toLowerCase().matchAll(WORDS)];
      ms.forEach((m, i) => {
        if (i === 0 && broken && words.length && m.index === it.str.search(/\S/)) { words[words.length - 1]!.w += m[0]; return; }
        words.push({ w: m[0], page, top: it.top, bottom: it.top + it.h });
      });
      const ends = (it.eol || k === items.length - 1 || (items[k + 1] && items[k + 1]!.top > it.top + it.h * 0.5));
      broken = !!ends && /\p{L}-\s*$/u.test(it.str);
      if (!ms.length && !/^\s*$/.test(it.str)) broken = false;
    });
  });
  const runs = new Map<string, number[]>();
  for (let j = 0; j + 2 < words.length; j++) {
    const key = `${words[j]!.w} ${words[j + 1]!.w} ${words[j + 2]!.w}`, list = runs.get(key);
    if (list) list.push(j); else runs.set(key, [j]);
  }
  return { words, runs };
}

/** Where on a PDF page some words of the source stand. */
export interface TexPlace { page: number; top: number; bottom: number }

/** How far the lines are widened, on each side, until they hold enough words to be found. */
const WIDEN = [0, 2, 6, 15];
const ENOUGH = 6;

/** Where the source's lines `lines` (from 1, both ends in) stand in the PDF; null when their words are not found
 *  there. Lines with fewer than six words, or whose words are not found (a formula, a figure), take the words of the
 *  lines around them, 2, then 6, then 15 on each side. `sure`: a quarter of the words' runs must agree on the place,
 *  not two of them: asked where a wrong place is worse than none (whether a section stands in a PDF at all). */
export function placeOf(source: string, lines: [number, number], pdf: PdfWords, sure = false): TexPlace | null {
  const src = texWords(source);
  if (!src.length || !pdf.words.length) return null;
  let had = -1;
  for (const k of WIDEN) {
    const q = src.filter((w) => w.line >= lines[0] - k && w.line <= lines[1] + k);
    if (q.length === had || (q.length < ENOUGH && k !== WIDEN[WIDEN.length - 1])) continue;
    had = q.length;
    const found = vote(q.map((w) => w.w), pdf, sure);
    if (found) return found;
  }
  return null;
}

/** Every run of three of the words votes for an offset into the PDF's words; the offset with the most votes (at least
 *  two, or one when the words make one run only) names the PDF's words, and so the page most of them stand on and
 *  the band from the highest to the lowest of them there. */
function vote(q: string[], pdf: PdfWords, sure = false): TexPlace | null {
  if (q.length < 3) return null;
  const votes = new Map<number, number[]>();             // offset (PDF index − words' index) → the words' indexes that voted
  for (let i = 0; i + 2 < q.length; i++) {
    for (const j of pdf.runs.get(`${q[i]} ${q[i + 1]} ${q[i + 2]}`) ?? []) {
      const d = j - i, list = votes.get(d);
      if (list) list.push(i); else votes.set(d, [i]);
    }
  }
  let best: [number, number[]] | null = null;
  for (const v of votes) if (!best || v[1].length > best[1].length || (v[1].length === best[1].length && v[0] < best[0])) best = v;
  if (!best || (best[1].length < 2 && q.length > 3)) return null;
  if (sure && best[1].length < Math.max(2, Math.ceil((q.length - 2) / 4))) return null;      // a few words in common are no place
  const [d, voters] = best, named: PdfWord[] = [];
  for (const i of voters) for (let k = 0; k < 3; k++) { const w = pdf.words[i + d + k]; if (w) named.push(w); }
  const pages = new Map<number, number>();
  for (const w of named) pages.set(w.page, (pages.get(w.page) ?? 0) + 1);
  const page = [...pages].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  const on = named.filter((w) => w.page === page);
  return { page, top: Math.min(...on.map((w) => w.top)), bottom: Math.max(...on.map((w) => w.bottom)) };
}

/** A section's span in its document's PDF: where its first words stand (`first`) and where its last do (`last`; null
 *  when they are not found: the span then runs to the PDF's end). */
export interface TexSpan { first: TexPlace; last: TexPlace | null }

/** How many of a section's lines, from its first words and up to its last, are asked for the ends of its span. */
const END_LINES = 5;

/** Where a section's source stands in the PDF of its whole document: the place of its first words and of its last.
 *  Null when the first words are not found there (the section is not in this PDF, or was not built into it yet): a few
 *  words in common with another section are no place. A last place that would stand before the first is taken as not
 *  found. */
export function spanOf(source: string, pdf: PdfWords): TexSpan | null {
  const src = texWords(source);
  if (!src.length || !pdf.words.length) return null;
  const a = src[0]!.line, b = src[src.length - 1]!.line;
  const first = placeOf(source, [a, Math.min(b, a + END_LINES - 1)], pdf, true);
  if (!first) return null;
  const last = placeOf(source, [Math.max(a, b - END_LINES + 1), b], pdf, true);
  const after = !!last && (last.page > first.page || (last.page === first.page && last.bottom >= first.top));
  return { first, last: after ? last : null };
}
