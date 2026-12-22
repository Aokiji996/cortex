// Links to files beside a page: one to another page stays a link, one to any other Markdown file
// is left as its text, one to any other file leads to its served address.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { Root } from 'mdast';
import remarkPageLinks from '../src/markdown-links';

const text = (value: string) => ({ type: 'text' as const, value });
const paragraph = (...children: Root['children'][number][] | any[]) => ({ type: 'paragraph' as const, children });

function run(tree: Root): Root {
  remarkPageLinks()(tree);
  return tree;
}

describe('remarkPageLinks', () => {
  test('a link to a Markdown file becomes its text, in any letter case, with a fragment or encoded', () => {
    for (const url of ['notes.md', './TALK.MD#top', '../beta/talk.md', 'notes%2Emd', 'page.mdx?x=1']) {
      const tree = run({ type: 'root', children: [paragraph(text('See '), { type: 'link', url, children: [text('it')] })] });
      expect(tree, url).toEqual({ type: 'root', children: [paragraph(text('See '), text('it'))] });
    }
  });

  test('a link to a Markdown file under another ending becomes its text', () => {
    for (const url of ['notes.markdown', 'NOTES.MARKDOWN#top', 'page.MDX']) {
      const tree = run({ type: 'root', children: [paragraph(text('See '), { type: 'link', url, children: [text('it')] })] });
      expect(tree, url).toEqual({ type: 'root', children: [paragraph(text('See '), text('it'))] });
    }
  });

  test('a reference link to a Markdown file becomes its text and its definition goes', () => {
    const tree = run({
      type: 'root',
      children: [
        paragraph({ type: 'linkReference', identifier: 'n', label: 'n', referenceType: 'full', children: [text('notes')] }),
        { type: 'definition', identifier: 'n', label: 'n', url: 'notes.md' },
      ],
    });
    expect(tree).toEqual({ type: 'root', children: [paragraph(text('notes'))] });
  });

  test('other links stay links', () => {
    const links = ['https://example.com/readme.md', 'plot.png', '#results', 'media/clip.mp4'].map((url) => ({
      type: 'link' as const,
      url,
      children: [text(url)],
    }));
    const tree: Root = { type: 'root', children: [paragraph(...links)] };
    expect(run(structuredClone(tree))).toEqual(tree);
  });
});

