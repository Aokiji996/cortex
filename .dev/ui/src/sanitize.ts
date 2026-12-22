// The second guard on a rendered doc (markdown.ts is the first): whatever the markup holds, only
// the page's own few tags and attributes reach the page, a link leads only to a place of the page,
// to a web address or to a PDF's page or an item in Zotero (markdown.ts's ZOTERO, matched whole), and a picture comes only from the hub's `asset` request for this doc (also the
// further places a wiki embed's picture is tried at, `data-try`; and, for a progress page, from the hub's `media` request for its
// project). A component call of a progress page keeps the name of its component (`data-call`), one of the library's. A direction control's mark
// (`span.bidi[data-bidi][title]`, text.ts) is let through with one of the marks' names.
// Browser only.
import DOMPurify from 'dompurify';
import { isAnnotationColour, ZOTERO } from './markdown.ts';
import { TURN_NAMES } from './text.ts';

export const sanitizer = () => DOMPurify(window);

const TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 's', 'del', 'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'br', 'span', 'div', 'sup', 'sub', 'mark', 'details', 'summary', 'dl', 'dt', 'dd', 'figcaption'];
const ATTRS = ['href', 'src', 'alt', 'title', 'class', 'target', 'rel', 'loading', 'style', 'start', 'data-lang', 'data-cols', 'data-on', 'data-l', 'data-math',
  'data-diagram', 'data-diagram-source', 'data-call', 'data-nodiff', 'data-try', 'data-bidi', 'open'];

const URIS = /^(?:(?:https?|mailto|zotero):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/** `pictures`: the start of the hub's address of this doc's pictures; a picture from anywhere else is dropped. `media`:
 *  for a progress page, the start of the hub's address of its project's media, where its pictures may come from too. */
export function sanitize(html: string, pictures: string, media = ''): string {
  const purify = sanitizer();
  purify.addHook('uponSanitizeAttribute', (node, data) => {
    if (node.nodeName === 'MARK' && (data.attrName !== 'class' || !isAnnotationColour(data.attrValue))) data.keepAttr = false;
    if (data.attrName === 'open' && (node.nodeName !== 'DETAILS' || data.attrValue !== '')) data.keepAttr = false;
    if (data.attrName === 'style' && !/^text-align:(left|right|center)$/.test(data.attrValue)) data.keepAttr = false;
    if (data.attrName === 'data-l' && !/^\d+-\d+$/.test(data.attrValue)) data.keepAttr = false;
    if (data.attrName === 'data-call' && !/^(chart|svg|html|splat|pointcloud|video|compare)$/.test(data.attrValue)) data.keepAttr = false;
    if (data.attrName === 'data-math' && !/^(inline|display)$/.test(data.attrValue)) data.keepAttr = false;
    if ((data.attrName === 'data-diagram' || data.attrName === 'data-diagram-source' || data.attrName === 'data-nodiff') && data.attrValue !== '') data.keepAttr = false;
    // a direction control's mark (text.ts): only on a span of class bidi, and only with one of the marks' names
    if (data.attrName === 'data-bidi' && (!TURN_NAMES.includes(data.attrValue) || node.nodeName !== 'SPAN')) data.keepAttr = false;
  });
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'A') {
      const href = node.getAttribute('href') ?? '';
      if (href && !/^(#\/|https?:|mailto:)/i.test(href) && !ZOTERO.test(href)) node.removeAttribute('href');
      if (/^https?:/i.test(href)) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
      else node.removeAttribute('target');
    } else if (node.nodeName === 'IMG') {
      const src = node.getAttribute('src') ?? '';
      if (!(pictures && src.startsWith(pictures)) && !(media && src.startsWith(media))) node.remove();
      else if (node.hasAttribute('data-try') && !(node.getAttribute('data-try') ?? '').split(' ').every((u) => u.startsWith(pictures))) node.removeAttribute('data-try');
    } else if (node.hasAttribute('data-try')) {
      node.removeAttribute('data-try');
    }
  });
  // DOMPurify's own list of addresses, with zotero: beside the web's (the hook above keeps only ZOTERO's of that scheme)
  return purify.sanitize(html, { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTRS, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, ALLOWED_URI_REGEXP: URIS });
}
