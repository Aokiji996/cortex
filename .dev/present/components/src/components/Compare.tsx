/**
 * A comparison of two or more items of any kind the library draws: pictures, videos, charts,
 * SVGs, HTML files, splats and point clouds.
 *
 * Two pictures of the same proportions, or two videos, are wiped by a divider; everything else
 * stands in a grid of equal cells (or one row, `mode=side`), whose columns follow the count and the
 * width unless `columns` sets them, and which scrolls inside itself when its rows would not fit.
 * The items' views are linked unless `link=false`: one zoom and place for the pictures and SVGs,
 * one clock for the videos (as `sync` always did), one range and one hover for the charts, one
 * camera for the scenes. A click on a cell, or a digit, shows that item alone in the comparison's
 * frame; the digits and the arrows then swap the items in place, at the same view, and Escape
 * goes back. The whole comparison opens enlarged over the page as one.
 *
 * In a phone's window (phone.ts) one item shows at a time, at the window's width, the first to begin
 * with: a row of the items' names over it swaps them at the same view, its last button shows all of
 * them one under another.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ReactCompareSlider } from 'react-compare-slider';
import { fileAddress, useHost } from '../host/context';
import { autoColumns, checkItems, compareLayout, PASTED_ITEMS, readProps, SCENE_KINDS, VIDEO_EXTENSIONS } from '../registry';
import { chartBehaviour, commonRanges } from './chart-view';
import { importPlotly, loadFigure, Plot, type PlotlyApi, type PlotlyFigure, type PlotView } from './Chart';
import styles from './Compare.module.css';
import { itemsOf, type CompareItem } from './compare/items';
import { linkCharts } from './compare/link';
import { Enlarged, ENLARGED_SCROLLS } from './Enlarged';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure, ToolButton } from './Figure';
import { useLiveComponent, type Attr, type CallExtras } from './live';
import { usePhone } from './phone';
import { Still } from './Still';
import { fetchSvg } from './Svg';
import { uniquifySvgIds } from './svg-ids';
import type { Bounds, Vec3 } from './three/framing';
import type { Group } from './three/group';
import { sizeInWords, useViewerSwitch, type ViewerSwitch } from './three/switch';
import { fileSize, nameOf } from './three/useViewer';
import { ControlBar } from './video/ControlBar';
import { useSyncGroup } from './video/useSyncGroup';
import { mediaFailure } from './Video';
import type { Place, Size } from './view';
import { svgSize, Zoomable } from './Zoomable';

export { itemsOf, type CompareItem };

/**
 * The card's words for a comparison holding an item it does not draw (the name table's).
 */
export { PASTED_ITEMS };

/** The video file extensions (the name table's); anything else written as an image line is a picture. */
export { VIDEO_EXTENSIONS };

/** Checks the items against the mode (the name table's rule, so check reports what this card would show). */
export { checkItems };

/** Props of Compare: its `compare` attributes, read through readProps('compare', …). */
export interface CompareProps extends CallExtras {
  /** The items written inside the block: image lines and calls. */
  children?: ReactNode;
  /** Absent: the divider for two pictures of one proportion or two videos, else the grid. */
  mode?: 'slider' | 'wipe' | 'side' | 'grid';
  /** Where the divider starts, percent; 50. */
  position?: Attr<number>;
  /** Where the videos start, seconds; 0. */
  start?: Attr<number>;
  /** True (the default): the videos share one time and one control bar; false, outside the divider: each plays on its own. */
  sync?: Attr<boolean>;
  /** True (the default): the items' views are linked. */
  link?: Attr<boolean>;
  /** The grid's columns; by the count and the width when absent. */
  columns?: Attr<number>;
  /** A cell's height for items without proportions of their own; 360. */
  height?: Attr<number>;
  caption?: string;
  /** The block's label (`:::compare[Ours vs baseline]`), as text: the caption when none is given. */
  label?: string;
}

/** The height of a cell for items without proportions of their own, when `height` is not written. */
const CELL_HEIGHT = 360;
/** The height of an item's label line over it in a cell, as Compare.module.css draws it; in a phone's window, a finger's. */
const LABEL_LINE = 24;
const LABEL_LINE_PHONE = 44;
/** The narrowest cell of a grid whose columns are not written. */
const MIN_CELL = 220;
/** The up direction of each kind of scene (as Splat and PointCloud frame them). */
const UP: Record<string, Vec3> = { splat: [0, -1, 0], pointcloud: [0, 1, 0] };

