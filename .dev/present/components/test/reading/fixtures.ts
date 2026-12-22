// Shared inputs and helpers for the reading-rule tests: a fixed table of component names, so the
// rules are tested apart from the library's own table, and small walkers over the trees they
// return.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import type { Root } from 'mdast';
import type { ComponentSpec } from '../../src/registry';
import { remarkPresent, talkSyntax } from '../../src/reading';

export const FILE = 'talks/demo/talk.md';

// A fixed table shaped like the library's, one entry per kind of attribute the rules handle;
// its names and defaults differ from the library's on purpose (HtmlFrame, a 480 height, no side or grid).
export const REGISTRY: readonly ComponentSpec[] = [
  {
    name: 'chart',
    form: 'leaf',
    component: 'Chart',
    still: true,
    description: 'A Plotly chart.',
    attributes: [{ name: 'src', type: 'data', required: true, description: 'The figure spec.' }],
  },
  {
    name: 'svg',
    form: 'leaf',
    component: 'Svg',
    still: false,
    description: 'An SVG drawn inline.',
    attributes: [{ name: 'src', type: 'path', required: true, description: 'The SVG file.' }],
  },
  {
    name: 'html',
    form: 'leaf',
    component: 'HtmlFrame',
    still: false,
    description: 'An HTML file in a frame.',
    attributes: [{ name: 'src', type: 'path', required: true, description: 'The HTML file.' }],
  },
  {
    name: 'splat',
    form: 'leaf',
    component: 'Splat',
    still: true,
    description: 'A Gaussian splat scene.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The scene.' },
      { name: 'view', type: 'path', description: 'The starting view.' },
      { name: 'height', type: 'number', default: '480', description: 'Height in pixels.' },
    ],
  },
  {
    name: 'pointcloud',
    form: 'leaf',
    component: 'PointCloud',
    still: true,
    description: 'A point cloud.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The cloud.' },
      { name: 'points', type: 'number', description: 'At most this many points drawn.' },
    ],
  },
  {
    name: 'video',
    form: 'leaf',
    component: 'Video',
    still: true,
    description: 'A video.',
    attributes: [
      { name: 'src', type: 'path', required: true, description: 'The video.' },
      { name: 'autoplay', type: 'boolean', description: 'Start playing when shown.' },
    ],
  },
  {
    name: 'compare',
    form: 'container',
    component: 'Compare',
    still: true,
    description: 'Two images or videos compared.',
    attributes: [
      { name: 'mode', type: { oneOf: ['slider', 'wipe'] }, default: 'slider', description: 'How.' },
    ],
  },
];

/** A talk with a title, then the body given. */
export function talk(body: string): string {
  return `---\ntitle: Demo\n---\n\n${body}\n`;
}

/** The 1-based line of the first line of `source` that contains `needle`. */
export function lineOf(source: string, needle: string): number {
  const i = source.split('\n').findIndex((l) => l.includes(needle));
  if (i < 0) throw new Error(`no line holds ${needle}`);
  return i + 1;
}

// Every code root made by a test file, removed once that file's tests are done.
const roots: string[] = [];
afterAll(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A code root in a fresh temporary folder, holding talks/demo with the files named. */
export function codeRoot(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'present-reading-'));
  roots.push(root);
  for (const [rel, text] of Object.entries({ 'talks/demo/talk.md': '', ...files })) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

/**
 * Runs the reading rules as a build would, on the file `path` of the root (talks/demo/talk.md);
 * returns the tree and the build's messages. With nameTalk false the build does not name the talk;
 * mediaBase is passed only when given.
 */
export function runRules(
  source: string,
  target: 'deck' | 'docs' | 'page',
  root: string = codeRoot(),
  { nameTalk = true, path = FILE, mediaBase }: { nameTalk?: boolean; path?: string; mediaBase?: string } = {},
): { tree: Root; messages: string[] } {
  const processor = unified()
    .use(remarkParse)
    .use(talkSyntax as any)
    .use(remarkPresent, { target, root, registry: REGISTRY, ...(nameTalk ? { talk: 'demo' } : {}), ...(mediaBase ? { mediaBase } : {}) });
  // `run` with a callback finishes synchronously for synchronous plugins (runSync is built on it)
  // and hands back the file it made, whose messages are the build's.
  const input = { path: join(root, path), value: source };
  let out: { tree: Root; messages: string[] } | undefined;
  processor.run(processor.parse(input), input, (error, tree, file) => {
    if (error) throw error;
    out = { tree: tree as Root, messages: file!.messages.map((m) => m.reason) };
  });
  if (!out) throw new Error('the reading rules did not finish synchronously');
  return out;
}

type AnyNode = { type: string; children?: AnyNode[]; [key: string]: any };

/** Every node of the tree, depth first, in document order. */
export function allNodes(tree: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  const walk = (n: AnyNode) => {
    out.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return out;
}

/** The MDX elements named `name`, in document order. */
export function elements(tree: AnyNode, name: string): AnyNode[] {
  return allNodes(tree).filter(
    (n) => (n.type === 'mdxJsxFlowElement' || n.type === 'mdxJsxTextElement') && n.name === name,
  );
}

/** An element's attribute: its text, or its expression node, or undefined when absent. */
export function attr(el: AnyNode, name: string): any {
  const a = (el.attributes ?? []).find((x: any) => x.type === 'mdxJsxAttribute' && x.name === name);
  return a === undefined ? undefined : a.value;
}

/** The text a reader sees, in order: text, inline code, equations and pasted HTML. */
export function textOf(tree: AnyNode): string {
  return allNodes(tree)
    .filter((n) => ['text', 'inlineCode', 'inlineMath', 'math', 'html'].includes(n.type))
    .map((n) => n.value)
    .join('');
}

/** The element names, in order: the components a reader sees. */
export function componentsOf(tree: AnyNode): string[] {
  return allNodes(tree)
    .filter((n) => n.type === 'mdxJsxFlowElement' || n.type === 'mdxJsxTextElement')
    .map((n) => n.name)
    .filter((n) => n !== 'Slide');
}

/** Whether a node renders with the HTML class given (data.hProperties.className). */
export function hasClass(n: AnyNode, cls: string): boolean {
  const c = n.data?.hProperties?.className;
  return Array.isArray(c) ? c.includes(cls) : typeof c === 'string' && c.split(' ').includes(cls);
}

/** The nodes that render with the HTML class given. */
export function withClass(tree: AnyNode, cls: string): AnyNode[] {
  return allNodes(tree).filter((n) => hasClass(n, cls));
}
