// One `openspec` folder as a tree (src/tree.ts): built from the hub's files and, for a worktree, that
// worktree's documents in review, in the tree's order; its marks, what waits in a folder, the kinds by
// ending, the folders on a path's way, the PDF beside a source; which folders stand unfolded (every
// one folded until master unfolds it, save the way to the place shown); the prefs that keep what
// master unfolded, and drop the old record of folded folders; what came to wait for a notification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWaiting } from '../../src/inbox.ts';
import { docName, worktreeOf } from '../../src/names.ts';
import { defaultPrefs, KEPT_FOLDS, loadPrefs, parsePrefs, savePrefs } from '../../src/prefs.ts';
import { ancestors, approvableIn, besidePdf, buildTree, codeIsBack, dirUnfolded, emptyTree, foldKey, isBackWithAgents, kindOfPath, markOf, ordered, specPages, waitingIn, wayTo, worktreeWaits, type TreeNode } from '../../src/tree.ts';
import type { InboxEntry, Item, NoticeEntry, TreeFile } from '../../src/types.ts';

const WT = 'add-head';
/** The name of a file of the worktree's `openspec` folder, from its path there. */
const n = (path: string): string => docName(WT, path);
const file = (path: string, modified_at = '2026-12-08T09:00:00.000Z'): TreeFile => ({ path, size: 10, modified_at });
const item = (name: string, over: Partial<Item> = {}): Item =>
  ({ project: 'demo', worktree: worktreeOf(name), item: name, kind: 'markdown', state: 'needs_review', by: 'cx', base: '', at: '2026-12-08T09:00:00.000Z', hash: 'h1', comments: [], ...over });
const dir = (node: TreeNode, path: string): TreeNode => {
  for (const d of node.dirs) { if (d.path === path) return d; const x = path.startsWith(d.path + '/') ? dir(d, path) : null; if (x) return x; }
  throw new Error(`no folder ${path}`);
};
const paths = (node: TreeNode): string[] => node.files.map((e) => e.path);

test('a worktree\'s tree is its files and its documents in review together, in the tree\'s order', () => {
  const files = ['changes/add-head/tasks.md', 'changes/add-head/10-x.md', 'changes/add-head/design.md', 'changes/add-head/02-x.md', 'changes/add-head/a.md',
    'changes/add-head/proposal.md', 'changes/add-head/add-head.md', 'changes/add-head/zz/q.md', 'ideas/depth/notes.md', 'ideas/depth/idea.md', 'ideas/depth/design.md', 'ideas/depth/a-first-look.md',
    'specs/encoder/encoder.md', 'specs/encoder/alpha.md', 'g/archive/old.md', 'g/findings/f.md', 'g/records/r.md', 'g/experiments/e.md', 'g/b/x.md', 'g/a/x.md', 'top.md'].map((p) => file(p));
  const items = [item(n('changes/add-head/x.rst')), item('add-head:src/a.py', { kind: 'code' }), item('add-head:render', { kind: 'outer' }), item(n('changes/add-head/a.md'), { state: 'approved' })];
  const root = buildTree(files, items, WT);
  assert.deepEqual(paths(dir(root, 'changes/add-head')), ['add-head.md', 'proposal.md', 'design.md', 'tasks.md', '02-x.md', '10-x.md', 'a.md', 'x.rst'].map((f) => `changes/add-head/${f}`),
    'the file named like its folder, proposal.md, design.md, tasks.md, then by name with numbers in order; an item in review with no file on disk stands');
  assert.deepEqual(paths(dir(root, 'ideas/depth')), ['ideas/depth/idea.md', 'ideas/depth/design.md', 'ideas/depth/a-first-look.md', 'ideas/depth/notes.md'], 'idea.md is read first, as proposal.md is');
  assert.deepEqual(paths(dir(root, 'specs/encoder')), ['specs/encoder/encoder.md', 'specs/encoder/alpha.md'], 'the file named like its folder first');
  assert.equal(dir(root, 'changes/add-head').files.find((e) => e.path === 'changes/add-head/a.md')?.item?.state, 'approved', 'a file and its item are one entry');
  assert.deepEqual(dir(root, 'g').dirs.map((d) => d.name), ['a', 'b', 'experiments', 'findings', 'records', 'archive'], 'the folders of evidence, then archive/, last');
  assert.deepEqual(paths(root), ['top.md'], 'code and outer items are no files of the openspec folder');
  assert.deepEqual(ordered(root).map((e) => e.path).slice(0, 3), ['top.md', 'changes/add-head/add-head.md', 'changes/add-head/proposal.md'], 'files first, then folders');
  assert.equal(ordered(root).length, files.length + 1);
});

