// The pages of a folder, their titles, and the sidebar: one entry per page, the newest first.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { pageLabel } from '../src/label';
import { listPages, titleOf } from '../src/list';
import { pageSidebarItems, type PageDoc } from '../src/sidebar';

const doc = (id: string, title: string, frontMatter: Record<string, unknown> = {}): PageDoc => ({ id, title, frontMatter });

describe('pageSidebarItems', () => {
  test('one entry per page, the newest first whatever the order given', () => {
    const docs = [doc('26-12-07', 'Second'), doc('26-12-21', 'Fourth'), doc('26-11-30', 'First'), doc('26-12-14', 'Third')];
    const expected = [
      { type: 'doc', id: '26-12-21', label: '26-12-21 · Fourth' },
      { type: 'doc', id: '26-12-14', label: '26-12-14 · Third' },
      { type: 'doc', id: '26-12-07', label: '26-12-07 · Second' },
      { type: 'doc', id: '26-11-30', label: '26-11-30 · First' },
    ];
    expect(pageSidebarItems(docs)).toEqual(expected);
    expect(pageSidebarItems([...docs].reverse())).toEqual(expected);
  });

  test('a page with no title of its own is labelled by its name alone', () => {
    expect(pageSidebarItems([doc('26-12-21', '26-12-21'), doc('26-12-14', '')]).map((i) => i.label)).toEqual(['26-12-21', '26-12-14']);
    expect(pageLabel('26-12-21', 'Depth head')).toBe('26-12-21 · Depth head');
  });

  test('a sidebar_label wins; an empty or non-text one does not', () => {
    const items = pageSidebarItems([doc('c', 'C', { sidebar_label: 'Chosen' }), doc('b', 'B', { sidebar_label: '' }), doc('a', 'A', { sidebar_label: 3 })]);
    expect(items.map((i) => i.label)).toEqual(['Chosen', 'b · B', 'a · A']);
  });

  test('no pages, no entries; the docs given are not changed', () => {
    expect(pageSidebarItems([])).toEqual([]);
    const docs = [doc('a', 'A'), doc('b', 'B')];
    pageSidebarItems(docs);
    expect(docs.map((d) => d.id)).toEqual(['a', 'b']);
  });
});

describe('titleOf', () => {
  test('the frontmatter title, its quotes dropped', () => {
    expect(titleOf('---\ntitle: Depth head\n---\n\n# Other\n')).toBe('Depth head');
    expect(titleOf('---\nauthor: A\ntitle: "Depth: the head"\n---\n')).toBe('Depth: the head');
  });

  test('else the first first-level heading outside a code block', () => {
    expect(titleOf('Intro.\n\n## Not this\n\n```md\n# Nor this\n```\n\n# Week 51 #\n\n# Later\n')).toBe('Week 51');
    expect(titleOf('---\nauthor: A\n---\n\n# After the frontmatter\n')).toBe('After the frontmatter');
  });

  test('none when the page has neither', () => {
    expect(titleOf('Just text.\n\n## A section\n')).toBeUndefined();
    expect(titleOf('')).toBeUndefined();
  });
});

describe('listPages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'present-pages-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('each Markdown file right in the folder is a page, the newest first, titled by its text', () => {
    writeFileSync(join(dir, '26-12-07.md'), '# Second week\n');
    writeFileSync(join(dir, '26-12-21.md'), 'No heading.\n');
    writeFileSync(join(dir, '26-11-30.md'), '---\ntitle: First week\n---\n');
    writeFileSync(join(dir, 'notes.txt'), 'x');
    writeFileSync(join(dir, 'UPPER.MD'), '# Not a page\n');
    mkdirSync(join(dir, 'media'));
    writeFileSync(join(dir, 'media', 'deep.md'), '# Not a page\n');
    mkdirSync(join(dir, 'folder.md'));
    expect(listPages(dir)).toEqual([
      { name: '26-12-21', title: '26-12-21' },
      { name: '26-12-07', title: 'Second week' },
      { name: '26-11-30', title: 'First week' },
    ]);
  });
});
