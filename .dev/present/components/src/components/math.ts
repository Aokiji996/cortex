/**
 * Equations, typeset with the one pinned KaTeX, the same in Node and in the browser.
 *
 * The reading rules typeset `$…$` and `$$…$$` at build time with these options (through
 * rehype-katex or typesetMath), and `check` uses typesetMath to name an equation KaTeX cannot
 * typeset before a build.
 */
import katex from 'katex';

/** The KaTeX options every equation is typeset with. */
export const KATEX_OPTIONS: Readonly<{
  throwOnError: boolean;
  errorColor: string;
  strict: 'ignore';
  output: 'htmlAndMathml';
}> = {
  throwOnError: true,
  errorColor: '#cc0000',
  strict: 'ignore',
  output: 'htmlAndMathml',
};

/** One equation typeset. */
export interface Typeset {
  /** KaTeX's HTML, or a red message when it cannot typeset. */
  html: string;
  /** KaTeX's message when it cannot typeset. */
  error?: string;
}

/**
 * Typesets one equation.
 *
 * @param tex - The TeX between the dollar signs.
 * @param options - display: on its own line.
 * @returns The HTML; on failure a `<span class="katex-error" style="color:#cc0000">` holding
 *   KaTeX's message (never the bare TeX), with the TeX in its title, and the message.
 */
export function typesetMath(tex: string, options: { display?: boolean } = {}): Typeset {
  try {
    return { html: katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode: options.display ?? false }) };
  } catch (e) {
    // Anything but a mistake in the TeX is a bug, and is not hidden behind a red message.
    if (!(e instanceof katex.ParseError)) throw e;
    const error = e.message;
    const html = `<span class="katex-error" style="color:${KATEX_OPTIONS.errorColor}" title="${escapeHtml(tex)}">${escapeHtml(error)}</span>`;
    return { html, error };
  }
}

/** Escapes text for HTML content and for a quoted attribute. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
