// Learn's outline, worked out in the page from the tree of the library project's learn folder (`openspec/learn` of its
// main checkout) and the texts of its aims, its index files and its chapters. No DOM and no network: the rules are
// unit-tested on a topic at each level (test/read/unit/learn-outline.test.ts).
//
// The layout. `learn` holds topics, each a folder: its aim is `goal.md` (level 1), its outline `index.md` (level 2);
// a topic holds sub-topics (folders) and chapters, files named `<digits>-<idea>.md`. An index lists its chapters and
// sub-topics as task-list lines (`- [ ] [Bands](02-bands.md): band l has 2l+1 of them.`, `- [ ] [Policy](policy/index.md)`):
// the line's place gives the order, the link's words are the title, the words after the link what master can say after
// the chapter, and a line that names a chapter or sub-topic with no file plans it. The boxes are master's and live in
// the vault: in the project every box stays `- [ ]`, and the page ticks none. A chapter's frontmatter says its level
// (`level: points`, or `level: text`; a file with neither reads as text); its points are its `## ` headings, each with
// a `From: ` line under it. An empty chapter file or `index.md` counts as not written. `learn/index.md` lists the root
// topics. What does not fit is a problem, named with its file and line; a topic with a `goal.md` and no `index.md` is
// at its aim, and no problem. Every path is from the `openspec` folder.
import type { DocsTree } from './types.ts';

export const LEARN_ROOT = 'learn';
const MAX_DEPTH = 10;
const TITLE_MAX = 64 << 10;
const INDEX_MAX = 1 << 20;

export type Mark = '' | 'learnt' | 'learning';

/** A chapter's level: planned by its line of the outline (no file, or an empty one), at its points, or at its text. */
export type ChapterLevel = 'planned' | 'points' | 'text';

export interface LearnChapter {
  path: string; n: number; idea: string; title: string;
  /** The index line's box ('' when no line marks it), its number from 1, and its text as read (without its ending). */
  mark: Mark; line: number; text: string;
  /** Whether its file is there and holds something; an empty file is not written. */
  written: boolean; size: number; modified: string;
  level: ChapterLevel;
  /** The words of its index line after its link: the one sentence master can say after the chapter. */
  statement: string;
  /** How many points it holds (its `## ` headings), and how many of them name their source (a `From: ` line under them). */
  points: number; sourced: number;
}

/** One line of an aim's "Rests on": the name, the words after it, the topic of the learn folder its link leads to ('' for
 *  none), and whether it says that it has no lesson yet. */
export interface RestsOn { name: string; words: string; topic: string; missing: boolean }

export interface LearnTopic {
  path: string; name: string; title: string;
  /** Its index file's path ('' when it has none), and whether that file holds something: its outline. */
  index: string; outline: boolean;
  /** Its aim's path, `<topic>/goal.md` ('' when it has none or an empty one), and what the aim rests on. */
  goal: string; restsOn: RestsOn[];
  mark: Mark; line: number; text: string; written: boolean;
  /** The words of its index line after its link. */
  statement: string;
  topics: LearnTopic[]; chapters: LearnChapter[];
  /** Other markdown files of the topic's folder. */
  files: string[];
}
export interface LearnProblem { file: string; line: number; words: string }
export interface LearnView { root: string; there: boolean; index: string; topics: LearnTopic[]; problems: LearnProblem[] }

/** A file's text as it was read, or why it could not be. */
export type Read = { text: string } | { error: string };

// ---- paths, as Go's path package has them ----
const base = (p: string): string => (p === '' ? '.' : p.replace(/\/+$/, '').split('/').at(-1) || '/');
const dir = (p: string): string => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i); };
const ext = (p: string): string => { const b = base(p), i = b.lastIndexOf('.'); return i < 0 ? '' : b.slice(i); };
/** Go's path.Clean of a relative path joined to `from`. */
function join(from: string, to: string): string {
  const out: string[] = [];
  for (const part of `${from}/${to}`.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else out.push('..'); } else out.push(part);
  }
  return out.join('/') || '.';
}
const hidden = (rel: string): boolean => rel.startsWith('.') || rel.includes('/.');
const validPath = (rel: string): boolean => rel !== '' && rel.split('/').every((p) => p !== '' && p !== '.' && p !== '..') && !rel.includes('\0');
const insideLearn = (rel: string): boolean => rel.startsWith(LEARN_ROOT + '/') && validPath(rel) && !hidden(rel) && !rel.includes('\\');

