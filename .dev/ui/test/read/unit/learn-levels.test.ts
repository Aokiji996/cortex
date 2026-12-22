// Where a lesson stands (src/read/learn-levels.ts), on the topic Spherical Harmonics at its moments (test/read/lesson.ts):
// what the tab asked and the worktrees make of an asking; every word of a topic's strip; its next level with its
// button, its key, its line's parts, or why the button is off; a chapter's words in its row and its head with Write
// this chapter; what the tab asked that shows by itself; what the topic rests on; the check, the sources and the
// tree's count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_POINTS, ALL_WRITTEN, ASK_IN_REVIEW, askSentWords, chapterStand, checkWords, docOf, docWords, itemOf, levelAsks, MAKE_LESSONS, nextLevel, NO_CHECK, NO_COORDINATOR, restsOn,
  reviewHref, shownAsks, sourceWords, strip, topicCount, topicLevel, topicWords, topicWorktrees, worktreeHref, type Control, type Lessons, type LevelAsk,
} from '../../../src/read/learn-levels.ts';
import { buildOutline, learnEntries, type LearnTopic } from '../../../src/read/learn-outline.ts';
import type { Item } from '../../../src/types.ts';
import { AT, BANDS_TEXT, CHAPTERS, lessonAt, treeOf, type Moment } from '../lesson.ts';

const T = '2026-12-08T10:00:00Z', NOW = Date.parse('2026-12-08T12:00:00Z');
const SH = 'spherical-harmonics', WT = `learn-${SH}`;
const lessons = (more: Partial<Lessons> = {}): Lessons => ({ project: 'library', items: [], asks: [], coordinator: { terminal: 'term-1' }, ...more });
/** An item of a worktree: `path` from the learn folder's topic (`goal.md`, `02-bands.md`). */
const item = (path: string, state: Item['state'], more: Partial<Item> = {}): Item =>
  ({ project: 'library', worktree: WT, item: `${WT}:openspec/${AT}/${path}`, kind: 'markdown', state, by: 'cc', base: '', at: T, hash: 'h1', comments: null, ...more });
const asked = (key: string): LevelAsk => ({ key, title: '', state: 'asked', by: '', worktree: '' });
const taken = (key: string): LevelAsk => ({ key, title: '', state: 'taken', by: 'cx', worktree: WT });
const outline = (files: Record<string, string>) => { const f = treeOf(files); return buildOutline(f.tree, f.read); };
const topic = (m: Moment | Record<string, string>): LearnTopic => outline(typeof m === 'string' ? lessonAt(m) : m).topics[0]!;
const words = (l: Lessons, t: LearnTopic) => strip(l, t, NOW).map((s) => `${s.n} ${s.name} ${s.words}`);
const button = (c: Control | null) => (c?.kind === 'ask' ? { label: c.label, key: c.ask.key, on: c.on, why: c.why } : null);
/** The topic with only some of its chapters merged. */
const some = (...names: string[]): Record<string, string> => ({ ...lessonAt('outline'), ...Object.fromEntries(names.map((n) => [`${AT}/${n}`, CHAPTERS[n]!])) });

test('what the tab asked is Asked for, and Being written while a worktree of its topic is there', () => {
  const tab = { [`lesson:${SH}/index.md`]: { title: 'Outline of Spherical Harmonics', at: 1 }, 'lesson:rl/policy/03-a.md': { title: 'Text', at: 2 }, 'paper:ABCD1234': { title: 'no lesson', at: 3 } };
  assert.deepEqual(levelAsks(tab, []), [
    { key: `${SH}/index.md`, title: 'Outline of Spherical Harmonics', state: 'asked', by: '', worktree: '' },
    { key: 'rl/policy/03-a.md', title: 'Text', state: 'asked', by: '', worktree: '' },
  ]);
  const worktrees = [{ name: `${WT}-02`, holder: { client: 'cx', terminal: 't', gen: 1, since: T } }, { name: 'learn-policy', holder: null }, { name: 'read-spherical-harmonics', holder: null }];
  assert.deepEqual(levelAsks(tab, worktrees).map((a) => [a.state, a.by, a.worktree]), [['taken', 'cx', `${WT}-02`], ['taken', '', 'learn-policy']], 'a sub-topic\'s worktree is named after its folder');
  assert.deepEqual(topicWorktrees(SH, [{ name: WT }, { name: `${WT}-02` }, { name: `${WT}-old` }, { name: `${WT}x` }]).map((w) => w.name), [WT, `${WT}-02`]);
  assert.deepEqual(topicWorktrees('', [{ name: 'learn-' }]), []);
  assert.equal(worktreeHref(WT), `#/p/library/w/${WT}`);
});

