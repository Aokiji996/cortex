/**
 * Custom HTML that runs scripts (an interactive figure exported from another tool), shown in an
 * isolated frame so its scripts run and its styles cannot reach the page.
 */
import { fileAddress, useHost } from '../host/context';
import { readProps } from '../registry';
import { Figure } from './Figure';
import styles from './Html.module.css';
import type { Attr, CallExtras } from './live';

/** Props of Html: its `html` attributes, read through readProps('html', …). */
export interface HtmlProps extends CallExtras {
  /** Served path of the HTML file, or a web address. */
  src: string;
  /** Height in layout pixels; 480. */
  height?: Attr<number>;
  caption?: string;
}

/**
 * Renders a Figure holding `<iframe src={fileAddress(host, src)} sandbox="allow-scripts"
 * loading="lazy" title={caption ?? src}>` at the full width and the given height.
 */
export function Html(props: HtmlProps) {
  const { src, height, caption } = readProps('html', props) as { src: string; height: number; caption?: string };
  const host = useHost();
  return (
    <Figure component="html" caption={caption} height={height} line={props.line}>
      <iframe
        className={styles.frame}
        src={fileAddress(host, src)}
        sandbox="allow-scripts"
        loading="lazy"
        title={caption ?? src}
      />
    </Figure>
  );
}
