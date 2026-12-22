// Learn's outline worked out in the page (src/read/learn-outline.ts), on the cases of the earlier engine's parser:
// topics and chapters in the index's order, planned entries, marks with their line and text, the problems named with
// their file and line, the heading as a title, the 1 MiB index and 64 KiB heading bounds.
// And a lesson's levels, on the topic Spherical Harmonics at each of them (test/read/lesson.ts): a topic at its aim is
// no problem and takes its title from the aim; what the aim rests on; a chapter's level, its sentence, its points and
// how many name their source; an empty chapter file or `index.md` is not written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOutline, chapterFacts, heading, learnEntries, outlineFiles, parseIndexLine, restsOnOf, type Read } from '../../../src/read/learn-outline.ts';
import type { DocsTree } from '../../../src/read/types.ts';
import { AIM, AT, BANDS_ANSWERED, BANDS_POINTS, BANDS_TEXT, lessonAt, treeOf } from '../lesson.ts';

/** A learn folder's tree as the page makes it of the hub's `tree`, from files and their texts; every folder on their way is listed. */
function fixture(files: Record<string, string>, extra: { unread?: Record<string, string> } = {}): { tree: DocsTree; read: (p: string) => Read | undefined } {
  const dirs = new Map<string, string>();
  for (const f of Object.keys(files)) {
    const parts = f.split('/');
    for (let i = 2; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); dirs.set(d, parts.slice(0, i - 1).join('/')); }
  }
  const tree: DocsTree = {
    root: 'learn', exists: true, truncated: false, all: Object.keys(files).sort(),
    dirs: [...dirs].sort().map(([path, parent]) => ({ path, parent })),
    files: Object.keys(files).sort().map((path) => ({ path, size: new TextEncoder().encode(files[path]!).length, modified_at: '2026-12-01T10:00:00Z' })),
  };
  return { tree, read: (p) => (extra.unread?.[p] ? { error: extra.unread[p]! } : p in files ? { text: files[p]! } : undefined) };
}

test('the outline orders topics and chapters by their index lines, plans the missing ones and names every problem', () => {
  const { tree, read } = fixture({
    'learn/index.md': '* [X] [[learn/rl/index|Learning RL]]\n- [ ] [Zeta](zeta)',
    'learn/rl/index.md': '---\n# Ignore this heading\n---\n# Reinforcement learning\n' +
      '- [ ] [Transition model](03-transition-model.md#ideas)\n- [x] [[01-basics#intro|Basics]]\n' +
      '+ [ ] [[agents/index]]\n- [ ] [Policy methods](policy-methods/index.md)\n- [x] [Duplicate](01-basics.md)\n' +
      '- [ ] [Outside](../../05-math/a.md)\n- [ ] [Broken](missing.md)\n- [ ] No link\n' +
      '+ [ ] [Planning](04-planning%20with%20search.md)',
    'learn/rl/01-basics.md': '﻿---\r\n# Wrong\r\n---\r\n# Key ideas\r\n',
    'learn/rl/1-another.md': 'No heading.',
    'learn/rl/04-planning with search.md': 'No heading.',
    'learn/rl/agents/index.md': '- [ ] [[learn/rl/agents/search/index.md]]',
    'learn/rl/agents/search/index.md': '# Search',
    'learn/rl/references.md': '# References',
    'learn/rl/unmarked/01-lesson.md': 'Without an index',
    'learn/zeta/index.md': '# Zeta',
    'learn/unowned.md': 'No topic.',
  });
  const view = buildOutline(tree, read);
  assert.equal(view.there, true);
  assert.equal(view.index, 'learn/index.md');
  assert.deepEqual(view.topics.map((t) => t.name), ['rl', 'zeta']);
  const rl = view.topics[0]!;
  assert.deepEqual([rl.mark, rl.line, rl.title, rl.written, rl.files], ['learnt', 1, 'Reinforcement learning', true, ['learn/rl/references.md']]);
  assert.equal(rl.topics.length, 3);
  assert.equal(rl.topics[0]!.topics[0]!.path, 'learn/rl/agents/search');
  assert.deepEqual([rl.topics[1]!.written, rl.topics[1]!.title, rl.topics[1]!.index], [false, 'Policy methods', '']);
  assert.deepEqual([rl.topics[2]!.name, rl.topics[2]!.mark], ['unmarked', '']);
  assert.equal(rl.chapters.length, 4);
  const [planned, basics, planning, another] = rl.chapters;
  assert.deepEqual([planned!.written, planned!.title, planned!.n, planned!.size, planned!.modified], [false, 'Transition model', 3, 0, '']);
  assert.deepEqual([basics!.title, basics!.mark], ['Key ideas', 'learnt']);
  assert.equal(planning!.idea, 'planning with search');
  assert.deepEqual([another!.title, another!.mark, another!.line], ['another', '', 0]);
  for (const want of ['no topic owns', 'duplicates line 6', 'line 10', 'line 11', 'line 12', 'no line marks the chapter', 'no line marks the sub-topic', 'topic has no index.md', 'chapter number 1']) {
    assert.ok(view.problems.some((p) => p.words.includes(want) && p.words.includes(p.file)), `${want}: ${JSON.stringify(view.problems)}`);
  }
  for (const name of ['policy-methods', 'transition-model']) assert.ok(!view.problems.some((p) => p.words.includes(name)), `${name} is planned, no problem`);

  const later = fixture({ ...Object.fromEntries(tree.files.map((f) => [f.path, (read(f.path) as { text: string }).text])),
    'learn/rl/03-transition-model.md': '# Complete', 'learn/rl/policy-methods/index.md': '# Policy methods' });
  const again = buildOutline(later.tree, later.read).topics[0]!;
  const first = again.chapters[0]!;
  assert.deepEqual([first.written, first.title, first.line, first.n, first.size > 0, !!first.modified], [true, 'Complete', 5, 3, true, true]);
  assert.deepEqual([again.topics[1]!.written, again.topics[1]!.line], [true, 8]);
});

