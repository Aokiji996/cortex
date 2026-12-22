// Where a comment sits in a file. The hub keeps a comment's anchor as the contract's passage,
// {lines: [first, last], quote, prefix?, suffix?, nth?}, lines counted from 1; the agents edit the
// file after master wrote the comment, so the quote and the words around it, not the line number,
// say where the passage is now.
//
// The words around a passage are read as the page reads a file (ui/src/passage.ts): every run of
// blanks and line ends is one space, there is none at the file's start, and 32 characters are
// taken on each side. The page writes the same for its own passages, which may quote words inside
// lines; both kinds are found again here.

import type { Anchor } from '../hub/types.ts';

const QUOTE_LINES = 20;
/** How much of the text around a passage an anchor carries on each side: as the page's passages do. */
const AROUND = 32;

/** The file's text as the page reads it: every run of blanks and line ends one space, none at its start; with the line (from 0) of each character. */
interface Flat {
  flat: string;
  line: number[];
}

function flatten(lines: readonly string[]): Flat {
  let flat = '';
  const line: number[] = [];
  let space = true; // (none at the file's start)
  lines.forEach((l, i) => {
    const text = i < lines.length - 1 ? `${l}\n` : l;
    for (let k = 0; k < text.length; k++) {
      const sp = /\s/.test(text[k]);
      if (sp && space) continue;
      flat += sp ? ' ' : text[k];
      line.push(i);
      space = sp;
    }
  });
  return { flat, line };
}

/** Where the text of lines `start`..`end` (from 0) stands in the flat text: its first and last character; undefined when they hold no text. */
function spanOf(f: Flat, start: number, end: number): { from: number; to: number } | undefined {
  let from = f.line.findIndex((l) => l >= start);
  if (from < 0) return undefined;
  let to = from - 1;
  while (to + 1 < f.line.length && f.line[to + 1] <= end) to++;
  while (from <= to && f.flat[from] === ' ') from++;
  while (to >= from && f.flat[to] === ' ') to--;
  return from <= to ? { from, to } : undefined;
}

/** The words right before and right after the characters `from`..`to` of the flat text; `size` of each at most. */
const aroundSpan = (f: Flat, from: number, to: number, size = AROUND): { prefix: string; suffix: string } => ({
  prefix: f.flat.slice(Math.max(0, from - size), from),
  suffix: f.flat.slice(to + 1, to + 1 + size),
});

/** The anchor of lines `start`..`end` (counted from 0, both included) of a file, with the words around it. */
export function makeAnchor(lines: readonly string[], start: number, end: number): Anchor {
  // Blank lines read like every other blank line: the nearest line with text (above; below at the top
  // of a file) is taken into the passage, so that the comment has a text to follow.
  if (lines.slice(start, end + 1).every((l) => !l.trim())) {
    let above = start;
    while (above >= 0 && !lines[above]?.trim()) above--;
    let below = end;
    while (below < lines.length && !lines[below]?.trim()) below++;
    if (above >= 0) start = above;
    else if (below < lines.length) end = below;
  }
  const quoted = Math.min(end, start + QUOTE_LINES - 1);
  const anchor: Anchor = { lines: [start + 1, end + 1], quote: lines.slice(start, quoted + 1).join('\n') };
  // (Which of several equal passages inside its own lines it is, the page's `nth`, is never written: a
  // passage of whole lines that starts on its first line is the first there, which is what no number means.)
  const f = flatten(lines);
  const span = spanOf(f, start, quoted);
  if (span) {
    const { prefix, suffix } = aroundSpan(f, span.from, span.to);
    if (prefix) anchor.prefix = prefix;
    if (suffix) anchor.suffix = suffix;
  }
  return anchor;
}

export interface Located {
  /** Counted from 0, both included. */
  start: number;
  end: number;
  /** The quoted passage is no longer in the file. */
  outdated: boolean;
  /** The place is not certain: the text is found where it may be another passage that reads the same, or there is no text to go by. */
  unsure: boolean;
  /** The anchor names lines and quotes nothing: it is kept at its line numbers, whatever is there now. */
  byNumber?: boolean;
  /** The quote stands nowhere, and the passage is placed between the words that stood before and after it. */
  between?: boolean;
}

/** A passage of two lines or a long line is taken for itself wherever it is found once; a short line may be any `}`. */
const tellsWhere = (quote: readonly string[]): boolean => quote.filter(Boolean).length > 1 || quote.join('').length >= 24;

