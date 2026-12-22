import { describe, expect, it } from 'vitest';
import type { Item } from '../src/hub/types.ts';
import { filesInOrder, findFolder, folderMarks, folderTree, inTreeOrder, nextToReview, parentOf, rowOfFolder, waitingUnder } from '../src/review/files.ts';
import { anItem } from './items.ts';

const paths = ['src/b.ts', 'README.md', 'src/a/x.ts', 'src/a10.ts', 'src/a2.ts', 'lib/deep/er/z.ts', 'src/a.ts'];

describe('folderTree', () => {
  const tree = folderTree(paths);
  it('orders as an explorer: folders first, then files, names with numbers in their order', () => {
    expect([...filesInOrder(tree)]).toEqual(['lib/deep/er/z.ts', 'src/a/x.ts', 'src/a.ts', 'src/a2.ts', 'src/a10.ts', 'src/b.ts', 'README.md']);
  });
  it('finds folders and parents', () => {
    expect(findFolder(tree, 'src/a')?.files).toEqual(['src/a/x.ts']);
    expect(findFolder(tree, 'nope')).toBeUndefined();
    expect(parentOf('src/a/x.ts')).toBe('src/a');
    expect(parentOf('README.md')).toBe('');
  });
  it('puts a row of folders that hold one folder each together, as the Explorer does', () => {
    expect(rowOfFolder(tree, 'lib', true)).toMatchObject({ top: 'lib', label: 'lib/deep/er' });
    expect(rowOfFolder(tree, 'lib/deep/er', true)?.folder.path).toBe('lib/deep/er');
    expect(rowOfFolder(tree, 'lib/deep', false)).toMatchObject({ top: 'lib/deep', label: 'deep' });
    expect(rowOfFolder(tree, '', true)).toBeUndefined();
  });
  it('counts what waits under a folder, however deep', () => {
    const waiting = new Set(['src/a/x.ts', 'src/b.ts', 'README.md']);
    expect(waitingUnder(findFolder(tree, 'src')!, waiting)).toBe(2);
    expect(waitingUnder(tree, waiting)).toBe(3);
    expect(waitingUnder(findFolder(tree, 'lib')!, waiting)).toBe(0);
  });
});

describe('the order of review', () => {
  const tree = folderTree(paths);
  const order = inTreeOrder(tree, ['src/b.ts', 'README.md', 'src/a/x.ts', 'not/in/tree.ts']);
  it('follows the tree, and puts what the tree does not hold last', () => {
    expect(order).toEqual(['src/a/x.ts', 'src/b.ts', 'README.md', 'not/in/tree.ts']);
  });
  it('steps forward and back, round past the end', () => {
    const o = order.slice(0, 3);
    expect(nextToReview(o, tree, undefined, 1)).toBe('src/a/x.ts');
    expect(nextToReview(o, tree, undefined, -1)).toBe('README.md');
    expect(nextToReview(o, tree, 'src/a/x.ts', 1)).toBe('src/b.ts');
    expect(nextToReview(o, tree, 'README.md', 1)).toBe('src/a/x.ts');
    expect(nextToReview(o, tree, 'src/a/x.ts', -1)).toBe('README.md');
  });
  it('from a file that does not wait, takes the nearest one after or before it in the tree', () => {
    const o = order.slice(0, 3);
    expect(nextToReview(o, tree, 'src/a2.ts', 1)).toBe('src/b.ts');
    expect(nextToReview(o, tree, 'src/a2.ts', -1)).toBe('src/a/x.ts');
    expect(nextToReview(o, tree, 'lib/deep/er/z.ts', -1)).toBe('README.md');
    expect(nextToReview([], tree, 'src/a2.ts', 1)).toBeUndefined();
  });
});

describe('folder counts', () => {
  const at = (rel: string, over: Partial<Item> = {}): Item => anItem({ item: `w1:${rel}`, by: '', base: '', ...over });
  const items = [
    at('src/model/heads.py'),
    at('src/model/loss.py', { last: 'approved' }),
    at('src/old_eval.py', { gone: true, hash: 'gone' }),
    at('src/config.py', { state: 'approved' }),
    at('tests/test_loss.py'),
    at('docs/a.md', { state: 'approved' }),
    at('README.md', { state: 'commented' }),
  ];
  it('count deletions as waiting, every folder above a row, and move a file with a reject not sent from waiting to back', () => {
    const marks = folderMarks(items, (rel) => rel === 'tests/test_loss.py');
    expect(marks.get('src')).toEqual({ waiting: 3, back: 0, approved: 1, total: 4 });
    expect(marks.get('src/model')).toEqual({ waiting: 2, back: 0, approved: 0, total: 2 });
    expect(marks.get('lib')).toBeUndefined();
    expect(marks.get('tests')).toEqual({ waiting: 0, back: 1, approved: 0, total: 1 });
    expect(marks.get('docs')).toEqual({ waiting: 0, back: 0, approved: 1, total: 1 });
    expect(marks.get('')).toEqual({ waiting: 3, back: 2, approved: 2, total: 7 });
    expect(folderMarks(items).get('tests')).toEqual({ waiting: 1, back: 0, approved: 0, total: 1 });
  });
});
