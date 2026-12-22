/**
 * A phone's window, upright or on its side: what the figures do otherwise there. The rule is one for
 * all of them. A swipe over a figure in the page scrolls the page; only a picture that is zoomed, a
 * chart in the enlarged view and an enabled scene take it, and move as under one finger. A swipe
 * reaches a phone's own browser as a touch, and a page looked at through a picture of it (Orca's
 * browser) as a turn of the wheel, where a pinch and a drag do not exist: so everything has a
 * button, 44 pixels wide, that a tap presses. The stylesheets ask the same question (`@media`).
 */
import { useSyncExternalStore } from 'react';

/** The media query: the hub's own (`media.phone`, .dev/ui/src/layout.ts). */
export const PHONE = '(max-width: 40em), (max-height: 31.25em) and (max-width: 60em)';

const list = () => (typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(PHONE));

/** Whether the window is a phone's now. */
export const onPhone = (): boolean => !!list()?.matches;

const follow = (seen: () => void) => {
  const l = list();
  l?.addEventListener('change', seen);
  return () => l?.removeEventListener('change', seen);
};

/** Whether the window is a phone's, followed as it changes; false in a server render. */
export const usePhone = (): boolean => useSyncExternalStore(follow, onPhone, () => false);

/** How far a wheel event moves, in pixels. */
export function wheelPixels(e: { deltaX: number; deltaY: number; deltaMode: number }): { x: number; y: number } {
  const px = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  return { x: e.deltaX * px, y: e.deltaY * px };
}