/** The anchor's lines, when it names them as the contract writes them: two whole numbers from 1. */
function linesOf(anchor: Anchor | undefined): [number, number] | undefined {
  const l = anchor?.lines;
  if (!Array.isArray(l) || !Number.isInteger(l[0]) || l[0] < 1) return undefined;
  return [l[0], Number.isInteger(l[1]) && l[1] >= l[0] ? l[1] : l[0]];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Every place a string stands in another. */
function places(within: string, want: string): number[] {
  const out: number[] = [];
  if (!want) return out;
  for (let i = within.indexOf(want); i >= 0; i = within.indexOf(want, i + 1)) out.push(i);
  return out;
}

/** A place the quote stands: its lines (from 0), and the words around it. */
interface Found {
  start: number;
  end: number;
  prefix: string;
  suffix: string;
  /** Found as whole lines (VS Code's way), not as words inside lines (the page's). */
  whole: boolean;
}

/** Where the passage of an anchor is in the file now; no anchor is the whole file, on its first line. */
export function locateAnchor(lines: readonly string[], anchor: Anchor | undefined): Located {
  const last = Math.max(lines.length - 1, 0);
  const named = linesOf(anchor);
  const quote = text(anchor?.quote)
    .split('\n')
    .map((l) => l.trim());
  const blank = quote.every((q) => !q);
  if (!named && blank) return { start: 0, end: 0, outdated: false, unsure: false }; // the whole file
  const start = (named?.[0] ?? 1) - 1;
  const length = named ? named[1] - named[0] : quote.length - 1;
  const at = (s: number, state: 'sure' | 'unsure' | 'outdated'): Located => {
    const from = Math.min(Math.max(s, 0), last);
    return { start: from, end: Math.min(from + length, last), outdated: state === 'outdated', unsure: state === 'unsure' };
  };
  if (!anchor?.quote) return { ...at(start, 'unsure'), byNumber: true };

  const matches = (s: number) => s >= 0 && s + quote.length <= lines.length && quote.every((q, i) => lines[s + i].trim() === q);
  // A blank passage reads like every blank line: it cannot be followed.
  if (blank) return named && matches(start) ? at(start, 'sure') : at(start, 'outdated');

  const prefix = text(anchor.prefix);
  const suffix = text(anchor.suffix);
  const size = Math.max(AROUND, prefix.length, suffix.length);
  let flatOf: Flat | undefined;
  const flat = () => (flatOf ??= flatten(lines));

  // Where the quote stands as whole lines; else, as words inside lines (a passage of the page's).
  let found: Found[] = [];
  for (let s = 0; s + quote.length <= lines.length; s++) {
    if (!matches(s)) continue;
    const span = spanOf(flat(), s, s + quote.length - 1);
    const words = span ? aroundSpan(flat(), span.from, span.to, size) : { prefix: '', suffix: '' };
    found.push({ start: s, end: s + quote.length - 1, ...words, whole: true });
  }
  if (!found.length) {
    const want = text(anchor.quote).replace(/\s+/g, ' ').trim();
    const f = flat();
    found = places(f.flat, want).map((i) => ({ start: f.line[i], end: f.line[i + want.length - 1], ...aroundSpan(f, i, i + want.length - 1, size), whole: false }));
  }
  const placed = (c: Found, state: 'sure' | 'unsure'): Located =>
    c.whole ? at(c.start, state) : { start: Math.min(c.start, last), end: Math.min(Math.max(c.end, c.start), last), outdated: false, unsure: state === 'unsure' };
  const nearest = (list: Found[]): Found => (named ? list.reduce((a, b) => (Math.abs(b.start - start) < Math.abs(a.start - start) ? b : a)) : list[0]);
  const inItsLines = (c: Found) => !!named && c.start >= start && c.start <= start + length;

  /** The passage placed between the words that stood before and after it, when each stands once and in that order. */
  const between = (): Located | undefined => {
    if (!prefix || !suffix) return undefined;
    const f = flat();
    const before = places(f.flat, prefix);
    const after = places(f.flat, suffix);
    if (before.length !== 1 || after.length !== 1 || after[0] < before[0] + prefix.length - 1) return undefined;
    let from = before[0] + prefix.length;
    let to = after[0] - 1;
    while (from <= to && f.flat[from] === ' ') from++;
    while (to >= from && f.flat[to] === ' ') to--;
    const lineAt = (i: number) => f.line[Math.min(Math.max(i, 0), f.line.length - 1)] ?? 0;
    const s = from <= to ? lineAt(from) : lineAt(after[0]);
    const e = from <= to ? lineAt(to) : s;
    return { start: Math.min(s, last), end: Math.min(e, last), outdated: true, unsure: false, between: true };
  };

  // The quote stands nowhere: between the words around it, else at its old lines.
  if (!found.length) return between() ?? (named ? at(start, 'outdated') : { start: 0, end: 0, outdated: true, unsure: false });

  // The words around tell equal passages apart: the one whose text before ends with the prefix and
  // whose text after starts with the suffix. One that fits on one side only goes before one that
  // fits on none; when none fits, the passage itself changed and the words around place it.
  if (prefix || suffix) {
    const sides = (prefix ? 1 : 0) + (suffix ? 1 : 0);
    const score = (c: Found) => (prefix && c.prefix.endsWith(prefix) ? 1 : 0) + (suffix && c.suffix.startsWith(suffix) ? 1 : 0);
    const best = Math.max(...found.map(score));
    const fits = found.filter((c) => score(c) === best);
    if (best > 0) {
      const here = fits.find((c) => named && c.start === start);
      if (here) return placed(here, 'sure');
      if (fits.length === 1) return placed(fits[0], best === sides || tellsWhere(quote) ? 'sure' : 'unsure');
      return placed(nearest(fits), 'unsure');
    }
    const placedBetween = between();
    if (placedBetween) return placedBetween;
  }
  // Several places in its own lines: the page's number says which (from 1).
  const inside = found.filter(inItsLines);
  const nth = anchor.nth;
  if (inside.length > 1 && Number.isInteger(nth) && nth! >= 1 && nth! <= inside.length) return placed(inside[nth! - 1], 'sure');
  const here = found.find((c) => named && c.start === start);
  if (here) return placed(here, 'sure');
  if (!found.some((c) => c.whole) && inside.length === 1) return placed(inside[0], 'sure');
  // With lines, the nearest to where it was; without, the first.
  const best = nearest(found);
  const sure = found.length === 1 && best.whole && (tellsWhere(quote) || !named);
  return placed(best, sure ? 'sure' : 'unsure');
}
