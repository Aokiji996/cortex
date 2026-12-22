// What waits to be sent and how a Send carries it (P4): an item's entry read defensively (a list kept
// by an earlier page reads as unsent with no hash), what waits per project, the scope of a Send from
// the place shown, the rounds in the trees' order, the words of the bar and of a Send done, and a
// sent draft known among the comments the hub holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemDraftKey, parseDrafts, withDraft, type KeptMap } from '../../src/drafts.ts';
import { entriesIn, entryOf, heldBackWords, heldText, readEntry, refusedItem, roundsOf, sendScope, sentKey, sentWords, toSend, unsentOf, waitingIn, waitingWords, SENDING_MS } from '../../src/send.ts';
import type { Project } from '../../src/types.ts';

const kept = (m: Record<string, unknown>): KeptMap => Object.fromEntries(Object.entries(m).map(([k, v], i) => [k, { at: i + 1, v }]));
const P = (id: string, more: Partial<Project> = {}): Project => ({ id, repo: `/ws/01-projects/${id}`, docs: `/ws/01-projects/${id}/openspec`, there: true, priority: 0, held: 0, ...more });
/** Files of the worktree `add-head`, as the hub names their items. */
const A = 'add-head:openspec/changes/add-head/a.md', B = 'add-head:openspec/changes/add-head/b.md', C = 'calib:openspec/changes/calib/c.md';
const passage = { lines: [3, 3] as [number, number], quote: 'two losses' };

test('an entry is read defensively; a bare list of an earlier page reads as unsent with no hash', () => {
  assert.deepEqual(readEntry(null), { list: [] });
  assert.deepEqual(readEntry('x'), { list: [] });
  assert.deepEqual(readEntry([{ id: 'a', anchor: null, text: 'Old shape.' }]), { list: [{ id: 'a', anchor: null, text: 'Old shape.' }] });
  const e = readEntry({ hash: 'h1', changed: true, list: [
    { id: 'a', anchor: passage, text: '', kind: 'approve', at: 5 },
    { id: 'b', anchor: null, text: '', kind: 'explain' },                       // a kind needs a passage: dropped
    { id: 'c', anchor: null, text: '', reject: true, sending: 9 },
    { id: 7, text: 'no id' },
  ] });
  assert.equal(e.hash, 'h1');
  assert.equal(e.changed, true);
  assert.deepEqual(e.list.map((d) => [d.id, d.kind ?? '', d.reject ?? false, d.sending ?? 0]), [['a', 'approve', false, 0], ['c', '', true, 9]]);
});

test('a held-back entry survives storage, stays out of rounds and counts, and follows the scope even when nothing waits', () => {
  const entry = readEntry({ hash: 'h1', changed: true, gone: true, list: [
    { id: '1', anchor: passage, text: 'Why?', kind: 'explain' }, { id: '2', anchor: null, text: 'Keep this.' },
  ] });
  assert.equal(entry.gone, true);
  assert.equal(readEntry({ ...entry, gone: 'true' }).gone, undefined);
  const stored = withDraft(kept({
    [itemDraftKey('kiln', B)]: { gone: true, list: [{ id: '3', anchor: null, text: '', reject: true }] },
  }), itemDraftKey('demo', A), entry, 10);
  const all = parseDrafts(JSON.stringify(stored));
  assert.deepEqual(entryOf('demo', A, all), entry);
  assert.deepEqual(roundsOf([{ item: A, entry, list: entry.list }], []), []);
  assert.equal(unsentOf('demo', A, all), 0);
  assert.deepEqual(waitingIn('demo', 1, all), { comments: 0, rejects: 0, approvals: 1, count: 1 });
  const projects = [P('demo'), P('kiln')];
  const inbox = sendScope(projects, { view: 'inbox' }, all);
  assert.deepEqual(inbox.shown, []);
  assert.deepEqual(inbox.heldBack.map((x) => [x.project, x.item]), [['demo', A], ['kiln', B]]);
  const one = sendScope(projects, { view: 'project', project: 'kiln' }, all);
  assert.deepEqual([one.shown, one.others], [[], []]);
  assert.equal(heldBackWords(one.heldBack), 'Held back: 1 reject on changes/add-head/b.md, which is no longer in review.', 'the file by its path inside openspec');
  assert.equal(heldBackWords(inbox.heldBack), 'Held back: 2 comments, 1 reject on 2 files that are no longer in review.');
  assert.equal(heldBackWords([]), '');
});

