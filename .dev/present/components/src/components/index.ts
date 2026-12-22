/**
 * Every React component a talk can call, by the export name the registry gives.
 *
 * Both hosts register this map once for every slide and page, so a talk never imports.
 * Safe to import during the docs site's server render: heavy libraries load inside components.
 */
import type { ComponentType } from 'react';
import { Chart } from './Chart';
import { Compare } from './Compare';
import { Diagram } from './Diagram';
import { Html } from './Html';
import { Image } from './Image';
import { Math } from './Math';
import { PointCloud } from './PointCloud';
import { Splat } from './Splat';
import { Svg } from './Svg';
import { Video } from './Video';

/**
 * Component export name (ComponentSpec.component) → component.
 *
 * The seven the registry names — Chart, Svg, Html, Splat, PointCloud, Video, Compare — and the
 * three the reading rules place without a directive: Diagram (Mermaid and D2 blocks), Math
 * (equations) and Image (every Markdown image).
 */
export const COMPONENTS: Readonly<Record<string, ComponentType<any>>> = {
  Chart,
  Svg,
  Html,
  Splat,
  PointCloud,
  Video,
  Compare,
  Diagram,
  Math,
  Image,
};

export type { Attr, CallExtras, LiveState } from './live';
export type { CompareItem } from './Compare';
export type { FailureReason } from './FailureCard';
export { FIGURE_PENDING } from './Figure';
export { typesetMath, KATEX_OPTIONS } from './math';
export type { Typeset } from './math';
export type { Viewpoint } from './three/framing';
export { disableAllViewers, enabledViewers, onViewersChange } from './three/switch';
