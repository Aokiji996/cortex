// A paper's PDF open for comments: its rows on the project page, its state's marks and words, the address that opens a
// source at some lines, the switch of a LaTeX source's columns, and the lines of words selected on a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchorWords, readAnchor } from '../../src/anchor.ts';
import { COLUMNS, nextColumns } from '../../src/columns.ts';
import { factsOf } from '../../src/facts.ts';
import { projectRows } from '../../src/inbox.ts';
import { decideWhy, waits } from '../../src/keys.ts';
import { buildOf, mergedPapers, paperName, papersOf, paperWords } from '../../src/paper.ts';
import { formatRoute, parseRoute, type Route } from '../../src/route.ts';
import { markOf } from '../../src/tree.ts';
import type { Item, TreeFile } from '../../src/types.ts';

const item = (over: Partial<Item>): Item => ({ project: 'demo', worktree: 'w', item: 'w:openspec/paper/main.pdf', kind: 'pdf', state: 'standing', by: '', base: '', at: '2026-12-01T10:00:00Z', comments: [], ...over });
const file = (path: string): TreeFile => ({ path, size: 10, modified_at: '2026-12-01T10:00:00Z' } as TreeFile);

test('a paper\'s PDF open for comments waits for nobody: no mark of waiting, not among what j and k walk, no decision', () => {
  const it = item({ paper: { document: 'openspec/paper/main.tex', pages: 3, modified_at: '2026-12-01T10:00:00Z' } });
  const k = markOf(it);
  assert.equal(k.mark, 'none');
  assert.equal(k.waits, false);
  assert.equal(k.settled, false);
  assert.equal(waits(it), false);
  for (const act of ['approve', 'reject'] as const) assert.match(decideWhy(act, { item: 'paper/main.pdf', kind: 'pdf', state: 'standing', ro: false, status: 'ready' }, 0), /open for your comments and waits for no decision/);
  assert.deepEqual(factsOf(it).map((f) => f.mark), ['standing']);
  const rows = projectRows([it, item({ item: 'w:openspec/a.md', kind: 'markdown', state: 'needs_review' })]);
  assert.equal(rows.standing.length, 1);
  assert.equal(rows.needs_review.length, 1);
});

test('the project page\'s Paper rows: each worktree\'s document PDF, by worktree; the merged paper found beside its source', () => {
  const a = item({ worktree: 'b', item: 'b:openspec/paper/main.pdf', paper: { document: 'openspec/paper/main.tex', pages: 12, modified_at: '2026-12-01T10:00:00Z' } });
  const b = item({ worktree: 'a', item: 'a:openspec/paper/main.pdf', state: 'needs_review', paper: { document: 'openspec/paper/main.tex', pages: 1, modified_at: '' } });
  const plain = item({ worktree: 'a', item: 'a:openspec/figs/plot.pdf', state: 'needs_review' });
  assert.deepEqual(papersOf([a, plain, b]).map((x) => x.item), ['a:openspec/paper/main.pdf', 'b:openspec/paper/main.pdf']);
  assert.equal(paperName(a), 'paper/main.pdf');
  const at = (x: string) => `${x} ago`;
  const builds = [
    { worktree: 'b', document: 'openspec/paper/main.tex', pdf: 'openspec/paper/main.pdf', state: 'built', since: 'T1' },
    { worktree: 'a', document: 'openspec/paper/main.tex', pdf: 'openspec/paper/main.pdf', state: 'building', since: 'T2' },
    { worktree: 'b', document: 'openspec/other/x.tex', pdf: 'openspec/other/x.pdf', state: 'failed', since: 'T3' },
  ] as const;
  assert.equal(buildOf(a, builds)?.since, 'T1', 'its own worktree\'s build of its own PDF');
  assert.equal(paperWords(a, 0, at, buildOf(a, builds)), '12 pages · built T1 ago · no comment with the writer', 'when the build ended, not when the file was written');
  assert.equal(paperWords({ ...b, comments: [{ id: 1, text: 'x', at: '' }] }, 2, at, buildOf(b, builds)), '1 page · being built · 1 comment with the writer · 2 not sent');
  assert.equal(paperWords(a, 0, at, { ...builds[0], state: 'failed', since: 'T4' }), '12 pages · its build failed T4 ago · no comment with the writer');
  assert.equal(paperWords(a, 0, at), '12 pages · no comment with the writer', 'no build known: no time said');
  assert.deepEqual(mergedPapers([file('paper/main.tex'), file('paper/main.pdf'), file('figs/plot.pdf'), file('paper/sections/intro.tex')]), ['paper/main.pdf']);
  assert.deepEqual(mergedPapers([file('figs/plot.pdf')]), []);
});

test('an item\'s address may open its source at some lines, and reads back', () => {
  const r: Route = { view: 'item', project: 'demo', item: 'w:openspec/paper/sections/method.tex', lines: [4, 9] };
  assert.equal(formatRoute(r), '#/p/demo/i/w%3Aopenspec%2Fpaper%2Fsections%2Fmethod.tex/L4-9');
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.deepEqual(parseRoute('#/p/demo/i/w%3Aa.tex/L9-4'), { view: 'inbox' }, 'lines that run backwards are no address');
  assert.deepEqual(parseRoute('#/p/demo/i/w%3Aa.tex/L0-4'), { view: 'inbox' });
});

test('the columns of a LaTeX source: both, the source alone, the PDF alone, and l goes round them', () => {
  assert.deepEqual(COLUMNS.map(([c]) => c), ['both', 'source', 'pdf']);
  assert.equal(nextColumns('both'), 'source');
  assert.equal(nextColumns('source'), 'pdf');
  assert.equal(nextColumns('pdf'), 'both');
});

test('a region of words selected on a page keeps the lines they cover; anything else there is dropped', () => {
  const a = readAnchor({ page: 2, rect: [0.1, 0.2, 0.5, 0.05], quote: 'two lines', bands: [[0.1, 0.2, 0.5, 0.02], [0.1, 0.23, 0.3, 0.02], 'x', [1, 2]] });
  assert.deepEqual(a, { page: 2, rect: [0.1, 0.2, 0.5, 0.05], quote: 'two lines', bands: [[0.1, 0.2, 0.5, 0.02], [0.1, 0.23, 0.3, 0.02]] });
  assert.deepEqual(readAnchor({ page: 2, rect: [0, 0, 0.1, 0.1], bands: [] }), { page: 2, rect: [0, 0, 0.1, 0.1] });
  assert.equal(anchorWords(a, 'pdf'), 'Page 2 · words on 2 lines');
  assert.equal(anchorWords({ page: 1, rect: [0.1, 0.1, 0.5, 0.02], bands: [[0.1, 0.1, 0.5, 0.02]], lines: [4, 4] }, 'latex'), 'Page 1 · words on one line · line 4 of the source');
});
