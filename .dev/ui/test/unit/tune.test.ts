// The layout's numbers tried in this browser (src/tune.ts): what the storage holds, read defensively.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTuned, shareOf } from '../../src/tune.ts';

test('a table\'s share is held between 50% and 100%, in steps of 5%; what is no number is none', () => {
  assert.equal(shareOf(0.7), 0.7);
  assert.equal(shareOf('0.85'), 0.85);
  assert.equal(shareOf(0.72), 0.7);
  assert.equal(shareOf(0.2), 0.5);
  assert.equal(shareOf(3), 1);
  for (const none of ['', 'wide', null, undefined, NaN, {}]) assert.equal(shareOf(none), undefined, String(none));
});

test('what is kept is read defensively: anything else is nothing tried', () => {
  assert.deepEqual(parseTuned('{"tableShare":0.6,"tableFit":"stretch"}'), { tableShare: 0.6, tableFit: 'stretch' });
  assert.deepEqual(parseTuned('{"tableFit":"content"}'), { tableFit: 'content' });
  for (const none of [null, '', 'not json', '[]', '7', '{"tableShare":"wide","tableFit":"all"}']) assert.deepEqual(parseTuned(none), {}, String(none));
});