test('every file of the tree carries its path from the openspec folder and its name as the page names it', () => {
  const files = [file('changes/add-head/proposal.md'), file('specs/depth/spec.md')];
  const gone = item(n('changes/add-head/gone.md'), { gone: true });
  const mine = ordered(buildTree(files, [gone], WT));
  assert.deepEqual(mine.map((e) => [e.path, e.name]), [
    ['changes/add-head/proposal.md', 'add-head:openspec/changes/add-head/proposal.md'],
    ['changes/add-head/gone.md', 'add-head:openspec/changes/add-head/gone.md'],
    ['specs/depth/spec.md', 'add-head:openspec/specs/depth/spec.md'],
  ]);
  assert.deepEqual(ordered(buildTree(files, [])).map((e) => e.name), [':openspec/changes/add-head/proposal.md', ':openspec/specs/depth/spec.md'], 'the merged docs: nothing before the colon');
});

test('a worktree\'s tree holds that worktree\'s items alone, each on its file by its name; another worktree\'s are left out', () => {
  const files = ['changes/add-head/proposal.md', 'changes/add-head/tasks.md', 'specs/depth/spec.md'].map((p) => file(p));
  const items = [
    item('add-head:openspec/changes/add-head/proposal.md'),
    item('add-tail:openspec/changes/add-head/tasks.md', { state: 'commented' }),      // the same path in another worktree
    item('add-tail:openspec/changes/add-tail/proposal.md'),                           // a file this worktree does not have
    item('add-head:openspec/changes/add-head/gone.md', { gone: true, hash: 'gone' }), // in review, its file gone
    item('add-head:src/loss.py', { kind: 'code' }), item('add-head:render', { kind: 'outer' }),
  ];
  const marks = (worktree: string) => ordered(buildTree(files, items, worktree)).map((e) => `${e.path}: ${e.item ? e.item.state : '-'}${e.file ? '' : ' (no file)'}`);
  assert.deepEqual(marks('add-head'), ['changes/add-head/proposal.md: needs_review', 'changes/add-head/tasks.md: -', 'changes/add-head/gone.md: needs_review (no file)', 'specs/depth/spec.md: -']);
  assert.deepEqual(marks('add-tail'), ['changes/add-head/proposal.md: -', 'changes/add-head/tasks.md: commented', 'changes/add-tail/proposal.md: needs_review (no file)', 'specs/depth/spec.md: -']);
  const mine = buildTree(files, items, 'add-head');
  assert.equal(ordered(mine).find((e) => e.path === 'changes/add-head/proposal.md')!.item, items[0], 'the item itself');
  assert.equal(ordered(mine).find((e) => e.path === 'changes/add-head/proposal.md')!.file, files[0], 'and the file itself');
  assert.equal(waitingIn(mine), 2);
  assert.equal(waitingIn(buildTree(files, items, 'add-tail')), 1);
});

test('the merged docs hold no item: every file stands as a file, whatever is in review', () => {
  const files = ['specs/depth/spec.md', 'changes/add-head/proposal.md'].map((p) => file(p));
  const items = [item('add-head:openspec/specs/depth/spec.md'), item('add-head:openspec/changes/add-head/new.md'), item(':openspec/specs/depth/spec.md'), item(':openspec/specs/depth/only-item.md')];
  const root = buildTree(files, items);
  assert.deepEqual(ordered(root).map((e) => e.path), ['changes/add-head/proposal.md', 'specs/depth/spec.md'], 'the files, and no item without one');
  assert.ok(ordered(root).every((e) => e.item === undefined && e.file), 'no file carries an item');
  assert.equal(waitingIn(root), 0);
  assert.deepEqual(ordered(buildTree(files, items, '')).map((e) => e.path), ordered(root).map((e) => e.path), 'no worktree named and \'\' are the same');
});

