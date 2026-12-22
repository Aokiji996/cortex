/**
 * Where a talk's links lead: one rule for the deck's link step, the page's link step, the
 * reading rules' pasted addresses and the commands that report a link leading nowhere.
 *
 * Node-only (looks on disk). A link is read from the talk's folder, as written in the talk file,
 * and leads to the same place on the page and in the deck:
 *
 * - a web address (a scheme, `//…`), an anchor or a query alone: as written;
 * - a Markdown file, relative or a site address: never served, so a Markdown link shows as its
 *   text and a pasted one leads nowhere (the commands report it);
 * - a site address (`/…`): as written; the commands check that it names a page;
 * - a folder (its path ends in `/`, is `.` or `..`, or names a folder on disk): the site address
 *   it names from the talk's page (`<pageBase><talk>/`: `../beta/` is `/docs/beta/`);
 * - a file beside the talk, under `talks/`: its served address;
 * - a path that leaves `talks/`, on disk or not: as written, leading nowhere, never copied into a
 *   build (check reports it; the commands also report one that names nothing on disk);
 * - nothing on disk: as written, leading nowhere (the commands report it).
 */
import { statSync, type Stats } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isWebAddress } from './address';
import { isMarkdownFile, servedPath } from './cache';

/** The site address the talks' pages are under, as the local server and an export serve them. */
export const PAGE_BASE = '/docs/';

/** Where a talk's link is read from. */
export interface LinkPlace {
  /** The code root. */
  root: string;
  /** The talk's folder name under `talks/`. */
  talk: string;
  /** The site address the talks' pages are under, ending in `/`: PAGE_BASE, or a site's own. */
  pageBase: string;
}

/** Where a link leads (linkTarget). */
export type LinkTarget =
  | { kind: 'markdown' }
  | { kind: 'site' }
  /** `page`: the site address, the link's query and fragment kept. */
  | { kind: 'folder'; page: string }
  /** `served`: the file's served path (servedPath); `rest`: the link's query and fragment, as written. */
  | { kind: 'file'; served: string; rest: string }
  /** A path that leaves `talks/`; `onDisk`: whether it names something on disk. */
  | { kind: 'outside'; onDisk: boolean }
  | { kind: 'missing' };

