// The item under review: what is read of it for its review, kept fresh, and let go. The Store calls
// these functions; the views see only the store's `open`.
//
// What is read, by what the file is:
//
// | The file | What is read |
// |---|---|
// | markdown, latex, a text (`text`) | its bytes as text; what it is compared with (src/compare.ts): what master approved (a drawn doc's text by `file?base=1`, any other text's `diff`), or, never approved, the baseline (`X-Hub-Base`; 404: new, shown whole); for a latex item the PDF of the document it belongs to (`file?compiled=1`: a section's is the whole paper's, named in `X-Hub-Compiled`) |
// | a text over 5 MB (`TEXT_LIMIT`) | not read: its size and its hash (from the tree's size and a `HEAD`), so it can still be decided |
// | pdf | its bytes; the PDF master approved |
// | image | its bytes, and what it is compared with (src/compare.ts): what master approved of it, or, never approved, the baseline (`file?base=1`) |
// | a file the page does not draw (`other`) | nothing: its name and size |
// | a deleted file (`gone`) | what it held (`file?base=1`), drawn read only; its hash is `gone` |
// | evidence | as its kind; read and commented on, never decided on |
// | outer, code | nothing |
//
// Beside a latex item in review the build of its document is read too (`readBuild`: `builds?item=`), at
// its open and at each `builds.changed` of its worktree; a build that ended has the PDF read again.
//
// A file of an `openspec` folder that is not in review (a file of the merged docs, or of a worktree: one
// that did not change, or evidence) is read through `doc`, with no diff, and shown read only.
// `readItem` is plain (an Api in, an Open out) and tested without a browser.
import { Api, ApiFailure } from './api.ts';
import { firstBuild, sameBuild } from './build.ts';
import { commentedPdfOf } from './commented.ts';
import { compareWith, type Against } from './compare.ts';
import { docName, docPathOf, treeKey, worktreeOf } from './names.ts';
import { isMd } from './text.ts';
import { besidePdf, kindOfPath } from './tree.ts';
import { unifiedDiff } from './difftext.ts';
import type { Item, Kind, PdfBase, TreeFile } from './types.ts';
import type { Store } from './store.ts';
import { bindDrafts, keptDrafts, paperOfOpen, settleSent } from './store-decide.ts';

/** What the review draws a file as: an item's kind, or `other` for a file of the `openspec` folder the page does not draw. */
export type OpenKind = Kind | 'other';

/** The item under review: what was read of it, and when. `n` counts the reads, so a viewer draws anew when it changes. */
export interface Open {
  project: string; item: string; kind: OpenKind;
  /** `none`: nothing is read of a file the page does not draw (`other`). */
  status: 'loading' | 'ready' | 'failed' | 'none'; why?: string;
  bytes?: ArrayBuffer; text?: string; hash?: string;
  /** The item's base when it was read: the diff is since this approval. */
  base: string;
  /** The diff since `base` (or since the baseline); left out when there is nothing to compare with, and for a drawn doc,
   *  which reads `before`. */
  diff?: string;
  /** A drawn markdown doc's text as it is compared with (`file?base=1`); left out when there is none or it is not read. */
  before?: string;
  /** What the file shown is compared with: `approved`, `baseline`, `commented` (the text kept at a Send of comments), or
   *  `new` (never approved and not in the baseline: shown whole). Left out when nothing is compared. */
  baseFrom?: 'approved' | 'baseline' | 'commented' | 'new';
  /** The PDF a latex item is reviewed beside, or the name of the one that is missing. `path`: the PDF's name as the page
   *  names a file (src/names.ts): the whole document's for a section (`…/paper/main.pdf`), else the PDF of the item's
   *  own name. */
  compiled?: { bytes: ArrayBuffer; stale: boolean; hash: string; path: string } | { missing: string };
  /** The PDF master approved, to compare the PDF shown with: a pdf item's base, or the PDF kept beside a latex item at
   *  its approval; or why there is none. Left out for a doc not in review. */
  pdfBase?: PdfBase;
  /** A picture's bytes as it is compared with (`baseFrom`: as master approved it, or in the baseline); null when master
   *  approved it and the hub keeps none. Left out when nothing is compared. */
  pictureBase?: { bytes: ArrayBuffer; hash: string } | null;
  /** A text too large to draw: its size in bytes. Its hash is read, so it can still be decided. */
  tooLarge?: number;
  /** The size of a file the page does not draw (`other`). */
  size?: number;
  /** The file was deleted: what it held is shown read only, and the decision is on the deletion. */
  gone?: boolean;
  /** A file of an evidence folder: read and commented on, never decided on. */
  evidence?: boolean;
  /** A picture the page could not show as it is: not drawn at all (`undrawn`: cut short, damaged, too large), or drawn
   *  as one flat colour (`flat`). Its approval is master's press of the button ("Approve unseen", "Approve as drawn"),
   *  never the key `a`. Set by the picture's viewer once it looked. */
  unseen?: 'undrawn' | 'flat';
  /** The file changed on disk since it was read, and an unsent comment or the composer held the reload back. */
  stale: boolean;
  /** A doc of the `openspec` folder that is not in review, read through `doc`: shown, never decided on. */
  ro: boolean;
  /** This read's number, its own among all the reads of the store: another number, another read (also of the same item). */
  n: number;
}

