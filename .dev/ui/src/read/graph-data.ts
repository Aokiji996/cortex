// The two graphs of the Read views, made from what the views read: the Library (collections and papers), and the study
// graph that Math and Learn both show (the math folders and the lessons with their chapters, the math topics that have no
// chapter yet, and the vault's wiki). No DOM and no network: unit-tested (test/read/unit/graph.test.ts).
//
// The colours say the same in both. A leaf is `none` while nothing is done (a paper not read, a chapter not written),
// `begun` while it is being written, `under` while it is there for master (a paper being read, a chapter written) and
// `done` once master is through with it (read, learnt); a page of the wiki is `wiki`, and `stale` once its date passed.
//
// Math and Learn join two places: the merged docs of the library project, and the vault, where the merge to the vault
// puts them and where master's topics (`05-math/topics.md`) and master's Learnt boxes live. A file that is in both is
// one node and opens as the project's; one that is in the vault alone opens in the page's view of the vault. The wiki is
// the vault's alone (`05-wiki`): one folder per area, and in it pages with a frontmatter, linked by wiki links; it has no
// node of its own, its areas stand on the graph's root beside the math folders and the lessons.
import { formatRoute } from '../route.ts';
import type { TreeFile } from '../types.ts';
import { chapterDir, chapterName, docHref, libraryHref, MATH_ROOT, mathWorktree, paperLink } from './data.ts';
import type { Graph, GraphNode, Tone } from './graph-layout.ts';
import { chapterName as lessonName, learnHref } from './learn-data.ts';
import { LEARN_ROOT, learnEntries, frontmatterBody, type LearnTopic, type LearnView, type RestsOn } from './learn-outline.ts';
import type { Collection, Paper } from './types.ts';

/** The vault's folders that Math and Learn join with the project's, and the vault's wiki. */
export const VAULT_MATH = '05-math';
export const VAULT_LEARN = '04-learn';
export const VAULT_WIKI = '05-wiki';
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
/** One place's lessons: its outline, and the texts it was read from (by their paths). */
export interface LessonSource { view: LearnView; text(path: string): string }

/** Whether two names say the same subject: alike but for an article, or one begins with the whole of the other, of two
 *  words at least ("The pinhole camera" and "Pinhole Camera Model"). */
