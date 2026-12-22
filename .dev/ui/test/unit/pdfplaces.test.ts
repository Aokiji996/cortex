// A PDF comment's region follows its words (src/pdfplaces.ts): the words found by runs of three, the
// place nearest the region's page, a region still over its words left alone, a region moved with its
// line keeping the offset kept when it was drawn, and centred on its line when none was kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findQuote, followRegion, rememberRegion } from '../../src/pdfplaces.ts';
import { pdfWordsOf, type PlacedItem } from '../../src/texplace.ts';

const kept = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); },
};

/** A page of lines, each 0.02 high, the first at `top`. */
const page = (lines: string[], top = 0.1): PlacedItem[] => lines.map((str, i) => ({ str, eol: true, top: top + i * 0.025, h: 0.02 }));
const QUOTE = 'The indoor split is harder than the outdoor one.';
const before = pdfWordsOf([page(['Opening line of the page', QUOTE, 'The end.'])]);
const after = pdfWordsOf([page(['A', 'B', 'C', 'D', 'Opening line of the page', QUOTE, 'The end.'])]);

test('the words of a quote are found where they stand, by page and band', () => {
  assert.deepEqual(findQuote(QUOTE, before), { page: 0, top: 0.125, bottom: 0.145 });
  assert.equal(findQuote('words that stand nowhere in it', before), null);
  assert.equal(findQuote('', before), null);
  const two = pdfWordsOf([page(['the same three words']), page(['the same three words'])]);
  assert.equal(findQuote('the same three words', two, 1)?.page, 1, 'the place nearest the region\'s page');
});

test('a region over its words stays; moved words take the region with them, centred on their line when no offset was kept', () => {
  const r = { page: 1, rect: [0.1, 0.12, 0.7, 0.03] as [number, number, number, number], quote: QUOTE };
  assert.equal(followRegion(r, before), null);
  assert.equal(followRegion({ ...r, quote: undefined } as never, after), null, 'a region with no words stays');
  const moved = followRegion(r, after)!;
  assert.equal(moved.page, 0);
  assert.ok(Math.abs(moved.rect[1] - (0.225 + 0.01 - 0.015)) < 1e-4, `centred on its line: ${moved.rect[1]}`);
  assert.deepEqual([moved.rect[0], moved.rect[2], moved.rect[3]], [0.1, 0.7, 0.03]);
});

test('the offset from its line kept when it was drawn is kept when it moves', () => {
  const r = { page: 1, rect: [0.1, 0.115, 0.7, 0.06] as [number, number, number, number], quote: QUOTE };
  rememberRegion(r, before);                             // 0.01 above its line's top
  assert.deepEqual([...kept.keys()], ['hub.pdf.offsets'], 'kept in this browser, under the page\'s own key');
  const moved = followRegion(r, after)!;
  assert.ok(Math.abs(moved.rect[1] - 0.215) < 1e-4, `${moved.rect[1]}`);
});
