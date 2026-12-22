// A direction control in an agent's words turns the text after it; the page names each one instead (text.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markTurnsHtml, turnOf, turns, turnsNamed, TURN_NAMES } from '../../src/text.ts';

test('words are cut into plain text and the direction controls in them, each named; words without one stay whole', () => {
  assert.deepEqual(turns('plain words'), ['plain words']);
  assert.deepEqual(turns('a‏b‎c؜d').map((p) => (typeof p === 'string' ? p : p.short)), ['a', 'RLM', 'b', 'LRM', 'c', 'ALM', 'd'],
    'a direction mark, which reorders the numbers and signs around it, is cut out and named too');
  assert.equal(turnOf('‏').name, 'right-to-left mark (U+200F): drawn as a mark, it reorders no text here');
  assert.equal(turnOf('؜').name, 'Arabic letter mark (U+061C): drawn as a mark, it reorders no text here');
  assert.equal(turnOf('‎').name, 'left-to-right mark (U+200E): drawn as a mark, it reorders no text here');
  assert.deepEqual(turns(''), ['']);
  const cut = turns('is ‮ton devorppa‬.');
  assert.equal(cut.length, 5);
  assert.equal(cut[0], 'is ');
  assert.deepEqual(cut[1], turnOf('‮'));
  assert.equal(cut[2], 'ton devorppa');
  assert.deepEqual(cut[3], turnOf('‬'));
  assert.equal(cut[4], '.');
  assert.deepEqual(turns('⁦⁩').map((p) => (typeof p === 'string' ? p : p.short)), ['LRI', 'PDI']);
  const all = '‪‫‬‭‮⁦⁧⁨⁩';
  assert.deepEqual(turns(all).map((p) => (typeof p === 'string' ? p : p.short)), ['LRE', 'RLE', 'PDF', 'LRO', 'RLO', 'LRI', 'RLI', 'FSI', 'PDI']);
  assert.equal(turnOf('‮').name, 'right-to-left override (U+202E): drawn as a mark, it turns no text here');
  assert.equal(turnOf('‮').char, '‮', 'the character itself is kept');
  assert.deepEqual([...TURN_NAMES].sort(), ['ALM', 'FSI', 'LRE', 'LRI', 'LRM', 'LRO', 'PDF', 'PDI', 'RLE', 'RLI', 'RLM', 'RLO']);
});

test('for a place that holds text only, each direction control reads as its short name in brackets', () => {
  assert.equal(turnsNamed('is ‮ton devorppa'), 'is [RLO]ton devorppa');
  assert.equal(turnsNamed('none here'), 'none here');
  assert.equal(turnsNamed('went ‏71 → 93‏'), 'went [RLM]71 → 93[RLM]');
});

test('in markup, a control in the text becomes its mark, one in a tag is named, one in a formula\'s source is left', () => {
  assert.equal(markTurnsHtml('<p>plain</p>'), '<p>plain</p>');
  const out = markTurnsHtml('<p title="a‮b">x‮y <span class="math" data-math="inline">t‮u</span> z‮</p>');
  assert.match(out, /^<p title="a\[RLO\]b">x<span class="bidi" data-bidi="RLO"/);
  assert.match(out, /<span class="math" data-math="inline">t‮u<\/span> z<span class="bidi"/);
  assert.equal(out.split('‮').length - 1, 3, 'every control is kept: two in marks, one in the formula');
});
