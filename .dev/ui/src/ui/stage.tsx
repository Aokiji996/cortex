// A stage a picture is looked at on: fitted to its box at first, zoomed with the buttons, Ctrl and the
// wheel (or a pinch), + - 0 1 and a double click, panned by a drag once it is larger than its box,
// on a light, dark or checkered ground. One or more pictures stand on it, one over the other (the
// swipe and the blink of a comparison), each placed by one shared view (src/zoom.ts), so that two
// stages given the same view stay locked together. What the picture viewer, the lightbox and the
// comparison share. The ground is kept in this browser (`hub.picture.bg`).
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { actual, boxHeight, FIT, fitScale, pannable, panBy, percent, placement, STEP, toPicture, wheelFactor, zoomAt, type Box, type View } from '../zoom.ts';
import { holds } from '../layout.ts';
import { Icon } from './icons.tsx';
import { usePhone } from './phone.tsx';
import { pageKey } from '../keys.ts';

export type Bg = 'light' | 'dark' | 'checker';
const BG_WORDS: Record<Bg, string> = { light: 'Light', dark: 'Dark', checker: 'Checkerboard' };
const BG_KEY = 'hub.picture.bg';

/** The ground master chose last, in this browser: a convenience, so it may be lost. */
export function keptBg(): Bg {
  try { const v = localStorage.getItem(BG_KEY); return v === 'dark' || v === 'checker' ? v : 'light'; } catch { return 'light'; }
}
export function keepBg(bg: Bg): void { try { localStorage.setItem(BG_KEY, bg); } catch { /* a browser that keeps nothing */ } }

/** One picture on the stage. `clip`: only the part right of this fraction of the box shows (the swipe); `hidden`: it
 *  stands there unseen (the blink); `overlay`: drawn over the picture, in fractions of it (`left:20%` is 20% across). */
export interface Layer { key: string; src: string; alt: string; hidden?: boolean; clip?: number; overlay?: ComponentChildren }

/** A point of the picture, as fractions of its width and height from its upper left corner. */
export interface At { fx: number; fy: number }

/** The size of the box and of the picture the view refers to, as last measured; zero while not known. */
export interface Geo { pic: Box; port: Box }

interface Props {
  layers: Layer[];
  /** The layer the view, the marks and the zoom level refer to; the last one when left out. */
  at?: number;
  view: View;
  onView(v: View): void;
  bg: Bg;
  /** What the stage is, for a screen reader. */
  label: string;
  /** The stage fills its parent's height (the lightbox); otherwise its height follows the picture. */
  fill?: boolean;
  /** Every picture is drawn in a frame of this size (kept to its own proportions inside it), so that two pictures of
   *  different sizes line up: what master decided on is drawn in the frame of the picture as it is now. */
  frame?: Box;
  onGeo?(g: Geo): void;
  onNatural?(key: string, size: Box): void;
  /** The browser could not draw this layer's picture (too large, damaged, not a picture it reads): it says no more. */
  onFailed?(key: string): void;
  /** The browser loaded this layer's picture: the img it is drawn by, to look at what was drawn. */
  onDrawn?(key: string, img: HTMLImageElement): void;
  /** While given, a drag draws from one point of the picture to another instead of panning; in a phone's window two taps
   *  do, one on each corner (a drag still does). */
  marking?: (from: At, to: At, done: boolean, stage: HTMLElement) => void;
  /** A click on the stage outside the picture. */
  onOutside?(): void;
  /** A key the stage did not take, while it has the focus. */
  onKey?(e: KeyboardEvent): void;
  children?: ComponentChildren;
}