test('every mark carries its line and its text as the tick names it: no ending, no byte-order mark', () => {
  const rootTopic = '  * [ ] [[rl|RL]]  ', plannedRoot = '- [ ] [[next]]', chapter = '\t+ [x] [[01-basics]]  ';
  const plannedChapter = '* [X] [[02-planned|Planned chapter]]', topic = '- [ ] [Practice](practice/index.md)', plannedTopic = '+ [ ] [[later/index]]';
  const { tree, read } = fixture({
    'learn/index.md': '﻿' + rootTopic + '\r\n' + plannedRoot,
    'learn/rl/index.md': [chapter, plannedChapter, topic, plannedTopic].join('\r\n'),
    'learn/rl/01-basics.md': '# Basics',
    'learn/rl/03-unmarked.md': '# Unmarked chapter',
    'learn/rl/practice/index.md': '# Practice',
    'learn/rl/unmarked/index.md': '# Unmarked topic',
  });
  const view = buildOutline(tree, read), rl = view.topics[0]!;
  assert.equal(view.topics.length, 2);
  assert.equal(rl.topics.length, 3);
  assert.equal(rl.chapters.length, 3);
  for (const [row, line, text] of [[rl, 1, rootTopic], [view.topics[1]!, 2, plannedRoot], [rl.topics[0]!, 3, topic], [rl.topics[1]!, 4, plannedTopic]] as const) {
    assert.deepEqual([row.line, row.mark, row.text], [line, 'learning', text], row.path);
  }
  for (const [i, text] of [chapter, plannedChapter].entries()) assert.deepEqual([rl.chapters[i]!.line, rl.chapters[i]!.mark, rl.chapters[i]!.text], [i + 1, 'learnt', text]);
  assert.deepEqual([rl.topics[2]!.line, rl.topics[2]!.mark, rl.topics[2]!.text], [0, '', '']);
  assert.deepEqual([rl.chapters[2]!.line, rl.chapters[2]!.mark], [0, '']);
  assert.deepEqual([...learnEntries(view).keys()].slice(0, 2), ['learn/rl', 'learn/rl/practice']);
});

