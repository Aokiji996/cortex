/**
 * A Mermaid or D2 diagram: the build's picture for the host's theme.
 *
 * Shown as an image, so two diagrams on one page never share internal names and nothing runs
 * in the browser to draw it.
 */
import { useState } from 'react';
import { useHost } from '../host/context';
import styles from './Diagram.module.css';
import { FailureCard } from './FailureCard';
import { Figure } from './Figure';
import type { CallExtras } from './live';

/** Props of Diagram, as the reading rules give them for a Mermaid or D2 block. */
export interface DiagramComponentProps extends CallExtras {
  lang: 'mermaid' | 'd2';
  /** Served paths of the light and dark pictures (diagramServedPaths in cache.ts). */
  light: string;
  dark: string;
  caption?: string;
}

/**
 * Renders a Figure holding `<img>` of the light or dark picture as host.theme says, switching
 * with it; when the picture fails to load, the `not-drawn` card.
 */
export function Diagram({ lang, light, dark, caption, line }: DiagramComponentProps) {
  const host = useHost();
  const path = host.theme === 'dark' ? dark : light;
  // The path whose picture failed to load: a theme switch tries the other one afresh.
  const [missing, setMissing] = useState<string>();
  return (
    <Figure component="diagram" caption={caption} line={line}>
      {missing === path ? (
        <FailureCard reason="not-drawn" />
      ) : (
        <img
          className={styles.picture}
          src={host.assetUrl(path)}
          alt={`${LANG_NAMES[lang]} diagram`}
          decoding="async"
          onError={() => setMissing(path)}
        />
      )}
    </Figure>
  );
}

/** The diagram languages as the picture's alternative text names them. */
const LANG_NAMES: Record<DiagramComponentProps['lang'], string> = { mermaid: 'Mermaid', d2: 'D2' };
