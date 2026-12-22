// A project's worktrees in words and in races (src/worktrees.ts): worktrees that name the same
// OpenSpec change form a race, also through a third worktree; the ones that race with none stand
// alone; who holds a worktree, what its holder has not read, its items by state; and the documents of
// one change, which a race lists side by side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeFiles, countWords, holderWords, racesOf, shortHead, unreadWords } from '../../src/worktrees.ts';
import type { Holder, Item, Worktree } from '../../src/types.ts';

const NOW = Date.parse('2026-12-08T10:00:00.000Z');
const minutesAgo = (n: number): string => new Date(NOW - n * 60_000).toISOString();
const holder = (client: string, since = minutesAgo(3)): Holder => ({ client, terminal: 't1', gen: 1, since });
const wt = (name: string, openspec: string[] = [], over: Partial<Worktree> = {}): Worktree => ({
  name, path: `/home/master/orca/${name}`, branch: name, head: '0123456789abcdef0123456789abcdef01234567', holder: holder('cx'), openspec,
  waits: 0, commented: 0, approved: 0, held: 0, unread: 0, unread_since: '', settled: false, ...over,
});
const shape = (r: ReturnType<typeof racesOf>) => ({ races: r.races.map((x) => ({ changes: x.changes, worktrees: x.worktrees.map((w) => w.name) })), single: r.single.map((w) => w.name) });

test('two worktrees that name the same OpenSpec change form a race; the others stand alone', () => {
  const list = [wt('add-head-cx', ['add-head']), wt('fix-loader', ['fix-loader']), wt('add-head-cc', ['add-head']), wt('scratch')];
  assert.deepEqual(shape(racesOf(list)), {
    races: [{ changes: ['add-head'], worktrees: ['add-head-cc', 'add-head-cx'] }],
    single: ['fix-loader', 'scratch'],
  });
  const r = racesOf(list);
  assert.equal(r.races[0]!.worktrees[1], list[0], 'the worktrees themselves, not copies');
  assert.deepEqual(shape(racesOf([])), { races: [], single: [] });
});

test('sharing through a third worktree forms one race, which names every change two of its worktrees share', () => {
  const list = [wt('c', ['calib']), wt('a', ['add-head']), wt('b', ['add-head', 'calib', 'only-b']), wt('d', ['only-d'])];
  assert.deepEqual(shape(racesOf(list)), {
    races: [{ changes: ['add-head', 'calib'], worktrees: ['a', 'b', 'c'] }],
    single: ['d'],
  }, 'a and c share nothing, and race through b; a change one worktree alone names is not the race\'s');
  // the bridge comes last by name: the two races it joins become one
  assert.deepEqual(shape(racesOf([wt('a', ['x']), wt('b', ['y']), wt('z', ['x', 'y']), wt('c', ['y'])])), {
    races: [{ changes: ['x', 'y'], worktrees: ['a', 'b', 'c', 'z'] }], single: [],
  });
});

test('the races stand by their first change, their worktrees and the single ones by name, whatever the order the hub gives', () => {
  const list = [wt('w4', ['beta']), wt('solo-b'), wt('w2', ['alpha']), wt('w3', ['beta']), wt('solo-a', ['gamma']), wt('w1', ['alpha'])];
  const want = {
    races: [{ changes: ['alpha'], worktrees: ['w1', 'w2'] }, { changes: ['beta'], worktrees: ['w3', 'w4'] }],
    single: ['solo-a', 'solo-b'],
  };
  assert.deepEqual(shape(racesOf(list)), want);
  assert.deepEqual(shape(racesOf([...list].reverse())), want);
  assert.deepEqual(list.map((w) => w.name), ['w4', 'solo-b', 'w2', 'w3', 'solo-a', 'w1'], 'the list given is left as it was');
});

test('a worktree with no OpenSpec change races with none, also when the hub names no list for it', () => {
  const bare = wt('bare', [], { openspec: null as unknown as string[] });
  assert.deepEqual(shape(racesOf([bare, wt('empty'), wt('one', ['add-head'])])), { races: [], single: ['bare', 'empty', 'one'] });
});

