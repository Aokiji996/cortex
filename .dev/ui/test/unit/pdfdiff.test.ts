// A PDF compared with the version master approved: page by page by the words, then by the pictures
// of the pages. The drawing itself needs pdf.js and a browser and is tested there
// (test/browser/pdfdiff.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandPairs, compareAll, comparePages, comparing, counts, GAP, pieces, pixelBands, rasterScale, summary, textOf, TOLERANCE, withBands, wordChanges, type Item } from '../../src/pdfdiff.ts';

/** Pages as pdf.js gives them: one item per run of text, the last of a line marked. */
const lines = (...pages: string[][]): Item[][] => pages.map((ls) => ls.map((str) => ({ str, eol: true })));

test('two builds compared page by page: unchanged, changed, added and removed, in the order of the pages', () => {
  const steps = comparePages(['Title page.', 'Results: 0.142 on night.', 'Old appendix text here.'], ['Title page.', 'Results: 0.118 on night after the augmentation.', 'Limitations: glass walls.']);
  assert.deepEqual(steps, [{ kind: 'same', now: 0, was: 0 }, { kind: 'changed', now: 1, was: 1 }, { kind: 'added', now: 2 }, { kind: 'removed', was: 2 }]);
  assert.equal(summary(steps), '2 pages differ: 2, 3; 1 removed: page 3 of the version you approved');
  assert.deepEqual(comparePages(['a b', 'c d'], ['a b', 'c d']).map((s) => s.kind), ['same', 'same']);
  assert.equal(summary(comparePages(['a b'], ['a b'])), '', 'nothing changed: nothing to say');
  assert.deepEqual(comparePages(['one', 'two'], ['zero', 'one', 'two']), [{ kind: 'added', now: 0 }, { kind: 'same', now: 1, was: 0 }, { kind: 'same', now: 2, was: 1 }]);
  assert.equal(summary(comparePages(['one', 'two'], ['zero', 'one', 'two'])), '1 page differs: 1');
  assert.deepEqual(comparePages(['one', 'two', 'three'], ['one', 'three']), [{ kind: 'same', now: 0, was: 0 }, { kind: 'removed', was: 1 }, { kind: 'same', now: 1, was: 2 }]);
  assert.equal(summary(comparePages(['one', 'two', 'three'], ['one', 'three'])), '1 removed: page 2 of the version you approved');
  assert.deepEqual(comparePages(['', 'x'], ['', 'x']).map((s) => s.kind), ['same', 'same'], 'pages without text read alike');
});

test('the list of pages that differ stays short', () => {
  const was = Array.from({ length: 30 }, (_, i) => `page ${i} has words one two three`), now = was.map((p) => p.replace('three', 'four'));
  assert.equal(summary(comparePages(was, now)), '30 pages differ: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 20 more');
  assert.equal(summary(comparePages(['a b c', 'd e f', 'g h i'], ['a b x', 'd e f', 'g h y'])), '2 pages differ: 1, 3');
});

test('on a changed page, the words that are new are found where they stand, and the words taken out are kept to be said', () => {
  const was = 'Results\nAbsRel on night is 0.142.\n', now = 'Results\nAbsRel on night is 0.118 after the augmentation.\n';
  const c = wordChanges(was, now);
  assert.deepEqual(c.added.map(([s, e]) => now.slice(s, e)), ['0.118 after the augmentation']);
  assert.deepEqual(c.removed, ['0.142']);
  const d = wordChanges('a b c d', 'a x c y d');
  assert.deepEqual(d.added.map(([s, e]) => 'a x c y d'.slice(s, e)), ['x', 'y']);
  assert.deepEqual(d.removed, ['b']);
  assert.deepEqual(wordChanges('same words', 'same  words'), { added: [], removed: [] }, 'spacing alone is no change');
});

test('the new words of a whole comparison are places in the newer text, and pieces finds the items they stand in', () => {
  const was = textOf(lines(['Title page.'], ['We test on the', 'indoor split.'])), now = textOf(lines(['Title page.'], ['We test on the', 'outdoor split.']));
  const run = compareAll(was, now);
  let r = run.next();
  while (!r.done) r = run.next();
  const words = r.value;
  assert.deepEqual(words.steps.map((s) => s.kind), ['same', 'changed']);
  const [a, b] = words.added.get(1)![0]!;
  assert.equal(now.full.slice(a!, b!), 'outdoor');
  assert.deepEqual(words.removed.get(1), ['indoor']);
  assert.deepEqual(pieces(now, a!, b!), [{ page: 1, item: 1, a: 0, b: 7 }], 'the second item of page 2, from its start');
});