export function Stage(p: Props) {
  const port = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Box>({ w: 0, h: 0 }), [nat, setNat] = useState<Record<string, Box>>({});
  const ref = p.layers[p.at ?? p.layers.length - 1]!, frame = p.frame && p.frame.w > 0 && p.frame.h > 0 ? p.frame : null;
  const pic = frame ?? nat[ref.key] ?? { w: 0, h: 0 };
  // the newest of everything, for the handlers of a drag and of the wheel, which run between two drawings
  const live = useRef({ view: p.view, pic, size, p });
  live.current = { view: p.view, pic, size, p };
  const phone = usePhone(), corner = useRef<At | null>(null);      // the first corner tapped
  useEffect(() => { if (!p.marking) corner.current = null; }, [!p.marking]);
  const drag = useRef<{ from: { x: number; y: number }; last: { x: number; y: number }; moved: boolean; mark: At | null } | null>(null);

  useLayoutEffect(() => {
    const el = port.current;
    if (!el) return;
    const seen = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    seen();
    const ro = new ResizeObserver(seen);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { p.onGeo?.({ pic, port: size }); }, [pic.w, pic.h, size.w, size.h]);
  useEffect(() => {                                    // Ctrl and the wheel, or a pinch: the page's own zoom is kept from it
    const el = port.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const l = live.current;
      if (!e.ctrlKey && !e.metaKey) {
        // in a phone's window the finger that scrolls moves the picture while it is larger than its box, to its edge
        if (!holds('compact') || !pannable(l.view, l.pic, l.size)) return;
        const to = panBy(l.view, -e.deltaX, -e.deltaY, l.pic, l.size);
        if (Math.abs(to.cx - l.view.cx) + Math.abs(to.cy - l.view.cy) < 1e-4) return;
        e.preventDefault();
        set(to);
        return;
      }
      e.preventDefault();
      const r = el.getBoundingClientRect();
      set(zoomAt(l.view, wheelFactor(e.deltaY, e.deltaMode), l.pic, l.size, { x: e.clientX - r.left, y: e.clientY - r.top }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const set = (v: View) => { live.current.view = v; live.current.p.onView(v); };
  const local = (e: { clientX: number; clientY: number }) => { const r = port.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onPicture = (at: { x: number; y: number }) => { const f = toPicture(at, live.current.view, live.current.pic, live.current.size); return f.fx >= 0 && f.fx <= 1 && f.fy >= 0 && f.fy <= 1; };

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button, a, input, [role="slider"]')) return;
    const at = local(e);
    drag.current = { from: at, last: at, moved: false, mark: p.marking ? corner.current ?? toPicture(at, p.view, pic, size) : null };
    port.current!.setPointerCapture(e.pointerId);
    port.current!.focus({ preventScroll: true });
    e.preventDefault();                                 // no text selected, no picture dragged out of the page
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = local(e), l = live.current;
    if (Math.hypot(at.x - d.from.x, at.y - d.from.y) > 3) d.moved = true;
    if (d.mark && l.p.marking) l.p.marking(d.mark, toPicture(at, l.view, l.pic, l.size), false, port.current!);
    else if (d.moved && pannable(l.view, l.pic, l.size)) set(panBy(l.view, at.x - d.last.x, at.y - d.last.y, l.pic, l.size));
    d.last = at;
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const at = local(e), l = live.current;
    if (d.mark && l.p.marking) {
      const first = phone && !d.moved && !corner.current;
      corner.current = first ? d.mark : null;
      l.p.marking(d.mark, toPicture(at, l.view, l.pic, l.size), !first, port.current!);
    }
    else if (!d.moved && l.p.onOutside && !onPicture(at)) l.p.onOutside();
  };
  const dbl = (e: MouseEvent) => {                     // a double click: in to the picture's own pixels (at least twice), or back to the fit
    if (p.marking || (e.target as Element).closest('button, a, [role="slider"]')) return;
    const fit = fitScale(pic, size), k = Math.max(2, 1 / fit);
    set(p.view.k > 1.01 ? FIT : zoomAt(p.view, k / p.view.k, pic, size, local(e)));
  };
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const pan = (dx: number, dy: number) => set(panBy(p.view, dx, dy, pic, size));
    const keys: Record<string, () => void> = {
      '+': () => set(zoomAt(p.view, STEP, pic, size)), '=': () => set(zoomAt(p.view, STEP, pic, size)), '-': () => set(zoomAt(p.view, 1 / STEP, pic, size)),
      '0': () => set(FIT), '1': () => set(actual(p.view, pic, size)),
      ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60),
    };
    const act = keys[pageKey(e)];
    if (act) { e.preventDefault(); e.stopPropagation(); act(); } else p.onKey?.(e);
  };

  const h = p.fill ? undefined : boxHeight(pic, size.w);
  const can = pannable(p.view, pic, size);
  return <div class="stage" ref={port} data-bg={p.bg} data-pan={can && !p.marking ? '' : undefined} data-mark={p.marking ? '' : undefined} data-fill={p.fill ? '' : undefined}
    style={h !== undefined ? `height:${h}px` : undefined} tabIndex={phone ? -1 : 0} role="group"
    aria-label={`${p.label}. Plus and minus zoom, 0 fits it, 1 shows its own pixels, the arrows move it once it is zoomed in.`}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onDblClick={dbl} onKeyDown={key}>
    {p.layers.map((l) => {
      const n = nat[l.key] ? frame ?? nat[l.key] : undefined, at = n ? placement(p.view, n, size) : null;
      return <div key={l.key} class="stage-clip" data-layer={l.key} hidden={l.hidden} style={l.clip !== undefined ? `clip-path:inset(0 0 0 ${(l.clip * 100).toFixed(3)}%)` : undefined}>
        <div class="stage-pic" data-sharp={at && at.scale >= 2 ? '' : undefined}
          style={at ? `width:${n!.w}px;height:${n!.h}px;transform:translate(${at.x}px,${at.y}px) scale(${at.scale});--s:${at.scale}` : 'visibility:hidden'}>
          <img src={l.src} alt={l.alt} draggable={false} onLoad={(e) => {
            const img = e.currentTarget as HTMLImageElement, box = { w: img.naturalWidth || 300, h: img.naturalHeight || 150 };      // an svg without a size of its own: the browser's default
            setNat((was) => (was[l.key]?.w === box.w && was[l.key]?.h === box.h ? was : { ...was, [l.key]: box }));
            p.onNatural?.(l.key, box);
            p.onDrawn?.(l.key, img);
          }} onError={() => p.onFailed?.(l.key)} />
          {n && l.overlay}
        </div>
      </div>;
    })}
    {p.children}
  </div>;
}

/** The zoom's buttons and its level: out, the level, in, the whole picture, its own pixels. */
export function ZoomTools({ view, geo, onView }: { view: View; geo: Geo; onView(v: View): void }) {
  const level = percent(view, geo.pic, geo.port), fit = fitScale(geo.pic, geo.port);
  const fitted = Math.abs(view.k - 1) < 1e-6, own = Math.abs(fit * view.k - 1) < 1e-6;
  return <div class="zt" role="group" aria-label="Zoom">
    <button class="icon-btn" aria-label="Zoom out" title="Zoom out  (−)" onClick={() => onView(zoomAt(view, 1 / STEP, geo.pic, geo.port))}><Icon n="minus" /></button>
    <output class="zt-level" title="The zoom: 100% is the picture's own pixels" aria-label={`Zoom ${level}%`}>{level}%</output>
    <button class="icon-btn" aria-label="Zoom in" title="Zoom in  (+)" onClick={() => onView(zoomAt(view, STEP, geo.pic, geo.port))}><Icon n="plus" /></button>
    <button class="btn btn-ghost btn-sm" aria-pressed={fitted} title="The whole picture in its box  (0)" onClick={() => onView(FIT)}>Fit</button>
    <button class="btn btn-ghost btn-sm" aria-pressed={own} title="The picture's own pixels, one to one  (1)" onClick={() => onView(actual(view, geo.pic, geo.port))}>100%</button>
  </div>;
}

/** The ground the picture is drawn on: one control of three. */
export function BgTools({ bg, onBg }: { bg: Bg; onBg(b: Bg): void }) {
  return <div class="zt zt-bg" role="group" aria-label="Background of the picture">
    {(['light', 'dark', 'checker'] as const).map((b) => <button key={b} class="zt-sw" data-bg={b} aria-pressed={bg === b} aria-label={`${BG_WORDS[b]} background`} title={`${BG_WORDS[b]} background`}
      onClick={() => { onBg(b); keepBg(b); }} />)}
  </div>;
}
