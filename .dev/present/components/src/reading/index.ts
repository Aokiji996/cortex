/**
 * The reading rules: how one talk file is read, the same way by the deck build, the docs build,
 * the build steps and `check`.
 *
 * Node-only (runs inside each build's Markdown step and inside `check`). The deck and docs builds
 * plug remarkPresent into their Markdown step; the build steps and the full `check` read a talk
 * through parseTalk and talkReferences.
 *
 * What a build receives from remarkPresent, the tree both MDX steps compile:
 *
 *   - A component call is an `mdxJsxFlowElement` (a line or a block) or an `mdxJsxTextElement`
 *     (inside a sentence) named by the table's `component` (`Chart`), each attribute an
 *     `mdxJsxAttribute` holding the text master wrote, defaults filled from the table as text; a `path`
 *     attribute holds its served path (a `.json` viewpoint too), and a `data` attribute an
 *     expression naming the file's parsed content, imported by an `mdxjsEsm` node at the top of
 *     the tree; a web address
 *     (`https:`, `//…`) stays as written. A block component's label is its `label` attribute (the label
 *     paragraph is not among its children), and images alone in a paragraph inside it are its
 *     direct children; a sentence call's label is its children (the label's words); a line call's
 *     label is one paragraph holding them. A component whose table entry has `still` also gets `still`, the fixed served path of its still picture
 *     (stillServedPath of stillKey(name, the attributes as written, and for a block component
 *     its inner text exactly as written)), set whether or not the picture exists yet.
 *   - Every element the rules emit for a call, an image or a diagram block also gets `line`, its
 *     1-based line in the talk file as text, in both targets; the component renders it as
 *     `data-line` on its root so the browser half of `check` can name the line of a component
 *     that fails to draw. `line` is not an attribute master writes: it is never checked, never
 *     listed among a call's attributes, and never part of a still's key.
 *   - Pasted HTML stays an `html` node, each relative `src` / `href` in it rewritten to
 *     mediaBase + its served path.
 *   - An image, a picture written by reference included, is an `mdxJsxTextElement` named
 *     IMAGE_COMPONENT with `src` (the served path), `alt`
 *     and, when written, `title`; with no title, a picture alone in its paragraph gets its words
 *     as `caption`. A `mermaid` or `d2` block is an `mdxJsxFlowElement` named
 *     DIAGRAM_COMPONENT with `lang`, `light` and `dark`, the fixed served paths of its pictures
 *     (diagramServedPaths of diagramKey(lang, code)), set whether or not they exist yet, and
 *     `caption` when its first line names one (```` ```mermaid caption="…" ````).
 *   - deck: the top level holds only `Slide` elements (and the imports). Every slide carries
 *     `line`, as text: the line in the talk file of the heading or `---` that opened it, or of
 *     its first node for content before the first opener; the deck renders it as `data-line` on
 *     the slide, so the browser half of `check` names the line of a slide that runs past the
 *     16:9 slide. A slide opened by `#` carries `data-section`; settings become
 *     `data-background-color` and `data-transition`.
 *     Notes render as `<aside class="notes">`, each step as an element with class `fragment`
 *     (a list's items themselves, any other block wrapped in a `div`), a box as
 *     `<div class="present-box present-box-<kind>">` whose first child is its title paragraph
 *     (class `present-box-title`).
 *   - docs: every heading one level down, no thematic breaks, boxes left as the container
 *     directives the site's own box step draws.
 *   - Never the frontmatter node, never a directive of ours.
 */
import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { Root } from 'mdast';
import remarkDirective from 'remark-directive';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified, type Pluggable, type Plugin } from 'unified';
import { REGISTRY, type AttributeSpec, type ComponentSpec } from '../registry';
import { toDeck } from './deck';
import { toDocs } from './docs';
import { checkEquations } from './equations';
import { readFrontmatter } from './frontmatter';
export { projectLine, projectProblem, splitProject, type ProjectPath } from './project';
import { pastedAddresses } from '../links';
import { fenceCaption, imageFile, isImageFile, isWebAddress, linkedFile, linkMedia, picturesAlone, picturesByReference } from './media';
import { resolveCalls } from './resolve';
import { closeRawText, findBreakPitfalls, takeSlideSettings } from './settings';
import type { AnyNode } from './tree';

