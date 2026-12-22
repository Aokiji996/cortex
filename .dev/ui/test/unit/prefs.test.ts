// What this browser keeps: the diff's mode is shown unless master hid it, what cannot be read gives
// the defaults, and the key it is kept under.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrefs, loadPrefs, parsePrefs, savePrefs, type Prefs } from '../../src/prefs.ts';

test('the changes are shown unless master hid them', () => {
  assert.equal(parsePrefs(null).diff, true, 'nothing kept');
  assert.equal(parsePrefs('{"theme":"dark"}').diff, true, 'kept before the switch existed');
  assert.equal(parsePrefs('{"theme":"dark"}').theme, 'dark');
  assert.equal(parsePrefs('{"diff":false}').diff, false);
  assert.equal(parsePrefs('{"diff":"no"}').diff, true, 'only false hides them');
});

test('what cannot be read gives the defaults', () => {
  for (const bad of ['', 'not json', '[]', '7', 'null']) assert.deepEqual(parsePrefs(bad), defaultPrefs());
});

test('what master set is kept in this browser under the page\'s own key, and read back; a browser that keeps nothing gives the defaults', () => {
  const kept = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  assert.deepEqual(loadPrefs(), defaultPrefs(), 'nothing kept yet');
  const set: Prefs = { theme: 'dark', notify: true, diff: false, open: { demo: true }, dirs: { 'demo\u001fadd-head\u001fchanges': true } };
  savePrefs(set);
  assert.deepEqual([...kept.keys()], ['hub-ui']);
  assert.deepEqual(loadPrefs(), set);
  const refuses = () => { throw new Error('storage is off'); };
  Object.assign(globalThis, { localStorage: { getItem: refuses, setItem: refuses } });
  savePrefs(set);
  assert.deepEqual(loadPrefs(), defaultPrefs());
});