test('a planned chapter becomes written in place; an unreadable chapter is a problem and stays written; a heading past 64 KiB is no title', () => {
  const files = { 'learn/index.md': '- [ ] [[rl/index]]', 'learn/rl/index.md': '- [ ] [[03-intro]]\n* [X] [[02-planned|Planned lesson]]', 'learn/rl/03-intro.md': '# Introduction' };
  const before = buildOutline(fixture(files).tree, fixture(files).read);
  assert.deepEqual(before.problems, []);
  assert.deepEqual(before.topics[0]!.chapters.map((c) => [c.n, c.title, c.written, c.line, c.mark]), [[3, 'Introduction', true, 1, 'learning'], [2, 'Planned lesson', false, 2, 'learnt']]);
  const written = fixture({ ...files, 'learn/rl/02-planned.md': '# Second lesson' });
  assert.deepEqual(buildOutline(written.tree, written.read).topics[0]!.chapters[1]!.title, 'Second lesson');
  const bad = fixture({ ...files, 'learn/rl/04-long.md': 'a'.repeat(64 << 10) + '\n# Past the limit' }, { unread: { 'learn/rl/03-intro.md': 'The hub answered 500.' } });
  const view = buildOutline(bad.tree, bad.read), c = view.topics[0]!.chapters;
  assert.ok(view.problems.some((p) => p.words === 'learn/rl/03-intro.md: could not be read: The hub answered 500.'), JSON.stringify(view.problems));
  assert.equal(c.find((x) => x.n === 3)!.written, true);
  assert.equal(c.find((x) => x.n === 4)!.title, 'long');
});

test('an index over 1 MiB is read in whole lines up to the limit, and said', () => {
  const big = '- [ ] [[01-a]]\n' + ('x'.repeat(1000) + '\n').repeat(1100) + '- [ ] [[02-b]]\n';
  const f = fixture({ 'learn/index.md': '- [ ] [[t/index]]', 'learn/t/index.md': big, 'learn/t/01-a.md': '# A', 'learn/t/02-b.md': '# B' });
  const view = buildOutline(f.tree, f.read);
  assert.ok(view.problems.some((p) => p.words.includes('index exceeds 1 MiB')));
  assert.deepEqual(view.topics[0]!.chapters.map((c) => [c.n, c.line]), [[1, 1], [2, 0]]);
});

test('a learn folder that is not there has no outline; the outline reads only index files, aims and chapters', () => {
  const tree: DocsTree = { root: 'learn', exists: false, truncated: false, all: [], dirs: [], files: [] };
  assert.deepEqual(buildOutline(tree, () => undefined), { root: 'learn', there: false, index: '', topics: [], problems: [] });
  const f = fixture({ 'learn/index.md': '', 'learn/goal.md': '', 'learn/t/index.md': '', 'learn/t/goal.md': '', 'learn/t/01-a.md': '', 'learn/t/notes.md': '', 'learn/t/fig.png': '' });
  assert.deepEqual(outlineFiles(f.tree), ['learn/index.md', 'learn/t/01-a.md', 'learn/t/goal.md', 'learn/t/index.md'], 'a goal.md at the learn folder\'s top is no topic\'s aim');
});

test('a line and a heading are read as the earlier engine read them', () => {
  assert.deepEqual(parseIndexLine('﻿- [x] [Bellman](<03 bellman.md>)\r', 1), { line: 1, text: '- [x] [Bellman](<03 bellman.md>)', learnt: true, wiki: false, target: '03 bellman.md', title: 'Bellman', rest: '' });
  assert.deepEqual(parseIndexLine('  + [ ] [[a/b|The B]] then [[c]]', 4), { line: 4, text: '  + [ ] [[a/b|The B]] then [[c]]', learnt: false, wiki: true, target: 'a/b', title: 'The B', rest: 'then [[c]]' });
  assert.equal(parseIndexLine('- [ ] [Bands](02-bands.md): band l has 2l+1 of them, so bands 0 to 3 hold 16.', 5)!.rest, 'band l has 2l+1 of them, so bands 0 to 3 hold 16.', 'the words after the link, without its colon');
  assert.equal(parseIndexLine('- [ ]x no space', 2), null);
  assert.equal(parseIndexLine('1. [ ] numbered', 2), null);
  assert.equal(parseIndexLine('- [ ] [x](bad%zz.md)', 1)!.target, '');
  assert.equal(heading('---\ntitle: x\n---\n\n#  Spaced  \n# Second'), 'Spaced');
  assert.equal(heading('#No space\n## Two'), '');
});