/** The talk's frontmatter: shared keys plus one block per style. */
export interface Frontmatter {
  title: string;
  author?: string;
  date?: string;
  /**
   * The project, and after `/` the subproject, the talk manager groups the talk under
   * (`_depth/data_gen`); absent when not written or written wrong (a warning then).
   */
  project?: string;
  /** Deck-only settings (`theme`, …). */
  deck?: Record<string, unknown>;
  /** Docs-only settings, lifted into Docusaurus's own keys (`sidebar_label`, …). */
  docs?: Record<string, unknown>;
  [key: string]: unknown;
}

/** One problem the reading rules found, in plain words with its line. */
export interface Warning {
  /** The talk file, as given to the reader. */
  file: string;
  /** 1-based line in the talk file. */
  line: number;
  message: string;
}

/** A talk read but not yet turned into either style. */
export interface Talk {
  file: string;
  frontmatter: Frontmatter;
  /**
   * The parsed tree after the steps both styles share: component calls resolved against the
   * table with their attributes as written, unknown names put back as typed, unknown blocks
   * unwrapped, slide settings taken off their headings, every picture written by reference an
   * image line (picturesByReference). Images, diagram blocks and our blocks are still as parsed;
   * paths are as written.
   */
  tree: Root;
  /** Every problem of the shared steps, in line order (equations are checked by check only). */
  warnings: Warning[];
}

/** Options for reading a talk outside a build. */
export interface TalkOptions {
  /** The table of component names; the library's REGISTRY when absent. */
  registry?: readonly ComponentSpec[];
}

/** Options both builds pass to the reading rules. */
export interface ReadingOptions extends TalkOptions {
  /**
   * `deck` and `docs` are a talk's two styles. `page` is a page that stands for itself (a progress
   * page): read as `docs`, but its headings and its `---` lines stay as written, since no
   * frontmatter title stands above them, and its calls get no still picture, since no build
   * takes one.
   */
  target: 'deck' | 'docs' | 'page';
  /** The code root, for servedPath. */
  root: string;
  /**
   * The talk's folder name under `talks/`. When absent, the folder under `<root>/talks/` that
   * holds the build's file, so one plugin serves a whole site of talks. A file outside
   * `<root>/talks/<talk>/` gets one warning, never an error: its paths, diagrams and stills are
   * left without served paths.
   */
  talk?: string;
  /**
   * The address `talks/` and `cache/` are served under, as the built page sees it; `/` when
   * absent, a trailing `/` added when missing. Only pasted HTML uses it: a relative `src` or
   * `href` there becomes mediaBase + its served path, since HTML never passes through a host's
   * assetUrl. Components get served paths and apply assetUrl themselves.
   */
  mediaBase?: string;
}

/** One of our blocks or one of the site's boxes, for the syntax reference. */
export interface BlockSpec {
  /** The name master types: `speaker` in `:::speaker`. */
  name: string;
  /** One line for the syntax reference. */
  description: string;
}

/** One component call in a talk. */
export interface CallRef {
  /** The directive name as written (`splat`). */
  name: string;
  /**
   * The attributes the component has, exactly as written, before defaults; what stillKey takes.
   * An attribute the component does not have is reported and left out.
   */
  attributes: Record<string, string>;
  /**
   * A block component's inner text, exactly as written between its marker lines (joined by
   * line breaks, no trailing one); absent for a line or sentence call. stillKey's third argument.
   */
  content?: string;
  line: number;
}

/** One `mermaid` or `d2` block in a talk. */
export interface DiagramRef {
  lang: 'mermaid' | 'd2';
  /** The block's text exactly as written; what diagramKey takes. */
  code: string;
  line: number;
}

/** One file a talk names. */
export interface FileRef {
  /** The path as written, relative to the talk file; an image or link url percent-decoded. */
  path: string;
  line: number;
  /** The directive name of the call that names it; absent for an image, pasted HTML or a link. */
  call?: string;
  /** The attribute that holds it; absent for an image, pasted HTML or a link. */
  attribute?: string;
}

/** Everything a talk refers to, for the build steps and the full `check`. */
export interface TalkReferences {
  calls: CallRef[];
  diagrams: DiagramRef[];
  files: FileRef[];
}

