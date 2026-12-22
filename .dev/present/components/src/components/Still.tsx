/**
 * What a live component shows in its drawing area when it is not live: its still picture, or a
 * card.
 */
import { useEffect, useRef, useState } from 'react';
import { useHost } from '../host/context';
import { Enlarged, useOpener } from './Enlarged';
import { FailureCard, type FailureReason } from './FailureCard';
import styles from './Still.module.css';
import { Zoomable } from './Zoomable';

/** Props of Still. */
export interface StillProps {
  /** The served path of the still picture; none means the card at once. */
  still?: string;
  /** Alternative text of the picture. */
  alt?: string;
  /** The card shown when there is no picture; `no-still` by default. */
  reason?: FailureReason;
  detail?: string;
  /** A line shown over the picture's corner while the picture shows, never over the card. */
  label?: string;
  /**
   * The picture opens enlarged over the page on a click, as a page's picture does (outside an
   * export): for a picture worth looking at closely, a chart's or a scene's.
   */
  enlargeable?: boolean;
}

/**
 * Shows the still picture through host.assetUrl, filling its box without stretching, with label
 * over its corner when given; when the picture fails to load, or there is none, the FailureCard
 * for reason, and no label. An `enlargeable` picture is a button ("Enlarge the still picture")
 * that opens it Enlarged and Zoomable.
 */
export function Still({ still, alt, reason, detail, label, enlargeable }: StillProps) {
  const host = useHost();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const opens = useOpener(() => setOpen(true));
  // The path whose picture failed to load: a new path is tried afresh.
  const [broken, setBroken] = useState<string>();
  // A built page's picture may fail before React wakes on it, and that failure reaches no
  // handler: once awake, a picture finished with nothing drawn is taken as failed (as Image's).
  const picture = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = picture.current;
    if (still !== undefined && img?.complete && img.naturalWidth === 0 && img.currentSrc) setBroken(still);
  }, [still]);
  if (still === undefined || broken === still) return <FailureCard reason={reason ?? 'no-still'} detail={detail} />;
  const img = (
    <img
      ref={picture}
      className={styles.still}
      src={host.assetUrl(still)}
      alt={alt ?? ''}
      decoding="async"
      onError={() => setBroken(still)}
    />
  );
  const shown =
    enlargeable && !host.exporting ? (
      <>
        <button
          ref={opener}
          type="button"
          className={styles.opener}
          aria-label={alt ? `Enlarge the still picture: ${alt}` : 'Enlarge the still picture'}
          aria-haspopup="dialog"
          {...opens}
        >
          {img}
        </button>
        {open && (
          <Enlarged label={alt || still} theme={host.theme} onClose={() => setOpen(false)} returnFocus={opener}>
            <Zoomable picture={{ kind: 'img', src: host.assetUrl(still), alt: alt ?? '' }} onGround={() => setOpen(false)} />
          </Enlarged>
        )}
      </>
    ) : (
      img
    );
  if (label === undefined) return shown;
  return (
    <div className={styles.labelled}>
      {shown}
      <span className={styles.label}>{label}</span>
    </div>
  );
}
