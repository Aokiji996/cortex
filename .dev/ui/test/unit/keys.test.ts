// The keys' reading part: a press read as its key (Caps Lock, an input method), the guards, the
// order j, k, [ and ] walk, the words a key says when it cannot act, and the list of keys being whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTS, compositionKey, decideWhy, gate, KEYS, neighbour, nextWaiting, noDiffWhy, pageKey, placeOrder, treeFiles, waits, type Shown, type Where } from '../../src/keys.ts';
import { docName, worktreeOf } from '../../src/names.ts';
import type { Item, TreeFile } from '../../src/types.ts';

test('a press reads as its key; a capital typed under Caps Lock as its small letter; Shift keeps a capital', () => {
  assert.equal(pageKey({ key: 'a', code: 'KeyA' }), 'a');
  const caps = () => true, off = () => false;
  assert.equal(pageKey({ key: 'A', code: 'KeyA', shiftKey: false, getModifierState: caps }), 'a', 'Caps Lock');
  assert.equal(pageKey({ key: 'A', code: 'KeyA', shiftKey: false, getModifierState: off }), 'A');
  assert.equal(pageKey({ key: 'A', code: 'KeyA', shiftKey: true }), 'A', 'Shift and a: a capital, no key of the page');
  assert.equal(pageKey({ key: '?', code: 'Slash', shiftKey: true }), '?');
  assert.equal(pageKey({ key: ']', code: 'BracketRight' }), ']');
  assert.equal(pageKey({ key: '+', code: 'Equal', shiftKey: true }), '+');
  assert.equal(pageKey({ key: 'Escape', code: 'Escape' }), 'Escape');
});

test('a press an input method hid ("Process", key code 229) reads by its place on the keyboard', () => {
  const ime = (code: string, shiftKey = false) => pageKey({ key: 'Process', code, keyCode: 229, shiftKey });
  assert.equal(ime('KeyJ'), 'j');
  assert.equal(ime('KeyA'), 'a');
  assert.equal(ime('KeyA', true), 'A');
  assert.equal(ime('BracketRight'), ']');
  assert.equal(ime('BracketLeft'), '[');
  assert.equal(ime('Equal', true), '+');
  assert.equal(ime('Minus'), '-');
  assert.equal(ime('Digit1'), '1');
  assert.equal(ime('Digit0'), '0');
  assert.equal(ime('Digit1', true), '', 'Shift and a digit: a sign the page does not read');
  assert.equal(ime('Slash', true), '?');
  assert.equal(ime('Space'), '');
  assert.equal(pageKey({ key: 'Unidentified', code: 'KeyK' }), 'k');
});

test('composing Enter and Escape belong to the input method', () => {
  for (const code of ['Escape', 'Enter', 'NumpadEnter']) {
    const key = code === 'NumpadEnter' ? 'Enter' : code;
    for (const signal of [{ isComposing: true }, { keyCode: 229 }, { key: 'Process' }]) {
      const press = { key, code, ...signal };
      assert.ok(compositionKey(press));
      assert.equal(pageKey(press), '');
    }
    assert.equal(compositionKey({ key }), false);
  }
  assert.equal(pageKey({ key: 'a', code: 'KeyA', isComposing: true }), '');
});

test('the guards: a box, a question card, the composer, a region being drawn and Ctrl, Alt or Meta each stop every key; the list lets ? and Esc through', () => {
  const at = (more: Partial<Where>): Where => ({ key: 'j', mod: false, field: false, card: false, writing: false, marking: false, pop: false, ...more });
  assert.equal(gate(at({})), 'act');
  for (const k of ['field', 'card', 'writing', 'marking', 'mod'] as const) {
    assert.equal(gate(at({ [k]: true })), 'skip', k);
    assert.equal(gate(at({ [k]: true, key: '?' })), 'skip', `? with ${k}`);
  }
  assert.equal(gate(at({ key: '?' })), 'toggle-list');
  assert.equal(gate(at({ key: '?', pop: true })), 'toggle-list');
  assert.equal(gate(at({ key: 'Escape', pop: true })), 'close-list');
  assert.equal(gate(at({ key: 'Escape', pop: true, field: true })), 'close-list');
  assert.equal(gate(at({ key: 'j', pop: true })), 'skip');
  assert.equal(gate(at({ key: 'a', pop: true })), 'skip');
  assert.equal(gate(at({ key: 'Escape' })), 'skip', 'Escape with nothing open is the composer\'s or the region\'s own');
  assert.equal(gate(at({ key: '' })), 'skip');
});

const file = (path: string): TreeFile => ({ path, size: 1, modified_at: '2026-12-08T09:00:00.000Z' });
const item = (name: string, over: Partial<Item> = {}): Item =>
  ({ project: 'depth', worktree: worktreeOf(name), item: name, kind: 'markdown', state: 'needs_review', by: 'cx', base: '', at: '2026-12-08T09:00:00.000Z', hash: 'h', comments: [], ...over });

