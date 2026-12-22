/**
 * The site's step for links to files beside a page.
 *
 * Node-only; runs in the docs plugin's `beforeDefaultRemarkPlugins`, after the reading rules and
 * before Docusaurus resolves links.
 *
 * - A link to another page of the site (`[last week](26-12-14.md)`: a Markdown file right in the
 *   folder of pages) is left to Docusaurus, which leads it to that page's address.
 * - A link to any other Markdown file (`[my notes](notes/x.md)`) is left as its text: such a file
 *   is never a page of the site and never served, so the link could only be broken.
 * - A link to any other file beside the page (`[the clip](media/clip.mp4)`) leads to the file's
 *   served address, by the same path rule as images: Docusaurus would otherwise copy the file
 *   into the built site, and the pages' files are never copied into a build.
 * - A link or a picture whose path leaves the served folders (`../../outside.png`) is left as
 *   written: Docusaurus would otherwise copy the file into the site, inline the picture, or stop
 *   the build on a missing one. A picture is read by the reading rules' picture rule
 *   (isTalkImage), so one naming a Markdown file or a folder there stays as written too.
 *
 * By the library's one link rule (linkTarget).
 */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Definition, Nodes, Parent, Root } from 'mdast';
import { isMarkdownLink, linkTarget, PAGE_BASE, pastedAddresses, type LinkPlace } from '@present/components/links';
import { isImageFile, isTalkImage } from '@present/components/reading';
import { FILE_LINK_ATTRIBUTE, FILE_LINK_COMPONENT } from './host/file-link-name';
import { isPageFile } from './list';

/** Where the step finds the pages' files and the address they are served under. */
export interface PageLinkOptions {
  /** The root above the folder of pages (`<root>/talks/<name>`), absolute. */
  root: string;
  /** The name of the folder of pages. */
  name: string;
  /** The address the pages' files are served under, ending in `/`. */
  assetBase: string;
}

/** Whether an address is a served file's: the file address followed by `talks/` or `cache/`. */
function servedAddress(url: string, options: PageLinkOptions): boolean {
  return url.startsWith(`${options.assetBase}talks/`) || url.startsWith(`${options.assetBase}cache/`);
}

/**
 * Returns the address a link to a file leads to as the site's file link (linkTarget): for a file
 * beside the page, the file address followed by the served path, each segment encoded, and the
 * link's query or fragment as written; for a path leaving the served folders, the link as
 * written. Undefined for any other target (an address, a page of the site, a missing file).
 */
function fileHref(url: string, place: LinkPlace, options: PageLinkOptions): string | undefined {
  const target = linkTarget(url, place);
  if (target?.kind === 'outside') return url;
  if (target?.kind !== 'file') return undefined;
  return `${options.assetBase}${target.served.split('/').map(encodeURIComponent).join('/')}${target.rest}`;
}

/**
 * Whether a link leads to another page of the site: a Markdown file right in the folder of
 * pages, named as written (`26-12-14.md`, `./26-12-14.md#results`), that exists.
 */
function isPageLink(url: string, options: PageLinkOptions | undefined): boolean {
  if (!options) return false;
  let name: string;
  try {
    name = decodeURIComponent(url.replace(/[?#].*$/, '')).replace(/^\.\//, '');
  } catch {
    return false;
  }
  if (name.includes('/') || name.includes('\\') || !isPageFile(name)) return false;
  const file = path.join(options.root, 'talks', options.name, name);
  return existsSync(file) && statSync(file).isFile();
}

/**
 * The remark plugin: every link, and every reference link, to a Markdown file that is no page of
 * the site becomes its text; with options, every other link to a file beside the page leads to
 * its served address, and a link or a picture whose path leaves the served folders stays as
 * written (fileHref).
 *
 * @param options - The folder of pages and the file address; without them only Markdown links
 *   are handled, and none is taken for a page.
 */
export default function remarkPageLinks(options?: PageLinkOptions) {
  return (tree: Root): void => {
    const textLink = (url: string): boolean => isMarkdownLink(url) && !isPageLink(url, options);
    const markdownDefinitions = new Set<string>();
    walk(tree, (node) => {
      if (node.type === 'definition' && textLink(node.url)) markdownDefinitions.add(node.identifier);
    });
    replaceIn(tree, (node) => {
      if (node.type === 'link' && textLink(node.url)) return node.children;
      if (node.type === 'linkReference' && markdownDefinitions.has(node.identifier)) return node.children;
      if (node.type === 'definition' && markdownDefinitions.has((node as Definition).identifier)) return [];
      return undefined;
    });
    if (!options) return;
    const place: LinkPlace = { root: options.root, talk: options.name, pageBase: PAGE_BASE };
    walk(tree, (node) => {
      // A picture the reading rules left as written because it leaves the served folders (by the
      // picture rule, whatever it names: a Markdown file, a folder, nothing): Docusaurus's own
      // mark keeps it as written.
      if (node.type === 'image' && isImageFile(node.url) && !isTalkImage(node.url)) node.url = `pathname://${node.url}`;
      else if (node.type === 'html') {
        // A pasted link the reading rules pointed at a served file, or one whose path leaves the
        // served folders, is marked, so the page's `a` keeps the address as it is (Docusaurus's
        // would put the site's in front).
        const marked = pastedAddresses(node.value).filter(
          (a) => a.tag === 'a' && a.name === 'href' && (servedAddress(a.url, options) || linkTarget(a.url, place)?.kind === 'outside'),
        );
        node.value = marked.reduceRight((value, a) => `${value.slice(0, a.index)}${FILE_LINK_ATTRIBUTE} ${value.slice(a.index)}`, node.value);
      }
    });
    const definitions = new Map<string, Definition>();
    walk(tree, (node) => {
      if (node.type === 'definition') definitions.set(node.identifier, node);
    });
    replaceIn(tree, (node) => {
      const target =
        node.type === 'link' ? node : node.type === 'linkReference' ? definitions.get(node.identifier) : undefined;
      if (!target || !('children' in node) || isPageLink(target.url, options)) return undefined;
      const href = fileHref(target.url, place, options);
      return href ? [plainAnchor(href, target.title, node.children as Parent['children'])] : undefined;
    });
  };
}

/**
 * The site's file link, a plain `<a href>`: Docusaurus's own link, which every `a` of the page
 * becomes, would copy the file into the build or put the site's address in front of the served
 * one, and check it as a page of the site.
 */
function plainAnchor(href: string, title: string | null | undefined, children: Parent['children']): Nodes {
  const attributes = [{ type: 'mdxJsxAttribute', name: 'href', value: href }];
  if (title) attributes.push({ type: 'mdxJsxAttribute', name: 'title', value: title });
  return { type: 'mdxJsxTextElement', name: FILE_LINK_COMPONENT, attributes, children } as unknown as Nodes;
}

/** Calls visit on every node of the tree, depth first. */
function walk(node: Nodes, visit: (node: Nodes) => void): void {
  visit(node);
  if ('children' in node) for (const child of node.children) walk(child as Nodes, visit);
}

/** Replaces, in every parent, each child for which replace returns nodes, by those nodes. */
function replaceIn(node: Nodes, replace: (node: Nodes) => Nodes[] | undefined): void {
  if (!('children' in node)) return;
  const parent = node as Parent;
  parent.children = parent.children.flatMap((child) => {
    replaceIn(child as Nodes, replace);
    return (replace(child as Nodes) ?? [child]) as Parent['children'];
  });
}