test('a doc of a lesson: merged, in review or sent back in its worktree, asked for or being written', () => {
  const t = topic('aim');
  const at = (l: Lessons, there = true) => docOf(l, t.goal || `${AT}/goal.md`, there, `${SH}/goal.md`);
  assert.equal(docWords(at(lessons())), 'Merged');
  assert.equal(docWords(at(lessons(), false)), 'not asked');
  assert.equal(docWords(at(lessons({ asks: [asked(`${SH}/goal.md`)] }), false)), 'Asked for');
  assert.equal(docWords(at(lessons({ asks: [taken(`${SH}/goal.md`)] }), false)), 'Being written, by cx');
  assert.equal(docWords(at(lessons({ items: [item('goal.md', 'needs_review')], asks: [taken(`${SH}/goal.md`)] }), false)), 'In review', 'an item in review wins over what was asked');
  assert.equal(docWords(at(lessons({ items: [item('goal.md', 'commented')] }))), 'Sent back');
  assert.equal(docWords(at(lessons({ items: [item('goal.md', 'approved', { held: true })] }))), 'Approved · not sent yet');
  assert.equal(docWords(at(lessons({ items: [item('goal.md', 'approved')] }))), 'Approved · not merged yet');
  const two = [item('goal.md', 'approved'), { ...item('goal.md', 'needs_review'), worktree: `${WT}-cx`, item: `${WT}-cx:openspec/${AT}/goal.md` }];
  assert.equal(itemOf(lessons({ items: two }), `${AT}/goal.md`)?.worktree, `${WT}-cx`, 'of two worktrees, the one that waits for master');
  assert.equal(itemOf(lessons({ items: [{ ...item('goal.md', 'needs_review'), worktree: '', item: `:openspec/${AT}/goal.md` }] }), `${AT}/goal.md`), undefined, 'the merged docs hold no item');
  assert.equal(reviewHref('library', two[1]!.item), `#/p/library/i/${encodeURIComponent(two[1]!.item)}`);
});

test('the strip: the aim and the outline as their docs stand, the points and the text counted over the chapters', () => {
  assert.deepEqual(words(lessons(), topic('aim')), ['1 Aim Merged', '2 Outline not asked', '3 Points not asked', '4 Text not asked']);
  assert.deepEqual(words(lessons({ asks: [asked(`${SH}/index.md`)] }), topic('aim'))[1], '2 Outline Asked for');
  const inReview = strip(lessons({ items: [item('index.md', 'needs_review', { check: { by: 'cx', at: T } })] }), topic('aim'), NOW)[1]!;
  assert.deepEqual([inReview.words, inReview.href, inReview.title], ['In review', reviewHref('library', `${WT}:openspec/${AT}/index.md`), 'Checked by cx · 2 h ago']);
  assert.equal(strip(lessons({ items: [item('index.md', 'needs_review', { check: null })] }), topic('aim'), NOW)[1]!.title, NO_CHECK);
  assert.deepEqual(words(lessons(), topic('outline')), ['1 Aim Merged', '2 Outline Merged', '3 Points not asked', '4 Text not asked']);
  assert.equal(words(lessons({ asks: [asked(`${SH}/index.md#points`)] }), topic('outline'))[2], '3 Points Asked for');
  assert.equal(words(lessons({ asks: [taken(`${SH}/index.md#points`)] }), topic(some('01-sum-of-basis-functions.md')))[2], '3 Points Being written', 'while its files come one by one');
  const two = topic(some('01-sum-of-basis-functions.md', '02-bands.md'));
  assert.equal(words(lessons(), two)[2], '3 Points 2 of 5 approved', 'a chapter of the main checkout is merged, so approved');
  assert.equal(words(lessons({ items: [item('03-orthonormal.md', 'needs_review'), item('04-band-limit.md', 'needs_review')] }), two)[2], '3 Points 2 of 5 in review', 'what waits for master is said first');
  assert.equal(words(lessons({ items: [item('03-orthonormal.md', 'commented')] }), two)[2], '3 Points 1 of 5 sent back');
  assert.equal(words(lessons(), topic('points'))[2], '3 Points Approved');
  assert.equal(words(lessons(), topic('points'))[3], '4 Text not asked');
  assert.equal(words(lessons({ asks: [asked(`${SH}/02-bands.md`)] }), topic('points'))[3], '4 Text Asked for');
  assert.equal(words(lessons({ asks: [taken(`${SH}/02-bands.md`)] }), topic('points'))[3], '4 Text Being written');
  assert.equal(words(lessons(), topic('text'))[3], '4 Text 1 of 5 written');
  assert.deepEqual(strip(lessons(), topic('text'), NOW).map((s) => s.state), ['written', 'written', 'approved', 'some']);
});