test('j and k: worktree by worktree, each in its tree\'s order, approved, commented, code and files not in review passed over, outer things after the docs oldest first, around both ends', () => {
  const head = (path: string) => docName('add-head', path), paper = (path: string) => docName('paper', path);
  const trees: Record<string, TreeFile[]> = {
    'add-head': ['changes/add-head/notes.md', 'changes/add-head/tasks.md', 'changes/add-head/proposal.md', 'specs/depth/spec.md'].map(file),
    paper: ['paper/sections/02-method.pdf', 'paper/sections/02-method.tex'].map(file),
    quiet: ['changes/quiet/proposal.md'].map(file),
  };
  const asked: string[] = [];
  const filesOf = (wt: string) => { asked.push(wt); return trees[wt] ?? []; };
  const items = [
    item(paper('paper/sections/02-method.tex'), { kind: 'latex' }),
    item(head('changes/add-head/tasks.md')), item(head('changes/add-head/proposal.md')),
    item(head('changes/add-head/notes.md'), { state: 'approved', base: 'h' }),
    item('paper:zz-dash', { kind: 'outer', at: '2026-12-08T10:00:00.000Z' }), item('add-head:demo-dashboard', { kind: 'outer', at: '2026-12-08T08:00:00.000Z' }),
    item('unread:older-outer', { kind: 'outer', state: 'commented', at: '2026-12-01T08:00:00.000Z' }),
    item('compare-losses:src/loss.py', { kind: 'code' }),
    item(docName('unread', 'changes/unread/b.md')), item(docName('unread', 'changes/unread/a.md')),
  ];
  const order = placeOrder(items, filesOf);
  assert.deepEqual(order, [
    head('changes/add-head/proposal.md'), head('changes/add-head/tasks.md'), head('changes/add-head/notes.md'), head('specs/depth/spec.md'),
    paper('paper/sections/02-method.pdf'), paper('paper/sections/02-method.tex'),
    docName('unread', 'changes/unread/a.md'), docName('unread', 'changes/unread/b.md'),
    'unread:older-outer', 'add-head:demo-dashboard', 'paper:zz-dash',
  ], 'the worktrees by name, each tree in its own order (proposal.md, tasks.md, then by name); a tree not read yet by its items\' paths');
  assert.deepEqual(asked, ['add-head', 'paper', 'unread'], 'only the worktrees that hold a document in review are walked: not one with code or an outer thing alone, nor one with none');
  const w = (p: string) => waits(items.find((x) => x.item === p));
  assert.equal(nextWaiting(order, w, head('changes/add-head/proposal.md'), 1), head('changes/add-head/tasks.md'));
  assert.equal(nextWaiting(order, w, head('changes/add-head/tasks.md'), 1), paper('paper/sections/02-method.tex'), 'the approved notes.md, the spec and the PDF beside the source are passed over: the next worktree\'s first');
  assert.equal(nextWaiting(order, w, paper('paper/sections/02-method.tex'), 1), docName('unread', 'changes/unread/a.md'));
  assert.equal(nextWaiting(order, w, docName('unread', 'changes/unread/b.md'), 1), 'add-head:demo-dashboard', 'the commented outer thing is passed over');
  assert.equal(nextWaiting(order, w, 'paper:zz-dash', 1), head('changes/add-head/proposal.md'), 'around the end');
  assert.equal(nextWaiting(order, w, head('changes/add-head/proposal.md'), -1), 'paper:zz-dash', 'around the start');
  assert.equal(nextWaiting(order, w, head('changes/add-head/notes.md'), 1), paper('paper/sections/02-method.tex'), 'from an item that does not wait: the next after it');
  assert.equal(nextWaiting(order, w, paper('paper/sections/02-method.pdf'), -1), head('changes/add-head/tasks.md'));
  assert.equal(nextWaiting(order, w, '', 1), head('changes/add-head/proposal.md'), 'from the project\'s page: the first');
  assert.equal(nextWaiting(order, w, '', -1), 'paper:zz-dash', 'from the project\'s page: the last');
  const one = (p: string) => p === head('changes/add-head/tasks.md');
  assert.equal(nextWaiting(order, one, head('changes/add-head/tasks.md'), 1), null, 'only the current one waits');
  assert.equal(nextWaiting(order, () => false, '', 1), null);
  assert.equal(nextWaiting([], () => true, '', 1), null);
  assert.equal(waits(item('add-head:src/x.py', { kind: 'code' })), false);
  assert.equal(waits(item(head('a.md')), 1), false, 'a comment or a reject unsent decides it already');
  assert.equal(waits(undefined), false);
});

