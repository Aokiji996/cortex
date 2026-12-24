// A PDF drawn by the page itself with pdf.js: each page a canvas with its text laid over it,
// invisible and selectable. Pages are drawn as they come near the view and let go when far, so a
// long paper opens at once and holds the memory of a few pages. pdf.js is part of the build, loaded
// the first time a PDF is opened, and reads its worker, fonts and character maps from the page's
// own folder (build.mjs); WebAssembly is off, as the page's policy allows no compiled code.
// "Comment on a region" turns the pointer into a cross: a drag makes a box, a click a point, and
// the words of the page under it go with it.
//
// A PDF master approved before is compared with that version (pdfcompare.ts, pdfdiff.ts), shown or
// hidden with the review's diff (h). The PDF says its changes once, on its pages: a changed page is
// framed, its new words green where they stand, the bands of its picture that changed outlined; an
// added page is framed green; a removed one is a note where it stood. The review's head counts them
// ("3 changes since your approval"; beside a source "2 changes in the source · 1 change in the PDF").
// No line under the bar says what differs, that the pages are being compared or that the changes are
// hidden, and no page has a label above it (its number, a tag, the words taken out); a line stands
// only when it says why nothing is compared (a first review, no PDF kept or none at the merge base, a
// PDF that cannot be read), and a page says "as approved · f shows it as now" while f shows it so.
// n and p step through the changes on a pdf item; f flips a changed page between the version
// approved and now. A PDF reviewed on its own has one button in its bar, "Every change" (the key i),
// which opens "PDF comparison": every changed page with a link that goes to it (56). Beside a LaTeX
// source there is no such list and i does nothing.
//
// Beside a LaTeX source the PDF follows the place master reads there. When it is the whole document's
// PDF and the source one of its sections (`follow.whole`: `paper/main.pdf` beside
// `paper/sections/02-method.tex`), it opens at the section's place, where the source's first words
// stand, before master does anything; the section's span runs from the page of its first words to
// the page of its last, and the changes counted for the head, and stepped through by n and p, are
// those inside the span: a change on another page is drawn where master scrolls to it and is not
// counted. Where the section's words are not found the PDF opens at its top and one line says so.
// "Open in a new tab" opens the PDF itself (55). The region of a comment not sent yet stays on its
// words when the PDF is built again and they move (58, src/pdfplaces.ts).
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { isPoint, QUOTE_MAX, rectFrom } from '../../anchor.ts';
import { NO_BASE, NOTHING, offerFlip, offerSteps, offerZoom, type Zoom } from '../../changes.ts';
import { pieces, summary, textOf, withBands, type Box, type Step } from '../../pdfdiff.ts';
import { pdfWordsOf, placeOf, spanOf, type TexPlace } from '../../texplace.ts';
import { followRegion, rememberRegion } from '../../pdfplaces.ts';
import { usePdfPanelKey } from '../../keys-pdf.ts';
import { size } from '../../text.ts';
import type { PdfBase, Region } from '../../types.ts';
import { density as densityNow, holds, watchViewport } from '../../layout.ts';
import { Icon } from '../icons.tsx';
import { usePhone } from '../phone.tsx';
import type { SourcePlace } from './source.tsx';
import { opened, pageText, pdfjs, pdfWhy, readPages, useComparison, wrap, type Content, type Lib, type PageText } from './pdfcompare.ts';

type Rect = Region['rect'];
const boxStyle = (r: Rect) => (isPoint(r) ? `left:${r[0] * 100}%;top:${r[1] * 100}%` : `left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%`);
const r4 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;

/** The words of a page's text layer whose middle lies in the region (for a point: the word under it), in the order the
 *  page holds them. */
export function wordsIn(layer: Element, page: Element, rect: Rect): string {
  const box = page.getBoundingClientRect();
  if (!box.width || !box.height) return '';
  const [x, y, w, h] = rect, point = isPoint(rect), px = box.left + x * box.width, py = box.top + y * box.height;
  const range = document.createRange(), out: string[] = [], walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    for (const m of t.data.matchAll(/\S+/g)) {
      range.setStart(t, m.index);
      range.setEnd(t, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (point) { if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) out.push(m[0]); continue; }
      const fx = ((r.left + r.right) / 2 - box.left) / box.width, fy = ((r.top + r.bottom) / 2 - box.top) / box.height;
      if (fx >= x && fx <= x + w && fy >= y && fy <= y + h) out.push(m[0]);
    }
  }
  return out.join(' ').slice(0, QUOTE_MAX);
}

/** A text selection on a page as a region: the page it starts on, the box of what is selected on that page, and the
 *  selected words. Null when it is not on a drawn page. */
export function selectionRegion(range: Range): Region | null {
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const pg = start?.closest<HTMLElement>('.pdf-pg'), sheet = pg?.closest<HTMLElement>('.pdf-sheet');
  if (!pg || !sheet) return null;
  const box = pg.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const rects = [...range.getClientRects()].filter((r) => r.width && r.height && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom);
  if (!rects.length) return null;
  const left = Math.max(box.left, Math.min(...rects.map((r) => r.left))), top = Math.max(box.top, Math.min(...rects.map((r) => r.top)));
  const right = Math.min(box.right, Math.max(...rects.map((r) => r.right))), bottom = Math.min(box.bottom, Math.max(...rects.map((r) => r.bottom)));
  const said = range.cloneContents();
  for (const end of said.querySelectorAll('br')) end.replaceWith(' ');      // a line's end in the text layer, which a range's own words leave out
  const quote = (said.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, QUOTE_MAX);
  if (!quote) return null;
  const x = r4((left - box.left) / box.width), y = r4((top - box.top) / box.height);
  const r: Region = { page: Number(sheet.dataset.at) + 1, rect: [x, y, r4(Math.min((right - left) / box.width, 1 - x)), r4(Math.min((bottom - top) / box.height, 1 - y))], quote };
  const lines = linesOf(rects, box);
  if (lines.length) r.bands = lines;
  return r;
}

/** The lines a selection covers on a page, each as one box (fractions of the page), at most 24: its words are
 *  underlined there, as a passage of a text is. Boxes whose middles stand within half a line of each other are one line. */
function linesOf(rects: DOMRect[], box: DOMRect): Region['rect'][] {
  const lines: { top: number; bottom: number; left: number; right: number }[] = [];
  for (const r of [...rects].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const mid = (r.top + r.bottom) / 2, at = lines.find((l) => Math.abs((l.top + l.bottom) / 2 - mid) < Math.max(2, (l.bottom - l.top) / 2));
    if (at) { at.top = Math.min(at.top, r.top); at.bottom = Math.max(at.bottom, r.bottom); at.left = Math.min(at.left, r.left); at.right = Math.max(at.right, r.right); }
    else lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
  }
  return lines.slice(0, 24).map((l) => {
    const x = r4((Math.max(box.left, l.left) - box.left) / box.width), y = r4((Math.max(box.top, l.top) - box.top) / box.height);
    return [x, y, r4(Math.min((Math.min(box.right, l.right) - Math.max(box.left, l.left)) / box.width, 1 - x)), r4(Math.min((Math.min(box.bottom, l.bottom) - Math.max(box.top, l.top)) / box.height, 1 - y))];
  });
}

