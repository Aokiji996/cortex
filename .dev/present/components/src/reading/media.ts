/**
 * Paths, packed data files (by the table's `data` type), images, diagram blocks and pasted HTML:
 * what a build needs to find a talk's files.
 */
import { statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Root } from 'mdast';
import { hasScheme, isWebAddress } from '../address';
import type { ComponentSpec } from '../registry';
import { diagramKey, diagramServedPaths, isMarkdownFile, servedPath, stillKey, stillServedPath } from '../cache';
import { rewritePastedAddresses } from '../links';
import { DIAGRAM_COMPONENT, IMAGE_COMPONENT, type Warning } from './index';
import { jsxAttribute, replaceBottomUp, type AnyNode } from './tree';

/** Where the talk lives. */
export interface MediaContext {
  /** The code root. */
  root: string;
  /** The talk's folder name under `talks/`; undefined for a file outside `talks/`. */
  talk: string | undefined;
  file: string;
  registry: readonly ComponentSpec[];
  /** ReadingOptions.mediaBase, `/` by default, ending in `/`. */
  mediaBase: string;
  /** Lines of the talk file before the text the tree was parsed from (its frontmatter on the
   * docs site), added to every `line`. */
  lineOffset: number;
  /** Whether a call that takes a still picture is given its address; true when absent. */
  stills?: boolean;
}

/**
 * Links a resolved talk to its files, in place.
 *
 * @param tree - The talk after the shared steps.
 * @param context - The code root, the talk and the table.
 *   An image url and a path attribute are files of the talk unless they are web addresses
 *   (isWebAddress: a scheme, or `//…`).
 * @returns A warning for each path servedPath refuses (one that leaves `talks/`), a data file's
 *   included; that path is left as written, and such a data file is not packed. A data file that
 *   does not exist is not packed either: it is given as its served path. Without a talk (a file outside `talks/`), one warning and nothing linked.
 */
