// What an item says (P8): who put it in review, changed since master's decision, a deletion,
// evidence, a check or, where the hub's gate stands, none, and approved without a check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byShort, byWords, factsOf, gated, NO_CHECK_LONG, noCheckStands, unmarked } from '../../src/facts.ts';
import type { Item } from '../../src/types.ts';

const NOW = Date.parse('2026-12-08T10:00:00.000Z');
const PLAN = 'add-head:openspec/changes/add-head/proposal.md', RUN = 'add-head:openspec/experiments/run-1/report.md';
const item = (over: Partial<Item> = {}): Item =>
  ({ project: 'demo', worktree: 'add-head', item: PLAN, kind: 'markdown', state: 'needs_review', by: 'cx', base: '', at: '2026-12-08T09:00:00.000Z', hash: 'h1', comments: [], marked: true, ...over });
const words = (it: Item) => factsOf(it, NOW).map((f) => `${f.mark}: ${f.words}`);

test('who put it in review: an agent by its type as master reads it, or no agent (the file changed); a row leaves out an empty "by"', () => {
  assert.equal(byWords(item()), 'Marked by Codex');
  assert.equal(byShort(item()), 'by Codex');
  assert.equal(byWords(item({ by: 'cc' })), 'Marked by Claude Code');
  assert.equal(byShort(item({ by: 'later-cli' })), 'by later-cli', 'a type the page does not know keeps its name');
  for (const it of [item({ by: '' }), item({ marked: false })]) {
    assert.ok(unmarked(it));
    assert.equal(byWords(it), 'No agent marked it: the file changed');
    assert.equal(byShort(it), 'no agent marked it');
  }
  assert.equal(byWords(item({ state: 'approved' })), 'by Codex', 'an item out of review names its agent plainly');
  assert.equal(byWords(item({ state: 'approved', by: '' })), '', 'and nothing when none is named');
  assert.equal(byShort(item({ state: 'approved', by: '' })), '');
});

test('changed since master decided, a deletion, evidence', () => {
  assert.deepEqual(words(item({ last: 'approved', check: { by: 'cc', at: '2026-12-08T09:57:00.000Z' } })), ['changed: Changed since you approved it', 'checked: Checked by Claude Code · 3 min ago']);
  assert.deepEqual(words(item({ last: 'commented', check: { by: 'cc', at: '2026-12-08T09:57:00.000Z' } }))[0], 'changed: Changed since you sent it back');
  assert.deepEqual(words(item({ item: RUN, gone: true, check: null, hash: 'gone' })), ['gone: Deleted · waits for you'], 'a deletion: no warning, no checker reads a file that is gone');
  assert.deepEqual(words(item({ item: RUN, state: 'evidence', check: null })), ['evidence: Read, not decided on'], 'evidence says nothing else');
  assert.deepEqual(words(item({ last: 'approved', state: 'approved', check: { by: 'cc', at: '2026-12-08T09:00:00.000Z' } })), ['checked: Checked by Claude Code · 1 h ago'], 'out of review: not "changed since"');
});

test('the hub\'s gate stands on code and on a document under openspec/experiments/, and on nothing else', () => {
  assert.equal(gated({ item: 'add-head:src/loss.py', kind: 'code' }), true);
  assert.equal(gated({ item: RUN, kind: 'markdown' }), true);
  assert.equal(gated({ item: 'add-head:openspec/experiments/run-1/figures/loss.png', kind: 'image' }), true);
  assert.equal(gated({ item: PLAN, kind: 'markdown' }), false);
  assert.equal(gated({ item: 'add-head:openspec/changes/add-head/experiments/a.md', kind: 'markdown' }), false, 'an experiments/ folder deeper down is no gate');
  assert.equal(gated({ item: 'add-head:openspec/experiments.md', kind: 'markdown' }), false);
  assert.equal(gated({ item: 'add-head:experiments/run.md', kind: 'outer' }), false, 'a name outside the openspec folder');
});

test('a check: "Checked by" on every item; "No check stands on it" on a gated document alone', () => {
  const none = item({ item: RUN, check: null });
  assert.deepEqual(words(none), ['nocheck: No check stands on it']);
  assert.ok(noCheckStands(none));
  assert.equal(factsOf(none, NOW)[0]!.long, NO_CHECK_LONG);
  assert.deepEqual(words(item({ item: RUN })), ['nocheck: No check stands on it'], 'the hub names every check that stands: none named is none');
  assert.deepEqual(words(item({ check: null })), [], 'a document the gate does not stand on takes no warning');
  assert.ok(!noCheckStands(item({ check: null })));
  assert.deepEqual(words(item({ item: RUN, check: { by: 'ag', at: '2026-12-08T09:59:30.000Z' } })), ['checked: Checked by Antigravity · just now']);
  assert.deepEqual(words(item({ check: { by: 'cx', at: '2026-12-08T09:59:30.000Z' } })), ['checked: Checked by Codex · just now'], 'a check is said wherever one stands');
  assert.ok(!noCheckStands(item({ item: RUN, check: { by: 'cc', at: '2026-12-08T09:59:30.000Z' } })));
  assert.ok(!noCheckStands(item({ item: 'add-head:run', check: null, kind: 'outer' })), 'an outer thing takes no warning');
  assert.ok(!noCheckStands(item({ item: 'add-head:src/loss.py', check: null, kind: 'code' })), 'code is checked and reviewed in VS Code: the page says nothing of it');
  for (const state of ['commented', 'approved'] as const) assert.ok(!noCheckStands(item({ item: RUN, check: null, state })), `${state}: out of review`);
});

test('approved without a check: said of every approval the hub records so, and of no other', () => {
  const a = item({ item: RUN, state: 'approved', unchecked: true, check: null });
  assert.deepEqual(words(a), ['unchecked: Approved without a check']);
  assert.deepEqual(words(item({ state: 'approved', unchecked: true, check: null })), ['unchecked: Approved without a check'], 'the hub\'s word, whatever the file');
  assert.deepEqual(words(item({ item: RUN, state: 'approved', check: null })), [], 'approved with a check that stood then');
  assert.deepEqual(words(item({ item: RUN, state: 'approved', unchecked: false, check: null })), []);
  assert.deepEqual(words(item({ item: RUN, unchecked: true, check: { by: 'cc', at: '2026-12-08T09:57:00.000Z' } })), ['checked: Checked by Claude Code · 3 min ago'], 'back in review: the old approval is said no more');
});
