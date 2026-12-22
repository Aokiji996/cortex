/**
 * The arithmetic of the 3D viewers: framing a scene, thinning a cloud to a cap, sizing points,
 * and moving a viewpoint between the file's coordinates and the centred scene's.
 *
 * Pure functions on plain arrays, no three.js, so they run and are tested in Node.
 */

/** A 3D vector. */
export type Vec3 = readonly [number, number, number];

/** An axis-aligned box. */
export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/**
 * A camera viewpoint, as a viewpoint file stores it (`view=` in a call), in the file's own
 * coordinates: `{ "position": [x, y, z], "target": [x, y, z], "up": [0, 1, 0], "fov": 50 }`.
 */
export interface Viewpoint {
  position: Vec3;
  target: Vec3;
  up: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
}

/**
 * Returns the viewpoint that shows the whole of a box.
 *
 * @param bounds - The scene's bounds.
 * @param fovDeg - The camera's vertical field of view, degrees, in (0, 180).
 * @param aspect - Width over height of the view, > 0.
 * @param up - The scene's up direction: (0, 1, 0) for point clouds, (0, −1, 0) for splat
 *   scenes, whose files keep y pointing down.
 * @returns A viewpoint looking at the box's centre from the +z side (a slight elevation toward
 *   up), far enough that the box's bounding sphere fits both the vertical and the horizontal
 *   field of view, with fov = fovDeg and this up. A box of zero size gives a distance of 1.
 */
export function frameBounds(bounds: Bounds, fovDeg: number, aspect: number, up: Vec3 = [0, 1, 0]): Viewpoint {
  // Formula: c = (min + max) / 2, r = ‖max − min‖ / 2 (every corner lies on this sphere);
  // θv = fov / 2, θh = atan(tan θv · aspect), θ = min(θv, θh); d = MARGIN · r / sin θ.
  // Why it fits: the cone of half-angle θ about the view axis is inscribed in the rectangular
  // frustum (it touches the narrower pair of side planes), and a sphere of radius r whose
  // centre is at distance r / sin θ along the axis is tangent to that cone. MARGIN > 1 puts the
  // sphere strictly inside, so every corner has |ndc| < 1; d > r keeps it in front (z > 0).
  // The argument is rotation-invariant about c, so the elevation below does not affect it.
  const MARGIN = 1.1;
  const ELEVATION = (15 * Math.PI) / 180;

  // 1. Centre and radius of the box's bounding sphere.
  const c: [number, number, number] = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const r =
    Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;

  // 2. The narrower of the vertical and horizontal half-angles.
  const halfV = (fovDeg * Math.PI) / 360;
  const halfH = Math.atan(Math.tan(halfV) * aspect);
  const half = Math.min(halfV, halfH);

  // 3. Distance so the sphere is tangent to that half-angle, plus a small margin; a box of zero
  //    size (or a NaN extent) is looked at from 1.
  const d = r > 0 ? (MARGIN * r) / Math.sin(half) : 1;

  // Direction from the centre to the camera: the +z axis with its component along up removed
  // (so the elevation is measured from the plane normal to up), tilted ELEVATION toward up.
  // WARNING: an up parallel to z leaves no +z side; the +x axis stands in, so lookAt never gets
  // a forward parallel to up (a NaN right vector). A zero up falls back to (0, 1, 0).
  const upLen = Math.hypot(up[0], up[1], up[2]);
  const u: Vec3 = upLen > 0 ? [up[0] / upLen, up[1] / upLen, up[2] / upLen] : [0, 1, 0];
  const horizontal = (axis: Vec3): [number, number, number] => {
    const k = axis[0] * u[0] + axis[1] * u[1] + axis[2] * u[2];
    return [axis[0] - k * u[0], axis[1] - k * u[1], axis[2] - k * u[2]];
  };
  let h = horizontal([0, 0, 1]);
  if (Math.hypot(h[0], h[1], h[2]) < 1e-6) h = horizontal([1, 0, 0]);
  const hLen = Math.hypot(h[0], h[1], h[2]);
  const cosE = Math.cos(ELEVATION);
  const sinE = Math.sin(ELEVATION);
  const dir: Vec3 = [
    (h[0] / hLen) * cosE + u[0] * sinE,
    (h[1] / hLen) * cosE + u[1] * sinE,
    (h[2] / hLen) * cosE + u[2] * sinE,
  ];

  return {
    position: [c[0] + d * dir[0], c[1] + d * dir[1], c[2] + d * dir[2]],
    target: c,
    up: upLen > 0 ? up : [0, 1, 0],
    fov: fovDeg,
  };
}

