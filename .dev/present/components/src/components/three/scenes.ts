/**
 * Loads a splat scene or a point cloud into a viewer.
 *
 * Browser-only, imported by a dynamic import once a viewer goes live.
 */
import { decimate, pointSize, type Bounds, type Vec3 } from './framing';
import type { Viewer } from './viewer';

/** The largest file a viewer accepts, in bytes: 256 MB. */
const MAX_BYTES = 256 * 2 ** 20;

/** How long a splat scene waits for Spark's first sort before it is shown regardless. */
const SORT_WAIT_MS = 10_000;

/** Raised when a file is missing, too large or cannot be read; reason as FailureReason. */
export class LoadError extends Error {
  constructor(
    readonly reason: 'not-found' | 'too-large' | 'unreadable',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Raised when a load is stopped before its scene stood (its viewer was disabled or revoked
 * meanwhile): everything the load had made is freed already.
 */
export class LoadStopped extends Error {}

/** What a loaded scene tells its component. */
export interface LoadedScene {
  /** Its bounds in scene coordinates. */
  bounds: Bounds;
  /** The centre subtracted from the file's coordinates (zero for splats, drawn as in the file). */
  offset: Vec3;
  /** Frees the scene's objects (Spark's renderer and workers included). */
  dispose(): void;
}

/**
 * Loads a splat scene with Spark on the viewer's three.js.
 *
 * @param viewer - The live viewer.
 * @param url - The file's address; its extension tells the format (`.ply`, `.sog`, `.splat`,
 *   `.spz`, `.ksplat`), passed to Spark as fileType since a `.splat` has no magic bytes.
 * @param stop - Aborted when the viewer is disabled or revoked while the scene loads: the
 *   download is broken off, and what was made is freed before LoadStopped is raised. The viewer
 *   must stand until then: Spark fails without a word on a 3D surface taken from under it.
 * @throws LoadError on a missing or unreadable file, or one past the 256 MB a viewer accepts
 *   (too-large); LoadStopped when `stop` was aborted.
 */
export async function loadSplat(viewer: Viewer, url: string, stop?: AbortSignal): Promise<LoadedScene> {
  const bytes = await fetchScene(url, stop);
  const { SparkRenderer, SplatMesh } = await import('@sparkjsdev/spark');
  if (stop?.aborted) throw new LoadStopped(url);
  const scene = viewer.scene as any;
  // Spark shows nothing until its first sort is done; the scene counts as loaded once it is.
  let shown = () => {};
  const sorted = new Promise<void>((resolve) => (shown = resolve));
  const spark = new SparkRenderer({
    renderer: scene.userData.renderer,
    onDirty: () => {
      viewer.requestDraw();
      if (spark.activeSplats > 0) shown();
    },
  });
  scene.add(spark);
  const mesh = new SplatMesh({
    fileBytes: bytes,
    fileType: splatFileType(url) as any,
    fileName: fileName(url),
    onLoad: () => viewer.requestDraw(),
  });
  const dispose = () => {
    scene.remove(mesh);
    scene.remove(spark);
    mesh.dispose();
    spark.dispose();
  };
  try {
    await mesh.initialized;
  } catch (error) {
    dispose();
    if (stop?.aborted) throw new LoadStopped(url);
    throw new LoadError('unreadable', `${url}: ${(error as Error).message}`);
  }
  if (stop?.aborted) {
    dispose();
    throw new LoadStopped(url);
  }
  const box = mesh.getBoundingBox(true);
  if (box.isEmpty()) {
    dispose();
    throw new LoadError('unreadable', `${url}: no splats`);
  }
  scene.add(mesh);
  const bounds: Bounds = { min: box.min.toArray(), max: box.max.toArray() };
  // Any view of the whole scene starts the sort; the component then sets its own view.
  viewer.frame(bounds);
  const stopped = new Promise<void>((resolve) => stop?.addEventListener('abort', () => resolve(), { once: true }));
  await Promise.race([sorted, stopped, new Promise((r) => setTimeout(r, SORT_WAIT_MS))]);
  if (stop?.aborted) {
    dispose();
    throw new LoadStopped(url);
  }
  return {
    bounds,
    offset: [0, 0, 0],
    dispose,
  };
}

/** Options of a point cloud, from the call. */
export interface CloudOptions {
  /** The most points drawn. */
  points: number;
  /** Point size in screen pixels (no size attenuation); pointSize in scene units when absent. */
  size?: number;
  /** The colour of points the file leaves uncoloured, a CSS colour. */
  color: string;
}

/**
 * Loads a PCD or PLY point cloud with three.js's own readers, centred, thinned and sized.
 *
 * @param viewer - The live viewer.
 * @param url - The file's address; `.pcd` or `.ply` by extension.
 * @param options - The cap, the size and the fallback colour.
 * @param stop - Aborted when the viewer is disabled or revoked while the cloud loads: the
 *   download is broken off and LoadStopped is raised.
 * @throws LoadError on a missing or unreadable file, or one past the 256 MB budget (too-large);
 *   LoadStopped when `stop` was aborted.
 */
export async function loadPointCloud(
  viewer: Viewer,
  url: string,
  options: CloudOptions,
  stop?: AbortSignal,
): Promise<LoadedScene & { drawn: number }> {
  const bytes = await fetchScene(url, stop);
  const THREE = await import('three');
  if (stop?.aborted) throw new LoadStopped(url);
  const ext = extensionOf(url);
  let geometry: any;
  try {
    if (ext === 'pcd') {
      const { PCDLoader } = await import('three/examples/jsm/loaders/PCDLoader.js');
      geometry = new PCDLoader().parse(bytes.buffer as ArrayBuffer).geometry;
    } else {
      const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
      geometry = new PLYLoader().parse(bytes.buffer as ArrayBuffer);
    }
  } catch (error) {
    throw new LoadError('unreadable', `${url}: ${(error as Error).message}`);
  }
  // PLYLoader gives an empty geometry for text that is not a cloud rather than throwing.
  const read = geometry?.getAttribute?.('position');
  if (!read || read.count === 0) {
    geometry?.dispose?.();
    throw new LoadError('unreadable', `${url}: no points`);
  }
  const colorAttribute = geometry.getAttribute('color');
  const kept = decimate(
    toFloat32(read.array, read.count),
    colorAttribute ? colorsOf(colorAttribute) : undefined,
    options.points,
  );
  geometry.dispose();

  // Drawn centred, for float precision far from the origin; the offset takes viewpoints back
  // to the file's coordinates.
  const positions = kept.positions;
  const { min, max } = boundsOf(positions);
  const offset: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] -= offset[0];
    positions[i + 1] -= offset[1];
    positions[i + 2] -= offset[2];
  }
  const drawn = positions.length / 3;
  const half: Vec3 = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];

  const cloud = new THREE.BufferGeometry();
  cloud.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (kept.colors) cloud.setAttribute('color', new THREE.BufferAttribute(kept.colors, 3));
  const material = new THREE.PointsMaterial({
    size: options.size ?? pointSize(Math.hypot(...half), drawn),
    sizeAttenuation: options.size === undefined,
    vertexColors: !!kept.colors,
    color: kept.colors ? 0xffffff : new THREE.Color(options.color),
  });
  const points = new THREE.Points(cloud, material);
  const scene = viewer.scene as any;
  scene.add(points);
  viewer.requestDraw();
  return {
    bounds: { min: [-half[0], -half[1], -half[2]], max: half },
    offset,
    drawn,
    dispose() {
      scene.remove(points);
      cloud.dispose();
      material.dispose();
    },
  };
}