test('what waits per project: comments of every kind, rejects, and the approvals the hub holds', () => {
  const all = kept({
    [itemDraftKey('demo', A)]: { hash: 'h', list: [{ id: '1', anchor: null, text: 'One.' }, { id: '2', anchor: passage, text: '', kind: 'explain' }] },
    [itemDraftKey('demo', B)]: { hash: 'h', list: [{ id: '3', anchor: null, text: '', reject: true }] },
    [itemDraftKey('kiln', C)]: { hash: 'h', list: [{ id: '4', anchor: null, text: 'K.' }] },
    'q:7': { options: [] },
  });
  assert.deepEqual(entriesIn('demo', all).map((x) => x.item).sort(), [A, B]);
  assert.deepEqual(waitingIn('demo', 2, all), { comments: 2, rejects: 1, approvals: 2, count: 5 });
  assert.equal(waitingWords(waitingIn('demo', 2, all)), '2 comments · 1 reject · 2 approvals');
  assert.equal(waitingWords(waitingIn('kiln', 0, all)), '1 comment');
  assert.equal(waitingWords(waitingIn('mdq', 0, all)), 'nothing');
  const scope = sendScope([P('demo', { held: 2 }), P('kiln'), P('mdq')], { view: 'inbox' }, all);
  assert.deepEqual(scope.shown, [{ id: 'demo', w: { comments: 2, rejects: 1, approvals: 2, count: 5 } }, { id: 'kiln', w: { comments: 1, rejects: 0, approvals: 0, count: 1 } }],
    'every project with something waiting, each with its count; one with nothing is not among them');
});

test('the scope of a Send: on a place of a project that project, elsewhere every project with something waiting, higher priority first, then by name', () => {
  const all = kept({ [itemDraftKey('mdq', A)]: { hash: 'h', list: [{ id: '1', anchor: null, text: 'x' }] } });
  const projects = [P('mdq'), P('vggt_any', { priority: 5, held: 1 }), P('quiet'), P('atlas', { held: 3 })];
  for (const r of [{ view: 'inbox' }, { view: 'projects' }, { view: 'question', id: 4 }, { view: 'vault' }, { view: 'vault', path: 'notes/a.md' }] as const) {
    const every = sendScope(projects, r, all);
    assert.equal(every.here, '', r.view);
    assert.deepEqual(every.shown.map((x) => x.id), ['vggt_any', 'atlas', 'mdq'], r.view);
    assert.deepEqual(every.others, [], r.view);
  }
  for (const r of [{ view: 'project', project: 'mdq' }, { view: 'worktree', project: 'mdq', worktree: 'add-head' }, { view: 'item', project: 'mdq', item: A },
    { view: 'grid', project: 'mdq', worktree: 'add-head', folder: 'changes/add-head/figures' }] as const) {
    const one = sendScope(projects, r, all);
    assert.deepEqual([one.here, one.shown.map((x) => x.id), one.others.map((x) => x.id)], ['mdq', ['mdq'], ['vggt_any', 'atlas']], r.view);
  }
  const quiet = sendScope(projects, { view: 'project', project: 'quiet' }, all);
  assert.deepEqual([quiet.shown, quiet.others.map((x) => x.id)], [[], ['vggt_any', 'atlas', 'mdq']]);
});

