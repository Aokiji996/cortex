// The folds of the read views' trees kept in this browser (src/read/tree-folds.ts): every branch stands folded until
// master unfolds it; what he unfolded stays unfolded and what he folded again stays folded, across a reload; the
// branches down to what is shown stand unfolded by themselves (the view keeps them so); one record for the three
// trees, read again before each change, so a fold made in another tab stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  branchUnfolded, keepTreeFold, parseTreeFolds, pruneKeptTreeFolds, pruneTreeFolds, READ_TREE_KEY, readTreeFolds, rootUnfolded, wayTo,
} from '../../../src/read/tree-folds.ts';

const store = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

/** A tree as Learn's: two topics, one with a sub-topic that holds a chapter. */
const PARENT: Record<string, string> = { 'learn/rl': '', 'learn/rl/01-basics.md': 'learn/rl', 'learn/rl/agents': 'learn/rl', 'learn/rl/agents/01-search.md': 'learn/rl/agents', 'learn/sh': '' };
const parentOf = (k: string): string | undefined => PARENT[k];
/** Whether the tree draws a branch unfolded, as src/read/common.tsx asks: what is kept, the way to what is shown, and
 *  what master folded on that way since he came there. */
const unfolded = (s: ReturnType<typeof store>, key: string, current = '', shut: ReadonlySet<string> = new Set()): boolean => {
  const kept = readTreeFolds('learn', s);
  return key === '' ? rootUnfolded(kept.rootShut) : branchUnfolded(kept.open.has(key), wayTo(current, parentOf).has(key), shut.has(key));
};

test('the default: every branch is folded under a root that stands open, in a browser that keeps nothing and in one that kept folded branches before', () => {
  const s = store();
  for (const k of Object.keys(PARENT)) assert.equal(unfolded(s, k), false, k);
  assert.equal(unfolded(s, ''), true, 'the root stands open');
  for (const raw of [null, '', 'not json', '[]', '"x"', '{"library":"a","math":[1,""],"roots":"learn"}']) {
    const f = parseTreeFolds(raw);
    assert.deepEqual([[...f.library.open], [...f.math.open], [...f.learn.open], f.library.rootShut, f.learn.rootShut], [[], [], [], false, false], String(raw));
  }
});

test('the memory: what master unfolded stays unfolded and what he folded again stays folded, across a reload and beside another tab', () => {
  const s = store();
  keepTreeFold('math', 'math/Geometry', true, s);
  keepTreeFold('learn', 'learn/rl', true, s);
  s.m.set(READ_TREE_KEY, JSON.stringify({ ...JSON.parse(s.m.get(READ_TREE_KEY)!), library: ['C3DV0001'] }));      // another tab
  keepTreeFold('math', 'math/Algebra', true, s);
  assert.deepEqual(JSON.parse(s.m.get(READ_TREE_KEY)!), { library: ['C3DV0001'], math: ['math/Geometry', 'math/Algebra'], learn: ['learn/rl'], roots: [] });
  // a reload reads the record again
  assert.equal(unfolded(s, 'learn/rl'), true, 'unfolded, kept');
  assert.equal(unfolded(s, 'learn/rl/agents'), false, 'the branch under it is still folded');
  keepTreeFold('learn', 'learn/rl', false, s);
  assert.equal(unfolded(s, 'learn/rl'), false, 'folded again, kept');
  keepTreeFold('math', 'math/Geometry', false, s);
  assert.deepEqual([...readTreeFolds('math', s).open], ['math/Algebra']);
  const before = s.m.get(READ_TREE_KEY);
  keepTreeFold('math', 'math/Geometry', false, s);
  assert.equal(s.m.get(READ_TREE_KEY), before, 'no change, no write');
});

test('the root stands open until master folds it, and that is kept too', () => {
  const s = store();
  keepTreeFold('learn', '', false, s);
  assert.deepEqual(JSON.parse(s.m.get(READ_TREE_KEY)!).roots, ['learn']);
  assert.equal(unfolded(s, ''), false);
  assert.equal(readTreeFolds('math', s).rootShut, false, 'each tree its own root');
  keepTreeFold('learn', '', true, s);
  assert.equal(unfolded(s, ''), true);
  assert.deepEqual(JSON.parse(s.m.get(READ_TREE_KEY)!).roots, []);
});

test('the branch of what is open is unfolded down to it, which the view keeps; one master folds on the way stays folded for that place', () => {
  const s = store(), chapter = 'learn/rl/agents/01-search.md';
  assert.deepEqual([...wayTo(chapter, parentOf)], ['learn/rl/agents', 'learn/rl']);
  assert.deepEqual([...wayTo('', parentOf)], [], 'nothing shown: no way');
  assert.deepEqual([...wayTo('learn/gone.md', parentOf)], [], 'what is shown is no branch of the tree');
  assert.deepEqual([...wayTo('learn/rl', parentOf)], [], 'a top branch has none above it');
  for (const k of ['learn/rl', 'learn/rl/agents']) assert.equal(unfolded(s, k, chapter), true, `${k} is on the way`);
  assert.equal(unfolded(s, 'learn/sh', chapter), false, 'a branch beside the way stays folded');
  assert.equal(s.m.has(READ_TREE_KEY), false, 'asking what is unfolded keeps nothing: the view keeps the way');
  // master folds a branch of the way: it holds while that chapter is shown, and is gone at another place
  assert.equal(unfolded(s, 'learn/rl', chapter, new Set(['learn/rl'])), false);
  assert.equal(unfolded(s, 'learn/rl', 'learn/rl/01-basics.md'), true, 'at another place the way stands unfolded again');
  // a branch master unfolded himself stays so whatever is shown
  keepTreeFold('learn', 'learn/rl', true, s);
  assert.equal(unfolded(s, 'learn/rl', 'learn/sh'), true);
  const loop: Record<string, string> = { a: 'b', b: 'a' };
  assert.deepEqual([...wayTo('a', (k) => loop[k])].sort(), ['a', 'b'], 'a loop of parents ends');
});

test('what is kept of branches that are gone is forgotten', () => {
  const open = new Set(['a', 'b']);
  assert.equal(pruneTreeFolds(open, new Set(['a', 'b', 'c'])), open, 'the same set when none went');
  assert.deepEqual([...pruneTreeFolds(open, new Set(['a']))], ['a']);
  const s = store();
  keepTreeFold('library', 'GONE0001', true, s);
  keepTreeFold('library', 'KEPT0001', true, s);
  keepTreeFold('library', '', false, s);
  pruneKeptTreeFolds('library', new Set(['KEPT0001']), s);
  assert.deepEqual([[...readTreeFolds('library', s).open], readTreeFolds('library', s).rootShut], [['KEPT0001'], true], 'the root\'s fold stays');
});

test('a browser that keeps nothing still folds', () => {
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual([...readTreeFolds('math', broken).open], []);
  assert.doesNotThrow(() => keepTreeFold('math', 'x', true, broken));
  const bare = (() => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; })();
  keepTreeFold('math', 'x', true, bare);
  assert.deepEqual([...readTreeFolds('math', bare).open], ['x'], 'a storage that removes nothing still keeps');
});
