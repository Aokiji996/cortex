/**
 * Component calls and unknown names: the shared step that resolves every directive against the
 * table of component names.
 */
import type { Root } from 'mdast';
import { checkItems, COMPARE_CALLS, compareSyncProblem, isVideoPath, PASTED_ITEMS, readAttributes, type CompareKind, type ComponentSpec } from '../registry';
import { BLOCKS, BOXES, type Warning } from './index';
import { pastedAddresses } from '../links';
import { isTalkImage, isWebAddress, staysInTalks } from './media';
import { jsxAttribute, replaceBottomUp, type AnyNode } from './tree';

/** What resolveCalls needs besides the tree. */
export interface ResolveContext {
  /** The text the tree was parsed from: unknown names are put back as this exact slice. */
  source: string;
  file: string;
  registry: readonly ComponentSpec[];
}

/** What a resolved call keeps for talkReferences and the still key, on `element.data.call`. */
interface CallData {
  name: string;
  attributes: Record<string, string>;
  content?: string;
  /** A block call's label (`:::compare[Before/after]`), given to the component as `label`. */
  label?: string;
  /** The table entry called, so later steps read the attribute types of the table read against. */
  spec: ComponentSpec;
}

/**
 * Resolves every directive in the tree, in place.
 *
 * Our blocks and the site's boxes are left as container directives for the style steps.
 *
 * @param tree - The talk parsed with talkSyntax.
 * @param context - The source text, the file and the table.
 * @returns The warnings, in tree order — among them, on a comparison's line, the card it shows
 *   in place of its items (an item that is neither an image line nor a call of a component a
 *   comparison takes, naming a file of the talk's, or items that do not fit its mode:
 *   checkItems), else its `sync=false` that cannot hold (compareSyncProblem: under the divider,
 *   or with no video among the items).
 */
export function resolveCalls(tree: Root, context: ResolveContext): Warning[] {
  const { source, file, registry } = context;
  const lines = source.split('\n');
  const warnings: Warning[] = [];
  const warn = (node: AnyNode, message: string) =>
    warnings.push({ file, line: node.position?.start.line ?? 1, message });
  const slice = (node: AnyNode): string =>
    source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
  const text = (node: AnyNode): AnyNode => ({ type: 'text', value: slice(node), position: node.position });
  const keptBlock = new Set([...BLOCKS, ...BOXES].map((b) => b.name));

  const resolve = (node: AnyNode): AnyNode[] | undefined => {
    if (node.type === 'textDirective') {
      const spec = registry.find((s) => s.name === node.name);
      // A bare `:word` (no brackets, no braces) is always text, even for a known name.
      if (slice(node).length === node.name.length + 1) return [text(node)];
      if (!spec) warn(node, `unknown component ":${node.name}" shown as text`);
      else if (spec.form === 'container') warn(node, `":::${node.name}" is a block, written around its content`);
      else return [element(node, spec, 'mdxJsxTextElement', node.children ?? [])];
      return [text(node)];
    }
    if (node.type === 'leafDirective') {
      const spec = registry.find((s) => s.name === node.name);
      if (spec?.form === 'leaf') {
        const label = node.children?.length ? [{ type: 'paragraph', children: node.children, position: node.position }] : [];
        return [element(node, spec, 'mdxJsxFlowElement', label)];
      }
      if (!spec) warn(node, `unknown component "::${node.name}" shown as text`);
      else warn(node, `":::${node.name}" is a block, written around its content`);
      return [{ type: 'paragraph', children: [text(node)], position: node.position }];
    }
    if (node.type === 'containerDirective') {
      if (keptBlock.has(node.name)) return undefined;
      const spec = registry.find((s) => s.name === node.name);
      if (spec?.form === 'container') {
        const children = node.children ?? [];
        const labelNode = children[0]?.data?.directiveLabel ? children[0] : undefined;
        const resolved = element(node, spec, 'mdxJsxFlowElement', labelNode ? children.slice(1) : children);
        resolved.data.call.content = innerText(node);
        if (spec.name === 'compare') {
          const { values, problems } = readAttributes(spec, resolved.data.call.attributes);
          const mode = values.mode as 'slider' | 'wipe' | 'side' | 'grid' | undefined;
          const items = compareItems(node);
          // The card the comparison shows in place of its items (CC-16, D27, D28): an item not
          // written as an image line or a call of the talk's files is never drawn. A mode written
          // outside the choices is reported already, and its card follows from that.
          const card = items.some((i) => i.pasted)
            ? PASTED_ITEMS
            : !problems.some((p) => p.attribute === 'mode' || p.attribute === 'columns')
              ? checkItems(items, mode, values.columns as number | undefined)
              : undefined;
          // A card is all the comparison shows, so its sync is moot then.
          const problem = card ? undefined : compareSyncProblem(values.sync !== false, mode, items.map((i) => i.kind));
          if (card) warn(node, `this comparison shows a card instead of its items: ${card}`);
          if (problem) warn(node, problem);
        }
        if (labelNode) {
          resolved.data.call.label = toText(labelNode);
          resolved.attributes.push(jsxAttribute('label', resolved.data.call.label));
        }
        return [resolved];
      }
      if (spec) warn(node, `"::${node.name}" is written on one line: ::${node.name}{…}`);
      else warn(node, `unknown block ":::${node.name}": its contents show`);
      return node.children ?? [];
    }
    return undefined;
  };

  /** A block's inner text, exactly as written between its marker lines. */
  const innerText = (node: AnyNode): string => {
    const start = node.position.start.line;
    let end = node.position.end.line;
    if (end > start && /^\s*:{3,}\s*$/.test(lines[end - 1] ?? '')) end -= 1;
    return lines.slice(start, end).join('\n');
  };

  /** The element a call becomes, its attributes checked against the table. */
  const element = (node: AnyNode, spec: ComponentSpec, type: string, children: AnyNode[]): AnyNode => {
    const { kept, problems } = checkAttributes(spec, node.attributes ?? {});
    for (const problem of problems) warn(node, problem);
    const call: CallData = { name: node.name, attributes: kept, spec };
    return {
      type,
      name: spec.component,
      attributes: Object.entries(kept).map(([name, value]) => jsxAttribute(name, value)),
      children,
      position: node.position,
      data: { call },
    };
  };

  // Read before resolving: what the parser already left as text is what master sees as text.
  warnings.push(...unreadableCalls(tree as AnyNode, new Set([...registry.map((s) => s.name), ...keptBlock]), file));
  replaceBottomUp(tree as AnyNode, resolve);
  return warnings;
}

