/**
 * The live half both 3D viewers share: make the viewer, load the scene, start from the
 * viewpoint file or the framed scene, report to the lifecycle, and tear everything down.
 *
 * A viewer starts disabled (switch.ts): a box naming its file and its size, with an "Enable"
 * button. Enabled, it asks the host to be live and then loads; "Disable" withdraws that, which
 * tears the engine down and brings the box back. three.js, Spark and the loaders are imported
 * inside the effect, so nothing heavy loads before a viewer goes live.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { fileAddress, useHost } from '../../host/context';
import { FailureCard } from '../FailureCard';
import { usePhone } from '../phone';
import { ToolButton } from '../Figure';
import { shownWhenIdle, type LiveComponent } from '../live';
import { Still } from '../Still';
import { frameBounds, moveViewpoint, viewpointFromFile, type Vec3, type Viewpoint } from './framing';
import type { LoadedScene } from './scenes';
import { sizeInWords, type ViewerSwitch } from './switch';
import styles from './useViewer.module.css';
import type { Viewer } from './viewer';

/** What a viewer component tells the shared half. */
export interface ViewerSpec {
  /** The component's lifecycle, made with the switch's `enabled` as its `wanted`. */
  live: LiveComponent;
  /** The viewer's switch (useViewerSwitch). */
  switch: ViewerSwitch;
  /** The served path of the scene, named on its card when it cannot be shown. */
  src: string;
  /** The served path of the viewpoint file, if the call names one. */
  view?: string;
  /** The scene's up direction, for framing. */
  up: Vec3;
  /** The viewer's height in layout pixels, as the call gives it. */
  height: number;
  /**
   * Loads the scene into the viewer, from the address the host serves it at; `stop` is aborted
   * when the viewer is disabled or revoked meanwhile, and is handed on to the loader.
   */
  load(viewer: Viewer, scenes: typeof import('./scenes'), url: string, stop: AbortSignal): Promise<LoadedScene>;
}

/** What the shared half gives the component. */
export interface ViewerParts {
  /** Put on the element the canvas goes into, inside the drawing area. */
  stage: RefObject<HTMLDivElement | null>;
  /** The Figure's tools while enabled: "Reset view", "Save this view" where the host can save, and "Disable". */
  actions: ReactNode;
  /**
   * The Figure's height: the viewer's while it is enabled or exported; none while it is the box
   * with "Enable", which is as high as its few lines and not as a viewer that draws nothing.
   */
  height: number | undefined;
}

/**
 * Runs one viewer while its component is live.
 *
 * @param spec - The lifecycle, the files and the loader.
 * @returns The stage ref, the Figure's actions and its height.
 */
export function useViewer(spec: ViewerSpec): ViewerParts {
  const { live, src, view, up } = spec;
  const host = useHost();
  const stage = useRef<HTMLDivElement>(null);
  const session = useRef<{ viewer: Viewer; scene: LoadedScene; start: Viewpoint }>(undefined);
  const [saving, setSaving] = useState(false);
  const phone = usePhone();
  const load = useRef(spec.load);
  load.current = spec.load;

  useEffect(() => {
    const el = stage.current;
    if (!live.live || !el) return;
    let cancelled = false;
    let viewer: Viewer | undefined;
    let scene: LoadedScene | undefined;
    // While a scene loads, its loader works on the viewer: the viewer is torn down only once the
    // loader has let go of it, which `stop` makes it do at once.
    let loading = false;
    const stop = new AbortController();
    const teardown = () => {
      scene?.dispose();
      viewer?.dispose();
      session.current = undefined;
    };
    // Kept so the failure is told by its class even when an import itself failed.
    let classes: { No3DError?: Function; LoadError?: Function } = {};
    void (async () => {
      try {
        const { createViewer, No3DError } = await import('./viewer');
        const scenes = await import('./scenes');
        classes = { No3DError, LoadError: scenes.LoadError };
        if (cancelled) return;
        let first = true;
        viewer = await createViewer(el, {
          scale: () => host.scale(),
          onDraw: () => {
            // The first frame drawn after the starting view is set is the starting view.
            if (first && session.current) {
              first = false;
              live.ready();
            }
          },
        });
        if (cancelled) return teardown();
        loading = true;
        try {
          scene = await load.current(viewer, scenes, fileAddress(host, src), stop.signal);
        } finally {
          loading = false;
        }
        if (cancelled) return teardown();
        const fromFile = view ? await readViewpoint(fileAddress(host, view), up) : undefined;
        if (cancelled) return teardown();
        const start = fromFile
          ? moveViewpoint(fromFile, scene.offset, 'toScene')
          : frameBounds(scene.bounds, viewer.getViewpoint().fov, aspectOf(viewer.canvas), up);
        session.current = { viewer, scene, start };
        viewer.setViewpoint(start);
      } catch (error) {
        teardown();
        if (cancelled) return;
        if (classes.No3DError && error instanceof classes.No3DError) live.fail('no-3d');
        else if (classes.LoadError && error instanceof classes.LoadError) {
          live.fail((error as InstanceType<typeof import('./scenes').LoadError>).reason, src);
        } else live.fail('unreadable', src);
      }
    })();
    return () => {
      cancelled = true;
      stop.abort();
      if (!loading) teardown();
    };
    // A new grant, a new scene or a new viewpoint file starts the viewer again.
  }, [live.live, src, view, host.assetUrl, up[0], up[1], up[2]]);

  const reset = () => {
    const s = session.current;
    if (s) s.viewer.setViewpoint(s.start);
  };
  const save = async () => {
    const s = session.current;
    if (!s || !view || !host.saveFile) return;
    setSaving(true);
    try {
      const v = moveViewpoint(s.viewer.getViewpoint(), s.scene.offset, 'toFile');
      await host.saveFile(view, `${JSON.stringify(v, null, 2)}\n`);
    } finally {
      setSaving(false);
    }
  };

  const actions = spec.switch.enabled ? (
    <>
      {live.state === 'ready' && phone && (
        <>
          <ToolButton label="Zoom in" icon="zoomIn" onClick={() => session.current?.viewer.zoom(1.5)} />
          <ToolButton label="Zoom out" icon="zoomOut" onClick={() => session.current?.viewer.zoom(1 / 1.5)} />
        </>
      )}
      {live.state === 'ready' && <ToolButton label="Reset view" icon="reset" onClick={reset} />}
      {live.state === 'ready' && view && host.saveFile && (
        <ToolButton label="Save this view" icon="save" disabled={saving} onClick={() => void save()} />
      )}
      {/* Withdraws the request to be live: the effect above tears the viewer and the scene down. */}
      <ToolButton label="Disable" icon="off" onClick={spec.switch.disable} />
    </>
  ) : undefined;
  return { stage, actions, height: spec.switch.enabled || host.exporting ? spec.height : undefined };
}