/** One drawn page's text items, to mark its new words: pdf.js's spans and the text each holds. */
type Paint = (p: number, divs: HTMLElement[], strs: string[]) => void;

/** The pages of the open PDF that are drawn: a canvas and the text over it, drawn when the page comes near the view and
 *  let go when it is far. */
class Sheets {
  scale = 1;
  private density = densityNow();
  private texts: Promise<Content>[] = [];
  private drawn = new Map<number, { canvas: HTMLCanvasElement; layer: HTMLElement; divs: HTMLElement[]; strs: string[]; scale: number; density: number }>();
  private near = new Set<number>();
  private io: IntersectionObserver | null = null;
  private running = false;
  private dead = false;
  inks: (HTMLElement | null)[] = [];
  private m: Lib;
  private pdf: PDFDocumentProxy;
  private paint: Paint;
  constructor(m: Lib, pdf: PDFDocumentProxy, paint: Paint) { this.m = m; this.pdf = pdf; this.paint = paint; }

  content(p: number): Promise<Content> {
    return (this.texts[p] ??= this.pdf.getPage(p + 1).then((page) => page.getTextContent() as Promise<Content>));
  }

  /** The pages near the view. */
  nearPages(): Set<number> { return this.near; }

  watch(root: Element | null, sheets: HTMLElement[], margin: number): void {
    this.io?.disconnect();
    // the pages near stay near until the new look has said each one's place (it says all of them at its start): forgotten
    // here, the text of the page in view would be taken away and drawn again at every new width of the pane
    this.io = new IntersectionObserver((seen, observer) => {
      if (observer !== this.io || this.dead) return;
      for (const e of seen) { const p = Number((e.target as HTMLElement).dataset.at); if (e.isIntersecting) this.near.add(p); else this.near.delete(p); }
      void this.pump();
    }, { root, rootMargin: `${margin}px 0px` });
    for (const s of sheets) this.io.observe(s);
  }

  /** Draws the pages near the view that are not drawn, or drawn at another zoom, one at a time, then lets go of far ones. */
  async pump(): Promise<void> {
    if (this.running || this.dead) return;
    this.running = true;
    try {
      for (;;) {
        const next = [...this.near].sort((a, b) => a - b).find((p) => {
          const sheet = this.drawn.get(p);
          return sheet?.scale !== this.scale || sheet.density !== this.density;
        });
        if (next === undefined || this.dead) break;
        await this.draw(next).catch(() => this.near.delete(next));
      }
    } finally { this.running = false; }
    for (const p of [...this.drawn.keys()]) if (!this.near.has(p)) this.forget(p);      // a page far from the view holds no canvas
  }

  private async draw(p: number): Promise<void> {
    const ink = this.inks[p], scale = this.scale, density = this.density;
    if (!ink) { this.near.delete(p); return; }
    const page = await this.pdf.getPage(p + 1), vp = page.getViewport({ scale });
    const k = Math.min(density, Math.sqrt(16e6 / (vp.width * vp.height)));      // at most 16 million pixels a page
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-canvas';
    canvas.width = Math.max(1, Math.round(Math.floor(vp.width) * k));
    canvas.height = Math.max(1, Math.round(Math.floor(vp.height) * k));
    await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp, ...(k !== 1 ? { transform: [k, 0, 0, k, 0, 0] } : {}) }).promise;
    const late = () => this.dead || this.inks[p] !== ink || scale !== this.scale || density !== this.density || !this.near.has(p);
    if (late()) { canvas.width = canvas.height = 0; return; }
    const had = this.drawn.get(p);
    if (had) {                                           // the text over it follows the zoom by itself
      had.canvas.replaceWith(canvas);
      had.canvas.width = had.canvas.height = 0;
      Object.assign(had, { canvas, scale, density });
      return;
    }
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    const text = new this.m.TextLayer({ textContentSource: await this.content(p) as never, container: layer, viewport: vp });
    await text.render();
    if (late()) { canvas.width = canvas.height = 0; return; }
    const end = document.createElement('div');
    end.className = 'endOfContent';
    layer.append(end);
    ink.replaceChildren(canvas, layer);
    const divs = [...text.textDivs], strs = [...text.textContentItemsStr];
    this.drawn.set(p, { canvas, layer, divs, strs, scale, density });
    this.paint(p, divs, strs);
  }

  private forget(p: number): void {
    const d = this.drawn.get(p);
    if (!d) return;
    const selection = getSelection();
    if (!this.dead && selection && !selection.isCollapsed && (d.layer.contains(selection.anchorNode) || d.layer.contains(selection.focusNode))) return;
    d.canvas.width = 0; d.canvas.height = 0;
    d.canvas.remove(); d.layer.remove();
    this.drawn.delete(p);
  }

  layer(p: number): HTMLElement | undefined { return this.drawn.get(p)?.layer; }

  /** Marks the drawn pages again: the comparison came in or changed. */
  repaint(): void { for (const [p, d] of this.drawn) this.paint(p, d.divs, d.strs); }

  zoom(scale: number): void {
    const density = densityNow();
    if (scale === this.scale && density === this.density) return;
    this.scale = scale;
    this.density = density;
    for (const p of this.drawn.keys()) if (!this.near.has(p)) this.forget(p);
    void this.pump();
  }

  destroy(): void {
    this.dead = true;
    this.io?.disconnect();
    for (const p of [...this.drawn.keys()]) this.forget(p);
  }
}

/** pdf.js's unit is a point (1/72 inch); a CSS pixel is 1/96 inch. */
const CSS_PX = 96 / 72;
const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4];

/** A region on the PDF to draw: that of a comment master has not sent (`d:<id>`), or of the one being written (`d:`);
 *  on a paper's PDF open for comments, also that of a comment master sent (`c:<id>`, `sent`), until the writer deals
 *  with it. A region made by selecting words (`bands`) underlines them; a drawn one is a box. */
export interface RegionMark { id: string; anchor: Region; words: string; kind?: 'explain' | 'approve'; sent?: boolean }

/** Where a PDF's text begins and ends across its pages, as fractions of a page's width: what a phone's window is fitted to,
 *  its margins left to a sideways scroll. What stands apart from the text (a page's number, a stamp up the margin) does not
 *  count. Null when the pages hold too little text to say. */
