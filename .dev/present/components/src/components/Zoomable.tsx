/**
 * A picture looked at closely: zoomed at the pointer by the wheel or a pinch, moved by a drag,
 * flipped between the whole and a close view by a double click, all of it with the keys too; past
 * 1:1 its pixels are drawn sharp, and a line under it says the zoom and the pixel under the pointer.
 *
 * What the enlarged view of a picture and of an SVG shows; built on the pure maths of view.ts.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ENLARGED_FOCUS } from './Enlarged';
import { ToolButton } from './Figure';
import { onPhone, usePhone, wheelPixels } from './phone';
import {
  actualAt,
  fitView,
  flipAt,
  panBy,
  percent,
  pixelAt,
  sharp,
  STEP,
  wheelFactor,
  zoomAt,
  fromPlace,
  toPlace,
  type Place,
  type Point,
  type Size,
  type View,
} from './view';
import styles from './Zoomable.module.css';

/** What is looked at: a picture file, or an SVG's markup placed in the page (so it keeps the theme's colours). */
export type Zoomed =
  | { kind: 'img'; src: string; alt: string }
  | {
      kind: 'svg';
      /** The SVG's markup, its ids already made unique for this copy. */
      markup: string;
      alt: string;
      /** Its size in its own units (svgSize). */
      size: Size;
      /** Its viewBox's upper left corner: the readout names a point in the SVG's own units. */
      origin: Point;
    };

/** Props of Zoomable. */
export interface ZoomableProps {
  picture: Zoomed;
  /** A click on the ground around the picture (not a drag): the enlarged view closes on it. */
  onGround?(): void;
  /** A click anywhere on it that is not a drag (a comparison's cell opens alone on it). */
  onTap?(): void;
  /**
   * A place shared with other pictures (a comparison's linked views): given with onPlace, the
   * picture is drawn at it, and every zoom and move is told by onPlace; null is fitted.
   */
  place?: Place | null;
  onPlace?(place: Place | null): void;
  /** The bar under the picture; true when absent. */
  bar?: boolean;
  /**
   * The keys it takes: `all` (the default) or `zoom`, only `+`, `-` and `0`, where the digits and
   * the arrows choose among a comparison's items.
   */
  keys?: 'all' | 'zoom';
  /** A double click flips between the whole and a close view; true when absent. */
  flip?: boolean;
  /** Takes the focus when the enlarged view opens; true when absent. */
  autoFocus?: boolean;
  /** Told the picture's own size once it is known (a picture once loaded). */
  onSize?(size: Size): void;
  /** A picture that cannot be loaded. */
  onError?(): void;
}

/**
 * Renders the stage (focusable, named by the picture's words, ENLARGED_FOCUS) with the picture
 * placed by its view, fitted at first and again whenever its box changes while fitted, and under
 * it a bar: Zoom out, the zoom in percent (a status), Zoom in, Fit, 1:1, the pixel under the pointer
 * ("x 12, y 40") and the picture's size. Keys on the stage or its bar: `+`/`=` and `-` zoom about
 * the centre, `0` fits, `1` shows 1:1, the arrows move by a tenth of the box (Shift: half of it).
 */
