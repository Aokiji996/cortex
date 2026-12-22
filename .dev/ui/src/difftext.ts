// What changed in a file since master last approved it, from the hub's unified diff (`git diff`
// from the approved blob to the file as it is now): the diff as rows, the words that changed inside
// a pair of lines, and a text's lines as it is now with the approved lines that were removed put
// back where they stood, to be drawn in place (source.tsx). Pure: no DOM.

export type RowKind = 'ctx' | 'add' | 'del' | 'hunk';
export interface Row {
  kind: RowKind;
  /** The line in the approved file (ctx, del), counted from 1. */
  was?: number;
  /** The line in the file as it is now (ctx, add), counted from 1; for a removed line, the line now after the place it stood. */
  now?: number;
  text: string;
  /** Where the words that changed stand in `text`, as [start, end) character ranges (a line of a changed pair only). */
  marks?: [number, number][];
  /** The line has no newline at its end (git's "\ No newline at end of file"). */
  noEol?: boolean;
}

/** The most table cells a comparison of words may take. */
const CELLS = 4_000_000;

/** The longest common subsequence of two lists, as pairs of indexes. The ends the two share are taken off first; what is
 *  left between them is compared in a table, and when that would be larger than CELLS it is given up as wholly different. */
export function lcs(a: string[], b: string[]): [number, number][] {
  const out: [number, number][] = [];
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) { out.push([head, head]); head++; }
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const n = a.length - head - tail, m = b.length - head - tail, W = m + 1;
  if (n > 0 && m > 0 && (n + 1) * W <= CELLS) {
    const d = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i * W + j] = a[head + i] === b[head + j] ? d[(i + 1) * W + j + 1]! + 1 : Math.max(d[(i + 1) * W + j]!, d[i * W + j + 1]!);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[head + i] === b[head + j]) { out.push([head + i, head + j]); i++; j++; } else if (d[(i + 1) * W + j]! >= d[i * W + j + 1]!) i++; else j++;
    }
  }
  for (let k = tail; k > 0; k--) out.push([a.length - k, b.length - k]);
  return out;
}

/** A line's words, spaces and signs, each with where it starts. */
function tokens(line: string): { t: string; s: number }[] {
  const out: { t: string; s: number }[] = [];
  for (const m of line.matchAll(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu)) out.push({ t: m[0], s: m.index });
  return out;
}

/** The words of two lines that are not in both, as character ranges of each line; spaces are never marked alone. */
export function changedWords(was: string, now: string): { was: [number, number][]; now: [number, number][] } {
  const a = tokens(was), b = tokens(now), same = lcs(a.map((x) => x.t), b.map((x) => x.t));
  const keptA = new Set(same.map(([i]) => i)), keptB = new Set(same.map(([, j]) => j));
  const ranges = (list: { t: string; s: number }[], kept: Set<number>): [number, number][] => {
    const out: [number, number][] = [];
    list.forEach((x, i) => {
      if (kept.has(i)) return;
      const end = x.s + x.t.length, last = out[out.length - 1];
      if (/^\s+$/.test(x.t)) { if (last && last[1] === x.s && !kept.has(i + 1) && i + 1 < list.length) last[1] = end; return; }
      if (last && last[1] === x.s) last[1] = end; else out.push([x.s, end]);
    });
    return out;
  };
  return { was: ranges(a, keptA), now: ranges(b, keptB) };
}

/** The diff as rows: hunk heads, kept, removed and added lines with both line numbers. A run of removed lines followed
 *  by added ones is paired line by line, and the words that changed in each pair are marked. */