/**
 * Renders a Figure holding the comparison.
 *
 * Items it cannot draw show the `items` card whether or not granted (PASTED_ITEMS, checkItems).
 * Otherwise it follows the lifecycle: not live, and always while exporting → the Still; live →
 * the divider (react-compare-slider; pictures and videos as before, the drawing area carrying
 * `data-pp-position`) or the grid (Grid), ready once every item has drawn (a scene once the group
 * drew it, or at once while its scenes are not enabled), failed with the first item's card. The
 * scenes start disabled, one Enable for all of them under the comparison, one Disable and Reset
 * view among its tools; they count as one of the page's 3D viewers. Videos in step share one
 * ControlBar under it (useSyncGroup). Its tools: Enlarge, which moves the drawn comparison itself
 * into the enlarged view over the page (nothing is loaded twice), Escape bringing it back. The
 * root carries deckGuards.
 */
export function Compare(props: CompareProps) {
  const values = readProps('compare', props) as {
    mode?: CompareProps['mode'];
    position: number;
    start: number;
    sync: boolean;
    link: boolean;
    columns?: number;
    height?: number;
  };
  const host = useHost();
  const items = useMemo(() => itemsOf(props.children), [props.children]);
  const kinds = items.map((i) => i.kind);
  const problem = items.some((i) => i.pasted) ? PASTED_ITEMS : checkItems(items, values.mode, values.columns);
  const hasScenes = kinds.some((k) => SCENE_KINDS.includes(k));
  const sw = useViewerSwitch();
  const live = useLiveComponent(props.still);
  useEffect(() => {
    if (live.live && problem) live.fail('items', problem);
  }, [live.live, problem]);
  // Once the items fit again in place (an edit in the live preview), the card's mark is dropped
  // and the items load anew; so is a file's card once that file is no longer among the items.
  const stale =
    !problem &&
    live.failure !== undefined &&
    (live.failure.reason === 'items' || !items.some((i) => i.src === live.failure?.detail));
  const failure = stale ? undefined : live.failure;
  const [notFound, setNotFound] = useState<string>();
  useEffect(() => {
    if (failure?.reason === 'not-found' && failure.detail) setNotFound(failure.detail);
  }, [failure?.reason, failure?.detail]);
  const stillMissing = notFound !== undefined && items.some((i) => i.src === notFound) ? notFound : undefined;
  const marks = stale ? { ...live.marks, 'data-pp-state': 'loading', 'data-pp-reason': undefined } : live.marks;
  const showing = live.live && !problem && !failure;
  const caption = props.caption ?? props.label;

  // The pictures' own sizes, by item: two pictures of different proportions take the grid.
  const [sizes, setSizes] = useState<Record<number, Size>>({});
  const told = (i: number, size: Size) => setSizes((was) => (was[i]?.w === size.w && was[i]?.h === size.h ? was : { ...was, [i]: size }));
  let layout = compareLayout(kinds, values.mode);
  const a = sizes[0];
  const b = sizes[1];
  if (layout === 'divider' && !values.mode && kinds[0] === 'image' && a && b && Math.abs(a.w / a.h - b.w / b.h) > 0.01) layout = 'grid';
  const divider = layout === 'divider';

  // The videos, one ref each, in item order; each item's place among them.
  const videoIndex = useMemo(() => {
    let n = 0;
    return items.map((i) => (i.kind === 'video' ? n++ : -1));
  }, [items]);
  const videoCount = videoIndex.filter((v) => v >= 0).length;
  const refs = useMemo<RefObject<HTMLVideoElement | null>[]>(
    () => Array.from({ length: videoCount }, () => ({ current: null })),
    [videoCount],
  );
  const individual = videoCount > 0 && !values.sync && !divider;
  const synced = showing && videoCount > 0 && !individual;
  const group = useSyncGroup(refs, synced);
  const clock = useLeadClock(refs[group.lead], synced);

  // What every item reported, for this grant: ready once all have drawn.
  const drawn = useRef(new Set<number>());
  const itemsKey = items.map((i) => `${i.kind}:${i.src}`).join('|');
  useEffect(() => {
    drawn.current.clear();
  }, [live.live, itemsKey]);
  const cellReady = (i: number) => {
    if (drawn.current.has(i)) return;
    drawn.current.add(i);
    if (drawn.current.size === items.length) live.ready();
  };
  const cellFail = (reason: FailureReason, src: string) => live.fail(reason, src);

  // Shared by the cells, so they hold across the flip and the enlarged view.
  const [place, setPlace] = useState<Place | null>(null);
  // Which item stands alone, null for all of them; undefined until one or all was chosen: a phone's
  // window then shows the first, any other all.
  const [chosen, setSolo] = useState<number | null>();
  const phone = usePhone();
  const solo = chosen === undefined ? (phone ? 0 : null) : chosen;
  const [enlarged, setEnlarged] = useState(false);
  // The height of the drawing left in the figure while it stands over the page: the page behind does not
  // move, which could take the comparison away from the screen and end it while it is looked at.
  const [left, setLeft] = useState(0);
  const [position, setPosition] = useState(values.position);
  const [scenes, setScenes] = useState<Group>();
  const [charts, setCharts] = useState<readonly PlotView[]>([]);
  const enlarge = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!showing) {
      setSolo(undefined);
      setCharts([]);
      setEnlarged(false);
    }
  }, [showing]);

  // The drawn comparison lives in an element of its own, which goes into the figure or into the
  // enlarged view: moved, not drawn again.
  const [movable] = useState(() => (typeof document === 'undefined' ? null : document.createElement('div')));
  const inFigure = useRef<HTMLDivElement>(null);
  const inView = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!movable) return;
    movable.className = styles.movable!;
    const to = enlarged ? inView.current : inFigure.current;
    if (to && movable.parentElement !== to) to.append(movable);
  });
  // In the enlarged view the keys go to the comparison at once (1 to 9, the arrows, Escape).
  useEffect(() => {
    if (enlarged) movable?.querySelector<HTMLElement>('[aria-roledescription="comparison"]')?.focus({ preventScroll: true });
  }, [enlarged]);

  const video = (i: number, own: boolean) => {
    const item = items[i]!;
    return (
      <video
        key={i}
        ref={refs[videoIndex[i]!]}
        className={styles.media}
        src={host.assetUrl(item.src)}
        muted
        playsInline
        controls={own}
        preload="auto"
        onLoadedMetadata={(e) => {
          e.currentTarget.currentTime = Math.min(values.start, e.currentTarget.duration);
          told(i, { w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight });
        }}
        onSeeked={() => cellReady(i)}
        onError={(e) => {
          const code = e.currentTarget.error?.code;
          void mediaFailure(host.assetUrl(item.src), code).then((reason) => cellFail(reason, item.src));
        }}
      />
    );
  };

  let drawing: ReactNode = null;
  if (showing && divider) {
    const slider = (one: ReactNode, two: ReactNode) => (
      <ReactCompareSlider
        className={styles.slider}
        itemOne={one}
        itemTwo={two}
        defaultPosition={values.position}
        transition="0.15s ease-out"
        onlyHandleDraggable={false}
        onPositionChange={setPosition}
      />
    );
    drawing =
      kinds[0] === 'image' ? (
        <ImagePair items={items} ready={cellReady} missing={(src) => cellFail('not-found', src)} sized={told}>
          {slider}
        </ImagePair>
      ) : (
        slider(
          <div className={styles.cell}>
            {video(0, false)}
            <Label text={items[0]!.label} corner="left" />
          </div>,
          <div className={styles.cell}>
            {video(1, false)}
            <Label text={items[1]!.label} corner="right" />
          </div>,
        )
      );
  } else if (showing) {
    drawing = (
      <Grid
        items={items}
        side={layout === 'side'}
        columns={values.columns}
        height={values.height}
        link={values.link}
        solo={solo}
        setSolo={setSolo}
        place={place}
        setPlace={setPlace}
        sizes={sizes}
        told={told}
        video={(i) => video(i, individual)}
        ready={cellReady}
        fail={cellFail}
        sw={sw}
        enlarged={enlarged}
        label={caption}
        onScenes={setScenes}
        onCharts={setCharts}
        phone={phone}
      />
    );
  }

  let content: ReactNode;
  if (problem) content = <FailureCard reason="items" detail={problem} />;
  else if (!live.live && stillMissing && !host.exporting) content = <FailureCard reason="not-found" detail={stillMissing} />;
  else if (!live.live) content = <Still still={props.still} alt={caption} />;
  else if (failure) content = <FailureCard reason={failure.reason} detail={failure.detail} />;
  else if (movable) content = <div ref={inFigure} className={styles.slot} data-pp-moved={enlarged ? '' : undefined} style={enlarged ? { minHeight: left } : undefined} />;
  else content = drawing;

  const sceneCount = kinds.filter((k) => SCENE_KINDS.includes(k)).length;
  // Without a wheel and a drag, buttons zoom the charts and the scenes; a picture has its own under it.
  const zoom = (by: number) => {
    scenes?.zoom(by);
    for (const c of values.link ? charts.slice(0, 1) : charts) c.zoom(1 / by);
  };
  const byHand = phone && (charts.length > 0 || (hasScenes && sw.enabled));
  const tools = showing ? (
    <>
      {byHand && <ToolButton label="Zoom in" icon="zoomIn" onClick={() => zoom(1.5)} />}
      {byHand && <ToolButton label="Zoom out" icon="zoomOut" onClick={() => zoom(1 / 1.5)} />}
      {(byHand || (hasScenes && sw.enabled)) && (
        <ToolButton
          label="Reset view"
          icon="reset"
          onClick={() => {
            scenes?.reset();
            if (phone) for (const c of charts) void c.whole();
          }}
        />
      )}
      {hasScenes && sw.enabled && <ToolButton label="Disable" icon="off" onClick={sw.disable} />}
      <ToolButton
        label="Enlarge"
        icon="enlarge"
        onClick={() => {
          enlarge.current = document.activeElement as HTMLElement | null;
          setLeft(inFigure.current?.offsetHeight ?? 0);
          setEnlarged(true);
        }}
      />
    </>
  ) : undefined;
  const below = (
    <>
      {showing && hasScenes && !sw.enabled && !host.exporting && <ScenesSwitch items={items} count={sceneCount} sw={sw} />}
      {synced && <ControlBar group={group} time={clock.time} duration={clock.duration} paused={clock.paused} />}
    </>
  );

  return (
    <Figure
      component="compare"
      // Each video's own controls use space, as a single video's do.
      guardKeys={individual ? [' '] : []}
      caption={caption}
      line={props.line}
      contentRef={live.ref}
      contentProps={{ ...marks, 'data-pp-position': showing && divider ? String(position) : undefined }}
      actions={tools}
      below={below}
    >
      {content}
      {movable && showing && createPortal(drawing, movable)}
      {enlarged && (
        <Enlarged label={caption || 'The comparison'} theme={host.theme} onClose={() => setEnlarged(false)} returnFocus={enlarge}>
          <div ref={inView} className={styles.inView} />
        </Enlarged>
      )}
    </Figure>
  );
}