describe('links to other files beside the page', () => {
  const root = mkdtempSync(join(tmpdir(), 'present-links-'));
  mkdirSync(join(root, 'talks', 'alpha', 'media'), { recursive: true });
  writeFileSync(join(root, 'talks', 'alpha', 'media', 'clip one.bin'), 'x');
  writeFileSync(join(root, 'talks', 'alpha', '26-12-21.md'), '');
  writeFileSync(join(root, 'talks', 'alpha', '26-12-14.md'), '');
  mkdirSync(join(root, 'talks', 'alpha', 'notes'), { recursive: true });
  writeFileSync(join(root, 'talks', 'alpha', 'notes', 'deep.md'), '');
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const options = (assetBase = '/') => ({ root, name: 'alpha', assetBase });

  test('a link to another page of the site stays a link, for the docs program to lead to that page', () => {
    for (const url of ['26-12-14.md', './26-12-14.md#results', '26-12-14.md?x=1']) {
      const tree: Root = { type: 'root', children: [paragraph({ type: 'link', url, children: [text('last week')] })] };
      const before = structuredClone(tree);
      remarkPageLinks(options())(tree);
      expect(tree, url).toEqual(before);
    }
    const tree: Root = {
      type: 'root',
      children: [
        paragraph({ type: 'linkReference', identifier: 'w', label: 'w', referenceType: 'full', children: [text('last week')] }),
        { type: 'definition', identifier: 'w', label: 'w', url: '26-12-14.md' },
      ],
    };
    const before = structuredClone(tree);
    remarkPageLinks(options())(tree);
    expect(tree).toEqual(before);
  });

  test('a link to a Markdown file that is no page becomes its text: a missing one, a deeper one, one above', () => {
    for (const url of ['26-01-01.md', 'notes/deep.md', '../alpha/26-12-14.md', '26-12-14.MD', '../../outside.md']) {
      const tree: Root = { type: 'root', children: [paragraph(text('See '), { type: 'link', url, children: [text('it')] })] };
      remarkPageLinks(options())(tree);
      expect(tree, url).toEqual({ type: 'root', children: [paragraph(text('See '), text('it'))] });
    }
  });

  const fileLink = (href: string, children: unknown[]) => ({
    type: 'mdxJsxTextElement',
    name: 'PresentFileLink',
    attributes: [{ type: 'mdxJsxAttribute', name: 'href', value: href }],
    children,
  });

  test('a link to a file beside the page becomes the site file link at its served address', () => {
    const tree: Root = {
      type: 'root',
      children: [paragraph({ type: 'link', url: 'media/clip%20one.bin#t=2', children: [text('clip')] })],
    };
    remarkPageLinks(options('/present/'))(tree);
    expect(tree).toEqual({
      type: 'root',
      children: [paragraph(fileLink('/present/talks/alpha/media/clip%20one.bin#t=2', [text('clip')]))],
    });
  });

  test('a reference link to such a file becomes the file link too', () => {
    const tree: Root = {
      type: 'root',
      children: [
        paragraph({ type: 'linkReference', identifier: 'c', label: 'c', referenceType: 'full', children: [text('clip')] }),
        { type: 'definition', identifier: 'c', label: 'c', url: './media/clip one.bin' },
      ],
    };
    remarkPageLinks(options())(tree);
    expect(tree.children[0]).toEqual(paragraph(fileLink('/talks/alpha/media/clip%20one.bin', [text('clip')])));
  });

  test('a missing file keeps its link', () => {
    const tree: Root = { type: 'root', children: [paragraph({ type: 'link', url: 'media/missing.bin', children: [text('x')] })] };
    const before = structuredClone(tree);
    remarkPageLinks(options())(tree);
    expect(tree).toEqual(before);
  });

  test('a link or a picture whose path leaves talks/ is left as written, so the docs program never copies or inlines it', () => {
    writeFileSync(join(root, 'outside.txt'), 'x');
    writeFileSync(join(root, 'outside.png'), 'x');
    writeFileSync(join(root, 'outside.md'), 'x');
    const tree: Root = {
      type: 'root',
      children: [
        paragraph(
          { type: 'link', url: '../../outside.txt', children: [text('there')] },
          { type: 'link', url: '../../../etc/hostname', children: [text('host')] },
          { type: 'linkReference', identifier: 'o', label: 'o', referenceType: 'full', children: [text('again')] },
          { type: 'image', url: '../../outside.png', alt: 'out' },
          { type: 'image', url: '../../gone.png', alt: 'gone' },
          // Named as a Markdown file or a folder, it still leaves talks/.
          { type: 'image', url: '../../gone.md', alt: 'gone md' },
          { type: 'image', url: '../../outside.md', alt: 'outside md' },
          { type: 'image', url: '..', alt: 'up' },
          { type: 'image', url: '../../', alt: 'above' },
        ),
        { type: 'definition', identifier: 'o', label: 'o', url: '../../outside.txt' },
      ],
    };
    remarkPageLinks(options())(tree);
    const [nodes] = tree.children as any[];
    expect(nodes.children.slice(0, 3)).toEqual([
      fileLink('../../outside.txt', [text('there')]),
      fileLink('../../../etc/hostname', [text('host')]),
      fileLink('../../outside.txt', [text('again')]),
    ]);
    // The docs program's own way to leave a picture's address as written.
    expect(nodes.children.slice(3).map((n: { url: string }) => n.url)).toEqual([
      'pathname://../../outside.png',
      'pathname://../../gone.png',
      'pathname://../../gone.md',
      'pathname://../../outside.md',
      'pathname://..',
      'pathname://../../',
    ]);
  });
});
