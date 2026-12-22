// A text as it is: its characters set as text, never as markup, in a `<pre>`, with the line numbers
// in a column of their own beside it, so no number is ever part of a quote. What changed since
// master last approved the file is drawn in place, from the hub's diff: an added line and the
// words added inside a changed line on green, the words removed struck where they stood, a removed
// line struck between the lines with `−` for its number (difftext.ts `sourceLines`). What was
// removed is `.df-x`: no passage reads it, so the current lines keep their numbers and a comment's
// anchor is the same with the changes shown or hidden. The comments' passages are marked in the
// text. A line is never wrapped: the text scrolls sideways, and a step to a change (n, p), as the
// first look when the view opens, brings a changed word past the pane's width into view. The view
// tells where master is in it (`SourcePlace`), for the PDF beside a LaTeX source.
import { isolateTurns } from '../../text.ts';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { NO_BASE, offerSteps, OUT_OF_DATE } from '../../changes.ts';
import { currentHunk, setHunks, stepChange } from '../../diff.ts';
import { plainLines, sourceLines, type Row, type SrcLine } from '../../difftext.ts';
import { anchorOf, lineAt } from '../../passage.ts';
import { Head, markAll, type TextMark } from './doc.tsx';

/** Where master is in a source, for the PDF beside a LaTeX source to follow. Lines of the file as it is now, from 1. */
export interface SourcePlace {
  /** The first and the last line at least partly in view. */
  view: [number, number];
  /** The lines master points at: a click (one line), a selection (its lines), or the change n / p stepped to (its
   *  current lines; a change that only removed: the line now after it). */
  at: [number, number] | null;
  by: 'scroll' | 'click' | 'select' | 'step';
  /** Counts up with each report: the same place told twice is still told. */
  n: number;
}

/** The pre scrolls sideways (a line is never wrapped): brings the first change marked between `top` and `bottom` (the
 *  screen's band of the lines stepped to, or of the lines in view) into its view, when it stands outside it. */
function showAcross(pre: HTMLElement, top: number, bottom: number): void {
  const mark = [...pre.querySelectorAll<HTMLElement>('ins.df, del.df-x')].map((m) => m.getClientRects()[0])
    .find((r) => !!r && r.top + r.height / 2 > top && r.top + r.height / 2 < bottom);
  if (!mark) return;
  const box = pre.getBoundingClientRect(), from = box.left + pre.clientLeft, to = from + pre.clientWidth;
  if (mark.left >= from && mark.left < to - 24) return;
  pre.scrollLeft = Math.max(0, pre.scrollLeft + mark.left - from - 32);
}

/** The text's lines into the pre: kept text as text nodes, added words in `ins.df`, removed ones in `del.df-x`; a whole
 *  added line is one `ins.df.df-line`, a whole removed line one `del.df-x.df-line` holding its newline too, so hiding
 *  it takes the whole line. The kept and added text, joined, is the file exactly. */
function fill(pre: HTMLElement, lines: SrcLine[], text: string): void {
  const out: Node[] = [], last = lines.reduce((k, l, i) => (l.now !== null ? i : k), -1), eol = text.endsWith('\n');
  const tx = (t: string) => document.createTextNode(t);
  const el = (tag: 'ins' | 'del', cls: string, t: string) => { const e = document.createElement(tag); e.className = cls; e.textContent = t; return e; };
  lines.forEach((l, i) => {
    if (l.kind === 'del') {
      const t = l.segs.map((s) => s.t).join('');
      out.push(el('del', 'df-x df-line', i > last && !eol && last >= 0 ? '\n' + t : t + '\n'));
      return;
    }
    if (l.kind === 'add') { if (l.segs.length) out.push(el('ins', 'df df-line', l.segs[0]!.t)); }
    else for (const s of l.segs) out.push(s.k === 'same' ? tx(s.t) : s.k === 'add' ? el('ins', 'df', s.t) : el('del', 'df-x', s.t));
    if (i < last || eol) out.push(tx('\n'));
  });
  pre.replaceChildren(...out);
}

