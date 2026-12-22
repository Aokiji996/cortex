/**
 * An SVG placed inside the page, so `currentColor` and the theme's tokens colour it and it
 * follows light and dark.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { fileAddress, useHost } from '../host/context';
import { Enlarged, useOpener } from './Enlarged';
import { FailureCard, type FailureReason } from './FailureCard';
import { Figure, FIGURE_PENDING } from './Figure';
import type { CallExtras } from './live';
import styles from './Svg.module.css';
import { uniquifySvgIds } from './svg-ids';
import { svgSize, Zoomable } from './Zoomable';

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
 * fetch of src has answered, the drawing area carries FIGURE_PENDING naming src. Once drawn, and
 * outside an export, the drawing is a button ("Enlarge the drawing", cursor zoom-in) that opens a
 * copy of it (its ids made unique apart, `…-z-`) Enlarged and Zoomable over the page.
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
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLDivElement>(null);
  const opens = useOpener(() => setOpen(true));
  const copy = useMemo(() => (open && text ? uniquifySvgIds(text, `${prefix}z-`) : undefined), [open, text, prefix]);
  const enlargeable = !!placed && !host.exporting;

  return (
    <Figure component="svg" caption={caption} line={line} contentProps={pending ? { [FIGURE_PENDING]: src } : undefined}>
      {reason ? (
        <FailureCard reason={reason} detail={src} />
      ) : (
        // Scripts inside the SVG do not run when placed this way: custom code belongs in ::html.
        <div
          ref={opener}
          className={styles.svg}
          dangerouslySetInnerHTML={placed ? { __html: placed } : undefined}
          {...(enlargeable
            ? { role: 'button', tabIndex: 0, 'aria-label': caption ? `Enlarge the drawing: ${caption}` : 'Enlarge the drawing', 'aria-haspopup': 'dialog' as const, 'data-pp-opens': '', ...opens }
            : {})}
        />
      )}
      {open && copy && (
        <Enlarged label={caption || src} theme={host.theme} onClose={() => setOpen(false)} returnFocus={opener}>
          <Zoomable picture={{ kind: 'svg', markup: copy, alt: caption ?? '', ...svgSize(copy) }} onGround={() => setOpen(false)} />
        </Enlarged>
      )}
    </Figure>
  );
}

/**
 * Fetches an SVG file: its text, or `not-found` when it is missing or its download breaks off,
 * `unreadable` when it is not an SVG. It always settles, so the figure never stays pending.
 */
export async function fetchSvg(url: string): Promise<{ text?: string; reason?: FailureReason }> {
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
