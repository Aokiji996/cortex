/**
 * One video in the browser's own player.
 */
import { useEffect, useRef, type SyntheticEvent } from 'react';
import { fileAddress, useHost } from '../host/context';
import { readProps } from '../registry';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure } from './Figure';
import { shownWhenIdle, useLiveComponent, type Attr, type CallExtras } from './live';
import { Still } from './Still';
import styles from './Video.module.css';

/** Props of Video: its `video` attributes, read through readProps('video', …). */
export interface VideoProps extends CallExtras {
  /** Served path (the H.264 product in place of an HEVC original once built), or a web address. */
  src: string;
  /** Where it starts, seconds; also where its still picture is taken. 0. */
  start?: Attr<number>;
  /** Plays by itself while live, muted, as browsers require. Bare in a talk means yes. */
  autoplay?: Attr<boolean>;
  loop?: Attr<boolean>;
  caption?: string;
}

/**
 * Renders the lifecycle in a Figure: exporting or not live → Still (with no still picture,
 * not exporting, the card of a failure the last grant met while src is the same, shownWhenIdle); live → `<video controls
 * playsInline preload="metadata" muted={autoplay} loop>` at `start` (seeked on loadedmetadata,
 * ready() once seeked), playing when autoplay; revoked → paused. A media error 4 (format) →
 * fail('format', src); a 404 → fail('not-found', src). The root carries
 * deckGuards([' ']). The element never carries `data-autoplay`: the component owns play and
 * pause in both hosts.
 */
export function Video(props: VideoProps) {
  const { src, start, autoplay, loop } = readProps('video', props) as {
    src: string;
    start: number;
    autoplay: boolean;
    loop: boolean;
  };
  const host = useHost();
  const live = useLiveComponent(props.still);
  const video = useRef<HTMLVideoElement>(null);
  const seeked = useRef(false);

  // Each grant mounts a new element, which seeks to the start once; a revoke pauses it before
  // the still picture takes its place.
  useEffect(() => {
    if (!live.live) return;
    seeked.current = false;
    const v = video.current;
    return () => v?.pause();
  }, [live.live]);

  const onSeeked = (e: SyntheticEvent<HTMLVideoElement>) => {
    if (seeked.current) return;
    seeked.current = true;
    live.ready();
    if (autoplay) void e.currentTarget.play().catch(() => {});
  };

  const onError = (e: SyntheticEvent<HTMLVideoElement>) => {
    const code = e.currentTarget.error?.code;
    void mediaFailure(fileAddress(host, src), code).then((reason) => live.fail(reason, src));
  };

  const idleFailure = shownWhenIdle(live, [src], host.exporting);
  return (
    <Figure
      component="video"
      guardKeys={[' ']}
      caption={props.caption}
      line={props.line}
      contentRef={live.ref}
      contentProps={live.marks}
    >
      {!live.live ? (
        <Still still={props.still} alt={props.caption} reason={idleFailure?.reason} detail={idleFailure?.detail} />
      ) : live.failure ? (
        <FailureCard reason={live.failure.reason} detail={live.failure.detail} />
      ) : (
        <video
          ref={video}
          className={styles.video}
          src={fileAddress(host, src)}
          controls
          playsInline
          preload="metadata"
          muted={autoplay}
          loop={loop}
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = start;
          }}
          onSeeked={onSeeked}
          onError={onError}
        />
      )}
    </Figure>
  );
}

/**
 * Returns why a video could not play: Chrome reports a missing file and an unplayable format
 * with the same media error, so the file is asked for once to tell them apart. An address that
 * does not answer at all (a web address whose host is down or does not exist) is not found too;
 * one on another site that answers without letting the page read its answer is not. A single
 * video and each video of a comparison read it alike.
 *
 * @param url - The address the video was loaded from.
 * @param code - The media error's code; 4 is a source the browser cannot play.
 */
export async function mediaFailure(url: string, code: number | undefined): Promise<FailureReason> {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    if (response.status === 404) return 'not-found';
  } catch {
    // Refused (another site's file the page may not read) or not reached at all: asked again
    // without reading the answer, which only an address that does not answer fails.
    try {
      await fetch(url, { method: 'HEAD', mode: 'no-cors' });
    } catch {
      return 'not-found';
    }
  }
  return code === 4 ? 'format' : 'unreadable';
}
