// What master wrote and has not sent, as the browser keeps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerKey, drafts, itemDraftKey, itemsKept, KEPT_MAX, parseDrafts, withDraft } from '../../src/drafts.ts';

const PLAN = 'add-head:openspec/changes/add-head/proposal.md', CODE = 'add-head:src/loss.py';

test('what the storage holds is read defensively', () => {
  assert.deepEqual(parseDrafts(null), {});
  assert.deepEqual(parseDrafts('not json'), {});
  assert.deepEqual(parseDrafts('[1,2]'), {});
  assert.deepEqual(parseDrafts('{"a":{"at":1,"v":{"x":1}},"b":{"at":"x","v":1},"c":{"at":2,"v":null},"d":7}'), { a: { at: 1, v: { x: 1 } } });
});

test('a thing is kept under its key, taken out with null, and the oldest go beyond the limit', () => {
  let m = withDraft({}, 'a', { t: 1 }, 1);
  m = withDraft(m, 'b', 'x', 2);
  assert.deepEqual(Object.keys(m), ['a', 'b']);
  assert.deepEqual(Object.keys(withDraft(m, 'a', null, 3)), ['b']);
  for (let i = 0; i < KEPT_MAX + 5; i++) m = withDraft(m, `k${i}`, i, 10 + i);
  assert.equal(Object.keys(m).length, KEPT_MAX);
  assert.equal('a' in m, false);
  assert.equal(`k${KEPT_MAX + 4}` in m, true);
});

test('the keys of an answer and of an item\'s comments', () => {
  assert.equal(answerKey(7), 'q:7');
  assert.equal(itemDraftKey('demo', PLAN), `demo\u001f${PLAN}`);
});

test('the items of a project that hold something kept: only that project\'s, by their item key', () => {
  const m = { [itemDraftKey('demo', PLAN)]: { at: 1, v: 1 }, [itemDraftKey('demo', CODE)]: { at: 2, v: 1 }, [itemDraftKey('demox', PLAN)]: { at: 3, v: 1 }, 'q:4': { at: 4, v: 1 } };
  assert.deepEqual(itemsKept(m, 'demo').sort(), [PLAN, CODE], 'each by the name the hub gives its item');
  assert.deepEqual(itemsKept(m, 'demox'), [PLAN]);
  assert.deepEqual(itemsKept(m, 'dem'), []);
});

test('what is kept lies in this browser under the page\'s own key, and is read back from it; a browser that keeps nothing loses it and breaks nothing', () => {
  const kept = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  drafts.write(answerKey(7), { options: ['A'], text: 'only indoors' });
  drafts.write(itemDraftKey('demo', PLAN), { hash: 'h1', list: [] });
  assert.equal(drafts.KEY, 'hub-ui-drafts');
  assert.deepEqual([...kept.keys()], ['hub-ui-drafts']);
  assert.deepEqual(drafts.read(answerKey(7)), { options: ['A'], text: 'only indoors' });
  assert.deepEqual(Object.keys(drafts.all()), ['q:7', itemDraftKey('demo', PLAN)]);
  drafts.write(answerKey(7), null);
  assert.equal(drafts.read(answerKey(7)), null);
  assert.deepEqual(Object.keys(drafts.all()), [itemDraftKey('demo', PLAN)]);
  const refuses = () => { throw new Error('storage is off'); };
  Object.assign(globalThis, { localStorage: { getItem: refuses, setItem: refuses } });
  drafts.write(answerKey(8), { options: [], text: 'x' });
  assert.equal(drafts.read(answerKey(8)), null);
  assert.deepEqual(drafts.all(), {});
});