// ---- lines and names ----
const CHAPTER = /^([0-9]{1,4})-(.+)\.md$/;
const CHECKBOX = /^[ \t]*[-*+][ \t]+\[([ xX])\]([ \t]+|$)/;
const LINK = /\[\[([^[\]]+)\]\]|\[([^[\]]*)\]\((<[^<>]*>|(?:[^()]|\([^()]*\))*)\)/;

const nameTitle = (name: string): string => name.replaceAll('-', ' ');

const newTopic = (path: string, written: boolean): LearnTopic => {
  const b = base(path);
  return { path, name: b, title: nameTitle(b), index: '', outline: false, goal: '', restsOn: [], mark: '', line: 0, text: '', written, statement: '', topics: [], chapters: [], files: [] };
};

function newChapter(path: string): LearnChapter | null {
  const m = CHAPTER.exec(base(path));
  if (!m) return null;
  return { path, n: Number(m[1]), idea: m[2]!, title: nameTitle(m[2]!), mark: '', line: 0, text: '', written: false, size: 0, modified: '', level: 'planned', statement: '', points: 0, sourced: 0 };
}

/** One line of an index that is a task-list item, with the link it holds and the words after it (`rest`: a chapter's
 *  sentence, without the colon that follows the link). */
export interface IndexLine { line: number; text: string; learnt: boolean; wiki: boolean; target: string; title: string; rest: string }

/** A line as the tick names it: without its line ending, and on the first line without a byte-order mark. */
export function lineText(raw: string, n: number): string {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  return n === 1 && line.startsWith('﻿') ? line.slice(1) : line;
}

/** The task-list line `raw` (number `n`) with the target of its first link; null for a line that is no task-list item. */
export function parseIndexLine(raw: string, n: number): IndexLine | null {
  const line = lineText(raw, n), box = CHECKBOX.exec(line);
  if (!box) return null;
  const out: IndexLine = { line: n, text: line, learnt: box[1] !== ' ', wiki: false, target: '', title: '', rest: '' };
  const m = LINK.exec(line.slice(box[0].length));
  if (m) {
    out.rest = line.slice(box[0].length + m.index + m[0].length).replace(/^\s*[:\u2014\u2013-]?\s*/, '').trim();
    if (m[1] !== undefined) {
      out.wiki = true;
      const bar = m[1].indexOf('|');
      out.target = bar < 0 ? m[1] : m[1].slice(0, bar);
      out.title = bar < 0 ? '' : m[1].slice(bar + 1);
    } else {
      out.title = m[2] ?? '';
      let t = (m[3] ?? '').trim();
      if (t.startsWith('<') && t.endsWith('>')) t = t.slice(1, -1);
      out.target = t;
    }
    const hash = out.target.indexOf('#');
    if (hash >= 0) out.target = out.target.slice(0, hash);
    out.target = out.target.trim();
    out.title = out.title.trim();
    if (!out.wiki) {                                     // a link's address is percent-encoded; one that does not decode leads nowhere
      if (/%(?![0-9a-fA-F]{2})/.test(out.target)) out.target = '';
      else { try { out.target = decodeURIComponent(out.target); } catch { out.target = ''; } }
    }
  }
  return out;
}

const markOf = (l: IndexLine): Mark => (l.learnt ? 'learnt' : 'learning');

/** The text of a markdown file after its frontmatter, with CRLF read as LF. */
export function frontmatterBody(text: string): string {
  const t = text.replaceAll('\r\n', '\n').replace(/^﻿/, '');
  const nl = t.indexOf('\n');
  if (nl < 0 || t.slice(0, nl).replace(/[ \t]+$/, '') !== '---') return t;
  for (let at = nl + 1; at < t.length;) {
    const end = t.indexOf('\n', at), line = end < 0 ? t.slice(at) : t.slice(at, end), trimmed = line.replace(/[ \t]+$/, '');
    if (trimmed === '---' || trimmed === '...') return end < 0 ? '' : t.slice(end + 1);
    at += line.length + 1;
  }
  return t;
}