/** Props of ViewerContent. */
export interface ViewerContentProps {
  live: LiveComponent;
  /** The viewer's switch (useViewerSwitch). */
  switch: ViewerSwitch;
  /** The served path of the scene; a failure naming it is shown while not live. */
  src: string;
  still?: string;
  alt?: string;
  stage: RefObject<HTMLDivElement | null>;
}

/**
 * What a 3D viewer's drawing area holds: while disabled, the box naming the file with its
 * "Enable" button (outside an export, which prints the still picture); enabled, the still
 * picture (or the `no-3d` card where the browser has no 3D and there is no picture) while not
 * live, the stage while live, the card when it failed, and that card in place of a missing still
 * picture once the viewer stops running (shownWhenIdle) — except where the browser could make
 * no 3D surface: there the still picture stays, labelled as a still picture, and the `no-3d`
 * card shows only when there is no picture.
 */
export function ViewerContent({ live, switch: sw, src, still, alt, stage }: ViewerContentProps) {
  const host = useHost();
  if (!sw.enabled && !host.exporting) return <DisabledBox src={src} onEnable={sw.enable} />;
  if (!live.live) {
    const has3D = typeof WebGL2RenderingContext !== 'undefined' || typeof window === 'undefined';
    const idleFailure = shownWhenIdle(live, [src], host.exporting);
    const reason = idleFailure?.reason ?? (has3D ? undefined : 'no-3d');
    return <Still still={still} alt={alt} reason={reason} detail={idleFailure?.detail} />;
  }
  if (live.failure?.reason === 'no-3d') {
    // A browser whose 3D is switched off (a launcher's graphics flags) still has the
    // picture the build made; the label says why it does not turn.
    return <Still still={still} alt={alt} reason="no-3d" label="Still picture: this browser cannot draw 3D" enlargeable />;
  }
  if (live.failure) return <FailureCard reason={live.failure.reason} detail={live.failure.detail} />;
  return <div ref={stage} className={styles.stage} />;
}

/**
 * A disabled viewer: the file's name, its size once the server told it (asked for with a HEAD
 * request, which reads no part of the file; nothing is shown for a server that tells none) and
 * the "Enable" button. `data-pp-disabled` marks it.
 */
function DisabledBox({ src, onEnable }: { src: string; onEnable(): void }) {
  const host = useHost();
  const [size, setSize] = useState<{ src: string; bytes: number }>();
  useEffect(() => {
    let gone = false;
    void fileSize(fileAddress(host, src)).then((bytes) => {
      if (!gone && bytes !== undefined) setSize({ src, bytes });
    });
    return () => {
      gone = true;
    };
  }, [src, host.assetUrl]);
  return (
    <div className={styles.box} data-pp-disabled="">
      <span className={styles.name}>{nameOf(src)}</span>
      {/* The line stands from the start, so the box does not grow under the reader when the size arrives. */}
      <span className={styles.size}>{size?.src === src ? sizeInWords(size.bytes) : ''}</span>
      <button type="button" className={styles.enable} onClick={onEnable}>
        Enable
      </button>
    </div>
  );
}

/** A file's size as its server tells it, without reading the file; undefined when it tells none. */
export async function fileSize(url: string): Promise<number | undefined> {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    const told = response.headers.get('content-length');
    const bytes = Number(told);
    return response.ok && told !== null && Number.isFinite(bytes) && bytes >= 0 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** A path's last part, without a query or a fragment, as its name. */
export function nameOf(path: string): string {
  const plain = path.split(/[?#]/)[0];
  const name = plain.slice(plain.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * Reads a viewpoint file; anything but a valid viewpoint (a missing file, a page in its place,
 * a file of the wrong shape) means the scene is framed instead. A file naming no up direction
 * takes the viewer's own (viewpointFromFile).
 */
async function readViewpoint(url: string, up: Vec3): Promise<Viewpoint | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) return undefined;
    return viewpointFromFile(await response.json(), up);
  } catch {
    return undefined;
  }
}

/** A canvas's width over height, 1 while it has no size. */
function aspectOf(canvas: HTMLCanvasElement): number {
  return canvas.clientWidth > 0 && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 1;
}