test('evidence is listed: a file the hub names as evidence stands in the tree, with its item when it has one; an item with a path that names no file is left out', () => {
  const files = [{ ...file('experiments/run-1/report.md'), evidence: true }, { ...file('findings/depth.md'), evidence: true }, file('changes/add-head/proposal.md')];
  const read = item(n('experiments/run-1/report.md'), { state: 'evidence' });
  const root = buildTree(files, [read, item('add-head:openspec/a/../b.md'), item('add-head:openspec//c.md'), item('add-head:openspec/d/./e.md'), item('add-head:openspec/')], WT);
  assert.deepEqual(ordered(root).map((e) => [e.path, !!e.file?.evidence, e.item?.state ?? '-']), [
    ['changes/add-head/proposal.md', false, '-'],
    ['experiments/run-1/report.md', true, 'evidence'],
    ['findings/depth.md', true, '-'],
  ]);
  assert.equal(waitingIn(root), 0, 'evidence waits for no decision');
  assert.deepEqual(approvableIn(root, () => 0), [], 'and is not among what Approve all takes');
  assert.equal(emptyTree(root), false);
  assert.equal(emptyTree(buildTree([], [], WT)), true);
  assert.equal(emptyTree(buildTree([], [item('add-head:src/a.py', { kind: 'code' })], WT)), true, 'code is no file of the tree');
});

test('the marks by state, and "approved; changed since"', () => {
  assert.deepEqual(markOf(undefined), { mark: 'none', words: 'not in review', waits: false, settled: false });
  assert.equal(markOf(item(n('a.md'))).mark, 'review');
  assert.equal(markOf(item(n('a.md'))).waits, true);
  assert.equal(markOf(item(n('a.md'), { state: 'commented' })).words, 'commented: waits for the agent');
  assert.equal(markOf(item(n('a.md'), { state: 'approved', base: 'h1', hash: 'h1' })).words, 'approved');
  assert.equal(markOf(item(n('a.md'), { state: 'approved', base: 'h1', hash: 'h2' })).words, 'approved; changed since');
  assert.equal(markOf(item(n('a.md'), { state: 'approved' })).settled, true);
});

test('waitingIn counts needs_review only, through the folders below', () => {
  const root = buildTree([file('a/x.md'), file('a/b/y.md'), file('a/b/z.md'), file('a/c.md')],
    [item(n('a/x.md')), item(n('a/b/y.md')), item(n('a/b/z.md'), { state: 'commented' }), item(n('a/c.md'), { state: 'approved' })], WT);
  assert.equal(waitingIn(root), 2);
  assert.equal(waitingIn(dir(root, 'a/b')), 1);
});

test('the kind of a doc by its ending; the folders on the way; the PDF beside a source', () => {
  assert.equal(kindOfPath('a/B.MD'), 'markdown');
  assert.equal(kindOfPath('x.yaml'), 'markdown');
  assert.equal(kindOfPath('p/main.tex'), 'latex');
  assert.equal(kindOfPath('p/main.pdf'), 'pdf');
  assert.equal(kindOfPath('f/loss.png'), null);
  assert.equal(kindOfPath('Makefile'), null);
  assert.deepEqual(ancestors('a/b/c.md'), ['a', 'a/b']);
  assert.deepEqual(ancestors('c.md'), []);
  const tex = file('p/main.tex', '2026-12-08T10:00:00.000Z');
  assert.deepEqual(besidePdf([tex, file('p/main.pdf', '2026-12-08T09:00:00.000Z')], 'p/main.tex'), { path: 'p/main.pdf', listed: true, older: true });
  assert.deepEqual(besidePdf([tex, file('p/main.pdf', '2026-12-08T11:00:00.000Z')], 'p/main.tex'), { path: 'p/main.pdf', listed: true, older: false });
  assert.deepEqual(besidePdf([tex], 'p/main.tex'), { path: 'p/main.pdf', listed: false, older: false });
});

test('the key of a fold is its project\'s, its tree\'s and its folder\'s: the same folder of two trees is two, and a tree\'s own row is its own', () => {
  const keys = [
    foldKey('demo', 'add-head', 'specs'), foldKey('demo', '', 'specs'), foldKey('demo', 'add-tail', 'specs'), foldKey('kiln', 'add-head', 'specs'),
    foldKey('demo', 'add-head'), foldKey('demo', ''), foldKey('demo', '', 'add-head'), foldKey('demo', 'add-head', 'specs/depth'), foldKey('demo', 'add-head/specs', 'depth'),
  ];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(foldKey('demo', 'add-head'), foldKey('demo', 'add-head', ''), 'no path: the tree\'s own row');
});

