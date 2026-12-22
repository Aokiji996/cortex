// The PDF viewer's comparison with the version master approved (pdfdiff.ts does the counting): pdf.js
// loaded and a PDF opened the page's way, the text of every page with its place, the two drawings of
// a page pair read back for their pixels, the green of a new word wrapped into the text layer, and
// `useComparison`, which runs it all in slices beside the drawn pages: the words first, then one page
// pair's pictures at a time, the pages in view first. The bands found are kept for the last four
// comparisons, so a PDF opened again is not drawn twice more.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { lostPart } from '../../parts.ts';
import { bandPairs, compareAll, MAX_RASTER_SIDE, pixelBands, rasterScale, sliced, textOf, type Box, type Item, type PdfText, type Words } from '../../pdfdiff.ts';
import type { PlacedItem } from '../../texplace.ts';
import type { PdfBase } from '../../types.ts';

export type Lib = typeof import('pdfjs-dist');
/** A page's text content as pdf.js reads it; handed to its text layer as it is. */
export type Content = { items: unknown[] };

let loading: Promise<Lib> | null = null;
/** pdf.js, loaded once, the first time a PDF is opened; its worker is a file of the page's folder named by its version. */
export const pdfjs = (): Promise<Lib> => (loading ??= import('pdfjs-dist').then((m) => {
  m.GlobalWorkerOptions.workerSrc = new URL(`pdfjs/pdf.worker-${m.version}.js`, location.href).href;
  return m;
}, (e: unknown) => { loading = null; throw e; }));

/** How pdf.js reads a PDF here: what it needs besides the bytes comes from the page's own folder, WebAssembly is off,
 *  no forms run, pages are drawn on the page's own thread (the comparison reads its drawings back), it logs errors only. */
export function opened(m: Lib, bytes: ArrayBuffer): PDFDocumentLoadingTask {
  const base = new URL('pdfjs/', location.href).href;
  return m.getDocument({
    data: new Uint8Array(bytes.slice(0)),                // a copy: pdf.js hands its bytes to the worker, and the page keeps the ones master decides on
    standardFontDataUrl: `${base}standard_fonts/`, cMapUrl: `${base}cmaps/`, cMapPacked: true, wasmUrl: `${base}wasm/`, useWasm: false,
    enableXfa: false, disableWorkerRendering: true, verbosity: 0,
  });
}

/** Why pdf.js could not read a PDF, in words. */
export const pdfWhy = (e: unknown): string => (lostPart(e) ? 'the PDF viewer could not be loaded; if the page was updated, reload the tab'
  : e instanceof Error && e.message ? e.message.replace(/\.$/, '') : 'pdf.js could not read it');

/** A page's words item by item as pdf.js gives them, and each item's height on the page. */
export interface PageText { items: Item[]; placed: PlacedItem[] }

interface RawItem { str?: string; hasEOL?: boolean; transform?: number[] }

export function pageText(m: Lib, content: Content, page: PDFPageProxy): PageText {
  const vp = page.getViewport({ scale: 1 }), items: Item[] = [], placed: PlacedItem[] = [];
  for (const it of content.items as RawItem[]) {
    if (typeof it.str !== 'string') continue;
    items.push({ str: it.str, eol: !!it.hasEOL });
    const tx = m.Util.transform(vp.transform, it.transform ?? [1, 0, 0, 1, 0, 0]) as number[], h = Math.hypot(tx[2]!, tx[3]!);
    placed.push({ str: it.str, eol: !!it.hasEOL, top: Math.max(0, (tx[5]! - h) / vp.height), h: h / vp.height });
  }
  return { items, placed };
}

/** Reads every page in batches of twelve, so a long paper's text does not wait on one round trip to the worker a page. */
export async function readPages<T>(count: number, alive: () => boolean, read: (p: number) => Promise<T>): Promise<T[] | null> {
  const pages: T[] = [], batch = 12;
  for (let p = 0; p < count; p += batch) {
    const group = await Promise.all(Array.from({ length: Math.min(batch, count - p) }, (_, i) => read(p + i)));
    if (!alive()) return null;
    pages.push(...group);
  }
  return pages;
}

/** The bands where two drawings of a page differ, each drawn at most MAX_RASTER_SIDE pixels on its long side. */
async function rasterPair(was: PDFPageProxy, now: PDFPageProxy): Promise<Box[]> {
  const a = was.getViewport({ scale: 1 }), b = now.getViewport({ scale: 1 });
  if (Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5) return [{ x: 0, y: 0, w: 1, h: 1 }];
  const scale = rasterScale(b.width, b.height), beforeView = was.getViewport({ scale }), afterView = now.getViewport({ scale });
  const canvases = [document.createElement('canvas'), document.createElement('canvas')];
  try {
    const read = async (page: PDFPageProxy, viewport: typeof a, canvas: HTMLCanvasElement) => {
      canvas.width = Math.min(MAX_RASTER_SIDE, Math.ceil(viewport.width));
      canvas.height = Math.min(MAX_RASTER_SIDE, Math.ceil(viewport.height));
      const canvasContext = canvas.getContext('2d', { willReadFrequently: true })!;
      await page.render({ canvas, canvasContext, viewport }).promise;
      return canvasContext.getImageData(0, 0, canvas.width, canvas.height);
    };
    const before = await read(was, beforeView, canvases[0]!);
    const after = await read(now, afterView, canvases[1]!);
    return pixelBands(before, after, afterView.width, afterView.height);
  } finally {
    for (const canvas of canvases) canvas.width = canvas.height = 0;
    was.cleanup();
  }
}