/** A file's first heading (`# …`) after its frontmatter; '' for none. */
export function heading(text: string): string {
  for (const line of frontmatterBody(text).split('\n')) {
    if (line.startsWith('# ') && line.slice(2).trim()) return line.slice(2).trim();
  }
  return '';
}

const utf8 = new TextEncoder();
/** The first `most` bytes of a text in whole lines (a text that fits is whole); and whether it was cut. */
function wholeLines(text: string, most: number): { text: string; cut: boolean } {
  const bytes = utf8.encode(text);
  if (bytes.length <= most) return { text, cut: false };
  const head = bytes.subarray(0, most), nl = head.lastIndexOf(10);
  return { text: new TextDecoder().decode(bytes.subarray(0, nl + 1)), cut: true };
}

interface Parsed { title: string; marks: IndexLine[]; error: string; tooLarge: boolean; empty: boolean; facts: ChapterFacts | null; restsOn: RestItem[] }

/** What a chapter's text says of itself: its level, its points and how many of them name their source. */
export interface ChapterFacts { level: 'points' | 'text'; points: number; sourced: number }

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The lines of a markdown body outside its code fences, each with whether it is one. */
function* proseLines(body: string): Generator<{ line: string; code: boolean }> {
  let fence = '';
  for (const line of body.split('\n')) {
    const m = FENCE.exec(line);
    if (fence) { yield { line, code: true }; if (m && m[1]!.startsWith(fence) && !line.slice(m[0].length).trim()) fence = ''; continue; }
    if (m) { fence = m[1]!; yield { line, code: true }; continue; }
    yield { line, code: false };
  }
}

/** A chapter's facts, from its text: the `level` line of its frontmatter (`points`, else text: a file with no such line
 *  reads as text); its points, the `## ` headings outside code; and for each whether the first line under it that holds
 *  something starts `From: `, its source. */
