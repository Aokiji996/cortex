// A project's problems (`problem N`): its questions not answered, as the inbox lists them, in the
// inbox's order; those asked from one worktree; the chip's words; and that the pill's words read on
// its tint in every theme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { problemLabel, problemsOf, problemWords } from '../../src/problems.ts';
import type { InboxEntry, Item, NoticeEntry, Question } from '../../src/types.ts';

let clock = 0;
const at = () => new Date(Date.UTC(2026, 11, 8, 10, 0, clock++)).toISOString();
const question = (project: string, id: number, over: Partial<Question> = {}): Question =>
  ({ id, project, worktree: 'add-head', by: 'cx', question: 'Which loss?', options: [{ key: 'A', label: 'L1' }, { key: 'B', label: 'L2' }], choose: 'one', least: 0, most: 0, answer: null, at: at(), ...over });
const item = (project: string, path: string): Item =>
  ({ project, worktree: 'add-head', item: `add-head:openspec/${path}`, kind: 'markdown', state: 'needs_review', by: 'cx', base: '', at: at(), hash: 'h', comments: [] });
const entry = (x: Item | Question): InboxEntry => ('item' in x ? { type: 'item', at: x.at, item: x } : { type: 'question', at: x.at, question: x });
const ids = (list: readonly Question[]) => list.map((q) => q.id);

test('a project\'s problems are its questions not answered, in the inbox\'s order; nothing else counts', () => {
  // the hub's order: a project master set higher first, though its question is younger
  const inbox = [question('mdq', 7), item('mdq', 'changes/add-head/a.md'), question('vggt_any', 3), question('mdq', 2), item('vggt_any', 'changes/add-head/plan.md'), question('mdq', 9)].map(entry);
  assert.deepEqual(ids(problemsOf(inbox, 'mdq')), [7, 2, 9], 'in the order given: the first is the one to answer first');
  assert.deepEqual(ids(problemsOf(inbox, 'vggt_any')), [3]);
  assert.deepEqual(problemsOf(inbox, 'kiln'), [], 'a project with none');
  assert.deepEqual(problemsOf([], 'mdq'), []);
  assert.deepEqual(problemsOf([item('mdq', 'changes/add-head/a.md'), item('mdq', 'changes/add-head/b.md')].map(entry), 'mdq'), [], 'a file to review is no problem');
  // a notice is kept beside the inbox and is never among its entries; one that came in is passed over
  const stray = [{ type: 'notice', at: at(), notice: { id: 1, project: 'mdq', worktree: 'add-head', kind: 'done', agent: 'cx', text: 'The head is trained.', at: at() } } satisfies NoticeEntry] as unknown as InboxEntry[];
  assert.deepEqual(problemsOf([...stray, ...inbox], 'mdq').length, 3, 'things done are no problem');
});

test('an answered question is no problem', () => {
  const done = question('mdq', 4, { answer: { options: ['A'], labels: ['L1'], text: '' }, answered_at: at() });
  assert.deepEqual(ids(problemsOf([question('mdq', 1), done, question('mdq', 5)].map(entry), 'mdq')), [1, 5]);
});

test('a question belongs to the worktree it was asked from: it counts there and on its project, and on no other worktree', () => {
  const answered = question('mdq', 6, { worktree: 'add-head', answer: { options: ['B'], labels: ['L2'], text: '' }, answered_at: at() });
  const inbox = [question('mdq', 1, { worktree: 'add-head' }), question('mdq', 2, { worktree: 'add-tail' }), question('vggt_any', 3, { worktree: 'add-head' }),
    question('mdq', 4, { worktree: 'add-head' }), question('mdq', 5, { worktree: 'add-head-2' }), answered].map(entry);
  assert.deepEqual(ids(problemsOf(inbox, 'mdq', 'add-head')), [1, 4], 'in the inbox\'s order; another project\'s worktree of the same name is its own');
  assert.deepEqual(ids(problemsOf(inbox, 'mdq', 'add-tail')), [2]);
  assert.deepEqual(problemsOf(inbox, 'mdq', 'add'), [], 'a name that only starts another');
  assert.deepEqual(ids(problemsOf(inbox, 'mdq')), [1, 2, 4, 5], 'the project counts every worktree\'s');
});

test('the chip reads `problem N`, also for more than one; its title says it in a sentence', () => {
  assert.equal(problemLabel(1), 'problem 1');
  assert.equal(problemLabel(2), 'problem 2');
  assert.equal(problemLabel(12), 'problem 12');
  assert.equal(problemWords(1, 'mdq'), '1 question of mdq waits for your answer');
  assert.equal(problemWords(2, 'mdq'), '2 questions of mdq wait for your answer');
  assert.equal(problemWords(1, 'vggt_any', 'add-head'), '1 question of vggt_any from add-head waits for your answer');
  assert.equal(problemWords(3, 'vggt_any', 'add-head'), '3 questions of vggt_any from add-head wait for your answer');
});

// ---- the pill's colours (src/styles/problems.css): the theme's warning colour as a tint, and deepened with the ink as its words ----
const css = (file: string) => readFileSync(new URL(`../../src/styles/${file}`, import.meta.url), 'utf8');
function tokens(text: string, selector: string): Record<string, string> {
  const from = text.indexOf(`${selector}{`);
  assert.notEqual(from, -1, `no block ${selector}`);
  const out: Record<string, string> = {};
  for (const m of text.slice(from, text.indexOf('}', from)).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]!] = m[2]!.toLowerCase();
  return out;
}
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: number[], part: number, b: number[]): number[] => a.map((x, i) => x * part + b[i]! * (1 - part));
const lum = (c: number[]): number => { const [r, g, b] = c.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: number[], b: number[]): number => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('the pill is drawn with the theme\'s tokens alone, and its words stand off its tint at 4.5 to 1 or more in every theme, on every ground it lies on', () => {
  const own = css('problems.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual(own.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? [], [], 'no colour of its own');
  const pill = /\.problem \.pb-pill\{[^}]*background:color-mix\(in srgb,var\(--warn\) (\d+)%,transparent\);color:color-mix\(in srgb,var\(--warn\) (\d+)%,var\(--ink\)\)/.exec(own);
  assert.ok(pill, 'the pill\'s tint and words are mixes of --warn');
  const tint = Number(pill[1]) / 100, deep = Number(pill[2]) / 100;
  for (const theme of ['light', 'dark']) {
    const t = tokens(css('app.css'), `body[data-theme="${theme}"]`);
    for (const ground of ['bg', 'side-bg', 'side-hover', 'side-active']) {
      const under = mix(rgb(t.warn!), tint, rgb(t[ground]!)), words = mix(rgb(t.warn!), deep, rgb(t.ink!));
      assert.ok(contrast(words, under) >= 4.5, `${theme} on --${ground}: ${contrast(words, under).toFixed(2)}`);
    }
  }
});
