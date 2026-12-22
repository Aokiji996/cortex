// CC-15: the arithmetic of the 3D viewers.
import { describe, expect, test } from 'vitest';
import { decimate, frameBounds, moveViewpoint, overlapOf, pointSize, sharePlace, strideFor, unionBounds, viewpointFromFile, type Bounds, type Viewpoint } from '../../src/components/three/framing';

type V = [number, number, number];
const sub = (a: readonly number[], b: readonly number[]): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

// Projects a point through a perspective camera at a viewpoint into normalised device coordinates.
function ndc(v: Viewpoint, aspect: number, p: readonly number[]): [number, number, number] {
  const f = norm(sub(v.target, v.position));
  const r = norm(cross(f, [...v.up] as V));
  const u = cross(r, f);
  const d = sub(p, v.position);
  const z = dot(d, f);
  const t = Math.tan((v.fov * Math.PI) / 360);
  return [dot(d, r) / (z * t * aspect), dot(d, u) / (z * t), z];
}

function corners(b: Bounds): V[] {
  const out: V[] = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z]);
  return out;
}

describe('CC-15 framing the whole scene', () => {
  const boxes: Bounds[] = [
    { min: [-1, -1, -1], max: [1, 1, 1] },
    { min: [9, 19, 29], max: [11, 21, 31] },
    { min: [0, 0, 0], max: [10, 1, 0.1] },
    { min: [-5, 0, -5], max: [5, 0, 5] },
  ];
  for (const b of boxes)
    for (const [fov, aspect] of [[50, 16 / 9], [20, 1], [90, 0.5], [50, 3]] as const)
      test(`CC-15/9 every corner of ${JSON.stringify(b)} is inside the view at fov ${fov}, aspect ${aspect.toFixed(2)}`, () => {
        const v = frameBounds(b, fov, aspect);
        expect(v.fov).toBe(fov);
        for (const c of corners(b)) {
          const [x, y, z] = ndc(v, aspect, c);
          expect(z, 'in front of the camera').toBeGreaterThan(0);
          expect(Math.abs(x), `x of ${c}`).toBeLessThan(1);
          expect(Math.abs(y), `y of ${c}`).toBeLessThan(1);
        }
      });

  test('CC-15/9 a splat scene, y pointing down, is framed with that up', () => {
    const b: Bounds = { min: [-1, -1, -1], max: [1, 1, 1] };
    const v = frameBounds(b, 50, 16 / 9, [0, -1, 0]);
    expect(v.up).toEqual([0, -1, 0]);
    for (const c of corners(b)) {
      const [x, y, z] = ndc(v, 16 / 9, c);
      expect(z).toBeGreaterThan(0);
      expect(Math.abs(x)).toBeLessThan(1);
      expect(Math.abs(y)).toBeLessThan(1);
    }
  });

  test('CC-15/19 a scene of zero size is looked at from a distance of 1', () => {
    const v = frameBounds({ min: [2, 2, 2], max: [2, 2, 2] }, 50, 1);
    expect(v.target).toEqual([2, 2, 2]);
    expect(Math.hypot(...sub(v.position, v.target))).toBeCloseTo(1, 6);
  });
});