// ---- a lesson's levels ----
const outlineAt = (files: Record<string, string>) => { const f = treeOf(files); return buildOutline(f.tree, f.read); };

test('level 1: a topic with its aim and no index.md is at its aim: no problem, its title from the aim, what it rests on read', () => {
  const view = outlineAt(lessonAt('aim')), t = view.topics[0]!;
  assert.deepEqual(view.problems, [], 'a goal.md and no index.md is no problem');
  assert.deepEqual([t.path, t.title, t.goal, t.index, t.outline, t.written, t.mark, t.line], [AT, 'Spherical Harmonics', `${AT}/goal.md`, '', false, true, 'learning', 1]);
  assert.deepEqual(t.chapters, []);
  assert.deepEqual(t.files, [], 'the aim is no other file of the topic');
  assert.deepEqual(t.restsOn, [
    { name: 'Vectors and unit directions', words: 'taken as known.', topic: '', missing: false },
    { name: 'Orthonormal bases', words: 'no lesson yet; the one fact needed is taught here.', topic: '', missing: true },
  ]);
  const bare = outlineAt({ 'learn/index.md': '- [ ] [T](t/index.md)', 'learn/t/notes.md': 'x' });
  assert.ok(bare.problems.some((p) => p.words === 'learn/t/index.md: topic has no index.md'), 'a folder with neither doc is still said');
  const empty = outlineAt({ 'learn/index.md': '- [ ] [T](t/index.md)', 'learn/t/goal.md': ' \n' });
  assert.equal(empty.topics[0]!.goal, '', 'an empty goal.md is no aim');
});

test('what an aim rests on: a link to a topic of the library, a name with no lesson yet, what is taken as known', () => {
  assert.deepEqual(restsOnOf(AIM).map((r) => [r.name, r.missing, r.target]), [['Vectors and unit directions', false, ''], ['Orthonormal bases', true, '']]);
  const aim = '# Environment lighting\n\n## Aim\nx\n\n## Rests on\n- [Spherical Harmonics](../spherical-harmonics/goal.md): its bands and\n  what a low band keeps.\n' +
    '- [[fourier-series/goal|Fourier series]]: only as a picture.\n- [Gone](../gone/goal.md): no lesson yet; taken as known.\n* Radiometry: no lesson yet.\n\n```\n- not: a line of the list\n```\n\n## Sources\n- [[x]]\n';
  assert.deepEqual(restsOnOf(aim).map((r) => [r.name, r.words, r.target, r.wiki, r.missing]), [
    ['Spherical Harmonics', 'its bands and what a low band keeps.', '../spherical-harmonics/goal.md', false, false],
    ['Fourier series', 'only as a picture.', 'fourier-series/goal', true, false],
    ['Gone', 'no lesson yet; taken as known.', '../gone/goal.md', false, true],
    ['Radiometry', 'no lesson yet.', '', false, true],
  ]);
  const view = outlineAt({ ...lessonAt('outline'), 'learn/index.md': '- [ ] [Spherical Harmonics](spherical-harmonics/index.md)\n- [ ] [Environment lighting](environment-lighting/index.md)\n- [ ] [Fourier series](fourier-series/index.md)\n',
    'learn/environment-lighting/goal.md': aim, 'learn/fourier-series/goal.md': '# Fourier series\n' });
  assert.deepEqual(view.topics[1]!.restsOn.map((r) => [r.name, r.topic]), [['Spherical Harmonics', AT], ['Fourier series', 'learn/fourier-series'], ['Gone', ''], ['Radiometry', '']],
    'a link leads to its topic only when that folder is there');
});