export function parseDiff(text: string): Row[] {
  const rows: Row[] = [];
  let was = 0, now = 0, inHunk = false, dels: Row[] = [], adds: Row[] = [];
  const pair = () => {
    for (let i = 0; i < Math.min(dels.length, adds.length); i++) {
      const d = dels[i]!, a = adds[i]!, w = changedWords(d.text, a.text);
      if (w.was.length) d.marks = w.was;
      if (w.now.length) a.marks = w.now;
    }
    dels = []; adds = [];
  };
  for (const line of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      pair();
      inHunk = true;
      was = Number(h[1]); now = Number(h[2]);
      if (was === 0) was = 1;                            // a hunk on an empty side starts at line 0
      if (now === 0) now = 1;
      rows.push({ kind: 'hunk', text: line });
      continue;
    }
    if (!inHunk) continue;                               // the head of the diff: names and blobs
    const sign = line[0], body = line.slice(1);
    if (sign === '\\') { const last = rows[rows.length - 1]; if (last && last.kind !== 'hunk') last.noEol = true; continue; }
    if (sign === ' ') { pair(); rows.push({ kind: 'ctx', was: was++, now: now++, text: body }); continue; }
    if (sign === '-') { if (adds.length) pair(); const r: Row = { kind: 'del', was: was++, now, text: body }; dels.push(r); rows.push(r); continue; }
    if (sign === '+') { const r: Row = { kind: 'add', now: now++, text: body }; adds.push(r); rows.push(r); continue; }
    if (line === '') continue;                           // the end of the text
    inHunk = false;                                      // anything else ends the hunks (another file's head)
    pair();
  }
  pair();
  return rows;
}

/** A piece of a line drawn in place: what both versions have, what was removed (at the place it stood), what was added. */
export interface Seg { t: string; k: 'same' | 'add' | 'del' }

function push(out: Seg[], t: string, k: Seg['k']): void {
  if (!t) return;
  const last = out[out.length - 1];
  if (last && last.k === k) last.t += t; else out.push({ t, k });
}

/** Two lines as one run of segments. Two changes with only spaces between them are one; a change of spacing alone is
 *  none. The `same` and `add` segments, joined, are `now` exactly. */
export function inlineWords(was: string, now: string): Seg[] {
  const a = tokens(was), b = tokens(now), key = (x: { t: string }) => (/^\s+$/.test(x.t) ? ' ' : x.t);
  const pairs = lcs(a.map(key), b.map(key)), runs: { a0: number; a1: number; b0: number; b1: number }[] = [];
  let i = 0, j = 0;
  for (const [pi, pj] of [...pairs, [a.length, b.length] as [number, number]]) {
    if (pi > i || pj > j) runs.push({ a0: i, a1: pi, b0: j, b1: pj });
    i = pi + 1; j = pj + 1;
  }
  const space = (list: { t: string }[], s: number, e: number) => list.slice(s, e).every((x) => !x.t.trim());
  for (let k = 0; k < runs.length - 1;) {
    const r = runs[k]!, r2 = runs[k + 1]!;
    if (space(a, r.a1, r2.a0) && space(b, r.b1, r2.b0)) { r.a1 = r2.a1; r.b1 = r2.b1; runs.splice(k + 1, 1); } else k++;
  }
  const out: Seg[] = [], text = (list: { t: string }[], s: number, e: number) => list.slice(s, e).map((x) => x.t).join('');
  let at = 0;
  for (const r of runs) {
    push(out, text(b, at, r.b0), 'same');
    const gone = text(a, r.a0, r.a1), come = text(b, r.b0, r.b1);
    if (!gone.trim()) push(out, come, come.trim() ? 'add' : 'same');
    else { push(out, gone, 'del'); push(out, come, come.trim() ? 'add' : 'same'); }
    at = r.b1;
  }
  push(out, text(b, at, b.length), 'same');
  return out;
}

/** One line of a text drawn in place: a line of the file as it is now (`now`, from 1), kept, added or changed (its
 *  words marked), or a removed line of the approved file (`now` null). */
export interface SrcLine { now: number | null; kind: 'same' | 'add' | 'chg' | 'del'; segs: Seg[] }

/** A text's lines as they are now, every one the same. */
export function plainLines(text: string): SrcLine[] {
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  return lines.map((t, i) => ({ now: i + 1, kind: 'same', segs: t ? [{ t, k: 'same' }] : [] }));
}

