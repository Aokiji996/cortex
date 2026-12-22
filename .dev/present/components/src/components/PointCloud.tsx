/**
 * A point cloud (PCD, PLY), drawn live with three.js's own readers.
 */
import { readProps } from '../registry';
import { Figure } from './Figure';
import { useLiveComponent, type Attr, type CallExtras } from './live';
import type { Vec3 } from './three/framing';
import { useViewerSwitch } from './three/switch';
import { useViewer, ViewerContent } from './three/useViewer';

/** Clouds keep y pointing up. */
const CLOUD_UP: Vec3 = [0, 1, 0];

/** Props of PointCloud: its `pointcloud` attributes, read through readProps('pointcloud', …). */
export interface PointCloudProps extends CallExtras {
  /** Served path of the cloud, or a web address. */
  src: string;
  /** Served path of the viewpoint file; the whole cloud is framed when absent or missing. */
  view?: string;
  /** The most points drawn; 2000000. */
  points?: Attr<number>;
  /**
   * Point size in screen pixels, the same at every distance; absent, the size follows the
   * cloud's extent (pointSize, in scene units, smaller with distance).
   */
  size?: Attr<number>;
  /** Colour of points the file leaves uncoloured; the theme's accent when absent. */
  color?: string;
  /** Height in layout pixels; 540. */
  height?: Attr<number>;
  caption?: string;
}

/**
 * The same switch, lifecycle and actions as Splat, with loadPointCloud and up (0, 1, 0); the cloud is
 * drawn centred, so its viewpoint goes through moveViewpoint to and from the file's
 * coordinates.
 */
export function PointCloud(props: PointCloudProps) {
  const { src, view, points, size, color, height } = readProps('pointcloud', props) as {
    src: string;
    view?: string;
    points: number;
    size?: number;
    color?: string;
    height: number;
  };
  const sw = useViewerSwitch();
  const live = useLiveComponent(props.still, sw.enabled);
  const { stage, actions, height: shown } = useViewer({
    live,
    switch: sw,
    src,
    view,
    height,
    up: CLOUD_UP,
    load: (viewer, scenes, url, stop) => {
      // The accent as the drawing area computes it, so it follows the host's theme.
      const accent = live.ref.current ? getComputedStyle(live.ref.current).getPropertyValue('--pp-accent').trim() : '';
      return scenes.loadPointCloud(viewer, url, { points, size, color: color ?? (accent || '#888888') }, stop);
    },
  });
  return (
    <Figure
      component="pointcloud"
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