export function chapterFacts(text: string): ChapterFacts {
  const t = text.replaceAll('\r\n', '\n').replace(/^\uFEFF/, ''), body = frontmatterBody(t), front = t.slice(0, t.length - body.length);
  const level = /^level:[ \t]*["']?points["']?[ \t]*$/m.test(front) ? 'points' : 'text';
  let points = 0, sourced = 0, open = false;
  for (const { line, code } of proseLines(body)) {
    if (!code && /^## +\S/.test(line)) { points++; open = true; continue; }
    if (!open || !line.trim()) continue;
    if (!code && /^From: /.test(line)) sourced++;
    open = false;
  }
  return { level, points, sourced };
}

/** One item of an aim's "Rests on" as written: its words, and the link it holds (the target as written, '' for none). */
interface RestItem { name: string; words: string; target: string; wiki: boolean; missing: boolean }

/** The items of the list under `## Rests on` of an aim, each on one line or carried on by indented lines. */
export function restsOnOf(text: string): RestItem[] {
  const items: string[] = [];
  let inside = false;
  for (const { line, code } of proseLines(frontmatterBody(text))) {
    if (code) continue;
    if (/^#{1,6} /.test(line)) { inside = /^## +Rests on\s*$/i.test(line); continue; }
    if (!inside) continue;
    const item = /^[ \t]*[-*+][ \t]+(.*)$/.exec(line);
    if (item) items.push(item[1]!.trim());
    else if (line.trim() && items.length && /^[ \t]+/.test(line)) items[items.length - 1] += ' ' + line.trim();
  }
  return items.filter(Boolean).map((raw) => {
    const m = LINK.exec(raw), lead = m && !raw.slice(0, m.index).trim() ? m : null;
    let name = '', target = '', wiki = false, rest = raw;
    if (lead) {
      wiki = lead[1] !== undefined;
      if (wiki) { const bar = lead[1]!.indexOf('|'); target = bar < 0 ? lead[1]! : lead[1]!.slice(0, bar); name = bar < 0 ? base(target.replace(/#.*$/, '')).replace(/\.md$/i, '') : lead[1]!.slice(bar + 1); }
      else { name = lead[2] ?? ''; target = (lead[3] ?? '').trim().replace(/^<(.*)>$/, '$1'); try { target = decodeURIComponent(target); } catch { target = ''; } }
      target = target.replace(/#.*$/, '').trim();
      rest = raw.slice(lead.index + lead[0].length);
    } else {
      const colon = raw.indexOf(':');
      name = colon < 0 ? raw : raw.slice(0, colon);
      rest = colon < 0 ? '' : raw.slice(colon);
    }
    const words = rest.replace(/^\s*[:\u2014\u2013-]?\s*/, '').trim();
    return { name: name.trim(), words, target, wiki, missing: /\bno lesson yet\b/i.test(words) };
  }).filter((r) => r.name);
}

function parseFile(path: string, read: Read | undefined): Parsed {
  const out: Parsed = { title: '', marks: [], error: '', tooLarge: false, empty: false, facts: null, restsOn: [] };
  if (!read) { out.error = 'it was not read'; return out; }
  if ('error' in read) { out.error = read.error; return out; }
  const isIndex = base(path) === 'index.md', isGoal = base(path) === 'goal.md';
  let data = read.text;
  out.empty = !data.replace(/^\uFEFF/, '').trim();
  if (isIndex) { const w = wholeLines(data, INDEX_MAX); data = w.text; out.tooLarge = w.cut; }
  out.title = heading(wholeLines(data, TITLE_MAX).text);
  if (isGoal) out.restsOn = restsOnOf(wholeLines(data, INDEX_MAX).text);
  else if (!isIndex && !out.empty) out.facts = chapterFacts(wholeLines(data, INDEX_MAX).text);
  if (isIndex) {
    const lines = data.split('\n');
    for (let i = 0; i < lines.length; i++) { const m = parseIndexLine(lines[i]!, i + 1); if (m) out.marks.push(m); }
  }
  return out;
}

/** Whether a file is a topic's aim: `goal.md` in a topic's folder (not at the learn folder's top). */
const isGoalFile = (path: string): boolean => base(path) === 'goal.md' && dir(path) !== LEARN_ROOT;

/** The files of a learn folder that the outline reads: every `index.md`, every topic's `goal.md` and every chapter (for
 *  its heading, its level and its points). */
export const outlineFiles = (tree: Pick<DocsTree, 'files'>): string[] =>
  tree.files.filter((f) => base(f.path) === 'index.md' || isGoalFile(f.path) || CHAPTER.test(base(f.path))).map((f) => f.path);

interface Paths { files: Set<string>; dirs: Set<string>; names: Map<string, string[]>; absent(p: string): boolean }

function pathsOf(tree: Pick<DocsTree, 'files' | 'dirs'>): Paths {
  const files = new Set<string>(), dirs = new Set(tree.dirs.map((d) => d.path)), names = new Map<string, string[]>();
  for (const f of tree.files) { files.add(f.path); names.set(base(f.path), [...(names.get(base(f.path)) ?? []), f.path]); }
  return { files, dirs, names, absent: (p) => !files.has(p) && !dirs.has(p) };
}

function target(from: string, to: string): string {
  if (!to || to.startsWith('/') || /[\\\0:]/.test(to)) return '';
  const rel = join(from, to);
  return insideLearn(rel) ? rel : '';
}

/** The topic of the learn folder a "Rests on" line links: its folder, when the link names its `goal.md`, its `index.md` or
 *  the folder itself and that folder is there; '' for no link, a link out of the learn folder, or a topic not there. */
function restTopic(p: Paths, from: string, r: RestItem): string {
  if (!r.target) return '';
  const tries = r.wiki ? [target('', r.target), target(LEARN_ROOT, r.target), target(from, r.target)] : [target(from, r.target)];
  for (const c of tries) {
    if (!c) continue;
    const at = /^(goal|index)(\.md)?$/.test(base(c)) ? dir(c) : c.replace(/\.md$/i, '');
    if (at !== LEARN_ROOT && at !== from && p.dirs.has(at)) return at;
  }
  return '';
}

interface Destination { path: string; chapter: boolean; written: boolean }

/** Where an index line of the topic `parent` leads, and whether that place is one the index may mark (an immediate
 *  chapter or sub-topic). A wiki link looks for real files first, a unique name too, before it plans anything. */
function resolve(p: Paths, parent: string, mark: IndexLine): [Destination, boolean] {
  const none: [Destination, boolean] = [{ path: '', chapter: false, written: false }, false];
  const local = target(parent, mark.target);
  let paths = [local];
  if (mark.wiki) {
    paths = [];
    const fromRoot = target('', mark.target);
    for (const c of [fromRoot, local]) if (c) paths.push(c, c + '.md');
    if (local && !mark.target.includes('/')) {
      const one = p.names.get(mark.target), dotted = p.names.get(mark.target + '.md');
      if (one?.length === 1) paths.push(one[0]!);
      else if (dotted?.length === 1) paths.push(dotted[0]!);
    }
  } else if (base(local) === 'index' && dir(dir(local)) === parent) {
    paths.push(local + '.md');
  }
  for (const c of paths) {
    if (p.files.has(c)) {
      if (base(c) === 'index.md') { const d = dir(c); return [{ path: d, chapter: false, written: true }, dir(d) === parent]; }
      const chapter = !!newChapter(c);
      return [{ path: c, chapter: true, written: true }, chapter && parent !== LEARN_ROOT && dir(c) === parent];
    }
    if (p.dirs.has(c)) return [{ path: c, chapter: false, written: true }, dir(c) === parent];
    if (base(c) === 'index.md' && p.dirs.has(dir(c)) && p.absent(c)) { const d = dir(c); return [{ path: d, chapter: false, written: true }, dir(d) === parent]; }
  }
  for (const c of paths) {
    if (!c || !p.absent(c)) continue;
    if (dir(c) === parent && parent !== LEARN_ROOT) {
      // an extensionless wiki chapter comes before a planned folder of that name
      const chapterPath = mark.wiki && ext(c) === '' ? c + '.md' : c;
      if (newChapter(chapterPath)) return [{ path: chapterPath, chapter: true, written: false }, p.absent(chapterPath)];
    }
    let topic = c;
    if (base(c) === 'index.md') topic = dir(c);
    else if (ext(c) !== '') continue;
    const name = base(topic);
    if (dir(topic) === parent && !/[[\]]/.test(name) && !hidden(name) && !newChapter(topic) &&
        topic.split('/').length - 1 <= MAX_DEPTH && p.absent(topic)) return [{ path: topic, chapter: false, written: false }, true];
  }
  return none;
}

/** Lines first in their order, then the unmarked ones by `fallback`. */
const order = (a: number, b: number, fallback: number): number => (a === b ? fallback : a === 0 ? 1 : b === 0 ? -1 : a - b);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The outline of the learn folder `tree` (read/api.ts `docsTree`), with the texts `read` gives for the
 *  files `outlineFiles` names. */
export function buildOutline(tree: DocsTree, read: (path: string) => Read | undefined): LearnView {
  const view: LearnView = { root: LEARN_ROOT, there: tree.exists, index: '', topics: [], problems: [] };
  if (!tree.exists) return view;
  const problem = (file: string, line: number, words: string) => view.problems.push({ file, line, words: `${file}${line ? ` line ${line}` : ''}: ${words}` });
  if (tree.truncated) problem(LEARN_ROOT, 0, 'holds more files than the hub lists; the outline shows those listed');
  const paths = pathsOf(tree), parsed = new Map<string, Parsed>();
  const children = new Map<string, string[]>(), chapters = new Map<string, LearnChapter[]>(), other = new Map<string, string[]>();
  const push = <T,>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const d of tree.dirs) push(children, d.parent, d.path);
  for (const f of tree.files) {
    const parent = dir(f.path), b = base(f.path), chapter = newChapter(f.path);
    if (parent === LEARN_ROOT && b !== 'index.md') { problem(f.path, 0, 'no topic owns this file'); continue; }
    if (b === 'index.md' || chapter || isGoalFile(f.path)) {
      const row = parseFile(f.path, read(f.path));
      parsed.set(f.path, row);
      if (row.tooLarge) problem(f.path, 0, 'index exceeds 1 MiB. The view uses complete lines within the limit');
      else if (row.error) problem(f.path, 0, `could not be read: ${row.error}`);
      if (chapter) {
        // an empty file plans its chapter still: its reader writes into it
        chapter.written = !(f.size === 0 || row.empty); chapter.size = f.size; chapter.modified = f.modified_at;
        if (chapter.written) { chapter.level = row.facts?.level ?? 'text'; chapter.points = row.facts?.points ?? 0; chapter.sourced = row.facts?.sourced ?? 0; }
        if (row.title) chapter.title = row.title;
        push(chapters, parent, chapter);
      }
    } else if (ext(b) === '.md') push(other, parent, f.path);
  }
  const fill = (topic: LearnTopic) => {
    const index = `${topic.path}/index.md`, row = parsed.get(index), aim = topic.path === LEARN_ROOT ? undefined : parsed.get(`${topic.path}/goal.md`);
    if (aim && !aim.empty) {
      topic.goal = `${topic.path}/goal.md`;
      if (aim.title) topic.title = aim.title;              // with no outline yet, the aim's heading is the topic's title
      topic.restsOn = aim.restsOn.map((r) => ({ name: r.name, words: r.words, topic: restTopic(paths, topic.path, r), missing: r.missing }));
    }
    if (row) { topic.index = index; topic.outline = !row.empty; if (row.title) topic.title = row.title; }
    else if (topic.path !== LEARN_ROOT && !topic.goal) problem(index, 0, 'topic has no index.md');
    const marks = new Map<string, IndexLine>();
    for (const mark of row?.marks ?? []) {
      const [dest, ok] = resolve(paths, topic.path, mark);
      if (!ok) { problem(index, mark.line, 'mark does not link a chapter or sub-topic of this index'); continue; }
      const had = marks.get(dest.path);
      if (had) { problem(index, mark.line, `mark duplicates line ${had.line} for ${dest.path}`); continue; }
      marks.set(dest.path, mark);
      if (dest.written) continue;
      if (dest.chapter) {
        const c = newChapter(dest.path)!;
        if (mark.title) c.title = mark.title;
        push(chapters, topic.path, c);
      } else {
        const t = newTopic(dest.path, false);
        if (mark.title) t.title = mark.title;
        t.line = mark.line; t.mark = markOf(mark); t.text = mark.text; t.statement = mark.rest;
        topic.topics.push(t);
      }
    }
    for (const child of children.get(topic.path) ?? []) {
      const t = newTopic(child, true), mark = marks.get(child);
      if (mark) { t.line = mark.line; t.mark = markOf(mark); t.text = mark.text; t.statement = mark.rest; }
      else if (topic.index || topic.path === LEARN_ROOT) problem(index, 0, `no line marks the sub-topic ${child}`);
      if (mark?.title) t.title = mark.title;               // the line's words, until the topic's own heading is read
      fill(t);
      topic.topics.push(t);
    }
    const seen = new Map<number, string>();
    for (const c of chapters.get(topic.path) ?? []) {
      const mark = marks.get(c.path);
      if (mark) { c.line = mark.line; c.mark = markOf(mark); c.text = mark.text; c.statement = mark.rest; if (!c.written && mark.title) c.title = mark.title; }
      else if (topic.index) problem(index, 0, `no line marks the chapter ${c.path}`);
      const prior = seen.get(c.n);
      if (prior !== undefined) problem(c.path, 0, `chapter number ${c.n} is also used by ${prior}`);
      else seen.set(c.n, c.path);
      topic.chapters.push(c);
    }
    topic.topics.sort((a, b) => order(a.line, b.line, cmp(a.name, b.name)));
    topic.chapters.sort((a, b) => order(a.line, b.line, a.n - b.n || cmp(a.path, b.path)));
    topic.files.push(...(other.get(topic.path) ?? []));
  };
  const top = newTopic(LEARN_ROOT, true);
  fill(top);
  view.index = top.index;
  view.topics = top.topics;
  return view;
}

/** One place of the outline: a topic (with the topic above it), or a chapter (with its topic). */
export interface LearnEntry { topic: LearnTopic; parent?: LearnTopic; chapter?: LearnChapter }

/** Every topic and chapter of the outline by its path, in the outline's order. */
export function learnEntries(view: LearnView | undefined): Map<string, LearnEntry> {
  const out = new Map<string, LearnEntry>();
  const visit = (topic: LearnTopic, parent?: LearnTopic) => {
    out.set(topic.path, { topic, ...(parent ? { parent } : {}) });
    for (const t of topic.topics) visit(t, topic);
    for (const c of topic.chapters) out.set(c.path, { topic, chapter: c });
  };
  for (const t of view?.topics ?? []) visit(t);
  return out;
}