test('every folder stands folded until master unfolds it; the folders on the way to the place shown stand unfolded until he folds one', () => {
  assert.equal(dirUnfolded(false, false, false), false, 'the default: folded');
  assert.equal(dirUnfolded(true, false, false), true, 'master unfolded it');
  assert.equal(dirUnfolded(false, true, false), true, 'on the way to the open file');
  assert.equal(dirUnfolded(false, true, true), false, 'on the way, and master folded it again');
  assert.equal(dirUnfolded(true, true, true), true, 'unfolded by master after that');
  assert.deepEqual([...wayTo({})], []);
  assert.deepEqual([...wayTo({ doc: 'changes/add-head/specs/depth/spec.md' })], ['changes', 'changes/add-head', 'changes/add-head/specs', 'changes/add-head/specs/depth'], 'every folder down to the open file');
  assert.deepEqual([...wayTo({ doc: 'README.md' })], [], 'a file at the top has none');
  assert.deepEqual([...wayTo({ grid: 'changes/add-head/figures' })], ['changes', 'changes/add-head'], 'the folders above the grid\'s folder: its own row is seen');
  assert.deepEqual([...wayTo({ grid: '' })], []);
  assert.deepEqual([...wayTo({ doc: null, grid: null })], []);
});

test('prefs keep the unfolded projects and the unfolded folders from a good value, and drop a bad one', () => {
  const p = parsePrefs(JSON.stringify({ theme: 'dark', notify: true, open: { demo: true, kiln: false }, dirs: { [foldKey('demo', WT, 'changes')]: true, [foldKey('demo', '', 'specs')]: false } }));
  assert.deepEqual(p, { theme: 'dark', notify: true, diff: true, open: { demo: true }, dirs: { [foldKey('demo', WT, 'changes')]: true } });
  for (const bad of [[], 'x', { a: 1 }, null]) {
    const q = parsePrefs(JSON.stringify({ theme: 'dark', open: bad, dirs: bad }));
    assert.deepEqual([q.theme, q.open, q.dirs], ['dark', {}, {}]);
  }
  assert.deepEqual(defaultPrefs().dirs, {}, 'nothing kept: every folder folded');
  assert.deepEqual(parsePrefs('not json'), defaultPrefs());
  assert.equal(parsePrefs(JSON.stringify({ notify: 'yes' })).notify, false, 'Notify is off unless it was set on');
  const many: Record<string, true> = {};
  for (let i = 0; i < KEPT_FOLDS + 5; i++) many[`p${i}`] = true;
  const kept = parsePrefs(JSON.stringify({ dirs: many })).dirs;
  assert.equal(Object.keys(kept).length, KEPT_FOLDS);
  assert.ok(kept[`p${KEPT_FOLDS + 4}`] && !kept.p0, 'the newest stay');
});

test('a record of folded folders in what this browser keeps is dropped: it is not read as unfolded, and not kept on', () => {
  const kept = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  const old = JSON.stringify({ theme: 'dark', notify: false, diff: false, open: { demo: true }, folded: { [foldKey('demo', WT, 'changes')]: true, [foldKey('demo', '', 'specs')]: true } });
  const p = parsePrefs(old);
  assert.deepEqual(p, { theme: 'dark', notify: false, diff: false, open: { demo: true }, dirs: {} }, 'no folder is unfolded by it, and the rest is kept');
  assert.equal('folded' in p, false);
  kept.set('hub-ui', old);
  assert.deepEqual(loadPrefs(), p);
  savePrefs({ ...loadPrefs(), dirs: { [foldKey('demo', '', 'specs')]: true } });
  assert.deepEqual(JSON.parse(kept.get('hub-ui')!), { theme: 'dark', notify: false, diff: false, open: { demo: true }, dirs: { [foldKey('demo', '', 'specs')]: true } }, 'the old record went with the next thing kept');
  assert.deepEqual([...kept.keys()], ['hub-ui'], 'kept under the page\'s one key');
});