export function linkMedia(tree: Root, context: MediaContext): Warning[] {
  const { root, file, talk, lineOffset, mediaBase } = context;
  const warnings: Warning[] = [];
  if (talk === undefined) {
    warnings.push({
      file,
      line: 1 + lineOffset,
      message: `${file} is not inside a talk folder under talks/: its files, diagrams and still pictures are not linked`,
    });
  }
  const lineOf = (node: AnyNode): number => (node.position?.start.line ?? 1) + lineOffset;
  // The cache index is never read here: servedPath consults it for converted media, and
  // pictures have fixed addresses, so a deck built before its pictures needs no rebuild.
  const served = (rel: string, node: AnyNode): string | undefined => {
    if (talk === undefined) return undefined;
    try {
      return servedPath(root, talk, rel);
    } catch (error) {
      warnings.push({ file, line: lineOf(node), message: (error as Error).message });
      return undefined;
    }
  };
  const imports = new Map<string, string>();
  const importOf = (rel: string): string => {
    const specifier = rel.startsWith('./') || rel.startsWith('../') ? rel : `./${rel}`;
    let name = imports.get(specifier);
    if (name === undefined) {
      name = `__present_data_${imports.size}`;
      imports.set(specifier, name);
    }
    return name;
  };

  const linkCall = (node: AnyNode): void => {
    const { name, attributes, content, label, spec } = node.data.call as {
      name: string;
      attributes: Record<string, string>;
      content?: string;
      label?: string;
      spec: ComponentSpec;
    };
    // The attributes are written anew from the call, so a block's label is carried over too.
    const values: Record<string, unknown> = { ...attributes, ...(label === undefined ? {} : { label }) };
    for (const attribute of spec.attributes) {
      if (values[attribute.name] === undefined && attribute.default !== undefined) values[attribute.name] = attribute.default;
    }
    if (talk !== undefined) {
      for (const attribute of spec.attributes) {
        const value = values[attribute.name];
        if (typeof value !== 'string' || isWebAddress(value)) continue;
        // A viewpoint file may not exist until master saves it, so a path is never imported.
        if (attribute.type === 'path') values[attribute.name] = served(value, node) ?? value;
        // A data file is packed only from inside talks/; one that leaves it is reported and left
        // as written. One that does not exist is given as its served path, so the component
        // shows its not-found card where the bundler would stop the build.
        else if (attribute.type === 'data') {
          const src = served(value, node);
          if (src !== undefined) values[attribute.name] = isFile(join(root, src)) ? expression(importOf(value)) : src;
        }
      }
      if (spec.still && context.stills !== false) values.still = stillServedPath(talk, stillKey(name, attributes, content));
    }
    values.line = String(lineOf(node));
    node.attributes = Object.entries(values).map(([key, value]) => jsxAttribute(key, value));
    if (spec.form === 'container') node.children = imagesAsParts(node.children ?? []);
  };

  const link = (node: AnyNode): AnyNode[] | undefined => {
    if (node.data?.call && (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement')) {
      linkCall(node);
      return undefined;
    }
    if (talk === undefined) return undefined;
    if (node.type === 'image' && isImageFile(node.url)) {
      const src = served(imageFile(node.url), node);
      if (src === undefined) return undefined;
      const attributes = [jsxAttribute('src', src), jsxAttribute('alt', node.alt ?? '')];
      if (node.title) attributes.push(jsxAttribute('title', node.title));
      // A picture alone in its paragraph is a figure: with no title, its words are its caption.
      else if (alone.has(node) && node.alt) attributes.push(jsxAttribute('caption', node.alt));
      attributes.push(jsxAttribute('line', String(lineOf(node))));
      return [{ type: 'mdxJsxTextElement', name: IMAGE_COMPONENT, attributes, children: [], position: node.position }];
    }
    if (node.type === 'code' && (node.lang === 'mermaid' || node.lang === 'd2')) {
      const { light, dark } = diagramServedPaths(talk, diagramKey(node.lang, node.value));
      const attributes = [
        jsxAttribute('lang', node.lang),
        jsxAttribute('light', light),
        jsxAttribute('dark', dark),
        jsxAttribute('line', String(lineOf(node))),
      ];
      const caption = fenceCaption(node.meta);
      if (caption) attributes.push(jsxAttribute('caption', caption));
      return [{ type: 'mdxJsxFlowElement', name: DIAGRAM_COMPONENT, attributes, children: [], position: node.position }];
    }
    if (node.type === 'html') {
      node.value = rewritePastedAddresses(node.value as string, ({ url }) => {
        const file = linkedFile(url);
        // A folder is no file: the link leads where it leads from the page (`../beta` a talk's).
        if (file === undefined || isFolder(join(root, 'talks', talk, file))) return undefined;
        const src = served(file, node);
        if (src === undefined) return undefined;
        // The served path as an address, with the query or fragment the address carried; an
        // apostrophe escaped too, since the value may sit between apostrophes.
        const suffix = /[?#].*$/s.exec(url)?.[0] ?? '';
        const path = src.split('/').map((part) => encodeURIComponent(part).replaceAll("'", '%27')).join('/');
        return `${mediaBase}${path}${suffix}`;
      });
    }
    return undefined;
  };

  const alone = new Set(picturesAlone(tree as AnyNode));
  replaceBottomUp(tree as AnyNode, link);
  const esm = [...imports].map(([specifier, name]) => importNode(name, specifier));
  tree.children.unshift(...(esm as Root['children']));
  return warnings;
}

// The web-address rule lives where the browser can import it too: both hosts read it.
export { hasScheme, isWebAddress };

/**
 * The caption a diagram block names after its language (```` ```mermaid caption="…" ````), as
 * `caption="…"`, `caption='…'` or one word; undefined when it names none.
 *
 * @param meta - What stands after the language on the block's first line.
 */
export function fenceCaption(meta: string | null | undefined): string | undefined {
  const m = /(?:^|\s)caption=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+))/.exec(meta ?? '');
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

/**
 * The pictures that stand alone in their paragraph, each a figure of its own; a picture inside a
 * component call (a comparison's item) is none.
 */
export function picturesAlone(tree: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  const walk = (node: AnyNode) => {
    if (node.data?.call) return;
    if (node.type === 'paragraph') {
      const parts = (node.children ?? []).filter((n) => !(n.type === 'text' && n.value.trim() === ''));
      if (parts.length === 1 && parts[0].type === 'image') out.push(parts[0]);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return out;
}

/** Whether an image url names a file of the talk: not a web address (isWebAddress), not a `#` anchor. */
export function isImageFile(url: string): boolean {
  return !isWebAddress(url) && !url.startsWith('#');
}

/**
 * Turns every picture written by reference (`![label][a]` with `[a]: file.png`) into the image
 * line its definition names, in place, so it is read as an image line everywhere: the library's
 * picture, a comparison's item, a file on its own line. A definition pictures use and no link
 * uses is dropped, as its pictures now name its file; any other definition is kept.
 *
 * @param tree - The talk as parsed; a reference with no definition is text already.
 */
export function picturesByReference(tree: Root): void {
  const definitions = new Map<string, AnyNode>();
  const linked = new Set<string>();
  const pictured = new Set<string>();
  const walk = (node: AnyNode) => {
    // The first definition of a label is the one a reference uses.
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if (node.type === 'linkReference') linked.add(node.identifier);
    if (node.type === 'imageReference') pictured.add(node.identifier);
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree as AnyNode);
  replaceBottomUp(tree as AnyNode, (node) => {
    if (node.type === 'definition') return pictured.has(node.identifier) && !linked.has(node.identifier) ? [] : undefined;
    if (node.type !== 'imageReference') return undefined;
    const definition = definitions.get(node.identifier);
    if (!definition) return undefined;
    return [{ type: 'image', url: definition.url, title: definition.title ?? null, alt: node.alt ?? '', position: node.position }];
  });
}

/**
 * Whether a path, read from a talk's folder, stays under `talks/`, as servedPath requires; the
 * talk's own name never decides it.
 */
export function staysInTalks(rel: string): boolean {
  return posix.join('talks/_', rel).startsWith('talks/');
}

/**
 * Whether an image line becomes the library's picture in a talk: it names a file of the talk
 * (isImageFile) whose path stays under `talks/`. Any other image line stays a plain picture.
 */
export function isTalkImage(url: string): boolean {
  return isImageFile(url) && staysInTalks(imageFile(url));
}

/**
 * The file a Markdown link names, percent-decoded and without its query or fragment, or
 * undefined when it names none: an address with a scheme, a site path (`/…`), an anchor or
 * query alone, a folder (a path ending in `/`, `.` or `..`), or a Markdown file (isMarkdownFile), which is
 * never served. A `src` or `href` in pasted HTML names its file by the same rule.
 */
export function linkedFile(url: string): string | undefined {
  if (hasScheme(url) || /^[/#?]/.test(url)) return undefined;
  const path = percentDecoded(url.split(/[?#]/)[0]);
  const folder = path.endsWith('/') || /(^|\/)\.\.?$/.test(path);
  return path === '' || folder || isMarkdownFile(path) ? undefined : path;
}

/** The file an image url names: percent-decoded, without its query or fragment. */
export function imageFile(url: string): string {
  return percentDecoded(url.split(/[?#]/)[0]);
}

/** Whether a path names a file on disk; a missing path names none. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Whether a path names a folder on disk; a missing path names none. */
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** An image url as the file on disk: `my%20plot.png` names `my plot.png`. */
export function percentDecoded(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/**
 * A block component's children with each paragraph holding only images replaced by those
 * images, so the component receives its images as direct children.
 */
function imagesAsParts(children: AnyNode[]): AnyNode[] {
  return children.flatMap((child) => {
    if (child.type !== 'paragraph') return [child];
    const parts = (child.children ?? []).filter((n) => !(n.type === 'text' && n.value.trim() === ''));
    const onlyImages = parts.length > 0 && parts.every((n) => n.type === 'mdxJsxTextElement' && n.name === IMAGE_COMPONENT);
    return onlyImages ? parts.map((n) => ({ ...n, type: 'mdxJsxFlowElement' })) : [child];
  });
}

/** An attribute value naming an imported binding: `{__present_data_0}`. */
function expression(name: string): AnyNode {
  return {
    type: 'mdxJsxAttributeValueExpression',
    value: name,
    data: {
      estree: {
        type: 'Program',
        sourceType: 'module',
        body: [{ type: 'ExpressionStatement', expression: { type: 'Identifier', name } }],
      },
    },
  };
}

/** `import <name> from '<specifier>'`, as MDX's import node with its estree. */
function importNode(name: string, specifier: string): AnyNode {
  return {
    type: 'mdxjsEsm',
    value: `import ${name} from ${JSON.stringify(specifier)}`,
    data: {
      estree: {
        type: 'Program',
        sourceType: 'module',
        body: [
          {
            type: 'ImportDeclaration',
            specifiers: [{ type: 'ImportDefaultSpecifier', local: { type: 'Identifier', name } }],
            source: { type: 'Literal', value: specifier, raw: JSON.stringify(specifier) },
          },
        ],
      },
    },
  };
}