/** The smallest box holding all the boxes given. */
export function unionBounds(all: readonly Bounds[]): Bounds {
  const at = (a: 0 | 1 | 2, f: (...v: number[]) => number, k: 'min' | 'max') => f(...all.map((b) => b[k][a]));
  return {
    min: [at(0, Math.min, 'min'), at(1, Math.min, 'min'), at(2, Math.min, 'min')],
    max: [at(0, Math.max, 'max'), at(1, Math.max, 'max'), at(2, Math.max, 'max')],
  };
}

/** How much of the smaller of two boxes lies inside the other, from 0 to 1. */
export function overlapOf(a: Bounds, b: Bounds): number {
  // A flat or thin box (a scan of a floor) is thickened to a hundredth of its diagonal on each
  // axis, so it has a volume to compare.
  const pad = (x: Bounds): Bounds => {
    const d = Math.hypot(x.max[0] - x.min[0], x.max[1] - x.min[1], x.max[2] - x.min[2]) || 1;
    const grow = (k: number) => Math.max(0, d / 100 - (x.max[k]! - x.min[k]!)) / 2;
    return {
      min: [x.min[0] - grow(0), x.min[1] - grow(1), x.min[2] - grow(2)],
      max: [x.max[0] + grow(0), x.max[1] + grow(1), x.max[2] + grow(2)],
    };
  };
  const p = pad(a);
  const q = pad(b);
  const volume = (x: Bounds) => (x.max[0] - x.min[0]) * (x.max[1] - x.min[1]) * (x.max[2] - x.min[2]);
  let shared = 1;
  for (let k = 0; k < 3; k++) shared *= Math.max(0, Math.min(p.max[k]!, q.max[k]!) - Math.max(p.min[k]!, q.min[k]!));
  const smaller = Math.min(volume(p), volume(q));
  return smaller > 0 ? Math.min(1, shared / smaller) : 0;
}

/**
 * Whether scenes show one place: every two of them overlap for the most part (half of the smaller
 * box or more inside the other). Reconstructions of one place do, also when one carries far
 * floaters; files in coordinates of their own (a splat at the origin, a scan in its map's frame)
 * do not.
 */
export function sharePlace(all: readonly Bounds[]): boolean {
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlapOf(all[i]!, all[j]!) < 0.5) return false;
  return true;
}

/**
 * Returns the stride that thins `count` points to at most `cap`.
 *
 * @param count - The points in the file, ≥ 0.
 * @param cap - The most points drawn, ≥ 1.
 * @returns 1 when count ≤ cap, else the smallest integer stride s with ceil(count / s) ≤ cap.
 */
export function strideFor(count: number, cap: number): number {
  // Formula: ceil(n / s) ≤ c ⟺ n / s ≤ c ⟺ s ≥ n / c, so the smallest integer s is ceil(n / c).
  // Exactness: when c does not divide n, n / c = k + q / c with q ≥ 1, and that excess exceeds
  // half an ulp of n / c for every n < 2^53, so the rounded quotient never lands on k; an exact
  // quotient is exact in floating point. Counts up to 2^31 are therefore exact.
  const c = Math.floor(cap);
  if (!(c >= 1)) throw new RangeError(`cap must be at least 1, got ${cap}`);
  if (!(count >= 0)) throw new RangeError(`count must be at least 0, got ${count}`);
  return count <= c ? 1 : Math.ceil(count / c);
}

/**
 * Thins a cloud by taking every stride-th point in the file's order.
 *
 * @param positions - xyz triples, length 3n.
 * @param colors - rgb triples of the same n, or undefined.
 * @param cap - The most points kept.
 * @returns The kept positions and colours (new arrays; the input untouched when nothing is
 *   dropped, returned as is).
 */
