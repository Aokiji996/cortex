// The task-list line a box of a vault doc stands on (src/tasks.ts `taskAt`): its number, its
// text as the file holds it and whether its box is ticked, which is what the page sends the hub to
// tick or untick it; and no line where the hub would tick none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskAt } from '../../src/tasks.ts';

const DOC = ['# Today', '', '- [ ] read the paper', '- [x] run the ablation', '  * [X] with the frozen encoder', '+ [ ]', '- a plain item', 'Words.'].join('\n');

test('a task-list line: its number counted from 1, its text as the file holds it, and whether its box is ticked', () => {
  assert.deepEqual(taskAt(DOC, 3), { line: 3, was: '- [ ] read the paper', checked: false });
  assert.deepEqual(taskAt(DOC, 4), { line: 4, was: '- [x] run the ablation', checked: true });
  assert.deepEqual(taskAt(DOC, 5), { line: 5, was: '  * [X] with the frozen encoder', checked: true }, 'indented, another bullet, a capital X');
  assert.deepEqual(taskAt(DOC, 6), { line: 6, was: '+ [ ]', checked: false }, 'a box with no words after it');
  assert.deepEqual(taskAt('-   [ ]  spaced   out  ', 1), { line: 1, was: '-   [ ]  spaced   out  ', checked: false }, 'the line whole, its spaces too: the hub compares it with the file');
  assert.deepEqual(taskAt('\t- [x] under a tab', 1), { line: 1, was: '\t- [x] under a tab', checked: true });
});

test('a file with Windows line ends gives the line without its return', () => {
  const doc = '# Today\r\n- [ ] read the paper\r\n- [x] done\r\n';
  assert.deepEqual(taskAt(doc, 2), { line: 2, was: '- [ ] read the paper', checked: false });
  assert.deepEqual(taskAt(doc, 3), { line: 3, was: '- [x] done', checked: true });
});

test('a line that is no task-list line gives nothing: no box is ticked there', () => {
  assert.equal(taskAt(DOC, 1), null, 'a heading');
  assert.equal(taskAt(DOC, 2), null, 'an empty line');
  assert.equal(taskAt(DOC, 7), null, 'a list item with no box');
  assert.equal(taskAt(DOC, 8), null, 'words');
  assert.equal(taskAt(DOC, 0), null, 'before the first line');
  assert.equal(taskAt(DOC, 9), null, 'past the last line');
  assert.equal(taskAt('', 1), null);
  for (const line of ['[ ] no bullet', '-[ ] no space after the bullet', '- [] an empty box', '- [y] another sign', '- [xx] two signs', '- [ x] two signs', '- ( ) round', 'x - [ ] words before it',
    '1. [ ] a numbered item', '> - [ ] inside a quote'])
    assert.equal(taskAt(line, 1), null, line);
});
