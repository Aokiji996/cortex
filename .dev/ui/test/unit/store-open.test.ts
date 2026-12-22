// What the review of one file reads (src/store-open.ts `readItem`), against a fake hub: a picture
// with what master approved of it, a text with its diff, a file the page does not draw, a text of
// 12 MB decided by its hash alone, a deleted file, a file never approved compared with the baseline
// or shown whole, evidence, a file not in review read through `doc` by its name, and the PDF a LaTeX
// source is shown beside, in review or not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Api, ApiFailure, type Head, type Served } from '../../src/api.ts';
import { docName } from '../../src/names.ts';
import { documentPdf, kindOfFile, namesFile, ownPdf, readItem, TEXT_LIMIT, type Open, type OpenKind } from '../../src/store-open.ts';
import type { Item, TreeFile } from '../../src/types.ts';

const bytes = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;
const served = (s: string, hash: string, base = ''): Served => ({ bytes: bytes(s), hash, type: 'text/plain', stale: false, base });
const notFound = () => new ApiFailure(404, 'not_found', 'not found');

/** A fake hub: files by `<name>` (now), `<name>@base` (what it is compared with) and `<name>#pdf` (a latex item's PDF);
 *  every call is kept. */
class FakeApi extends Api {
  calls: string[] = [];
  private files: Record<string, Served>;
  private diffs: Record<string, string>;
  constructor(files: Record<string, Served>, diffs: Record<string, string> = {}) { super('http://hub.test/'); this.files = files; this.diffs = diffs; }
  override async fileBytes(_p: string, item: string, o: { compiled?: boolean; base?: boolean } = {}): Promise<Served> {
    const key = item + (o.compiled ? '#pdf' : '') + (o.base ? '@base' : '');
    this.calls.push(`file ${key}`);
    const f = this.files[key];
    if (!f) throw notFound();
    return f;
  }
  override async fileHead(_p: string, item: string): Promise<Head> {
    this.calls.push(`head ${item}`);
    return { hash: this.files[item]?.hash ?? '', size: 0 };
  }
  override async diff(_p: string, item: string): Promise<string> { this.calls.push(`diff ${item}`); return this.diffs[item] ?? ''; }
  override async docBytes(_p: string, item: string): Promise<Served> {
    this.calls.push(`doc ${item}`);
    const f = this.files[item];
    if (!f) throw notFound();
    return f;
  }
  override async docHash(_p: string, item: string): Promise<string> { this.calls.push(`dochash ${item}`); return this.files[item]?.hash ?? ''; }
}

const WT = 'add-head';
/** The name of a file of the worktree's `openspec` folder, from its path there (what `tree` lists). */
const N = (path: string): string => docName(WT, path);
const row = (item: string, kind: Item['kind'], more: Partial<Item> = {}): Item =>
  ({ project: 'vggt_any', worktree: WT, item, kind, state: 'needs_review', by: 'cx', base: '', at: '2026-12-08T10:00:00Z', hash: 'h', comments: null, ...more });
const start = (item: string, kind: OpenKind, base = '', ro = false): Open => ({ project: 'vggt_any', item, kind, status: 'loading', base, stale: false, ro, n: 1 });
const file = (path: string, size: number, more: Partial<TreeFile> = {}): TreeFile => ({ path, size, modified_at: '2026-12-08T10:00:00Z', ...more });

test('a picture is read as bytes, with what master approved of it', async () => {
  const PNG = N('figures/depth.png');
  const api = new FakeApi({ [PNG]: served('PNG-now', 'p2'), [`${PNG}@base`]: served('PNG-then', 'p1') });
  const r = row(PNG, 'image', { base: 'p1' });
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'image', row: r, files: [], start: start(r.item, 'image', 'p1') });
  assert.equal(o.status, 'ready');
  assert.equal(o.hash, 'p2');
  assert.equal(new TextDecoder().decode(o.bytes!), 'PNG-now');
  assert.equal(o.pictureBase?.hash, 'p1');
  assert.equal(o.text, undefined, 'a picture is no text');
  const never = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'image', row: { ...r, base: '', baseline: false }, files: [], start: start(r.item, 'image') });
  assert.equal(never.pictureBase, undefined, 'never approved and not in the baseline: nothing is compared');
  assert.equal(never.baseFrom, 'new');
});

