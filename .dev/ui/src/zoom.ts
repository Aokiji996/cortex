// The maths of looking at a picture: fit it to its box, zoom about a point, pan, and say the level.
// Pure functions, no DOM: the stage that draws a picture (ui/stage.tsx) is built on them, and two
// stages that share one view stay locked together, whatever the sizes of their pictures.

/** A width and a height, in CSS pixels. */
export interface Box { w: number; h: number }

/** Where a picture is looked at, independent of its size and of its box: `k` is the zoom over the fit (1: the whole
 *  picture fits), `cx` and `cy` the point of the picture at the box's centre, as fractions of its width and height. */
export interface View { k: number; cx: number; cy: number }

/** The whole picture, fitted to its box. */
export const FIT: View = { k: 1, cx: 0.5, cy: 0.5 };

/** One step of the zoom buttons and keys. */
export const STEP = 1.25;
/** The farthest out (over the fit) and the farthest in (over the picture's own pixels). */
export const MIN_K = 0.5, MAX_SCALE = 32;

const ok = (b: Box) => b.w > 0 && b.h > 0;

/** The scale at which the whole picture fits its box; never above the picture's own pixels (a small picture is not
 *  blown up to fit). 1 while a size is not known. */
export function fitScale(pic: Box, port: Box): number {
  return ok(pic) && ok(port) ? Math.min(port.w / pic.w, port.h / pic.h, 1) : 1;
}

/** The view kept inside its bounds: the zoom between MIN_K and MAX_SCALE, and the centre where the picture still covers
 *  the box (centred along a side on which the picture is smaller than the box). */
export function clampView(v: View, pic: Box, port: Box): View {
  const fit = fitScale(pic, port), k = Math.min(Math.max(v.k, MIN_K), Math.max(MIN_K, MAX_SCALE / fit));
  if (!ok(pic) || !ok(port)) return { k, cx: 0.5, cy: 0.5 };
  const s = fit * k, side = (c: number, size: number, room: number) => {
    const shown = size * s;
    if (shown <= room) return 0.5;
    const half = room / 2 / shown;
    return Math.min(Math.max(c, half), 1 - half);
  };
  return { k, cx: side(v.cx, pic.w, port.w), cy: side(v.cy, pic.h, port.h) };
}

/** Where the picture is drawn: its scale and the box coordinates of its upper left corner. */
export function placement(v: View, pic: Box, port: Box): { scale: number; x: number; y: number } {
  const c = clampView(v, pic, port), scale = fitScale(pic, port) * c.k;
  return { scale, x: port.w / 2 - c.cx * pic.w * scale, y: port.h / 2 - c.cy * pic.h * scale };
}

/** The point of the picture under a point of the box, as fractions of the picture (outside 0..1 when off the picture). */
export function toPicture(at: { x: number; y: number }, v: View, pic: Box, port: Box): { fx: number; fy: number } {
  const p = placement(v, pic, port);
  return { fx: (at.x - p.x) / (pic.w * p.scale || 1), fy: (at.y - p.y) / (pic.h * p.scale || 1) };
}

/** Zooms by `factor` about a point of the box (its centre when none is given): the point of the picture under it stays put. */
export function zoomAt(v: View, factor: number, pic: Box, port: Box, at?: { x: number; y: number }): View {
  if (!ok(pic) || !ok(port)) return clampView({ ...v, k: v.k * factor }, pic, port);
  const here = at ?? { x: port.w / 2, y: port.h / 2 }, under = toPicture(here, v, pic, port);
  const k = clampView({ ...v, k: v.k * factor }, pic, port).k, s = fitScale(pic, port) * k;
  // after the zoom the point stays where it was: here = corner + under * size  =>  the centre follows
  return clampView({ k, cx: under.fx + (port.w / 2 - here.x) / (pic.w * s), cy: under.fy + (port.h / 2 - here.y) / (pic.h * s) }, pic, port);
}

/** The view after the picture was dragged by dx, dy box pixels. */
export function panBy(v: View, dx: number, dy: number, pic: Box, port: Box): View {
  if (!ok(pic) || !ok(port)) return v;
  const c = clampView(v, pic, port), s = fitScale(pic, port) * c.k;
  return clampView({ k: c.k, cx: c.cx - dx / (pic.w * s), cy: c.cy - dy / (pic.h * s) }, pic, port);
}

/** Whether there is anything to pan: the picture is larger than its box along a side. */
export function pannable(v: View, pic: Box, port: Box): boolean {
  const s = placement(v, pic, port).scale;
  return ok(pic) && ok(port) && (pic.w * s > port.w + 0.5 || pic.h * s > port.h + 0.5);
}

/** The picture at its own pixels (100%), keeping the point at the centre. */
export function actual(v: View, pic: Box, port: Box): View {
  return clampView({ ...v, k: 1 / fitScale(pic, port) }, pic, port);
}

/** The zoom level as master reads it: the share of the picture's own pixels, rounded. */
export function percent(v: View, pic: Box, port: Box): number {
  return Math.round(placement(v, pic, port).scale * 100);
}

/** How much one turn of the wheel (with Ctrl, or a pinch on a touchpad) zooms: lines and pages count as more. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  return Math.exp(-Math.max(-300, Math.min(300, px)) * 0.002);
}

/** Preferred height at this width. CSS fits the stage between its font- and viewport-relative limits. */
export function boxHeight(pic: Box, width: number): number | undefined {
  if (!ok(pic) || width <= 0) return undefined;
  return Math.round(pic.h * Math.min(1, width / pic.w));
}
