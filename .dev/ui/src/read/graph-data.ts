// The two graphs of the Read views, made from what the views read: the Library (collections and papers), and Math and
// Learn as one (the math folders and the lessons with their chapters, the math topics that have no chapter yet, and the
// papers they all come from). No DOM and no network: unit-tested (test/read/unit/graph.test.ts).
//
// The colours say the same in both. A leaf is `none` while nothing is done (a paper not read, a chapter not written),
// `begun` while it is being written, `under` while it is there for master (a paper being read, a chapter written) and
// `done` once master is through with it (read, learnt); `source` is what a node rests on.
//
// Math and Learn join two places: the merged docs of the library project, and the vault, where the merge to the vault
// puts them and where master's topics (`05-math/topics.md`) and master's Learnt boxes live. A file that is in both is
// one node and opens as the project's; one that is in the vault alone opens in the page's view of the vault.
import { formatRoute } from '../route.ts';
import type { TreeFile } from '../types.ts';
import { chapterDir, chapterName, docHref, libraryHref, MATH_ROOT, mathWorktree, paperLink } from './data.ts';
import type { Graph, GraphNode, Tone } from './graph-layout.ts';
import { chapterName as lessonName, learnHref } from './learn-data.ts';
import { LEARN_ROOT, learnEntries, frontmatterBody, type LearnTopic, type LearnView, type RestsOn } from './learn-outline.ts';
import type { Collection, Paper } from './types.ts';

/** The vault's folders that Math and Learn join with the project's. */
export const VAULT_MATH = '05-math';
export const VAULT_LEARN = '04-learn';
/** The Library's papers that lie in no collection, as a collection of its own. */
export const LOOSE = 'none';
export const LOOSE_NAME = 'No collection';

const vaultHref = (path: string): string => formatRoute({ view: 'vault', path });
/** A paper's title as a node's name: up to its colon where that is a name, else its first words. */
export function shortTitle(title: string): string {
  const at = title.search(/[:?]\s/), head = at > 1 && at <= 40 ? title.slice(0, at) : title;
  if (head.length <= 40) return head;
  const cut = head.slice(0, 38);
  return `${cut.slice(0, Math.max(20, cut.lastIndexOf(' ')))}…`;
}

// ---- the Library ----
const STATUS_TONE: Record<string, Tone> = { 'no read': 'none', reading: 'under', finished: 'done' };

/** Whether a paper lies in no collection that Zotero lists. */
export const isLoose = (p: Pick<Paper, 'collections'>, known: ReadonlySet<string>): boolean => !p.collections.some((c) => known.has(c));