test('a picture never approved is compared with the one in the baseline; a new one with nothing; one approved and not kept says so', async () => {
  const api = new FakeApi({ [N('figures/a.png')]: served('PNG-now', 'p2'), [`${N('figures/a.png')}@base`]: served('PNG-first', 'p0'), [N('figures/b.png')]: served('PNG-new', 'p3') });
  const a = row(N('figures/a.png'), 'image'), b = row(N('figures/b.png'), 'image');
  const oa = await readItem(api, { project: 'vggt_any', item: a.item, kind: 'image', row: a, files: [], start: start(a.item, 'image'), against: { against: 'baseline' } });
  assert.equal(oa.baseFrom, 'baseline');
  assert.equal(oa.pictureBase?.hash, 'p0');
  const ob = await readItem(api, { project: 'vggt_any', item: b.item, kind: 'image', row: b, files: [], start: start(b.item, 'image'), against: { against: 'baseline' } });
  assert.equal(ob.baseFrom, 'new');
  assert.equal(ob.pictureBase, undefined);
  const gone = await readItem(api, { project: 'vggt_any', item: b.item, kind: 'image', row: { ...b, base: 'p1' }, files: [], start: start(b.item, 'image', 'p1'), against: { against: 'approved' } });
  assert.equal(gone.baseFrom, 'approved');
  assert.equal(gone.pictureBase, null, 'approved, and the hub keeps none of it');
});

test('a text is shown as it is, with the hub\'s diff since the approval', async () => {
  const RUN = N('experiments/run-1/run.json');
  const api = new FakeApi({ [RUN]: served('{"lr": 2}\n', 't2') }, { [RUN]: '@@ -1 +1 @@\n-{"lr": 1}\n+{"lr": 2}\n' });
  const r = row(RUN, 'text', { base: 't1' });
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'text', row: r, files: [], start: start(r.item, 'text', 't1') });
  assert.equal(o.text, '{"lr": 2}\n');
  assert.match(o.diff ?? '', /\+\{"lr": 2\}/);
  assert.equal(o.baseFrom, 'approved');
  assert.deepEqual(api.calls, [`file ${RUN}`, `diff ${RUN}`], 'asked for by its name');
});

test('a file the page does not draw is not read: its name and size', async () => {
  const api = new FakeApi({});
  const o = await readItem(api, { project: 'vggt_any', item: N('data/weights.bin'), kind: 'other', files: [file('data/weights.bin', 4096, { type: 'other' })], start: start(N('data/weights.bin'), 'other', '', true) });
  assert.equal(o.status, 'none');
  assert.equal(o.size, 4096, 'the size the tree lists for its path in the openspec folder');
  assert.deepEqual(api.calls, []);
  const merged = await readItem(api, { project: 'vggt_any', item: ':openspec/data/weights.bin', kind: 'other', files: [file('data/weights.bin', 512, { type: 'other' })], start: start(':openspec/data/weights.bin', 'other', '', true) });
  assert.equal(merged.size, 512, 'a file of the merged docs, by the same path');
  assert.equal(kindOfFile(file('data/weights.bin', 1, { type: 'other' })), 'other');
  assert.equal(kindOfFile(file('figures/a.png', 1, { type: 'image' })), 'image');
  assert.equal(kindOfFile(file('notes/a.txt', 1, { type: 'text' })), 'markdown', 'a .txt keeps the kind it always had');
  assert.equal(kindOfFile(file('configs/run.json', 1, { type: 'text' })), 'text');
  assert.equal(kindOfFile(file('notes/a.md', 1)), 'markdown', 'a hub that names no type: by the ending');
  assert.equal(kindOfFile(file('data/weights.bin', 1)), null);
  assert.equal(kindOfFile(undefined), null, 'not in the tree');
});

test('a text of 12 MB is not read: its hash is, so it can still be decided', async () => {
  const big = 12 * 1024 * 1024, LOG = N('experiments/run-1/log.txt');
  const api = new FakeApi({ [LOG]: served('x', 'L1') });
  const r = row(LOG, 'markdown');
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'markdown', row: r, files: [file('experiments/run-1/log.txt', big)], start: start(r.item, 'markdown') });
  assert.equal(o.tooLarge, big);
  assert.equal(o.hash, 'L1');
  assert.equal(o.status, 'failed');
  assert.equal(o.why, 'It is 12.0 MB, and the page draws up to 5 MB.');
  assert.deepEqual(api.calls, [`head ${LOG}`], 'only its head');
  // one that is not in review: the hash of the file `doc` serves
  const ro = new FakeApi({ [LOG]: served('x', 'L3') });
  const q = await readItem(ro, { project: 'vggt_any', item: LOG, kind: 'markdown', files: [file('experiments/run-1/log.txt', big)], start: start(LOG, 'markdown', '', true) });
  assert.deepEqual([q.tooLarge, q.hash, q.status], [big, 'L3', 'failed']);
  assert.deepEqual(ro.calls, [`dochash ${LOG}`]);
  // one the tree does not list is read, and named too large once its bytes are in
  const huge = new FakeApi({ [LOG]: { ...served('', 'L2'), bytes: new ArrayBuffer(TEXT_LIMIT + 1) } });
  const p = await readItem(huge, { project: 'vggt_any', item: r.item, kind: 'markdown', row: r, files: [], start: start(r.item, 'markdown') });
  assert.equal(p.tooLarge, TEXT_LIMIT + 1);
  assert.equal(p.hash, 'L2');
  assert.equal(p.text, undefined);
});