test('[ and ]: the files of one tree by their names, in review or not, with no wrap; from a place not in the list the first or the last', () => {
  const head = (path: string) => docName('add-head', path);
  const items = [item(head('b/1.md')), item('add-head:dash', { kind: 'outer' }), item('add-tail:openspec/b/3.md')];
  const files = treeFiles([file('b/2.md'), file('a.md'), file('b/10.md')], items, 'add-head');
  assert.deepEqual(files, [head('a.md'), head('b/1.md'), head('b/2.md'), head('b/10.md')], 'the worktree\'s own items among its files; another worktree\'s are not of this tree');
  assert.equal(neighbour(files, head('a.md'), 1), head('b/1.md'));
  assert.equal(neighbour(files, head('b/10.md'), 1), null, 'no wrap at the end');
  assert.equal(neighbour(files, head('a.md'), -1), null, 'no wrap at the start');
  assert.equal(neighbour(files, head('b/2.md'), -1), head('b/1.md'));
  assert.equal(neighbour(files, 'add-head:dash', 1), head('a.md'));
  assert.equal(neighbour(files, '', -1), head('b/10.md'));
  assert.equal(neighbour([], '', 1), null);
  assert.deepEqual(treeFiles([file('b/2.md'), file('a.md')], items, ''), [':openspec/a.md', ':openspec/b/2.md'], 'the merged docs: their files, and no item');
});

test('the words of a decision key that cannot act, and none where it may', () => {
  const at = (more: Partial<Shown> = {}): Shown => ({ item: 'plan.md', kind: 'markdown', state: 'needs_review', ro: false, status: 'ready', ...more });
  assert.equal(decideWhy('approve', at({ status: 'loading' }), 0), 'plan.md is still being read: press the key again once it is shown.');
  assert.equal(decideWhy('reject', at({ status: 'none' }), 0), 'plan.md is still being read: press the key again once it is shown.');
  assert.equal(decideWhy('approve', at({ status: 'failed' }), 0), 'plan.md cannot be read now, so it cannot be decided: reload it.');
  assert.equal(decideWhy('approve', at({ state: 'approved' }), 0), 'plan.md is approved already.');
  assert.equal(decideWhy('approve', at({ state: 'approved' }), 2), 'plan.md is approved already: its 2 comments go with the Send.');
  assert.equal(decideWhy('approve', at({ state: 'approved' }), 1), 'plan.md is approved already: its comment goes with the Send.');
  assert.equal(decideWhy('reject', at({ state: 'approved' }), 0), 'plan.md is approved: nothing waits to be rejected.');
  assert.equal(decideWhy('reject', at(), 2), '', 'with comments unsent, r sends it back with them: nothing is added');
  for (const act of ['approve', 'reject'] as const) assert.equal(decideWhy(act, at({ kind: 'code' }), 1), 'Code is reviewed in VS Code.');
  assert.equal(decideWhy('approve', at({ ro: true }), 0), 'plan.md is not in review: there is nothing to decide on.');
  assert.equal(decideWhy('approve', at(), 0), '');
  assert.equal(decideWhy('reject', at({ state: 'commented' }), 0), '');
  assert.equal(decideWhy('approve', at({ kind: 'outer' }), 0), '');
});

test('the words of h, n and p where there is no diff to switch', () => {
  assert.equal(noDiffWhy('outer', 'dash', 'changed'), 'dash is an outer thing: it has no diff.');
  assert.equal(noDiffWhy('markdown', 'plan.md', 'first'), 'plan.md was never approved: there is no earlier version to compare it with.');
  assert.equal(noDiffWhy('markdown', 'plan.md', 'same'), 'plan.md reads as you approved it.');
  assert.equal(noDiffWhy('latex', 'paper/02.tex', 'same'), 'paper/02.tex and its PDF read as you approved them.');
  assert.equal(noDiffWhy('pdf', 'main.pdf', 'same'), 'Every page of main.pdf reads as in the version you approved.');
  assert.equal(noDiffWhy('pdf', 'main.pdf', 'none', 'No PDF was kept.'), 'No PDF was kept.');
  assert.equal(noDiffWhy('pdf', 'main.pdf', 'reading'), 'The pages are still being compared.');
  assert.equal(noDiffWhy('markdown', 'plan.md', undefined), 'The changes are still being read.');
  assert.equal(noDiffWhy('markdown', 'plan.md', 'ro'), 'plan.md is not in review: there is no approved version to compare it with.');
  assert.equal(noDiffWhy('latex', 'm.tex', 'changed'), '');
});

test('the list of keys is whole: every key the dispatch takes has its row, and every row names keys the dispatch takes', () => {
  const listed = new Set(KEYS.flatMap((r) => r.keys));
  for (const k of ACTS) assert.ok(listed.has(k), `${k} has a row`);
  for (const r of KEYS) for (const k of r.keys) assert.ok((ACTS as readonly string[]).includes(k), `${r.shown}: ${k} is taken`);
  assert.deepEqual(KEYS.filter((r) => !r.keys.length).map((r) => r.shown), ['Alt+A', 'Alt+E', 'Ctrl+Enter', 'A B… 1–9'], 'the rows of a selection, the boxes and the card');
});
