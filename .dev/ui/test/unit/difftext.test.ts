// The hub's unified diff as rows: hunks and both line counts, the whole file added, an empty
// diff, "No newline at end of file", a changed word marked in a pair of lines; a pair of lines as
// words; a text's lines with its removed lines put back where they stood.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedWords, inlineWords, lcs, parseDiff, sourceLines, type SrcLine } from '../../src/difftext.ts';
import { SAMPLE_TEX } from '../sample.ts';

const HEAD = 'diff --git approved/a.md now/a.md\nindex 1111111..2222222 100644\n--- approved/a.md\n+++ now/a.md\n';

test('hunks and both line counts', () => {
  const rows = parseDiff(HEAD + '@@ -1,4 +1,4 @@\n # Title\n-We train for 10 epochs.\n+We train for 20 epochs.\n same\n@@ -10,2 +10,3 @@ ctx\n ten\n+eleven\n twelve\n');
  assert.deepEqual(rows.map((r) => [r.kind, r.was ?? null, r.now ?? null]), [
    ['hunk', null, null], ['ctx', 1, 1], ['del', 2, 2], ['add', null, 2], ['ctx', 3, 3],
    ['hunk', null, null], ['ctx', 10, 10], ['add', null, 11], ['ctx', 11, 12],
  ]);
});

test('a changed word is marked in a pair of lines, the rest is not', () => {
  const rows = parseDiff(HEAD + '@@ -1 +1 @@\n-We train for 10 epochs.\n+We train for 20 epochs.\n');
  const del = rows.find((r) => r.kind === 'del')!, add = rows.find((r) => r.kind === 'add')!;
  assert.deepEqual(del.marks, [[13, 15]]);
  assert.equal(add.text.slice(...add.marks![0]!), '20');
  const w = changedWords('the scale loss', 'the scale-invariant loss');
  assert.deepEqual(w.was, []);
  assert.deepEqual(w.now.map(([a, b]) => 'the scale-invariant loss'.slice(a, b)), ['-invariant']);
});

test('the whole file added: a file never approved, against the empty blob', () => {
  const rows = parseDiff(HEAD + '@@ -0,0 +1,2 @@\n+# New\n+Text.\n');
  assert.deepEqual(rows.map((r) => [r.kind, r.now ?? null]), [['hunk', null], ['add', 1], ['add', 2]]);
});

test('an empty diff has no rows', () => {
  assert.deepEqual(parseDiff(''), []);
});