export function Zoomable({ picture, onGround, onTap, place, onPlace, bar = true, keys: taken = 'all', flip = true, autoFocus = true, onSize, onError }: ZoomableProps) {
  const port = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size>(picture.kind === 'svg' ? picture.size : { w: 0, h: 0 });
  // null: fitted, and kept fitted when the box changes.
  const [chosen, setChosen] = useState<View | null>(null);
  const [under, setUnder] = useState<Point | null>(null);
  const pic = picture.kind === 'svg' ? picture.size : natural;
  const linked = onPlace !== undefined;
  const phone = usePhone();
  const view = linked ? (place ? fromPlace(place, pic, box) : fitView(pic, box)) : (chosen ?? fitView(pic, box));
  // The newest of everything, for the handlers that run between two drawings (the wheel, a drag).
  const now = useRef({ view, pic, box });
  now.current = { view, pic, box };
  const pointers = useRef(new Map<number, Point>());
  const onPlaceNow = useRef(onPlace);
  onPlaceNow.current = onPlace;
  const gesture = useRef<{ start: Point; moved: boolean } | null>(null);

  useEffect(() => {
    if (picture.kind === 'svg') onSize?.(picture.size);
  }, [picture.kind === 'svg' ? picture.markup : '']);

  useLayoutEffect(() => {
    const el = port.current!;
    const seen = () => setBox((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    seen();
    const observer = new ResizeObserver(seen);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A drawing that changed the port's size (a comparison's cell shown alone) is seen at once, before
  // the observer's next turn, so the picture never shows one frame placed for the old box.
  useLayoutEffect(() => {
    const el = port.current!;
    if (el.clientWidth !== box.w || el.clientHeight !== box.h) setBox({ w: el.clientWidth, h: el.clientHeight });
  });

  const set = (v: View) => {
    // Before the picture and its box have a size, there is nothing to zoom or move.
    if (!(now.current.pic.w > 0 && now.current.box.w > 0)) return;
    now.current.view = v;
    if (onPlaceNow.current) onPlaceNow.current(toPlace(v, now.current.pic, now.current.box));
    else setChosen(v);
  };
  const fit = () => (onPlaceNow.current ? onPlaceNow.current(null) : setChosen(null));
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = port.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  useEffect(() => {
    const el = port.current!;
    const wheel = (e: WheelEvent) => {
      const { view: v, pic: p, box: b } = now.current;
      if (!e.ctrlKey && onPhone()) {
        // A swipe: it moves a picture larger than its box, to its edge, and else scrolls the page.
        const by = wheelPixels(e);
        const to = panBy(v, -by.x, -by.y, p, b);
        if (Math.hypot(to.x - v.x, to.y - v.y) < 0.5) return;
        e.preventDefault();
        set(to);
        return;
      }
      e.preventDefault();
      set(zoomAt(v, wheelFactor(e.deltaY, e.deltaMode), p, b, local(e)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pointers.current.set(e.pointerId, local(e));
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer knows (it was lifted already): the drag follows it without.
    }
    gesture.current = pointers.current.size === 1 ? { start: local(e), moved: false } : { start: local(e), moved: true };
    e.preventDefault(); // no text selected, no picture dragged out of the page
    e.currentTarget.focus({ preventScroll: true });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const at = local(e);
    const { view: v, pic: p, box: b } = now.current;
    setUnder(pixelAt(v, p, at) && at);
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const g = gesture.current;
    if (g && Math.hypot(at.x - g.start.x, at.y - g.start.y) > 3) g.moved = true;
    if (pointers.current.size === 1) {
      set(panBy(v, at.x - was.x, at.y - was.y, p, b));
    } else if (pointers.current.size === 2) {
      // A pinch: the zoom follows the distance between the two fingers, the place their middle.
      const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(was.x - other.x, was.y - other.y);
      const after = Math.hypot(at.x - other.x, at.y - other.y);
      const mid = { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 };
      const moved = panBy(v, (at.x - was.x) / 2, (at.y - was.y) / 2, p, b);
      set(before > 0 ? zoomAt(moved, after / before, p, b, mid) : moved);
    }
    pointers.current.set(e.pointerId, at);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (e.type !== 'pointerup' || !g || g.moved) return;
    if (onTap) onTap();
    else if (!pixelAt(now.current.view, now.current.pic, local(e))) onGround?.();
  };
  const double = (e: MouseEvent<HTMLDivElement>) => {
    if (flip) set(flipAt(now.current.view, pic, box, local(e)));
  };

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = (e.shiftKey ? 0.5 : 0.1) * Math.min(box.w, box.h);
    const keys: Record<string, () => void> = {
      '+': () => set(zoomAt(view, STEP, pic, box)),
      '=': () => set(zoomAt(view, STEP, pic, box)),
      '-': () => set(zoomAt(view, 1 / STEP, pic, box)),
      _: () => set(zoomAt(view, 1 / STEP, pic, box)),
      '0': fit,
      '1': () => set(actualAt(view, pic, box)),
      ArrowLeft: () => set(panBy(view, step, 0, pic, box)),
      ArrowRight: () => set(panBy(view, -step, 0, pic, box)),
      ArrowUp: () => set(panBy(view, 0, step, pic, box)),
      ArrowDown: () => set(panBy(view, 0, -step, pic, box)),
    };
    if (taken === 'zoom' && !['+', '=', '-', '_', '0'].includes(e.key)) return;
    const act = keys[e.key];
    if (!act) return;
    e.preventDefault();
    act();
  };

  const shown = pic.w > 0 && box.w > 0;
  const pixel = under && pixelAt(view, pic, under);
  const origin = picture.kind === 'svg' ? picture.origin : { x: 0, y: 0 };
  const layer = {
    className: styles.layer,
    'data-sharp': picture.kind === 'img' && sharp(view) ? '' : undefined,
    style: {
      width: pic.w || undefined,
      height: pic.h || undefined,
      transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
      visibility: shown ? undefined : ('hidden' as const),
    },
  };
  return (
    <div className={styles.zoomable} onKeyDown={key}>
      <div
        ref={port}
        className={styles.port}
        // In a phone's window no keys are taken, and what can have the focus is pressed there without saying where.
        tabIndex={phone ? -1 : 0}
        role="img"
        aria-roledescription="zoomable picture"
        aria-label={picture.alt || 'The picture'}
        aria-keyshortcuts="+ - 0 1 ArrowLeft ArrowRight ArrowUp ArrowDown"
        data-dragging={gesture.current?.moved ? '' : undefined}
        data-pp-shown={shown ? '' : undefined}
        data-pannable={shown && (pic.w * view.s > box.w + 1 || pic.h * view.s > box.h + 1) ? '' : undefined}
        {...(autoFocus ? { [ENLARGED_FOCUS]: '' } : {})}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => setUnder(null)}
        onDoubleClick={double}
      >
        {picture.kind === 'img' ? (
          <img
            {...layer}
            src={picture.src}
            alt=""
            draggable={false}
            onLoad={(e) => {
              const size = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
              setNatural(size);
              onSize?.(size);
            }}
            onError={onError}
          />
        ) : (
          <div {...layer} dangerouslySetInnerHTML={{ __html: picture.markup }} />
        )}
      </div>
      {bar && <div className={styles.bar}>
        <ToolButton label="Zoom out (-)" icon="zoomOut" onClick={() => set(zoomAt(view, 1 / STEP, pic, box))} />
        <span className={styles.level} role="status" data-pp-zoom="">
          {percent(view)}%
        </span>
        <ToolButton label="Zoom in (+)" icon="zoomIn" onClick={() => set(zoomAt(view, STEP, pic, box))} />
        <button type="button" className={styles.word} title="Fit the window (0)" aria-pressed={linked ? !place : chosen === null} onClick={fit}>
          Fit
        </button>
        <button type="button" className={styles.word} title="Its own pixels, 1:1 (1)" onClick={() => set(actualAt(view, pic, box))}>
          1:1
        </button>
        <span className={styles.pixel} data-pp-pixel="">
          {pixel ? `x ${pixel.x + origin.x}, y ${pixel.y + origin.y}` : ''}
        </span>
        <span className={styles.size}>{pic.w > 0 ? `${pic.w} × ${pic.h}${picture.kind === 'img' ? ' px' : ''}` : ''}</span>
      </div>}
    </div>
  );
}

/**
 * The size of an SVG in its own units and its viewBox's corner, read from its markup: the viewBox
 * when it has one, else its width and height in pixels, else 300 × 150 (the browser's default).
 */
export function svgSize(markup: string): { size: Size; origin: Point } {
  const tag = /<svg\b[^>]*>/i.exec(markup)?.[0] ?? '';
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1];
  const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box && box.length === 4 && box.every(Number.isFinite) && box[2]! > 0 && box[3]! > 0) {
    return { size: { w: box[2]!, h: box[3]! }, origin: { x: box[0]!, y: box[1]! } };
  }
  const px = (v?: string) => (v && /^\s*[\d.]+(px)?\s*$/.test(v) ? parseFloat(v) : undefined);
  const w = px(attr('width'));
  const h = px(attr('height'));
  return { size: { w: w ?? 300, h: h ?? 150 }, origin: { x: 0, y: 0 } };
}
