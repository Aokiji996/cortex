// The inbox's rows: items, questions, the code items gathered into one row per worktree, and the
// "things done" notices beside them; an agent's type as master reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allRows, clientName, codeLabel, decidable, doneWords, inboxRows, newWaiting, noticeRows, projectOfRow, projectRows, sectionsOf, vscodeLink, waitingByProject, waitingInbox, type CodeRow } from '../../src/inbox.ts';
import { docName, worktreeOf } from '../../src/names.ts';
import type { InboxEntry, Item, Notice, NoticeEntry, Question } from '../../src/types.ts';

let clock = 0;
const at = () => new Date(Date.UTC(2026, 11, 8, 10, 0, clock++)).toISOString();
const item = (project: string, name: string, kind: Item['kind'] = 'markdown', over: Partial<Item> = {}): Item =>
  ({ project, worktree: worktreeOf(name), item: name, kind, state: 'needs_review', by: 'cx', base: '', at: at(), hash: 'h' + name, comments: [], ...over });
/** A document of the worktree `add-head`, by its path in the worktree's `openspec` folder. */
const doc = (path: string): string => docName('add-head', path);
const question = (project: string, id: number): Question =>
  ({ id, project, worktree: 'add-head', by: 'cx', question: 'Which loss?', options: [{ key: 'A', label: 'L1' }, { key: 'B', label: 'L2' }], choose: 'one', least: 0, most: 0, answer: null, at: at() });
const entry = (x: Item | Question): InboxEntry => ('item' in x ? { type: 'item', at: x.at, item: x } : { type: 'question', at: x.at, question: x });
const notice = (id: number, over: Partial<Notice> = {}): NoticeEntry => {
  const n: Notice = { id, project: 'demo', worktree: 'add-head', kind: 'done', agent: 'cx', text: 'The head is trained.', at: at(), ...over };
  return { type: 'notice', at: n.at, notice: n };
};

test('rows stand in the hub\'s order (priority, then oldest); code is gathered per project and worktree at the place of its first file', () => {
  const a = item('demo', doc('changes/add-head/a.md')), c1 = item('demo', 'compare:src/x.py', 'code'), q = question('demo', 1), b = item('demo', doc('changes/add-head/b.md'));
  const c2 = item('demo', 'compare:src/y.py', 'code'), c3 = item('demo', 'add-head:main.py', 'code'), o = item('other', 'compare:z.py', 'code');
  const rows = inboxRows([a, c1, q, b, c2, c3, o].map(entry));
  assert.deepEqual(rows.map((r) => r.key), [`i:demo\u001f${a.item}`, 'c:demo\u001fcompare', 'q:1', `i:demo\u001f${b.item}`, 'c:demo\u001fadd-head', 'c:other\u001fcompare']);
  // a project master set higher comes first in the hub's answer, though its rows are younger: the page keeps that order
  const later = inboxRows([o, a].map(entry));
  assert.deepEqual(later.map((r) => r.key), ['c:other\u001fcompare', `i:demo\u001f${a.item}`]);
  const code = rows[1] as CodeRow;
  assert.deepEqual(code, { type: 'code', key: 'c:demo\u001fcompare', at: c1.at, project: 'demo', worktree: 'compare', count: 2, label: 'compare · 2 code files' }, 'the worktree, its count and its words; no address of its own');
  assert.equal((rows[4] as CodeRow).label, 'add-head · 1 code file', 'a worktree\'s code is one row beside its documents');
  assert.deepEqual(rows.map(projectOfRow), ['demo', 'demo', 'demo', 'demo', 'demo', 'other']);
});

test('the code row is gone when none of its files waits', () => {
  assert.deepEqual(inboxRows([entry(item('demo', doc('changes/add-head/a.md')))]).map((r) => r.type), ['item']);
  assert.deepEqual(inboxRows([]), []);
});

test('the VS Code link opens the worktree\'s folder by its path, each part encoded; the code row\'s words', () => {
  assert.equal(vscodeLink('/home/master/orca/demo/compare-losses'), 'vscode://file/home/master/orca/demo/compare-losses');
  assert.equal(vscodeLink('/home/my user/wt #1/a?b'), 'vscode://file/home/my%20user/wt%20%231/a%3Fb');
  assert.equal(codeLabel('compare-losses', 4), 'compare-losses · 4 code files');
  assert.equal(codeLabel('compare-losses', 1), 'compare-losses · 1 code file');
});

test('a project\'s rows by state, code per worktree within each state', () => {
  const a = item('demo', doc('a.md')), b = item('demo', doc('b.md'), 'markdown', { state: 'commented' }), c = item('demo', doc('c.md'), 'markdown', { state: 'approved' });
  const e = item('demo', doc('experiments/run-1/report.md'), 'markdown', { state: 'evidence' });
  const list = [a, b, c, e, item('demo', 'w:x.py', 'code'), item('demo', 'w:y.py', 'code', { state: 'approved' }), item('demo', 'w:z.py', 'code'), item('demo', 'v:z.py', 'code')];
  const g = projectRows(list);
  assert.deepEqual(g.needs_review.map((r) => r.type === 'code' ? r.label : r.key), [`i:demo\u001f${a.item}`, 'w · 2 code files', 'v · 1 code file']);
  assert.deepEqual(g.commented.map((r) => r.key), [`i:demo\u001f${b.item}`]);
  assert.deepEqual(g.approved.map((r) => r.type === 'code' ? r.label : r.key), [`i:demo\u001f${c.item}`, 'w · 1 code file']);
  assert.deepEqual(g.evidence.map((r) => r.key), [`i:demo\u001f${e.item}`]);
});

