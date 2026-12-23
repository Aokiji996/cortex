// The window's widths the page lays out by (78, 80), and one watcher of the window's size and pixel
// density for whoever measures what is drawn (a box that grows with its words). build.mjs does not
// expand these: the stylesheets write the same widths in their media queries.
//
// | Name | Width | The page |
// |---|---|---|
// | `side-drawer` | under 1,100 px (68.75em) | the side menu is a drawer behind the menu button |
// | `cards-drawer` | under 900 px (56.25em) | the comments of a review are a drawer behind "Comments 3" |
// | `phone` | under 640 px (40em), or a window under 500 px high and under 960 px wide (a phone on its side) | one view at a time: the menu, the comments, what a file says and the text each fill the window (ui/phone.tsx, styles/phone.css) |
// | `wide-window` | over 120em | text and controls grow by 0.3% of the width beyond, up to 137.5% (app.css) |
export const media = {
  'side-drawer': '(max-width:68.75em)',
  'cards-drawer': '(max-width:56.25em)',
  'phone': '(max-width:40em), (max-height:31.25em) and (max-width:60em)',
  'wide-window': '(width > 120em)',
} as const;

/** Whether a width of the table above holds now. */
export const holds = (name: keyof typeof media): boolean => { try { return matchMedia(media[name]).matches; } catch { return false; } };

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

/** The least and the most a page may be asked to be wide: what a phone is upright (`phone` above). */
const ASKED_LEAST = 280, ASKED_MOST = 640;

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
  const m = window.matchMedia(media.phone), fit = () => { doc.documentElement.toggleAttribute('data-phone', m.matches); };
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
