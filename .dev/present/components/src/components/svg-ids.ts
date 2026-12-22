/**
 * Makes the internal names of an SVG placed inside a page unique to it.
 *
 * Two inline SVGs that share an id (`<marker id="arrow">`, a gradient) resolve `url(#arrow)` to
 * the first one on the page, so one figure's arrows or fills break another's.
 */

/**
 * Prefixes every id of an SVG text and rewrites every reference to it.
 *
 * @param svg - The SVG text.
 * @param prefix - A prefix unique on the page, safe in an id (`pp-r1-`).
 * @returns The SVG with each `id="x"` as `id="<prefix>x"` and each reference — `url(#x)` in
 *   attributes and in `style` elements, `href="#x"`, `xlink:href="#x"`, and `#x` selectors in
 *   `style` elements — rewritten to match; references to ids the SVG does not define are left
 *   alone.
 */
export function uniquifySvgIds(svg: string, prefix: string): string {
  // The defined ids first, so only references to them move.
  const ids = new Set([...svg.matchAll(ID_ATTR)].map((m) => m[3]));
  const moved = (name: string) => (ids.has(name) ? prefix + name : name);
  return svg
    .replace(ID_ATTR, (_whole, space: string, quote: string, name: string) => `${space}id=${quote}${moved(name)}${quote}`)
    .replace(URL_REF, (_whole, quote: string, name: string) => `url(${quote}#${moved(name)}${quote})`)
    .replace(HREF_REF, (_whole, attribute: string, quote: string, name: string) => `${attribute}#${moved(name)}${quote}`)
    // Inside a style element every `#name` of a defined id is a selector or an already moved
    // `url(#…)`, whose new name is not a defined id and so stays.
    .replace(STYLE_ELEMENT, (_whole, open: string, css: string, close: string) =>
      open + css.replace(/#([A-Za-z_][\w-]*)/g, (_hash, name: string) => `#${moved(name)}`) + close,
    );
}

/** An `id` attribute, as a whole attribute (never `data-id`): its leading space, quote, value. */
const ID_ATTR = /(\s)id\s*=\s*(["'])(.*?)\2/g;
/** A `url(#x)` reference, quoted or not. */
const URL_REF = /url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g;
/** An `href="#x"` or `xlink:href="#x"` reference: the attribute up to its quote, the name, the quote. */
const HREF_REF = /(\b(?:xlink:)?href\s*=\s*(["']))#([^"']+)\2/g;
/** A style element: its opening tag, its CSS, its closing tag. */
const STYLE_ELEMENT = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g;