/** Pages that each hold the same words in another order: alike by their words, not by their order, so no cheap test
 *  tells them apart and each pair that is looked at costs a full comparison. */
const shuffled = (n: number, seed: number): string[] => Array.from({ length: n }, (_, i) => {
  const ws = Array.from({ length: 31 }, (_, k) => `w${(k * (2 * i + seed) + i) % 31}`);
  return ws.join(' ');
});

test('the pages of two builds that share no page are compared in a number of steps that grows with the pages, not with their square', () => {
  for (const n of [50, 400]) {
    const was = shuffled(n, 1), now = shuffled(n, 7).map((p) => `${p} new`);
    const run = comparing(was, now);
    let looked = 0, r = run.next();
    for (; !r.done; r = run.next()) looked++;
    assert.ok(looked <= n * 10, `${n} pages: ${looked} pages looked at, at most ten for each page of the newer build`);
    const kinds = r.value.map((s) => s.kind);
    assert.equal(kinds.length, kinds.filter((k) => k === 'added' || k === 'removed' || k === 'changed').length, 'no page reads as before');
    assert.deepEqual(r.value, comparePages(was, now), 'run in steps or at once, the same comparison');
  }
});

test('the count of a comparison says what master sees: the pages of the newer build that differ, and the removed ones apart', () => {
  const was = Array.from({ length: 200 }, (_, i) => `page ${i} of the first text`), now = Array.from({ length: 200 }, (_, i) => `other words entirely ${i}`);
  assert.deepEqual(counts(comparePages(was, now)), { differ: 200, removed: 200 }, 'never "400 pages differ"');
  const three = comparePages(['Title page.', 'Results: 0.142 on night.', 'Old appendix text here.'], ['Title page.', 'Results: 0.118 on night after the augmentation.', 'Limitations: glass walls.']);
  assert.deepEqual(counts(three), { differ: 2, removed: 1 });
  assert.deepEqual(counts(comparePages(['one', 'two', 'three'], ['one', 'three'])), { differ: 0, removed: 1 });
});

test('two pages that swapped places: one page moved, nothing added or removed', () => {
  const steps = comparePages(['The first page reads this.', 'The second page reads that.'], ['The second page reads that.', 'The first page reads this.']);
  assert.deepEqual(steps, [{ kind: 'same', now: 0, was: 1 }, { kind: 'moved', now: 1, was: 0 }]);
  assert.equal(summary(steps), '1 page differs: 2');
  assert.deepEqual(counts(steps), { differ: 1, removed: 0 });
  const moved = comparePages(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a']);
  assert.deepEqual(moved.filter((s) => s.kind !== 'same'), [{ kind: 'moved', now: 3, was: 0 }], 'a page taken from the front to the end');
  assert.deepEqual(comparePages(['', 'x'], ['x', '']).filter((s) => s.kind === 'moved'), [], 'a page without text is no page that moved');
});

// ---- the pictures ----

function image(width = 20, height = 30, grey = 255) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(grey) };
}
function dot(page: ReturnType<typeof image>, x: number, y: number, grey = 0) {
  const i = (y * page.width + x) * 4;
  page.data.fill(grey, i, i + 3);
}

test('equal greys have no bands, and one changed pixel bounds one row and column', () => {
  const was = image(), now = image();
  assert.deepEqual(pixelBands(was, now), []);
  dot(now, 3, 10);
  assert.deepEqual(pixelBands(was, now), [{ x: 3 / 20, y: 10 / 30, w: 1 / 20, h: 1 / 30 }]);
});

test('a gap of up to three empty rows joins runs, while four empty rows split them', () => {
  const was = image();
  for (const [start, count] of [[15, 1], [16, 1], [17, 2]] as const) {
    const now = image();
    for (let i = 0; i < 3; i++) { dot(now, 3, 10 + i); dot(now, 8, start + i); }
    const bands = pixelBands(was, now);
    assert.equal(bands.length, count);
    if (count === 1) assert.deepEqual(bands[0], { x: 3 / 20, y: 10 / 30, w: 6 / 20, h: (start + 3 - 10) / 30 });
  }
  assert.equal(GAP, 3);
});

