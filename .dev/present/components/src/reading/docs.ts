/**
 * The docs step: blocks for the page, then the page mapping.
 */
import type { Root } from 'mdast';
import { replaceBottomUp, type AnyNode } from './tree';

/**
 * Turns a linked talk into the page's tree, in place.
 *
 * Runs before the site extracts the page's title and table of contents, so the shifted headings
 * are the ones listed.
 *
 * @param tree - The talk after linkMedia.
 * @param asWritten - For a page that stands for itself: its headings keep their level and its
 *   `---` lines stay rules.
 */
export function toDocs(tree: Root, asWritten = false): void {
  replaceBottomUp(tree as AnyNode, (node) => {
    // Boxes are left for the site's box step.
    if (node.type === 'containerDirective') {
      if (node.name === 'speaker' || node.name === 'deck-only') return [];
      if (node.name === 'steps' || node.name === 'docs-only') return node.children ?? [];
    }
    if (asWritten) return undefined;
    // The frontmatter title is the page's only first-level heading.
    if (node.type === 'heading') node.depth = Math.min(node.depth + 1, 6);
    // An untitled slide is not a section of the page.
    if (node.type === 'thematicBreak') return [];
    return undefined;
  });
}