test('a deleted file shows what it held, its hash "gone"', async () => {
  const OLD = N('changes/add-head/old.md');
  const api = new FakeApi({ [`${OLD}@base`]: served('# What it held\n', 'g0') });
  const r = row(OLD, 'markdown', { gone: true, base: 'g0' });
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'markdown', row: r, files: [], start: start(r.item, 'markdown', 'g0') });
  assert.equal(o.gone, true);
  assert.equal(o.hash, 'gone');
  assert.equal(o.text, '# What it held\n');
  assert.deepEqual(api.calls, [`file ${OLD}@base`]);
});

test('a file never approved: compared with the baseline when the hub has one, shown whole when it is new', async () => {
  const PLAN = N('changes/add-head/proposal.md'), NEW = N('changes/add-head/new.md');
  const api = new FakeApi({ [PLAN]: served('# Plan\n\nNew words.\n', 'n2'), [`${PLAN}@base`]: served('# Plan\n', 'n1', 'baseline'), [NEW]: served('# New\n', 'n3') });
  const r = row(PLAN, 'markdown');
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'markdown', row: r, files: [], start: start(r.item, 'markdown'), against: { against: 'baseline' } });
  assert.equal(o.baseFrom, 'baseline');
  assert.equal(o.before, '# Plan\n');
  const n = row(NEW, 'markdown');
  const q = await readItem(api, { project: 'vggt_any', item: n.item, kind: 'markdown', row: n, files: [], start: start(n.item, 'markdown'), against: { against: 'baseline' } });
  assert.equal(q.baseFrom, 'new');
  assert.equal(q.before, undefined);
  assert.equal(q.status, 'ready', 'a 404 of the baseline is no failure');
  // src/compare.ts: a file the hub says is not in the baseline is new, and its base is not asked for
  const now = new FakeApi({ [PLAN]: served('# Plan\n', 'n2') });
  const w = await readItem(now, { project: 'vggt_any', item: r.item, kind: 'markdown', row: { ...r, baseline: false }, files: [], start: start(r.item, 'markdown') });
  assert.equal(w.baseFrom, 'new');
  assert.deepEqual(now.calls, [`file ${PLAN}`]);
  // and one that stands there is compared with it
  const was = new FakeApi({ [PLAN]: served('# Plan\n\nNew words.\n', 'n2'), [`${PLAN}@base`]: served('# Plan\n', 'n1', 'baseline') });
  const b = await readItem(was, { project: 'vggt_any', item: r.item, kind: 'markdown', row: { ...r, baseline: true }, files: [], start: start(r.item, 'markdown') });
  assert.equal(b.baseFrom, 'baseline');
  assert.equal(b.before, '# Plan\n');
});

test('evidence is read as its kind and said to be evidence', async () => {
  const api = new FakeApi({ [N('findings/a.md')]: served('# A finding\n', 'e1') });
  const r = row(N('findings/a.md'), 'markdown', { state: 'evidence' });
  const o = await readItem(api, { project: 'vggt_any', item: r.item, kind: 'markdown', row: r, files: [], start: start(r.item, 'markdown') });
  assert.equal(o.evidence, true);
  assert.equal(o.text, '# A finding\n');
});