test('grey may vary by eight, and a difference of nine changes the pixel', () => {
  const was = image(2, 1, 100), now = image(2, 1, 100);
  dot(now, 0, 0, 108);
  dot(now, 1, 0, 91);
  assert.equal(TOLERANCE, 8);
  assert.deepEqual(pixelBands(was, now), [{ x: 0.5, y: 0, w: 0.5, h: 1 }]);
  now.data.set([100, 110, 100], 4);                     // the green channel's part alone is under eight
  assert.deepEqual(pixelBands(was, now), []);
});

test('different page sizes give one band for the whole page', () => {
  assert.deepEqual(pixelBands(image(1, 2), image(2, 1)), [{ x: 0, y: 0, w: 1, h: 1 }]);
});

/** One extra line pushes every text block down through four pages. */
function reflow() {
  const was = Array.from({ length: 4 }, (_, page) => ['Depth from indoor video', 'Evaluation on night scenes', 'Augmentation and the loss'].map((line, i) => ({ text: `${line}, section ${page + 1}`, y: 80 + i * 12 })));
  const now = was.map((ls) => ls.map((l) => ({ ...l, y: l.y + 6 })));
  now[0]!.unshift({ text: 'New title line', y: 74 });
  return { was, now };
}

test('one new line in four pages outlines the moved block on every page', () => {
  const { was, now } = reflow();
  const words = (p: { text: string }[]) => p.map((l) => l.text).join(' ');
  const steps = comparePages(was.map(words), now.map(words));
  assert.deepEqual(steps.map((s) => s.kind), ['changed', 'same', 'same', 'same']);
  const pixels = (p: { y: number }[]) => {
    const page = image(160, 180);
    for (const { y } of p) for (let row = y - 7; row < y; row++) for (let x = 72; x < 148; x++) dot(page, x, row);
    return page;
  };
  const pairs = bandPairs(was.length, steps);
  assert.equal(pairs.length, 4);
  const bands = new Map<number, ReturnType<typeof pixelBands>>();
  for (const pair of pairs) {
    assert.equal(pair.was, pair.now);
    bands.set(pair.now, pixelBands(pixels(was[pair.was]!), pixels(now[pair.now]!)));
    assert.ok(bands.get(pair.now)!.find((b) => b.y <= 73 / 180 && b.y + b.h >= 110 / 180), `a band on page ${pair.now + 1} covers the reflowed text block`);
  }
  assert.deepEqual(withBands(steps, bands).map((s) => s.kind), ['changed', 'changed', 'changed', 'changed'], 'a page that reads the same but looks otherwise changed');
});

test('band pairs follow exact word matches and keep changed pages at their own number; added and removed pages are not drawn twice', () => {
  assert.deepEqual(bandPairs(2, comparePages(['one', 'two'], ['two', 'one'])), [{ was: 1, now: 0 }, { was: 0, now: 1 }]);
  assert.deepEqual(bandPairs(4, [
    { kind: 'added', now: 0 },
    { kind: 'changed', now: 1, was: 0 },
    { kind: 'same', now: 2, was: 1 },
    { kind: 'moved', now: 3, was: 2 },
    { kind: 'added', now: 4 },
    { kind: 'changed', now: 5, was: 3 },
    { kind: 'removed', was: 3 },
  ]), [{ was: 1, now: 1 }, { was: 1, now: 2 }, { was: 2, now: 3 }]);
});

test('raster resolution is capped and bands use the real page size, including a fractional last pixel', () => {
  assert.equal(rasterScale(595.28, 841.89), 1);
  assert.equal(rasterScale(8000, 14400), 1536 / 14400);
  const was = image(596, 3), now = image(596, 3);
  dot(now, 595, 2);
  assert.deepEqual(pixelBands(was, now, 595.28, 2.9), [{ x: 595 / 595.28, y: 2 / 2.9, w: (595.28 - 595) / 595.28, h: (2.9 - 2) / 2.9 }]);
});
