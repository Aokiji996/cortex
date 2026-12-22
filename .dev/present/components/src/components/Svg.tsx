/**
 * An SVG placed inside the page, so `currentColor` and the theme's tokens colour it and it
 * follows light and dark.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { fileAddress, useHost } from '../host/context';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure, FIGURE_PENDING } from './Figure';
import type { CallExtras } from './live';
import styles from './Svg.module.css';
import { uniquifySvgIds } from './svg-ids';

/** Props of Svg: its `svg` attributes. */
export interface SvgProps extends CallExtras {
  /** Served path of the SVG file, or a web address. */
  src: string;
  caption?: string;
}

/**
 * Renders a Figure whose content is the fetched SVG text, its ids made unique with the prefix
 * `pp-<useId>-` — React's id with every character outside [A-Za-z0-9_-] replaced by `-`, since
 * `«` and `:` break `#id` selectors and `url(#…)` — placed with dangerouslySetInnerHTML; colour
 * `var(--pp-fg)`. On the server and while fetching: an empty box. A fetch that fails: the
 * `not-found` card naming src; a body that is not an SVG: the `unreadable` card. Until the
 * fetch of src has answered, the drawing area carries FIGURE_PENDING naming src.
 */
export function Svg({ src, caption, line }: SvgProps) {
  const host = useHost();
  const prefix = `pp-${useId().replace(/[^A-Za-z0-9_-]/g, '-')}-`;
  // What the fetch of one path gave: the SVG text, or why there is none.
  const [got, setGot] = useState<{ src: string; text?: string; reason?: FailureReason }>();
  useEffect(() => {
    let gone = false;
    void fetchSvg(fileAddress(host, src)).then((result) => {
      if (!gone) setGot({ src, ...result });
    });
    return () => {
      gone = true;
    };
  }, [src, host.assetUrl]);
  const text = got?.src === src ? got.text : undefined;
  const placed = useMemo(() => text && uniquifySvgIds(text, prefix), [text, prefix]);
  const reason = got?.src === src ? got.reason : undefined;
  const pending = got?.src !== src;

  return (
    <Figure component="svg" caption={caption} line={line} contentProps={pending ? { [FIGURE_PENDING]: src } : undefined}>
      {reason ? (
        <FailureCard reason={reason} detail={src} />
      ) : (
        // Scripts inside the SVG do not run when placed this way: custom code belongs in ::html.
        <div className={styles.svg} dangerouslySetInnerHTML={placed ? { __html: placed } : undefined} />
      )}
    </Figure>
  );
}

/**
 * Fetches an SVG file: its text, or `not-found` when it is missing or its download breaks off,
 * `unreadable` when it is not an SVG. It always settles, so the figure never stays pending.
 */
async function fetchSvg(url: string): Promise<{ text?: string; reason?: FailureReason }> {
  let text: string;
  try {
    const response = await fetch(url);
    if (!response.ok) return { reason: 'not-found' };
    text = await response.text();
  } catch {
    return { reason: 'not-found' };
  }
  return /<svg[\s>]/i.test(text) ? { text } : { reason: 'unreadable' };
}