async function textAcross(pages: Sheets, sizes: [number, number][]): Promise<[number, number] | null> {
  const at: { l: number; r: number; n: number }[] = [];
  for (let p = 0; p < Math.min(sizes.length, 6); p++) for (const x of (await pages.content(p)).items as { str?: string; width?: number; transform?: number[] }[]) {
    if (!x.str?.trim() || !x.transform || !x.width || Math.abs(x.transform[1] ?? 0) > 0.01) continue;
    at.push({ l: x.transform[4]! / sizes[p]![0], r: (x.transform[4]! + x.width) / sizes[p]![0], n: x.str.length });
  }
  const all = at.reduce((n, x) => n + x.n, 0);
  if (all < 40) return null;
  const edge = (by: (x: { l: number; r: number }) => number, dir: 1 | -1) => {      // past the 1% of the letters that stand furthest out
    let n = 0;
    for (const x of [...at].sort((a, b) => dir * (by(a) - by(b)))) { n += x.n; if (n > all * 0.01) return by(x); }
    return dir > 0 ? 0 : 1;
  };
  return [Math.max(0, edge((x) => x.l, 1)), Math.min(1, edge((x) => x.r, -1))];
}

/** Where master stands in the pages: the page at the top of the view, and how far down it, as a fraction. */
interface Spot { page: number; frac: number }

function spotOf(root: HTMLElement): Spot | null {
  const scroller = root.closest<HTMLElement>('.pane-scroll');
  if (!scroller) return null;
  const top = scroller.getBoundingClientRect().top;
  for (const el of root.querySelectorAll<HTMLElement>('.pdf-sheet')) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= top) continue;
    return { page: Number(el.dataset.at), frac: r.height ? (top - r.top) / r.height : 0 };
  }
  return null;
}

function goTo(root: HTMLElement, spot: Spot): void {
  const scroller = root.closest<HTMLElement>('.pane-scroll'), el = root.querySelector<HTMLElement>(`.pdf-sheet[data-at="${spot.page}"]`);
  if (!scroller || !el) return;
  const r = el.getBoundingClientRect();
  scroller.scrollTop += r.top + spot.frac * r.height - scroller.getBoundingClientRect().top;
}

const bandStyle = (b: Box) => `left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%`;
/** How long a change n or p went to stays ringed, and how long master's own scroll of a following PDF holds it. */
const RING_MS = 1400, HOLD_MS = 2000;
/** A source's scroll settles this long before the PDF follows it. */
const SETTLE_MS = 150;
/** After both panes took another width the source is held to its line (src/place.ts) and tells its lines anew: that long
 *  the PDF keeps the page it was read at. */
const REWRAP_MS = 750;

/** A page of the PDF as it is drawn among the comparison's: its tag, and what the version approved held there. */
type Order = { page: number } | { gone: number };

