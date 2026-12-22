// What the review says of a LaTeX document's build (src/build.ts): nothing for a built one, one line
// while it is built anew, the failure with the log's error lines; whether two answers say the same;
// and which entry of the hub's answer is a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSays, firstBuild, sameBuild } from '../../src/build.ts';
import type { Build } from '../../src/types.ts';

const B: Build = { worktree: 'add-paper', document: 'openspec/paper/main.tex', pdf: 'openspec/paper/main.pdf', state: 'built', since: '2026-12-21T10:00:00Z' };

test('a built document, and a hub that builds none, need no word', () => {
  assert.equal(buildSays(B, true), null);
  assert.equal(buildSays(B, false), null);
  assert.equal(buildSays(null, true), null);
  assert.equal(buildSays({ ...B, state: 'later' as Build['state'] }, true), null, 'a state this page does not know');
});

test('a document that waits or is being built says so in one line, by whether a PDF is shown', () => {
  for (const state of ['waiting', 'building'] as const) {
    assert.deepEqual(buildSays({ ...B, state }, true), { state: 'building', text: 'This PDF is being built anew. The one shown is from before the last change.', errors: [] });
    assert.deepEqual(buildSays({ ...B, state }, false), { state: 'building', text: 'paper/main.pdf is being built. There is no PDF yet.', errors: [] });
  }
});

test('a failed build names its document, says which PDF is shown, and carries the error lines', () => {
  const errors = ['./sections/02-method.tex:7: Undefined control sequence.', 'l.7 \\foo', ''];
  assert.deepEqual(buildSays({ ...B, state: 'failed', errors }, true),
    { state: 'failed', text: 'The build of paper/main.tex failed. The PDF shown is the last good one.', errors });
  assert.deepEqual(buildSays({ ...B, state: 'failed' }, false), { state: 'failed', text: 'The build of paper/main.tex failed. There is no PDF yet.', errors: [] });
  assert.deepEqual(buildSays({ ...B, state: 'failed', errors: ['x', 7 as unknown as string] }, true)?.errors, ['x'], 'a line that is no text is left out');
});

test('two answers say the same when their document, state, time and error lines agree', () => {
  assert.equal(sameBuild(null, null), true);
  assert.equal(sameBuild(B, null), false);
  assert.equal(sameBuild(B, { ...B }), true);
  assert.equal(sameBuild(B, { ...B, state: 'building' }), false);
  assert.equal(sameBuild(B, { ...B, since: '2026-12-21T10:00:05Z' }), false);
  assert.equal(sameBuild({ ...B, state: 'failed', errors: ['a'] }, { ...B, state: 'failed', errors: ['b'] }), false);
  assert.equal(sameBuild({ ...B, state: 'failed', errors: ['a'] }, { ...B, state: 'failed', errors: ['a'] }), true);
});

test('the hub\'s answer: its first build, with the fields it gave; none for an empty list or another shape', () => {
  assert.deepEqual(firstBuild([{ ...B, state: 'failed', errors: ['e'], undefined: ['u'], more: 1 }]), { ...B, state: 'failed', errors: ['e'], undefined: ['u'] });
  assert.deepEqual(firstBuild([null, { document: 'a.tex', pdf: 'a.pdf', state: 'waiting' }]), { worktree: '', document: 'a.tex', pdf: 'a.pdf', state: 'waiting', since: '' });
  assert.equal(firstBuild([]), null);
  assert.equal(firstBuild({}), null);
  assert.equal(firstBuild(null), null);
  assert.equal(firstBuild([{ state: 'built' }]), null);
});
