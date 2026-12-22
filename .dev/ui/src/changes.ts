// The changes of the open review, as its viewer offers them to n, p and the ↑ ↓ buttons of the
// review's head: the viewer that draws the main text offers its steps while it is shown, and the
// head hears which change is the current one. What a viewer says it shows is a number of changes,
// or one of three words below. A PDF viewer also offers f, the flip of a changed page, and its zoom
// to the keys + - 0 1.

/** What the open review's main text offers: a step to the next (1) or previous (-1) change, answering the number from 1
 *  of the change now current; 0 when there is none. */
export interface Steps { step(dir: 1 | -1): number }

/** A viewer's word: nothing to compare (never approved, or the approved text could not be read). */
export const NO_BASE = -1;
/** A viewer's word: the diff does not fit the text shown (it was read for other bytes). */
export const OUT_OF_DATE = -2;

let offered: Steps | null = null;
const heard = new Set<(at: number) => void>();

/** A viewer offers its steps while it is drawn; the answer withdraws them. */
export function offerSteps(s: Steps): () => void {
  offered = s;
  return () => { if (offered === s) offered = null; };
}

/** Steps through the open review's changes; 0 when nothing is offered or there is no change. */
export function stepOpen(dir: 1 | -1): number {
  const at = offered ? offered.step(dir) : 0;
  for (const fn of heard) fn(at);
  return at;
}

/** Hears the number of the change each step went to. */
export function onStep(fn: (at: number) => void): () => void {
  heard.add(fn);
  return () => { heard.delete(fn); };
}

/** A viewer's word: nothing is compared, for a reason the viewer gives (no PDF was kept, or the approved one cannot be
 *  read). */
export const NOTHING = -3;

/** What the open PDF offers to f: flips a changed page between the version approved and now, answering words to say
 *  when it cannot ('' when it did). */
export interface Flip { flip(): string }

let flipper: Flip | null = null;

/** A PDF viewer offers its flip while it shows a comparison; the answer withdraws it. */
export function offerFlip(f: Flip): () => void {
  flipper = f;
  return () => { if (flipper === f) flipper = null; };
}

/** f: flips the open PDF's changed page; null when no PDF is shown. */
export function flipOpen(): string | null {
  return flipper ? flipper.flip() : null;
}

/** What the open PDF offers to + - 0 1: `ready` once its pages are read; a step in or out, the width fitted, 100%. */
export interface Zoom { ready(): boolean; by(dir: 1 | -1): void; fit(): void; own(): void }

let zoomer: Zoom | null = null;

/** A PDF viewer offers its zoom while it is drawn; the answer withdraws it. */
export function offerZoom(z: Zoom): () => void {
  zoomer = z;
  return () => { if (zoomer === z) zoomer = null; };
}

/** The open PDF's zoom; null when no PDF is shown. */
export const zoomOpen = (): Zoom | null => zoomer;
