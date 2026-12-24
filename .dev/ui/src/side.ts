// The side menu's width: it follows the longest row it shows, between today's width and a largest one, and master
// can set it by hand by dragging its edge (app.css, "the side menu's width"; the README, "The side menu's width").
//
// - **By its rows.** The width the menu's rows ask for, each on one line with its indent, its marks and its counters,
//   is measured on a copy of the menu out of sight (`fitOf`), never on the menu itself, so nothing moves or scrolls
//   while it is measured. It is measured again only when what the menu shows changes (a fold, an unfold, a new row, a
//   count, the theme, the fonts), never while it scrolls. A name longer than the largest width wraps as it did.
// - **By hand.** A width dragged on the edge (or set with the arrow keys on it) holds, kept in this browser, until a
//   double-click on the edge gives the menu back to its rows. It goes up to the largest width whatever the column
//   would keep: master chose it.
// - **What gives way.** The reading column is half the window wide (styles/doc.css) while its pane has the room; where
//   the window has not the room for it, the comments column and the menu, first the column narrows, down to its
//   least measure (`--read-measure`), then the comments column (to 240 px), then the menu's growth, then the
//   column below its least measure. The menu's width does not depend on the view shown: it leaves the room of the
//   comments column in every view, so it does not change between a review and a list.
import { holds, rootZoom, sizeNow, under, watchViewport } from './layout.ts';

/** The menu's largest width: this share of the window, at most `SIDE_MOST` px; the comments column's least width, when
 *  it gives way to the reading column. The page takes them from styles/layout.css (`--side-most-share`, `--side-most`,
 *  `--margin-least`); these stand where it says none. */
export const SIDE_SHARE = 0.28, SIDE_MOST = 480, MARGIN_LEAST = 240, RAIL = 72;

export interface Room {
  /** The window's width, in the page's px (the screen's divided by the page's zoom). */
  win: number;
  /** The reading column's least width (styles/doc.css, `--read-measure`), and what stands beside it in its pane: the
   *  document's padding, the pane's scroll bars, the sheet's margins (`--column-around`). */
  column: number;
  around: number;
  /** The menu's least width (`--side-least`) and the comments column's own (`--margin-full`). */
  least: number;
  margin: number;
  /** The width the rows ask for, or the one set by hand. */
  want: number;
  /** The menu is a drawer over the page (a window under `large`): it takes no room from the column. */
  drawer: boolean;
  /** The width of the rail that stands in the menu's place (an expanded window); none where it is left out. */
  rail?: number;
  /** `want` was set by hand: it may take the room the column would keep, up to the largest width. */
  hand?: boolean;
  /** The largest width's share of the window and its most, and the comments column's least width (layout.css). */
  share?: number;
  most?: number;
  marginLeast?: number;
}

/** The widths of the side menu and of a review's comments column, and the menu's largest width now. */
export function widths({ win, column, around, least, margin, want, drawer, rail = 0, hand = false, share = SIDE_SHARE, most: mostPx = SIDE_MOST, marginLeast = MARGIN_LEAST }: Room): { side: number; margin: number; most: number } {
  const largest = Math.max(least, Math.min(win * share, mostPx));
  const most = drawer || hand ? largest : Math.max(least, Math.min(largest, win - marginLeast - column - around));
  const side = Math.round(Math.min(Math.max(want, least), most));
  const left = win - (drawer ? rail : side) - column - around;
  return { side, margin: Math.round(Math.min(margin, Math.max(marginLeast, left))), most: Math.round(most) };
}

const KEY = 'hub-ui-side';
interface Kept { hand?: number; fit?: number }
const read = (): Kept => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept;
    const ok = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 4000 ? n : undefined;
    return { hand: ok(v.hand), fit: ok(v.fit) };
  } catch { return {}; }
};
const write = (k: Kept) => { try { localStorage.setItem(KEY, JSON.stringify(k)); } catch { /* a browser that keeps nothing */ } };

/** The width the menu's rows ask for, each on one line: a copy of the menu, out of sight, as wide as its content.
 *  What is no row (the legend, a line that says a tree is being read or could not be) does not count, an armed
 *  Approve all counts as the button it was, and every row is measured in the weight of the open one. */
export function fitOf(side: HTMLElement): number {
  const copy = side.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  copy.removeAttribute('data-open');
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('side-probe');
  for (const x of copy.querySelectorAll('.ft-legend, .side-empty')) x.remove();
  for (const x of copy.querySelectorAll('[data-expanded]')) x.removeAttribute('data-expanded');
  side.parentElement!.append(copy);
  const w = copy.getBoundingClientRect().width / rootZoom();
  copy.remove();
  return Math.ceil(w) + 2;
}