/** Wraps the characters from `a` up to `b` of an item's drawn text in elements `make` gives. */
export function wrap(div: HTMLElement, a: number, b: number, make: () => HTMLElement): void {
  const w = document.createTreeWalker(div, NodeFilter.SHOW_TEXT), nodes: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n as Text);
  let pos = 0;
  for (const n of nodes) {
    const L = n.data.length, x = Math.max(a, pos) - pos, y = Math.min(b, pos + L) - pos;
    pos += L;
    if (y <= x) continue;
    let t = n;
    if (x > 0) t = t.splitText(x);
    if (y - x < t.data.length) t.splitText(y - x);
    const el = make();
    t.replaceWith(el);
    el.appendChild(t);
  }
}

/** The comparison as the viewer draws it. `off`: nothing to compare with is given (a doc not in review). `first`: never
 *  approved. `none`: approved while no PDF was kept. `failed`: the approved PDF cannot be read (`why`). `words`: the
 *  pages' words are being compared. `pixels`: the words are done (`words`), the pictures of `done` of `total` page
 *  pairs too. `done`: all of it; `partial` when some pair could not be drawn. */
export interface Comparison {
  status: 'off' | 'first' | 'none' | 'failed' | 'words' | 'pixels' | 'done';
  why?: string;
  words: Words | null;
  /** The approved PDF's text, for what a removed page read. */
  was: PdfText | null;
  bands: Map<number, Box[]>;
  done: number; total: number; partial: boolean;
  /** The approved PDF, open while the comparison is shown: f draws a page of it. */
  basePdf: PDFDocumentProxy | null;
  /** How long the comparison took, in milliseconds, once it is done. */
  ms: number;
}

const OFF: Comparison = { status: 'off', words: null, was: null, bands: new Map(), done: 0, total: 0, partial: false, basePdf: null, ms: 0 };
const cachedBands = new Map<string, Map<number, Box[]>>();
const CACHED_COMPARISONS = 4;
const nextSlice = () => new Promise<void>((go) => setTimeout(go, 0));

/** Compares the PDF shown (`pdf`, its text `now`, its hash) with `base`, whether the diff is shown or hidden, so h shows
 *  it at once. `inView` names the pages near the view, whose pictures are compared first. */
export function useComparison(m: Lib | null, pdf: PDFDocumentProxy | null, now: PdfText | null, hash: string | undefined,
  base: PdfBase | undefined, inView: () => Set<number>): Comparison {
  const [c, setC] = useState<Comparison>(OFF);
  const baseNow = useRef(base), view = useRef(inView);
  baseNow.current = base;
  view.current = inView;
  const baseKey = !base ? '' : 'bytes' in base ? `b:${base.hash}` : 'none' in base ? `n:${base.none}` : `f:${base.failed}`;
  useEffect(() => {
    const b = baseNow.current;
    if (!b) { setC(OFF); return; }
    if ('none' in b) { setC({ ...OFF, status: b.none === 'first' || b.none === 'baseline' ? 'first' : 'none' }); return; }
    if ('failed' in b) { setC({ ...OFF, status: 'failed', why: b.failed }); return; }
    setC({ ...OFF, status: 'words' });
    if (!m || !pdf || !now) return;
    const t0 = performance.now();
    if (hash && b.hash === hash) {                      // the very bytes approved: every page as it was
      const steps = Array.from({ length: pdf.numPages }, (_, i) => ({ kind: 'same' as const, now: i, was: i }));
      setC({ ...OFF, status: 'done', words: { steps, added: new Map(), removed: new Map() }, ms: performance.now() - t0 });
      return;
    }
    let dead = false, task: PDFDocumentLoadingTask | null = null;
    const alive = () => !dead;
    (async () => {
      task = opened(m, b.bytes);
      const basePdf = await task.promise;
      const before = await readPages(basePdf.numPages, alive, async (i) => { const page = await basePdf.getPage(i + 1); return pageText(m, await page.getTextContent() as Content, page); });
      if (!before || dead) return;
      const was = textOf(before.map((p) => p.items)), words = await sliced(compareAll(was, now), alive);
      if (!words || dead) return;
      const pairs = bandPairs(basePdf.numPages, words.steps), key = hash ? `${b.hash}/${hash}` : '';
      const bands = (key && cachedBands.get(key)) || new Map<number, Box[]>();
      if (key) {
        cachedBands.delete(key);
        cachedBands.set(key, bands);
        if (cachedBands.size > CACHED_COMPARISONS) cachedBands.delete(cachedBands.keys().next().value!);
      }
      const pending = pairs.filter((p) => !bands.has(p.now)), total = pairs.length;
      let done = total - pending.length, partial = false, last = performance.now();
      const show = () => setC({ status: pending.length ? 'pixels' : 'done', words, was, bands: new Map(bands), done, total, partial, basePdf,
        ms: pending.length ? 0 : performance.now() - t0 });
      show();
      while (pending.length) {
        await nextSlice();
        if (dead) return;
        const near = view.current(), first = Math.max(0, pending.findIndex((pair) => near.has(pair.now)));
        const pair = pending.splice(first, 1)[0]!;
        try {
          const [x, y] = await Promise.all([basePdf.getPage(pair.was + 1), pdf.getPage(pair.now + 1)]);
          if (dead) return;
          const boxes = await rasterPair(x, y);
          if (dead) return;
          bands.set(pair.now, boxes);
        } catch {
          if (dead) return;
          partial = true;
        }
        done++;
        if (!pending.length || performance.now() - last >= 40) { show(); last = performance.now(); }
      }
    })().catch((e: unknown) => { if (!dead) setC({ ...OFF, status: 'failed', why: pdfWhy(e) }); });
    return () => { dead = true; const t = task; task = null; void t?.destroy().catch(() => undefined); };
  }, [baseKey, m, pdf, now, hash]);
  return c;
}
