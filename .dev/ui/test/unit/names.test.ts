// How the page names a file (src/names.ts): `<worktree>:<path>` with the path from the worktree's
// top, nothing before the colon for a file of the merged docs; the path `tree` and `doc` name a file
// by; a name as master reads it; the key of a tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beside, docName, docPathOf, DOCS, fileName, partsOf, shortName, treeKey, worktreeOf } from '../../src/names.ts';

const PROPOSAL = 'add-head:openspec/changes/add-head/proposal.md', CODE = 'add-head:src/loss.py', MERGED = ':openspec/specs/depth/spec.md';

test('the first colon parts a name: the worktree before it, the path from its top after it', () => {
  assert.deepEqual(partsOf(PROPOSAL), { worktree: 'add-head', path: 'openspec/changes/add-head/proposal.md' });
  assert.deepEqual(partsOf(CODE), { worktree: 'add-head', path: 'src/loss.py' });
  assert.deepEqual(partsOf(MERGED), { worktree: '', path: 'openspec/specs/depth/spec.md' }, 'nothing before the colon: the merged docs');
  assert.deepEqual(partsOf('add-head:notes/a:b.md'), { worktree: 'add-head', path: 'notes/a:b.md' }, 'a later colon belongs to the path');
  assert.deepEqual(partsOf('add-head:render'), { worktree: 'add-head', path: 'render' }, 'an outer thing');
  assert.deepEqual(partsOf('openspec/specs/depth/spec.md'), { worktree: '', path: 'openspec/specs/depth/spec.md' }, 'no colon: a path of the merged docs');
  assert.deepEqual([PROPOSAL, CODE, MERGED, 'add-head:notes/a:b.md', 'nocolon'].map(worktreeOf), ['add-head', 'add-head', '', 'add-head', '']);
});

test('the path tree and doc name a file by is the one from the openspec folder; a name outside that folder has none', () => {
  assert.equal(DOCS, 'openspec/');
  assert.equal(docPathOf(PROPOSAL), 'changes/add-head/proposal.md');
  assert.equal(docPathOf(MERGED), 'specs/depth/spec.md');
  assert.equal(docPathOf(CODE), null, 'code');
  assert.equal(docPathOf('add-head:render'), null, 'an outer thing');
  assert.equal(docPathOf('add-head:openspec/'), null, 'the folder itself is no file');
  assert.equal(docPathOf('add-head:openspec'), null);
  assert.equal(docPathOf('add-head:openspecs/a.md'), null, 'a folder whose name only starts like it');
  assert.equal(docPathOf('add-head:src/openspec/a.md'), null, 'an openspec folder deeper down is not the worktree\'s');
});

test('a file of an openspec folder is named from its worktree and its path there, and reads back', () => {
  assert.equal(docName('add-head', 'changes/add-head/proposal.md'), PROPOSAL);
  assert.equal(docName('', 'specs/depth/spec.md'), MERGED);
  for (const name of [PROPOSAL, MERGED, 'compare-losses:openspec/experiments/run-1/report.md'])
    assert.equal(docName(worktreeOf(name), docPathOf(name)!), name, name);
});

test('a name as master reads it: the path inside openspec for a document, else the path from the worktree\'s top', () => {
  assert.equal(shortName(PROPOSAL), 'changes/add-head/proposal.md');
  assert.equal(shortName(MERGED), 'specs/depth/spec.md');
  assert.equal(shortName(CODE), 'src/loss.py');
  assert.equal(shortName('add-head:render'), 'render');
  assert.deepEqual([PROPOSAL, CODE, MERGED, 'add-head:render', 'add-head:notes/a:b.md'].map(fileName), ['proposal.md', 'loss.py', 'spec.md', 'render', 'a:b.md']);
});

test('a path a doc writes beside itself names a file of the same folder: its own worktree\'s, or the merged docs\'', () => {
  assert.equal(beside(PROPOSAL, 'changes/add-head/figures/loss.png'), 'add-head:openspec/changes/add-head/figures/loss.png');
  assert.equal(beside(MERGED, 'specs/depth/figures/net.png'), ':openspec/specs/depth/figures/net.png');
});

test('the key of a tree: one per project and worktree, the merged docs with no worktree', () => {
  assert.equal(treeKey('demo', 'add-head'), 'demo\u001fadd-head');
  assert.equal(treeKey('demo', ''), 'demo\u001f');
  assert.equal(new Set([treeKey('demo', ''), treeKey('demo', 'add-head'), treeKey('demo', 'add'), treeKey('demo-add', 'head'), treeKey('demo', 'add-head2')]).size, 5);
});
