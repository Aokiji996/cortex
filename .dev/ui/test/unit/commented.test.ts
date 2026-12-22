// Changes since master's comments (R32): the text master was shown at the Send of
// comments is kept per item (here in memory: no IndexedDB outside a browser), the last 200; an item
// never approved whose hash moved since is compared with it; an approval drops it; otherwise the
// baseline, or nothing for a new file. The client's own diff reads as the hub's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentedOf, forgetCommented, KEEP_MOST, rememberCommented } from '../../src/commented.ts';
import { compareWith } from '../../src/compare.ts';
import { parseDiff, unifiedDiff } from '../../src/difftext.ts';

const A = 'add-head:openspec/changes/add-head/proposal.md', B = 'add-head:openspec/changes/add-head/design.md';

test('kept per project and item, read back, dropped by an approval, the oldest beyond 200 dropped', async () => {
  await rememberCommented('demo', A, '# A\n\nOne.\n', 'h1');
  assert.deepEqual(await commentedOf('demo', A), { text: '# A\n\nOne.\n', hash: 'h1' });
  assert.equal(await commentedOf('other', A), null, 'another project keeps its own');
  assert.equal(await commentedOf('demo', A.replace('add-head:', 'add-tail:')), null, 'and so does the same file of another worktree');
  await forgetCommented('demo', A);
  assert.equal(await commentedOf('demo', A), null);
  for (let i = 0; i <= KEEP_MOST; i++) await rememberCommented('many', `add-head:openspec/n${i}.md`, `${i}`, `h${i}`);
  assert.equal(await commentedOf('many', 'add-head:openspec/n0.md'), null, 'the oldest went');
  assert.deepEqual(await commentedOf('many', `add-head:openspec/n${KEEP_MOST}.md`), { text: `${KEEP_MOST}`, hash: `h${KEEP_MOST}` });
});

test('what a review compares with: approved; the text of the comments when the file moved since; the baseline; new; evidence nothing', async () => {
  const it = { project: 'demo', item: B, base: '', hash: 'h2', kind: 'markdown' as const, state: 'needs_review' as const };
  assert.deepEqual(await compareWith({ ...it, base: 'h0' }), { against: 'approved' });
  assert.deepEqual(await compareWith(it), { against: 'baseline' }, 'nothing kept: the baseline');
  assert.deepEqual(await compareWith({ ...it, baseline: false }), { against: 'new' }, 'not in the baseline: new, with no request');
  await rememberCommented('demo', B, '# B\n', 'h1');
  assert.deepEqual(await compareWith(it), { against: 'commented', text: '# B\n', hash: 'h1' });
  assert.deepEqual(await compareWith({ ...it, hash: 'h1' }), { against: 'baseline' }, 'the same bytes as at the Send: no change since the comments to show');
  assert.deepEqual(await compareWith({ ...it, base: 'h1' }), { against: 'approved' }, 'approved since: what master approved');
  assert.deepEqual(await compareWith({ ...it, kind: 'image' }), { against: 'baseline' }, 'a picture keeps no text');
  assert.deepEqual(await compareWith({ ...it, state: 'evidence' }), { against: 'none' });
});

test('the client diff reads as the hub\'s: kept, removed and added lines with their numbers', () => {
  assert.equal(unifiedDiff('a\nb\n', 'a\nb\n'), '');
  const rows = parseDiff(unifiedDiff('# T\n\nold line\nkept\n', '# T\n\nnew line\nkept\nmore\n'));
  assert.deepEqual(rows.map((r) => [r.kind, r.was ?? null, r.now ?? null, r.text]), [
    ['hunk', null, null, '@@ -1,4 +1,5 @@'],
    ['ctx', 1, 1, '# T'], ['ctx', 2, 2, ''],
    ['del', 3, 3, 'old line'], ['add', null, 3, 'new line'],
    ['ctx', 4, 4, 'kept'], ['add', null, 5, 'more'],
  ]);
});