test('a file of an openspec folder not in review is read through doc by its name, with no diff: a worktree\'s, or the merged docs\'; outer things and code read nothing', async () => {
  const MERGED = ':openspec/specs/depth/spec.md', MINE = N('specs/depth/spec.md');
  const api = new FakeApi({ [MERGED]: served('# Merged\n', 'd1'), [MINE]: served('# Mine\n', 'd2') });
  const o = await readItem(api, { project: 'vggt_any', item: MERGED, kind: 'markdown', files: [file('specs/depth/spec.md', 9)], start: start(MERGED, 'markdown', '', true) });
  assert.deepEqual([o.text, o.hash, o.diff, o.baseFrom, o.ro], ['# Merged\n', 'd1', undefined, undefined, true]);
  const mine = await readItem(api, { project: 'vggt_any', item: MINE, kind: 'markdown', files: [file('specs/depth/spec.md', 7)], start: start(MINE, 'markdown', '', true) });
  assert.deepEqual([mine.text, mine.hash], ['# Mine\n', 'd2']);
  assert.deepEqual(api.calls, [`doc ${MERGED}`, `doc ${MINE}`]);
  const outer = await readItem(api, { project: 'vggt_any', item: 'add-head:a run', kind: 'outer', row: row('add-head:a run', 'outer'), files: [], start: start('add-head:a run', 'outer') });
  assert.equal(outer.status, 'ready');
  const code = await readItem(api, { project: 'vggt_any', item: 'add-head:src/loss.py', kind: 'code', row: row('add-head:src/loss.py', 'code'), files: [], start: start('add-head:src/loss.py', 'code') });
  assert.equal(code.status, 'ready');
  assert.equal(api.calls.length, 2, 'nothing more was asked');
  const gone = await readItem(new FakeApi({}), { project: 'vggt_any', item: N('x.md'), kind: 'markdown', row: row(N('x.md'), 'markdown'), files: [], start: start(N('x.md'), 'markdown') });
  assert.equal(gone.status, 'failed', 'a file that cannot be read says why');
  assert.equal(gone.why, 'not found');
});

test('a latex item stands beside the PDF the hub names for it, by the page\'s name of it; with none named, the PDF of its own name; with none there, that name is missing', async () => {
  const SEC = N('paper/sections/02-method.tex');
  const pdf = (compiled?: string): Served => ({ ...served('%PDF', 'c1'), stale: true, ...(compiled ? { compiled } : {}) });
  const read = async (files: Record<string, Served>) => readItem(new FakeApi({ [SEC]: served('\\section{Method}\n', 's1'), ...files }),
    { project: 'vggt_any', item: SEC, kind: 'latex', row: row(SEC, 'latex', { baseline: false }), files: [], start: start(SEC, 'latex'), against: { against: 'new' } });
  const whole = await read({ [`${SEC}#pdf`]: pdf('openspec/paper/main.pdf') });
  assert.deepEqual(whole.compiled && 'path' in whole.compiled ? [whole.compiled.path, whole.compiled.hash, whole.compiled.stale] : null, [N('paper/main.pdf'), 'c1', true],
    'the hub names the PDF from the worktree\'s top; the page names it as it names any file of that worktree');
  const own = await read({ [`${SEC}#pdf`]: pdf() });
  assert.equal(own.compiled && 'path' in own.compiled ? own.compiled.path : null, N('paper/sections/02-method.pdf'));
  const none = await read({});
  assert.deepEqual(none.compiled, { missing: N('paper/sections/02-method.pdf') });
  assert.equal(none.status, 'ready', 'a source with no PDF is still read');
  assert.equal(ownPdf(SEC), N('paper/sections/02-method.pdf'));
});

test('a LaTeX source not in review stands beside the document\'s PDF as doc serves it, named in its own tree', async () => {
  const DOC = '\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\end{document}\n';
  const files = ['paper/main.pdf', 'paper/main.tex', 'paper/sections/02-method.tex'].map((p) => file(p, 100));
  for (const name of [N, (p: string) => docName('', p)]) {
    const SEC = name('paper/sections/02-method.tex');
    const api = new FakeApi({ [SEC]: served('\\section{Method}\n', 's1'), [name('paper/main.tex')]: served(DOC, 'm1'), [name('paper/main.pdf')]: served('%PDF', 'c2') });
    const o = await readItem(api, { project: 'vggt_any', item: SEC, kind: 'latex', files, start: start(SEC, 'latex', '', true) });
    assert.deepEqual(o.compiled && 'path' in o.compiled ? [o.compiled.path, o.compiled.hash, o.compiled.stale] : null, [name('paper/main.pdf'), 'c2', false], SEC);
    assert.deepEqual(api.calls, [`doc ${SEC}`, `doc ${name('paper/main.tex')}`, `doc ${name('paper/main.pdf')}`], 'every file of the same tree, by its name there');
    assert.equal(o.pdfBase, undefined, 'not in review: no approved PDF to compare with');
  }
  // the tree lists no PDF for it: the one of its own name is named as missing, and none is asked for
  const SEC = N('paper/sections/02-method.tex');
  const bare = new FakeApi({ [SEC]: served('\\section{Method}\n', 's1') });
  const o = await readItem(bare, { project: 'vggt_any', item: SEC, kind: 'latex', files: [file('paper/sections/02-method.tex', 100)], start: start(SEC, 'latex', '', true) });
  assert.deepEqual(o.compiled, { missing: N('paper/sections/02-method.pdf') });
  assert.deepEqual(bare.calls, [`doc ${SEC}`]);
});