/** The menu's width at work on the page: started once with the page's frame. */
export class SideWidth {
  private kept = read();
  private probe: HTMLElement;
  private frame = 0;
  private again = false;
  private stops: (() => void)[] = [];
  private listed = false;
  private seen: (() => void)[] = [];
  /** The widths written last, and the menu's limits now. */
  now = { side: 0, margin: 0, least: 0, most: 0, largest: 0 };

  private side: HTMLElement;
  private root: HTMLElement;

  constructor(side: HTMLElement, root: HTMLElement = document.documentElement) {
    this.side = side;
    this.root = root;
    this.probe = document.createElement('div');
    this.probe.className = 'doc md side-column-probe';
    this.probe.setAttribute('aria-hidden', 'true');
    document.body.append(this.probe);
    const rows = new MutationObserver(() => this.schedule(true));
    rows.observe(side, { childList: true, subtree: true, characterData: true });
    const look = new MutationObserver(() => this.schedule(true));
    look.observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    const fonts = () => this.schedule(true);
    document.fonts?.addEventListener?.('loadingdone', fonts);
    this.stops.push(() => rows.disconnect(), () => look.disconnect(), () => document.fonts?.removeEventListener?.('loadingdone', fonts),
      watchViewport(() => this.schedule(false)), () => { cancelAnimationFrame(this.frame); this.probe.remove(); });
    this.apply();
  }

  /** The projects are listed: from now on the rows are measured (before, the width kept from the last visit stands,
   *  so the menu does not narrow and widen again while the page loads). */
  ready(): void {
    if (this.listed) return;
    this.listed = true;
    this.schedule(true);
  }

  /** Calls `f` whenever the widths change; answers how to stop. */
  watch(f: () => void): () => void {
    this.seen.push(f);
    return () => { this.seen = this.seen.filter((x) => x !== f); };
  }

  /** Whether a width set by hand holds. */
  get byHand(): boolean { return this.kept.hand !== undefined; }

  /** A width set by hand, while it is dragged; `keep` writes it into this browser. */
  drag(px: number): void {
    this.kept = { ...this.kept, hand: Math.round(Math.min(Math.max(px, this.now.least), this.now.largest)) };
    this.apply();
  }
  keep(): void { write(this.kept); }

  /** Back to the width the rows ask for. */
  reset(): void {
    this.kept = { fit: this.kept.fit };
    write(this.kept);
    this.schedule(true);
  }

  stop(): void { for (const s of this.stops) s(); }

  private schedule(measure: boolean): void {
    this.again ||= measure;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      // in a phone's window the menu fills it and its rows are larger: they are measured once the window is wide again
      const later = this.again && holds('compact');
      if (this.again && !later && this.listed && this.side.isConnected) {
        const fit = fitOf(this.side);
        if (fit !== this.kept.fit) { this.kept = { ...this.kept, fit }; write(this.kept); }
      }
      this.again = later;
      this.apply();
    });
  }

  private apply(): void {
    const css = getComputedStyle(this.root), px = (name: string, or: number) => parseFloat(css.getPropertyValue(name)) || or;
    const least = px('--side-least', 248), margin = px('--margin-full', 300);
    const share = px('--side-most-share', SIDE_SHARE), most = px('--side-most', SIDE_MOST), marginLeast = px('--margin-least', MARGIN_LEAST);
    const around = parseFloat(getComputedStyle(document.body).getPropertyValue('--column-around')) || 96;
    const size = sizeNow();
    const w = widths({ win: window.innerWidth / rootZoom(), column: this.probe.offsetWidth, around, least, margin, share, most, marginLeast,
      want: this.kept.hand ?? this.kept.fit ?? least, drawer: under(size, 'large'), rail: size === 'expanded' ? px('--rail-w', RAIL) : 0, hand: this.kept.hand !== undefined });
    const changed = w.side !== this.now.side || w.margin !== this.now.margin || w.most !== this.now.most || least !== this.now.least;
    this.now = { side: w.side, margin: w.margin, least, most: w.most, largest: Math.round(Math.max(least, Math.min(window.innerWidth / rootZoom() * share, most))) };
    if (!changed) return;
    this.root.style.setProperty('--side-w', `${w.side}px`);
    this.root.style.setProperty('--margin-w', `${w.margin}px`);
    for (const f of this.seen) f();
  }
}
