/**
 * One equation as a component, for a host that places equations itself rather than through
 * the reading rules' HTML. Typeset during render, so it is the same on the server and in the
 * browser.
 */
import { typesetMath } from './math';

/** Props of Math. */
export interface MathProps {
  tex: string;
  /** On its own line; inline otherwise. */
  display?: boolean;
}

/** Renders typesetMath's HTML in a span (inline) or a div (display). */
export function Math({ tex, display }: MathProps) {
  const { html } = typesetMath(tex, { display });
  return display ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span dangerouslySetInnerHTML={{ __html: html }} />;
}