test('the rounds of a Send stand in the order given (the trees\', then the outer things), then by name; a reject is a comment with no words; kinds stay', () => {
  const d = (id: string, more = {}) => ({ id, anchor: null, text: id, ...more });
  const rounds = roundsOf([
    { item: 'calib:openspec/z.md', entry: { hash: 'hz', list: [] }, list: [d('z1')] },
    { item: 'add-head:openspec/changes/add-head/proposal.md', entry: { hash: 'hp', list: [] }, list: [d('p1'), { id: 'p2', anchor: passage, text: '', kind: 'approve' as const }] },
    { item: 'add-head:openspec/changes/add-head/tasks.md', entry: { hash: 'ht', list: [] }, list: [{ id: 'r', anchor: null, text: '', reject: true as const }] },
    { item: 'add-head:render', entry: { list: [] }, list: [d('o1')] },
    { item: 'add-head:openspec/empty.md', entry: { hash: 'he', list: [] }, list: [] },
  ], ['add-head:openspec/changes/add-head/tasks.md', 'add-head:openspec/changes/add-head/proposal.md']);
  assert.deepEqual(rounds.map((r) => r.item), ['add-head:openspec/changes/add-head/tasks.md', 'add-head:openspec/changes/add-head/proposal.md', 'add-head:render', 'calib:openspec/z.md']);
  assert.deepEqual(rounds[0], { item: 'add-head:openspec/changes/add-head/tasks.md', hash: 'ht', comments: [{ text: '' }] });
  assert.deepEqual(rounds[1]!.comments, [{ text: 'p1' }, { anchor: passage, kind: 'approve', text: '' }]);
  assert.equal('hash' in rounds[2]!, false, 'an outer thing is sent no hash');
});

test('a draft on its way in another tab\'s Send is not sent again until that Send is long gone', () => {
  const now = 1_000_000, list = [{ id: 'a', anchor: null, text: 'a' }, { id: 'b', anchor: null, text: 'b', sending: now - 5_000 }, { id: 'c', anchor: null, text: 'c', sending: now - SENDING_MS - 1 }];
  assert.deepEqual(toSend(list, now).map((d) => d.id), ['a', 'c']);
});

test('a sent draft is known among the hub\'s comments by its words as the hub keeps them, its kind and its anchor', () => {
  assert.equal(heldText({ text: '', reject: true }), 'rejected');
  assert.equal(heldText({ text: '  ', kind: 'explain' }), 'Explain this passage');
  assert.equal(heldText({ text: '', kind: 'approve' }), 'Approve');
  assert.equal(heldText({ text: ' Why? ' }), 'Why?');
  assert.equal(sentKey('Explain this passage', 'explain', passage), sentKey(heldText({ text: '', kind: 'explain' }), 'explain', passage));
  assert.notEqual(sentKey('x', 'explain', passage), sentKey('x', 'approve', passage));
  assert.equal(sentKey('x', 'comment', null), sentKey('x', undefined, null));
});

test('the words of a Send done, and the item a refusal names', () => {
  assert.equal(sentWords('vggt_any', 1, 1, 2), 'Sent to vggt_any: 1 comment, 1 reject, 2 approvals.');
  assert.equal(sentWords('mdq', 0, 0, 1), 'Sent to mdq: 1 approval.');
  assert.equal(refusedItem('add-head:src/loss.py: changed since it was shown: look at it again', ['add-head:src/loss.py', 'add-head:src/loss.pyc', 'head:src/loss.py']), 'add-head:src/loss.py');
  assert.equal(refusedItem('add-head:openspec/changes/add-head/t1.md: changed since it was shown', ['add-head:openspec/changes/add-head/t1.md', 'add-head']), 'add-head:openspec/changes/add-head/t1.md', 'the colon inside a name ends no name');
  assert.equal(refusedItem('nothing waits to be sent in demo', [A]), null);
  assert.equal(refusedItem('wt:a is not in review.md is not in review in demo', ['wt:a', 'wt:a is not in review.md'], ' is not in review'), 'wt:a is not in review.md');
});
