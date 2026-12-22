// A comment's anchor: the region a drag makes, its words beside a comment, what the hub kept read
// back defensively, and the lines of a LaTeX source where the words under a PDF region stand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorWords, readAnchor, rectFrom, texLines } from '../../src/anchor.ts';
import { SAMPLE_TEX } from '../sample.ts';

test('rectFrom: clamped to the page, 4 decimals, either way round; a small drag is a point', () => {
  assert.deepEqual(rectFrom({ fx: 0.1, fy: 0.2 }, { fx: 0.4, fy: 0.35 }, 600, 800), [0.1, 0.2, 0.3, 0.15]);
  assert.deepEqual(rectFrom({ fx: 0.4, fy: 0.35 }, { fx: 0.1, fy: 0.2 }, 600, 800), [0.1, 0.2, 0.3, 0.15]);
  assert.deepEqual(rectFrom({ fx: 0.9, fy: 0.9 }, { fx: 1.4, fy: -0.2 }, 600, 800), [0.9, 0, 0.1, 0.9]);
  assert.deepEqual(rectFrom({ fx: 0.123456, fy: 0.5 }, { fx: 0.125, fy: 0.502 }, 600, 800), [0.1235, 0.5, 0, 0]);
  assert.deepEqual(rectFrom({ fx: 1 / 3, fy: 0.5 }, { fx: 2 / 3, fy: 0.75 }, 600, 800), [0.3333, 0.5, 0.3333, 0.25]);
});

test('anchorWords: the line beside a comment', () => {
  assert.equal(anchorWords({ lines: [12, 14], quote: 'x' }, 'markdown'), 'Lines 12–14');
  assert.equal(anchorWords({ lines: [7, 7], quote: 'x' }, 'latex'), 'Line 7');
  assert.equal(anchorWords({ page: 3, rect: [0.05, 0.05, 0.2, 0.15] }, 'pdf'), 'Page 3 · box at the upper left, 20% × 15% of the page');
  assert.equal(anchorWords({ page: 3, rect: [0.5, 0.5, 0, 0] }, 'pdf'), 'Page 3 · point at the centre');
  assert.equal(anchorWords({ page: 1, rect: [0.1, 0.1, 0.8, 0.05], lines: [3, 4] }, 'latex'), 'Page 1 · box at the top, 80% × 5% of the page · lines 3–4 of the source');
  assert.equal(anchorWords(null, 'markdown'), 'The whole doc');
  assert.equal(anchorWords(null, 'outer'), 'The whole thing');
});

test('readAnchor: what the hub kept, read defensively', () => {
  for (const bad of [null, 'x', 3, [], {}, { lines: [0, 2] }, { lines: [5, 2] }, { lines: ['1', '2'] }, { page: 0, rect: [0, 0, 1, 1] }, { page: 1, rect: [0, 0, 1] }]) {
    assert.equal(readAnchor(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(readAnchor({ lines: [3, 3] }), { lines: [3, 3], quote: '' }, 'VS Code\'s lines alone are a passage with an empty quote');
  assert.deepEqual(readAnchor({ lines: [2, 4], quote: 'q', prefix: 'a', suffix: 'b', nth: 2, other: 1 }), { lines: [2, 4], quote: 'q', prefix: 'a', suffix: 'b', nth: 2 });
  assert.deepEqual(readAnchor({ page: 2, rect: [0.1, 0.2, 1.5, -1], quote: 'w', lines: [1, 2] }), { page: 2, rect: [0.1, 0.2, 1, 0], quote: 'w', lines: [1, 2] });
});

test('texLines: a plain sentence of the PDF found in the source', () => {
  // SAMPLE_TEX: line 3 "We train a depth network on the indoor split", line 4 "with the scale-invariant loss~\cite{eigen2014}."
  assert.deepEqual(texLines(SAMPLE_TEX, 'We train a depth network on the indoor split'), [3, 3]);
  assert.deepEqual(texLines(SAMPLE_TEX, 'network on the indoor split with the scale-invariant loss [1].'), [3, 4]);
});

test('texLines: commands are dropped and their arguments kept', () => {
  assert.deepEqual(texLines(SAMPLE_TEX, 'The encoder is frozen for the first five epochs.'), [5, 5]);
  assert.deepEqual(texLines('a b c\n% the encoder is frozen for\n\\textbf{The encoder} is \\emph{frozen}~for now\n', 'The encoder is frozen for now'), [3, 3]);
});

test('texLines: of words that stand twice, the place most runs agree on', () => {
  const src = 'The loss is small.\nWe report the loss on the indoor split here.\nThe loss is small again on the outdoor split.\n';
  assert.deepEqual(texLines(src, 'the loss is small again on the outdoor'), [3, 3]);
});

test('texLines: a formula, a figure, or words not in the source give null', () => {
  // pdf.js reads a displayed formula in the order its glyphs are set: Computer Modern's sum sign comes out as "X"
  assert.equal(texLines(SAMPLE_TEX, 'L = 1 n X i d 2 i (1)'), null);
  assert.equal(texLines(SAMPLE_TEX, 'Figure 2: depth maps'), null);
  assert.equal(texLines(SAMPLE_TEX, 'two words'), null);
});
