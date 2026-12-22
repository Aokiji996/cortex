// The guard against too many tabs (66): who is open, and which hidden tab lets its stream go. Ported
// from the old page's hub-tabs tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hearTab, HIDDEN_STREAM_MS, pausesStream, tabsAtRoll, type TabPresence } from '../../src/tabs-guard.ts';

test('hello, replies and goodbye keep the roll call, with two unanswered calls before expiry', () => {
  const start = new Map<string, TabPresence>();
  const heard = hearTab(start, { kind: 'hello', id: 'other', shown: 20 }, 'own', 0);
  assert.equal(start.size, 0);
  assert.equal(hearTab(heard, { kind: 'roll', id: 'own', shown: 40 }, 'own', 1), heard);
  assert.equal(tabsAtRoll(heard, 2).size, 1, 'the second roll call still has time to receive an answer');
  assert.equal(tabsAtRoll(heard, 3).size, 0);
  const answered = hearTab(heard, { kind: 'here', id: 'other', shown: 10 }, 'own', 2);
  assert.equal(answered.get('other')?.shown, 20, 'an older byline does not take back a more recent showing');
  assert.equal(tabsAtRoll(answered, 3).size, 1);
  assert.equal(hearTab(answered, { kind: 'goodbye', id: 'other' }, 'own', 3).size, 0);
});

test('only hidden tabs outside the three most recently shown give up their stream after the grace period', () => {
  const five = Array.from({ length: 5 }, (_, i) => ({ id: String(i), shown: i, round: 0 }));
  const held = (own: TabPresence, hidden: number | null, now: number, tabs = five) =>
    pausesStream(own, new Map(tabs.filter(tab => tab.id !== own.id).map(tab => [tab.id, tab])), hidden, now);
  assert.deepEqual(five.map(tab => held(tab, 0, HIDDEN_STREAM_MS)), [true, true, false, false, false]);
  assert.equal(held(five[0]!, null, HIDDEN_STREAM_MS), false);
  assert.equal(held(five[0]!, 0, HIDDEN_STREAM_MS - 1), false);
  assert.equal(held(five[0]!, 0, HIDDEN_STREAM_MS, five.slice(0, 3)), false);
});