export function sameSubject(a: string, b: string): boolean {
  const words = (s: string) => s.toLocaleLowerCase().replace(/^(?:the|an?)\s+/, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const x = words(a), y = words(b), n = Math.min(x.length, y.length);
  return n > 0 && (n > 1 || x.length === y.length) && x.slice(0, n).join(' ') === y.slice(0, n).join(' ');
}

// ---- the wiki ----
/** A page of the wiki: `path` from the wiki's folder (`vggt/overview.md`), `text` what it holds ('' while it is not read). */
export interface WikiPage { path: string; text: string }

/** The pages of the wiki among the vault's files under `05-wiki`: its markdown files, but the `index.md` a tool writes into
 *  each folder, which is no page; nothing hidden. */
export function wikiFiles(vault: readonly TreeFile[]): { path: string; at: string; stamp: string }[] {
  return vault.flatMap((f) => {
    const path = f.path.startsWith(`${VAULT_WIKI}/`) ? f.path.slice(VAULT_WIKI.length + 1) : '';
    return /\.md$/i.test(path) && chapterName(path).toLowerCase() !== 'index' && !path.split('/').some((p) => p.startsWith('.')) ? [{ path, at: f.path, stamp: `${f.size}/${f.modified_at}` }] : [];
  }).sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** What a wiki page's frontmatter says of it, each '' where it says nothing: `stale` is its `stale_after`. */
export interface WikiFront { title: string; description: string; tags: string[]; status: string; stale: string }
export function wikiFront(text: string): WikiFront {
  const t = text.replaceAll('\r\n', '\n').replace(/^\uFEFF/, ''), front = t.slice(0, t.length - frontmatterBody(t).length);
  const plain = (v: string): string => {
    const x = v.replace(/\s+#.*$/, '').trim();
    if (/^".*"$/.test(x)) { try { return String(JSON.parse(x)); } catch { return x.slice(1, -1); } }
    return /^'.*'$/.test(x) ? x.slice(1, -1).replaceAll("''", "'") : x;
  };
  const field = (key: string): string => { const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(front); return m ? plain(m[1]!) : ''; };
  const list = /^tags:[ \t]*(?:\[(.*)\]|((?:\n[ \t]*-[ \t]+.*)*))/m.exec(front);
  const tags = (list?.[1] ?? '').split(',').concat((list?.[2] ?? '').split('\n').map((l) => l.replace(/^[ \t]*-[ \t]+/, ''))).map(plain).filter(Boolean);
  return { title: field('title'), description: field('description'), tags, status: field('status'), stale: field('stale_after') };
}

/** Today as the wiki's dates are written, by this computer's clock. */
export const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---- Math, the lessons and the wiki as one ----
export const STUDY_NAME = 'Math, lessons and wiki';
/** The start of the ids of the wiki's areas (`wiki/vggt`) and pages (`wiki:vggt/overview.md`). There is no node of the
 *  wiki itself: its top areas, and its pages that lie in no area, hang on the graph's root like a math folder or a lesson. */
export const WIKI = 'wiki';
/** Whether a node is an area of the wiki (`wiki/vggt`). */
export const isWikiArea = (id: string): boolean => id.startsWith(`${WIKI}/`);
export interface Study {
  /** Math's chapters, and master's topics. */
  chapters: readonly ChapterFile[]; topics: readonly MathTopic[];
  /** The merged lessons, and the vault's, their paths under `learn` too. */
  project: LessonSource | null; vault: LessonSource | null;
  /** The wiki's pages. */
  wiki: readonly WikiPage[];
}

/** The math, the lessons and the wiki in one graph. A lesson is linked to the math chapters and topics it names; a wiki
 *  page to the pages it links, and to the math and the lessons that name it or that it names, by a wiki link or by the
 *  same name. `worktrees`: the names of the library project's worktrees, where something is being written; `now`: today,
 *  for the wiki's dates. A folder's id is its address in Math (`math/geometry`), a lesson's its address in Learn
 *  (`learn/basics`), an area's `wiki/<folder>`. */
export function studyGraph({ chapters, topics, project, vault, wiki }: Study, worktrees: readonly string[] = [], now = today()): Graph {
  const nodes = new Map<string, GraphNode & { homes?: string[] }>(), links: [string, string][] = [], linked = new Set<string>();
  nodes.set('', { id: '', name: STUDY_NAME, tone: 'hub', hub: true });
  const under = (id: string, home: string) => { const n = nodes.get(id); if (home && n?.homes && !n.homes.includes(home)) n.homes.push(home); };
  const link = (a: string, b: string) => { const k = [a, b].sort().join('\n'); if (a !== b && !linked.has(k)) { linked.add(k); links.push([a, b]); } };
  /** The wiki links of texts of the math and the lessons, kept until the wiki's pages are known: from which node, to which name. */
  const named: [string, string][] = [];

  // Math: the chapters in their folders, and the topics that have none yet
  const folder = (path: string): string => {
    if (!path) return '';
    const id = `${MATH_ROOT}/${path}`;
    if (!nodes.has(id)) { const cut = path.lastIndexOf('/'); nodes.set(id, { id, name: path.slice(cut + 1), full: path.split('/').join(' / '), tone: 'hub', hub: true, up: folder(cut < 0 ? '' : path.slice(0, cut)) }); }
    return id;
  };
  const math = new Map<string, string>(), wants: [string, string[]][] = [], told = new Map(topics.map((t) => [t.name.toLocaleLowerCase(), t]));
  for (const c of chapters) {
    const name = chapterName(c.path), id = `chapter:${c.path}`, says = chapterLinks(c.text), topic = told.get(name.toLocaleLowerCase());
    nodes.set(id, { id, name, full: `${name} (math chapter)`, words: topic?.scope ?? '', tone: 'under', hub: false, homes: [folder(c.path.includes('/') ? chapterDir(c.path) : '')],
      href: c.vault ? vaultHref(`${VAULT_MATH}/${c.path}`) : docHref(`${MATH_ROOT}/${c.path}`) });
    math.set(name.toLocaleLowerCase(), id);
    wants.push([id, says.links]);
  }
  for (const [id, to] of wants) for (const t of to) { const other = math.get(t.toLocaleLowerCase()); if (other && other !== id) links.push([id, other]); else if (!other) named.push([id, t]); }
  for (const t of topics) {
    if (math.has(t.name.toLocaleLowerCase())) continue;
    const id = `topic:${t.name}`, writing = worktrees.includes(mathWorktree(t.name));
    nodes.set(id, { id, name: t.name, full: `${t.name} (math topic, ${writing ? 'its chapter is being written' : 'no chapter yet'})`, words: t.scope, tone: writing ? 'begun' : 'none', hub: false, homes: [''],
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
    /** The math a text names by its wiki links; the names that are no math wait for the wiki. */
    const cites = (id: string, text: string): string[] => chapterLinks(text).links.flatMap((w) => { const m = math.get(w.toLocaleLowerCase()); if (!m) named.push([id, w]); return m ? [m] : []; });
    for (const c of t.chapters) {
      nodes.set(c.path, { id: c.path, name: lessonName(c), words: `${c.statement} ${t.title}`, tone: learnt.has(c.path) ? 'done' : c.written ? 'under' : 'none', hub: false, homes: [t.path],
        ...(isVault ? c.written ? { href: vaultHref(VAULT_LEARN + c.path.slice(LEARN_ROOT.length)) } : {} : { href: learnHref(c.path) }) });
      for (const id of c.written ? cites(c.path, from.text(c.path)) : []) { under(id, t.path); links.push([c.path, id]); }
    }
    if (t.goal) for (const id of cites(t.path, from.text(t.goal))) under(id, t.path);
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
  wikiPart(wiki, now, { nodes, link, under, named, math, lessons: [...nodes.values()].filter((n) => n.id.startsWith(`${LEARN_ROOT}/`)) });
  return { nodes, top: '', links };
}

interface Joins {
  nodes: Map<string, GraphNode & { homes?: string[] }>;
  link(a: string, b: string): void; under(id: string, home: string): void;
  named: readonly [string, string][]; math: ReadonlyMap<string, string>; lessons: readonly GraphNode[];
}

/** The wiki in the graph: its areas (its folders) on the graph's root beside the math folders and the lessons, each page
 *  in its area (on the root where it lies in no folder), linked to the pages it links. A page joins the math and the lessons where one names the other, by a wiki link (to a page's file name or title,
 *  to a chapter's or topic's name, to a lesson's folder or title) or by the same name (`sameSubject`); it lies then also
 *  under the lesson or the math folder it is joined to, so that it shows from there. A wiki with no page adds nothing. */
function wikiPart(wiki: readonly WikiPage[], now: string, { nodes, link, under, named, math, lessons }: Joins): void {
  if (!wiki.length) return;
  const area = (dir: string): string => {
    if (!dir) return '';
    const id = `${WIKI}/${dir}`;
    if (!nodes.has(id)) { const cut = dir.lastIndexOf('/'); nodes.set(id, { id, name: dir.slice(cut + 1), full: `${dir.split('/').join(' / ')} (wiki area)`, tone: 'hub', hub: true, up: area(cut < 0 ? '' : dir.slice(0, cut)), square: true }); }
    return id;
  };
  const pages: { id: string; dir: string; file: string; title: string; says: string[] }[] = [];
  for (const p of wiki) {
    const f = wikiFront(p.text), file = chapterName(p.path), dir = p.path.includes('/') ? chapterDir(p.path) : '', name = f.title || file, id = `${WIKI}:${p.path}`;
    const stale = /^\d{4}-\d{2}-\d{2}/.test(f.stale) && f.stale.slice(0, 10) < now;
    nodes.set(id, { id, name, tone: stale ? 'stale' : 'wiki', hub: false, homes: [area(dir)], square: true, href: vaultHref(`${VAULT_WIKI}/${p.path}`),
      full: `${name} (wiki page${stale ? `, out of date since ${f.stale.slice(0, 10)}` : ''})${f.description ? `: ${f.description}` : ''}`,
      words: [f.description, ...f.tags, file, f.status].join(' ') });
    pages.push({ id, dir, file, title: name, says: chapterLinks(p.text).links });
  }
  /** A page by a name its links use: the file name in the same area first, then any file name, then a title. */
  const page = (name: string, dir?: string): string | undefined => {
    const n = name.toLocaleLowerCase();
    return (pages.find((p) => p.dir === dir && p.file.toLocaleLowerCase() === n) ?? pages.find((p) => p.file.toLocaleLowerCase() === n) ?? pages.find((p) => p.title.toLocaleLowerCase() === n))?.id;
  };
  /** Where a node of the math or the lessons is a place: a lesson's chapter in its lesson, a chapter in its math folder. */
  const placeOf = (id: string): string => { const n = nodes.get(id); return n?.hub ? id : n?.homes?.[0] ?? ''; };
  const join = (pageId: string, other: string) => { link(pageId, other); under(pageId, placeOf(other)); };
  const lessonBy = (name: string): string | undefined => { const n = name.toLocaleLowerCase(); return lessons.find((l) => l.hub && (l.id.split('/').at(-1)!.toLocaleLowerCase() === n || l.name.toLocaleLowerCase() === n))?.id; };
  for (const p of pages) {
    for (const w of p.says) {
      const to = page(w, p.dir) ?? math.get(w.toLocaleLowerCase()) ?? lessonBy(w);
      if (!to) continue;
      if (to.startsWith(`${WIKI}:`)) link(p.id, to); else join(p.id, to);
    }
    // the same name: a chapter or a topic of the math, a lesson
    for (const [name, id] of math) if (sameSubject(name, p.title)) join(p.id, id);
    for (const l of lessons) if (l.hub && sameSubject(l.name, p.title)) join(p.id, l.id);
  }
  for (const [from, w] of named) { const to = page(w); if (to) join(to, from); }
}
