/**
 * Slide settings at the end of a heading, and two pitfalls: the `---` under a line of text, and
 * pasted HTML that leaves a script, a style, a text box, a title or another tag whose content is
 * text open (openRawText).
 */
import type { Heading, Html, Parent, Root, RootContent } from 'mdast';
import { openRawText } from '../links';
import { readAttributes, type ComponentSpec } from '../registry';
import { SLIDE_SETTINGS, type Warning } from './index';

/** Trailing braces whose every entry is `name=value` with a non-empty value. */
const SETTINGS_AT_END = /\s*\{((?:\s*[A-Za-z][\w-]*=(?:"[^"]+"|'[^']+'|[^\s"'{}=]+))+\s*)\}\s*$/;
const ENTRY = /([A-Za-z][\w-]*)=(?:"([^"]+)"|'([^']+)'|([^\s"'{}=]+))/g;

/**
 * Takes the settings off every `#` or `##` heading that ends in `{name=value …}`, in place.
 *
 * The heading keeps its text without the braces; the settings go to `heading.data.slideSettings`
 * for the deck step. Braces stay as typed where any entry is not `name=value` with a non-empty
 * value (`{0, 1}`, `{a=}`), and on deeper headings, which open no slide.
 *
 * @param tree - The talk after resolveCalls.
 * @param file - The talk file, for the warnings.
 * @returns `unknown slide setting "x"` for a name outside SLIDE_SETTINGS (it is still taken off
 *   the heading), and the choices for a transition outside the list.
 */
export function takeSlideSettings(tree: Root, file: string): Warning[] {
  const warnings: Warning[] = [];
  // Slide settings are checked by the registry's attribute reader, as a component's are.
  const spec: ComponentSpec = { name: 'slide', form: 'leaf', component: '', still: false, description: '', attributes: SLIDE_SETTINGS };
  for (const heading of headingsOf(tree)) {
    if (heading.depth > 2) continue;
    const last = heading.children[heading.children.length - 1];
    if (last?.type !== 'text') continue;
    const match = SETTINGS_AT_END.exec(last.value);
    if (!match) continue;
    last.value = last.value.slice(0, match.index);
    if (last.value === '') heading.children.pop();

    const line = heading.position?.start.line ?? 1;
    const written: Record<string, string> = {};
    for (const [, name, double, single, bare] of match[1].matchAll(ENTRY)) {
      if (SLIDE_SETTINGS.some((s) => s.name === name)) written[name] = double ?? single ?? bare;
      else warnings.push({ file, line, message: `unknown slide setting "${name}"` });
    }
    const { values, problems } = readAttributes(spec, written);
    for (const problem of problems) warnings.push({ file, line, message: problem.message });
    heading.data = { ...heading.data, slideSettings: values } as Heading['data'];
  }
  return warnings;
}

/**
 * Finds every heading made by a line of text directly above `---`.
 *
 * Standard Markdown makes such a line a heading and swallows the `---`: in the deck it silently
 * opens a slide, on the page it adds a heading.
 *
 * @param tree - The parsed talk, positions intact.
 * @param source - The text it was parsed from.
 * @param file - The talk file.
 * @returns One warning per such heading, on the `---` line: `the line above "---" became a
 *   heading; put a blank line above "---"`.
 */
export function findBreakPitfalls(tree: Root, source: string, file: string): Warning[] {
  const lines = source.split('\n');
  const warnings: Warning[] = [];
  // `===` underlines make level-1 headings on purpose and are not reported.
  for (const heading of headingsOf(tree)) {
    const position = heading.position;
    if (heading.depth !== 2 || !position || position.end.line <= position.start.line) continue;
    if (!/^\s*-+\s*$/.test(lines[position.end.line - 1] ?? '')) continue;
    warnings.push({
      file,
      line: position.end.line,
      message: 'the line above "---" became a heading; put a blank line above "---"',
    });
  }
  return warnings;
}

/** Every heading of the tree, in document order, at any depth of nesting. */
function headingsOf(tree: Root): Heading[] {
  const out: Heading[] = [];
  const walk = (nodes: readonly RootContent[]) => {
    for (const node of nodes) {
      if (node.type === 'heading') out.push(node);
      if ('children' in node) walk(node.children as RootContent[]);
    }
  };
  walk(tree.children);
  return out;
}

/** Parents whose children are text and tags inside a sentence, not blocks. */
const PHRASING = new Set(['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'delete', 'link', 'linkReference']);

/** What every warning of closeRawText says after its tag. */
const NEVER_CLOSED = 'is never closed';
/** What a warning of closeRawText adds where what follows the tag stays hidden once it is closed. */
const HIDES_WHAT_FOLLOWS = 'so what follows it is hidden';
/**
 * Tags whose block of HTML, on a line of their own, runs on until they are closed: left open,
 * the rest of the talk is that block, and stays hidden once closed at its end.
 */
const RUNS_TO_ITS_CLOSE = new Set(['script', 'style', 'textarea']);

/**
 * Whether a warning is closeRawText's (a pasted tag left open, in either wording), so the build
 * reports it too. Which tags hide what follows is the warning's own wording, not this rule's.
 *
 * @param warning - A warning of the reading rules.
 */
export function hidesWhatFollows(warning: Warning): boolean {
  return /^<[a-z]+> is never closed[,;] /.test(warning.message) && warning.message.includes('; close it with </');
}

/**
 * Closes every script, style, text box or title that pasted HTML leaves open, in place, and
 * reports each on its line.
 *
 * A browser, and the docs program, read everything after an open one as its content: the rest
 * of the talk is hidden and the docs program cannot build the talk's page, which stops every
 * talk's build. HTML is followed through a parent's children in order (openRawText), so one
 * closed further on, in a later tag of the sentence or a later block of HTML, is not reported.
 * One left open is closed where its pasted HTML ends: at the end of its sentence, or of the block
 * of HTML it opened in.
 *
 * @param tree - The parsed talk, positions intact.
 * @param file - The talk file.
 * @returns One warning per tag left open, on its line, naming the tag and its closing tag: `<tag>
 *   is never closed, so what follows it is hidden; close it with </tag>` where what follows stays
 *   hidden once it is closed (a script, style or text box opening a block of HTML on a line of
 *   its own, which runs to the end of the talk; any tag but an xmp inside a sentence), else
 *   `<tag> is never closed; close it with </tag>`.
 */
export function closeRawText(tree: Root, file: string): Warning[] {
  const warnings: Warning[] = [];
  const visit = (parent: Parent) => {
    const children = parent.children as RootContent[];
    const phrasing = PHRASING.has(parent.type);
    let opened: { at: number; tag: string; index: number } | undefined;
    for (let i = 0; i <= children.length; i++) {
      const child = children[i];
      if (child === undefined) {
        if (!opened) break;
        const node = children[opened.at] as Html;
        const preceding = node.value.slice(0, opened.index);
        const before = preceding.split('\n').length - 1;
        // An xmp shows its content as written; a block of HTML ending at a blank line is closed there.
        const hides =
          opened.tag !== 'xmp' && (phrasing || (preceding.trim() === '' && RUNS_TO_ITS_CLOSE.has(opened.tag)));
        warnings.push({
          file,
          line: (node.position?.start.line ?? 1) + before,
          message: `<${opened.tag}> ${NEVER_CLOSED}${hides ? `, ${HIDES_WHAT_FOLLOWS}` : ''}; close it with </${opened.tag}>`,
        });
        if (phrasing) {
          children.push({ type: 'html', value: `</${opened.tag}>` });
          break;
        }
        // Closed at the end of its own block of HTML, the blocks after it are read anew.
        node.value += `</${opened.tag}>`;
        i = opened.at;
        opened = undefined;
        continue;
      }
      if (child.type === 'html') {
        const left = openRawText(child.value, opened?.tag);
        if (!left) opened = undefined;
        else if (left.index >= 0) opened = { at: i, tag: left.tag, index: left.index };
      } else if ('children' in child) {
        // An open tag's content runs on through the blocks after it, as a browser reads them:
        // a paragraph there may hold its closing tag (a blank line inside a pasted style).
        if (opened && htmlIn(child).some((html) => !openRawText(html.value, opened!.tag))) opened = undefined;
        if (!opened) visit(child as Parent);
      }
    }
  };
  visit(tree);
  return warnings;
}

/** The HTML nodes inside a node, in document order. */
function htmlIn(node: RootContent): Html[] {
  if (node.type === 'html') return [node];
  return 'children' in node ? (node.children as RootContent[]).flatMap(htmlIn) : [];
}
