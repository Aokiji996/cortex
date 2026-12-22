// Where a lesson stands, level by level, worked out from the outline (read/learn-outline.ts), the library project's
// items and worktrees, and what this tab asked the coordinator for: a topic's strip of four levels, its next level with
// its button, its key and its title or why the button is off, a chapter's words in its row and its head with Write
// this chapter, what a topic rests on, the tree's count, the check and the sources of a chapter. No DOM and no
// network: every row of the design's tables is unit-tested (test/read/unit/learn-levels.test.ts).
//
// A topic goes through four levels, each written only when master asks for it, by one line to the project's
// coordinator (read/learn-data.ts) or in the coordinator's session:
//
// | Level | Doc | Asked by |
// |---|---|---|
// | 1 aim | `<topic>/goal.md` | Next level: the aim, on a name that has no lesson yet |
// | 2 outline | `<topic>/index.md` | Next level: the outline |
// | 3 points | every chapter of the outline, `level: points` | Next level: every chapter's points |
// | 4 text | one chapter, `level: text` | Write this chapter, on that chapter |
//
// What the page knows of an asking. The hub carries the line and keeps none, so the tab remembers what it asked
// (read/asked.ts): that is "Asked for". A level is written in a worktree of its topic (`learn-<topic>`, a large piece in
// `learn-<topic>-<nn>`): while one is there, what the tab asked of that topic is "Being written". A level asked in the
// coordinator's session, or from another tab, shows once its doc waits in review. A doc of the main checkout is
// merged, so approved; one that waits in a worktree is In review or Sent back from its item there. An approval starts
// nothing, and nothing here tests or places master: no score, no date, nothing due.
import { docPathOf } from '../names.ts';
import { formatRoute } from '../route.ts';
import { ago, plural } from '../text.ts';
import type { Item, Worktree } from '../types.ts';
import type { Asked } from './asked.ts';
import { START_COORDINATOR } from './coordinator.ts';
import { LIBRARY, worktreeName } from './data.ts';
import { aimRequest, askedKey, chapterRequest, fromLearn, outlineRequest, pointsRequest, topicFolder, type LearnRequest } from './learn-data.ts';
import { LEARN_ROOT, type LearnChapter, type LearnTopic } from './learn-outline.ts';
import type { Coordinator } from './types.ts';

/** An asking of this tab as the page shows it: `asked` while no worktree of its topic is there, `taken` once one is
 *  (`by`: the type of the agent that holds it, `worktree`: its name). */
export interface LevelAsk { key: string; title: string; state: 'asked' | 'taken'; by: string; worktree: string }

/** What the page knows of the library project when it works out a lesson. */
export interface Lessons {
  /** The project's id; '' while the hub lists none. */
  project: string;
  /** Its items (those of its worktrees); null until they are read. */
  items: readonly Item[] | null;
  /** What this tab asked the coordinator for and has not seen done; null until the worktrees are read. */
  asks: readonly LevelAsk[] | null;
  /** The project's coordinator; null until it is read. */
  coordinator: Pick<Coordinator, 'terminal'> | null;
}

export const MAKE_LESSONS = 'The hub lists no project `library`: a level cannot be asked.';
export const NO_COORDINATOR = `No coordinator is named: a level cannot be asked from the page until one is. ${START_COORDINATOR}`;
export const ASK_IN_REVIEW = 'This chapter waits in review: ask there, with a comment on the line.';
export const NO_TOPIC = 'No topic yet. Name one in the coordinator\'s session, such as: Spherical Harmonics, from my math chapter 3D Gaussian Splatting.';
export const NO_CHECK = 'No second agent checked this version';

/** The worktrees a topic's levels are written in: `learn-<topic>`, and `learn-<topic>-<nn>` for a large piece. `topic`:
 *  its path from the learn folder; the worktree is named after its folder. */
export function topicWorktrees<T extends Pick<Worktree, 'name'>>(topic: string, worktrees: readonly T[]): T[] {
  const base = `learn-${worktreeName(topic.split('/').at(-1) ?? '')}`;
  return base === 'learn-' ? [] : worktrees.filter((w) => w.name === base || (w.name.startsWith(base + '-') && /^\d+$/.test(w.name.slice(base.length + 1))));
}