/** A text larger than this is named and not drawn. */
export const TEXT_LIMIT = 5 * 1024 * 1024;

/** Why a text too large is not drawn. */
export const tooLargeWhy = (size: number): string => `It is ${(size / 1048576).toFixed(1)} MB, and the page draws up to 5 MB.`;

/** How the page draws a file of the `openspec` folder that is not in review: by its ending, and, where the hub names its type,
 *  a picture as a picture and any other file it does not draw as `other`. Null: not in the tree. */
export function kindOfFile(f: TreeFile | undefined): OpenKind | null {
  if (!f) return null;
  const byEnding = kindOfPath(f.path);
  if (f.type === 'image') return 'image';
  if (f.type === 'other') return byEnding ?? 'other';
  if (f.type === 'text') return byEnding ?? 'text';
  return byEnding;
}

/** What `readItem` reads: the item in review (`row`), or none for a file that is not in review; the files of the tree it
 *  lies in (its worktree's, or the merged docs'), as read; the Open to start from; and, for a test, what it is compared
 *  with. */
export interface ReadWhat { project: string; item: string; kind: OpenKind; row?: Item; files: readonly TreeFile[]; start: Open; against?: Against }

const is404 = (e: unknown): boolean => e instanceof ApiFailure && e.status === 404;
const decode = (b: ArrayBuffer): string => new TextDecoder('utf-8').decode(b);

/** Reads what the review of one file draws. Never throws: a file that cannot be read is an Open that says why. */
export async function readItem(api: Api, w: ReadWhat): Promise<Open> {
  const { project, item, kind, row, start } = w, ro = !row;
  if (kind === 'outer' || kind === 'code') return { ...start, status: 'ready' };
  const wt = worktreeOf(item), listed = w.files.find((f) => f.path === docPathOf(item));
  if (kind === 'other') return { ...start, status: 'none', size: listed?.size ?? 0 };
  const open: Open = { ...start, status: 'ready' };
  if (row?.state === 'evidence') open.evidence = true;
  try {
    if (row?.gone) return await readGone(api, project, item, open);
    // the approved PDF is read beside the file; it never fails the open
    const pdfBase = !ro && row && (kind === 'pdf' || kind === 'latex') ? pdfBaseOf(api, project, item, kind, row) : null;
    const text = kind !== 'pdf' && kind !== 'image';
    if (text && listed && listed.size > TEXT_LIMIT) {      // too large to draw: only its hash is read
      open.hash = ro ? await api.docHash(project, item) : (await api.fileHead(project, item)).hash;
      return { ...open, status: 'failed', why: tooLargeWhy(listed.size), tooLarge: listed.size };
    }
    const f = ro ? await api.docBytes(project, item) : await api.fileBytes(project, item);
    open.bytes = f.bytes; open.hash = f.hash;
    if (kind === 'image') {
      if (row) await readPictureBase(api, open, row, w.against ?? await compareWith(row));
    } else if (text) {
      if (f.bytes.byteLength > TEXT_LIMIT) { open.status = 'failed'; open.why = tooLargeWhy(f.bytes.byteLength); open.tooLarge = f.bytes.byteLength; }
      else open.text = decode(f.bytes);
      if (row) await readCompared(api, open, row, kind, w.against ?? await compareWith(row));
    }
    if (kind === 'latex' && ro) {
      const pdf = await documentPdf(api, project, w.files, item, open.text ?? ''), name = docName(wt, pdf.path);
      if (pdf.listed) {
        const c = await api.docBytes(project, name).catch((e) => { if (is404(e)) return null; throw e; });
        open.compiled = c ? { bytes: c.bytes, stale: pdf.older, hash: c.hash, path: name } : { missing: name };
      } else open.compiled = { missing: name };
    } else if (kind === 'latex') {
      try {
        const c = await api.fileBytes(project, item, { compiled: true });
        open.compiled = { bytes: c.bytes, stale: c.stale, hash: c.hash, path: c.compiled ? `${wt}:${c.compiled}` : ownPdf(item) };
      } catch (e) {
        if (!is404(e)) throw e;
        open.compiled = { missing: ownPdf(item) };
      }
    }
    if (pdfBase) {
      const b = await pdfBase;
      open.pdfBase = b;
      // a pdf item never approved, compared with the PDF at the merge base: its changes are counted "since the merge base"
      if (kind === 'pdf' && 'bytes' in b && b.from) open.baseFrom = b.from;
    }
    return open;
  } catch (e) {
    return { ...start, status: 'failed', why: e instanceof Error ? e.message : String(e) };
  }
}

