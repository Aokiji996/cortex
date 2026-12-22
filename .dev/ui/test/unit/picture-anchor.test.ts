// A region of a picture as an anchor (src/anchor.ts): read back from what the hub kept, said in
// the hub's words, and the tree's type of a file and mark of a deletion (src/tree.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorWords, isPictureRegion, isRegion, pictureWords, readAnchor, thirdOf } from '../../src/anchor.ts';
import { markOf, typeOf } from '../../src/tree.ts';
import type { Item } from '../../src/types.ts';

test('a picture\'s region is read back as {rect, size}; a PDF\'s keeps its page', () => {
  const a = readAnchor({ rect: [0.1, 0.2, 0.3, 1.4], size: [320.4, 200] });
  assert.deepEqual(a, { rect: [0.1, 0.2, 0.3, 1], size: [320, 200] });
  assert.equal(isPictureRegion(a!), true);
  assert.equal(isRegion(a!), false);
  const pdf = readAnchor({ page: 2, rect: [0.1, 0.2, 0.3, 0.4], size: [1, 1] })!;
  assert.equal(isPictureRegion(pdf), false);
  assert.equal(isRegion(pdf), true);
  assert.equal(readAnchor({ rect: [0.1, 0.2, 0.3], size: [1, 1] }), null);
});

test('a picture\'s region in the hub\'s words', () => {
  assert.equal(thirdOf(0.5, 0.5), 'centre');
  assert.equal(thirdOf(0.1, 0.5), 'middle left');
  assert.equal(thirdOf(0.9, 0.1), 'upper right');
  assert.equal(pictureWords([0.1, 0.1, 0.3, 0.2]), 'the region at the upper left, 30% × 20%');
  assert.equal(pictureWords([0.5, 0.4, 0, 0]), 'the point at the centre (50% across, 40% down)');
  assert.equal(anchorWords({ rect: [0.6, 0.7, 0.2, 0.2], size: [10, 10] }, 'image'), 'The region at the lower right, 20% × 20%');
  assert.equal(anchorWords(null, 'image'), 'The whole picture');
});

const it = (over: Partial<Item>): Item => ({ project: 'p', worktree: 'add-head', item: 'add-head:openspec/figures/a.png', kind: 'image', state: 'needs_review', by: 'cx', base: '', at: '', comments: null, ...over });

test('a file\'s type in the tree, by the hub\'s type, its item\'s kind, or its ending; a deletion that waits', () => {
  assert.equal(typeOf({ path: 'x/run.pt', file: { path: 'x/run.pt', size: 1, modified_at: '', type: 'other' } }), 'other');
  assert.equal(typeOf({ path: 'figures/a.png', item: it({}) }), 'image');
  assert.equal(typeOf({ path: 'b.csv', item: it({ kind: 'text', item: 'add-head:openspec/b.csv' }) }), 'text');
  assert.equal(typeOf({ path: 'c.jpg' }), 'image');
  assert.equal(typeOf({ path: 'd.md' }), 'markdown');
  assert.equal(typeOf({ path: 'e.zip' }), 'other');
  assert.deepEqual(markOf(it({ gone: true })), { mark: 'review', words: 'deleted: waits for you', waits: true, settled: false });
});