/**
 * The KaTeX options every equation is typeset with, re-exported from the library's math module
 * so the deck and docs builds hand them to rehype-katex from this Node-safe entry.
 */
export { KATEX_OPTIONS } from '../components/math';

/**
 * The picture rule, for the page's link step: whether an image line names a file of the talk
 * (isImageFile) and whether it becomes the library's picture (isTalkImage: the file's path stays
 * under `talks/`); an image line naming a file that is not a talk picture is left as written. And
 * the web-address rule (isWebAddress: a scheme, or `//…`), for the commands.
 */
export { isImageFile, isTalkImage, isWebAddress } from './media';
export { hidesWhatFollows } from './settings';

/** The component an image becomes; the components index exports it under this name. */
export const IMAGE_COMPONENT = 'Image';

/** The component a `mermaid` or `d2` block becomes; the components index exports it. */
export const DIAGRAM_COMPONENT = 'Diagram';

/**
 * Our blocks: `speaker`, `steps`, `deck-only`, `docs-only`.
 *
 * No name here or in the component table is within one letter of a box name, so a typo can never
 * turn speaker notes into a box the audience sees.
 */
export const BLOCKS: readonly BlockSpec[] = [
  { name: 'speaker', description: 'Speaker notes: shown in the speaker view, never on the slide or the page.' },
  { name: 'steps', description: 'Reveals each bullet, and each other block, on its own click in the deck.' },
  { name: 'deck-only', description: 'Shown only in the deck.' },
  { name: 'docs-only', description: 'Shown only on the page.' },
];

/** The site's boxes, drawn as boxes in both styles: `note`, `tip`, `info`, `warning`, `danger`. */
export const BOXES: readonly BlockSpec[] = [
  { name: 'note', description: 'A box for a side remark.' },
  { name: 'tip', description: 'A box for advice.' },
  { name: 'info', description: 'A box for background information.' },
  { name: 'warning', description: 'A box for something to be careful about.' },
  { name: 'danger', description: 'A box for something that breaks or loses work.' },
];

/**
 * The settings a heading may carry in braces: `background` (a colour) and `transition`
 * (`none`, `fade`, `slide`, `convex`, `concave`, `zoom`).
 */
export const SLIDE_SETTINGS: readonly AttributeSpec[] = [
  { name: 'background', type: 'string', description: "The slide's background colour (`#123456`, `navy`)." },
  {
    name: 'transition',
    type: { oneOf: ['none', 'fade', 'slide', 'convex', 'concave', 'zoom'] },
    description: 'How the slide comes in.',
  },
];

/**
 * The syntax a talk is parsed with, in order: frontmatter, directives (remark-directive 3.0.1),
 * tables, `$` equations.
 *
 * parseTalk parses with it; the deck's MDX step puts it before remarkPresent. The docs site
 * brings its own directives and tables, and adds the equations itself.
 */
export const talkSyntax: readonly Pluggable[] = [
  [remarkFrontmatter, ['yaml']],
  remarkDirective,
  remarkGfm,
  remarkMath,
];

/**
 * Reads a talk file through the shared rules.
 *
 * @param source - The talk file's text.
 * @param file - Its path, used in warnings.
 * @param options - The table of names to read against.
 * @returns The talk; problems are in its warnings, never thrown.
 */
export function parseTalk(source: string, file: string, options?: TalkOptions): Talk {
  const registry = options?.registry ?? REGISTRY;
  const tree = unified()
    .use(remarkParse)
    .use(talkSyntax as Pluggable[])
    .parse(source) as Root;
  const { frontmatter, warnings } = readFrontmatter(tree, file);
  warnings.push(...sharedSteps(tree, source, file, registry));
  return { file, frontmatter, tree, warnings: byLine(warnings) };
}

/** The steps every reader runs after the frontmatter, in order; their warnings with file and line. */
function sharedSteps(tree: Root, source: string, file: string, registry: readonly ComponentSpec[]): Warning[] {
  picturesByReference(tree);
  return [
    ...resolveCalls(tree, { source, file, registry }),
    ...takeSlideSettings(tree, file),
    ...findBreakPitfalls(tree, source, file),
    ...closeRawText(tree, file),
  ];
}

