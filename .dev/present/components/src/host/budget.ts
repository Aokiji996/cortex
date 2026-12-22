/**
 * The page's live budget: which components may run live on a scrolled page.
 *
 * A browser keeps at most 16 live 3D surfaces per page and silently kills the oldest, so a page
 * host grants live only to components near the screen and never more than a cap at once. The
 * docs host builds its requestLive from this; the deck gates on its current slide instead.
 * Safe to import on the server: nothing touches the browser until requestLive is called.
 */
import type { Host } from './context';

/** Settings of one budget. */
export interface LiveBudgetOptions {
  /** The most components live at once. 8 by default: half the browser's 16 surfaces. */
  max?: number;
  /** How near the visible area counts as near, as an IntersectionObserver margin in px. '200px'. */
  margin?: string;
  /**
   * How far a component that runs may go before it is let go, as such a margin; wider than `margin`.
   * '500px'. One let go changes its height, which moves the page and may bring it back near: were
   * both margins one, it would be granted and let go in turn, frame after frame.
   */
  keep?: string;
  /** The scrolled element whose visible area counts; the browser window when absent. */
  root?: Element | null;
}

/**
 * Makes one live budget.
 *
 * @param options - The cap, the margin and the scrolled area.
 * @returns The requestLive function the docs host puts in its Host; one budget per page.
 */
export function createLiveBudget(options: LiveBudgetOptions = {}): Host['requestLive'] {
  const { max = 8, margin = '200px', keep = '500px', root = null } = options;
  // Kept in arrival order, so waiting ones are granted longest-waiting first.
  const requests: LiveRequest[] = [];
  let observer: IntersectionObserver | undefined;
  let keeper: IntersectionObserver | undefined;

  // The root's margin counts from the window alone: what lies in an area that scrolls inside it (the
  // hub's pane) is clipped to that area first, and is near only by the margin of what scrolls, which is
  // not needed where that area is the root. The tiny second threshold reports the step from touching
  // the edge to overlapping it.
  const band = (by: string): IntersectionObserverInit & { scrollMargin?: string } => ({
    root,
    rootMargin: by,
    ...(root ? {} : { scrollMargin: by }),
    threshold: [0, 1e-6],
  });

  function settle(): void {
    for (const r of requests) if (r.granted && r.away) setGrant(r, false);
    let held = requests.filter((r) => r.granted).length;
    // Where there is no room for one that came near, those that are near no longer give way.
    let over = held + requests.filter((r) => r.near && !r.granted).length - max;
    for (const r of requests) {
      if (over <= 0) break;
      if (r.granted && !r.near) {
        setGrant(r, false);
        held--;
        over--;
      }
    }
    for (const r of requests) {
      if (held >= max) break;
      if (r.near && !r.granted) {
        setGrant(r, true);
        held++;
      }
    }
  }

  function observe(): IntersectionObserver {
    // Made on the first request, so a server render never touches the browser.
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const r = requests.find((q) => q.el === entry.target);
          // An element only touching the margin's edge intersects with no overlap: not near.
          if (r) {
            r.near = entry.isIntersecting && entry.intersectionRatio > 0;
            if (r.near) r.away = false;
          }
        }
        settle();
      },
      band(margin),
    );
    return observer;
  }

  /** Watches the wider band, which one that runs is let go beyond. */
  function watchKept(): IntersectionObserver {
    keeper ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const r = requests.find((q) => q.el === entry.target);
          if (!r) continue;
          r.away = !(entry.isIntersecting && entry.intersectionRatio > 0);
          if (r.away) r.near = false;
        }
        settle();
      },
      band(keep),
    );
    return keeper;
  }

  return (el, onChange) => {
    const request: LiveRequest = { el, onChange, near: false, away: false, granted: false };
    requests.push(request);
    observe().observe(el);
    watchKept().observe(el);
    return () => {
      const at = requests.indexOf(request);
      if (at < 0) return;
      requests.splice(at, 1);
      observer?.unobserve(el);
      keeper?.unobserve(el);
      settle();
    };
  };
}

/** One element's request, as the budget tracks it. */
interface LiveRequest {
  el: HTMLElement;
  onChange: (live: boolean) => void;
  /** Within `margin` of the visible area. */
  near: boolean;
  /** Beyond `keep`. */
  away: boolean;
  granted: boolean;
}

/** Changes a request's grant and tells its component, only when the grant actually changes. */
function setGrant(request: LiveRequest, granted: boolean): void {
  if (request.granted === granted) return;
  request.granted = granted;
  request.onChange(granted);
}