/**
 * Fetches a scene's bytes, refusing a file past MAX_BYTES before its body is read when the
 * server tells its size.
 *
 * @throws LoadError not-found on a 404, too-large past MAX_BYTES, unreadable otherwise;
 *   LoadStopped when `stop` was aborted, the download broken off.
 */
async function fetchScene(url: string, stop?: AbortSignal): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, stop ? { signal: stop } : undefined);
  } catch (error) {
    if (stop?.aborted) throw new LoadStopped(url);
    throw new LoadError('not-found', `${url}: ${(error as Error).message}`);
  }
  if (response.status === 404) throw new LoadError('not-found', url);
  if (!response.ok) throw new LoadError('unreadable', `${url}: ${response.status}`);
  const told = Number(response.headers.get('content-length'));
  if (told > MAX_BYTES) {
    void response.body?.cancel();
    throw new LoadError('too-large', url);
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (stop?.aborted) throw new LoadStopped(url);
    throw error;
  }
  if (stop?.aborted) throw new LoadStopped(url);
  if (bytes.byteLength > MAX_BYTES) throw new LoadError('too-large', url);
  return bytes;
}

/** A path's extension, lower case, without the query. */
function extensionOf(url: string): string {
  const name = fileName(url);
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** A path's last segment, without the query. */
function fileName(url: string): string {
  const path = url.split(/[?#]/)[0];
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Spark's file type for a scene's extension: a `.splat` has no magic bytes to tell it by. */
function splatFileType(url: string): string | undefined {
  const ext = extensionOf(url);
  if (ext === 'sog') return 'pcsogszip';
  return ['ply', 'splat', 'spz', 'ksplat'].includes(ext) ? ext : undefined;
}

/**
 * A colour attribute's channels as floats from 0 to 1: a file that stores a channel in a byte
 * (PLY's `uchar red`) gives an attribute of whole numbers marked normalized, read back divided by
 * the type's largest value (the attribute's own getX, getY and getZ).
 */
function colorsOf(attribute: { array: ArrayLike<number>; count: number; normalized: boolean; getX(i: number): number; getY(i: number): number; getZ(i: number): number }): Float32Array {
  if (!attribute.normalized) return toFloat32(attribute.array, attribute.count);
  const colors = new Float32Array(attribute.count * 3);
  for (let i = 0; i < attribute.count; i++) {
    colors[i * 3] = attribute.getX(i);
    colors[i * 3 + 1] = attribute.getY(i);
    colors[i * 3 + 2] = attribute.getZ(i);
  }
  return colors;
}

/** A loader's attribute array as float32, for decimate. */
function toFloat32(array: ArrayLike<number>, count: number): Float32Array {
  return array instanceof Float32Array && array.length === count * 3 ? array : Float32Array.from({ length: count * 3 }, (_, i) => array[i]);
}

/** The axis-aligned box of xyz triples. */
function boundsOf(positions: Float32Array): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const x = positions[i + k];
      if (x < min[k]) min[k] = x;
      if (x > max[k]) max[k] = x;
    }
  }
  return { min, max };
}