export function PdfView({ bytes, hash, name, regions, onRegion, note, base, diff = true, steps = false, follow, onChanges, href, onShowDiff, onSay, most }: {
  bytes: ArrayBuffer; name: string; regions: RegionMark[];
  /** The largest scale Fit gives, in CSS pixels per point: a PDF shown alone across a wide window stays at a size
   *  that reads, centred, and is not blown up to the window's width. Left out: Fit fills the width. */
  most?: number;
  /** The hub's address of the PDF, for a new tab. */
  href?: string;
  /** Shows the changes when they are hidden: a link of the comparison's panel goes to a change. */
  onShowDiff?(): void;
  /** Words for master, when the key i cannot act. */
  onSay?(words: string): void;
  /** The hash of `bytes`: the PDF is read anew only when it changes, so a reload of the same bytes leaves it as it is.
   *  Without it, other bytes are another PDF. */
  hash?: string;
  /** A box or a point master drew, with the words under it. Without it, no region can be drawn. */
  onRegion?(r: Region): void;
  note?: ComponentChildren;
  /** The PDF master approved, to compare with; left out, nothing is compared (a doc not in review). */
  base?: PdfBase;
  /** The comparison is shown (h hides it). */
  diff?: boolean;
  /** n and p step through this PDF's changes (a pdf item; beside a LaTeX source they step through the source's). */
  steps?: boolean;
  /** The LaTeX source beside the PDF and where master is in it: the PDF follows that place. `whole`: the PDF is the
   *  whole document's and the source one of its sections: it opens at the section's place, and only the changes inside
   *  the section's span are counted and stepped through. */
  follow?: { source: string; place: SourcePlace | null; whole?: boolean };
  /** The number of changes, NO_BASE, NOTHING (with why), or null while they are compared. */
  onChanges?(n: number | null, why?: string): void;
}) {
  const [doc, setDoc] = useState<{ m: Lib; pdf: PDFDocumentProxy; sizes: [number, number][] } | null>(null);
  const [pages, setPages] = useState<PageText[] | null>(null);
  const [failed, setFailed] = useState('');
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState(1);
  const [marking, setMarking] = useState(false);
  const [drawing, setDrawing] = useState<{ page: number; rect: Rect } | null>(null);
  const [flipped, setFlipped] = useState<{ page: number; was: number } | null>(null);
  const [here, setHere] = useState<TexPlace | null>(null);
  const [panel, setPanel] = useState(false);
  const sheets = useRef<Sheets | null>(null), wrapEl = useRef<HTMLDivElement>(null), pagesEl = useRef<HTMLDivElement>(null);
  const grab = useRef<{ id: number; page: number; el: HTMLElement; from: { fx: number; fy: number } } | null>(null);

  const bytesNow = useRef(bytes);
  bytesNow.current = bytes;
  /** The PDF shown and the pdf.js task that read it, let go when another takes its place or the viewer goes. */
  const shown = useRef<PDFDocumentLoadingTask | null>(null);
  /** Where master stood when another PDF took the place of the one shown: set again once its pages are laid out. */
  const keep = useRef<Spot | null>(null);
  const paintNow = useRef<Paint>(() => undefined);
  useEffect(() => () => { sheets.current?.destroy(); sheets.current = null; void shown.current?.destroy().catch(() => undefined); shown.current = null; }, []);
  useEffect(() => {                                      // the PDF read from the very bytes master decides on
    // The PDF shown stays, pages and place, until the new one is read: a PDF changed on disk does not send master to its top.
    let dead = false, task: PDFDocumentLoadingTask | null = null;
    setFailed('');
    pdfjs().then(async (m) => {
      if (dead) return;
      task = opened(m, bytesNow.current);
      const pdf = await task.promise;
      const sizes = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1).then((p) => { const v = p.getViewport({ scale: 1 }); return [v.width, v.height] as [number, number]; })));
      if (dead) return;
      keep.current = pagesEl.current && shown.current ? spotOf(pagesEl.current) : null;
      sheets.current?.destroy();
      void shown.current?.destroy().catch(() => undefined);
      shown.current = task;
      task = null;
      const s = new Sheets(m, pdf, (p, divs, strs) => paintNow.current(p, divs, strs));
      sheets.current = s;
      setFlipped(null);
      setDoc({ m, pdf, sizes });
      const all = await readPages(pdf.numPages, () => !dead && sheets.current === s, async (i) => pageText(m, await s.content(i), await pdf.getPage(i + 1)));
      if (all && !dead && sheets.current === s) setPages(all);
    }).catch((e: unknown) => {
      if (dead) return;
      sheets.current?.destroy(); sheets.current = null;
      void shown.current?.destroy().catch(() => undefined); shown.current = null;
      setDoc(null); setPages(null); setAt(1);
      setFailed(pdfWhy(e));
    });
    return () => { dead = true; void task?.destroy().catch(() => undefined); };
  }, [hash ?? bytes]);

  // ---- the comparison with the version master approved ----
  const nowText = useMemo(() => (pages && doc && pages.length === doc.sizes.length ? textOf(pages.map((p) => p.items)) : null), [pages, doc]);
  const cmp = useComparison(doc?.m ?? null, nowText ? doc!.pdf : null, nowText, hash, base, () => sheets.current?.nearPages() ?? new Set());
  // what the PDF is compared with: what master approved, or for an item never approved the PDF at the merge base
  const was = base && 'from' in base && base.from === 'baseline' ? 'the PDF at the merge base'
    : base && 'from' in base && base.from === 'commented' ? 'the PDF you commented on' : 'the version you approved';
  const noBaseline = !!base && 'none' in base && base.none === 'baseline';
  const words = cmp.words;
  const stepsNow: Step[] = useMemo(() => (words ? withBands(words.steps, cmp.bands) : []), [words, cmp.bands]);
  const kindOf = new Map<number, 'changed' | 'added' | 'moved'>(), wasOf = new Map<number, number>();
  for (const s of stepsNow) {
    if (s.kind === 'changed' || s.kind === 'added' || s.kind === 'moved') kindOf.set(s.now, s.kind);
    if (s.kind !== 'added' && s.kind !== 'removed') wasOf.set(s.now, s.was);
  }
  const pixelOnly = new Set(words?.steps.flatMap((s) => (s.kind === 'same' && kindOf.has(s.now) ? [s.now] : [])) ?? []);
  const n = doc?.sizes.length ?? 0;
  const order: Order[] = words && words.steps.length ? stepsNow.map((s) => (s.kind === 'removed' ? { gone: s.was } : { page: s.now }))
    : Array.from({ length: n }, (_, i) => ({ page: i }));
  // the PDF's words with their places: a region follows its words, and beside a LaTeX source the PDF follows the source
  const allWords = useMemo(() => (pages ? pdfWordsOf(pages.map((p) => p.placed)) : null), [pages]);
  const pdfWords = follow ? allWords : null;
  // a section beside its whole document's PDF: where its first and its last words stand (null: not found; undefined:
  // not looked for, or not read yet)
  const whole = !!follow?.whole, sourceNow = follow?.source ?? '';
  const span = useMemo(() => (whole && pdfWords ? spanOf(sourceNow, pdfWords) : undefined), [whole, pdfWords, sourceNow]);
  const from = span ? span.first.page : 0, to = span ? span.last?.page ?? Math.max(0, n - 1) : Math.max(0, n - 1);
  /** Whether a page is inside the section's span; every page is when the PDF is the source's own or reviewed alone. */
  const inSpan = (p: number) => !span || (p >= from && p <= to);
  // a removed page's note is the span's when it stands just before one of the span's pages
  const goneIn = new Set<number>();
  { let next = n; for (let i = order.length - 1; i >= 0; i--) { const o = order[i]!; if ('gone' in o) { if (inSpan(next) && next < n) goneIn.add(o.gone); } else next = o.page; } }
  if (!span) for (const o of order) if ('gone' in o) goneIn.add(o.gone);
  let stops = 0;
  for (const o of order) stops += 'gone' in o ? (goneIn.has(o.gone) ? 1 : 0) : kindOf.has(o.page) && inSpan(o.page) ? (cmp.bands.get(o.page)?.length || 1) : 0;
  const said = words ? summary(stepsNow) : '';

  // what the head of the review counts
  const why = cmp.status === 'none' ? 'No PDF was kept at any of your approvals of this section, so nothing is compared.'
    : cmp.status === 'failed' ? `The PDF as you approved it cannot be read (${cmp.why}), so nothing is compared.` : '';
  const count = cmp.status === 'first' ? NO_BASE : cmp.status === 'none' || cmp.status === 'failed' ? NOTHING
    : whole && span === undefined && cmp.status !== 'off' ? null      // the section's place is still being looked for
    : cmp.status === 'done' || (cmp.status === 'pixels' && stops > 0) ? stops : cmp.status === 'off' ? undefined : null;
  const tell = useRef(onChanges);
  tell.current = onChanges;
  useEffect(() => {
    if (failed) tell.current?.(NOTHING, `${name} cannot be read as a PDF now (${failed}), so nothing is compared.`);
    else if (count !== undefined) tell.current?.(count, why);
  }, [count, why, failed]);

  /** One drawn page's marks: the words new since master's approval, green where they stand. */
  paintNow.current = (p, divs, strs) => {
    divs.forEach((d, i) => { if (d.childNodes.length !== 1 || d.firstChild?.nodeType !== Node.TEXT_NODE) d.textContent = strs[i] ?? ''; });
    if (!words || !nowText) return;
    for (const [a, b] of words.added.get(p) ?? []) {
      for (const x of pieces(nowText, a, b)) if (x.page === p && divs[x.item]) wrap(divs[x.item]!, x.a, x.b, () => { const el = document.createElement('ins'); el.className = 'df'; return el; });
    }
  };
  useLayoutEffect(() => { sheets.current?.repaint(); }, [words, nowText]);

  // a page's place does not move when the removed pages' notes come in or go
  const flow = order.flatMap((o) => ('gone' in o ? [o.gone] : [])).join(',');
  const lastFlow = useRef(flow), flowSpot = useRef<Spot | null>(null);
  if (flow !== lastFlow.current && pagesEl.current && !flowSpot.current) flowSpot.current = spotOf(pagesEl.current);
  useLayoutEffect(() => {
    lastFlow.current = flow;
    const spot = flowSpot.current, root = pagesEl.current;
    flowSpot.current = null;
    if (spot && root) goTo(root, spot);
  }, [flow]);

  const phone = usePhone(), corner = useRef<{ page: number; at: { fx: number; fy: number } } | null>(null);      // a phone's window: the first corner tapped
  const cancelDrawing = () => {
    const g = grab.current;
    grab.current = null;
    corner.current = null;
    if (g?.el.hasPointerCapture(g.id)) g.el.releasePointerCapture(g.id);
    setDrawing(null); setMarking(false);
  };
  useLayoutEffect(() => {
    if (!marking) return;
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelDrawing(); } };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [marking]);

  const pointOn = (el: HTMLElement, e: PointerEvent) => {
    const rect = el.getBoundingClientRect();
    return { fx: (e.clientX - rect.left) / rect.width, fy: (e.clientY - rect.top) / rect.height };
  };
  const drag = (e: PointerEvent, done = false) => {
    const g = grab.current;
    if (!g || e.pointerId !== g.id) return;
    const rect = rectFrom(g.from, pointOn(g.el, e), g.el.clientWidth, g.el.clientHeight);
    if (!done) { setDrawing({ page: g.page, rect }); return; }
    if (phone && isPoint(rect) && !corner.current) {     // two taps draw a box, one on each corner; twice on one spot is a point
      grab.current = null;
      corner.current = { page: g.page, at: g.from };
      return;
    }
    const layer = sheets.current?.layer(g.page), quote = layer ? wordsIn(layer, g.el, rect) : '';
    cancelDrawing();
    const r: Region = { page: g.page + 1, rect, ...(quote ? { quote } : {}) };
    if (allWords) rememberRegion(r, allWords);           // its offset from its words' line, so that it follows them
    onRegion?.(r);
  };

  /** The width the pages are fitted to now, and where master stood in them before it: another width is another size of the
   *  pages, and the place is set again once they have it. */
  const widthNow = useRef(0), widthSpot = useRef<Spot | null>(null);
  /** Whether the PDF stands where master put it, not where it followed the source; and until when what the source says of
   *  its lines in view is its own new width's, which does not move a PDF that master put there. */
  const his = useRef(false), rewrapped = useRef(0);
  useLayoutEffect(() => {                                // the width the pages are fitted to
    const el = wrapEl.current;
    if (!el) return;
    const seen = new ResizeObserver(() => {
      if (!el.clientWidth) return;                       // out of sight (the source alone): its size and its place wait
      if (pagesEl.current && el.clientWidth !== widthNow.current) widthSpot.current ??= spotOf(pagesEl.current);
      setWidth(widthNow.current = el.clientWidth);
    });
    seen.observe(el);
    if (el.clientWidth) setWidth(widthNow.current = el.clientWidth);
    return () => seen.disconnect();
  }, [doc]);
  const widest = doc ? Math.max(...doc.sizes.map(([w]) => w)) : 612;
  // a phone's window is fitted to the text, at most half as large again as the page would be
  const [across, setAcross] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!phone || !doc || !sheets.current) return;
    let live = true;
    void textAcross(sheets.current, doc.sizes).then((x) => { if (live) setAcross(x); }, () => undefined);
    return () => { live = false; };
  }, [phone, doc]);
  const phoneWas = useRef(phone);
  if (phone !== phoneWas.current) { phoneWas.current = phone; if (pagesEl.current) widthSpot.current ??= spotOf(pagesEl.current); }      // it fits its pages otherwise
  const by = phone && across ? Math.min(1.5, 1 / Math.min(1, across[1] - across[0] + 0.05)) : 1;
  const fit = width > 0 ? Math.min(most ?? Infinity, Math.max(0.2, (width - (phone ? 0 : 24)) / widest * by)) : 1, scale = zoom === 'fit' ? fit : zoom;
  const scaleNow = useRef(scale);
  scaleNow.current = scale;
  useLayoutEffect(() => { sheets.current?.zoom(scale); }, [scale, doc]);
  useLayoutEffect(() => {
    const spot = widthSpot.current, root = pagesEl.current;
    widthSpot.current = null;
    if (!spot || !root?.closest('.pane-scroll')?.scrollTop) return;      // at its top it stays at its top
    goTo(root, spot);
    rewrapped.current = performance.now() + REWRAP_MS;
  }, [width, scale]);
  useEffect(() => watchViewport(() => sheets.current?.zoom(scaleNow.current)), []);      // another density alone: the pages are drawn anew in it
  useLayoutEffect(() => {                                // fitted to the text, it begins at the text
    if (zoom === 'fit' && by > 1 && pagesEl.current) pagesEl.current.scrollLeft = (across![0] - 0.025) * widest * scale;
  }, [scale, by, doc]);
  useLayoutEffect(() => {                                // master's place in the PDF that was shown before this one
    const spot = keep.current, root = pagesEl.current;
    keep.current = null;
    if (spot && root) goTo(root, spot);
  }, [doc]);

  useLayoutEffect(() => {                                // which pages are near the view; which one is in it
    const s = sheets.current, root = pagesEl.current;
    if (!s || !root) return;
    const scroller = root.closest('.pane-scroll');
    const targets = [...root.querySelectorAll<HTMLElement>('.pdf-sheet')];
    let margin = -1, frame = 0;
    const where = () => {
      frame = 0;
      const height = scroller?.clientHeight ?? innerHeight, top = (scroller?.getBoundingClientRect().top ?? 0) + height / 3;
      const next = Math.ceil(1.5 * height);
      if (next !== margin) { margin = next; s.watch(scroller, targets, margin); }
      for (const el of targets) {
        const r = el.getBoundingClientRect();
        if (r.bottom <= top && el !== targets.at(-1)) continue;
        setAt(Number(el.dataset.at) + 1);
        break;
      }
    };
    const onScroll = () => { frame ||= requestAnimationFrame(where); };
    const size = new ResizeObserver(onScroll);
    size.observe(scroller ?? document.documentElement);
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    where();
    return () => { size.disconnect(); scroller?.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, [doc, scale]);

  const zoomBy = (dir: 1 | -1) => setZoom(() => {
    const next = dir > 0 ? ZOOMS.find((z) => z * CSS_PX > scale * 1.01) : [...ZOOMS].reverse().find((z) => z * CSS_PX < scale * 0.99);
    return (next ?? (dir > 0 ? ZOOMS[ZOOMS.length - 1]! : ZOOMS[0]!)) * CSS_PX;
  });

  // the keys + - 0 1 (src/ui/keys.tsx) zoom the PDF shown, as its buttons do
  const zoomNow = useRef<Zoom>({ ready: () => false, by: () => undefined, fit: () => undefined, own: () => undefined });
  zoomNow.current = { ready: () => !!doc, by: zoomBy, fit: () => setZoom('fit'), own: () => setZoom(CSS_PX) };
  useEffect(() => offerZoom({ ready: () => zoomNow.current.ready(), by: (d) => zoomNow.current.by(d), fit: () => zoomNow.current.fit(), own: () => zoomNow.current.own() }), []);

  // ---- n, p: the changes one by one; f: a changed page as approved and as now ----
  const scrollerOf = () => wrapEl.current?.closest<HTMLElement>('.pane-scroll') ?? null;
  const cur = useRef(-1);
  const stepNow = useRef<(d: 1 | -1) => number>(() => 0);
  stepNow.current = (dir) => {
    const root = pagesEl.current, scroller = scrollerOf();
    const all = root ? [...root.querySelectorAll<HTMLElement>('[data-stop]')] : [];
    if (!all.length || !scroller) return 0;
    cur.current = cur.current < 0 || cur.current >= all.length ? (dir > 0 ? 0 : all.length - 1) : (cur.current + dir + all.length) % all.length;
    const el = all[cur.current]!, box = scroller.getBoundingClientRect();
    scroller.scrollTop += el.getBoundingClientRect().top - box.top - scroller.clientHeight / 3;      // to the top third of the pane
    his.current = true;
    for (const x of root!.querySelectorAll('.df-cur')) x.classList.remove('df-cur');
    el.classList.add('df-cur');
    window.setTimeout(() => el.classList.remove('df-cur'), RING_MS);
    return cur.current + 1;
  };
  useEffect(() => { cur.current = -1; }, [stops]);
  useEffect(() => (steps ? offerSteps({ step: (d) => stepNow.current(d) }) : undefined), [steps]);

  const flipNow = useRef<() => string>(() => '');
  flipNow.current = () => {
    if (flipped) { setFlipped(null); return ''; }
    if (cmp.status === 'off' || cmp.status === 'first') return `${name} has no version you approved to flip to.`;
    if (cmp.status === 'none' || cmp.status === 'failed') return why;
    if (!words || !cmp.basePdf) return cmp.status === 'done' ? `Every page of ${name} reads as in ${was}.` : 'The pages are still being compared.';
    const scroller = scrollerOf(), root = pagesEl.current;
    if (!scroller || !root) return '';
    const box = scroller.getBoundingClientRect(), third = box.top + scroller.clientHeight / 3;
    const seen = [...root.querySelectorAll<HTMLElement>('.pdf-sheet')].filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
    const flippable = (el: HTMLElement) => { const p = Number(el.dataset.at), k = kindOf.get(p); return (k === 'changed' || k === 'moved') && wasOf.has(p); };
    const pick = seen.find((el) => { const r = el.getBoundingClientRect(); return r.top <= third && r.bottom > third && flippable(el); }) ?? seen.find(flippable);
    if (!pick) return seen.some((el) => kindOf.get(Number(el.dataset.at)) === 'added')
      ? `This page was added: ${was} has no such page to flip to.`
      : `No changed page is in view: f flips a changed page between ${was} and now.`;
    const p = Number(pick.dataset.at);
    setFlipped({ page: p, was: wasOf.get(p)! });
    return '';
  };
  useEffect(() => offerFlip({ flip: () => flipNow.current() }), []);
  useEffect(() => { if (flipped && (!cmp.basePdf || !kindOf.has(flipped.page))) setFlipped(null); }, [cmp.basePdf, stepsNow]);
  useEffect(() => {                                      // the flipped page drawn as approved, over the page as it is now
    const basePdf = cmp.basePdf, canvas = flipped ? pagesEl.current?.querySelector<HTMLCanvasElement>(`.pdf-sheet[data-at="${flipped.page}"] canvas.pdf-was`) : null;
    if (!flipped || !basePdf || !canvas || !doc) return;
    let dead = false, task: RenderTask | null = null;
    void basePdf.getPage(flipped.was + 1).then((page) => {
      if (dead) return;
      const [w] = doc.sizes[flipped.page]!, vp = page.getViewport({ scale: (Math.floor(w * scale)) / page.getViewport({ scale: 1 }).width });
      const k = Math.min(densityNow(), Math.sqrt(16e6 / (vp.width * vp.height)));
      canvas.width = Math.max(1, Math.round(vp.width * k));
      canvas.height = Math.max(1, Math.round(vp.height * k));
      task = page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp, ...(k !== 1 ? { transform: [k, 0, 0, k, 0, 0] } : {}) });
      return task.promise.then(() => { if (!dead) canvas.dataset.drawn = ''; });
    }).catch(() => undefined);
    return () => { dead = true; task?.cancel(); };
  }, [flipped, cmp.basePdf, scale, doc]);

  // ---- beside a LaTeX source: the PDF follows the place master reads there ----
  const held = useRef(0), ours = useRef(false);
  useEffect(() => {                                      // master's own scroll of the PDF holds it where he put it
    const scroller = scrollerOf();
    if (!follow || !scroller) return;
    const put = () => { his.current = true; }, mine = () => { put(); held.current = performance.now() + HOLD_MS; };
    const bar = (e: PointerEvent) => { if (e.target === scroller) mine(); };
    const scrolled = () => {
      if (ours.current) { ours.current = false; return; }
      if (performance.now() < held.current) mine();
    };
    scroller.addEventListener('wheel', mine, { passive: true });
    scroller.addEventListener('pointerdown', bar);
    scroller.addEventListener('keydown', mine);
    scroller.addEventListener('touchmove', put, { passive: true });
    scroller.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', mine); scroller.removeEventListener('pointerdown', bar);
      scroller.removeEventListener('keydown', mine); scroller.removeEventListener('scroll', scrolled);
      scroller.removeEventListener('touchmove', put);
    };
  }, [!!follow, doc]);
  const place = follow?.place ?? null, source = follow?.source ?? '';
  /** The whole document's PDF was brought to the section's place once: after that it follows the source and master. */
  const openedAt = useRef(false);
  useLayoutEffect(() => {
    if (!whole || span === undefined || !doc || openedAt.current) return;
    openedAt.current = true;
    const scroller = scrollerOf(), first = span?.first;
    const pg = first ? pagesEl.current?.querySelector<HTMLElement>(`.pdf-sheet[data-at="${first.page}"] .pdf-pg`) : null;
    if (!first || !scroller || !pg || performance.now() < held.current) return;      // not found: it stays at its top; master scrolled: he keeps his place
    setHere(first);
    const r = pg.getBoundingClientRect(), was = scroller.scrollTop;
    // under its source the pane is a low strip: the place stands clear of the bar over it
    const bar = scroller.closest('.rv-split[data-tight]') ? (wrapEl.current?.querySelector('.pdf-bar')?.getBoundingClientRect().height ?? 0) + 12 : 0;
    scroller.scrollTop += r.top + first.top * r.height - scroller.getBoundingClientRect().top - Math.max(bar, Math.min(96, scroller.clientHeight / 6));
    ours.current = scroller.scrollTop !== was;
  }, [whole, span, doc]);
  useEffect(() => {
    if (!place || !pdfWords || !doc) return;
    const run = () => {
      const lines: [number, number] = place.by !== 'scroll' && place.at ? place.at
        : [place.view[0] + Math.floor((place.view[1] - place.view[0]) / 3), place.view[0] + Math.floor((place.view[1] - place.view[0]) / 3) + 5];
      const found = placeOf(source, lines, pdfWords, span === null);     // a section not in this PDF: a few words in common are no place
      if (!found) return;
      setHere(found);
      const scroller = scrollerOf(), pg = pagesEl.current?.querySelector<HTMLElement>(`.pdf-sheet[data-at="${found.page}"] .pdf-pg`);
      if (!scroller || !pg || performance.now() < held.current || !withSource(scroller) || (his.current && place.by === 'scroll' && performance.now() < rewrapped.current)) return;
      const r = pg.getBoundingClientRect(), top = scroller.getBoundingClientRect().top, h = scroller.clientHeight;
      const y = r.top + found.top * r.height - top, y2 = r.top + found.bottom * r.height - top;
      if (y >= 0.15 * h && y2 <= 0.6 * h) return;        // small moves of the source do not shake it
      const was = scroller.scrollTop;
      scroller.scrollTop += y - h / 3;
      ours.current = scroller.scrollTop !== was;
      his.current = false;
    };
    if (place.by !== 'scroll') { run(); return; }
    const t = window.setTimeout(run, SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [place?.n, pdfWords, doc]);

  // ---- the line under the bar: only why nothing is compared (a first review, no PDF kept or none at the merge base,
  // one that cannot be read); what differs is said once, on the pages, and counted in the review's head ----
  const differs = !!said;
  const line = cmp.status === 'first' ? (noBaseline ? 'No PDF at the merge base to compare with: it is shown whole.' : 'First review: nothing to compare with.')
    : cmp.status === 'none' ? `${why} Your next approval keeps it.`
    : cmp.status === 'failed' ? why : '';
  /** A section whose words are not found in its document's PDF: the PDF stands at its top. */
  const noPlace = whole && span === null ? `The place of this section was not found in ${name}: it is shown from its top.` : '';
  const pct = Math.round((scale / CSS_PX) * 100);
  // each region on its page, or where its words stand now when the PDF was built again and they moved
  const byPage = new Map<number, { r: RegionMark; rect: Rect; moved: boolean; bands: Rect[] }[]>();
  for (const r of regions) {
    const moved = followRegion(r.anchor, allWords), page = moved ? moved.page : r.anchor.page - 1;
    // the words' lines move with the region's box
    const dy = moved ? moved.rect[1] - r.anchor.rect[1] : 0;
    const bands = (r.anchor.bands ?? []).map(([x, y, w, h]) => [x, r4(y + dy), w, h] as Rect);
    byPage.set(page, [...(byPage.get(page) ?? []), { r, rect: moved ? moved.rect : r.anchor.rect, moved: !!moved, bands }]);
  }
  const togglePanel = () => setPanel((x) => !x);
  usePdfPanelKey(() => {
    if (follow) return;                                  // beside a LaTeX source there is no list: i does nothing
    if (words && said) { togglePanel(); return; }
    setPanel(false);
    onSay?.(cmp.status === 'first' || cmp.status === 'off' ? `${name} has no version you approved: i lists the changes of a PDF compared with it.`
      : cmp.status === 'none' || cmp.status === 'failed' ? why
      : words ? `Every page of ${name} reads as in ${was}: there is no change to list.` : 'The pages are still being compared.');
  });
  /** A link of the panel: the change shown, brought to the top third of the pane, ringed for a moment. */
  const goChange = (sel: string) => {
    const el = pagesEl.current?.querySelector<HTMLElement>(sel), scroller = scrollerOf();
    if (!el || !scroller) return;
    if (!diff) onShowDiff?.();
    setPanel(false);
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
    el.classList.add('df-cur');
    window.setTimeout(() => el.classList.remove('df-cur'), RING_MS);
  };
  const removedNote = (gone: number) => {
    const t = cmp.was, text = t ? t.full.slice(t.pages[gone], t.pages[gone + 1]).replace(/\s+/g, ' ').trim() : '';
    return <div class="pdf-removed" key={`g${gone}`} data-stop={goneIn.has(gone) ? '' : undefined} data-gone={gone} data-nodiff="">
      <b>Page {gone + 1} of {was} was removed here.</b>
      {text && <span class="pdf-out">{text.length > 280 ? text.slice(0, 280) + '…' : text}</span>}</div>;
  };

  return <div class="pdf-wrap" data-pages={n} data-scale={scale.toFixed(4)} data-diff={diff ? 'on' : 'off'} data-cmp={cmp.status}
    data-section={span ? `${from + 1}-${to + 1}` : span === null ? 'none' : undefined}
    data-ms={cmp.status === 'done' ? Math.round(cmp.ms) : undefined} data-marking={marking ? '' : undefined} ref={wrapEl}>
    <div class="pdf-bar">
      {phone && marking && <span class="ph-says" role="status">{drawing ? 'Now tap the opposite corner' : 'Tap one corner of the place, then the opposite one'}</span>}
      <Icon n="pdf" /><span class="pdf-name">{name}</span><span class="cap muted pdf-size">{size(bytes.byteLength)}</span>
      <span class="spacer" />
      {doc && <span class="cap pdf-where" aria-live="polite">Page {at} of {n}</span>}
      {doc && <span class="pdf-zoom" role="group" aria-label="Zoom">
        <button type="button" class="icon-btn" aria-label="Zoom out" title="Zoom out  (-)" onClick={() => zoomBy(-1)}><Icon n="minus" /></button>
        <span class="cap pdf-pct" title="The size of the pages: 100% is the PDF's own size  (1)">{pct}%</span>
        <button type="button" class="icon-btn" aria-label="Zoom in" title="Zoom in  (+)" onClick={() => zoomBy(1)}><Icon n="plus" /></button>
        <button type="button" class="btn btn-ghost btn-sm" aria-pressed={zoom === 'fit'} title="Fit the width  (0)" onClick={() => setZoom('fit')}>Fit</button>
      </span>}
      {href && <a class="btn btn-ghost btn-sm pdf-open" href={href} target="_blank" rel="noopener noreferrer" title="Open the PDF in a new tab of the browser"><Icon n="external" />Open in a new tab</a>}
      {/* a PDF reviewed on its own: the one way to its list of changes; beside a LaTeX source there is none */}
      {differs && words && !follow && <button type="button" class="btn btn-ghost btn-sm pdf-more" aria-expanded={panel} aria-controls="pdfPanel" title="The PDF's changes, page by page  (i)"
        onClick={togglePanel}><Icon n="list" /><span class="mark-words">{panel ? 'Close the list' : 'Every change'}</span><kbd>i</kbd></button>}
      {doc && onRegion && <button type="button" class="btn btn-ghost btn-sm pdf-mark" aria-pressed={marking} title="Draw a box on a page, or click a point; Escape leaves"
        onClick={() => { if (marking) cancelDrawing(); else { getSelection()?.removeAllRanges(); setMarking(true); } }}><Icon n={phone && marking ? 'x' : 'region'} /><span class="mark-words">{phone && marking ? 'Stop' : 'Comment on a region'}</span></button>}
    </div>
    {/* the lines come and go while the pages stay: each has its key, so the pages are never built anew when a line leaves */}
    {line && !failed && <div class="pdf-line-row" key="line"><p class="cap pdf-line" role="status">{line}</p></div>}
    {noPlace && !failed && <div class="pdf-line-row" key="noplace"><p class="cap pdf-line pdf-noplace" role="status">{noPlace}</p></div>}
    {panel && words && !follow && <section class="pdf-panel" id="pdfPanel" key="panel" aria-label="PDF comparison">
      <h2 class="eyebrow">PDF comparison</h2>
      <p class="cap muted">Compared with {was}{cmp.partial ? '. Some pages could not be compared by their pictures' : ''}. A link goes to the change and shows the changes.</p>
      <ol>{stepsNow.filter((x) => x.kind !== 'same' || kindOf.has(x.now)).map((x) => {
        const removed = x.kind === 'removed', page = removed ? x.was : x.now;
        const what = removed ? 'removed' : x.kind === 'added' ? 'added' : x.kind === 'moved' ? `moved from page ${x.was + 1}`
          : pixelOnly.has(page) ? 'changed: not its words' : 'changed words';
        const sel = removed ? `.pdf-removed[data-gone="${page}"]` : `.pdf-sheet[data-at="${page}"]`;
        return <li key={`${removed ? 'g' : 'p'}${page}`}><a href="#" data-to={removed ? `gone-${page}` : `page-${page}`}
          onClick={(e) => { e.preventDefault(); goChange(sel); }}>Page {page + 1}{removed ? ` of ${was}` : ''} · {what}</a></li>;
      })}</ol>
    </section>}
    {note}
    {failed && <div class="refused" key="refused">This PDF could not be read: {failed}.{href && <> <a class="btn-link" href={href} target="_blank" rel="noopener noreferrer">Open it in a new tab</a></>}</div>}
    {!doc && !failed && <p class="cap muted pdf-loading" role="status">Reading the PDF…</p>}
    <div class="pdf-pages annotatable" key="pages" ref={pagesEl} data-mark={marking || undefined} style={`--total-scale-factor:${scale}`}
      onMouseDown={(e) => (e.target as Element).closest('.textLayer')?.classList.add('selecting')}
      onMouseUp={() => { for (const l of pagesEl.current?.querySelectorAll('.textLayer.selecting') ?? []) l.classList.remove('selecting'); }}>
      {doc && order.map((o) => {
        if ('gone' in o) return removedNote(o.gone);
        const p = o.page, size = doc.sizes[p];
        if (!size) return null;
        const [w, h] = size, kind = kindOf.get(p), bands = kind ? cmp.bands.get(p) ?? [] : [];
        const was = wasOf.get(p), shifted = !kind && was !== undefined && was !== p, mine = inSpan(p);
        // a page has no label (its number, a tag, the words taken out): the frame and the marks on it say what changed;
        // only f's "as approved" stands while the page is shown so
        return <figure class="pdf-sheet" key={`p${p}`} data-at={p} data-df={kind} data-shifted={shifted || undefined} data-stop={kind && !bands.length && mine ? '' : undefined}
          data-span={span ? (mine ? 'in' : 'out') : undefined} data-flipped={flipped?.page === p || undefined}>
          {flipped?.page === p && <figcaption class="pdf-flip-note"><span class="pdf-flip">as approved{flipped.was !== p ? `: page ${flipped.was + 1}` : ''} · f shows it as now</span></figcaption>}
          <div class="pdf-pg" style={`width:${Math.floor(w * scale)}px;height:${Math.floor(h * scale)}px`}
            onPointerDown={marking ? (e) => {
              if (e.button !== 0 || grab.current) return;
              e.preventDefault();
              const el = e.currentTarget;
              el.setPointerCapture(e.pointerId);
              grab.current = { id: e.pointerId, page: p, el, from: corner.current?.page === p ? corner.current.at : pointOn(el, e) };
              if (corner.current?.page !== p) corner.current = null;
              drag(e);
            } : undefined}
            onPointerMove={marking ? (e) => drag(e) : undefined}
            onPointerUp={marking ? (e) => drag(e, true) : undefined}
            onPointerCancel={marking ? cancelDrawing : undefined}>
            <div class="pdf-ink" ref={(el) => { if (sheets.current) sheets.current.inks[p] = el; }} />
            {bands.map((b) => <div key={`${b.x},${b.y},${b.w},${b.h}`} class="pdf-band" data-stop={mine ? '' : undefined} style={bandStyle(b)} />)}
            {here?.page === p && <span class="pdf-here" style={`top:${here.top * 100}%;height:${Math.max(0.01, here.bottom - here.top) * 100}%`} />}
            {flipped?.page === p && <canvas class="pdf-was" />}
            {(byPage.get(p) ?? []).map(({ r, rect, moved, bands }) => {
              const title = moved ? `${r.words} · moved with its words` : r.words;
              // words selected: each of their lines underlined, as a passage of a text is; a drawn region: its box
              if (bands.length) return <span key={r.id} class="pdf-words" data-comment={r.id} data-draft={r.sent ? undefined : ''} data-sent={r.sent ? '' : undefined} data-kind={r.kind}
                data-moved={moved ? '' : undefined} title={title}>{bands.map((b, i) => <span key={i} class="pdf-word-line" style={boxStyle(b)} />)}</span>;
              return <span key={r.id} class="pic-region pdf-region" data-comment={r.id} data-draft={r.sent ? undefined : ''} data-sent={r.sent ? '' : undefined} data-kind={r.kind}
                data-point={isPoint(rect) ? '' : undefined} data-moved={moved ? '' : undefined} title={title} style={boxStyle(rect)} />;
            })}
            {drawing?.page === p && <span class="pic-region pdf-region is-drawing" data-point={isPoint(drawing.rect) ? '' : undefined} style={boxStyle(drawing.rect)} />}
          </div>
        </figure>;
      })}
    </div>
    {marking && !phone && <p class="cap muted pdf-hint" role="status">Drag a box on a page, or click a point. Escape leaves.</p>}
  </div>;
}

/** Whether the PDF follows the source: it stands beside it, or under it in a window larger than one column (review.tsx). */
function withSource(scroller: HTMLElement): boolean {
  const pane = scroller.closest('.rv-pdf'), src = pane?.parentElement?.querySelector('.rv-src');
  if (!pane || !src) return false;
  const a = src.getBoundingClientRect(), b = pane.getBoundingClientRect();
  return b.left >= a.right - 2 || (a.width > 0 && b.width > 0 && !holds('medium'));
}