test('a LaTeX source not in review stands beside the PDF of the document that names it, as the hub picks it', async () => {
  const DOC = '\\documentclass{article}\n\\begin{document}\n', END = '\\end{document}\n';
  const section = 'paper/sections/02-method.tex';
  const tree = (...paths: string[]): TreeFile[] => paths.map((p) => file(p, 100));
  const pick = async (sources: Record<string, string>, files: TreeFile[], item = section) => {
    const api = new FakeApi(Object.fromEntries(Object.entries(sources).map(([p, s]) => [N(p), served(s, 'h')])));
    return { ...(await documentPdf(api, 'vggt_any', files, N(item), sources[item] ?? '')), calls: api.calls };
  };
  // two documents in one folder: the one that takes the section in, not the first by name
  const both = tree('paper/appendix.pdf', 'paper/appendix.tex', 'paper/main.pdf', 'paper/main.tex', section);
  const named = await pick({
    'paper/appendix.tex': DOC + '\\input{sections/a1-proofs}\n' + END,
    'paper/main.tex': DOC + '\\input{sections/02-method}\n' + END,
    [section]: '\\section{Method}\n',
  }, both);
  assert.deepEqual({ path: named.path, listed: named.listed }, { path: 'paper/main.pdf', listed: true });
  // written with its ending
  const ending = await pick({ 'paper/appendix.tex': DOC + END, 'paper/main.tex': DOC + '\\include{sections/02-method.tex}\n' + END, [section]: '' }, both);
  assert.equal(ending.path, 'paper/main.pdf');
  // a line that is commented out takes nothing in: none names it, so the first by name
  const commented = await pick({
    'paper/appendix.tex': DOC + END,
    'paper/main.tex': DOC + '% \\input{sections/02-method}\n' + END,
    [section]: '',
  }, both);
  assert.equal(commented.path, 'paper/appendix.pdf');
  // the first by name whatever the order the tree lists them in
  const turned = await pick({ 'paper/appendix.tex': DOC + END, 'paper/main.tex': DOC + END, [section]: '' }, [...both].reverse());
  assert.equal(turned.path, 'paper/appendix.pdf');
  // a .tex that is no document, or has no PDF beside it, is passed over; a commented \documentclass is none
  const passed = await pick({
    'paper/appendix.tex': '% \\documentclass{article}\n\\input{sections/02-method}\n',
    'paper/draft.tex': DOC + '\\input{sections/02-method}\n' + END,
    'paper/main.tex': DOC + END,
    [section]: '',
  }, tree('paper/appendix.pdf', 'paper/appendix.tex', 'paper/draft.tex', 'paper/main.pdf', 'paper/main.tex', section));
  assert.equal(passed.path, 'paper/main.pdf');
  assert.deepEqual(passed.calls, [`doc ${N('paper/appendix.tex')}`, `doc ${N('paper/main.tex')}`], 'the sources are read by their names in the worktree; one with no PDF beside it is not read');
  // the source is itself a document: its own PDF, and its text is not read a second time
  const own = await pick({ 'paper/appendix.tex': DOC + END, 'paper/main.tex': DOC + END }, both, 'paper/main.tex');
  assert.equal(own.path, 'paper/main.pdf');
  assert.ok(!own.calls.includes(`doc ${N('paper/main.tex')}`));
  // a folder nearer the source wins over one further up, also when the upper one names the source
  const near = await pick({
    'paper/main.tex': DOC + '\\input{sections/02-method}\n' + END,
    'paper/sections/all.tex': DOC + END,
    [section]: '',
  }, tree('paper/main.pdf', 'paper/main.tex', 'paper/sections/all.pdf', 'paper/sections/all.tex', section));
  assert.equal(near.path, 'paper/sections/all.pdf');
  // at the top of the openspec folder the name is the whole path
  const top = await pick({ 'a.tex': DOC + END, 'book.tex': DOC + '\\input{paper/sections/02-method}\n' + END, [section]: '' },
    tree('a.pdf', 'a.tex', 'book.pdf', 'book.tex', section));
  assert.equal(top.path, 'book.pdf');
  // no document anywhere: the PDF of the source's own name, there or not
  const none = await pick({ [section]: '' }, tree(section));
  assert.deepEqual({ path: none.path, listed: none.listed }, { path: 'paper/sections/02-method.pdf', listed: false });
});

