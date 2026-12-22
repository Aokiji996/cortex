// The keys' seam (src/keyreg.ts): a feature's keys are asked first, then the page's own; an Alt
// press reaches a feature from inside a box, a plain letter does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passKey, type KeyHandler, type KeyPress } from '../../src/keyreg.ts';
import type { Where } from '../../src/keys.ts';

const press = (key: string, alt = false): KeyPress => ({ key, alt, shift: false, repeat: false });
const at = (more: Partial<Where> = {}): Where => ({ key: '', mod: false, field: false, card: false, writing: false, marking: false, pop: false, ...more });

test('the features are asked first, in the order they were added; then the page\'s own keys', () => {
  const heard: string[] = [];
  const feature = (name: string, takes: string): KeyHandler => (p) => { heard.push(name); return p.key === takes; };
  const features = [feature('pdf', 'i'), feature('send', 's')];
  const own = (p: KeyPress) => { heard.push('own'); return p.key === 'u'; };
  assert.equal(passKey(press('i'), at({ key: 'i' }), false, own, features), 'feature');
  assert.deepEqual(heard.splice(0), ['pdf']);
  assert.equal(passKey(press('s'), at({ key: 's' }), false, own, features), 'feature');
  assert.deepEqual(heard.splice(0), ['pdf', 'send']);
  assert.equal(passKey(press('u'), at({ key: 'u' }), false, own, features), 'own');
  assert.deepEqual(heard.splice(0), ['pdf', 'send', 'own']);
  assert.equal(passKey(press('x'), at({ key: 'x' }), false, own, features), 'none');
});

test('Alt+A reaches a feature from inside a box; a plain a does not; Ctrl or Meta reaches no one', () => {
  const heard: string[] = [];
  const feature: KeyHandler = (p) => { heard.push(`${p.alt ? 'Alt+' : ''}${p.key}`); return p.key === 'a'; };
  const own = () => { heard.push('own'); return true; };
  assert.equal(passKey(press('a', true), at({ key: 'a', mod: true, field: true }), false, own, [feature]), 'feature');
  assert.equal(passKey(press('a'), at({ key: 'a', field: true }), false, own, [feature]), 'none');
  assert.equal(passKey(press('a', true), at({ key: 'a', mod: true }), true, own, [feature]), 'none');
  assert.equal(passKey(press('e', true), at({ key: 'e', mod: true, field: true }), false, own, [feature]), 'none', 'an Alt press no feature takes goes nowhere');
  assert.deepEqual(heard, ['Alt+a', 'Alt+e']);
});

test('the guards hold for the features: no key acts while a comment is written, in a question card or with the list open; ? and Esc keep their ways', () => {
  let asked = 0;
  const features = [() => { asked++; return true; }];
  const own = () => true;
  assert.equal(passKey(press('s'), at({ key: 's', writing: true }), false, own, features), 'none');
  assert.equal(passKey(press('s'), at({ key: 's', card: true }), false, own, features), 'none');
  assert.equal(passKey(press('s', true), at({ key: 's', mod: true, card: true }), false, own, features), 'none', 'an Alt press in a question card is the card\'s');
  assert.equal(passKey(press('s'), at({ key: 's', pop: true }), false, own, features), 'none');
  assert.equal(passKey(press('Escape'), at({ key: 'Escape', pop: true }), false, own, features), 'close-list');
  assert.equal(passKey(press('?'), at({ key: '?' }), false, own, features), 'toggle-list');
  assert.equal(asked, 0, 'no feature was asked');
});
