/**
 * A 3D Gaussian splat scene (PLY, SOG, SPLAT, SPZ, KSPLAT), drawn live by Spark on three.js.
 */
import { readProps } from '../registry';
import { Figure } from './Figure';
import { useLiveComponent, type Attr, type CallExtras } from './live';
import type { Vec3 } from './three/framing';
import { useViewerSwitch } from './three/switch';
import { useViewer, ViewerContent } from './three/useViewer';

/** Splat files keep y pointing down; the scene is drawn as in the file. */
const SPLAT_UP: Vec3 = [0, -1, 0];

/** Props of Splat: its `splat` attributes, read through readProps('splat', …). */
export interface SplatProps extends CallExtras {
  /** Served path of the scene (the SOG product in place of a PLY once built), or a web address. */
  src: string;
  /** Served path of the viewpoint file; the whole scene is framed when absent or missing. */
  view?: string;
  /** Height in layout pixels; 540. */
  height?: Attr<number>;
  caption?: string;
}

/**
 * Renders the lifecycle in a Figure. The viewer starts disabled: a box naming the file and its
 * size, with "Enable" (three/switch.ts); "Disable", among the Figure's actions while enabled,
 * frees the 3D surface, Spark's sort worker and the scene, and brings the box back. Enabled:
 * not live → Still (`no-3d` card when the browser has no 3D and no still exists); live → createViewer + loadSplat, then the viewpoint file (fetched; a
 * 404 means framing) or frameBounds with up (0, −1, 0) — splat files keep y pointing down, and
 * the scene is drawn as in the file so a viewpoint stays in the file's coordinates — then
 * ready(); revoked → scene and viewer disposed. The root carries deckGuards. Figure
 * actions: "Reset view" (back to the starting view) and, when host.saveFile exists and `view`
 * is given, "Save this view" — writes the current viewpoint as JSON (framing.ts Viewpoint) to
 * `view`.
 */
export function Splat(props: SplatProps) {
  const { src, view, height } = readProps('splat', props) as { src: string; view?: string; height: number };
  const sw = useViewerSwitch();
  const live = useLiveComponent(props.still, sw.enabled);
  const { stage, actions, height: shown } = useViewer({
    live,
    switch: sw,
    src,
    view,
    height,
    up: SPLAT_UP,
    load: (viewer, scenes, url, stop) => scenes.loadSplat(viewer, url, stop),
  });
  return (
    <Figure
      component="splat"
      guardKeys={[]}
      caption={props.caption}
      height={shown}
      line={props.line}
      contentRef={live.ref}
      contentProps={live.marks}
      actions={actions}
    >
      <ViewerContent live={live} switch={sw} src={src} still={props.still} alt={props.caption} stage={stage} />
    </Figure>
  );
}
