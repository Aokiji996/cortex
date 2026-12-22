/**
 * A raster image or a fixed SVG, loaded only when it comes near.
 *
 * The reading rules place every Markdown image (`![alt](plot.png "title")`) as this component,
 * inside its paragraph, so it renders inline markup only.
 */
import { useEffect, useRef, useState } from 'react';
import { useHost } from '../host/context';
import { Enlarged, useOpener } from './Enlarged';
import { FailureCard } from './FailureCard';
import { Figure } from './Figure';
import type { CallExtras } from './live';
import styles from './Image.module.css';
import { Zoomable } from './Zoomable';

/** Props of Image, as the reading rules give them. */
export interface ImageProps extends CallExtras {
  /** Served path of the picture. */
  src: string;
  alt?: string;
  /** The image's title, shown as its caption. */
  title?: string;
  /** The caption of a picture that has no title and stands alone in its paragraph: its words in brackets. */
  caption?: string;
}

/**
 * Renders an inline Figure holding `<img loading="lazy" decoding="async">` through
 * host.assetUrl, the title (else `caption`) as its caption; when the picture fails to load, the `not-found` card
 * naming src, a failure before React wakes on a built page included. Outside an export the picture
 * is a button ("Enlarge the picture: <alt>", cursor zoom-in) that opens it Enlarged and Zoomable
 * over the page (useOpener: not at the end of a drag or a selection); the focus comes back to it.
 */
export function Image({ src, alt, title, caption, line }: ImageProps) {
  const host = useHost();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const opens = useOpener(() => setOpen(true));
  // The path whose picture failed to load: a new path is tried afresh.
  const [missing, setMissing] = useState<string>();
  // A built page's picture can fail before React wakes on the page, and that failure reaches no
  // handler: once awake, a picture already done loading with nothing drawn has failed.
  const picture = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = picture.current;
    if (img?.complete && img.naturalWidth === 0 && img.currentSrc) setMissing(src);
  }, [src]);
  const drawn = (
    <img
      ref={picture}
      className={styles.picture}
      src={host.assetUrl(src)}
      alt={alt ?? ''}
      loading="lazy"
      decoding="async"
      onError={() => setMissing(src)}
    />
  );
  return (
    <Figure component="image" inline caption={title ?? caption} line={line}>
      {missing === src ? (
        <FailureCard reason="not-found" detail={src} />
      ) : host.exporting ? (
        drawn
      ) : (
        <button
          ref={opener}
          type="button"
          className={styles.opener}
          aria-label={alt ? `Enlarge the picture: ${alt}` : 'Enlarge the picture'}
          aria-haspopup="dialog"
          {...opens}
        >
          {drawn}
        </button>
      )}
      {open && (
        <Enlarged label={title || caption || alt || src} theme={host.theme} onClose={() => setOpen(false)} returnFocus={opener}>
          <Zoomable picture={{ kind: 'img', src: host.assetUrl(src), alt: alt ?? '' }} onGround={() => setOpen(false)} />
        </Enlarged>
      )}
    </Figure>
  );
}