test('the next level: its button, on under a merged level and with a coordinator, else why it is off', () => {
  const named = topic({ 'learn/index.md': '- [ ] [Fourier series](fourier-series/index.md)\n' });
  assert.deepEqual(button(nextLevel(lessons(), named).control), { label: 'Next level: the aim', key: 'fourier-series/goal.md', on: true, why: '' });
  assert.deepEqual(button(nextLevel(lessons(), topic('aim')).control), { label: 'Next level: the outline', key: `${SH}/index.md`, on: true, why: '' });
  assert.deepEqual(button(nextLevel(lessons(), topic('outline')).control), { label: 'Next level: every chapter\'s points', key: `${SH}/index.md#points`, on: true, why: '' });
  assert.equal(button(nextLevel(lessons(), topic(some('02-bands.md'))).control)!.label, 'Next level: points of 4 more chapters');
  assert.equal(button(nextLevel(lessons(), topic(some('01-sum-of-basis-functions.md', '02-bands.md', '03-orthonormal.md', '04-band-limit.md'))).control)!.label, 'Next level: points of 1 more chapter');
  assert.deepEqual(nextLevel(lessons(), topic('points')), { control: null, words: ALL_POINTS });
  const all = Object.fromEntries(Object.entries(lessonAt('points')).map(([p, text]) => [p, /\/\d\d-/.test(p) ? text.replace('level: points', 'level: text') : text]));
  assert.deepEqual(nextLevel(lessons(), topic(all)), { control: null, words: ALL_WRITTEN });
  // why it is off
  const off = (l: Lessons, t: LearnTopic) => { const c = nextLevel(l, t).control; return c?.kind === 'ask' ? [c.on, c.why, c.review] : null; };
  assert.deepEqual(off(lessons({ project: '' }), topic('aim')), [false, MAKE_LESSONS, '']);
  assert.deepEqual(off(lessons({ coordinator: { terminal: '' } }), topic('aim')), [false, NO_COORDINATOR, '']);
  assert.deepEqual(off(lessons({ coordinator: null }), topic('aim')), [true, '', ''], 'before the coordinator is read the hub is the one to refuse');
  assert.deepEqual(off(lessons({ items: null }), topic('aim')), [false, '', ''], 'while the items are still read');
  assert.deepEqual(off(lessons({ asks: null }), topic('aim')), [false, '', '']);
  const waits = lessons({ items: [item('goal.md', 'needs_review')] });
  assert.deepEqual(off(waits, topic('aim')), [false, 'The aim waits for your review: approve it first.', reviewHref('library', `${WT}:openspec/${AT}/goal.md`)], 'a change of the aim waits in its worktree');
  assert.equal(off(lessons({ items: [item('goal.md', 'commented')] }), topic('aim'))![1], 'The aim was sent back with your comments: it comes to you again first.');
  assert.equal(off(lessons({ items: [item('index.md', 'needs_review')] }), topic('outline'))![1], 'The outline waits for your review: approve it first.');
  // what the tab asked stands in the button's place
  const open = nextLevel(lessons({ asks: [asked(`${SH}/index.md`)] }), topic('aim')).control!;
  assert.deepEqual(open.kind === 'open' && [open.words, open.on, open.notes], ['Asked for', true, ['Asked from this tab: the coordinator starts its reader.']]);
  const none = nextLevel(lessons({ asks: [asked(`${SH}/index.md`)], coordinator: { terminal: '' } }), topic('aim')).control!;
  assert.deepEqual(none.kind === 'open' && [none.on, none.notes.at(-1)], [false, NO_COORDINATOR], 'no coordinator: it cannot be asked again');
  const being = nextLevel(lessons({ asks: [taken(`${SH}/index.md#points`)] }), topic('outline')).control!;
  assert.deepEqual(being.kind === 'open' && [being.words, being.request.worktree, being.notes], ['Being written, by cx', WT, []]);
  const line = nextLevel(lessons(), topic('outline')).control!;
  assert.deepEqual([line.ask.topic, line.ask.level], [SH, 'the points of every chapter that has none yet']);
});

