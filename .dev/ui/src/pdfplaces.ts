// A comment not sent yet on a region of a PDF stays on its words when the PDF is built again and
// they move (58); a comment master sent is drawn no more. The region is kept as master drew it (its
// page, its box, the words under it); when the PDF shown is another, the words are looked for in it
// (runs of three words vote for a place, as texplace.ts finds a source's lines), and the box is
// drawn where they stand now, keeping its offset from their line. The offset is kept in this browser
// when the region is drawn; for a region whose offset is not kept the box is centred on the words'
// line. A region whose words still lie in its box, or are not found, stays as drawn. Pure but for
// the offsets this browser keeps.
import type { PdfWords } from './texplace.ts';
import type { Region } from './types.ts';

const STORE = 'hub.pdf.offsets', LIMIT = 256;
const WORDS = /[\p{L}\p{N}]+/gu;

/** Where a region's words stand in a PDF: the page (from 0) and the band of their line(s), fractions of its height. */
export interface Band { page: number; top: number; bottom: number }

const keyOf = (r: Region): string => JSON.stringify([r.page, r.rect, r.quote ?? '']);

function readOffsets(): Map<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return new Map(Array.isArray(v) ? v.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isFinite(x[1])) : []);
  } catch { return new Map(); }
}
let offsets: Map<string, number> | undefined;

/** Where the words of `quote` stand in the PDF; the place nearest `near` (a page from 0) when they stand in several.
 *  Null when they are not found. */
export function findQuote(quote: string, pdf: PdfWords, near = 0): Band | null {
  const q = [...quote.toLowerCase().matchAll(WORDS)].map((m) => m[0]);
  const w = pdf.words;
  if (!q.length || !w.length) return null;
  let starts: number[] = [];
  if (q.length >= 3) {
    const votes = new Map<number, number>();
    for (let i = 0; i + 2 < q.length; i++) for (const j of pdf.runs.get(`${q[i]} ${q[i + 1]} ${q[i + 2]}`) ?? []) votes.set(j - i, (votes.get(j - i) ?? 0) + 1);
    const best = Math.max(0, ...votes.values());
    if (best < Math.min(2, q.length - 2)) return null;
    starts = [...votes].filter(([, n]) => n === best).map(([d]) => d);
  } else {
    for (let j = 0; j + q.length <= w.length; j++) if (q.every((x, k) => w[j + k]!.w === x)) starts.push(j);
  }
  if (!starts.length) return null;
  const pageAt = (d: number) => w[Math.max(0, Math.min(w.length - 1, d))]!.page;
  const d = starts.sort((a, b) => Math.abs(pageAt(a) - near) - Math.abs(pageAt(b) - near) || a - b)[0]!;
  const from = Math.max(0, d), to = Math.min(w.length, d + q.length), page = w[from]!.page;
  const on = w.slice(from, to).filter((x) => x.page === page);
  if (!on.length) return null;
  return { page, top: Math.min(...on.map((x) => x.top)), bottom: Math.max(...on.map((x) => x.bottom)) };
}

/** Keeps the offset of a region master just drew from the line of its words, in this browser. */
export function rememberRegion(r: Region, pdf: PdfWords): void {
  if (!r.quote) return;
  const band = findQuote(r.quote, pdf, r.page - 1);
  if (!band || band.page !== r.page - 1) return;
  const kept = offsets ??= readOffsets(), id = keyOf(r);
  kept.delete(id);
  kept.set(id, r.rect[1] - band.top);
  if (kept.size > LIMIT) kept.delete(kept.keys().next().value!);
  try { localStorage.setItem(STORE, JSON.stringify([...kept])); } catch { /* kept for this tab */ }
}

/** Where a comment's region is drawn in the PDF shown: on its words' line when they moved, keeping its offset from it;
 *  null when it stays as drawn (no words, not found, or still under its box). */
export function followRegion(r: Region, pdf: PdfWords | null): { page: number; rect: Region['rect'] } | null {
  if (!r.quote || !pdf) return null;
  const band = findQuote(r.quote, pdf, r.page - 1);
  if (!band) return null;
  const [x, y, w, h] = r.rect;
  if (band.page === r.page - 1 && band.bottom >= y - 0.002 && band.top <= y + h + 0.002) return null;      // still under it
  const kept = (offsets ??= readOffsets()).get(keyOf(r));
  const top = kept !== undefined ? band.top + kept : (band.top + band.bottom) / 2 - h / 2;
  const at = Math.round(Math.max(0, Math.min(1 - h, top)) * 1e4) / 1e4;
  return { page: band.page, rect: [x, at, w, h] };
}