describe('CC-15 points thinned to the cap', () => {
  test('CC-15/10 the stride', () => {
    expect(strideFor(5000, 2_000_000)).toBe(1);
    expect(strideFor(10_000, 10_000)).toBe(1);
    expect(strideFor(50_000, 10_000)).toBe(5);
    expect(strideFor(50_001, 10_000)).toBe(6);
    expect(Math.ceil(9_050_000 / strideFor(9_050_000, 2_000_000))).toBeLessThanOrEqual(2_000_000);
  });

  test('CC-15/10 at most the cap remains, spread evenly, the first point kept', () => {
    const n = 50_000;
    const positions = new Float32Array(n * 3).map((_, i) => Math.floor(i / 3));
    const colors = new Float32Array(n * 3).fill(0.5);
    const r = decimate(positions, colors, 10_000);
    const kept = r.positions.length / 3;
    expect(kept).toBeLessThanOrEqual(10_000);
    expect(kept).toBeGreaterThan(9_000);
    expect(r.colors?.length).toBe(r.positions.length);
    expect(r.positions[0]).toBe(0);
    const order = Array.from({ length: kept }, (_, i) => r.positions[i * 3]);
    const gaps = order.slice(1).map((x, i) => x - order[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(5);
  });

  test('CC-15/10 a cloud at or below the cap is kept whole', () => {
    const positions = new Float32Array([1, 2, 3, 4, 5, 6]);
    expect(decimate(positions, undefined, 2).positions).toBe(positions);
  });
});

describe('CC-15 point size and coordinates', () => {
  test('CC-15/14 point size grows with the extent and shrinks with the count, never 0', () => {
    expect(pointSize(10, 1000)).toBeGreaterThan(pointSize(1, 1000));
    expect(pointSize(1, 1000)).toBeGreaterThan(pointSize(1, 1_000_000));
    expect(pointSize(0, 1000)).toBe(0.01);
  });

  test('CC-15/15 a viewpoint goes to the centred scene and back unchanged', () => {
    const v: Viewpoint = { position: [10, 23, 36], target: [10, 20, 30], up: [0, 1, 0], fov: 50 };
    const s = moveViewpoint(v, [10, 20, 30], 'toScene');
    expect(s.target).toEqual([0, 0, 0]);
    expect(s.position).toEqual([0, 3, 6]);
    expect(moveViewpoint(s, [10, 20, 30], 'toFile')).toEqual(v);
  });
});

describe('a viewpoint file', () => {
  test('a file without an up direction takes the viewer\'s, so a splat scene is not shown upside down', () => {
    const file = { position: [0, 0, 5], target: [0, 0, 0], fov: 40 };
    expect(viewpointFromFile(file, [0, -1, 0])).toEqual({ position: [0, 0, 5], target: [0, 0, 0], up: [0, -1, 0], fov: 40 });
    expect(viewpointFromFile(file, [0, 1, 0])?.up).toEqual([0, 1, 0]);
  });

  test('a file\'s own up direction and field of view are kept', () => {
    const file = { position: [1, 2, 3], target: [0, 0, 0], up: [0, 0, 1], fov: 60 };
    expect(viewpointFromFile(file, [0, -1, 0])).toEqual(file);
  });

  test('a file of the wrong shape is no viewpoint; a bad field of view becomes 50', () => {
    expect(viewpointFromFile({ position: [0, 0], target: [0, 0, 0] }, [0, 1, 0])).toBeUndefined();
    expect(viewpointFromFile('<html>', [0, 1, 0])).toBeUndefined();
    expect(viewpointFromFile({ position: [0, 0, 1], target: [0, 0, 0], fov: 400 }, [0, 1, 0])?.fov).toBe(50);
  });
});

describe('whether the scenes of a comparison show one place', () => {
  const box = (min: V, max: V): Bounds => ({ min, max });
  test('two copies of one scene, and a scene inside a larger one, share the place', () => {
    const a = box([-1, -1, -1], [1, 1, 1]);
    expect(overlapOf(a, a)).toBe(1);
    expect(sharePlace([a, a])).toBe(true);
    // the same place with floaters far out: the smaller lies inside the larger
    expect(sharePlace([a, box([-40, -40, -40], [40, 40, 40]), box([-0.8, -1, -0.9], [1.1, 0.9, 1])])).toBe(true);
  });
  test('scenes in coordinates of their own do not: one pair apart is enough', () => {
    const a = box([-1, -1, -1], [1, 1, 1]);
    expect(overlapOf(a, box([5, 5, 5], [7, 7, 7]))).toBe(0);
    expect(sharePlace([a, a, box([5, 5, 5], [7, 7, 7])])).toBe(false);
    // half shifted: a quarter of the smaller overlaps
    expect(overlapOf(a, box([0, 0, -1], [2, 2, 1]))).toBeCloseTo(0.25);
    expect(sharePlace([a, box([0, 0, -1], [2, 2, 1])])).toBe(false);
  });
  test('a flat scan has a volume to compare, and the union holds all', () => {
    const floor = box([-1, 0, -1], [1, 0, 1]);
    expect(overlapOf(floor, box([-1, -0.5, -1], [1, 0.5, 1]))).toBe(1);
    expect(unionBounds([floor, box([3, -2, 0], [4, 1, 5])])).toEqual({ min: [-1, -2, -1], max: [4, 1, 5] });
  });
});