test('a chapter: its words in its row and its head, and Write this chapter', () => {
  const t = topic(some('02-bands.md')), bands = t.chapters[1]!, planned = t.chapters[2]!;
  const stand = (l: Lessons, c = bands, tt = t) => { const s = chapterStand(l, tt, c); return [s.caption, s.head, s.doc.state, button(s.write)?.on ?? (s.write ? s.write.kind : null)]; };
  assert.deepEqual(stand(lessons()), ['Points', 'Points', 'written', true]);
  assert.deepEqual(stand(lessons(), planned), ['No points yet', 'No points yet', 'none', null]);
  assert.deepEqual(stand(lessons({ items: [item('03-orthonormal.md', 'needs_review')] }), planned), ['Points · In review', 'Points · In review', 'review', null], 'its points wait in the worktree');
  assert.deepEqual(stand(lessons({ items: [item('03-orthonormal.md', 'commented')] }), planned), ['Points · Sent back', 'Points · Sent back', 'sent_back', null]);
  assert.deepEqual(stand(lessons({ asks: [asked(`${SH}/02-bands.md`)] })), ['Asked for', 'Points', 'written', 'open']);
  assert.deepEqual(stand(lessons({ asks: [taken(`${SH}/02-bands.md`)] })), ['Being written', 'Points', 'written', 'open']);
  assert.deepEqual(stand(lessons({ items: [item('02-bands.md', 'needs_review')] })), ['Points · In review', 'Points · In review', 'review', false], 'a change of it waits: its text is asked once that is decided');
  assert.equal(button(chapterStand(lessons({ items: [item('02-bands.md', 'needs_review')] }), t, bands).write)!.why, 'Its points wait for your review: approve them first.');
  assert.deepEqual(stand(lessons({ items: [item('02-bands.md', 'approved', { held: true })] })), ['Points', 'Points · Approved · not sent yet', 'held', true]);
  assert.deepEqual(button(chapterStand(lessons(), t, bands).write), { label: 'Write this chapter', key: `${SH}/02-bands.md`, on: true, why: '' });
  assert.equal(chapterStand(lessons(), t, bands).write!.ask.level, 'the text of the chapter 02-bands.md');
  assert.equal(button(chapterStand(lessons({ coordinator: { terminal: '' } }), t, bands).write)!.why, NO_COORDINATOR);
  const text = topic('text');
  assert.deepEqual(stand(lessons(), text.chapters[1]!, text), ['Text', 'Text', 'written', null], 'a chapter at its text has nothing left to ask');
});

