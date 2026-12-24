// The window's five sizes (78, 80), and one watcher of the window's size and pixel density for whoever measures what is
// drawn (a box that grows with its words). The window's WIDTH decides the layout, never the device's name. This is the
// one place that says the sizes: build.mjs does not expand them, so a stylesheet writes the same limits in its media
// queries (`width < 52.5em`, `width >= 75em`), and test/unit/sizes.test.ts holds every stylesheet and script to them.
//
// | Size | Window | The page |
// |---|---|---|
// | `compact` | under 37.5em (600 px), or at most 31.25em high and 60em wide (a phone on its side) | one view at a time: the menu, the comments, what a file says and the text each fill the window (ui/phone.tsx, styles/phone.css) |
// | `medium` | from 37.5em (600 px) | one column: the menu and the comments slide over it; a review's head is one line, its decision a bar at the foot |
// | `expanded` | from 52.5em (840 px) | a rail of the page's places (ui/rail.tsx), and beside it at most two panes: a document and its comments, or a LaTeX source and its PDF |
// | `large` | from 75em (1,200 px) | the side menu, the document, the comments; those of a LaTeX source shown with its PDF from 87.5em (`THREE_PANES`) |
// | `extra` | from 100em (1,600 px) | the same, the menu's least width and the comments a little wider (layout.css) |
//
// Above 120em text and controls grow by 0.3% of the width beyond, up to 137.5% (app.css).
export const SIZES = ['compact', 'medium', 'expanded', 'large', 'extra'] as const;
export type Size = (typeof SIZES)[number];

export const media: Record<Size, string> = {
  compact: '(width < 37.5em), (height <= 31.25em) and (width <= 60em)',
  medium: '(37.5em <= width < 52.5em)',
  expanded: '(52.5em <= width < 75em)',
  large: '(75em <= width < 100em)',
  extra: '(width >= 100em)',
};

/** The one width asked for beside the five: from 1,400 px a LaTeX source, its PDF and the comments stand beside each other.
 *  Under it the comments stay behind their button while the two are shown, so the PDF has their room (ui/review.tsx). */
export const THREE_PANES = '(width >= 87.5em)';

/** A window narrower than `medium`, whatever its height: a phone on its side is not one. */
export const NARROW = '(width < 37.5em)';

/** Whether the window has a size of the table above now. */
export const holds = (name: Size): boolean => { try { return matchMedia(media[name]).matches; } catch { return false; } };

/** The window's size now; `compact` goes before the others, whose width a phone on its side may have. */
export const sizeNow = (): Size => SIZES.find(holds) ?? 'large';

/** Whether a size is smaller than another. */
export const under = (size: Size, than: Size): boolean => SIZES.indexOf(size) < SIZES.indexOf(than);

const heard = new Set<(now: Size) => void>();
let queries: MediaQueryList[] = [], last: Size = 'large';
const crossed = () => {
  const now = sizeNow();
  if (now === last) return;                              // a limit crossed is told by the size left and by the size come to
  last = now;
  for (const f of [...heard]) f(now);
};

/** Calls `f` with the window's size whenever it crosses a limit, in the frame of the crossing; answers how to stop. */
export function onSize(f: (now: Size) => void): () => void {
  if (!heard.size) {
    last = sizeNow();
    queries = SIZES.map((s) => window.matchMedia(media[s]));
    for (const q of queries) q.addEventListener('change', crossed);
  }
  heard.add(f);
  return () => {
    heard.delete(f);
    if (heard.size) return;
    for (const q of queries) q.removeEventListener('change', crossed);
    queries = [];
  };
}

/** Whether the window's first pointer is a finger: a tablet or a phone (styles/touch.css). */
export const byTouch = (): boolean => { try { return matchMedia('(pointer:coarse)').matches; } catch { return false; } };

let finger = false;
/** Follows what presses the page: call once, at its start. */
export function followPress(doc: Document = document): void {
  doc.addEventListener('pointerdown', (e) => { finger = e.pointerType === 'touch' || e.pointerType === 'pen'; }, true);
}
/** Whether the last press was a finger's or a pen's, in a window of any size: words are then selected with the browser's
 *  own handles, and it shows its own menu over them. */
export const byFinger = (): boolean => finger;

const measurements = new Set<() => void>();
let stopWatching: (() => void) | undefined;

