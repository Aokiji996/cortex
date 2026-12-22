/**
 * A comparison: two images under a slider (a divider dragged across), or two to four videos
 * wiped by a divider, side by side or in a grid; videos are kept in step and share one control
 * bar, unless `sync=false` lets each play on its own (side by side and grid only). Side by side
 * and grid compare videos only: columns of images are out of scope.
 */
import {
  Children,
  createRef,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { ReactCompareSlider } from 'react-compare-slider';
import { useHost } from '../host/context';
import { checkItems, isVideoPath, PASTED_ITEMS, readProps, VIDEO_EXTENSIONS } from '../registry';
import styles from './Compare.module.css';
import { FailureCard } from './FailureCard';
import { Image } from './Image';
import { Figure } from './Figure';
import { useLiveComponent, type Attr, type CallExtras } from './live';
import { Still } from './Still';
import { ControlBar } from './video/ControlBar';
import { useSyncGroup } from './video/useSyncGroup';
import { mediaFailure } from './Video';

/** One item of a comparison. */
export interface CompareItem {
  /** The served path of the image or video. */
  src: string;
  /** The image line's caption (`![Ours](…)` → `Ours`). */
  label: string;
  kind: 'image' | 'video';
  /**
   * True for an item not written as an image line of the talk's files (any element but the
   * library's Image: pasted HTML, a component call, a plain picture), never drawn.
   */
  pasted?: boolean;
}

/**
 * The card's words for a comparison holding an item not written as an image line of the talk's
 * files (the name table's).
 */
export { PASTED_ITEMS };

/** The video file extensions (the name table's); anything else inside a comparison is an image. */
export { VIDEO_EXTENSIONS };

/**
 * Returns a comparison's items from its children: the Image elements the reading rules place
 * for the image lines inside the block (`![Ours](media/ours.mp4)`), in order.
 *
 * @param children - The block's children; anything that is not an element with a `src` prop is
 *   skipped (a stray paragraph of text).
 * @returns Each item's served path, its label (the image's alt text) and its kind, a video by
 *   VIDEO_EXTENSIONS on its path, case-insensitive; any other element with a `src` is marked
 *   `pasted`: pasted HTML (its address already written), a component call, an image line the
 *   reading rules left a plain picture (a web address, a file outside `talks/`).
 */
export function itemsOf(children: ReactNode): CompareItem[] {
  const items: CompareItem[] = [];
  const visit = (nodes: ReactNode) => {
    for (const child of Children.toArray(nodes)) {
      if (!isValidElement<{ src?: unknown; alt?: unknown; children?: ReactNode }>(child)) continue;
      const { src, alt } = child.props;
      if (typeof src === 'string') {
        const kind = isVideoPath(src) ? 'video' : 'image';
        // Only the library's Image is an image line; the page draws a pasted <img> through a
        // picture component of its own, so anything else is pasted.
        const pasted = child.type !== Image;
        items.push({ src, label: typeof alt === 'string' ? alt : '', kind, ...(pasted ? { pasted } : {}) });
      } else if (child.props.children !== undefined) {
        // A fragment, or the paragraph the reading rules may wrap the image lines in.
        visit(child.props.children);
      }
    }
  };
  visit(children);
  return items;
}

/**
 * Checks the items against the mode (the name table's rule, so check reports what this card
 * would show; deviations D28).
 */
export { checkItems };

/** Props of Compare: its `compare` attributes, read through readProps('compare', …). */
export interface CompareProps extends CallExtras {
  /** The images written inside the block. */
  children?: ReactNode;
  /**
   * Absent: images always the slider (so three or four images get the slider's card), videos
   * the slider for two and grid for three or four. wipe is the same divider layout as slider;
   * side and grid take videos only.
   */
  mode?: 'slider' | 'wipe' | 'side' | 'grid';
  /** Where the divider starts, percent; 50. */
  position?: Attr<number>;
  /** Where the videos start, seconds; 0. */
  start?: Attr<number>;
  /**
   * True (the default): the videos share one time and one control bar. False, side by side or
   * in a grid: each video plays on its own with the browser's own controls; under the divider
   * it is ignored (compareSyncProblem; the reading rules report it).
   */
  sync?: Attr<boolean>;
  caption?: string;
  /** The block's label (`:::compare[Ours vs baseline]`), as text: the caption when none is given. */
  label?: string;
}

/**
 * Renders a Figure holding the comparison, with labels from the items.
 *
 * Items that do not fit the mode show the `items` card whether or not granted. Otherwise the
 * comparison follows the lifecycle like every live component (research/content-components.md
 * point 7): not live, and always while the host is exporting → the Still (not live after a file
 * was not found while live, outside an export: that file's not-found card, while it is among the
 * items). Live, images: the
 * slider, react-compare-slider with `defaultPosition={position}` and `transition` and
 * `onlyHandleDraggable` passed explicitly (their defaults differ between server and browser),
 * the drawing area marked ready once both images have loaded, or failed with the not-found card
 * naming the first that cannot be loaded (dropped once that file is no longer among the items);
 * a video that cannot play fails with the card the single video gives (mediaFailure: not found,
 * or a format that does not play); the divider follows a click or a
 * drag, and ArrowLeft / ArrowRight move it only while the slider has focus. Live, videos: the
 * videos (muted, playsInline, no controls) in the layout: slider or wipe → the two wiped by
 * the divider at `position`; side → one row; grid → two columns of two (three or four
 * videos); each with its label; useSyncGroup, all at `start`, ready() once every video is
 * seeked, and one ControlBar as the Figure's `below`; with `sync` false side by side or in a
 * grid, the same videos with the browser's own controls, each on its own, ready() once every
 * video is seeked, and no ControlBar. Whenever a divider is shown, images or
 * videos, its position in percent is kept on the drawing area as `data-pp-position`, and never
 * otherwise. The Figure's fullscreen takes the whole comparison, control bar included. The
 * root carries deckGuards.
 */
export function Compare(props: CompareProps) {
  const values = readProps('compare', props) as { mode?: CompareProps['mode']; position: number; start: number; sync: boolean };
  const host = useHost();
  const items = useMemo(() => itemsOf(props.children), [props.children]);
  const videos = items.length > 0 && items.every((i) => i.kind === 'video');
  // A pasted item is never drawn, its address never handed to the host: the card says so.
  const problem = items.some((i) => i.pasted) ? PASTED_ITEMS : checkItems(items, values.mode);
  const layout = values.mode ?? (videos && items.length >= 3 ? 'grid' : 'slider');
  const divider = layout === 'slider' || layout === 'wipe';
  // Each video on its own only where the reading rules allow it: side by side or in a grid.
  const individual = videos && !values.sync && !divider;
  const live = useLiveComponent(props.still);
  // A card is the comparison finished: marked failed with the card's words, so a still capture
  // or an export is not held waiting for items that never draw.
  useEffect(() => {
    if (live.live && problem) live.fail('items', problem);
  }, [live.live, problem]);
  // Once the items fit again in place (an edit in the live preview), the card's mark is dropped
  // and the items load anew, until they report ready or fail; so is a file's card once that file
  // is no longer among the items (renamed).
  const stale =
    !problem &&
    live.failure !== undefined &&
    (live.failure.reason === 'items' || !items.some((i) => i.src === live.failure?.detail));
  const failure = stale ? undefined : live.failure;
  // A file not found while live stays its card once the comparison stops running (scrolled away
  // on a page), while that file is among the items: no build makes its still picture.
  const [notFound, setNotFound] = useState<string>();
  useEffect(() => {
    if (failure?.reason === 'not-found' && failure.detail) setNotFound(failure.detail);
  }, [failure?.reason, failure?.detail]);
  const stillMissing = notFound !== undefined && items.some((i) => i.src === notFound) ? notFound : undefined;
  const marks = stale ? { ...live.marks, 'data-pp-state': 'loading', 'data-pp-reason': undefined } : live.marks;
  const showing = live.live && !problem && !failure;
  const [position, setPosition] = useState(values.position);
  const caption = props.caption ?? props.label;

  // The videos' elements, one ref each, stable for a given count.
  const refs = useMemo<RefObject<HTMLVideoElement | null>[]>(
    () => items.map(() => createRef<HTMLVideoElement>()),
    [items.length],
  );
  const playing = showing && videos;
  const synced = playing && !individual;
  const group = useSyncGroup(refs, synced);
  const clock = useLeadClock(refs[group.lead], synced);
  const seeked = useRef(new Set<number>());
  useEffect(() => {
    seeked.current.clear();
  }, [playing]);

  const video = (item: CompareItem, i: number) => (
    <video
      key={i}
      ref={refs[i]}
      className={styles.media}
      src={host.assetUrl(item.src)}
      muted
      playsInline
      controls={individual}
      preload="auto"
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = Math.min(values.start, e.currentTarget.duration);
      }}
      onSeeked={() => {
        if (seeked.current.size === items.length) return;
        seeked.current.add(i);
        if (seeked.current.size === items.length) live.ready();
      }}
      onError={(e) => {
        const code = e.currentTarget.error?.code;
        void mediaFailure(host.assetUrl(item.src), code).then((reason) => live.fail(reason, item.src));
      }}
    />
  );

  const slider = (one: ReactNode, two: ReactNode) => (
    <ReactCompareSlider
      className={styles.slider}
      itemOne={one}
      itemTwo={two}
      defaultPosition={values.position}
      transition="0.15s ease-out"
      onlyHandleDraggable={false}
      onPositionChange={setPosition}
    />
  );

  let content: ReactNode;
  if (problem) content = <FailureCard reason="items" detail={problem} />;
  else if (!live.live && stillMissing && !host.exporting) content = <FailureCard reason="not-found" detail={stillMissing} />;
  else if (!live.live) content = <Still still={props.still} alt={caption} />;
  else if (failure) content = <FailureCard reason={failure.reason} detail={failure.detail} />;
  else if (!videos) {
    content = (
      <ImagePair items={items} ready={live.ready} missing={(src) => live.fail('not-found', src)}>
        {(one, two) => slider(one, two)}
      </ImagePair>
    );
  } else if (divider) {
    content = slider(
      <div className={styles.cell}>
        {video(items[0], 0)}
        <Label text={items[0].label} corner="left" />
      </div>,
      <div className={styles.cell}>
        {video(items[1], 1)}
        <Label text={items[1].label} corner="right" />
      </div>,
    );
  } else {
    content = (
      <div className={layout === 'grid' ? styles.grid : styles.side}>
        {items.map((item, i) => (
          <div key={i} className={styles.cell}>
            {video(item, i)}
            <Label text={item.label} corner="left" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <Figure
      component="compare"
      // Each video's own controls use space, as a single video's do.
      guardKeys={individual ? [' '] : []}
      caption={caption}
      line={props.line}
      contentRef={live.ref}
      contentProps={{ ...marks, 'data-pp-position': showing && divider ? String(position) : undefined }}
      below={
        synced ? <ControlBar group={group} time={clock.time} duration={clock.duration} paused={clock.paused} /> : undefined
      }
    >
      {content}
    </Figure>
  );
}

/** An item's label, over the top corner of its picture. */
function Label({ text, corner }: { text: string; corner: 'left' | 'right' }) {
  return <span className={corner === 'left' ? styles.labelLeft : styles.labelRight}>{text}</span>;
}

/** Props of ImagePair. */
interface ImagePairProps {
  items: readonly CompareItem[];
  /** Called once both images have loaded. */
  ready(): void;
  /** Called with an image's path when it cannot be loaded. */
  missing(src: string): void;
  /** Places the two images (in the slider). */
  children(one: ReactNode, two: ReactNode): ReactNode;
}

/** The two images of a slider, reporting once both have loaded, or the first that cannot be. */
function ImagePair({ items, ready, missing, children }: ImagePairProps) {
  const host = useHost();
  const loaded = useRef(new Set<number>());
  const image = (i: number, corner: 'left' | 'right') => (
    <div className={styles.cell}>
      <img
        className={styles.media}
        src={host.assetUrl(items[i].src)}
        alt={items[i].label}
        draggable={false}
        onLoad={() => {
          if (loaded.current.size === 2) return;
          loaded.current.add(i);
          if (loaded.current.size === 2) ready();
        }}
        onError={() => missing(items[i].src)}
      />
      <Label text={items[i].label} corner={corner} />
    </div>
  );
  return <>{children(image(0, 'left'), image(1, 'right'))}</>;
}

/** The lead's clock, for the control bar: its time, its length and whether it is paused. */
function useLeadClock(lead: RefObject<HTMLVideoElement | null> | undefined, enabled: boolean) {
  const [clock, setClock] = useState({ time: 0, duration: 0, paused: true });
  useEffect(() => {
    const v = lead?.current;
    if (!enabled || !v) return;
    const update = () =>
      setClock({ time: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0, paused: v.paused });
    const events = ['timeupdate', 'seeked', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'];
    update();
    for (const e of events) v.addEventListener(e, update);
    return () => {
      for (const e of events) v.removeEventListener(e, update);
    };
  }, [lead, enabled]);
  return clock;
}
