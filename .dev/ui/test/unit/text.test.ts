// Small words: counts, moments, sizes, first words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, clock, firstWords, joints, plural, size } from '../../src/text.ts';

test('a count names its word in the singular for one', () => {
  assert.equal(plural(0, 'code file'), '0 code files');
  assert.equal(plural(1, 'code file'), '1 code file');
  assert.equal(plural(4, 'code file'), '4 code files');
});

test('how long ago, in words', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(ago('2026-12-08T11:59:30Z', now), 'just now');
  assert.equal(ago('2026-12-08T11:55:00Z', now), '5 min ago');
  assert.equal(ago('2026-12-08T09:00:00Z', now), '3 h ago');
  assert.equal(ago('2026-12-07T11:00:00Z', now), '1 day ago');
  assert.equal(ago('2026-12-01T11:00:00Z', now), '7 days ago');
  assert.equal(ago('2026-12-08T12:00:10Z', now), 'just now');     // a clock a little ahead
  assert.equal(ago('', now), '');
  assert.equal(ago('not a time', now), '');
});

test('a moment as a time of day, with its day when that is not today', () => {
  const now = new Date(2026, 11, 8, 15, 0).getTime();
  assert.equal(clock(new Date(2026, 11, 8, 9, 5).toISOString(), now), '09:05');
  assert.equal(clock(new Date(2026, 10, 30, 21, 40).toISOString(), now), '2026-11-30 21:40');
  assert.equal(clock('', now), '');
});

test('a size in bytes, kB or MB', () => {
  assert.equal(size(512), '512 B');
  assert.equal(size(2048), '2.0 kB');
  assert.equal(size(200 * 1024), '200 kB');
  assert.equal(size(5 * 1024 * 1024), '5.0 MB');
});

test('the first words of a text, on one line', () => {
  assert.equal(firstWords('short enough'), 'short enough');
  assert.equal(firstWords('one\ntwo   three'), 'one two three');
  assert.equal(firstWords('Report the reflective surfaces in a table of their own and give one number'), 'Report the reflective surfaces in a table of their own and…');
  assert.equal(firstWords('x'.repeat(80)), 'x'.repeat(60) + '…');
});

test('a name is cut at its joints, where a long one may wrap: after - _ and /, before a dot, and never before a file\'s ending', () => {
  assert.deepEqual(joints('proposal.md'), ['proposal.md']);
  assert.deepEqual(joints('a-very-long_file.name.md'), ['a-', 'very-', 'long_', 'file', '.name.md']);
  assert.deepEqual(joints('2026-12-01_scale-invariant-loss_vs_berhu_loss.results.md'), ['2026-', '12-', '01_', 'scale-', 'invariant-', 'loss_', 'vs_', 'berhu_', 'loss', '.results.md']);
  assert.deepEqual(joints('changes/add-head/'), ['changes/', 'add-', 'head/']);
  assert.deepEqual(joints('.gitignore'), ['.gitignore']);
  assert.deepEqual(joints('notes.markdown'), ['notes', '.markdown'], 'an ending of more than five letters is a part of its own');
  assert.deepEqual(joints('NoJointAtAll'), ['NoJointAtAll']);
  assert.deepEqual(joints(''), []);
  for (const name of ['a..b', 'foo-.md', 'x', '-', 'a/b/c.tex', 'Monocular depth estimation.md', '__init__.py']) assert.equal(joints(name).join(''), name, `${name}: the parts, joined, are the name`);
});