test('newWaiting names what came to wait since the last read, once', () => {
  const a = item(n('changes/add-head/a.md')), b = item(n('changes/add-head/b.md')), plain = item(n('changes/add-head/c.md'), { by: '' });
  const code = item('compare-losses:src/x.py', { kind: 'code' });
  const e = (x: Item): InboxEntry => ({ type: 'item', at: x.at, item: x });
  const q: InboxEntry = { type: 'question', at: a.at, question: { id: 7, project: 'demo', worktree: 'add-head', by: 'cc', question: 'Which loss do we report first?', options: [], choose: 'one', least: 0, most: 0, answer: null, at: a.at } };
  const news = newWaiting([e(a)], [e(a), e(b), e(code), q, e(plain)]);
  assert.deepEqual(news.map((x) => [x.title, x.body]), [
    ['Review changes/add-head/b.md', 'demo · add-head · by Codex'],
    ['Code to review in demo', 'compare-losses · 1 code file, in VS Code'],
    ['Claude Code asks in demo', 'Which loss do we report first?'],
    ['Review changes/add-head/c.md', 'demo · add-head · no agent marked it'],
  ]);
  assert.deepEqual(news[0]!.route, { view: 'item', project: 'demo', item: 'add-head:openspec/changes/add-head/b.md' });
  assert.deepEqual(news[1]!.route, { view: 'worktree', project: 'demo', worktree: 'compare-losses' }, 'a code row leads to its worktree\'s page');
  assert.deepEqual(news[2]!.route, { view: 'question', id: 7 });
  assert.deepEqual(newWaiting([e(a), e(b)], [e(b)]), [], 'what left is no news');
  assert.equal(new Set(news.map((x) => x.key)).size, news.length, 'each under its own key');
});

test('newWaiting names things done after the items and the questions, by their holder\'s first words, and leads to the inbox', () => {
  const a = item(n('changes/add-head/a.md'));
  const done = (id: number, text: string, kind = 'done'): NoticeEntry => ({ type: 'notice', at: a.at, notice: { id, project: 'demo', worktree: 'add-head', kind, agent: 'cx', text, at: a.at } });
  const before = [done(1, 'The head is trained.')], after = [done(1, 'The head is trained.'), done(2, '  Ran the\nablation.  '), done(3, ''), done(4, 'You sent two comments.', 'not_picked_up')];
  const news = newWaiting([], [{ type: 'item', at: a.at, item: a }], before, after);
  assert.deepEqual(news.map((x) => [x.title, x.body, x.route]), [
    ['Review changes/add-head/a.md', 'demo · add-head · by Codex', { view: 'item', project: 'demo', item: a.item }],
    ['demo: things done', 'Ran the ablation.', { view: 'inbox' }],
    ['demo: things done', 'add-head', { view: 'inbox' }],
  ], 'a notice known before is no news; one with no words names its worktree; one of another kind is passed over');
});

test('how many code files of each worktree wait: every worktree with code, and every one the hub names', () => {
  const items = [item('depth:src/a.py', { kind: 'code' }), item('depth:src/b.py', { kind: 'code' }), item('depth:src/c.py', { kind: 'code', state: 'approved' }),
    item('depth:openspec/changes/depth/proposal.md'), item('loose:x.py', { kind: 'code', state: 'approved' }), item('cal:y.py', { kind: 'code' })];
  assert.deepEqual([...worktreeWaits(items, ['spare'])], [['spare', 0], ['depth', 2], ['loose', 0], ['cal', 1]], 'code alone counts: a document is its tree\'s');
  assert.deepEqual([...worktreeWaits(items)], [['depth', 2], ['loose', 0], ['cal', 1]]);
  assert.deepEqual([...worktreeWaits(undefined, ['spare'])], [['spare', 0]], 'no items read yet');
});

test('a worktree leaves out all its waiting code until its last commented code item returns to review', () => {
  const commented = item('calib:a.py', { kind: 'code', state: 'commented' });
  const waiting = item('calib:b.py', { kind: 'code' });
  const unrelated = [item('calib:openspec/changes/calib/note.md', { state: 'commented' }), item('calibration:x.py', { kind: 'code', state: 'commented' }),
    item('calib:settled.py', { kind: 'code', state: 'approved' }), item('depth:x.py', { kind: 'code' })];
  const sent = [waiting, commented, ...unrelated];
  assert.equal(isBackWithAgents(sent, 'calib'), true);
  assert.equal(isBackWithAgents(unrelated, 'calib'), false, 'a commented document, and another worktree\'s commented code, hold nothing back');
  assert.equal(isBackWithAgents(sent, 'depth'), false);

  const held = worktreeWaits(sent);
  assert.equal(held.get('calib'), null);
  assert.equal(held.get('depth'), 1);
  assert.equal(held.get('calibration'), null);
  assert.equal(codeIsBack(waiting, held), true);
  assert.equal(codeIsBack(unrelated[3]!, held), false, 'another worktree\'s code waits as before');
  assert.equal(codeIsBack(unrelated[0]!, held), false, 'a document of the worktree is not its code');
  const added = item('calib:new.py', { kind: 'code' });
  assert.equal(worktreeWaits([...sent, added]).get('calib'), null, 'a new item still waits with the worktree');
  const ready = [waiting, { ...commented, state: 'needs_review' } as const, added, ...unrelated];
  assert.equal(isBackWithAgents(ready, 'calib'), false);
  assert.equal(worktreeWaits(ready).get('calib'), 3);
  assert.equal(codeIsBack(waiting, worktreeWaits(ready)), false);
});

