/**
 * One live 3D view: a three.js renderer that draws only when something changes and frees its
 * 3D surface when torn down.
 *
 * Browser-only. three.js is imported inside createViewer, so nothing heavy loads before a viewer
 * goes live. Carried from develop-hub's view3d renderer, with the teardown and the pixel ratio
 * a React host needs.
 */
import { frameBounds, type Bounds, type Viewpoint } from './framing';
import { takeSwipes, turnBy, zoomBy } from './swipe';

/** Raised when the browser cannot make a 3D surface. */
export class No3DError extends Error {}

/** What a viewer needs from its host. */
export interface ViewerOptions {
  /** The zoom of the viewer's surroundings (Host.scale): the drawing buffer follows it. */
  scale(): number;
  /** Called after each frame drawn. */
  onDraw?(): void;
}

/** One live 3D view inside a container element. */
export interface Viewer {
  /** The canvas, a child of the container. */
  readonly canvas: HTMLCanvasElement;
  /** The three.js scene objects are added to (typed loosely: three loads late). */
  readonly scene: unknown;
  /** Asks for one frame; several asks before the next animation frame draw once. */
  requestDraw(): void;
  /** Frames the whole of bounds (in scene coordinates) and draws. */
  frame(bounds: Bounds): void;
  /** The current viewpoint, in scene coordinates. */
  getViewpoint(): Viewpoint;
  /** Moves the camera to a viewpoint in scene coordinates and draws. */
  setViewpoint(v: Viewpoint): void;
  /** Zooms about the target: above 1 closer, below 1 farther. */
  zoom(by: number): void;
  /**
   * Disposes the controls, the scene's geometries and materials and the renderer, calls
   * forceContextLoss so the browser's surface slot is free at once, and removes the canvas.
   */
  dispose(): void;
}

/**
 * Makes a viewer filling `container`.
 *
 * @param container - The element the canvas goes into; its size is followed by a ResizeObserver.
 * @param options - The host's zoom and the draw callback.
 * @throws No3DError when no WebGL2 context can be made.
 */
export async function createViewer(container: HTMLElement, options: ViewerOptions): Promise<Viewer> {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');

  const canvas = document.createElement('canvas');
  // The still step reads the canvas, so the drawing buffer is kept after each frame. The canvas
  // is transparent: the drawing area's background, which follows the theme, shows through.
  const attributes = { alpha: true, antialias: false, preserveDrawingBuffer: true };
  const context = canvas.getContext('webgl2', attributes);
  if (!context) throw new No3DError('no WebGL2 context');
  const renderer = new THREE.WebGLRenderer({ canvas, context, ...attributes });
  renderer.setClearColor(0x000000, 0);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  // Spark draws with the viewer's renderer; the scene carries it to the loader.
  scene.userData.renderer = renderer;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
  // A viewer takes no keys (listenToKeyEvents is never called): the arrows stay the deck's.
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false;
  const swipes = takeSwipes(container, (dx, dy) => turnBy(controls, container.clientHeight, dx, dy));

  // The buffer follows the layout size times the deck's zoom, so it matches what is shown.
  let width = 0;
  let height = 0;
  let ratio = 0;
  const fit = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    const r = devicePixelRatio * options.scale();
    if (!w || !h || (w === width && h === height && r === ratio)) return;
    width = w;
    height = h;
    ratio = r;
    renderer.setPixelRatio(r);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  // One frame per change, never a loop: asks coalesce on the next animation frame, and a draw
  // waits until the GPU has run the previous one, so a slow GPU is never queued up.
  let pending = false;
  let fence: WebGLSync | null = null;
  let disposed = false;
  const gpuIdle = () => {
    if (!fence) return true;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
    gl.deleteSync(fence);
    fence = null;
    return true;
  };
  const draw = () => {
    if (disposed) return;
    if (!gpuIdle()) {
      requestAnimationFrame(draw);
      return;
    }
    pending = false;
    fit();
    renderer.render(scene, camera);
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    options.onDraw?.();
  };
  const requestDraw = () => {
    if (pending || disposed) return;
    pending = true;
    requestAnimationFrame(draw);
  };
  controls.addEventListener('change', requestDraw);
  const resize = new ResizeObserver(() => {
    fit();
    requestDraw();
  });
  resize.observe(container);
  fit();

  const Y = new THREE.Vector3(0, 1, 0);
  const setViewpoint = (v: Viewpoint) => {
    camera.up.set(v.up[0], v.up[1], v.up[2]);
    // OrbitControls fixes its orbit axis from camera.up when made; a new up turns it too.
    const c = controls as unknown as { _quat: InstanceType<typeof THREE.Quaternion>; _quatInverse: InstanceType<typeof THREE.Quaternion> };
    c._quat.setFromUnitVectors(camera.up, Y);
    c._quatInverse.copy(c._quat).invert();
    camera.fov = v.fov;
    camera.position.set(v.position[0], v.position[1], v.position[2]);
    controls.target.set(v.target[0], v.target[1], v.target[2]);
    // Near and far follow the distance, so a small scene and a large one both draw sharp.
    const distance = Math.max(camera.position.distanceTo(controls.target), 1e-6);
    camera.near = distance / 1000;
    camera.far = distance * 1000;
    camera.updateProjectionMatrix();
    controls.update();
    requestDraw();
  };

  return {
    canvas,
    scene,
    requestDraw,
    frame(bounds: Bounds) {
      fit();
      setViewpoint(frameBounds(bounds, camera.fov, camera.aspect, [camera.up.x, camera.up.y, camera.up.z]));
    },
    getViewpoint() {
      return {
        position: camera.position.toArray() as [number, number, number],
        target: controls.target.toArray() as [number, number, number],
        up: camera.up.toArray() as [number, number, number],
        fov: camera.fov,
      };
    },
    setViewpoint,
    zoom: (by) => zoomBy(controls, by),
    dispose() {
      if (disposed) return;
      disposed = true;
      swipes();
      resize.disconnect();
      controls.removeEventListener('change', requestDraw);
      controls.dispose();
      scene.traverse((o: any) => {
        o.geometry?.dispose?.();
        const materials = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of materials) m.dispose();
      });
      if (fence) gl.deleteSync(fence);
      renderer.dispose();
      // Frees the browser's surface slot at once, not when the canvas is collected.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
