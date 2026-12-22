/**
 * A comparison's items, read from what the reading rules place inside it: the library's Image for
 * each image line, and the library's own component for each call written inside the block
 * (`::chart[Ours]{src=…}`).
 */
import { Children, isValidElement, type ReactNode } from 'react';
import { isVideoPath, type CompareKind } from '../../registry';
import { Chart, type PlotlyFigure } from '../Chart';
import { Html } from '../Html';
import { Image } from '../Image';
import { PointCloud } from '../PointCloud';
import { Splat } from '../Splat';
import { Svg } from '../Svg';
import { Video } from '../Video';

/** One item of a comparison. */
export interface CompareItem {
  kind: CompareKind;
  /** The served path of its file (a chart's figure may be packed instead: `data`). */
  src: string;
  /** A chart's figure the build packed into the page. */
  data?: PlotlyFigure;
  /** Its words: an image line's in brackets (`![Ours](…)`), a call's label (`::chart[Ours]{…}`), else its file's name. */
  label: string;
  /** The call's own attributes, as written (a point cloud's `points`, `size`, `color`). */
  props: Record<string, unknown>;
  /**
   * True for an item it does not draw: pasted HTML, a picture the page draws through a picture
   * component of its own, an image line the reading rules left a plain picture, a call of a
   * component a comparison does not take.
   */
  pasted?: boolean;
}

/** The components a comparison takes as items, by the kind each is. */
const CALLS = new Map<unknown, CompareKind>([
  [Chart, 'chart'],
  [Svg, 'svg'],
  [Html, 'html'],
  [Splat, 'splat'],
  [PointCloud, 'pointcloud'],
  [Video, 'video'],
]);

/** The text of what React holds: a call's label, which the reading rules give as its children. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** A path's file name, as the label of an item written without words. */
function fileName(path: string): string {
  const plain = path.split(/[?#]/)[0]!;
  return plain.slice(plain.lastIndexOf('/') + 1);
}

/**
 * Returns a comparison's items from its children, in order.
 *
 * @param children - The block's children; anything that is neither an element with a `src` nor
 *   one holding such elements is skipped (a stray paragraph of text).
 * @returns Each item's kind (an Image is a picture, or a video by VIDEO_EXTENSIONS on its path;
 *   a call is its component's kind), its file, its label and its props; any other element with a
 *   `src` is `pasted`.
 */
export function itemsOf(children: ReactNode): CompareItem[] {
  const items: CompareItem[] = [];
  const visit = (nodes: ReactNode) => {
    for (const child of Children.toArray(nodes)) {
      if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(child)) continue;
      const props = child.props;
      const kind = CALLS.get(child.type);
      if (kind) {
        const packed = kind === 'chart' && props.src !== null && typeof props.src === 'object';
        const src = packed ? '' : String(props.src ?? '');
        const words = (typeof props.label === 'string' ? props.label : textOf(props.children)).trim();
        items.push({
          kind,
          src,
          ...(packed ? { data: props.src as PlotlyFigure } : {}),
          label: words || (packed ? `Chart ${items.length + 1}` : fileName(src)),
          props,
        });
      } else if (typeof props.src === 'string') {
        const src = props.src;
        // Only the library's Image is an image line; the page draws a pasted <img> through a
        // picture component of its own, so anything else is pasted.
        const pasted = child.type !== Image;
        items.push({
          kind: isVideoPath(src) ? 'video' : 'image',
          src,
          label: typeof props.alt === 'string' ? props.alt : '',
          props,
          ...(pasted ? { pasted } : {}),
        });
      } else if (props.children !== undefined) {
        // A fragment, or the paragraph the reading rules may wrap the image lines in.
        visit(props.children);
      }
    }
  };
  visit(children);
  return items;
}
