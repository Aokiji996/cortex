/**
 * The scenes of a comparison, drawn together: one three.js renderer and one canvas over the
 * comparison, each scene drawn into the box of its cell (a viewport and a scissor of the one
 * canvas). So a comparison of any number of scenes takes one of the browser's few 3D surfaces
 * (Chrome keeps 16), never one a scene. Each cell has a camera of its own, framed on what it is to
 * show (start):
 *
 * - Scenes of one place (their boxes overlap for the most part, framing.ts `sharePlace`): every
 *   camera is framed on the union of their boxes, in the files' shared coordinates, so the
 *   scenes line up and the cameras are one.
 * - Scenes in coordinates of their own: each camera looks at its own scene's centre from a
 *   distance that fits that scene's size.
 *
 * Linked, a drag, a wheel or a pan in one cell moves every camera alike relative to its framing:
 * the same turn about its own centre, the same zoom as a share of its start distance, the same
 * pan as a share of its scene's size. Free (`link=false`), each moves alone, framed on its own.
 *
 * Browser-only; three.js is imported inside createGroup. Like a single viewer it draws only when
 * something changes, and frees its 3D surface when torn down.
 */
import { frameBounds, sharePlace, unionBounds, type Bounds, type Vec3, type Viewpoint } from './framing';
import { takeSwipes, turnBy, zoomBy } from './swipe';
import { No3DError, type Viewer } from './viewer';

/** What the group needs from its host. */
export interface GroupOptions {
  /** The zoom of the surroundings (Host.scale): the drawing buffer follows it. */
  scale(): number;
  /** The cameras move together. */
  linked: boolean;
  /** The up direction the start view is framed with (the first scene's). */
  up: Vec3;
  /** Called after each frame drawn. */
  onDraw?(): void;
}

/** The scenes of a comparison, live. */
export interface Group {
  readonly canvas: HTMLCanvasElement;
  /** A viewer for the loaders (loadSplat, loadPointCloud) to load cell `i`'s scene into. */
  viewer(i: number): Viewer;
  /** Places a loaded point cloud in its file's coordinates (the loader centres it), and answers its bounds there. */
  placeCloud(i: number, bounds: Bounds, offset: Vec3): Bounds;
  /**
   * Sets the start view: linked scenes of one place framed on the union of their bounds, any
   * other each on its own. Answers which held, also on the canvas as `data-pp-framing`.
   */
  start(bounds: (Bounds | undefined)[]): 'shared' | 'own';
  /** Back to the start view. */
  reset(): void;
  /** Zooms every scene about its target: above 1 closer, below 1 farther. */
  zoom(by: number): void;
  requestDraw(): void;
  dispose(): void;
}

/**
 * Makes the group.
 *
 * @param frame - The element the canvas lies over (the comparison's frame, which does not scroll).
 * @param cells - Each scene's cell, in order; a cell drawn nowhere (hidden, scrolled away) is skipped.
 * @param watched - Elements whose scrolling moves the cells (the grid's scroller).
 * @throws No3DError when no WebGL2 context can be made.
 */