/** `query`: the address's filters, kept in the papers' links. */
export function libraryGraph(collections: readonly Collection[], papers: readonly Paper[], query?: URLSearchParams): Graph {
  const nodes = new Map<string, GraphNode>(), known = new Set(collections.map((c) => c.key));
  nodes.set('', { id: '', name: 'Library', tone: 'hub', hub: true });
  for (const c of collections) nodes.set(c.key, { id: c.key, name: c.name, full: c.path.split('/').join(' / '), tone: 'hub', hub: true, up: known.has(c.parent) ? c.parent : '', aside: `zotero://select/library/collections/${encodeURIComponent(c.key)}` });
  // the oldest first, so the newest stand outside
  const by = [...papers].sort((a, b) => (a.year < b.year ? -1 : a.year > b.year ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  for (const p of by) {
    const homes = p.collections.filter((c) => known.has(c));
    if (!homes.length) { homes.push(LOOSE); if (!nodes.has(LOOSE)) nodes.set(LOOSE, { id: LOOSE, name: LOOSE_NAME, tone: 'hub', hub: true, up: '' }); }
    nodes.set(p.key, { id: p.key, name: shortTitle(p.title || p.key), full: p.title || p.key, tone: STATUS_TONE[p.status ?? 'no read'] ?? 'none', hub: false, homes, words: `${p.authors.join(' ')} ${p.year} ${p.citekey} ${p.venue}`, href: libraryHref(query, p.key), aside: paperLink(p) });
  }
  return { nodes, top: '' };
}

// ---- Math ----
/** A topic of master's topics file: `- **Name** — scope (from [citekey](…), …)`. */
export interface MathTopic { name: string; scope: string; from: string[] }
export function parseTopics(text: string): MathTopic[] {
  const out: MathTopic[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+\*\*(.+?)\*\*\s*(.*)$/.exec(line);
    if (!m) continue;
    const tail = /\s*\(from (.*)\)\s*$/.exec(m[2]!);
    out.push({ name: m[1]!.trim(), scope: (tail ? m[2]!.slice(0, tail.index) : m[2]!).replace(/^[\s:\u2014\u2013-]+/, '').trim(), from: tail ? [...tail[1]!.matchAll(/\[([^\][]+)\](?=\(|,|$)/g)].map((x) => x[1]!) : [] });
  }
  return out;
}

/** What a chapter's text names: the citekeys of its frontmatter's `sources`, and the chapters its wiki links lead to. */
export function chapterLinks(text: string): { sources: string[]; links: string[] } {
  const t = text.replaceAll('\r\n', '\n').replace(/^\uFEFF/, ''), body = frontmatterBody(t), front = t.slice(0, t.length - body.length);
  const list = /^sources:[ \t]*(?:\[(.*)\]|((?:\n[ \t]*-[ \t]+.*)*))/m.exec(front);
  const sources = (list?.[1] ?? '').split(',').concat((list?.[2] ?? '').split('\n').map((l) => l.replace(/^[ \t]*-[ \t]+/, ''))).map((x) => x.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean);
  const links = [...body.matchAll(/\[\[([^[\]|#]+)(?:#[^[\]|]*)?(?:\|[^[\]]*)?\]\]/g)].map((m) => m[1]!.trim().split('/').at(-1)!.replace(/\.md$/i, ''));
  return { sources: [...new Set(sources)], links: [...new Set(links)] };
}

/** A chapter's file: `path` from the math folder, `text` what it holds ('' while it is not read), `vault` when only the vault has it. */
export interface ChapterFile { path: string; text: string; vault: boolean }

/** The chapters of the project and the vault, one per name and folder; the project's wins. `project` under `math`, `vault` under `05-math`. */
export function mathFiles(project: readonly TreeFile[], vault: readonly TreeFile[]): { path: string; at: string; vault: boolean; stamp: string }[] {
  const out = new Map<string, { path: string; at: string; vault: boolean; stamp: string }>();
  const add = (files: readonly TreeFile[], root: string, isVault: boolean) => {
    for (const f of files) {
      const path = f.path.startsWith(`${root}/`) ? f.path.slice(root.length + 1) : '';
      if (!/\.md$/i.test(path) || chapterName(path).toLowerCase() === 'topics' || path.split('/').some((p) => p.startsWith('.'))) continue;
      if (!out.has(path)) out.set(path, { path, at: f.path, vault: isVault, stamp: `${f.size}/${f.modified_at}` });
    }
  };
  add(project, MATH_ROOT, false);
  add(vault, VAULT_MATH, true);
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

// ---- Learn ----
/** Zotero's items a text links, by their keys (an item's, or its PDF's), and the names its wiki links lead to. */
export function sourcesOf(text: string): { keys: string[]; wiki: string[] } {
  const keys = [...text.matchAll(/zotero:\/\/(?:open-pdf|select)\/library\/items\/([A-Z0-9]{8})/g)].map((m) => m[1]!);
  return { keys: [...new Set(keys)], wiki: chapterLinks(text).links };
}

/** One place's lessons: its outline, and the texts it was read from (by their paths). */
export interface LessonSource { view: LearnView; text(path: string): string }

/** Whether two names say the same subject: alike but for an article, or one begins with the whole of the other, of two
 *  words at least ("The pinhole camera" and "Pinhole Camera Model"). */
export function sameSubject(a: string, b: string): boolean {
  const words = (s: string) => s.toLocaleLowerCase().replace(/^(?:the|an?)\s+/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const x = words(a), y = words(b), n = Math.min(x.length, y.length);
  return n > 0 && (n > 1 || x.length === y.length) && x.slice(0, n).join(' ') === y.slice(0, n).join(' ');
}

// ---- Math and Learn as one ----
export const STUDY_NAME = 'Math and Learn';
export interface Study {
  /** Math's chapters, and master's topics. */
  chapters: readonly ChapterFile[]; topics: readonly MathTopic[];
  /** The merged lessons, and the vault's, their paths under `learn` too. */
  project: LessonSource | null; vault: LessonSource | null;
  papers: readonly Paper[];
}

/** The math and the lessons in one graph. A paper is one node whoever rests on it; a lesson is linked to the math
 *  chapters and topics it names. `worktrees`: the names of the library project's worktrees, where something is being
 *  written. A folder's id is its address in Math (`math/geometry`), a lesson's its address in Learn (`learn/basics`). */
export function studyGraph({ chapters, topics, project, vault, papers }: Study, worktrees: readonly string[] = []): Graph {
  const nodes = new Map<string, GraphNode & { homes?: string[] }>(), links: [string, string][] = [];
  nodes.set('', { id: '', name: STUDY_NAME, tone: 'hub', hub: true });
  const byCite = new Map<string, Paper>(), byKey = new Map<string, Paper>();
  for (const p of papers) { if (p.citekey) byCite.set(p.citekey, p); byKey.set(p.key, p); if (p.pdf) byKey.set(p.pdf, p); }
  /** The papers something rests on, each a hub that lies wherever it is needed: opened as the Library's entry, its PDF with a right press. */
  const rest = (found: readonly (Paper | undefined)[]): string[] => [...new Set(found.filter((p): p is Paper => !!p).map((p) => {
    const id = `paper:${p.key}`;
    if (!nodes.has(id)) nodes.set(id, { id, name: shortTitle(p.title || p.key), full: p.title || p.key, words: `${p.authors.join(' ')} ${p.year} ${p.citekey}`, tone: 'source', hub: true, href: libraryHref(undefined, p.key), aside: paperLink(p) });
    return id;
  }))];
  const under = (id: string, home: string) => { const n = nodes.get(id); if (n?.homes && !n.homes.includes(home)) n.homes.push(home); };

  // Math: the chapters in their folders, and the topics that have none yet beside the papers they come from
  const folder = (path: string): string => {
    if (!path) return '';
    const id = `${MATH_ROOT}/${path}`;
    if (!nodes.has(id)) { const cut = path.lastIndexOf('/'); nodes.set(id, { id, name: path.slice(cut + 1), full: path.split('/').join(' / '), tone: 'hub', hub: true, up: folder(cut < 0 ? '' : path.slice(0, cut)) }); }
    return id;
  };
  const math = new Map<string, string>(), wants: [string, string[]][] = [], told = new Map(topics.map((t) => [t.name.toLocaleLowerCase(), t]));
  for (const c of chapters) {
    const name = chapterName(c.path), id = `chapter:${c.path}`, says = chapterLinks(c.text), topic = told.get(name.toLocaleLowerCase());
    nodes.set(id, { id, name, full: `${name} (math chapter)`, words: topic?.scope ?? '', tone: 'under', hub: false,
      homes: [folder(c.path.includes('/') ? chapterDir(c.path) : ''), ...rest([...says.sources, ...(topic?.from ?? [])].map((k) => byCite.get(k)))],
      href: c.vault ? vaultHref(`${VAULT_MATH}/${c.path}`) : docHref(`${MATH_ROOT}/${c.path}`) });
    math.set(name.toLocaleLowerCase(), id);
    wants.push([id, says.links]);
  }
  for (const [id, to] of wants) for (const t of to) { const other = math.get(t.toLocaleLowerCase()); if (other && other !== id) links.push([id, other]); }
  for (const t of topics) {
    if (math.has(t.name.toLocaleLowerCase())) continue;
    const id = `topic:${t.name}`, homes = rest(t.from.map((k) => byCite.get(k))), writing = worktrees.includes(mathWorktree(t.name));
    nodes.set(id, { id, name: t.name, full: `${t.name} (math topic, ${writing ? 'its chapter is being written' : 'no chapter yet'})`, words: t.scope, tone: writing ? 'begun' : 'none', hub: false, homes: homes.length ? homes : [''],
      href: writing ? formatRoute({ view: 'worktree', project: 'library', worktree: mathWorktree(t.name) }) : `#/read/math?view=list&topic=${encodeURIComponent(t.name)}` });
    math.set(t.name.toLocaleLowerCase(), id);
  }

  // Learn: the lessons with their chapters; the project's stands for the vault's copy of it, whose boxes are master's
  const learnt = new Set<string>(), rests: [string, RestsOn][] = [];
  for (const [path, e] of learnEntries(vault?.view)) if (e.chapter?.mark === 'learnt') learnt.add(path);
  const visit = (from: LessonSource, t: LearnTopic, up: string, isVault: boolean) => {
    const own = !nodes.has(t.path);
    if (own) nodes.set(t.path, { id: t.path, name: t.title, full: `${t.title} (lesson)`, words: t.statement, tone: 'hub', hub: true, up });
    for (const sub of t.topics) visit(from, sub, t.path, isVault);
    if (!own) return;
    const cites = (text: string) => { const s = sourcesOf(text); return { papers: rest(s.keys.map((k) => byKey.get(k))), math: s.wiki.map((w) => math.get(w.toLocaleLowerCase())).filter((id): id is string => !!id) }; };
    for (const c of t.chapters) {
      const s = c.written ? cites(from.text(c.path)) : { papers: [], math: [] };
      nodes.set(c.path, { id: c.path, name: lessonName(c), words: `${c.statement} ${t.title}`, tone: learnt.has(c.path) ? 'done' : c.written ? 'under' : 'none', hub: false, homes: [t.path, ...s.papers],
        ...(isVault ? c.written ? { href: vaultHref(VAULT_LEARN + c.path.slice(LEARN_ROOT.length)) } : {} : { href: learnHref(c.path) }) });
      for (const id of s.math) { under(id, t.path); links.push([c.path, id]); }
    }
    if (t.goal) { const s = cites(from.text(t.goal)); for (const id of s.papers) links.push([t.path, id]); for (const id of s.math) under(id, t.path); }
    for (const r of t.restsOn) rests.push([t.path, r]);
  };
  for (const t of project?.view.topics ?? []) visit(project!, t, '', false);
  for (const t of vault?.view.topics ?? []) visit(vault!, t, '', true);
  // what a lesson rests on: another lesson, by its link or its name; else, where it has none yet, the math of that name, or one still to come
  const lessons = [...nodes.values()].filter((n) => n.hub && n.id.startsWith(`${LEARN_ROOT}/`));
  for (const [path, r] of rests) {
    const to = r.topic || lessons.find((n) => n.id !== path && sameSubject(n.name, r.name))?.id;
    if (to) { links.push([path, to]); continue; }
    if (!r.missing) continue;
    const known = [...math].find(([name]) => sameSubject(name, r.name))?.[1], id = known ?? `rest:${r.name.toLocaleLowerCase()}`;
    if (!nodes.has(id)) nodes.set(id, { id, name: r.name, full: `${r.name} (no lesson yet)`, words: r.words, tone: 'none', hub: false, homes: [] });
    under(id, path);
  }
  // a lesson whose first level is being written has no merged doc yet: its worktree says that it is there
  const there = new Set([...nodes.keys()].map((id) => id.split('/').at(-1)));
  for (const w of worktrees) {
    const name = w.startsWith('learn-') ? w.slice('learn-'.length) : '';
    if (!name || there.has(name) || there.has(name.replace(/-\d+$/, ''))) continue;
    const said = name.replaceAll('-', ' '), same = math.get(said), title = same ? nodes.get(same)!.name : said, id = `worktree:${w}`;      // the math of that name says how it is written
    nodes.set(id, { id, name: title, full: `${title} (lesson, being written)`, tone: 'begun', hub: false, homes: [''], href: formatRoute({ view: 'worktree', project: 'library', worktree: w }) });
    if (same) links.push([id, same]);
  }
  return { nodes, top: '', links };
}
