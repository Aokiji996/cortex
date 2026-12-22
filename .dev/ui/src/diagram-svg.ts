// The drawn SVG's allow-list: what pele returns is cleaned before it enters the doc. Taken whole from the old page.
import { sanitizer } from './sanitize.ts';

// KEEP_CONTENT is false, so DOMPurify needs #text explicitly for labels and descriptions.
export const diagramTags = 'svg g path rect circle ellipse line polyline polygon text tspan title desc defs marker lineargradient radialgradient stop clippath a #text'.split(' ');
const svgAttrs = new Set(('xmlns viewbox width height x y x1 y1 x2 y2 cx cy r rx ry d points dx dy transform preserveaspectratio ' +
  'text-anchor dominant-baseline alignment-baseline baseline-shift font-size font-weight font-family font-style text-decoration ' +
  'fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin ' +
  'stroke-miterlimit opacity vector-effect paint-order gradientunits gradienttransform offset stop-color stop-opacity ' +
  'markerwidth markerheight markerunits orient refx refy marker-start marker-mid marker-end clip-path patternunits ' +
  'class id role aria-roledescription aria-labelledby aria-describedby style href data-id').split(' '));
const svgStyles = new Set(('color fill fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap ' +
  'stroke-linejoin opacity rx ry font font-size font-family font-style font-weight letter-spacing word-spacing text-decoration ' +
  'text-transform direction stop-color stop-opacity').split(' '));
const cssFunctions = /^(?:var|rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)$/i;
const safeCss = (value: string) => /^[\p{L}\w#%.,+'" /()-]+$/u.test(value) &&
  [...value.matchAll(/([\w-]*)\s*\(/g)].every(([, name]) => cssFunctions.test(name ?? '')) &&
  [...value.matchAll(/var\(\s*([\w-]*)/gi)].every(([, name]) => /^--(?:pele-|_)/.test(name ?? ''));

/** The SVG drawing's attribute policy, applied to decoded attributes by DOMPurify. */
export function diagramAttribute(tag: string, name: string, raw: string, prefix: string): string | undefined {
  if (!svgAttrs.has(name)) return;
  const value = raw.trim();
  const local = (id: string) => id.startsWith(prefix + '-') && /^[\w-]+$/.test(id);
  if (name === 'href') {
    if (tag !== 'a' || /[\s\u0000-\u001f\u007f\\]/.test(value)) return;
    if (/^(?:#\/|mailto:.+)/i.test(value)) return value;
    if (/^https?:\/\/[^/]/i.test(value) && URL.canParse(value)) return value;
    return;
  }
  // the name pele gives a part (a node's id, an edge's): read by the page alone, to find the part's words in the source
  if (name === 'data-id') return raw.length <= 200 ? raw : undefined;
  if (name === 'xmlns') return value === 'http://www.w3.org/2000/svg' ? value : undefined;
  if (name === 'id') return local(value) ? value : undefined;
  if (name === 'aria-labelledby' || name === 'aria-describedby') return value.split(/\s+/).every(local) ? value : undefined;
  if (name === 'class') return value.split(/\s+/).filter(c => /^pele(?:-[\w-]+)?$/.test(c)).join(' ') || undefined;
  if (name === 'style') return value.split(';').flatMap(declaration => {
    const [property, val = ''] = declaration.split(':').map(s => s.trim());
    return property && (svgStyles.has(property) || /^--_(?:bg|fg|m|l|s|a|b|c|r|fm|tw|hw|w)$|^--pele-series-[1-8]$/.test(property)) && safeCss(val)
      ? [`${property}:${val}`] : [];
  }).join(';') || undefined;
  if (/^(fill|stroke|stop-color|marker-(start|mid|end)|clip-path)$/.test(name)) {
    const ref = /^url\(#([\w-]+)\)(?:\s+(.+))?$/.exec(value);
    if (!ref) return safeCss(value) ? value : undefined;
    const [, id, fallback] = ref;
    return local(id!) && (fallback === undefined || ((name === 'fill' || name === 'stroke') && safeCss(fallback))) ? value : undefined;
  }
  return value;
}

/** Return a detached SVG drawing. Script, HTML, external resources and arbitrary CSS never enter the doc. */
export function sanitizeDiagramSvg(svg: string, prefix: string): SVGSVGElement {
  const purify = sanitizer();
  if (!purify.isSupported) throw new Error('This browser cannot clean an SVG drawing.');
  const namespace = 'http://www.w3.org/2000/svg';
  // Inert template contents run no handlers and load no images. Chrome still reports handler
  // attributes to CSP during parsing. Pele's output contains no handler attributes.
  const template = document.implementation.createHTMLDocument('').createElement('template');
  template.innerHTML = svg;
  const drawing = template.content.firstElementChild;
  if (!drawing || drawing.localName !== 'svg' || drawing.namespaceURI !== namespace) throw new Error('Pele did not return an SVG drawing.');
  purify.addHook('uponSanitizeAttribute', (node, attr) => {
    const value = diagramAttribute(node.nodeName.toLowerCase(), attr.attrName, attr.attrValue, prefix);
    if (value === undefined) attr.keepAttr = false;
    else attr.attrValue = value;
  });
  purify.addHook('afterSanitizeAttributes', node => {
    if (node.localName === 'a' && /^https?:/i.test(node.getAttribute('href') ?? '')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  purify.sanitize(drawing, { ALLOWED_TAGS: diagramTags, ALLOWED_ATTR: [...svgAttrs], ALLOWED_NAMESPACES: [namespace],
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, KEEP_CONTENT: false, IN_PLACE: true });
  return document.importNode(drawing as SVGSVGElement, true);
}
