// What the Library and Math show, worked out from the answers alone: their addresses, the links out of the page
// (Zotero, the web, Obsidian for a task's report), a paper's state and press, its flags, the search, and Math's
// chapters. No DOM: the rules are unit-tested (test/read/unit/read-data.test.ts).
import { docName } from '../names.ts';
import { formatRoute } from '../route.ts';
import type { Item, Project, Worktree } from '../types.ts';
import type { Collection, DocsTree, Own, Paper, Status } from './types.ts';

const enc = encodeURIComponent;

/** The project the read views show: its reads, its math chapters and its lessons, and the Console's tasks. */
export const LIBRARY = 'library';
/** Where a paper's reads lie in the project's `openspec` folder. */
export const PAPERS_ROOT = 'papers';

/** Whether the hub lists the library project with its folder there. */
export const libraryThere = (projects: readonly Pick<Project, 'id' | 'there'>[]): boolean => projects.some((p) => p.id === LIBRARY && p.there);

// ---- addresses of the views ----
/** A file of the library project's merged docs, read only: `path` from its `openspec` folder. */
export const docHref = (path: string): string => formatRoute({ view: 'item', project: LIBRARY, item: docName('', path) });
/** A paper's read as the merged file. */
export const readHref = (read: { path: string }): string => docHref(`${PAPERS_ROOT}/${read.path}`);
/** The Library, a paper's entry (`key`), with the filters of `query`. */
export const libraryHref = (query?: URLSearchParams, key?: string): string =>
  `#/read/library${key ? `/${enc(key)}` : ''}${query?.size ? `?${query.toString()}` : ''}`;
/** Math, showing one folder (`dir`) or all chapters. */
export const mathHref = (dir = '', more?: URLSearchParams): string => {
  const q = new URLSearchParams(more);
  if (dir) q.set('dir', dir); else q.delete('dir');
  return `#/read/math${q.size ? `?${q.toString()}` : ''}`;
};

/** The path an entry's address names after the entry (`rest`), decoded part by part; '' for none, null for one that
 *  does not read (a part that does not decode, holds a `/` or a backslash, is empty, `.`, `..` or hidden). */
export function restPath(rest: string | undefined): string | null {
  if (!rest) return '';
  const out: string[] = [];
  for (const part of rest.split('/')) {
    let p: string;
    try { p = decodeURIComponent(part); } catch { return null; }
    if (!p || p.startsWith('.') || /[/\\\0]/.test(p)) return null;
    out.push(p);
  }
  return out.join('/');
}

// ---- links out of the page ----
/** A note of the vault in Obsidian (a task's report names one): the vault by its folder's name, the file without `.md`,
 *  opened at `heading` when one is named (Obsidian takes it after `#` in the file's name). '' without a vault. */
export const obsidianLink = (vault: string, path: string, heading = ''): string =>
  vault ? `obsidian://open?vault=${enc(vault)}&file=${enc(path.replace(/\.md$/i, '') + (heading ? `#${heading}` : ''))}` : '';