test('Approve all takes the files of a folder that wait, at any depth, but not evidence, code or one with comments unsent', () => {
  const files = ['g/a.md', 'g/b.md', 'g/sub/c.md', 'g/findings/f.md', 'g/d.md'].map((p) => file(p));
  const items = [item(n('g/a.md')), item(n('g/b.md'), { state: 'approved' }), item(n('g/sub/c.md'), { gone: true, hash: 'gone' }), item(n('g/findings/f.md'), { state: 'evidence' }), item(n('g/d.md')),
    item('add-head:g/e.py', { kind: 'code' })];
  const root = buildTree(files, items, WT);
  assert.deepEqual(approvableIn(dir(root, 'g'), (name) => (name === n('g/d.md') ? 1 : 0)).map((x) => x.item), [n('g/a.md'), n('g/sub/c.md')], 'what waits unsent is asked for by the file\'s name');
  assert.deepEqual(approvableIn(dir(root, 'g/sub'), () => 0).map((x) => x.item), [n('g/sub/c.md')]);
});

test('at the top of an openspec folder changes/ stands first, then specs/, then ideas/; the folders of evidence and archive/ last', () => {
  const files = ['notes/a.md', 'archive/x.md', 'ideas/i/idea.md', 'records/r.md', 'findings/f.md', 'specs/data/data.md', 'experiments/e.md', 'changes/c/proposal.md', 'top.md',
    'paper/ideas/x.md', 'paper/specs/y.md', 'paper/changes/w.md', 'paper/a/z.md', 'paper/archive/o.md'].map((p) => file(p));
  const root = buildTree(files, []);
  assert.deepEqual(root.dirs.map((d) => d.name), ['changes', 'specs', 'ideas', 'notes', 'paper', 'experiments', 'findings', 'records', 'archive']);
  assert.deepEqual(dir(root, 'paper').dirs.map((d) => d.name), ['a', 'changes', 'ideas', 'specs', 'archive'], 'only at the top: a deeper changes/, specs/ or ideas/ stands by its name; archive/ is last at every depth');
  assert.deepEqual(ordered(root).map((e) => e.path).slice(0, 3), ['top.md', 'changes/c/proposal.md', 'specs/data/data.md'], 'the walk of [ and ] follows it');
});

test('the folders that are pages: each module of specs/ with the doc its row opens, by the doc\'s name', () => {
  const files = ['specs/data/data.md', 'specs/data/b.md', 'specs/depth-model/notes/x.md', 'specs/depth-model/a.md', 'specs/depth-model/spec.md', 'specs/top.md', 'specs/empty-of-files/deep/only.md',
    'changes/add-head/specs/head/head.md', 'notes/a.md'].map((p) => file(p));
  const pages = specPages(buildTree(files, [], WT));
  assert.deepEqual([...pages], [['specs/data', n('specs/data/data.md')], ['specs/depth-model', n('specs/depth-model/spec.md')], ['specs/empty-of-files', n('specs/empty-of-files/deep/only.md')]],
    'specs/<module>/<module>.md, else the module\'s first file in the tree\'s order, which reads spec.md before a.md');
  assert.equal(pages.has('specs'), false, 'specs/ itself is a folder like any other');
  assert.equal(pages.has('changes/add-head/specs/head'), false, 'a change\'s own specs/ holds no page');
  assert.deepEqual([...specPages(buildTree(files, []))].map(([, doc]) => doc), [':openspec/specs/data/data.md', ':openspec/specs/depth-model/spec.md', ':openspec/specs/empty-of-files/deep/only.md'], 'of the merged docs: by their names there');
  assert.deepEqual([...specPages(buildTree([file('notes/a.md')], []))], [], 'no specs/: no page');
  // a module whose doc is in review and not on disk yet opens that item
  const fresh = item(n('specs/pose/pose.md'));
  assert.deepEqual([...specPages(buildTree([file('specs/pose/z.md')], [fresh], WT))], [['specs/pose', fresh.item]]);
});