/** Props of Grid. */
interface GridProps {
  items: readonly CompareItem[];
  /** One row, `mode=side`. */
  side: boolean;
  columns?: number;
  height?: number;
  link: boolean;
  solo: number | null;
  setSolo(i: number | null): void;
  place: Place | null;
  setPlace(p: Place | null): void;
  sizes: Record<number, Size>;
  told(i: number, size: Size): void;
  video(i: number): ReactNode;
  ready(i: number): void;
  fail(reason: FailureReason, src: string): void;
  sw: ViewerSwitch;
  enlarged: boolean;
  label?: string;
  onScenes(group: Group | undefined): void;
  onCharts(views: readonly PlotView[]): void;
  phone: boolean;
}

/**
 * The grid: a cell an item, its label on a line of its own over it, a button that shows it alone. Alone, a bar
 * over it names it ("Ours · 2 of 5") with Previous, Next and All items. Keys, while the focus is
 * inside: `1` … `9` show that item alone; alone, ← and → the one before and after (around the
 * ends), Escape all of them again (and not the enlarged view). A click on a cell that is not a
 * drag shows it alone too (not on a chart, whose clicks are its own). The cells' height: `height`,
 * else for pictures, videos and SVGs alone the first one's proportions at the column's width,
 * else 360; enlarged, at least the height that fits the rows to the view. In a phone's window there
 * is one column, no scrolling inside the page's own, and the names stand in a row over the items.
 */