/** A paper in Zotero: its PDF opened, or the item selected when it has none. */
export const paperLink = (p: Pick<Paper, 'key' | 'pdf'>): string => `zotero://${p.pdf ? 'open-pdf' : 'select'}/library/items/${enc(p.pdf || p.key)}`;
/** A web address as it is, or '' for anything else. */
export const webLink = (url: string | undefined): string => (url && /^https?:\/\//i.test(url) ? url : '');

// ---- papers ----
/** Where a paper's note stands. Whether master has read the paper is another matter: that is master's own
 *  mark (STATUS_WORDS). */
export const STATE_WORDS = {
  no_note: 'No note', asked: 'Asked for', reading: 'Being written', review: 'In review', sent_back: 'Sent back', empty: 'Empty note', read: 'Has note',
} as const;
export type PaperState = keyof typeof STATE_WORDS;

/** Master's mark on a paper, as the page says it. Only master sets it. */
export const STATUS_WORDS: Record<Status, string> = { 'no read': 'No read', reading: 'Reading', finished: 'Read' };
export const STATUSES = Object.keys(STATUS_WORDS) as Status[];

/** Master's two rates of a paper, as the page says them, and what each may be; 0 is none. */
export const RATE_WORDS = { rate: 'Rate', interesting_rate: 'Interest' } as const;
export const RATES = Array.from({ length: 10 }, (_, i) => i + 1);
/** The rates master gave a paper, in one line: `Rate 8 · Interest 7`, or ''. */
export const ratesLine = (p: Partial<Pick<Own, 'rate' | 'interesting_rate'>>): string =>
  (['rate', 'interesting_rate'] as const).filter((f) => p[f]).map((f) => `${RATE_WORDS[f]} ${p[f]}`).join(' · ');

/** A name as a worktree's name holds it: a character it cannot hold is written `-` (the coordinator's own rule). */
export const worktreeName = (name: string): string => name.replace(/[^A-Za-z0-9._-]/g, '-');

/** The worktree a paper's read is written in: `read-<citekey>`, or in a race with the agent's type after it (`-cc`,
 *  `-cx`, `-ag`). '' when none is there. */
export function readWorktree(citekey: string, worktrees: readonly Pick<Worktree, 'name'>[]): string {
  if (!citekey) return '';
  const base = `read-${worktreeName(citekey)}`;
  return worktrees.find((w) => ['', '-cc', '-cx', '-ag'].some((t) => w.name === base + t))?.name ?? '';
}

/** The item of a paper's read in review or sent back: the one of a worktree whose file is `openspec/papers/<citekey>.md`. */
export const readItem = <T extends Pick<Item, 'item' | 'state'>>(citekey: string, items: readonly T[]): T | undefined =>
  (citekey ? items.find((i) => (i.state === 'needs_review' || i.state === 'commented') && !i.item.startsWith(':') && i.item.endsWith(`:openspec/${PAPERS_ROOT}/${citekey}.md`)) : undefined);

/** A paper's state: In review or Sent back from its read's item in a worktree (`needs_review`, `commented`); Being
 *  written while a worktree of its read is there (`reading`); Asked for while this tab remembers that master asked the
 *  coordinator for it (`asked`); else Has note when its merged read's Contents is filled, Empty note when it is not,
 *  and No note when it has no merged read. */
export function paperState(p: Pick<Paper, 'read'>, item?: Pick<Item, 'state'>, reading = false, asked = false): PaperState {
  if (item?.state === 'needs_review') return 'review';
  if (item?.state === 'commented') return 'sent_back';
  if (reading) return 'reading';
  if (asked) return 'asked';
  return !p.read ? 'no_note' : p.read.contents === 'filled' ? 'read' : 'empty';
}

/** An agent by its name alone (`library/j-12` is `j-12`). */
export const takerName = (by: string): string => by.slice(by.lastIndexOf('/') + 1);

/** What the Library shows as a paper's press: the venue the venue watch found for an arXiv paper (with why), else
 *  Zotero's venue, else arXiv for an arXiv paper. */
export function press(p: Pick<Paper, 'arxiv' | 'venue' | 'watch'>): { name: string; title?: string } {
  const arxiv = !!p.arxiv && (!p.venue || /\barxiv\b/i.test(p.venue));
  if (p.watch?.venue && !p.watch.gone && arxiv) {
    return {
      name: [p.watch.venue, p.watch.year].filter((x) => x != null && x !== '').join(' '),
      title: `arXiv on Zotero; venue found by the venue watch${p.watch.source ? ` (${p.watch.source})` : ''}`,
    };
  }
  return { name: p.venue || (p.arxiv ? 'arXiv' : '') };
}

/** A paper's DOI, or '' when it only says the arXiv number again (`10.48550/arXiv.<number>`). */
export const ownDoi = (p: Pick<Paper, 'doi' | 'arxiv'>): string => (p.arxiv && p.doi.toLowerCase() === `10.48550/arxiv.${p.arxiv}`.toLowerCase() ? '' : p.doi);

/** A read's core components, one per line, without their bullets. */
export const components = (value = ''): string[] => value.split('\n').map((l) => l.trim().replace(/^[-*+]\s+/, '')).filter(Boolean);

/** Whether a paper holds every word of the search, in its title, authors, venue, press, year or citekey. */
export function paperSearch(p: Paper, query: string): boolean {
  const hay = [p.title, ...p.authors, p.venue, press(p).name, p.watch?.venue, p.year, p.citekey].join(' ').toLocaleLowerCase();
  return query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** A collection and every collection under it. */
export function descendants(key: string, collections: readonly Collection[]): Set<string> {
  const out = new Set<string>(key ? [key] : []), children = new Map<string, string[]>();
  for (const c of collections) children.set(c.parent, [...(children.get(c.parent) ?? []), c.key]);
  for (const parent of out) for (const child of children.get(parent) ?? []) out.add(child);
  return out;
}

/** The flags a paper may carry; the read's only when the index reads the reads folder. */
export const FLAGS = [
  { key: 'pdf', label: 'No PDF', has: (p: Paper) => !p.pdf },
  { key: 'citekey', label: 'No citekey', has: (p: Paper) => !p.citekey },
  { key: 'read', label: 'No note', has: (p: Paper) => !p.read },
  { key: 'reads', label: 'Two or more notes', has: (p: Paper) => p.reads > 1 },
  { key: 'contents', label: 'Broken section marks', has: (p: Paper) => p.read?.contents === 'bad' },
] as const;
export type FlagKey = (typeof FLAGS)[number]['key'];

// ---- Math ----
export const MATH_ROOT = 'math';
/** The worktree a math chapter is written in: `math-<topic>`, the topic in lower case with hyphens. */
export const mathWorktree = (topic: string): string => `math-${worktreeName(topic.trim().toLocaleLowerCase().replace(/\s+/g, '-'))}`;
/** Math's chapters: every markdown file of the folder but its `topics.md`. */
export const chaptersOf = (tree: Pick<DocsTree, 'files'>) =>
  tree.files.filter((f) => /\.md$/i.test(f.path) && f.path.split('/').at(-1)!.toLowerCase() !== 'topics.md');
export const chapterDir = (path: string): string => path.slice(0, path.lastIndexOf('/'));
export const chapterName = (path: string): string => path.split('/').at(-1)!.replace(/\.md$/i, '');

/** How many chapters each folder holds, its sub-folders' included. */
export function folderCounts(tree: Pick<DocsTree, 'files'>, root = MATH_ROOT): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of chaptersOf(tree)) {
    for (let at = chapterDir(f.path); at.startsWith(root + '/'); at = chapterDir(at)) counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  return counts;
}
