// A question's answer: chosen options, master's own words, or both; and the line that says what goes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerBody, answerLine, asks, chosenWords, howMany, keptAnswer, noteHint, toggled, unready } from '../../src/answer.ts';
import type { Question } from '../../src/types.ts';

const base: Question = {
  id: 1, project: 'atlas', worktree: 'add-head', by: 'cx', question: 'Which metric?', options: [{ key: 'A', label: 'Scale-invariant' }, { key: 'B', label: 'Metric' }],
  choose: 'one', least: 0, most: 0, answer: null, at: '2026-12-08T10:00:00Z',
};
const one = (over: Partial<Question> = {}): Question => ({ ...base, ...over });
const FIVE = ['A', 'B', 'C', 'D', 'E'].map((key, i) => ({ key, label: ['Depth', 'Normals', 'Pose', 'Masks', 'Flow'][i]! }));
const several = (over: Partial<Question> = {}): Question => one({ choose: 'several', options: FIVE, ...over });

test('how a question takes its options is what it says; only a several-choice question binds a number', () => {
  assert.deepEqual(asks(one()), { several: false, least: 0, most: 0 });
  assert.deepEqual(asks(several({ least: 2, most: 3 })), { several: true, least: 2, most: 3 });
  assert.deepEqual(asks(one({ least: 2, most: 3 })), { several: false, least: 0, most: 0 });
});

test('the line under a question says how many to choose', () => {
  assert.equal(howMany(one()), 'Choose one');
  assert.equal(howMany(several()), 'Choose any that apply');
  assert.equal(howMany(several({ least: 2 })), 'Choose at least 2');
  assert.equal(howMany(several({ most: 3 })), 'Choose up to 3');
  assert.equal(howMany(several({ least: 1, most: 2 })), 'Choose 1 to 2');
  assert.equal(howMany(several({ least: 2, most: 2 })), 'Choose 2');
});

test('one choice: picking moves it, picking the picked one takes it off', () => {
  assert.deepEqual(toggled(one(), [], 'A'), ['A']);
  assert.deepEqual(toggled(one(), ['A'], 'B'), ['B']);
  assert.deepEqual(toggled(one(), ['B'], 'B'), []);
});

test('several choices: each is put on or taken off by itself, in the question\'s own order', () => {
  assert.deepEqual(toggled(several(), [], 'C'), ['C']);
  assert.deepEqual(toggled(several(), ['C'], 'A'), ['A', 'C']);
  assert.deepEqual(toggled(several(), ['A', 'C', 'E'], 'C'), ['A', 'E']);
  assert.deepEqual(toggled(several(), ['A'], 'Z'), ['A']);
});

test('the line says exactly what goes', () => {
  assert.equal(answerLine(one(), { options: [], text: '  ' }, false), '');
  assert.equal(answerLine(one(), { options: ['B'], text: '' }, false), 'Your answer: B — Metric');
  assert.equal(answerLine(one(), { options: ['B'], text: ' only indoors ' }, false), 'Your answer: B — Metric, with your note: only indoors');
  assert.equal(answerLine(several(), { options: ['A', 'C'], text: '' }, false), 'Your answer: A and C');
  assert.equal(answerLine(several(), { options: ['A', 'C', 'E'], text: 'pose first' }, false), 'Your answer: A, C and E, with your note: pose first');
  assert.equal(answerLine(one(), { options: [], text: 'do both' }, false), 'Your answer, in your own words: do both');
  assert.equal(answerLine(one(), { options: ['Z'], text: '' }, false), 'Your answer: Z');
});

test('a long note is shown by its first words before it is sent, and in full afterwards', () => {
  const note = 'Report the reflective surfaces in a table of their own and give one number without glass for the headline of the paper';
  assert.equal(answerLine(one(), { options: ['A'], text: note }, false), 'Your answer: A — Scale-invariant, with your note: Report the reflective surfaces in a table of their own and…');
  assert.equal(answerLine(one(), { options: ['A'], text: note }, true), `Your answer: A — Scale-invariant, with your note: ${note}`);
});

test('what was chosen, in words that stand alone', () => {
  assert.equal(chosenWords(several(), { options: ['A', 'C'], text: '' }), 'A — Depth · C — Pose');
  assert.equal(chosenWords(one(), { options: ['B'], text: 'only indoors' }), 'B — Metric · only indoors');
});

test('why an answer cannot be given yet', () => {
  assert.equal(unready(one(), { options: [], text: ' ' }), 'Choose an option or type your answer.');
  assert.equal(unready(one(), { options: ['A'], text: '' }), '');
  assert.equal(unready(one(), { options: [], text: 'do both' }), '');
  assert.equal(unready(one(), { options: ['A'], text: 'a note' }), '');
  const q = several({ least: 1, most: 2 });
  assert.equal(unready(q, { options: [], text: '' }), 'Choose an option or type your answer.');
  assert.equal(unready(q, { options: ['A', 'B', 'C'], text: '' }), 'Choose at most 2: 3 are chosen.');
  const q2 = several({ least: 2, most: 3 });
  assert.equal(unready(q2, { options: ['A'], text: 'note' }), 'Choose at least 2: 1 is chosen. Or choose none and answer in your own words.');
  assert.equal(unready(q2, { options: [], text: 'none of these' }), '');
  assert.equal(unready(one({ options: [] }), { options: [], text: '' }), 'Type your answer.');
});

test('what is sent is the chosen options and the words, both named', () => {
  assert.deepEqual(answerBody({ options: ['B'], text: ' only indoors ' }), { options: ['B'], text: 'only indoors' });
  assert.deepEqual(answerBody({ options: [], text: 'do both' }), { options: [], text: 'do both' });
});

test('the field says what it is', () => {
  assert.equal(noteHint(one(), []), 'Or answer in your own words');
  assert.equal(noteHint(one(), ['B']), 'Add a note to B');
  assert.equal(noteHint(several(), ['A', 'C']), 'Add a note to A and C');
  assert.equal(noteHint(one({ options: [] }), []), 'Answer in your own words');
});

test('a kept answer is read against the question: its own keys, in its own order; anything else is nothing', () => {
  assert.deepEqual(keptAnswer(several(), { options: ['C', 'Z', 'A', 3], text: 'x' }), { options: ['A', 'C'], text: 'x' });
  assert.equal(keptAnswer(one(), null), null);
  assert.equal(keptAnswer(one(), { options: 'A', text: '' }), null);
  assert.equal(keptAnswer(one(), { options: [] }), null);
});