/** The PDF of a LaTeX source's own name beside it. */
export const ownPdf = (item: string): string => item.replace(/\.[^./]*$/, '') + '.pdf';

const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A LaTeX source without its comments (a `%` that no `\` stands before, to the line's end), as the hub reads it. */
const uncommented = (source: string): string => source.split('\n').map((line) => {
  for (let i = 0; i < line.length; i++) if (line[i] === '%' && (i === 0 || line[i - 1] !== '\\')) return line.slice(0, i);
  return line;
}).join('\n');

/** A path as Go's `path.Clean` leaves it: no `.` part, no doubled or closing slash, a `..` taken with the part before it. */
function cleanPath(p: string): string {
  const rooted = p.startsWith('/'), out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.length && out[out.length - 1] !== '..') out.pop();
    else if (!rooted) out.push('..');
  }
  return rooted ? '/' + out.join('/') : out.join('/') || '.';
}

/** Whether a LaTeX source (its comments taken out) names the file `want`, a path from the source's folder without its
 *  ending, in braces, however it is spelt there: with spaces around it, a leading `./`, the `.tex` ending, or its folder
 *  and its name in two braces (`\import{sections/}{02-method}`). The hub's rule (its `namesFile`), step for step. */
export function namesFile(text: string, want: string): boolean {
  let folder = '';      // the braces just before, when they name a folder
  for (let at = 0; ;) {
    const open = text.indexOf('{', at);
    if (open < 0) return false;
    if (text.slice(at, open).trim() !== '') folder = '';      // something stands between the two braces
    at = open + 1;
    let end = at;
    while (end < text.length && text[end] !== '{' && text[end] !== '}') end++;
    if (end === text.length) return false;
    if (text[end] === '{') { folder = ''; continue; }      // braces inside braces: the inner ones are looked at by themselves
    const name = text.slice(at, end).trim();
    at = end + 1;
    for (const n of [name, folder + name]) if (cleanPath(n).replace(/\.tex$/, '') === want) return true;
    folder = name.endsWith('/') ? name : '';
  }
}

/** How many `.tex` files of one folder are read to find the document: the hub's bound. */
const DOCUMENT_LOOK = 64;

/** The PDF a LaTeX source that is not in review is shown beside, found as the hub finds an item's (contract, "A latex
 *  item's compiled PDF"): walking up from the source's folder to the `openspec` folder, the first folder that holds a document, a
 *  `.tex` with `\documentclass` outside a comment and a PDF of that file's name beside it. Of several documents in one
 *  folder, two steps, taken by name: the source itself when it is one, or the one that names the source in braces by its
 *  path from that folder (`namesFile`: `{sections/02-method}`), whichever comes first; else the first by name. A section
 *  `paper/sections/02-method.tex` gives `paper/main.pdf`. Where there is no document, the PDF of the source's own name.
 *  `item` is the source's name, `files` the tree it lies in; the answer's `path` is the PDF's path in that tree.
 *  `older`: the PDF was built before the source last changed. */
export async function documentPdf(api: Api, project: string, files: readonly TreeFile[], item: string, text: string): Promise<{ path: string; listed: boolean; older: boolean }> {
  const wt = worktreeOf(item), own = docPathOf(item) ?? '';
  const at = new Map(files.map((f) => [f.path, f])), tex = at.get(own), stem = own.replace(/\.[^./]*$/, '');
  const found = (pdf: TreeFile) => ({ path: pdf.path, listed: true, older: !!tex && pdf.modified_at < tex.modified_at });
  for (let dir = folderOf(own); ; dir = folderOf(dir)) {
    const want = dir ? stem.slice(dir.length + 1) : stem;
    const sources = files.filter((f) => /\.tex$/i.test(f.path) && folderOf(f.path) === dir && f.size <= TEXT_LIMIT && at.has(ownPdf(f.path)))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).slice(0, DOCUMENT_LOOK);
    let first: TreeFile | undefined;
    for (const f of sources) {
      const source = uncommented(f.path === own ? text : await api.docBytes(project, docName(wt, f.path)).then((b) => decode(b.bytes), () => ''));
      if (!source.includes('\\documentclass')) continue;
      const pdf = at.get(ownPdf(f.path))!;
      if (f.path === own || namesFile(source, want)) return found(pdf);
      first ??= pdf;
    }
    if (first) return found(first);
    if (!dir) break;
  }
  return besidePdf(files, own);
}

/** What a text is compared with, read into the Open: the approved text of a drawn doc, the hub's diff of any other, the
 *  baseline of a file never approved (or nothing for a new one), or the text kept at a Send of comments. */
async function readCompared(api: Api, open: Open, row: Item, kind: OpenKind, against: Against): Promise<void> {
  const drawn = kind === 'markdown' && isMd(row.item);
  switch (against.against) {
    case 'approved':
      open.baseFrom = 'approved';
      if (drawn) open.before = await approvedText(api, row.project, row.item);
      else open.diff = await api.diff(row.project, row.item);
      return;
    case 'baseline': {
      const b = await api.fileBytes(row.project, row.item, { base: true }).catch((e) => { if (is404(e)) return null; throw e; });
      if (!b) { open.baseFrom = 'new'; return; }
      open.baseFrom = 'baseline';
      if (drawn) open.before = b.bytes.byteLength > TEXT_LIMIT ? undefined : decode(b.bytes);
      else open.diff = await api.diff(row.project, row.item);
      return;
    }
    case 'commented':
      open.baseFrom = 'commented';
      if (drawn) open.before = against.text;
      else if (open.text !== undefined) open.diff = unifiedDiff(against.text, open.text);
      return;
    case 'new':
      open.baseFrom = 'new';
      return;
    case 'none':
      return;
  }
}

/** A deleted file: what it held, as master is to decide on its deletion. */
async function readGone(api: Api, project: string, item: string, open: Open): Promise<Open> {
  const b = await api.fileBytes(project, item, { base: true });
  open.gone = true; open.hash = 'gone'; open.bytes = b.bytes;
  if (open.kind !== 'pdf' && open.kind !== 'image') {
    if (b.bytes.byteLength > TEXT_LIMIT) return { ...open, status: 'failed', why: tooLargeWhy(b.bytes.byteLength), tooLarge: b.bytes.byteLength };
    open.text = decode(b.bytes);
  }
  return open;
}

/** What a picture is compared with, read into the Open: the bytes master approved (null when the hub keeps none), or,
 *  never approved, the picture in the baseline (none for a new one). */
async function readPictureBase(api: Api, open: Open, row: Item, against: Against): Promise<void> {
  if (against.against === 'approved') { open.baseFrom = 'approved'; open.pictureBase = await baseBytes(api, row.project, row.item); return; }
  if (against.against === 'new') { open.baseFrom = 'new'; return; }
  if (against.against !== 'baseline') return;
  const b = await baseBytes(api, row.project, row.item);
  open.baseFrom = b ? 'baseline' : 'new';
  if (b) open.pictureBase = b;
}

/** A picture's bytes as master approved them; null when the hub keeps none. */
async function baseBytes(api: Api, project: string, item: string): Promise<{ bytes: ArrayBuffer; hash: string } | null> {
  try {
    const b = await api.fileBytes(project, item, { base: true });
    return { bytes: b.bytes, hash: b.hash };
  } catch (e) {
    if (is404(e)) return null;
    throw e;
  }
}

/** The PDF a pdf item (its base) or a latex item (the PDF kept beside it at its approval) is compared with: for a paper's
 *  PDF open for comments, the one this browser kept when master's comments on it were sent, once the PDF changed since
 *  (`from: 'commented'`); else the one master approved; or, never approved, the one at the merge base (`compiled=1&base=1` answering `X-Hub-Base:
 *  baseline`), asked only when the hub says the file stands there (`baseline`). A latex item never approved with no PDF
 *  at the merge base says so (`none: 'baseline'`); a pdf item says it is a first review. */
async function pdfBaseOf(api: Api, project: string, item: string, kind: 'pdf' | 'latex', row: Item): Promise<PdfBase> {
  if (row.state === 'standing') {                        // a paper's PDF: compared with the one master commented on, when it changed since
    const kept = await Promise.race([commentedPdfOf(project, item).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1000))]);
    if (kept && row.hash && kept.hash !== row.hash) return { bytes: kept.bytes, hash: kept.hash, from: 'commented' };
  }
  const never = !row.base;
  if (never && row.baseline !== true) return { none: kind === 'latex' && row.baseline === false ? 'baseline' : 'first' };
  try {
    const b = await api.fileBytes(project, item, kind === 'latex' ? { compiled: true, base: true } : { base: true });
    return never ? { bytes: b.bytes, hash: b.hash, from: 'baseline' } : { bytes: b.bytes, hash: b.hash };
  } catch (e) {
    if (is404(e)) return { none: never ? (kind === 'latex' ? 'baseline' : 'first') : kind === 'latex' ? 'not-kept' : 'first' };
    return { failed: e instanceof Error ? e.message.replace(/\.$/, '') : String(e) };
  }
}

/** The bytes master last approved, as text; undefined when the hub kept none or they are too large to draw. */
async function approvedText(api: Api, project: string, item: string): Promise<string | undefined> {
  try {
    const b = await api.fileBytes(project, item, { base: true });
    return b.bytes.byteLength > TEXT_LIMIT ? undefined : decode(b.bytes);
  } catch (e) {
    if (is404(e)) return undefined;
    throw e;
  }
}

// ---- the store's open item ----

/** The files of the tree a name lies in (its worktree's, or the merged docs'), as the store holds them. */
export const filesOf = (store: Store, project: string, item: string): readonly TreeFile[] => store.state.trees[treeKey(project, worktreeOf(item))]?.files ?? [];

/** A file that is not in review: the tree it lies in lists it, with an ending the page draws or a type the hub names. */
export function readOnlyKind(store: Store, project: string, item: string): OpenKind | null {
  const s = store.state, path = docPathOf(item);
  if (!path || s.items[project]?.some((x) => x.item === item)) return null;
  return kindOfFile(filesOf(store, project, item).find((f) => f.path === path));
}

/** Reads the item for its review. `again`: a reload of the item already open, which keeps it shown meanwhile and keeps
 *  its unsent comments. `by`: the review that opens it, which alone closes it again. */
export async function openItem(store: Store, project: string, item: string, again = false, by?: object): Promise<void> {
  const row = store.state.items[project]?.find((x) => x.item === item);
  const kind = row ? row.kind : readOnlyKind(store, project, item), ro = !row;
  if (!kind) return;
  if (by) store.openBy = by;
  // `n` names this read among all the store's: a look at the file that answers late (`checkOpen`), a refused decision or
  // a picture's viewer knows by it that another read, of this item or the next, is shown by now
  const n = ++store.openSeq, prev = store.state.open;
  const start: Open = { project, item, kind, status: 'loading', base: row?.base ?? '', stale: false, ro, n };
  if (!again || !prev || prev.project !== project || prev.item !== item || prev.ro !== ro) { store.set({ open: start, drafts: keptDrafts(project, item), build: null }); settleSent(store, project); }
  if (kind === 'outer' || kind === 'code') { store.set({ open: { ...start, status: 'ready' } }); return; }
  const open = await readItem(store.api, { project, item, kind, ...(row ? { row } : {}), files: filesOf(store, project, item), start });
  if (n !== store.openSeq) return;
  store.set({ open });
  bindDrafts(store);                                     // what master keeps unsent on it is bound to the bytes now shown
  if (kind === 'latex' && !ro && !again) void readBuild(store);
}

/** Reads the build of the document the open latex item belongs to (contract, "Builds") into the store's `build`.
 *  `ended`: the stream said a build changed, so a document that is built now has a new PDF beside it, which is read
 *  again as any change of the file is (`checkOpen`: at once, or, where an unsent comment waits, said with Reload). A hub
 *  that knows no builds (an older one answers 404), or builds none, leaves nothing to say: never an error. */
export async function readBuild(store: Store, ended = false): Promise<void> {
  const o = store.state.open;
  if (!o || o.kind !== 'latex' || o.ro || o.gone) { if (store.state.build) store.set({ build: null }); return; }
  const seq = ++store.buildSeq, was = store.state.build;
  const b = await store.api.builds(o.project, { item: o.item }).then(firstBuild, () => null);
  const now = store.state.open;
  if (seq !== store.buildSeq || !now || now.project !== o.project || now.item !== o.item || now.ro) return;      // a later read, or another item, is shown by now
  if (!sameBuild(was, b)) store.set({ build: b });
  if (b?.state !== 'built' || !(ended || (was && was.state !== 'built'))) return;
  for (let i = 0; i < 40 && (store.checking || store.state.open?.status === 'loading'); i++) await new Promise((r) => setTimeout(r, 50));      // a look or a read on its way ends first
  const cur = store.state.open;
  if (seq !== store.buildSeq || !cur || cur.project !== o.project || cur.item !== o.item || cur.status !== 'ready') return;
  if (cur.compiled && 'missing' in cur.compiled) {       // no PDF was beside it: the first build put one
    if (!store.state.drafts.length && !store.state.composing) await openItem(store, cur.project, cur.item, true);
    else if (!cur.stale) store.set({ open: { ...cur, stale: true } });
  } else await checkOpen(store);
}

/** Master left the review. `by`: the review that leaves; it closes only what it opened. Preact runs the close of a review
 *  that is gone after the paint, and the next review may have opened its own item by then: that one stays. */
export function closeItem(store: Store, by?: object): void {
  if (by && store.openBy !== by) return;
  store.openBy = null;
  store.openSeq++;
  if (store.state.open || store.state.composing || store.state.build) store.set({ open: null, drafts: [], composing: false, build: null });
}

/** Whether the open item's file is still what was read. Another hash with no unsent comment and no comment being written
 *  reloads it at once; otherwise the review says so and offers Reload. */
export async function checkOpen(store: Store): Promise<void> {
  const o = store.state.open;
  const row = o ? store.state.items[o.project]?.find((x) => x.item === o.item) : undefined;
  if (!o || (!row && !o.ro) || o.status === 'loading' || o.status === 'none' || o.kind === 'outer' || o.kind === 'code' || o.gone || store.checking) return;      // an item that left review is said by the lists
  store.checking = true;
  try {
    const hash = o.ro ? await store.api.docHash(o.project, o.item) : await store.api.fileHash(o.project, o.item);
    const had = o.compiled && 'hash' in o.compiled ? o.compiled.hash : '';
    const files = filesOf(store, o.project, o.item), wt = worktreeOf(o.item);
    // a read-only source: the PDF it is shown beside, by its name, and whether the tree lists it
    const own = besidePdf(files, docPathOf(o.item) ?? '');
    const beside = !o.ro ? null : o.compiled && 'path' in o.compiled ? { path: o.compiled.path, listed: files.some((f) => f.path === docPathOf((o.compiled as { path: string }).path)) } : { path: docName(wt, own.path), listed: own.listed };
    const pdf = !had ? '' : beside ? await store.api.docHash(o.project, beside.path).catch(() => '')
      : await store.api.fileHash(o.project, o.item, { compiled: true }).catch(() => '');
    const now = store.state.open;
    if (!now || now.n !== o.n) return;
    const stillMissing = !!beside && !had && !beside.listed;      // a read-only source still has no PDF listed beside it
    if (hash === o.hash && pdf === had && (row?.base ?? '') === o.base && (!beside || had || stillMissing)) return;      // the same bytes: shown, or too large to show, as before
    // read only, nothing of master's waits on it; a paper's source not in review holds master's comments as a review does
    const holds = (!o.ro || !!paperOfOpen(store, o)) && (store.state.drafts.length > 0 || store.state.composing);
    if (!holds) await openItem(store, o.project, o.item, true);
    else if (!now.stale) store.set({ open: { ...now, stale: true } });
  } catch {
    /* not in review any more, or the hub is away: the lists say so */
  } finally {
    store.checking = false;
  }
}

/** The picture's viewer looked at the bytes of read `n`: they could not be drawn, or were drawn as one flat colour, or
 *  (null) were drawn. A later read of the item is the viewer's to look at again. */
export function markUnseen(store: Store, n: number, how: 'undrawn' | 'flat' | null): void {
  const o = store.state.open;
  if (!o || o.n !== n || (o.unseen ?? null) === how) return;
  const next: Open = { ...o };
  if (how) next.unseen = how; else delete next.unseen;
  store.set({ open: next });
}

/** Reads the open item again: master pressed Reload. */
export function reloadOpen(store: Store): void {
  const o = store.state.open;
  if (o) void openItem(store, o.project, o.item, true);
}