/** Decodes a link's path, or returns it as written when an escape is malformed. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Whether a link is read from the talk's folder or the site: no web address (isWebAddress), not `#…` or `?…`. */
function isLocal(url: string): boolean {
  return !isWebAddress(url) && !/^[#?]/.test(url);
}

/** Whether a link names a Markdown file (isMarkdownFile), relative or a site address. */
export function isMarkdownLink(url: string): boolean {
  return isLocal(url) && isMarkdownFile(decoded(url.split(/[?#]/)[0]));
}

/**
 * Returns where a talk's link leads, by the rule above.
 *
 * @param url - The link's target as written.
 * @param place - The code root, the talk and the site address of its pages.
 * @returns undefined for a web address, an anchor or a query alone; else the target.
 */
export function linkTarget(url: string, place: LinkPlace): LinkTarget | undefined {
  if (!isLocal(url)) return undefined;
  if (isMarkdownLink(url)) return { kind: 'markdown' };
  if (url.startsWith('/')) return { kind: 'site' };
  const [, filePart, rest] = /^([^?#]*)(.*)$/s.exec(url) as RegExpExecArray;
  const path = decoded(filePart);
  const stat = statOf(join(place.root, 'talks', place.talk, path));
  if (path.endsWith('/') || /(^|\/)\.\.?$/.test(path) || stat?.isDirectory()) {
    const page = new URL(`${place.pageBase}${encodeURIComponent(place.talk)}/`, 'http://site');
    return { kind: 'folder', page: `${new URL(filePart, page).pathname}${rest}` };
  }
  const talks = join(place.root, 'talks');
  const fromTalks = relative(talks, join(talks, place.talk, path));
  if (fromTalks === '..' || fromTalks.startsWith(`..${sep}`)) return { kind: 'outside', onDisk: stat !== undefined };
  if (!stat) return { kind: 'missing' };
  if (!stat.isFile()) return undefined;
  try {
    return { kind: 'file', served: servedPath(place.root, place.talk, path), rest };
  } catch {
    return undefined;
  }
}

/** A path's entry on disk; a missing path has none. */
function statOf(path: string): Stats | undefined {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}

/** One `src` or `href` of pasted HTML. */
export interface PastedAddress {
  name: 'src' | 'href';
  /** The name of the tag it is written on, in lower case (`a`, `img`). */
  tag: string;
  /** The value, as written. */
  url: string;
  /** Where the attribute starts in the HTML. */
  index: number;
}

/** One address a picture pasted as HTML is given: its `src`, one candidate of its `srcset`, or its `poster`. */
export interface PastedPicture {
  name: 'src' | 'srcset' | 'poster';
  /** The name of the tag it is written on, in lower case (`img`, `source`, `video`). */
  tag: string;
  /** The address, as written. */
  url: string;
  /** Where the attribute starts in the HTML. */
  index: number;
  /** Where its tag starts in the HTML; the addresses of one tag share it. */
  tagIndex: number;
  /** A srcset candidate's density or width as written (`2x`, `640w`); empty when it has none, and for a src or a poster. */
  descriptor: string;
}

/** An attribute of pasted HTML with where its value is written: from its quote, or its first letter, to its end. */
interface ScannedAttribute {
  name: string;
  tag: string;
  url: string;
  index: number;
  tagIndex: number;
  valueStart: number;
  valueEnd: number;
  quote: string | undefined;
}

/** A pasted `src` or `href` with where its value is written. */
type ScannedAddress = ScannedAttribute & PastedAddress;

/** The attributes that are a pasted tag's address. */
const ADDRESSES: ReadonlySet<string> = new Set(['src', 'href']);

/** The attributes that give a pasted picture an address. */
const PICTURE_ATTRIBUTES: ReadonlySet<string> = new Set(['src', 'srcset', 'poster']);

/** An HTML comment, to its end or the end of the text. */
const COMMENT = /<!--[\s\S]*?(?:-->|$)/y;

/** A tag's start: `<` and its name. */
const TAG = /<[a-z][^\s/>]*/iy;

/**
 * Tags whose content a browser reads as text up to their closing tag, never as tags: a script, a
 * style, a text box, a title, and an inline frame, an xmp, a noscript, a noembed and a noframes
 * block (a noscript's content is never drawn where scripts run, as in every deck and page).
 */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'xmp', 'noscript', 'noembed', 'noframes']);

/**
 * One attribute inside a tag: the space before it, its name, then `=` and the value's quote, the
 * quoted value, or the bare value (up to a space or `>`, an `=` of its query kept, as a browser
 * reads it).
 */
const ATTRIBUTE = /[\s/]*([^\s"'>\/=]+)(?:\s*=\s*(?:(["'])([\s\S]*?)\2|([^\s"'<>`]+)))?/y;

/** Every `src` and `href` of pasted HTML, as scanAttributes reads them. */
function scanAddresses(html: string): ScannedAddress[] {
  return scanAttributes(html, ADDRESSES) as ScannedAddress[];
}

/**
 * Every attribute of pasted HTML named in `names`, as a browser reads them: attributes of a tag
 * only, never words inside an attribute's value, between tags (`&lt;a href=…&gt;` is text), inside
 * a script, a style, a text box, a title or another tag whose content is text (RAW_TEXT), or in a
 * comment; never a `data-src` or `data-href`.
 */
function scanAttributes(html: string, names: ReadonlySet<string>): ScannedAttribute[] {
  const found: ScannedAttribute[] = [];
  let at = 0;
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next < 0) break;
    COMMENT.lastIndex = next;
    const comment = COMMENT.exec(html);
    if (comment) {
      at = next + comment[0].length;
      continue;
    }
    TAG.lastIndex = next;
    const tag = TAG.exec(html);
    if (!tag) {
      at = next + 1;
      continue;
    }
    at = next + tag[0].length;
    for (;;) {
      ATTRIBUTE.lastIndex = at;
      const attribute = ATTRIBUTE.exec(html);
      if (!attribute || attribute[0] === '') break;
      at += attribute[0].length;
      const [whole, name, quote, quoted, bare] = attribute;
      const lower = name.toLowerCase();
      if (names.has(lower) && (quoted ?? bare) !== undefined) {
        const tagName = tag[0].slice(1).toLowerCase();
        const value = quoted ?? bare ?? '';
        const valueEnd = attribute.index + whole.length;
        const valueStart = valueEnd - value.length - (quote ? 2 : 0);
        found.push({ name: lower, tag: tagName, url: value, index: attribute.index + whole.indexOf(name), tagIndex: next, valueStart, valueEnd, quote });
      }
    }
    // The tag's end; a tag left open runs to the end of the text.
    const end = html.indexOf('>', at);
    at = end < 0 ? html.length : end + 1;
    const tagName = tag[0].slice(1).toLowerCase();
    if (RAW_TEXT.has(tagName)) {
      const close = html.slice(at).search(new RegExp(`</${tagName}[\\s/>]`, 'i'));
      at = close < 0 ? html.length : at + close;
    }
  }
  return found;
}

/** A script, a style, a text box, a title or another tag of RAW_TEXT that pasted HTML leaves open (openRawText). */
export interface OpenRawText {
  /** Its tag's name, in lower case (`style`). */
  tag: string;
  /** Where its tag starts in the HTML; -1 when it was open before the HTML began. */
  index: number;
}

/**
 * Follows the script, style, text box, title and other tags of RAW_TEXT in pasted HTML, as a browser
 * reads them, and says which one the HTML leaves open at its end: a browser, and the docs
 * program, read everything after it as its content.
 *
 * @param html - Pasted HTML.
 * @param open - The tag the HTML before it left open, if any, so HTML that comes in pieces (the
 *   tags of a sentence, handed over one by one) is followed as one.
 * @returns The tag left open, or undefined when every one is closed.
 */
export function openRawText(html: string, open?: string): OpenRawText | undefined {
  let at = 0;
  if (open !== undefined) {
    const close = html.search(new RegExp(`</${open}[\\s/>]|</${open}$`, 'i'));
    if (close < 0) return { tag: open, index: -1 };
    at = close + 2;
  }
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next < 0) break;
    COMMENT.lastIndex = next;
    const comment = COMMENT.exec(html);
    if (comment) {
      at = next + comment[0].length;
      continue;
    }
    TAG.lastIndex = next;
    const tag = TAG.exec(html);
    if (!tag) {
      at = next + 1;
      continue;
    }
    at = next + tag[0].length;
    for (;;) {
      ATTRIBUTE.lastIndex = at;
      const attribute = ATTRIBUTE.exec(html);
      if (!attribute || attribute[0] === '') break;
      at += attribute[0].length;
    }
    const end = html.indexOf('>', at);
    at = end < 0 ? html.length : end + 1;
    const name = tag[0].slice(1).toLowerCase();
    if (!RAW_TEXT.has(name)) continue;
    const close = html.slice(at).search(new RegExp(`</${name}[\\s/>]|</${name}$`, 'i'));
    if (close < 0) return { tag: name, index: next };
    at += close + 2;
  }
  return undefined;
}

/**
 * The `src` and `href` of pasted HTML, in order: a tag's attributes only, never text, a comment
 * or the content of a script, a style, a text box, a title or another tag of RAW_TEXT.
 */
export function pastedAddresses(html: string): PastedAddress[] {
  return scanAddresses(html).map(({ name, tag, url, index }) => ({ name, tag, url, index }));
}

/**
 * The addresses pasted HTML gives its pictures, in order, read as pastedAddresses reads a tag:
 * each `src`, each candidate's address in a `srcset` (`small.png 1x, big.png 2x`), each `poster`.
 */
export function pastedPictures(html: string): PastedPicture[] {
  return scanAttributes(html, PICTURE_ATTRIBUTES).flatMap(({ name, tag, url, index, tagIndex }) =>
    (name === 'srcset' ? srcsetCandidates(url) : [{ address: url, descriptor: '' }]).map(({ address, descriptor }) => ({
      name: name as PastedPicture['name'],
      tag,
      url: address,
      index,
      tagIndex,
      descriptor,
    })),
  );
}

/**
 * The candidates of a srcset, as a browser splits them: an address runs to a space, the commas
 * at its end dropped, so a comma inside it (`data:image/png;base64,…`) is kept; its descriptors
 * run to the next comma outside parentheses.
 */
function srcsetCandidates(srcset: string): { address: string; descriptor: string }[] {
  const candidates: { address: string; descriptor: string }[] = [];
  let at = 0;
  while (at < srcset.length) {
    while (at < srcset.length && /[\s,]/.test(srcset[at])) at++;
    const start = at;
    while (at < srcset.length && !/\s/.test(srcset[at])) at++;
    const written = srcset.slice(start, at);
    const address = written.replace(/,+$/, '');
    const described = at;
    // An address ending in a comma has no descriptors.
    if (address === written) {
      for (let depth = 0; at < srcset.length && (srcset[at] !== ',' || depth > 0); at++) {
        if (srcset[at] === '(') depth++;
        else if (srcset[at] === ')' && depth > 0) depth--;
      }
    }
    if (address !== '') candidates.push({ address, descriptor: srcset.slice(described, at).trim() });
  }
  return candidates;
}

/**
 * Rewrites the `src` and `href` of pasted HTML, the ones pastedAddresses gives.
 *
 * @param to - The address a value becomes, or undefined to leave it as written; it is written
 *   between the quote it had, or double quotes when it had none.
 */
export function rewritePastedAddresses(html: string, to: (address: PastedAddress) => string | undefined): string {
  let out = '';
  let last = 0;
  for (const address of scanAddresses(html)) {
    const value = to({ name: address.name, tag: address.tag, url: address.url, index: address.index });
    if (value === undefined) continue;
    const mark = address.quote ?? '"';
    out += `${html.slice(last, address.valueStart)}${mark}${value}${mark}`;
    last = address.valueEnd;
  }
  return out + html.slice(last);
}