export async function createGroup(frame: HTMLElement, cells: HTMLElement[], watched: HTMLElement[], options: GroupOptions): Promise<Group> {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');

  const canvas = document.createElement('canvas');
  const attributes = { alpha: true, antialias: false, preserveDrawingBuffer: true };
  const context = canvas.getContext('webgl2', attributes);
  if (!context) throw new No3DError('no WebGL2 context');
  const renderer = new THREE.WebGLRenderer({ canvas, context, ...attributes });
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  canvas.dataset.ppGroup = '';
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', display: 'block' });
  frame.appendChild(canvas);

  const scenes = cells.map(() => {
    const scene = new THREE.Scene();
    // Spark draws with the group's renderer; the scene carries it to the loader.
    scene.userData.renderer = renderer;
    return scene;
  });
  const cameras = cells.map(() => new THREE.PerspectiveCamera(50, 1, 0.01, 1000));
  const cameraOf = (i: number) => cameras[i]!;
  // Each camera's field of view across the narrower side of a cell: a view is framed as for a
  // square, and a cell taller than wide widens its vertical field so its width still holds the
  // same angle. So one camera shows every scene whole in cells of any shape, and a cell that
  // changes shape (shown alone, or enlarged) keeps what it shows.
  const fovs = cameras.map(() => 50);
  const fovFor = (k: number, aspect: number) =>
    aspect >= 1 ? fovs[k]! : (360 / Math.PI) * Math.atan(Math.tan((fovs[k]! * Math.PI) / 360) / aspect);
  const targets = cameras.map(() => new THREE.Vector3());
  const controls = cells.map((cell, i) => {
    const c = new OrbitControls(cameraOf(i), cell);
    c.enableDamping = false;
    c.target = targets[i]!;
    return c;
  });
  const swipes = controls.map((c, i) => takeSwipes(cells[i]!, (dx, dy) => turnBy(c, cells[i]!.clientHeight, dx, dy)));
  // What each camera was framed on: the centre and the size of what it shows, and its start distance.
  let frames: { centre: InstanceType<typeof THREE.Vector3>; size: number; distance: number }[] = [];
  let following = false;
  /** Moves every other camera as camera k moved, relative to each one's framing. */
  const follow = (k: number) => {
    if (!options.linked || following || frames.length !== cameras.length) return;
    const own = frames[k]!;
    const camera = cameras[k]!;
    const offset = camera.position.clone().sub(targets[k]!);
    const zoom = offset.length() / own.distance;
    const direction = offset.normalize();
    const pan = targets[k]!.clone().sub(own.centre).divideScalar(own.size);
    following = true;
    try {
      cameras.forEach((other, j) => {
        if (j === k) return;
        const f = frames[j]!;
        targets[j]!.copy(f.centre).addScaledVector(pan, f.size);
        other.position.copy(targets[j]!).addScaledVector(direction, zoom * f.distance);
        other.up.copy(camera.up);
        fovs[j] = fovs[k]!;
        other.lookAt(targets[j]!);
        controls[j]!.update();
      });
    } finally {
      following = false;
    }
  };

  let pending = false;
  let fence: WebGLSync | null = null;
  let disposed = false;
  let width = 0;
  let height = 0;
  let ratio = 0;
  const fit = () => {
    const w = frame.clientWidth;
    const h = frame.clientHeight;
    const r = devicePixelRatio * options.scale();
    if (!w || !h || (w === width && h === height && r === ratio)) return;
    width = w;
    height = h;
    ratio = r;
    renderer.setPixelRatio(r);
    renderer.setSize(w, h, false);
  };
  const gpuIdle = () => {
    if (!fence) return true;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
    gl.deleteSync(fence);
    fence = null;
    return true;
  };
  // Until every scene is loaded, one whose cell cannot be seen (another item stands alone, or it is
  // scrolled away) is drawn too, into a single pixel wiped at once: a splat counts as loaded only once
  // it was drawn, and the start view of all waits for it.
  let started = false;
  const unseen = (i: number) => {
    if (started) return;
    renderer.setViewport(0, 0, 1, 1);
    renderer.setScissor(0, 0, 1, 1);
    renderer.render(scenes[i]!, cameraOf(i));
    renderer.clear();
  };
  const draw = () => {
    if (disposed) return;
    if (!gpuIdle()) {
      requestAnimationFrame(draw);
      return;
    }
    pending = false;
    fit();
    const box = canvas.getBoundingClientRect();
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    cells.forEach((cell, i) => {
      const r = cell.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return unseen(i);
      // Layout pixels, the canvas's origin at its lower left.
      const x = r.left - box.left;
      const y = box.height - (r.bottom - box.top);
      const sx = Math.max(0, x);
      const sy = Math.max(0, y);
      const sw = Math.min(box.width, x + r.width) - sx;
      const sh = Math.min(box.height, y + r.height) - sy;
      if (sw < 1 || sh < 1) return unseen(i);
      renderer.setViewport(x, y, r.width, r.height);
      renderer.setScissor(sx, sy, sw, sh);
      const camera = cameraOf(i);
      camera.aspect = r.width / r.height;
      camera.fov = fovFor(cameras.indexOf(camera), camera.aspect);
      camera.updateProjectionMatrix();
      renderer.render(scenes[i]!, camera);
    });
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    options.onDraw?.();
  };
  const requestDraw = () => {
    if (pending || disposed) return;
    pending = true;
    requestAnimationFrame(draw);
  };
  const changed = controls.map((_, k) => () => {
    follow(k);
    requestDraw();
  });
  controls.forEach((c, k) => c.addEventListener('change', changed[k]!));
  const resize = new ResizeObserver(requestDraw);
  resize.observe(frame);
  for (const cell of cells) resize.observe(cell);
  for (const w of watched) w.addEventListener('scroll', requestDraw, { passive: true });
  fit();

  const Y = new THREE.Vector3(0, 1, 0);
  const setViewpoint = (camera: InstanceType<typeof THREE.PerspectiveCamera>, v: Viewpoint) => {
    camera.up.set(v.up[0], v.up[1], v.up[2]);
    const k = cameras.indexOf(camera);
    fovs[k] = v.fov;
    camera.fov = fovFor(k, camera.aspect);
    camera.position.set(v.position[0], v.position[1], v.position[2]);
    targets[k]!.set(v.target[0], v.target[1], v.target[2]);
    const distance = Math.max(camera.position.distanceTo(targets[k]!), 1e-6);
    camera.near = distance / 1000;
    camera.far = distance * 1000;
    camera.updateProjectionMatrix();
    // OrbitControls fixes its orbit axis from camera.up when made; a new up turns it too.
    for (const c of controls) {
      if (c.object !== camera) continue;
      const q = c as unknown as { _quat: InstanceType<typeof THREE.Quaternion>; _quatInverse: InstanceType<typeof THREE.Quaternion> };
      q._quat.setFromUnitVectors(camera.up, Y);
      q._quatInverse.copy(q._quat).invert();
      c.update();
    }
    requestDraw();
  };
  const viewpointOf = (camera: InstanceType<typeof THREE.PerspectiveCamera>): Viewpoint => ({
    position: camera.position.toArray() as Vec3,
    target: targets[cameras.indexOf(camera)]!.toArray() as Vec3,
    up: camera.up.toArray() as Vec3,
    fov: fovs[cameras.indexOf(camera)]!,
  });
  let starts: Viewpoint[] = [];

  return {
    canvas,
    viewer(i) {
      const camera = cameraOf(i);
      return {
        canvas,
        scene: scenes[i],
        requestDraw,
        frame(bounds: Bounds) {
          setViewpoint(camera, frameBounds(bounds, fovs[cameras.indexOf(camera)]!, 1, [camera.up.x, camera.up.y, camera.up.z]));
        },
        getViewpoint: () => viewpointOf(camera),
        setViewpoint: (v: Viewpoint) => setViewpoint(camera, v),
        zoom: (by: number) => zoomBy(controls[i]!, by),
        // The group frees everything at once.
        dispose() {},
      };
    },
    placeCloud(i, bounds, offset) {
      for (const child of scenes[i]!.children) if ((child as { isPoints?: boolean }).isPoints) child.position.set(offset[0], offset[1], offset[2]);
      requestDraw();
      return { min: bounds.min.map((v, k) => v + offset[k]!) as Vec3, max: bounds.max.map((v, k) => v + offset[k]!) as Vec3 };
    },
    start(bounds) {
      started = true;
      const known = bounds.filter((b): b is Bounds => !!b);
      const unit: Bounds = { min: [-1, -1, -1], max: [1, 1, 1] };
      const union = known.length ? unionBounds(known) : unit;
      const framing = options.linked && sharePlace(known) ? 'shared' : 'own';
      const framed = cameras.map((_, k) => (framing === 'shared' ? union : bounds[k] ?? union));
      starts = framed.map((b, k) => frameBounds(b, fovs[k]!, 1, options.up));
      frames = framed.map((b, k) => {
        const v = starts[k]!;
        const centre = new THREE.Vector3(...v.target);
        const size = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2 || 1;
        return { centre, size, distance: Math.max(centre.distanceTo(new THREE.Vector3(...v.position)), 1e-6) };
      });
      cameras.forEach((camera, k) => setViewpoint(camera, starts[k]!));
      canvas.dataset.ppFraming = framing;
      return framing;
    },
    reset() {
      cameras.forEach((camera, k) => starts[k] && setViewpoint(camera, starts[k]!));
    },
    zoom(by) {
      // Linked, the others follow the first.
      for (const c of options.linked ? controls.slice(0, 1) : controls) zoomBy(c, by);
    },
    requestDraw,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of swipes) stop();
      resize.disconnect();
      for (const w of watched) w.removeEventListener('scroll', requestDraw);
      for (const c of controls) {
        c.removeEventListener('change', changed[controls.indexOf(c)]!);
        c.dispose();
      }
      for (const scene of scenes) {
        scene.traverse((o: any) => {
          o.geometry?.dispose?.();
          const materials = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
          for (const m of materials) m.dispose();
        });
      }
      if (fence) gl.deleteSync(fence);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
