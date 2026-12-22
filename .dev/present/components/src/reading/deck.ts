/**
 * The deck's step: blocks for the deck, then the slide cut.
 */
import type { Root, RootContent } from 'mdast';
import { BOXES } from './index';
import { jsxAttribute, replaceBottomUp, type AnyNode } from './tree';

/**
 * Turns a linked talk into the deck's tree, in place: only `Slide` elements at the top level.
 *
 * @param tree - The talk after linkMedia.
 */
export function toDeck(tree: Root): void {
  // Blocks go first so a heading inside deck-only can still open a slide.
  replaceBottomUp(tree as AnyNode, deckBlock);
  tree.children = cutIntoSlides(tree.children as AnyNode[]) as RootContent[];
}

/** One of our blocks or a box as the deck shows it; undefined leaves any other node. */
function deckBlock(node: AnyNode): AnyNode[] | undefined {
  if (node.type !== 'containerDirective') return undefined;
  const children: AnyNode[] = node.children ?? [];
  if (node.name === 'speaker') return [htmlBlock('aside', ['notes'], children)];
  if (node.name === 'deck-only') return children;
  if (node.name === 'docs-only') return [];
  if (node.name === 'steps') {
    // A list's items are the steps themselves; any other block is wrapped to be one.
    return children.map((child) => {
      if (child.type !== 'list') return htmlBlock('div', ['fragment'], [child]);
      for (const item of child.children ?? []) addClass(item, 'fragment');
      return child;
    });
  }
  if (BOXES.some((box) => box.name === node.name)) {
    // The label paragraph is moved into the title, so the label shows once.
    const [first, ...rest] = children;
    const labelled = first?.data?.directiveLabel === true;
    const title = labelled ? first : { type: 'paragraph', children: [{ type: 'text', value: node.name }] };
    addClass(title, 'present-box-title');
    return [htmlBlock('div', ['present-box', `present-box-${node.name}`], [title, ...(labelled ? rest : children)])];
  }
  return undefined;
}

/** A block that renders as the HTML element given, with its classes. */
function htmlBlock(tagName: string, className: string[], children: AnyNode[]): AnyNode {
  return { type: 'presentBlock', data: { hName: tagName, hProperties: { className } }, children };
}

function addClass(node: AnyNode, className: string): void {
  const data = (node.data ??= {});
  const properties = (data.hProperties ??= {});
  const classes = properties.className;
  properties.className = [...(Array.isArray(classes) ? classes : classes ? [classes] : []), className];
}

/**
 * The slide cut over the top level: a heading of depth 1 or 2, or a thematic break, closes the
 * current slide and opens the next; the break itself is dropped.
 */
function cutIntoSlides(nodes: AnyNode[]): AnyNode[] {
  const imports: AnyNode[] = [];
  const slides: AnyNode[] = [];
  let opener: AnyNode | undefined;
  let content: AnyNode[] = [];
  const close = () => {
    // A slide that holds nothing (two breaks in a row, a break at the end) is dropped.
    if (content.length > 0) slides.push(slide(opener, content));
    content = [];
  };
  for (const node of nodes) {
    if (node.type === 'mdxjsEsm') imports.push(node);
    else if (node.type === 'thematicBreak') {
      close();
      opener = node;
    } else if (node.type === 'heading' && node.depth <= 2) {
      close();
      opener = node;
      content.push(node);
    } else content.push(node);
  }
  close();
  return [...imports, ...slides];
}

/** One `Slide` element: its line, and what its opening heading says about it. */
function slide(opener: AnyNode | undefined, content: AnyNode[]): AnyNode {
  // Content before the first opener takes the line of its first node.
  const line = (opener ?? content[0]).position?.start.line;
  const attributes: AnyNode[] = [];
  if (line !== undefined) attributes.push(jsxAttribute('line', String(line)));
  if (opener?.type === 'heading') {
    if (opener.depth === 1) attributes.push(jsxAttribute('data-section', null));
    const settings = opener.data?.slideSettings ?? {};
    if (settings.background !== undefined) attributes.push(jsxAttribute('data-background-color', settings.background));
    if (settings.transition !== undefined) attributes.push(jsxAttribute('data-transition', settings.transition));
  }
  return { type: 'mdxJsxFlowElement', name: 'Slide', attributes, children: content };
}