test('what the tab asked shows by itself once its doc is merged or waits in review', () => {
  const topics = (m: Moment | Record<string, string>) => { const out = new Map<string, LearnTopic>(); for (const [p, e] of learnEntries(outline(typeof m === 'string' ? lessonAt(m) : m))) if (!e.chapter) out.set(p, e.topic); return out; };
  const all = [asked(`${SH}/goal.md`), asked(`${SH}/index.md`), asked(`${SH}/index.md#points`), asked(`${SH}/02-bands.md`), asked('fourier-series/goal.md')];
  assert.deepEqual(shownAsks(lessons({ asks: all }), topics('aim')), [`${SH}/goal.md`]);
  assert.deepEqual(shownAsks(lessons({ asks: all }), topics('outline')), [`${SH}/goal.md`, `${SH}/index.md`]);
  assert.deepEqual(shownAsks(lessons({ asks: all, items: [item('index.md', 'needs_review')] }), topics('aim')), [`${SH}/goal.md`, `${SH}/index.md`], 'in review in its worktree');
  assert.deepEqual(shownAsks(lessons({ asks: all }), topics(some('02-bands.md'))), [`${SH}/goal.md`, `${SH}/index.md`], 'the points: not while a chapter has none');
  assert.deepEqual(shownAsks(lessons({ asks: all }), topics('points')), [`${SH}/goal.md`, `${SH}/index.md`, `${SH}/index.md#points`]);
  assert.deepEqual(shownAsks(lessons({ asks: all }), topics('text')), [`${SH}/goal.md`, `${SH}/index.md`, `${SH}/index.md#points`, `${SH}/02-bands.md`]);
  assert.deepEqual(shownAsks(lessons({ asks: [asked(`${SH}/02-bands.md`)], items: [item('02-bands.md', 'needs_review')] }), topics('points')), [`${SH}/02-bands.md`], 'its text waits in review');
  assert.deepEqual(shownAsks(lessons({ asks: null }), topics('text')), []);
});

test('what a topic rests on; the check, the sources and the tree\'s count', () => {
  const view = outline(lessonAt('aim')), t = view.topics[0]!, topics = new Map([[t.path, t]]);
  const rests = restsOn(lessons(), t, topics);
  assert.deepEqual(rests.map((r) => [r.name, r.topic, r.words]), [['Orthonormal bases', '', 'no lesson yet']], 'what is taken as known is no topic');
  assert.deepEqual(button(rests[0]!.next), { label: 'Next level: the aim', key: 'orthonormal-bases/goal.md', on: true, why: '' });
  assert.deepEqual([rests[0]!.next!.ask.topic, rests[0]!.next!.ask.level], ['orthonormal-bases', 'the aim (Orthonormal bases)']);
  assert.equal(checkWords(undefined), '');
  assert.equal(checkWords({ check: null }), NO_CHECK);
  assert.equal(checkWords({ check: { by: 'cx', at: T } }, NOW), 'Checked by cx · 2 h ago');
  assert.deepEqual(sourceWords({ points: 4, sourced: 4 }), { words: '4 points, each with its source', warn: '' });
  assert.deepEqual(sourceWords({ points: 1, sourced: 1 }), { words: '1 point, with its source', warn: '' });
  assert.deepEqual(sourceWords({ points: 4, sourced: 2 }), { words: '4 points', warn: '2 points name no source' });
  assert.deepEqual(sourceWords({ points: 0, sourced: 0 }), { words: '', warn: '' });
  assert.deepEqual(['aim', 'outline', 'points', 'text'].map((m) => [topicLevel(topic(m as Moment)), topicCount(topic(m as Moment)), topicWords(topic(m as Moment))]),
    [['aim', 'aim', 'at its aim'], ['outline', 'outline · 5', 'at its outline'], ['points', '5', 'being learnt'], ['points', '5 · 1 text', 'being learnt']]);
  assert.equal(topicCount(topic(some('02-bands.md'))), 'points · 1 of 5');
  assert.equal(BANDS_TEXT.includes('level: text'), true);
  assert.equal(askSentWords(1), '1 question sent to the coordinator · its answer comes back as a change of this chapter');
  assert.equal(askSentWords(3), '3 questions sent to the coordinator · their answers come back as changes of this chapter');
  assert.equal(ASK_IN_REVIEW, 'This chapter waits in review: ask there, with a comment on the line.');
});
