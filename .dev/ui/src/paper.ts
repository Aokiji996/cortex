// A project's paper, as its page shows it first (ui/projects.tsx, "Paper"): the PDF of each LaTeX
// document of a worktree, which the hub keeps as an item open for master's comments at any time
// (state `standing`, or in review at the last gate), with what the hub says of it (`paper`: the
// document, the PDF's pages) and of its build (`builds`: when it ended). The worktree's page shows
// its own paper the same way. The main checkout is never reviewed: a paper that
// lies there alone, in no worktree, takes no comment, and the page says so in one line. Pure.
//
// Master comments on the paper's sources too (contract, "A comment on a paper's source"): a passage of a `.tex` or `.bib`
// file of a document's folder that is not in review is kept in this browser under the source's own name, bound to the
// source's hash, until the Send, which the hub takes to the paper's PDF. The paper's comments are those of its PDF and
// those of its sources, in one list (`paperDrafts`).
import type { KeptMap } from './drafts.ts';
import { DOCS, docPathOf, partsOf } from './names.ts';
import { entriesIn, type Draft } from './send.ts';
import type { Build, Item, TreeFile } from './types.ts';

/** The items that are a document's PDF, by worktree, then by path. */
export function papersOf(items: readonly Item[]): Item[] {
  return items.filter((x) => !!x.paper && x.kind === 'pdf' && !x.gone)
    .sort((a, b) => (a.worktree < b.worktree ? -1 : a.worktree > b.worktree ? 1 : a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
}

/** The PDFs of the merged docs that stand beside a LaTeX file of their name (`paper/main.pdf` beside `paper/main.tex`):
 *  the paper as merged, which only a worktree's copy of opens to comments. Paths from the `openspec` folder. */
export function mergedPapers(files: readonly TreeFile[]): string[] {
  const at = new Set(files.map((f) => f.path));
  return files.filter((f) => /\.pdf$/i.test(f.path) && at.has(f.path.replace(/\.pdf$/i, '.tex'))).map((f) => f.path).sort();
}

/** The build of a paper's document, among a project's builds: the one of its worktree whose PDF is the item's file. */
export function buildOf(it: Item, builds: readonly Build[]): Build | undefined {
  const path = it.item.slice(it.worktree.length + 1);
  return builds.find((b) => b.worktree === it.worktree && b.pdf === path);
}

/** Where the build of a paper's document stands, in a few words: when it ended, that it is being built, that it failed;
 *  nothing while the hub says nothing of it (it builds none, or not yet read). */
function buildWords(b: Build | undefined, ago: (at: string) => string): string {
  if (!b) return '';
  if (b.state === 'built') return b.since ? `built ${ago(b.since)}` : 'built';
  if (b.state === 'failed') return `its build failed ${ago(b.since)}`;
  return 'being built';
}

/** What a paper's row says after its name: its pages, where its build stands (when it ended, from the hub's `builds`),
 *  and its comments: those sent that wait for the writer, and those of this browser not sent yet. */
export function paperWords(it: Item, unsent: number, ago: (at: string) => string, build?: Build): string {
  const p = it.paper!, sent = it.comments?.length ?? 0;
  const out = [p.pages > 0 ? `${p.pages} ${p.pages === 1 ? 'page' : 'pages'}` : '', buildWords(build, ago)];
  out.push(sent ? `${sent} ${sent === 1 ? 'comment' : 'comments'} with the writer` : 'no comment with the writer');
  if (unsent) out.push(`${unsent} not sent`);
  return out.filter(Boolean).join(' · ');
}

/** The document's path inside the `openspec` folder, as a row names it. */
export const paperName = (it: Item): string => docPathOf(it.item) ?? it.item;

/** A file of a paper a comment may name: a `.tex` or `.bib` file. */
export const isPaperSource = (path: string): boolean => /\.(tex|bib)$/i.test(path);

/** The folder of a paper's document, from the worktree's top, with its closing slash: what holds its sources. */
export const paperFolder = (it: Item): string => { const d = it.paper?.document ?? ''; return d.slice(0, d.lastIndexOf('/') + 1); };

/** The paper a source of a worktree that is not in review belongs to: the item of the PDF of the document whose folder
 *  holds it, the deepest such folder, as the hub finds a latex item's compiled PDF. `pdf`, the PDF the page found by the
 *  hub's rule once the source was read (`documentPdf` in src/store-open.ts), decides it: a PDF that is no paper's item
 *  leaves the source read only. Null for a source in review, a file of the merged docs, any other file. */
export function paperOfSource(items: readonly Item[], item: string, pdf?: string): Item | null {
  const { worktree, path } = partsOf(item);
  if (!worktree || !path.startsWith(DOCS) || !isPaperSource(path) || items.some((x) => x.item === item)) return null;
  const papers = papersOf(items).filter((x) => x.worktree === worktree && path.startsWith(paperFolder(x)));
  if (pdf) return papers.find((x) => x.item === pdf) ?? null;
  return [...papers].sort((a, b) => paperFolder(b).length - paperFolder(a).length || (a.item < b.item ? -1 : 1))[0] ?? null;
}

/** One unsent comment of a paper: the entry it is kept under (`item`: the PDF's, or a source's), and for a passage of a
 *  source the source's path from the worktree's top (`file`). */
export interface PaperDraft { item: string; draft: Draft; file?: string }

/** Master's unsent comments on a paper: on its PDF, and on passages of its sources that are not in review, in the order
 *  they were written. What is held back (its item left review) is not among them. */
export function paperDrafts(project: string, pdf: Item, items: readonly Item[], all?: KeptMap): PaperDraft[] {
  const out: PaperDraft[] = [];
  for (const { item, entry } of entriesIn(project, all)) {
    if (entry.gone) continue;
    const source = item !== pdf.item && paperOfSource(items, item)?.item === pdf.item;
    if (item !== pdf.item && !source) continue;
    for (const d of entry.list) out.push({ item, draft: d, ...(source ? { file: partsOf(item).path } : {}) });
  }
  return out.sort((a, b) => (a.draft.at ?? 0) - (b.draft.at ?? 0));
}