test('who holds a worktree: the agent\'s type as master reads it and since when, or nobody', () => {
  assert.equal(holderWords(wt('a'), NOW), 'Codex · since 3 min ago');
  assert.equal(holderWords({ holder: holder('cc', minutesAgo(125)) }, NOW), 'Claude Code · since 2 h ago');
  assert.equal(holderWords({ holder: holder('ag', '') }, NOW), 'Antigravity', 'no moment: the type alone');
  assert.equal(holderWords({ holder: holder('zz', minutesAgo(0)) }, NOW), 'zz · since just now', 'a type the page does not know keeps its name');
  assert.equal(holderWords({ holder: null }, NOW), 'Nobody holds it');
});

test('what master sent and the holder has not read: by whom it is not read, or that it waits for an agent', () => {
  const of = (unread: number, h: Holder | null, unread_since = minutesAgo(5)) => unreadWords({ holder: h, unread, unread_since }, NOW);
  assert.equal(of(0, holder('cx')), '', 'nothing unread: nothing said');
  assert.equal(of(0, null), '');
  assert.equal(of(2, holder('cx')), '2 things you sent are not read by Codex yet · since 5 min ago');
  assert.equal(of(1, holder('cc'), ''), '1 thing you sent is not read by Claude Code yet');
  assert.equal(of(1, null, ''), '1 thing you sent waits for an agent to take it');
  assert.equal(of(3, null, minutesAgo(60)), '3 things you sent wait for an agent to take it · since 1 h ago');
});

test('a worktree\'s items by state in words; a commit by its first seven signs', () => {
  assert.equal(countWords({ waits: 3, commented: 1, approved: 2 }), '3 to review, 1 commented, 2 approved');
  assert.equal(countWords({ waits: 0, commented: 0, approved: 4 }), '4 approved');
  assert.equal(countWords({ waits: 1, commented: 0, approved: 0 }), '1 to review');
  assert.equal(countWords({ waits: 0, commented: 0, approved: 0 }), 'nothing in review');
  assert.equal(shortHead('0123456789abcdef0123456789abcdef01234567'), '0123456');
  assert.equal(shortHead(''), '');
});

test('the documents of one change in one worktree, each by its path inside the change, in the order of their paths', () => {
  const item = (worktree: string, path: string, kind: Item['kind'] = 'markdown'): Item =>
    ({ project: 'demo', worktree, item: `${worktree}:${path}`, kind, state: 'needs_review', by: 'cx', base: '', at: minutesAgo(1), hash: 'h', comments: [] });
  const items = [
    item('add-head-cx', 'openspec/changes/add-head/tasks.md'), item('add-head-cx', 'openspec/changes/add-head/specs/depth/spec.md'),
    item('add-head-cx', 'openspec/changes/add-head/proposal.md'),
    item('add-head-cc', 'openspec/changes/add-head/proposal.md'),                // the other worktree of the race
    item('add-head-cx', 'openspec/changes/add-head-2/proposal.md'),              // another change, whose name starts alike
    item('add-head-cx', 'openspec/specs/depth/spec.md'),                         // a document of no change
    item('add-head-cx', 'src/changes/add-head/loss.py', 'code'), item('add-head-cx', 'render', 'outer'),
  ];
  const got = changeFiles(items, 'add-head-cx', 'add-head');
  assert.deepEqual(got.map((x) => x.path), ['proposal.md', 'specs/depth/spec.md', 'tasks.md']);
  assert.equal(got[0]!.item, items[2], 'each with its item');
  assert.deepEqual(changeFiles(items, 'add-head-cc', 'add-head').map((x) => x.item.item), ['add-head-cc:openspec/changes/add-head/proposal.md']);
  assert.deepEqual(changeFiles(items, 'add-head-cx', 'calib'), []);
  assert.deepEqual(changeFiles([], 'add-head-cx', 'add-head'), []);
});
