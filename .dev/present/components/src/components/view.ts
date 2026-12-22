/**
 * The maths of looking at a picture closely: fit it to its box, zoom about a point, move it, and
 * name the pixel under the pointer. Pure functions, no DOM, so they are tested in Node and shared
 * by every place a picture is zoomed (the enlarged view over the page, later a comparison's cells).
 */

/** A width and a height: of the picture in its own pixels, or of its box in CSS pixels. */
export interface Size {
  w: number;
  h: number;
}

/** A point of the box, in CSS pixels from its upper left corner. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Where the picture is drawn in its box: `s` CSS pixels for one of its own pixels (1 is 1:1), and
 * its upper left corner at `x`, `y` of the box.
 */
export interface View {
  s: number;
  x: number;
  y: number;
}

/** The farthest in: one pixel of the picture drawn this many CSS pixels wide (at least). */
export const MAX_SCALE = 64;
/** One step of the zoom buttons and keys. */
export const STEP = 1.25;

const known = (b: Size) => b.w > 0 && b.h > 0;

/** The scale at which the whole picture fills its box, as large as the box allows (a small picture is blown up). */
export function fitScale(pic: Size, port: Size): number {
  return known(pic) && known(port) ? Math.min(port.w / pic.w, port.h / pic.h) : 1;
}

/** The zoom's bounds: out to half the fit (or half of 1:1, whichever is smaller), in to MAX_SCALE or four times the fit. */
export function scaleBounds(pic: Size, port: Size): { min: number; max: number } {
  const fit = fitScale(pic, port);
  return { min: Math.min(fit, 1) / 2, max: Math.max(MAX_SCALE, fit * 4) };
}

/**
 * The view kept inside its bounds: the scale between scaleBounds, and the picture centred along a
 * side on which it is smaller than its box, else covering the box along it (no empty edge).
 */
export function clampView(v: View, pic: Size, port: Size): View {
  if (!known(pic) || !known(port)) return v;
  const { min, max } = scaleBounds(pic, port);
  const s = Math.min(Math.max(v.s, min), max);
  const side = (at: number, size: number, room: number) => {
    const shown = size * s;
    if (shown <= room) return (room - shown) / 2;
    return Math.min(Math.max(at, room - shown), 0);
  };
  return { s, x: side(v.x, pic.w, port.w), y: side(v.y, pic.h, port.h) };
}

/** The whole picture, as large as its box allows, centred. */
export function fitView(pic: Size, port: Size): View {
  return clampView({ s: fitScale(pic, port), x: 0, y: 0 }, pic, port);
}

/** Whether the view is the fitted one (within a hair). */
export function isFit(v: View, pic: Size, port: Size): boolean {
  return Math.abs(v.s - fitScale(pic, port)) < 1e-6 * Math.max(1, v.s);
}

/** The view at scale `s`, the point of the picture under `at` (the box's centre when none) staying put. */
export function zoomTo(v: View, s: number, pic: Size, port: Size, at?: Point): View {
  if (!known(pic) || !known(port)) return v;
  const here = at ?? { x: port.w / 2, y: port.h / 2 };
  const { min, max } = scaleBounds(pic, port);
  const next = Math.min(Math.max(s, min), max);
  const k = next / v.s;
  return clampView({ s: next, x: here.x - (here.x - v.x) * k, y: here.y - (here.y - v.y) * k }, pic, port);
}

/** Zooms by `factor` about a point of the box (its centre when none). */
export function zoomAt(v: View, factor: number, pic: Size, port: Size, at?: Point): View {
  return zoomTo(v, v.s * factor, pic, port, at);
}

/** The view after the picture was dragged by dx, dy CSS pixels. */
export function panBy(v: View, dx: number, dy: number, pic: Size, port: Size): View {
  return clampView({ s: v.s, x: v.x + dx, y: v.y + dy }, pic, port);
}

/**
 * A double click: from the fitted view to a close one at the point (1:1 when the picture is larger
 * than its box, else four times the fit, so a small picture's pixels can be told apart), and from
 * any other view back to the fitted one.
 */
export function flipAt(v: View, pic: Size, port: Size, at: Point): View {
  if (!isFit(v, pic, port)) return fitView(pic, port);
  const fit = fitScale(pic, port);
  return zoomTo(v, fit < 1 ? 1 : fit * 4, pic, port, at);
}

/** The picture at its own pixels (1:1), about the point (the box's centre when none). */
export function actualAt(v: View, pic: Size, port: Size, at?: Point): View {
  return zoomTo(v, 1, pic, port, at);
}

/**
 * The pixel of the picture under a point of the box, in its own pixels counted from 0 at its upper
 * left corner; null off the picture.
 */
export function pixelAt(v: View, pic: Size, at: Point): Point | null {
  const x = Math.floor((at.x - v.x) / v.s);
  const y = Math.floor((at.y - v.y) / v.s);
  return x >= 0 && y >= 0 && x < pic.w && y < pic.h ? { x, y } : null;
}

/** How much one turn of the wheel zooms: a line or a page counts as more than a pixel; never more than twice per event. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.min(2, Math.max(0.5, Math.exp(-px * 0.002)));
}

/** The zoom in percent of the picture's own pixels (100 is 1:1). */
export function percent(v: View): number {
  return Math.round(v.s * 100);
}

/** Whether the picture is drawn with its pixels sharp (past 1:1), not smoothed. */
export function sharp(v: View): boolean {
  return v.s > 1 + 1e-9;
}

/**
 * Where a picture is looked at, whatever its size and its box: `k` is the zoom over the fit (1:
 * fitted), `cx`, `cy` the point of the picture at the box's centre, as fractions of its width and
 * height. What linked pictures share: each is drawn at the same place of its own.
 */
export interface Place {
  k: number;
  cx: number;
  cy: number;
}

/** The place a view shows. */
export function toPlace(v: View, pic: Size, port: Size): Place {
  return {
    k: v.s / fitScale(pic, port),
    cx: (port.w / 2 - v.x) / (pic.w * v.s || 1),
    cy: (port.h / 2 - v.y) / (pic.h * v.s || 1),
  };
}

/** The view that shows a place, kept inside its bounds. */
export function fromPlace(p: Place, pic: Size, port: Size): View {
  const s = fitScale(pic, port) * p.k;
  return clampView({ s, x: port.w / 2 - p.cx * pic.w * s, y: port.h / 2 - p.cy * pic.h * s }, pic, port);
}