export function decimate(
  positions: Float32Array,
  colors: Float32Array | undefined,
  cap: number,
): { positions: Float32Array; colors?: Float32Array } {
  if (positions.length % 3 !== 0) throw new RangeError(`positions length ${positions.length} is not a multiple of 3`);
  if (colors && colors.length !== positions.length)
    throw new RangeError(`colors length ${colors.length} differs from positions length ${positions.length}`);

  // 1. strideFor(n, cap); copy every stride-th triple. Kept indices 0, s, 2s, …, (m − 1)s with
  //    m = ceil(n / s) ≤ cap: the first point kept, every gap exactly s, the tail after the last
  //    kept point shorter than s. One allocation per output array.
  const n = positions.length / 3;
  const s = strideFor(n, cap);
  if (s === 1) return colors ? { positions, colors } : { positions };
  const m = Math.ceil(n / s);
  const outP = new Float32Array(m * 3);
  const outC = colors ? new Float32Array(m * 3) : undefined;
  for (let i = 0, src = 0; i < m; i++, src += s * 3) {
    const dst = i * 3;
    outP[dst] = positions[src];
    outP[dst + 1] = positions[src + 1];
    outP[dst + 2] = positions[src + 2];
    if (outC && colors) {
      outC[dst] = colors[src];
      outC[dst + 1] = colors[src + 1];
      outC[dst + 2] = colors[src + 2];
    }
  }
  return outC ? { positions: outP, colors: outC } : { positions: outP };
}

/**
 * Returns the point size, in scene units, that makes a cloud read as a surface.
 *
 * @param radius - The cloud's bounding-sphere radius, ≥ 0.
 * @param count - The points drawn, ≥ 1.
 * @returns A size that grows with the radius and shrinks with the count (proportional to
 *   radius / cbrt(count)), never 0: a radius of 0 gives 0.01.
 */
export function pointSize(radius: number, count: number): number {
  // Formula: size = K · radius / ∛count, K = 0.3.
  // Reference: develop-hub's pointcloud renderer (outputs/rich-content/proto/renderers/
  // pointcloud.js:45) draws size = 0.003 · radius, with no count term; K = 0.3 gives exactly that
  // at a million points (∛10⁶ = 100). The cube root: n points filling a ball of radius r are
  // spaced ~ r / ∛n apart, so a size proportional to the spacing keeps neighbours touching.
  // Strictly increasing in radius and strictly decreasing in count for radius > 0.
  // WARNING: radius 0 (a single-point cloud, framed from a distance of 1) is a separate case:
  // 0.01 is 1% of that distance. It is not the limit of the formula, so monotonicity in radius
  // holds on radius > 0 only. A product that underflows to 0 takes the same 0.01.
  const K = 0.3;
  if (!(radius > 0)) return 0.01;
  const size = (K * radius) / Math.cbrt(Math.max(count, 1));
  return size > 0 ? size : 0.01;
}

/**
 * Moves a viewpoint between the file's coordinates and a scene centred on `offset`.
 *
 * Clouds are drawn centred (their centre moved to the origin) for precision; a viewpoint file
 * stays in the file's coordinates, so it still fits when the cloud is drawn another way.
 *
 * @param v - The viewpoint.
 * @param offset - The centre that was subtracted from every point.
 * @param direction - `toScene` subtracts the offset, `toFile` adds it back.
 */
export function moveViewpoint(v: Viewpoint, offset: Vec3, direction: 'toScene' | 'toFile'): Viewpoint {
  const sign = direction === 'toScene' ? -1 : 1;
  const shift = (p: Vec3): Vec3 => [p[0] + sign * offset[0], p[1] + sign * offset[1], p[2] + sign * offset[2]];
  return { ...v, position: shift(v.position), target: shift(v.target) };
}

/**
 * Reads the contents of a viewpoint file.
 *
 * @param value - The file's JSON.
 * @param up - The viewer's own up direction, taken when the file names none, as a hand-written
 *   file may: (0, −1, 0) for a splat scene, so it is not shown upside down.
 * @returns The viewpoint; a field of view outside (0, 180) becomes 50; undefined when the
 *   position or the target is not three finite numbers.
 */
export function viewpointFromFile(value: unknown, up: Vec3): Viewpoint | undefined {
  const v = value as Partial<Record<keyof Viewpoint, unknown>> | null;
  const vec = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every((n) => Number.isFinite(n));
  if (typeof v !== 'object' || v === null || !vec(v.position) || !vec(v.target)) return undefined;
  const fov = v.fov as number;
  return {
    position: v.position,
    target: v.target,
    up: vec(v.up) ? v.up : up,
    fov: Number.isFinite(fov) && fov > 0 && fov < 180 ? fov : 50,
  };
}