/** The warnings in line order; warnings on one line keep their order. */
function byLine(warnings: Warning[]): Warning[] {
  return [...warnings].sort((a, b) => a.line - b.line);
}

/**
 * The reading rules as one remark plugin, for the deck's MDX step and the docs site's
 * `beforeDefaultRemarkPlugins`.
 *
 * Expects directives (remark-directive 3.0.1) to be parsed already. Every warning is reported
 * on the build's file as a message, never as a failure; frontmatter problems are left to check,
 * because the docs site hands the plugin the talk without its frontmatter. The tree it leaves is
 * described in this module's header.
 */
export const remarkPresent: Plugin<[ReadingOptions], Root> = function remarkPresent(options) {
  const registry = options.registry ?? REGISTRY;
  const base = options.mediaBase ?? '/';
  const mediaBase = base.endsWith('/') ? base : `${base}/`;
  return (tree, file) => {
    // The frontmatter never reaches a slide or the page.
    tree.children = tree.children.filter((node) => node.type !== 'yaml');
    const path = file.path || undefined;
    const source = String(file.value);
    const talk = options.talk ?? talkOfFile(options.root, path);
    const lineOffset = lineOffsetOf(path, source);
    const name = path ?? '';
    const shared = sharedSteps(tree, source, name, registry).map((w) => ({ ...w, line: w.line + lineOffset }));
    const page = options.target === 'page';
    const media = linkMedia(tree, { root: options.root, talk, file: name, registry, mediaBase, lineOffset, stills: !page });
    if (options.target === 'deck') toDeck(tree);
    else toDocs(tree, page);
    for (const warning of byLine([...shared, ...media])) {
      file.message(warning.message, { line: warning.line, column: 1 });
    }
  };
};

/** The folder under `<root>/talks/` that holds the file, or undefined for a file outside it. */
function talkOfFile(root: string, path: string | undefined): string | undefined {
  if (!path) return undefined;
  const parts = relative(resolve(root), resolve(path)).split(sep);
  return parts.length >= 3 && parts[0] === 'talks' && parts[1] !== '..' ? parts[1] : undefined;
}

/**
 * The lines of the talk file before the text received: the docs site hands the plugin the talk
 * without its frontmatter, so the file on disk ends with the text received; else 0.
 */
function lineOffsetOf(path: string | undefined, source: string): number {
  if (!path) return 0;
  let disk: string;
  try {
    disk = readFileSync(path, 'utf8');
  } catch {
    return 0;
  }
  if (disk === source || !disk.endsWith(source)) return 0;
  return disk.slice(0, disk.length - source.length).split('\n').length - 1;
}

/**
 * Returns every problem the reading half of `check` reports for a talk, in line order.
 *
 * The reading warnings of parseTalk plus the equation checks; the full `check` adds missing
 * files and media still to convert from talkReferences.
 *
 * @param source - The talk file's text.
 * @param file - Its path, used in the warnings.
 * @param options - The table of names to read against.
 */
export function checkTalkSource(source: string, file: string, options?: TalkOptions): Warning[] {
  try {
    const talk = parseTalk(source, file, options);
    return byLine([...talk.warnings, ...checkEquations(talk.tree, file)]);
  } catch (error) {
    // check must report, never stop.
    return [{ file, line: 1, message: `the talk could not be read: ${(error as Error).message}` }];
  }
}

/** One figure of a talk and the caption written for it. */
export interface FigureCaption {
  /** What it is: `picture`, `diagram`, or the name of its component call (`chart`, `compare`). */
  kind: string;
  /** Its 1-based line in the talk. */
  line: number;
  /** The caption as written, trimmed; empty when it has none. */
  caption: string;
}

/**
 * Lists every figure of a talk with the caption written for it, in line order: each component
 * call (its `caption`; a block component's label in brackets stands in for one), each `mermaid`
 * or `d2` block (the `caption="…"` after its language) and each picture that stands alone in its
 * paragraph (its title, else its words in brackets). A formula, a picture inside a sentence or a
 * table, and a comparison's items are no figures of their own.
 *
 * @param talk - A talk read by parseTalk.
 */
