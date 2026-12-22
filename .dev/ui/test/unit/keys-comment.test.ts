// Alt+E and Alt+A (15): which press is which, by the key or by its place where Alt changed the letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentKey } from '../../src/keys-comment.ts';

test('Alt+E explains, Alt+A approves; without Alt neither', () => {
  assert.equal(commentKey({ key: 'e', alt: true }), 'explain');
  assert.equal(commentKey({ key: 'A', alt: true }), 'approve');
  assert.equal(commentKey({ key: '´', alt: true, code: 'KeyE' }), 'explain', 'a layout where Alt changes the letter');
  assert.equal(commentKey({ key: 'å', alt: true, code: 'KeyA' }), 'approve');
  assert.equal(commentKey({ key: 'a', alt: false }), null);
  assert.equal(commentKey({ key: 'x', alt: true }), null);
});