function Grid(props: GridProps) {
  const { items, solo, setSolo, link, phone } = props;
  const host = useHost();
  const n = items.length;
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cells = useRef<(HTMLDivElement | null)[]>([]);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = scroller.current!;
    const seen = () => setBox((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    seen();
    const observer = new ResizeObserver(seen);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const GAP = 8;
  const columns = phone ? 1 : props.side ? n : (props.columns ?? autoColumns(n, box.w || undefined, MIN_CELL));
  const rows = Math.ceil(n / columns);
  const media = items.every((i) => i.kind === 'image' || i.kind === 'video' || i.kind === 'svg');
  const first = items.map((_, i) => props.sizes[i]).find((s) => s && s.w > 0 && s.h > 0);
  const colWidth = box.w > 0 ? (box.w - GAP * (columns - 1)) / columns : 0;
  // Each cell's label stands on a line of its own over its item (none alone): the cell is that much taller than its item.
  const labelLine = solo !== null ? 0 : phone ? LABEL_LINE_PHONE : LABEL_LINE;
  let cellHeight = (props.height ?? (media && first && colWidth > 0 ? colWidth / (first.w / first.h) : CELL_HEIGHT)) + labelLine;
  if (props.enlarged && box.h > 0) cellHeight = Math.max(cellHeight, (box.h - GAP * (rows - 1)) / rows);
  // A picture alone has its zoom bar under it, which on a phone's narrow picture would take a quarter of it.
  if (phone && solo !== null && (items[solo]!.kind === 'image' || items[solo]!.kind === 'svg')) cellHeight += 52;
  // Never taller than most of the window, on its side above all; over the page, one item takes the view.
  if (phone) cellHeight = props.enlarged && solo !== null && box.h > 0 ? box.h : Math.min(cellHeight, 0.8 * window.innerHeight);
  // Alone, the item takes the frame as it stood (the page does not jump), or the whole view.
  const [aloneHeight, setAloneHeight] = useState(0);
  // The focus inside the comparison stays inside it when the item it was on is hidden by a swap.
  const focused = useRef(false);
  const show = (i: number | null) => {
    if (i !== null && solo === null) setAloneHeight(scroller.current?.clientHeight ?? 0);
    focused.current = !!frame.current?.contains(document.activeElement);
    setSolo(i);
  };
  useLayoutEffect(() => {
    const f = frame.current;
    const a = document.activeElement as HTMLElement | null;
    if (f && focused.current && (!a || a === document.body || (f.contains(a) && a.offsetParent === null))) f.focus({ preventScroll: true });
    focused.current = false;
  }, [solo]);

  // The charts: drawn ones linked, once Plotly is had.
  const [charts, setCharts] = useState<{ views: Map<number, PlotView>; plotly?: PlotlyApi }>({ views: new Map() });
  const chartDrawn = (i: number, view: PlotView, plotly: PlotlyApi) => {
    setCharts((was) => {
      const views = new Map(was.views);
      views.set(i, view);
      return { views, plotly };
    });
    props.ready(i);
  };
  useEffect(() => props.onCharts([...charts.views.values()]), [charts]);
  // Linked charts stand on one range per axis from their first draw: the union of the ranges each takes by itself,
  // once every chart is drawn; their whole (Reset view, a double click) is that range. Set once per drawing of the
  // comparison: a chart drawn again (a theme) keeps the ranges it was left at, and learns its whole anew.
  const chartCount = items.filter((item) => item.kind === 'chart').length;
  const joined = useRef(false);
  useEffect(() => {
    const drawnCharts = [...charts.views.entries()].sort(([a], [b]) => a - b).map(([, view]) => view);
    if (!link || !charts.plotly || chartCount < 2 || drawnCharts.length < chartCount) {
      for (const view of drawnCharts) view.setWhole(undefined);
      return;
    }
    const common = commonRanges(drawnCharts.map((view) => view.own));
    drawnCharts.forEach((view, i) => view.setWhole(common[i]));
    if (joined.current) return;
    joined.current = true;
    drawnCharts.forEach((view, i) => {
      if (Object.keys(common[i]!).length) void charts.plotly!.relayout(view.el, structuredClone(common[i]!));
    });
  }, [link, charts, chartCount]);
  useEffect(() => {
    if (!link || !charts.plotly || charts.views.size < 2) return;
    return linkCharts(charts.plotly, [...charts.views.values()]);
  }, [link, charts]);

  // The scenes: one group, behind the comparison's one switch.
  const sceneAt = items.map((item, i) => (SCENE_KINDS.includes(item.kind) ? i : -1)).filter((i) => i >= 0);
  const sceneKey = sceneAt.map((i) => `${items[i]!.kind}:${items[i]!.src}`).join('|');
  useScenes({ items, sceneAt, sceneKey, enabled: props.sw.enabled, link, frame, scroller, cells, ready: props.ready, fail: props.fail, onScenes: props.onScenes, host });
  useEffect(() => {
    // Scenes nobody enabled are drawn, as their boxes.
    if (!props.sw.enabled) for (const i of sceneAt) props.ready(i);
  }, [props.sw.enabled, sceneKey]);

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const digit = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    let next: number | null | undefined;
    if (digit >= 0 && digit < n) next = digit;
    else if (solo !== null && e.key === 'ArrowLeft') next = (solo + n - 1) % n;
    else if (solo !== null && e.key === 'ArrowRight') next = (solo + 1) % n;
    else if (solo !== null && e.key === 'Escape') next = null;
    if (next === undefined) return;
    // Escape goes back to all the items, and does not close the enlarged view around them.
    e.preventDefault();
    e.stopPropagation();
    show(next);
  };
  const pressed = useRef<{ x: number; y: number; i: number } | null>(null);
  const down = (i: number) => (e: PointerEvent<HTMLDivElement>) => {
    pressed.current = e.button === 0 ? { x: e.clientX, y: e.clientY, i } : null;
  };
  const up = (i: number) => (e: PointerEvent<HTMLDivElement>) => {
    const p = pressed.current;
    pressed.current = null;
    if (!p || p.i !== i || solo !== null || items[i]!.kind === 'chart') return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) return;
    if ((e.target as HTMLElement).closest('button, a, input, iframe, video[controls]')) return;
    show(i);
  };

  const alone = solo !== null;
  const name = (i: number) => items[i]!.label || `Item ${i + 1}`;
  return (
    <div
      ref={frame}
      className={styles.frame}
      role="group"
      aria-roledescription="comparison"
      aria-label={props.label}
      data-alone={alone ? '' : undefined}
      data-enlarged={props.enlarged ? '' : undefined}
      tabIndex={-1}
      onKeyDown={key}
      onPointerDown={(e) => {
        // A click on a chart or a scene leaves the focus where it was: the keys go to the comparison.
        if (!e.currentTarget.contains(document.activeElement)) e.currentTarget.focus({ preventScroll: true });
      }}
    >
      {phone && (
        <div className={styles.names} role="group" aria-label="Show">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              className={styles.name}
              aria-pressed={solo === i}
              onClick={(e) => {
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' });
                show(i);
              }}
            >
              {name(i)}
            </button>
          ))}
          <button type="button" className={styles.name} aria-pressed={!alone} onClick={() => show(null)}>
            All {n}
          </button>
        </div>
      )}
      {alone && !phone && (
        <div className={styles.aloneBar}>
          <ToolButton label="The one before (←)" icon="prev" onClick={() => show((solo + n - 1) % n)} />
          <span className={styles.aloneName} role="status" data-pp-alone="">
            {name(solo)} <span className={styles.count}>· {solo + 1} of {n}</span>
          </span>
          <ToolButton label="The one after (→)" icon="next" onClick={() => show((solo + 1) % n)} />
          <button type="button" className={styles.word} onClick={() => show(null)}>
            All {n} (Esc)
          </button>
        </div>
      )}
      <div
        ref={scroller}
        className={styles.scroller}
        {...{ [ENLARGED_SCROLLS]: '' }}
        style={alone && !phone && !props.enlarged && aloneHeight > 0 ? { height: aloneHeight } : undefined}
      >
        <div
          className={alone ? styles.alone : styles.grid}
          style={{ ['--pp-columns' as string]: String(columns), ['--pp-cell' as string]: `${Math.round(cellHeight)}px`, gap: GAP }}
        >
          {items.map((item, i) => (
            <div
              key={i}
              ref={(el) => {
                cells.current[i] = el;
              }}
              className={styles.gridCell}
              data-kind={item.kind}
              hidden={alone && solo !== i}
              onPointerDown={down(i)}
              onPointerUp={up(i)}
            >
              {!alone && (
                <button type="button" className={styles.labelButton} aria-label={`${name(i)}: show it alone (${i + 1})`} onClick={() => show(i)}>
                  {name(i)}
                </button>
              )}
              <Cell
                item={item}
                i={i}
                alone={solo === i}
                link={link}
                place={props.place}
                setPlace={props.setPlace}
                told={props.told}
                video={props.video}
                ready={props.ready}
                fail={props.fail}
                chartDrawn={chartDrawn}
                enabled={props.sw.enabled}
                over={props.enlarged}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Props of Cell. */
interface CellProps {
  item: CompareItem;
  i: number;
  /** The item is shown alone. */
  alone: boolean;
  link: boolean;
  place: Place | null;
  setPlace(p: Place | null): void;
  told(i: number, size: Size): void;
  video(i: number): ReactNode;
  ready(i: number): void;
  fail(reason: FailureReason, src: string): void;
  chartDrawn(i: number, view: PlotView, plotly: PlotlyApi): void;
  /** The scenes are enabled. */
  enabled: boolean;
  /** The comparison stands in the enlarged view. */
  over: boolean;
}

/** What one cell draws, by its item's kind. */
function Cell(props: CellProps) {
  const { item, i } = props;
  const host = useHost();
  const zoom = {
    bar: props.alone,
    keys: 'zoom' as const,
    flip: props.alone,
    autoFocus: false,
    ...(props.link ? { place: props.place, onPlace: props.setPlace } : {}),
  };
  switch (item.kind) {
    case 'image':
      return (
        <Zoomable
          picture={{ kind: 'img', src: host.assetUrl(item.src), alt: item.label }}
          {...zoom}
          onSize={(size) => {
            props.told(i, size);
            props.ready(i);
          }}
          onError={() => props.fail('not-found', item.src)}
        />
      );
    case 'svg':
      return <SvgCell {...props} zoom={zoom} />;
    case 'video':
      return <div className={styles.videoCell}>{props.video(i)}</div>;
    case 'chart':
      return <ChartCell {...props} />;
    case 'html':
      return (
        <iframe
          className={styles.frameCell}
          src={fileAddress(host, item.src)}
          sandbox="allow-scripts"
          title={item.label}
          onLoad={() => props.ready(i)}
        />
      );
    default:
      return props.enabled ? <div className={styles.sceneCell} data-pp-scene="" /> : <SceneBox src={item.src} />;
  }
}

/** An SVG of a comparison: a copy of its drawing, its ids its own, zoomed like a picture. */
function SvgCell(props: CellProps & { zoom: object }) {
  const { item, i } = props;
  const host = useHost();
  const [markup, setMarkup] = useState<string>();
  useEffect(() => {
    let gone = false;
    void fetchSvg(fileAddress(host, item.src)).then((got) => {
      if (gone) return;
      if (got.text) setMarkup(uniquifySvgIds(got.text, `pp-compare-${i}-${Math.random().toString(36).slice(2, 8)}-`));
      else props.fail(got.reason ?? 'not-found', item.src);
    });
    return () => {
      gone = true;
    };
  }, [item.src, host.assetUrl]);
  if (!markup) return null;
  return <Zoomable picture={{ kind: 'svg', markup, alt: item.label, ...svgSize(markup) }} {...props.zoom} onSize={(size) => {
    props.told(i, size);
    props.ready(i);
  }} />;
}

/** A chart of a comparison: its figure loaded (or packed), drawn by Plot, told to the grid for the link. */
function ChartCell(props: CellProps) {
  const { item, i } = props;
  const host = useHost();
  const [got, setGot] = useState<{ figure: PlotlyFigure; plotly: PlotlyApi }>();
  useEffect(() => {
    let gone = false;
    void (async () => {
      const figure = await loadFigure(item.data ?? item.src, (path) => fileAddress(host, path));
      if (gone) return;
      if ('reason' in figure) return props.fail(figure.reason, item.src);
      const plotly = await importPlotly();
      if (!gone) setGot({ figure, plotly });
    })();
    return () => {
      gone = true;
    };
  }, [item.src, item.data, host.assetUrl]);
  const behaviour = useMemo(() => got && chartBehaviour(got.figure.data, got.figure.layout), [got]);
  if (!got || !behaviour) return null;
  return (
    <Plot
      figure={got.figure}
      plotly={got.plotly}
      behaviour={behaviour}
      theme={host.theme}
      region={false}
      over={props.over}
      onDrawn={(view) => props.chartDrawn(i, view, got.plotly)}
    />
  );
}

/** A scene of a comparison not enabled yet: its file's name and size. */
function SceneBox({ src }: { src: string }) {
  const host = useHost();
  const [size, setSize] = useState<number>();
  useEffect(() => {
    let gone = false;
    void fileSize(fileAddress(host, src)).then((bytes) => {
      if (!gone) setSize(bytes);
    });
    return () => {
      gone = true;
    };
  }, [src, host.assetUrl]);
  return (
    <div className={styles.sceneBox} data-pp-disabled="">
      <span className={styles.sceneName}>{nameOf(src)}</span>
      <span className={styles.sceneSize}>{size !== undefined ? sizeInWords(size) : ''}</span>
    </div>
  );
}

/** The one Enable of a comparison's scenes, under it: how many, how large in all. */
function ScenesSwitch({ items, count, sw }: { items: readonly CompareItem[]; count: number; sw: ViewerSwitch }) {
  const host = useHost();
  const [total, setTotal] = useState<number>();
  const files = items.filter((i) => SCENE_KINDS.includes(i.kind)).map((i) => i.src);
  useEffect(() => {
    let gone = false;
    void Promise.all(files.map((f) => fileSize(fileAddress(host, f)))).then((sizes) => {
      if (!gone && sizes.every((s) => s !== undefined)) setTotal(sizes.reduce<number>((a, b) => a + (b ?? 0), 0));
    });
    return () => {
      gone = true;
    };
  }, [files.join('|'), host.assetUrl]);
  return (
    <div className={styles.scenesSwitch} data-pp-disabled="">
      <span>
        {count === 1 ? 'One 3D scene' : `${count} 3D scenes`}
        {total !== undefined ? `, ${sizeInWords(total)} in all` : ''}: drawn together once enabled.
      </span>
      <button type="button" className={styles.enable} onClick={sw.enable}>
        Enable
      </button>
    </div>
  );
}

/**
 * Runs the comparison's scenes while enabled: one group (three/group.ts) over the frame, each
 * scene loaded into its cell (a point cloud placed in its file's coordinates), the start view
 * framed on all of them, the cells ready once the group drew them. A failure fails the comparison
 * with the scene's card. Disabled or revoked: everything freed.
 */
function useScenes(args: {
  items: readonly CompareItem[];
  sceneAt: number[];
  sceneKey: string;
  enabled: boolean;
  link: boolean;
  frame: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  cells: RefObject<(HTMLDivElement | null)[]>;
  ready(i: number): void;
  fail(reason: FailureReason, src: string): void;
  onScenes(group: Group | undefined): void;
  host: ReturnType<typeof useHost>;
}) {
  const latest = useRef(args);
  latest.current = args;
  useEffect(() => {
    const { items, sceneAt, host } = latest.current;
    if (!args.enabled || !sceneAt.length) return;
    let cancelled = false;
    let group: Group | undefined;
    const disposers: (() => void)[] = [];
    const stop = new AbortController();
    let loading = false;
    const teardown = () => {
      disposers.forEach((d) => d());
      group?.dispose();
      latest.current.onScenes(undefined);
    };
    void (async () => {
      let classes: { No3DError?: Function; LoadError?: Function } = {};
      let current = items[sceneAt[0]!]!.src;
      try {
        const { createGroup } = await import('./three/group');
        const { No3DError } = await import('./three/viewer');
        const scenes = await import('./three/scenes');
        classes = { No3DError, LoadError: scenes.LoadError };
        if (cancelled) return;
        // Each scene is drawn in its own part of its cell, under the cell's label.
        const cells = sceneAt.map((i) => {
          const cell = latest.current.cells.current![i]!;
          return cell.querySelector<HTMLElement>('[data-pp-scene]') ?? cell;
        });
        let started = false;
        let told = false;
        group = await createGroup(latest.current.frame.current!, cells, [latest.current.scroller.current!], {
          scale: () => host.scale(),
          linked: args.link,
          up: UP[items[sceneAt[0]!]!.kind]!,
          onDraw: () => {
            if (!started || told) return;
            told = true;
            for (const i of sceneAt) latest.current.ready(i);
          },
        });
        if (cancelled) return teardown();
        const accent = getComputedStyle(latest.current.frame.current!).getPropertyValue('--pp-accent').trim() || '#888888';
        loading = true;
        const bounds: (Bounds | undefined)[] = [];
        try {
          await Promise.all(
            sceneAt.map(async (i, k) => {
              const item = items[i]!;
              current = item.src;
              const url = fileAddress(host, item.src);
              const viewer = group!.viewer(k);
              if (item.kind === 'splat') {
                const s = await scenes.loadSplat(viewer, url, stop.signal);
                disposers.push(s.dispose);
                bounds[k] = s.bounds;
              } else {
                const p = readProps('pointcloud', item.props) as { points: number; size?: number; color?: string };
                const c = await scenes.loadPointCloud(viewer, url, { points: p.points, size: p.size, color: p.color ?? accent }, stop.signal);
                disposers.push(c.dispose);
                bounds[k] = group!.placeCloud(k, c.bounds, c.offset);
              }
            }),
          );
        } finally {
          loading = false;
        }
        if (cancelled) return teardown();
        started = true;
        group.start(bounds);
        latest.current.onScenes(group);
      } catch (error) {
        teardown();
        if (cancelled) return;
        if (classes.No3DError && error instanceof classes.No3DError) latest.current.fail('no-3d', current);
        else if (classes.LoadError && error instanceof classes.LoadError) {
          latest.current.fail((error as InstanceType<typeof import('./three/scenes').LoadError>).reason, current);
        } else latest.current.fail('unreadable', current);
      }
    })();
    return () => {
      cancelled = true;
      stop.abort();
      if (!loading) teardown();
    };
  }, [args.enabled, args.link, args.sceneKey]);
}

/** An item's label, over the top corner of its picture (under the divider). */
function Label({ text, corner }: { text: string; corner: 'left' | 'right' }) {
  return <span className={corner === 'left' ? styles.labelLeft : styles.labelRight}>{text}</span>;
}

/** Props of ImagePair. */
interface ImagePairProps {
  items: readonly CompareItem[];
  /** Called with each picture's index once it has loaded. */
  ready(i: number): void;
  /** Called with a picture's path when it cannot be loaded. */
  missing(src: string): void;
  /** Told each picture's own size. */
  sized(i: number, size: Size): void;
  /** Places the two pictures (in the slider). */
  children(one: ReactNode, two: ReactNode): ReactNode;
}

/** The two pictures under the divider, each reporting once loaded, or that it cannot be. */
function ImagePair({ items, ready, missing, sized, children }: ImagePairProps) {
  const host = useHost();
  const image = (i: number, corner: 'left' | 'right') => (
    <div className={styles.cell}>
      <img
        className={styles.media}
        src={host.assetUrl(items[i]!.src)}
        alt={items[i]!.label}
        draggable={false}
        onLoad={(e) => {
          sized(i, { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
          ready(i);
        }}
        onError={() => missing(items[i]!.src)}
      />
      <Label text={items[i]!.label} corner={corner} />
    </div>
  );
  return <>{children(image(0, 'left'), image(1, 'right'))}</>;
}

/** The lead's clock, for the control bar: its time, its length and whether it is paused. */
function useLeadClock(lead: RefObject<HTMLVideoElement | null> | undefined, enabled: boolean) {
  const [clock, setClock] = useState({ time: 0, duration: 0, paused: true });
  useEffect(() => {
    const v = lead?.current;
    if (!enabled || !v) return;
    const update = () =>
      setClock({ time: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0, paused: v.paused });
    const events = ['timeupdate', 'seeked', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'];
    update();
    for (const e of events) v.addEventListener(e, update);
    return () => {
      for (const e of events) v.removeEventListener(e, update);
    };
  }, [lead, enabled]);
  return clock;
}
