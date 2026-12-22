// Where some lines of a LaTeX source stand in its PDF: the page and the band of the words they hold,
// found by runs of three words, the way back of texLines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { texLines } from '../../src/anchor.ts';
import { pdfWordsOf, placeOf, type PlacedItem } from '../../src/texplace.ts';

const P1 = ['We train a depth network on the indoor split with the', 'scale-invariant loss of Eigen and others, and we report',
  'the absolute relative error on every room of the test set.'];
const P2 = ['The encoder is frozen for the first five epochs, then the', 'whole network is trained with a smaller learning rate',
  'until the validation error stops falling for three epochs.'];
const P3 = ['On the night split the error grows by a third, mostly', 'on glass walls and mirrors, which the network reads as',
  'open space; a mask for them is left for the next round.'];

/** A source of 30 lines: a heading, three paragraphs between comments and a formula. */
const SOURCE = [
  '\\section{Method}', '% how the network is trained', '', ...P1, '', '% the schedule', '',
  '\\begin{equation}', 'L = \\frac{1}{n}\\sum_i d_i^2', '\\end{equation}', '', ...P2, '', '% the night split', '',
  ...P3, '', '% end of the method', '', '', '', '', '', '', '',
].join('\n');

/** The PDF of it: page 1 the heading and the first paragraph, page 2 the second, page 3 the third; each line an item
 *  at its height on the page. */
const line = (str: string, top: number): PlacedItem => ({ str, eol: true, top, h: 0.015 });
const PAGES: PlacedItem[][] = [
  [line('1 Method', 0.1), ...P1.map((l, i) => line(l, 0.2 + i * 0.02))],
  [line('L = 1/n Σ d²', 0.1), ...P2.map((l, i) => line(l, 0.4 + i * 0.02))],
  [...P3.map((l, i) => line(l, 0.6 + i * 0.02))],
];

test('the lines of the second paragraph find page 2 and the band of that paragraph', () => {
  const at = SOURCE.split('\n').indexOf(P2[0]!) + 1;
  const place = placeOf(SOURCE, [at, at + 2], pdfWordsOf(PAGES));
  assert.ok(place, 'found');
  assert.equal(place.page, 1);
  assert.ok(Math.abs(place.top - 0.4) < 1e-9 && Math.abs(place.bottom - 0.455) < 1e-9, `the band ${place.top}–${place.bottom}`);
});

test('a line of a formula alone takes the words around it and finds the paragraph after it', () => {
  const at = SOURCE.split('\n').indexOf('L = \\frac{1}{n}\\sum_i d_i^2') + 1;
  const place = placeOf(SOURCE, [at, at], pdfWordsOf(PAGES));
  assert.ok(place, 'found');
  assert.ok(place.page === 0 || place.page === 1, `a page around the formula: ${place.page}`);
  const after = placeOf(SOURCE, [at + 3, at + 3], pdfWordsOf(PAGES));
  assert.equal(after?.page, 1, 'the first line of the paragraph after it');
});

test('a word broken at a line end in the PDF is found', () => {
  const pages: PlacedItem[][] = [[line('We train a depth network and report the estima-', 0.3), line('tion of depth on every room of the test set.', 0.32)]];
  const words = pdfWordsOf(pages).words.map((w) => w.w);
  assert.ok(words.includes('estimation') && !words.includes('estima') && !words.includes('tion'));
  const place = placeOf('Some heading\nWe report the estimation of depth\non every room of the test set.\n', [2, 2], pdfWordsOf(pages));
  assert.deepEqual(place && { page: place.page, top: place.top }, { page: 0, top: 0.3 });
});

test('lines whose words stand nowhere in the PDF give null', () => {
  assert.equal(placeOf('Nothing of this\nis printed anywhere in\nthat document at all, so\nno place.\n', [1, 4], pdfWordsOf(PAGES)), null);
  assert.equal(placeOf(SOURCE, [1, 3], pdfWordsOf([])), null);
});

test('the words of a found place give back, with texLines, lines that hold the asked ones', () => {
  const at = SOURCE.split('\n').indexOf(P3[1]!) + 1;
  const place = placeOf(SOURCE, [at, at], pdfWordsOf(PAGES))!;
  assert.equal(place.page, 2);
  const printed = PAGES[place.page]!.filter((it) => it.top >= place.top && it.top + it.h <= place.bottom + 1e-9).map((it) => it.str).join(' ');
  const back = texLines(SOURCE, printed)!;
  assert.ok(back[0] <= at && back[1] >= at, `lines ${back} hold line ${at}`);
});

test('a section\'s span in its document\'s PDF: its first words to its last; a few words in common are no place', async () => {
  const { spanOf } = await import('../../src/texplace.ts');
  const line = (str: string, top: number): PlacedItem => ({ str, eol: true, top, h: 0.02 });
  const paper = pdfWordsOf([
    [line('Depth for indoor scenes', 0.1), line('A single network reads the depth of a room from one picture.', 0.2)],
    [line('2 Method', 0.1), line('We train a depth network on the indoor split', 0.15), line('with the scale invariant loss of the earlier work.', 0.2), line('The encoder is frozen for the first five epochs', 0.3)],
    [line('then the whole network is trained with a smaller rate', 0.1), line('until the validation error stops falling on every room.', 0.15)],
    [line('3 Results', 0.1), line('The relative error falls with every epoch.', 0.2)],
  ]);
  const section = ['\\section{Method}', 'We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work.', '% a note', 'The encoder is frozen for the first five epochs',
    'then the whole network is trained with a smaller rate', 'until the validation error stops falling on every room.'].join('\n');
  const span = spanOf(section, paper);
  assert.equal(span?.first.page, 1, 'its first words stand on page 2');
  assert.equal(span?.last?.page, 2, 'its last on page 3');
  // a section that is not in this PDF shares "the depth of a" with it: no place
  const other = '\\section{Outlook}\nA later version may read the depth of a street from a moving car,\nwhere the light changes with every hour of the day.\n';
  assert.equal(spanOf(other, paper), null);
  assert.equal(spanOf('', paper), null);
  assert.equal(spanOf(section, pdfWordsOf([])), null);
  // its end was not built into the PDF yet: the span runs to the PDF's end (last: null)
  const short = pdfWordsOf([[line('2 Method', 0.1), line('We train a depth network on the indoor split', 0.15), line('with the scale invariant loss of the earlier work.', 0.2)]]);
  const cut = spanOf(section + 'A last paragraph that only the source holds, with words of its own kind and number.\n'.repeat(6), short);
  assert.equal(cut?.first.page, 0);
  assert.equal(cut?.last, null);
});
