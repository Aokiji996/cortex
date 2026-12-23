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

test('a source of a paper that is not in review belongs to the paper of the deepest folder that holds it; the PDF found by the hub\'s rule decides', async () => {
  const { paperOfSource } = await import('../../src/paper.ts');
  const outer = item({ paper: { document: 'openspec/paper/main.tex', pages: 2, modified_at: '' } });
  const fig = item({ item: 'w:openspec/paper/figs/plot.pdf', paper: { document: 'openspec/paper/figs/plot.tex', pages: 1, modified_at: '' } });
  const other = item({ worktree: 'v', item: 'v:openspec/paper/main.pdf', paper: { document: 'openspec/paper/main.tex', pages: 2, modified_at: '' } });
  const inReview = item({ item: 'w:openspec/paper/sections/03-results.tex', kind: 'latex', state: 'needs_review' });
  const items = [outer, fig, other, inReview];
  assert.equal(paperOfSource(items, 'w:openspec/paper/main.tex')?.item, outer.item);
  assert.equal(paperOfSource(items, 'w:openspec/paper/sections/02-method.tex')?.item, outer.item, 'a section');
  assert.equal(paperOfSource(items, 'w:openspec/paper/refs.bib')?.item, outer.item, 'the bibliography');
  assert.equal(paperOfSource(items, 'w:openspec/paper/figs/plot.tex')?.item, fig.item, 'a figure that is a document of its own');
  assert.equal(paperOfSource(items, 'v:openspec/paper/main.tex')?.item, other.item, 'each worktree its own');
  assert.equal(paperOfSource(items, 'w:openspec/paper/sections/03-results.tex'), null, 'in review: its own');
  assert.equal(paperOfSource(items, ':openspec/paper/main.tex'), null, 'the merged paper takes no comment');
  assert.equal(paperOfSource(items, 'w:openspec/paper/main.aux'), null, 'no .tex or .bib');
  assert.equal(paperOfSource(items, 'w:openspec/notes/a.tex'), null, 'outside every paper\'s folder');
  assert.equal(paperOfSource(items, 'w:openspec/paper/main.tex', 'w:openspec/paper/main.pdf')?.item, outer.item);
  assert.equal(paperOfSource(items, 'w:openspec/paper/handout.tex', 'w:openspec/paper/handout.pdf'), null, 'a document whose PDF is no item');
});

test('a paper\'s unsent comments: those of its PDF and of its sources not in review, in the order written', async () => {
  const { paperDrafts } = await import('../../src/paper.ts');
  const { withDraft } = await import('../../src/drafts.ts');
  const pdf = item({ paper: { document: 'openspec/paper/main.tex', pages: 2, modified_at: '' } });
  const inReview = item({ item: 'w:openspec/paper/sections/03-results.tex', kind: 'latex', state: 'needs_review' });
  const d = (id: string, at: number, anchor: unknown = { lines: [2, 2], quote: 'x' }) => ({ id, anchor, text: id, at });
  let all = {};
  all = withDraft(all, 'demo\u001fw:openspec/paper/main.pdf', { hash: 'p', list: [d('region', 3, { page: 1, rect: [0, 0, 0, 0] })] }, 1);
  all = withDraft(all, 'demo\u001fw:openspec/paper/sections/02-method.tex', { hash: 's', list: [d('method', 1)] }, 2);
  all = withDraft(all, 'demo\u001fw:openspec/paper/sections/03-results.tex', { hash: 'r', list: [d('results', 2)] }, 3);
  all = withDraft(all, 'demo\u001fw:openspec/paper/refs.bib', { hash: 'b', list: [d('bib', 4)], gone: true }, 4);
  all = withDraft(all, 'demo\u001fw:openspec/notes.md', { hash: 'n', list: [d('notes', 0)] }, 5);
  const got = paperDrafts('demo', pdf, [pdf, inReview], all);
  assert.deepEqual(got.map((x) => [x.item, x.draft.id, x.file ?? '']), [
    ['w:openspec/paper/sections/02-method.tex', 'method', 'openspec/paper/sections/02-method.tex'],
    ['w:openspec/paper/main.pdf', 'region', ''],
  ], 'a source in review keeps its own round, and what is held back is no part of it');
});

test('a passage of a paper\'s source on its PDF keeps its file, and says it with its lines', () => {
  const a = readAnchor({ file: 'openspec/paper/sections/02-method.tex', lines: [14, 16], quote: 'the loss' });
  assert.deepEqual(a, { file: 'openspec/paper/sections/02-method.tex', lines: [14, 16], quote: 'the loss' });
  assert.equal(anchorWords(a, 'pdf'), '02-method.tex · lines 14–16');
  assert.equal(anchorWords(readAnchor({ file: 'openspec/paper/main.tex', lines: [4, 4], quote: 'x' }), 'pdf'), 'main.tex · line 4');
  assert.equal((readAnchor({ file: '../x.tex', lines: [1, 1], quote: '' }) as { file?: string }).file, undefined, 'no plain path: no file');
});