// A call's marker and name directly followed by its opening brace, not inside a longer word.
const CALL_IN_TEXT = /(?:^|[^:\w\\])(:{1,3})([A-Za-z][\w-]*)\{/g;

/**
 * Calls of a known name that the parser left as text because their `{…}` cannot be read (an
 * attribute with `=` and no value, say): one warning on each such call's line. Only plain text
 * is read, so code and pasted HTML are never reported.
 */
function unreadableCalls(tree: AnyNode, names: ReadonlySet<string>, file: string): Warning[] {
  const warnings: Warning[] = [];
  const visit = (node: AnyNode) => {
    const children: AnyNode[] = node.children ?? [];
    // A run of text siblings is read as one: the parser splits `:video{src=}` into a bare
    // `:video`, which is text, and the text after it.
    const asText = (n: AnyNode): string | undefined =>
      n.type === 'text'
        ? (n.value as string)
        : n.type === 'textDirective' && !n.children?.length && !Object.keys(n.attributes ?? {}).length
          ? `:${n.name}`
          : undefined;
    for (let i = 0; i < children.length; ) {
      if (asText(children[i]) === undefined) {
        visit(children[i]);
        i += 1;
        continue;
      }
      const first = children[i];
      let value = '';
      for (let piece = asText(children[i]); piece !== undefined; piece = asText(children[++i] ?? {})) value += piece;
      for (const match of value.matchAll(CALL_IN_TEXT)) {
        if (!names.has(match[2])) continue;
        const at = (match.index ?? 0) + match[0].indexOf(':');
        const line = (first.position?.start.line ?? 1) + (value.slice(0, at).match(/\n/g)?.length ?? 0);
        warnings.push({
          file,
          line,
          message: `"${match[1]}${match[2]}{…}" shows as text: its settings cannot be read; write each as name="value" or name=value`,
        });
      }
    }
  };
  visit(tree);
  return warnings;
}

/**
 * Checks a call's attributes against the component's entry in the table.
 *
 * The checking and its wording are the registry module's readAttributes, the same function the
 * components use to type their props; this only keeps the text that reaches the component.
 *
 * @param spec - The component called.
 * @param attributes - The attributes as remark-directive gives them (`autoplay` alone is '').
 * @returns The attributes the component has, as written, and one message per problem: an
 *   attribute it does not have, a missing required one, a value outside its choices, a number
 *   that is not a number, a yes/no that is not '', `true` or `false`.
 */
export function checkAttributes(
  spec: ComponentSpec,
  attributes: Readonly<Record<string, string | null | undefined>>,
): { kept: Record<string, string>; problems: string[] } {
  // A written `line` is dropped without a problem, so it can never override the line the rules give.
  const written: Record<string, string> = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (name !== 'line' && value !== undefined) written[name] = value ?? '';
  }
  const { problems } = readAttributes(spec, written);
  // The text as written, never the typed values: a component receives what master wrote.
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(written)) {
    if (spec.attributes.some((a) => a.name === name)) kept[name] = value;
  }
  return { kept, problems: problems.map((p) => p.message) };
}

/**
 * A block's items as the comparison takes them, in order: every element it receives with an
 * address. An image line naming a file of the talk under `talks/` is its own (isTalkImage), a
 * picture or a video by its file's ending; so is a call of a component a comparison takes
 * (COMPARE_CALLS: `::chart[Ours]{src=…}`) naming a file of the talk. Pasted is every other: an
 * image line naming a web address or a file outside `talks/` (the reading rules leave it a plain
 * picture), a call naming one, a call of any other component, every `src` of pasted HTML.
 */
function compareItems(node: AnyNode): { kind: CompareKind; url: string; pasted: boolean }[] {
  if (node.type === 'image') {
    const url = node.url as string;
    return [{ kind: isVideoPath(url) ? 'video' : 'image', url, pasted: !isTalkImage(url) }];
  }
  if (node.type === 'html') return pastedSources(node).map((url) => ({ kind: 'image' as const, url, pasted: true }));
  const call = node.data?.call as CallData | undefined;
  if (call) {
    const src = call.attributes.src;
    const kind = call.name as CompareKind;
    const own = COMPARE_CALLS.includes(kind) && src !== undefined && !isWebAddress(src) && staysInTalks(src);
    return [{ kind: own ? kind : 'image', url: src ?? call.name, pasted: !own }];
  }
  return (node.children ?? []).flatMap(compareItems);
}

/** Every `src` of a node's pasted HTML (pastedAddresses: quoted or not, never a `data-src`, never in a comment), in order. */
function pastedSources(node: AnyNode): string[] {
  if (node.type === 'html') return pastedAddresses(node.value as string).filter((a) => a.name === 'src').map((a) => a.url);
  return (node.children ?? []).flatMap(pastedSources);
}

/** The plain text of a node: its text leaves joined. */
function toText(node: AnyNode): string {
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? []).map(toText).join('');
}