export function figureCaptions(talk: Talk): FigureCaption[] {
  const out: FigureCaption[] = [];
  const alone = new Set(picturesAlone(talk.tree as AnyNode));
  const walk = (node: AnyNode) => {
    const line = node.position?.start.line ?? 1;
    const call = node.data?.call;
    if (call && (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement')) {
      const label = call.spec.form === 'container' ? call.label : undefined;
      out.push({ kind: call.name, line, caption: String(call.attributes.caption ?? label ?? '').trim() });
      return;
    }
    if (node.type === 'code' && (node.lang === 'mermaid' || node.lang === 'd2')) {
      out.push({ kind: 'diagram', line, caption: (fenceCaption(node.meta) ?? '').trim() });
    } else if (node.type === 'image' && alone.has(node)) {
      out.push({ kind: 'picture', line, caption: String(node.title || node.alt || '').trim() });
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(talk.tree as AnyNode);
  return out.sort((a, b) => a.line - b.line);
}

/**
 * Each file once per line and per call attribute: a picture linked to its own file
 * (`[![x](a.png)](a.png)`) names one file, so check reports a missing one once.
 */
function oncePerLine(files: FileRef[]): FileRef[] {
  const seen = new Set<string>();
  return files.filter((ref) => {
    const key = JSON.stringify([ref.path, ref.line, ref.call ?? null, ref.attribute ?? null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Lists what a talk refers to: its component calls, its diagram blocks and the files it names.
 *
 * Files are image urls (images inside a block component such as compare included), every
 * attribute whose table type is `path` or `data`, and the target of every Markdown link, link
 * definition and `src` or `href` of pasted HTML that is not a Markdown file (isMarkdownFile); a
 * picture written by reference names its file on its own line, and its definition, when no link
 * uses it, is gone. A web address (a scheme, `https:`, `data:`, `mailto:`, or `//…`), an absolute
 * `/…` address in pasted HTML or a link, a folder (a link ending in `/`) or a `#` anchor is not a
 * file; the query or fragment of an image, a link or a pasted address is not part of its file,
 * and its percent escapes are decoded. A file named twice on one line (a picture linked to its own file) is
 * listed once for that line, and once for each call attribute that names it there.
 *
 * @param talk - A talk read by parseTalk.
 * @returns Each list in line order.
 */
export function talkReferences(talk: Talk): TalkReferences {
  const refs: TalkReferences = { calls: [], diagrams: [], files: [] };
  const walk = (node: AnyNode) => {
    const line = node.position?.start.line ?? 1;
    const call = node.data?.call;
    if (call && (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement')) {
      refs.calls.push({
        name: call.name,
        attributes: { ...call.attributes },
        ...(call.content === undefined ? {} : { content: call.content }),
        line,
      });
      for (const attribute of call.spec.attributes as readonly AttributeSpec[]) {
        const value = call.attributes[attribute.name];
        if ((attribute.type === 'path' || attribute.type === 'data') && value && !isWebAddress(value)) {
          refs.files.push({ path: value, line, call: call.name, attribute: attribute.name });
        }
      }
    } else if (node.type === 'code' && (node.lang === 'mermaid' || node.lang === 'd2')) {
      refs.diagrams.push({ lang: node.lang, code: node.value, line });
    } else if (node.type === 'image' && isImageFile(node.url)) {
      refs.files.push({ path: imageFile(node.url), line });
    } else if ((node.type === 'link' || node.type === 'definition') && linkedFile(node.url) !== undefined) {
      // A reference link names its file on its definition's line.
      refs.files.push({ path: linkedFile(node.url)!, line });
    } else if (node.type === 'html') {
      for (const address of pastedAddresses(node.value as string)) {
        const file = linkedFile(address.url);
        if (file === undefined) continue;
        const before = node.value.slice(0, address.index).split('\n').length - 1;
        refs.files.push({ path: file, line: line + before });
      }
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(talk.tree as AnyNode);
  const inLineOrder = <T extends { line: number }>(list: T[]) => list.sort((a, b) => a.line - b.line);
  return { calls: inLineOrder(refs.calls), diagrams: inLineOrder(refs.diagrams), files: inLineOrder(oncePerLine(refs.files)) };
}
