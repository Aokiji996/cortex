/**
 * How a scene is turned and zoomed without a drag or a wheel: a swipe over it in a phone's window
 * (phone.ts), and the zoom buttons that stand among its tools there.
 */
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { onPhone, wheelPixels } from '../phone';

/** Turns the camera as a drag of dx, dy pixels over a canvas `height` high does. */
export function turnBy(controls: OrbitControls, height: number, dx: number, dy: number): void {
  if (!(height > 0)) return;
  controls.rotateLeft((2 * Math.PI * dx) / height);
  controls.rotateUp((2 * Math.PI * dy) / height);
}

/** Zooms about the target: above 1 closer, below 1 farther. */
export function zoomBy(controls: OrbitControls, by: number): void {
  controls.dollyIn(1 / by);
}

/**
 * Takes a wheel over `el` in a phone's window as the swipe of one finger, before the controls, which
 * would zoom with it. Ctrl and the wheel, which a pinch is, stays theirs, and so does every wheel in
 * a wider window.
 *
 * @returns What stops it.
 */
export function takeSwipes(el: HTMLElement, turn: (dx: number, dy: number) => void): () => void {
  const wheel = (e: WheelEvent) => {
    if (e.ctrlKey || !onPhone()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const by = wheelPixels(e);
    turn(-by.x, -by.y);
  };
  el.addEventListener('wheel', wheel, { capture: true, passive: false });
  return () => el.removeEventListener('wheel', wheel, { capture: true });
}