test('of two documents in one folder, each naming another section, a source stands beside the one that names it, however the name is spelt in its braces', async () => {
  const DOC = '\\documentclass{article}\n\\begin{document}\n', END = '\\end{document}\n';
  const files: TreeFile[] = ['p/appendix.pdf', 'p/appendix.tex', 'p/main.pdf', 'p/main.tex', 'p/sections/s1.tex', 'p/sections/s10.tex'].map((x) => file(x, 100));
  // appendix.tex comes first by name and takes in s10, main.tex takes in s1: the hub's own cases (its
  // TestRg6DocumentNamesTheSectionInAnySpelling), and the plain spelling
  const pick = async (input: string, item: string) => {
    const sources: Record<string, string> = {
      'p/appendix.tex': DOC + '\\input{sections/s10}\nalone\n' + END,
      'p/main.tex': DOC + '% \\input{sections/zz}\n' + input + '\n' + END,
    };
    const api = new FakeApi(Object.fromEntries(Object.entries(sources).map(([path, text]) => [N(path), served(text, 'h')])));
    return (await documentPdf(api, 'vggt_any', files, N(item), '\\section{One}\n')).path;
  };
  for (const input of [
    '\\input{sections/s1}',
    '\\input{ sections/s1 }',
    '\\input{./sections/s1}',
    '\\include{ ./sections/s1.tex }',
    '\\import{sections/}{s1}',
    '\\import{ ./sections/ }{ s1.tex }',
    '\\subfile{sections/s1}',
    '\\input{\n  sections/s1\n}',
  ]) {
    assert.equal(await pick(input, 'p/sections/s1.tex'), 'p/main.pdf', `${input}: main.tex names s1`);
    assert.equal(await pick(input, 'p/sections/s10.tex'), 'p/appendix.pdf', `${input}: appendix.tex names s10`);
  }
  // a name that only holds the section's, or is another file's, names nothing: the first by name
  for (const input of ['\\input{sections/s1-old}', '\\input{old/sections/s1}', '\\input{sections/s1.bak}', '% \\input{sections/s1}', '\\import{sections/} to {s1}'])
    assert.equal(await pick(input, 'p/sections/s1.tex'), 'p/appendix.pdf', `${input}: no document names s1`);
});

test('a document names a file in braces: spaces, a leading ./, the .tex ending, its folder and its name in two braces', () => {
  const want = 'sections/02-method';
  for (const text of [
    '\\input{sections/02-method}',
    '\\input{sections/02-method.tex}',
    '\\input{ sections/02-method }',
    '\\input{\tsections/02-method.tex\n}',
    '\\input{./sections/02-method}',
    '\\input{ ./sections/02-method.tex }',
    '\\input{sections//02-method}',
    '\\input{sections/../sections/02-method}',
    '\\import{sections/}{02-method}',
    '\\import{ ./sections/ } { 02-method.tex }',
    '\\subimport{sections/}\n  {02-method}',
    '\\centering{\\input{sections/02-method}}',
    '\\title{A}\\input{sections/01-intro}\\input{sections/02-method}',
  ]) assert.equal(namesFile(text, want), true, text);
  for (const text of [
    '',
    'sections/02-method',
    '\\input{sections/02-method',
    '\\input{sections/02-methods}',
    '\\input{sections/02-method.bib}',
    '\\input{sections/02-method.TEX}',
    '\\input{my sections/02-method}',
    '\\input{other/sections/02-method}',
    '\\input{02-method}',
    '\\import{sections/} and {02-method}',
    '\\import{sections/}{sub/}{02-method}',
    '\\import{sections}{02-method}',
    '\\import{sections/}{{02-method}}x',
  ]) assert.equal(namesFile(text, want), false, text);
  // at the top of the openspec folder the name is the bare stem
  assert.equal(namesFile('\\input{ ./intro.tex }', 'intro'), true);
  assert.equal(namesFile('\\input{intro}', 'sections/intro'), false);
});