test('"No newline at end of file" is a note on its row, not a row', () => {
  const rows = parseDiff(HEAD + '@@ -1 +1 @@\n-last\n\\ No newline at end of file\n+last\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[1]!.noEol, true);
  assert.equal(rows[2]!.noEol, undefined);
});

test('lcs takes the shared ends off first and pairs what is left', () => {
  assert.deepEqual(lcs(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd']), [[0, 0], [2, 2], [3, 3]]);
});

const segs = (l: SrcLine) => l.segs.map((x) => [x.k, x.t]);
/** The text of the file as it is, from the lines drawn: what is kept and added, without what was removed. */
const nowText = (lines: SrcLine[], eol: boolean) => lines.filter((l) => l.kind !== 'del').map((l) => l.segs.filter((x) => x.k !== 'del').map((x) => x.t).join('')).join('\n') + (eol ? '\n' : '');
/** A diff as git writes it, of two texts, with every line in one hunk (enough for these tests). */
function diffOf(was: string, now: string, rows: string[]): string {
  const n = (t: string) => t.split('\n').length - (t.endsWith('\n') ? 1 : 0);
  return HEAD + `@@ -1,${n(was)} +1,${n(now)} @@\n` + rows.join('\n') + '\n';
}

test('two lines as words: what both have, the word removed where it stood, the word added', () => {
  assert.deepEqual(inlineWords('We train for 20 epochs.', 'We train for 30 epochs.'), [
    { t: 'We train for ', k: 'same' }, { t: '20', k: 'del' }, { t: '30', k: 'add' }, { t: ' epochs.', k: 'same' }]);
  assert.deepEqual(inlineWords('We train.', 'We train twice.'), [{ t: 'We train', k: 'same' }, { t: ' twice', k: 'add' }, { t: '.', k: 'same' }]);
  assert.deepEqual(inlineWords('alpha beta', 'gamma delta'), [{ t: 'alpha beta', k: 'del' }, { t: 'gamma delta', k: 'add' }], 'a line wholly different is one removal and one addition');
  assert.deepEqual(inlineWords('a  b', 'a b'), [{ t: 'a b', k: 'same' }], 'spacing alone is no change');
  for (const [a, b] of [['x = 1;', 'y = 2; z'], ['', 'new'], ['old', ''], ['a b c', 'a c b']]) {
    assert.equal(inlineWords(a!, b!).filter((x) => x.k !== 'del').map((x) => x.t).join(''), b, `the kept and added words are the line now: ${b}`);
  }
});

test('a source with a line removed and a word changed: the removed line stands before the line now where it was', () => {
  const now = SAMPLE_TEX.replace('% the method in one paragraph\n', '').replace('five epochs', 'ten epochs');
  const was = SAMPLE_TEX.split('\n'), cur = now.split('\n');
  const diff = diffOf(SAMPLE_TEX, now, [' ' + was[0], '-' + was[1], ' ' + was[2], ' ' + was[3], '-' + was[4], '+' + cur[3], ...was.slice(5, -1).map((l) => ' ' + l)]);
  const lines = sourceLines(now, parseDiff(diff))!;
  assert.ok(lines);
  assert.deepEqual(lines.map((l) => [l.now, l.kind]), [[1, 'same'], [null, 'del'], [2, 'same'], [3, 'same'], [4, 'chg'], [5, 'same'], [6, 'same'], [7, 'same'], [8, 'same']]);
  assert.deepEqual(segs(lines[1]!), [['del', '% the method in one paragraph']]);
  assert.deepEqual(segs(lines[4]!), [['same', 'The encoder is \\emph{frozen} for the first '], ['del', 'five'], ['add', 'ten'], ['same', ' epochs.']]);
  assert.equal(nowText(lines, true), now, 'the lines drawn, without what was removed, are the file');
});

test('removed lines at the end of a file without a final newline; an added run longer than the removed one; unlike lines stay apart', () => {
  const end = sourceLines('one\ntwo', parseDiff(HEAD + '@@ -1,4 +1,2 @@\n one\n two\n-three\n-four\n\\ No newline at end of file\n'))!;
  assert.deepEqual(end.map((l) => [l.now, l.kind]), [[1, 'same'], [2, 'same'], [null, 'del'], [null, 'del']]);
  assert.equal(nowText(end, false), 'one\ntwo');
  const longer = sourceLines('a\nWe train for 30 epochs.\nA new line.\nAnother.\nz\n', parseDiff(HEAD + '@@ -1,3 +1,5 @@\n a\n-We train for 20 epochs.\n+We train for 30 epochs.\n+A new line.\n+Another.\n z\n'))!;
  assert.deepEqual(longer.map((l) => [l.now, l.kind]), [[1, 'same'], [2, 'chg'], [3, 'add'], [4, 'add'], [5, 'same']]);
  const unlike = sourceLines('a\nsomething else entirely\nz\n', parseDiff(HEAD + '@@ -1,3 +1,3 @@\n a\n-the old words here\n+something else entirely\n z\n'))!;
  assert.deepEqual(unlike.map((l) => [l.now, l.kind]), [[1, 'same'], [null, 'del'], [2, 'add'], [3, 'same']]);
  const tail = sourceLines('a\nb\nc\nd\ne\nf\n', parseDiff(HEAD + '@@ -4,2 +4,3 @@\n d\n+e\n f\n'))!;
  assert.deepEqual(tail.map((l) => [l.now, l.kind]), [[1, 'same'], [2, 'same'], [3, 'same'], [4, 'same'], [5, 'add'], [6, 'same']], 'lines outside the hunks are kept');
});

test('a diff read for other bytes does not fit: no lines', () => {
  assert.equal(sourceLines('a\nB\nc\n', parseDiff(HEAD + '@@ -1,3 +1,3 @@\n a\n-x\n+y\n c\n')), null, 'an added line that is not the text');
  assert.equal(sourceLines('a\nb\nc\n', parseDiff(HEAD + '@@ -1,2 +1,2 @@\n q\n-b\n+b2\n')), null, 'a kept line that is not the text');
  assert.equal(sourceLines('a\n', parseDiff(HEAD + '@@ -1,1 +1,3 @@\n a\n+b\n+c\n')), null, 'more lines than the text');
});