function watchDisplay(): () => void {
  const visual = window.visualViewport;
  let width = window.innerWidth, height = window.innerHeight, density = window.devicePixelRatio, zoom = visual?.scale;
  let frame = 0;
  const check = () => {
    frame = 0;
    if (width === window.innerWidth && height === window.innerHeight && zoom === visual?.scale && density === window.devicePixelRatio) return;
    width = window.innerWidth; height = window.innerHeight; zoom = visual?.scale; density = window.devicePixelRatio;
    for (const measure of [...measurements]) measure();
  };
  const schedule = () => { frame ||= window.requestAnimationFrame(check); };
  window.addEventListener('resize', schedule);
  visual?.addEventListener('resize', schedule);
  // a display can change density without changing the window's CSS size: looked at twice a second while anything is watched
  const timer = window.setInterval(() => { if (density !== window.devicePixelRatio) schedule(); }, 500);
  return () => {
    window.clearInterval(timer);
    window.cancelAnimationFrame(frame);
    window.removeEventListener('resize', schedule);
    visual?.removeEventListener('resize', schedule);
  };
}

/** Calls `measure` whenever the window's size, zoom or density changes; answers how to stop. */
export function watchViewport(measure: () => void): () => void {
  if (!measurements.size) stopWatching = watchDisplay();
  measurements.add(measure);
  return () => {
    measurements.delete(measure);
    if (measurements.size) return;
    stopWatching?.();
    stopWatching = undefined;
  };
}

/** The zoom of a window wider than 120em (80): 0.3% of the width beyond it is added to the text's size, up to 137.5%;
 *  1 at or under 120em. `em` is the browser's preferred size in px. */
export function wideZoom(width: number, em = 16): number {
  const over = width - 120 * em;
  return over <= 0 ? 1 : Math.min(1.375, 1 + over * 0.003 / em);
}

/** Keeps the page's zoom to the window's width: on the root, as `--wide`, only above 120em. */
export function fitWide(doc: Document = document): () => void {
  const root = doc.documentElement;
  const fit = () => {
    const em = parseFloat(getComputedStyle(root).fontSize) || 16, z = wideZoom(window.innerWidth, em);
    if (z > 1) { root.dataset.wide = ''; root.style.setProperty('--wide', z.toFixed(4)); }
    else { delete root.dataset.wide; root.style.removeProperty('--wide'); }
  };
  fit();
  return watchViewport(fit);
}

/** The least and the most a page may be asked to be wide: what a phone is upright (`compact` above). */
const ASKED_LEAST = 280, ASKED_MOST = 599;

/** The width the address asks the page to lay itself out by (`?phone=380`, before the `#`); 0 when it asks for none. */
export function askedWidth(search: string = window.location.search): number {
  const said = new URLSearchParams(search).get('phone') ?? '';
  const n = /^\d{3}$/.test(said) ? Number(said) : 0;
  return n >= ASKED_LEAST && n <= ASKED_MOST ? n : 0;
}

/** Lays the page out by the width its address asks for. Orca shows a phone a picture of a tab, and while anything moves
 *  that picture has one pixel for each px of the tab, whatever the tab's density. So `cortex phone` gives the tab more
 *  px than the phone has, and the page fills them with a phone's layout, enlarged. Only a window that follows the
 *  viewport tag does so (a phone, or a tab shown as one): a desk's window passes it over. */
export function fitAsked(doc: Document = document): void {
  const w = askedWidth();
  if (w) doc.querySelector('meta[name="viewport"]')?.setAttribute('content', `width=${w}`);
}

/** How many pixels a px of the page is drawn with: the display's density, and under an asked width the enlargement too.
 *  What the page draws itself (a PDF, a graph) is drawn by it. */
export const density = (): number => (window.devicePixelRatio || 1) * (askedWidth() ? Math.max(1, window.visualViewport?.scale ?? 1) : 1);

/** Marks the root while the window is a phone's (`data-phone`), which the rules of styles/phone.css ask for: they lie over
 *  every other rule of the page, those of a view loaded later too. Followed as the window changes: Orca gives a tab the
 *  phone's size while master looks at it there, and the desk's again afterwards. */
export function fitPhone(doc: Document = document): () => void {
  const m = window.matchMedia(media.compact), fit = () => { doc.documentElement.toggleAttribute('data-phone', m.matches); };
  fit();
  m.addEventListener('change', fit);
  return () => m.removeEventListener('change', fit);
}

/** The zoom `fitWide` put on the root; 1 when none. What the window measures (a pointer, a selection's box,
 *  `innerWidth`) is in the screen's px; a place written into a style under the zoomed root is divided by it. */
export function rootZoom(doc: Document = document): number {
  const root = doc.documentElement;
  if (!('wide' in root.dataset)) return 1;
  const z = parseFloat(root.style.getPropertyValue('--wide'));
  return z > 0 ? z : 1;
}