test('level 2: the outline plans every chapter: its short title, its sentence, no file; an empty index.md is no outline', () => {
  const view = outlineAt(lessonAt('outline')), t = view.topics[0]!;
  assert.deepEqual(view.problems, []);
  assert.deepEqual([t.index, t.outline, t.title], [`${AT}/index.md`, true, 'Spherical Harmonics']);
  assert.deepEqual(t.chapters.map((c) => [c.n, c.title, c.written, c.level, c.points]), [
    [1, 'Sum of basis functions', false, 'planned', 0], [2, 'Bands', false, 'planned', 0], [3, 'Orthonormal', false, 'planned', 0],
    [4, 'Cutting at a low band', false, 'planned', 0], [5, 'Colour of a Gaussian', false, 'planned', 0],
  ]);
  assert.equal(t.chapters[1]!.statement, 'band l has 2l+1 of them, so bands 0 to 3 hold 16.');
  assert.equal(t.chapters[4]!.statement, 'a Gaussian\'s colour is that sum at the view direction, plus 0.5, clamped at 0.');
  const clicked = outlineAt({ ...lessonAt('aim'), [`${AT}/index.md`]: '' });
  assert.deepEqual([clicked.topics[0]!.index, clicked.topics[0]!.outline, clicked.problems], [`${AT}/index.md`, false, []], 'Obsidian made the file at a click: still no outline');
});

test('level 3: a chapter at its points: its level, its points and that each names its source; an empty chapter file is still planned', () => {
  const view = outlineAt(lessonAt('points')), t = view.topics[0]!;
  assert.deepEqual(view.problems, []);
  assert.deepEqual(t.chapters.map((c) => [c.n, c.written, c.level, c.points, c.sourced]), [[1, true, 'points', 3, 3], [2, true, 'points', 4, 4], [3, true, 'points', 3, 3], [4, true, 'points', 3, 3], [5, true, 'points', 3, 3]]);
  assert.equal(t.chapters[1]!.title, 'Bands');
  assert.deepEqual(chapterFacts(BANDS_POINTS), { level: 'points', points: 4, sourced: 4 });
  assert.deepEqual(chapterFacts(BANDS_POINTS.replace('From: [[3D Gaussian Splatting#Color of a Gaussian]] ($L = 3$); worked here: 3 × 16 = 48', 'It says so.')), { level: 'points', points: 4, sourced: 3 }, 'a point whose first line is no source line');
  assert.deepEqual(chapterFacts('# T\n\n## One\n\nFrom: [[a]]\n\n```\n## not a point\nFrom: nothing\n```\n\n## Two\n'), { level: 'text', points: 2, sourced: 1 }, 'no level line reads as text; code holds no point');
  assert.deepEqual(chapterFacts('---\r\nlevel: points\r\n---\r\n## One\r\nFrom: [[a]]\r\n'), { level: 'points', points: 1, sourced: 1 });
  const some = { ...lessonAt('outline'), [`${AT}/02-bands.md`]: BANDS_POINTS, [`${AT}/03-orthonormal.md`]: '', [`${AT}/04-band-limit.md`]: '\n  \n' };
  const part = outlineAt(some).topics[0]!;
  assert.deepEqual(part.chapters.map((c) => [c.n, c.written, c.level, c.title]), [[1, false, 'planned', 'Sum of basis functions'], [2, true, 'points', 'Bands'], [3, false, 'planned', 'Orthonormal'], [4, false, 'planned', 'Cutting at a low band'], [5, false, 'planned', 'Colour of a Gaussian']]);
  assert.deepEqual(outlineAt(some).problems, [], 'an empty file is no problem');
});

test('level 4 and an answer: the same chapter at its text keeps its points and sources; the answer\'s heading is no point', () => {
  const text = outlineAt(lessonAt('text')).topics[0]!.chapters[1]!;
  assert.deepEqual([text.level, text.points, text.sourced, text.title, text.statement], ['text', 4, 4, 'Bands', 'band l has 2l+1 of them, so bands 0 to 3 hold 16.']);
  assert.deepEqual(chapterFacts(BANDS_TEXT), { level: 'text', points: 4, sourced: 4 });
  assert.deepEqual(chapterFacts(BANDS_ANSWERED), { level: 'text', points: 4, sourced: 4 }, 'the answer stands after the point\'s source line');
  assert.deepEqual(outlineAt(lessonAt('answer')).topics[0]!.chapters.map((c) => c.level), ['points', 'text', 'points', 'points', 'points']);
});