export function SourceView({ path, text, rows, marks, onPlaced, onChanges, onPlace, steps = true }: {
  path: string; text: string;
  /** n and p step through its changes (false beside a LaTeX source whose PDF alone changed: they step through the PDF's). */
  steps?: boolean;
  /** The hub's diff since the approval, as rows; null: nothing to compare (never approved, or read only). */
  rows: Row[] | null;
  marks: TextMark[];
  onPlaced(found: Record<string, [number, number] | null>): void;
  /** The number of changes drawn, NO_BASE, or OUT_OF_DATE. */
  onChanges?(n: number): void;
  onPlace?(p: SourcePlace): void;
}) {
  const pre = useRef<HTMLPreElement>(null), nums = useRef<HTMLDivElement>(null);
  const fit = useMemo(() => (rows ? sourceLines(text, rows) : null), [text, rows]);
  const lines = useMemo(() => fit ?? plainLines(text), [fit, text]);
  const marksKey = JSON.stringify(marks);
  const told = useRef({ n: 0, view: '', at: null as [number, number] | null });
  const across = useRef(false);
  const report = useRef(onPlace);
  report.current = onPlace;

  const tell = (by: SourcePlace['by'], at: [number, number] | null) => {
    const view = viewOf();
    if (!view || !report.current) return;
    const t = told.current;
    if (by === 'scroll' && view.join('-') === t.view) return;
    if (by !== 'scroll') t.at = at;
    t.view = view.join('-');
    report.current({ view, at: t.at, by, n: ++t.n });
  };
  /** The first and last line of the file as it is now at least partly in view. */
  const viewOf = (): [number, number] | null => {
    const box = nums.current, scroller = box?.closest<HTMLElement>('.pane-scroll');
    if (!box || !scroller) return null;
    const spans = [...box.querySelectorAll<HTMLElement>('span:not([data-del])')];
    if (!spans.length) return null;
    const r = scroller.getBoundingClientRect(), find = (fn: (s: HTMLElement) => boolean) => {
      let lo = 0, hi = spans.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (fn(spans[mid]!)) hi = mid; else lo = mid + 1; }
      return lo;
    };
    const first = Math.min(spans.length - 1, find((s) => s.getBoundingClientRect().bottom > r.top));
    const last = Math.max(first, find((s) => s.getBoundingClientRect().top >= r.bottom) - 1);
    return [first + 1, last + 1];
  };

  useLayoutEffect(() => {                              // the text, its changes, the comments' passages
    const root = pre.current;
    if (!root) return;
    fill(root, lines, text);                           // as text, never as markup: a file's content is not the page's
    isolateTurns(root, '.bidi');                       // a direction control turns no text: it is drawn as a mark
    onPlaced(markAll(root, marks));
  }, [lines, marksKey]);

  useLayoutEffect(() => {                              // the changes, one per run of marked lines
    const box = nums.current, root = pre.current;
    if (!box || !root) return;
    const runs: HTMLElement[][] = [];
    let run: HTMLElement[] | null = null;
    for (const s of box.querySelectorAll<HTMLElement>('span')) {
      if (s.dataset.df) { if (!run) runs.push((run = [])); run.push(s); } else run = null;
    }
    setHunks(root, runs);
    onChanges?.(!rows ? NO_BASE : !fit ? OUT_OF_DATE : runs.length);
    if (across.current || !runs.length) return;
    const frame = requestAnimationFrame(() => {        // once, when it opens: a change on the lines in view is shown
      const r = root.closest<HTMLElement>('.pane-scroll')?.getBoundingClientRect();
      if (!r || !root.isConnected) return;
      across.current = true;
      showAcross(root, r.top, r.bottom);
    });
    return () => cancelAnimationFrame(frame);
  }, [lines, rows, fit]);

  useEffect(() => {
    if (!onChanges || !steps) return;                    // beside a LaTeX source with no change, n and p are its PDF's
    return offerSteps({
      step: (d) => {
        const root = pre.current;
        if (!root) return 0;
        const k = stepChange(root, d), hunk = currentHunk(root);
        const seen = hunk.filter((x) => x.getClientRects().length);
        if (seen.length) showAcross(root, seen[0]!.getBoundingClientRect().top, seen[seen.length - 1]!.getBoundingClientRect().bottom);
        if (k && hunk.length) {
          const kept = hunk.filter((s) => !s.hasAttribute('data-del')).map((s) => Number(s.textContent));
          let after = hunk[hunk.length - 1]!.nextElementSibling;
          while (after && after.hasAttribute('data-del')) after = after.nextElementSibling;
          const n = kept.length ? null : Number(after?.textContent ?? 0) || lines.reduce((m, l) => Math.max(m, l.now ?? 0), 1);
          tell('step', kept.length ? [kept[0]!, kept[kept.length - 1]!] : [n!, n!]);
        }
        return k;
      },
    });
  }, [lines, steps]);

  useEffect(() => {                                    // where master is: scroll, click, selection
    const root = pre.current, scroller = root?.closest<HTMLElement>('.pane-scroll');
    if (!root || !scroller) return;
    let frame = 0;
    const scrolled = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; tell('scroll', null); }); };
    const up = () => window.setTimeout(() => {
      const sel = getSelection();
      if (!sel || !sel.rangeCount || !root.contains(sel.focusNode)) return;
      if (sel.isCollapsed) { const l = lineAt(root, sel.focusNode!, sel.focusOffset); if (l) tell('click', [l, l]); return; }
      const a = anchorOf(sel.getRangeAt(0), root);
      if (a) tell('select', a.lines);
    });
    scroller.addEventListener('scroll', scrolled, { passive: true });
    root.addEventListener('mouseup', up);
    tell('scroll', null);
    return () => { scroller.removeEventListener('scroll', scrolled); root.removeEventListener('mouseup', up); cancelAnimationFrame(frame); };
  }, [lines]);

  return <article class="doc src-doc">
    <Head path={path} properties={[]} />
    <div class="src">
      <div class="src-nums" aria-hidden="true" ref={nums}>{lines.length ? lines.map((l, i) => l.now === null
        ? <span key={`d${i}`} data-del="" data-df="removed">−</span>
        : <span key={i} data-df={l.kind === 'add' ? 'added' : l.kind === 'chg' ? 'changed' : undefined}>{l.now}</span>)
        : <span>1</span>}</div>
      <pre class="plain annotatable" ref={pre} />
    </div>
  </article>;
}