test('what waits per project counts rows, a worktree\'s code as one', () => {
  const rows = inboxRows([item('demo', 'w:x.py', 'code'), item('demo', 'w:y.py', 'code'), item('demo', doc('a.md')), question('kiln', 3)].map(entry));
  assert.deepEqual(waitingByProject(rows), { demo: 2, kiln: 1 });
});

test('the inbox and its counts leave out code sent back, even with other files waiting in the same worktree', () => {
  const first = item('demo', 'calib:a.py', 'code'), second = item('demo', 'calib:b.py', 'code');
  const commented: Item = { ...first, state: 'commented' };
  const plan = item('demo', 'calib:openspec/changes/calib/plan.md'), main = item('demo', 'add-head:main.py', 'code'), other = item('kiln', 'calib:x.py', 'code');
  const sent = waitingInbox([second, plan, main, other].map(entry), new Map([['demo', [commented, second, main]], ['kiln', [other]]]));
  assert.deepEqual(sectionsOf(sent).review.map((r) => r.key), [`i:demo\u001f${plan.item}`, 'c:demo\u001fadd-head', 'c:kiln\u001fcalib'], 'the worktree\'s document still waits; another project\'s worktree of the same name is its own');
  assert.deepEqual(waitingByProject(allRows(sent)), { demo: 2, kiln: 1 });
  assert.equal(allRows(sent).length, 3);
  assert.deepEqual(projectRows([commented, second, plan, main]).needs_review.map((r) => r.key), [`i:demo\u001f${plan.item}`, 'c:demo\u001fadd-head']);

  const ready = waitingInbox([first, second, plan, main, other].map(entry), new Map([['demo', [first, second, main]], ['kiln', [other]]]));
  assert.equal((sectionsOf(ready).review[0] as CodeRow).count, 2);
  assert.deepEqual(waitingByProject(allRows(ready)), { demo: 3, kiln: 1 });
  assert.equal(allRows(ready).length, 4);
  assert.deepEqual(newWaiting(sent, ready).map((x) => x.body), ['calib · 2 code files, in VS Code']);
  // a project whose code items the page has not read leaves nothing out
  assert.equal(allRows(waitingInbox([second, other].map(entry), new Map())).length, 2);
});

test('the inbox in its sections: questions, what is to review, things done, each in the hub\'s order', () => {
  const a = item('demo', doc('a.md')), q1 = question('demo', 1), code = item('demo', 'compare:src/x.py', 'code'), q2 = question('kiln', 2);
  const done = [notice(5), notice(4, { project: 'kiln', worktree: 'glaze' })];
  const s = sectionsOf([a, q1, code, q2].map(entry), done);
  assert.deepEqual(s.questions.map((r) => r.key), ['q:1', 'q:2']);
  assert.deepEqual(s.review.map((r) => r.key), [`i:demo\u001f${a.item}`, 'c:demo\u001fcompare']);
  assert.deepEqual(s.done.map((r) => r.key), ['n:5', 'n:4']);
  assert.deepEqual(allRows([a, q1, code, q2].map(entry), done).map((r) => r.key), ['q:1', 'q:2', `i:demo\u001f${a.item}`, 'c:demo\u001fcompare', 'n:5', 'n:4'], 'every row, as the sections stand');
  assert.deepEqual(waitingByProject(allRows([a, q1, code, q2].map(entry), done)), { demo: 4, kiln: 2 }, 'a notice counts for its project');
  assert.deepEqual(sectionsOf([a].map(entry)).done, [], 'with no notices read');
});

test('the inbox lists "things done" notices alone, each at its own moment; a notice of another kind is passed over', () => {
  const done = notice(1), unread = notice(2, { kind: 'not_picked_up', text: 'What you sent is not read.' }), bare = notice(3);
  const noMoment: NoticeEntry = { ...bare, at: '' };
  const rows = noticeRows([done, unread, noMoment]);
  assert.deepEqual(rows.map((r) => [r.key, r.at]), [['n:1', done.at], ['n:3', bare.notice.at]], 'an entry with no moment takes its notice\'s');
  assert.equal(rows[0]!.notice, done.notice);
  assert.deepEqual(noticeRows([]), []);
});

test('a "things done" notice in words: its project and worktree, its holder\'s words, and who says them', () => {
  const n = (over: Partial<Notice>): Notice => ({ ...notice(9).notice, ...over });
  assert.deepEqual(doneWords(n({ project: 'vggt_any', worktree: 'add-head', agent: 'cx', text: '  Trained the head: AbsRel 0.098.\n' })),
    { head: 'vggt_any / add-head · things done', text: 'Trained the head: AbsRel 0.098.', by: 'Codex says' });
  assert.equal(doneWords(n({ agent: 'cc' })).by, 'Claude Code says');
  assert.equal(doneWords(n({ agent: '' })).by, '', 'no holder named: nobody is said to say it');
  assert.equal(doneWords(n({ text: '' })).text, '');
});

test('an agent\'s type as master reads it; a type the page does not know keeps its name', () => {
  assert.deepEqual(['cc', 'cx', 'ag'].map(clientName), ['Claude Code', 'Codex', 'Antigravity']);
  assert.equal(clientName('later-cli'), 'later-cli');
  assert.equal(clientName(''), '');
});

test('a file is decided from the list only with its hash; an outer thing has none and needs none', () => {
  assert.equal(decidable(item('demo', doc('a.md'))), true);
  assert.equal(decidable(item('demo', doc('a.md'), 'markdown', { hash: undefined })), false);
  assert.equal(decidable(item('demo', 'add-head:site', 'outer', { hash: undefined, open: 'https://example.com' })), true);
});
