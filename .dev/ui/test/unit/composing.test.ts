// The comment a tab is writing (47): each tab's words under a key of its own; a tab with none of its
// own on a file takes the newest a closed tab left there, never an open tab's. Ported from the old
// page's drafts tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWriting, slotKey, slotsOf, takeable } from '../../src/composing.ts';

const PLAN = 'add-head:openspec/changes/add-head/proposal.md';

test('each tab keeps its words on a file under a key of its own; the slots of a file come newest first', () => {
  assert.equal(slotKey('demo', PLAN, 't1'), `compose:demo\u001f${PLAN}#t1`);
  const all = { [slotKey('demo', PLAN, 't1')]: { at: 1, v: { text: 'a' } }, [slotKey('demo', PLAN, 't2')]: { at: 3, v: { text: 'b' } },
    [slotKey('demo', PLAN + '.bak', 't3')]: { at: 9, v: { text: 'c' } }, [`demo\u001f${PLAN}`]: { at: 5, v: { list: [] } } };
  assert.deepEqual(slotsOf(all, 'demo', PLAN).map((s) => s.tab), ['t2', 't1']);
});

test('a tab takes the newest slot of a closed tab, never an open tab\'s nor its own', () => {
  const all = { [slotKey('demo', PLAN, 'gone')]: { at: 1, v: { text: 'a' } }, [slotKey('demo', PLAN, 'open')]: { at: 5, v: { text: 'b' } },
    [slotKey('demo', PLAN, 'gone2')]: { at: 3, v: { text: 'c' } } };
  assert.equal(takeable(all, 'demo', PLAN, new Set(['open', 'me']), 'me'), slotKey('demo', PLAN, 'gone2'));
  assert.equal(takeable(all, 'demo', PLAN, new Set(['open', 'gone', 'gone2']), 'me'), null);
});

test('what a slot holds is read defensively', () => {
  assert.equal(readWriting(null), null);
  assert.equal(readWriting({ anchor: null }), null);
  assert.deepEqual(readWriting({ text: 'x', kind: 'explain', edit: 'd1', quote: 'q', anchor: { lines: [1, 1], quote: 'q' } }),
    { anchor: { lines: [1, 1], quote: 'q' }, quote: 'q', text: 'x', kind: 'explain', edit: 'd1' });
  assert.deepEqual(readWriting({ text: '', kind: 'other' }), { anchor: null, quote: '', text: '' });
});