/** How alike two lines are, by their words: 0 to 1 (as the blocks of a drawn doc are paired, diff.ts). */
export function alikeWords(a: string, b: string): number {
  const re = /[\p{L}\p{N}]+/gu, wa = a.toLowerCase().match(re) ?? [], wb = b.toLowerCase().match(re) ?? [];
  if (!wa.length || !wb.length) return 0;
  const c = new Map<string, number>();
  for (const w of wa) c.set(w, (c.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) { const k = c.get(w); if (k) { common++; c.set(w, k - 1); } }
  return (2 * common) / (wa.length + wb.length);
}

/** The file as it is now, line by line, with the approved lines that were removed put back before the line that now
 *  stands where they stood. A removed line and an added one of the same run are one changed line when their words are
 *  alike (at least 0.5); the others stay removed and added. Null when a kept or added line of the diff is not the
 *  text's line at that number: the diff was read for other bytes. */
export function sourceLines(text: string, rows: Row[]): SrcLine[] | null {
  const now = plainLines(text), out: SrcLine[] = [];
  let next = 1, dels: Row[] = [], adds: Row[] = [];
  const same = (to: number) => { for (; next < to && next <= now.length; next++) out.push(now[next - 1]!); };
  const del = (r: Row) => out.push({ now: null, kind: 'del', segs: r.text ? [{ t: r.text, k: 'del' }] : [] });
  const flush = (): boolean => {
    if (!dels.length && !adds.length) return true;
    const start = adds.length ? adds[0]!.now! : dels[0]!.now!;
    if (start < next) return false;
    same(start);
    const pair: number[] = [];                         // the removed line each added one changes, -1 for none, in order
    for (let i = 0, from = 0; i < adds.length; i++) {
      let hit = -1;
      for (let x = from; x < dels.length; x++) if (alikeWords(dels[x]!.text, adds[i]!.text) >= 0.5) { hit = x; break; }
      pair.push(hit);
      if (hit >= 0) from = hit + 1;
    }
    let d = 0;
    for (let i = 0; i < adds.length; i++) {
      const a = adds[i]!, h = pair[i]!;
      if (a.now !== next || now[next - 1]?.segs.map((x) => x.t).join('') !== a.text) return false;
      // the removed lines stand before what came in their place: up to the one this line changes, or the next one changed
      const upTo = h >= 0 ? h : pair.slice(i + 1).find((x) => x >= 0) ?? dels.length;
      for (; d < upTo; d++) del(dels[d]!);
      if (h >= 0) { out.push({ now: next, kind: 'chg', segs: inlineWords(dels[h]!.text, a.text) }); d = h + 1; }
      else out.push({ now: next, kind: 'add', segs: a.text ? [{ t: a.text, k: 'add' }] : [] });
      next++;
    }
    for (; d < dels.length; d++) del(dels[d]!);
    dels = []; adds = [];
    return true;
  };
  for (const r of rows) {
    if (r.kind === 'del') { if (adds.length && !flush()) return null; dels.push(r); continue; }
    if (r.kind === 'add') { adds.push(r); continue; }
    if (!flush()) return null;
    if (r.kind === 'ctx') {
      if (r.now! < next || now[r.now! - 1]?.segs.map((x) => x.t).join('') !== r.text) return null;
      same(r.now!);
      out.push(now[next - 1]!);
      next++;
    }
  }
  if (!flush()) return null;
  same(now.length + 1);
  return out;
}

/** The diff from one text to another, as the hub writes one (`git diff`): one hunk with every line, kept, removed or
 *  added, so `parseDiff` reads it as it reads the hub's. '' when the two are the same. For a text the hub cannot
 *  compare: the one master was shown when its comments were sent (src/compare.ts). */
export function unifiedDiff(was: string, now: string): string {
  if (was === now) return '';
  const lines = (t: string) => { const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
  const a = lines(was), b = lines(now), out: string[] = [`@@ -1,${a.length} +1,${b.length} @@`];
  let i = 0, j = 0;
  for (const [x, y] of [...lcs(a, b), [a.length, b.length] as [number, number]]) {
    for (; i < x; i++) out.push(`-${a[i]}`);
    for (; j < y; j++) out.push(`+${b[j]}`);
    if (x < a.length && y < b.length) { out.push(` ${a[x]}`); i++; j++; }
  }
  return out.join('\n') + '\n';
}
