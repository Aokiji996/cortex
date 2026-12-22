/**
 * Small helpers the reading steps share for walking and rewriting a parsed talk in place.
 */

/** Any node of the parsed talk, read loosely: the steps rewrite types the mdast types do not know. */
export type AnyNode = { type: string; children?: AnyNode[]; [key: string]: any };

/**
 * Walks the tree bottom-up, so a node's children are rewritten before the node itself.
 *
 * @param parent - The node whose descendants are visited.
 * @param visit - Returns the nodes that take a node's place (an empty list removes it), or
 *   undefined to keep it.
 */
export function replaceBottomUp(parent: AnyNode, visit: (node: AnyNode) => AnyNode[] | undefined): void {
  const children = parent.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    replaceBottomUp(children[i], visit);
    const replacement = visit(children[i]);
    if (!replacement) continue;
    children.splice(i, 1, ...replacement);
    i += replacement.length - 1;
  }
}

/** An MDX attribute holding text, or nothing for a bare one (`data-section`). */
export function jsxAttribute(name: string, value: unknown): AnyNode {
  return { type: 'mdxJsxAttribute', name, value };
}