/** The topic an asking's key belongs to: its path without the doc it names. */
const topicOfKey = (key: string): string => key.replace(/#.*$/, '').split('/').slice(0, -1).join('/');

/** What the tab asked for, as the page shows it: each of its `lesson:` keys, `taken` while a worktree of its topic is
 *  there. */
export function levelAsks(asked: Readonly<Record<string, Asked>>, worktrees: readonly Pick<Worktree, 'name' | 'holder'>[]): LevelAsk[] {
  const out: LevelAsk[] = [], head = askedKey('');
  for (const [k, a] of Object.entries(asked)) {
    if (!k.startsWith(head)) continue;
    const key = k.slice(head.length), at = topicWorktrees(topicOfKey(key), worktrees)[0];
    out.push({ key, title: a.title, state: at ? 'taken' : 'asked', by: at?.holder?.client ?? '', worktree: at?.name ?? '' });
  }
  return out;
}

/** The askings of the tab that show by themselves now, by their keys: an aim or an outline that is merged or waits in a
 *  worktree, the points once every chapter of the outline has its file or its item, a chapter's text once the chapter
 *  is at its text or a change of it waits. `topics`: every topic of the outline by its path. */
export function shownAsks(l: Lessons, topics: ReadonlyMap<string, LearnTopic>): string[] {
  const out: string[] = [];
  for (const a of l.asks ?? []) {
    const points = a.key.endsWith('#points'), file = a.key.replace(/#.*$/, ''), path = `${LEARN_ROOT}/${file}`;
    const topic = topics.get(`${LEARN_ROOT}/${topicOfKey(a.key)}`), name = file.split('/').at(-1);
    const open = (p: string) => { const i = itemOf(l, p); return !!i && (i.state === 'needs_review' || i.state === 'commented'); };
    const shown = points ? !!topic && topic.chapters.length > 0 && topic.chapters.every((c) => c.written || open(c.path))
      : name === 'goal.md' ? !!topic?.goal || open(path)
      : name === 'index.md' ? !!topic?.outline || open(path)
      : open(path) || !!topic?.chapters.some((c) => c.path === path && c.written && c.level === 'text');
    if (shown) out.push(a.key);
  }
  return out;
}

// ---- a doc of a lesson: its item, its asking, where it stands ----
/** Where a doc stands. `none`: not there and not asked; `written`: its file is merged in the project's main checkout
 *  and no worktree holds a change of it; `held`, `approved`: a change of it in a worktree is approved and not merged yet. */
export type DocState = 'none' | 'asked' | 'writing' | 'review' | 'sent_back' | 'held' | 'approved' | 'written';

export interface Doc { state: DocState; item?: Item; request?: LevelAsk }

/** The item of a place of the learn folder in a worktree of the library project (`path` from the `openspec` folder):
 *  the one that waits for master before any other. */
export function itemOf(l: Lessons, path: string): Item | undefined {
  if (!path) return undefined;
  const all = (l.items ?? []).filter((i) => i.worktree !== '' && docPathOf(i.item) === path);
  return all.find((i) => i.state === 'needs_review') ?? all.find((i) => i.state === 'commented') ?? all[0];
}
/** What this tab asked for by a key, while it is not seen done. */
export const requestOf = (l: Lessons, key: string): LevelAsk | undefined => l.asks?.find((r) => r.key === key);

/** Where a doc stands: in review or sent back from its item in a worktree; else asked for or being written from what
 *  the tab asked; else approved in its worktree (held until master's Send, or sent) and not merged yet; else merged;
 *  else nothing. `path`: its place whether or not the file is merged yet; `there`: it is merged. */
export function docOf(l: Lessons, path: string, there: boolean, key: string): Doc {
  const item = itemOf(l, path), request = key ? requestOf(l, key) : undefined;
  const more = { ...(item ? { item } : {}), ...(request ? { request } : {}) };
  if (item?.state === 'needs_review') return { state: 'review', ...more };
  if (item?.state === 'commented') return { state: 'sent_back', ...more };
  if (request) return { state: request.state === 'asked' ? 'asked' : 'writing', ...more };
  if (item?.state === 'approved') return { state: item.held ? 'held' : 'approved', ...more };
  return { state: there ? 'written' : 'none', ...more };
}

const STATE_WORDS: Record<DocState, string> = {
  none: 'not asked', asked: 'Asked for', writing: 'Being written', review: 'In review', sent_back: 'Sent back',
  held: 'Approved · not sent yet', approved: 'Approved · not merged yet', written: 'Merged',
};

/** An asking's words: "Asked for", or "Being written, by cc" (the type of the agent that holds its topic's worktree). */
export const requestWords = (r: Pick<LevelAsk, 'state' | 'by'>): string =>
  (r.state === 'asked' ? STATE_WORDS.asked : `${STATE_WORDS.writing}${r.by ? `, by ${r.by}` : ''}`);

/** A doc's state in words. */
export const docWords = (d: Doc): string => (d.state === 'writing' && d.request ? requestWords(d.request) : STATE_WORDS[d.state]);

/** The review of an item of the library project. */
export const reviewHref = (project: string, item: string): string => formatRoute({ view: 'item', project, item });
/** A worktree of the library project. */
export const worktreeHref = (worktree: string): string => formatRoute({ view: 'worktree', project: LIBRARY, worktree });

/** Whether a second agent checked the doc as it is now: "Checked by c-spherical-harmonics · 2 h ago", or that none did;
 *  '' for a doc that is no item. */
export function checkWords(item: Pick<Item, 'check'> | undefined, now: number = Date.now()): string {
  if (!item || item.check === undefined) return '';
  return item.check ? `Checked by ${item.check.by} · ${ago(item.check.at, now)}` : NO_CHECK;
}

// ---- a topic's level ----
/** The lowest level a topic has: only named (a line of an index, or a folder with neither doc), at its aim, at its
 *  outline (no chapter has a file), at its points (some chapter has), or at its text (every chapter is written out). */
export type TopicLevel = 'named' | 'aim' | 'outline' | 'points' | 'text';

export function topicLevel(t: LearnTopic): TopicLevel {
  if (!t.outline) return t.goal ? 'aim' : 'named';
  const written = t.chapters.filter((c) => c.written);
  if (!written.length) return 'outline';
  return written.length === t.chapters.length && written.every((c) => c.level === 'text') ? 'text' : 'points';
}

/** A topic where another topic's "Rests on" names it: "learnt", "being learnt", "at its outline", "at its aim". */
export function topicWords(t: LearnTopic): string {
  if (t.mark === 'learnt') return 'learnt';
  const level = topicLevel(t);
  return level === 'named' ? 'no aim yet' : level === 'aim' ? 'at its aim' : level === 'outline' ? 'at its outline' : 'being learnt';
}

/** What the tree says beside a topic: "no aim yet", "aim", "outline · 5", "points · 3 of 5", "5 · 2 text · 1 learnt". */
export function topicCount(t: LearnTopic): string {
  const n = t.chapters.length, have = t.chapters.filter((c) => c.written).length;
  const text = t.chapters.filter((c) => c.written && c.level === 'text').length, learnt = t.chapters.filter((c) => c.mark === 'learnt').length;
  const level = topicLevel(t);
  const head = level === 'named' ? 'no aim yet' : level === 'aim' ? 'aim' : level === 'outline' ? `outline · ${n}` : have < n ? `points · ${have} of ${n}` : `${n}`;
  return [head, level !== 'named' && level !== 'aim' && text ? `${text} text` : '', learnt ? `${learnt} learnt` : ''].filter(Boolean).join(' · ');
}

// ---- an asking's control: the button, or the asking while it is open ----
/** The doc above what is asked, and how it is named in the words: "The aim", "of the aim"; a chapter's points are plural. */
interface Above { doc: Doc; the: string; of: string; many?: true }

/** A button that asks for a level, or the request while it is open.
 *  - `ask`: the button with its words (`label`), on or off; `why`: why it is off ('' while what it needs is still being
 *    read); `review`: the review of the doc above, when that is what waits.
 *  - `open`: what the tab asked, its words ("Asked for", "Being written, by cc") and, while it is asked, what it waits
 *    for; `on`: it can be asked again (a coordinator is named). */
export type Control =
  | { kind: 'ask'; label: string; ask: LearnRequest; on: boolean; why: string; review: string }
  | { kind: 'open'; label: string; ask: LearnRequest; request: LevelAsk; words: string; notes: string[]; on: boolean };

const waitsWords = (a: Above): string => (a.many ? `${a.the} wait for your review: approve them first.` : `${a.the} waits for your review: approve it first.`);
const sentBackWords = (a: Above): string => (a.many ? `${a.the} were sent back with your comments: they come to you again first.` : `${a.the} was sent back with your comments: it comes to you again first.`);
const neverWords = (a: Above): string => (a.many ? `${a.the} are not merged yet: they come to you once they are checked.` : `${a.the} is not merged yet: it comes to you once it is checked.`);

/** The words an asking waits on while it is asked: master's Send, the doc above in review again, a coordinator. */
function waitNotes(l: Lessons, above: Above | null): string[] {
  const out: string[] = [];
  if (above?.doc.state === 'held') out.push(`Starts at your Send: your approval of ${above.of} is not sent yet.`);
  else if (above?.doc.state === 'review') out.push(waitsWords(above));
  else if (above?.doc.state === 'sent_back') out.push(sentBackWords(above));
  else if (above?.doc.state === 'none') out.push(neverWords(above));
  out.push('Asked from this tab: the coordinator starts its reader.');
  if (l.coordinator && !l.coordinator.terminal) out.push(NO_COORDINATOR);
  return out;
}

/** The control of one asking: what the tab asked while that is open; else its button, on when the doc above is merged
 *  or approved (an aim has none above it) and a coordinator is named, with why it is off otherwise. */
export function control(l: Lessons, label: string, ask: LearnRequest, above: Above | null): Control {
  const request = requestOf(l, ask.key), named = !l.coordinator || !!l.coordinator.terminal;
  if (request && l.project) return { kind: 'open', label, ask, request, words: requestWords(request), notes: request.state === 'asked' ? waitNotes(l, above) : [], on: named };
  const off = (why: string, review = ''): Control => ({ kind: 'ask', label, ask, on: false, why, review });
  if (!l.project) return off(MAKE_LESSONS);
  if (!l.asks || !l.items) return off('');
  if (above) {
    const item = above.doc.item, review = item ? reviewHref(l.project, item.item) : '';
    if (above.doc.state === 'review') return off(waitsWords(above), review);
    if (above.doc.state === 'sent_back') return off(sentBackWords(above), review);
    if (above.doc.state !== 'approved' && above.doc.state !== 'held' && above.doc.state !== 'written') return off(neverWords(above));
  }
  if (!named) return off(NO_COORDINATOR);
  return { kind: 'ask', label, ask, on: true, why: '', review: '' };
}

// ---- a topic: its strip and its next level ----
// the doc's place whether or not it is merged yet: one that waits in a worktree is found by it
const aimOf = (l: Lessons, t: LearnTopic): Doc => docOf(l, `${t.path}/goal.md`, !!t.goal, aimRequest(t).key);
const outlineOf = (l: Lessons, t: LearnTopic): Doc => docOf(l, `${t.path}/index.md`, t.outline, outlineRequest(t).key);

/** One step of a topic's strip: its number and name, where it stands, and, while it waits in review or was sent back,
 *  a link to its review and a title that says the check that stands on it. `state` names it for the look. */
export interface Step { n: 1 | 2 | 3 | 4; name: 'Aim' | 'Outline' | 'Points' | 'Text'; words: string; state: DocState | 'some'; href: string; title: string }

/** The strip of a topic: four steps, always all four. The aim and the outline stand as their docs do; the points and
 *  the text are counted over the outline's chapters. */
export function strip(l: Lessons, t: LearnTopic, now: number = Date.now()): Step[] {
  const one = (n: 1 | 2, name: 'Aim' | 'Outline', d: Doc): Step => {
    const waits = d.state === 'review' || d.state === 'sent_back';
    return { n, name, words: docWords(d), state: d.state, href: waits && d.item && l.project ? reviewHref(l.project, d.item.item) : '', title: waits ? checkWords(d.item, now) : '' };
  };
  const total = t.chapters.length, request = requestOf(l, pointsRequest(t, 0).key);
  let review = 0, back = 0, merged = 0, text = 0, textAsked = 0, textTaken = 0;
  for (const c of t.chapters) {
    const asked = requestOf(l, fromLearn(c.path));
    if (asked?.state === 'asked') textAsked++; else if (asked) textTaken++;
    if (c.written) { merged++; if (c.level === 'text') text++; continue; }       // a chapter of the main checkout had its points approved
    const item = itemOf(l, c.path);                      // its points wait in a worktree
    if (item?.state === 'needs_review') review++;
    else if (item?.state === 'commented') back++;
  }
  const points: Pick<Step, 'words' | 'state'> = request ? { words: request.state === 'asked' ? STATE_WORDS.asked : STATE_WORDS.writing, state: request.state === 'asked' ? 'asked' : 'writing' }
    : total > 0 && merged === total ? { words: 'Approved', state: 'approved' }
    : review ? { words: `${review} of ${total} in review`, state: 'review' }
    : back ? { words: `${back} of ${total} sent back`, state: 'sent_back' }
    : merged ? { words: `${merged} of ${total} approved`, state: 'some' }
    : { words: STATE_WORDS.none, state: 'none' };
  const texts: Pick<Step, 'words' | 'state'> = text ? { words: `${text} of ${total} written`, state: text === total ? 'approved' : 'some' }
    : textTaken ? { words: STATE_WORDS.writing, state: 'writing' }
    : textAsked ? { words: STATE_WORDS.asked, state: 'asked' }
    : { words: STATE_WORDS.none, state: 'none' };
  return [one(1, 'Aim', aimOf(l, t)), one(2, 'Outline', outlineOf(l, t)), { n: 3, name: 'Points', ...points, href: '', title: '' }, { n: 4, name: 'Text', ...texts, href: '', title: '' }];
}

export const ALL_POINTS = 'Every chapter has its points. Ask for a chapter\'s text on the chapter: Write this chapter.';
export const ALL_WRITTEN = 'Every chapter is written.';

/** A topic's next level: the control that asks for it (or its asking while that is open), or, with nothing left to ask
 *  on the topic, the words that say so. Both empty for an outline that names no chapter. */
export interface Next { control: Control | null; words: string }

export function nextLevel(l: Lessons, t: LearnTopic): Next {
  const aim = aimRequest(t), outline = outlineRequest(t), planned = t.chapters.filter((c) => !c.written).length;
  const points = pointsRequest(t, planned || t.chapters.length);
  const above = { aim: (): Above => ({ doc: aimOf(l, t), the: 'The aim', of: 'the aim' }), outline: (): Above => ({ doc: outlineOf(l, t), the: 'The outline', of: 'the outline' }) };
  const pointsLabel = planned && planned < t.chapters.length ? `Next level: points of ${planned} more ${planned === 1 ? 'chapter' : 'chapters'}` : 'Next level: every chapter\'s points';
  // a level that is asked or being written is shown as its asking, also while its files come one by one
  if (l.project && requestOf(l, points.key)) return { control: control(l, pointsLabel, points, above.outline()), words: '' };
  if (l.project && requestOf(l, outline.key)) return { control: control(l, 'Next level: the outline', outline, above.aim()), words: '' };
  if (l.project && requestOf(l, aim.key)) return { control: control(l, 'Next level: the aim', aim, null), words: '' };
  if (!t.outline) return t.goal ? { control: control(l, 'Next level: the outline', outline, above.aim()), words: '' } : { control: control(l, 'Next level: the aim', aim, null), words: '' };
  if (!t.chapters.length) return { control: null, words: '' };
  if (planned) return { control: control(l, pointsLabel, points, above.outline()), words: '' };
  return { control: null, words: t.chapters.every((c) => c.level === 'text') ? ALL_WRITTEN : ALL_POINTS };
}

// ---- a chapter ----
const LEVEL_WORDS = { planned: 'No points yet', points: 'Points', text: 'Text' } as const;
export const NO_POINTS_YET = 'They come with the topic\'s next level.';

/** Where a chapter stands: its doc at its level (never asked or being written: that is its text's asking, `write`),
 *  the words of its row ("No points yet", "Points · In review", "Points", "Asked for", "Being written", "Text"), the
 *  words of its head ("Points", "Text · In review"), and Write this chapter: the button on a chapter at its points, or
 *  the asking for its text while that is open; null for a chapter that has no points or has its text. A chapter that
 *  is not merged yet stands as its item in a worktree does: its points wait in review there. */
export interface ChapterStand { doc: Doc; caption: string; head: string; write: Control | null }

export function chapterStand(l: Lessons, t: LearnTopic, c: LearnChapter): ChapterStand {
  const item = itemOf(l, c.path);
  const open: DocState | '' = item?.state === 'needs_review' ? 'review' : item?.state === 'commented' ? 'sent_back' : item?.state === 'approved' ? (item.held ? 'held' : 'approved') : '';
  if (!c.written) {
    if (!item || !open) return { doc: { state: 'none' }, caption: LEVEL_WORDS.planned, head: LEVEL_WORDS.planned, write: null };
    const words = `${LEVEL_WORDS.points} · ${STATE_WORDS[open]}`;
    return { doc: { state: open, item }, caption: words, head: words, write: null };
  }
  const ask = chapterRequest(c, t), request = l.project ? requestOf(l, ask.key) : undefined;
  const state: DocState = open || 'written';
  const doc: Doc = { state, ...(item ? { item } : {}), ...(request ? { request } : {}) }, level = LEVEL_WORDS[c.level];
  const waits = state === 'review' || state === 'sent_back';
  const caption = waits ? `${level} · ${STATE_WORDS[state]}` : request ? (request.state === 'asked' ? STATE_WORDS.asked : STATE_WORDS.writing) : level;
  const head = state === 'written' ? level : `${level} · ${STATE_WORDS[state]}`;
  const write = request || c.level === 'points' ? control(l, 'Write this chapter', ask, { doc, the: 'Its points', of: 'its points', many: true }) : null;
  return { doc, caption, head, write };
}

/** How a chapter's points stand on their sources: "4 points, each with its source", or the count and the warning
 *  "1 point names no source". Both '' for a chapter that holds no point. */
export function sourceWords(c: Pick<LearnChapter, 'points' | 'sourced'>): { words: string; warn: string } {
  if (c.points <= 0) return { words: '', warn: '' };
  const bare = c.points - c.sourced;
  if (bare <= 0) return { words: c.points === 1 ? '1 point, with its source' : `${c.points} points, each with its source`, warn: '' };
  return { words: plural(c.points, 'point'), warn: bare === 1 ? '1 point names no source' : `${bare} points name no source` };
}

// ---- Rests on ----
/** One name of a topic's "Rests on" row: a topic that has a lesson (`topic`, its place in the learn folder, with where
 *  it stands in `words`), or one that has none (`words` "no lesson yet", with the control that asks for its aim). */
export interface Rest { name: string; topic: string; words: string; next: Control | null }

/** The row "Rests on" of a topic, from its aim: every line that links a topic of the library or says "no lesson yet".
 *  What the aim takes as known is no topic and stands in the aim alone. `topics`: every topic of the outline by its
 *  path. A name with no lesson gets its aim asked into a folder of its own at the top of the library, named after it in
 *  lower case with hyphens; when that folder holds an aim already the name leads there. */
export function restsOn(l: Lessons, t: LearnTopic, topics: ReadonlyMap<string, LearnTopic>): Rest[] {
  const out: Rest[] = [];
  for (const r of t.restsOn) {
    const folder = r.topic || (r.missing && topicFolder(r.name) ? `${LEARN_ROOT}/${topicFolder(r.name)}` : '');
    if (!folder) continue;
    const there = topics.get(folder);
    if (there && (r.topic || there.goal || there.outline)) { out.push({ name: r.name, topic: folder, words: topicWords(there), next: null }); continue; }
    if (!r.missing) continue;
    out.push({ name: r.name, topic: '', words: 'no lesson yet', next: control(l, 'Next level: the aim', aimRequest({ path: folder, title: r.name }), null) });
  }
  return out;
}

// ---- Ask on a line ----
export const ASK_TITLE = 'Ask about this passage: the answer is written into the chapter here and comes back to you as a change';
export const ASK_PLACEHOLDER = 'Your question. Left empty it asks: Explain this passage';
/** The words under a chapter once a question on it was sent from this tab. */
export const askSentWords = (n: number): string =>
  (n === 1 ? '1 question sent to the coordinator · its answer comes back as a change of this chapter' : `${n} questions sent to the coordinator · their answers come back as changes of this chapter`);
