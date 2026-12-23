// A stand-in for the hub that speaks its contract (../../contract/README.md) from memory: projects,
// worktrees with their files, holders, the review of every changed file, checks, questions, Send,
// the inbox, notices, the away switch, Notify's state, the trees, the builds of LaTeX documents, media files, the
// vault, the stream, and the page's own files. The browser tests run the built page against it; nothing here touches a disk
// but the folder of the built page, and nothing reaches the network but its own port.
//
// What it keeps simple: a worktree is a map of paths to bytes with a second map for what it is
// compared with (the merge base); "git" is the blob hash of those bytes; a file is watched at once
// (no ten seconds of grace for a file that is gone); Notify's state is whatever a test sets; it
// builds no PDF: the build of a document is whatever a test sets (`build`).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { unifiedDiff } from '../src/difftext.ts';

type Json = Record<string, any>;
export type Client = 'cc' | 'cx' | 'ag';

interface File { bytes: Buffer; at: string }
interface Comment { id: number; kind: string; anchor?: unknown; text: string; at: string; read: boolean; source?: Json }
interface Row {
  /** `standing`: the PDF of a LaTeX document of a worktree, open for master's comments, waiting for no decision. */
  item: string; worktree: string; kind: string; state: 'needs_review' | 'commented' | 'approved' | 'evidence' | 'standing'; by: string; at: string;
  /** What master last approved: its hash and bytes; and for a latex item the PDF kept beside it. */
  base: string; baseBytes?: Buffer; compiled?: Buffer;
  open?: string; held: boolean; news: boolean; newsAt: string; note: string; noteDone: boolean;
  /** The hash an agent marked, and master's last decision. */
  marked: string; last: string; unchecked: boolean; gone: boolean;
  comments: Comment[];
}
interface Holder { client: Client; terminal: string; gen: number; since: string }
interface Tree { name: string; path: string; branch: string; head: string; holder: Holder | null; gens: number; files: Map<string, File>; baseline: Map<string, Buffer> }
interface Question { id: number; project: string; worktree: string; by: string; question: string; context?: string; options: { key: string; label: string; detail?: string }[]; choose: 'one' | 'several'; least: number; most: number; answer: { options: string[]; labels: string[]; text: string } | null; at: string; answered_at?: string }
interface Notice { id: number; project: string; worktree: string; kind: string; agent: string; text: string; at: string; settled: boolean; known: string }
interface Project { id: string; repo: string; there: boolean; priority: number; created_at: string; main: Map<string, File>; worktrees: Map<string, Tree>; rows: Map<string, Row> }

class Refusal extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
const invalid = (m: string) => new Refusal(400, 'invalid', m), notFound = (m: string) => new Refusal(404, 'not_found', m);
const conflict = (m: string) => new Refusal(409, 'conflict', m), changed = (m: string) => new Refusal(409, 'changed', m);

/** A file's git blob name, as `git hash-object` gives it. */
export const blob = (b: Buffer): string => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');

const DOCS = 'openspec/';
const PICTURES = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const BUILD = ['.aux', '.log', '.out', '.toc', '.lof', '.lot', '.bbl', '.blg', '.bcf', '.run.xml', '.fls', '.fdb_latexmk', '.synctex.gz', '.synctex', '.xdv', '.dvi', '.nav', '.snm', '.vrb', '.idx', '.ilg', '.ind'];
/** The types a media file is sent as, by its ending (contract, "Media"). */
const MEDIA_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.json': 'application/json',
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };

const ending = (p: string): string => extname(p).toLowerCase();
const binary = (b: Buffer): boolean => b.subarray(0, 8192).includes(0);
const hidden = (p: string): boolean => p.split('/').some((x) => x.startsWith('.'));
/** What a path under `openspec/` is, for `tree`. */
function typeOf(path: string, b: Buffer): string {
  const e = ending(path);
  if (e === '.md' || e === '.markdown') return 'markdown';
  if (e === '.tex') return 'latex';
  if (e === '.pdf') return 'pdf';
  if (PICTURES.includes(e)) return 'image';
  return binary(b) ? 'other' : 'text';
}
/** Evidence, by its path from the `openspec` folder (contract, "Evidence takes no decision"). */
export function isEvidence(doc: string): boolean {
  const p = doc.split('/');
  const at = p[0] === 'changes' ? (p[1] === 'archive' ? 3 : 2) : -1;
  if (at > 0 && p.length > at + 1 && ['experiments', 'findings', 'records'].includes(p[at]!)) return true;
  return p[0] === 'ideas' && p.length > 2 && !(p.length === 3 && p[2] === 'idea.md');
}

/** A comment's region of a picture or a PDF in words, with its numbers, for an agent (contract, "A comment's anchor":
 *  `where`): "on <item>, the region at the upper left, 20% × 15% (from 5% across and 10% down; the picture is 1600 × 900
 *  px: 320 × 135 px from 80, 90)". '' for any other anchor. */
function regionWhere(row: { item: string; kind: string }, anchor: unknown): string {
  const a = (anchor ?? {}) as { page?: unknown; rect?: unknown; size?: unknown }, rect = a.rect;
  if (!Array.isArray(rect) || rect.length !== 4 || rect.some((v) => typeof v !== 'number' || !(v >= 0 && v <= 1))) return '';
  const [x, y, w, h] = rect as [number, number, number, number], point = w === 0 && h === 0;
  const paged = typeof a.page === 'number' && a.page >= 1 && (row.kind === 'pdf' || row.kind === 'latex');
  if (!paged && !(a.page === undefined && row.kind === 'image')) return '';
  const on = paged ? `on page ${a.page as number} of ${row.kind === 'latex' ? row.item.replace(/\.[^./]*$/, '.pdf') : row.item}` : `on ${row.item}`;
  const third = (c: number, low: string, mid: string, high: string) => (c < 1 / 3 ? low : c < 2 / 3 ? mid : high);
  const v = third(y + h / 2, 'upper', 'middle', 'lower'), side = third(x + w / 2, 'left', 'centre', 'right');
  const pos = v === 'middle' && side === 'centre' ? 'centre' : `${v} ${side}`, pct = (f: number) => `${Math.round(f * 1000) / 10}%`;
  const size = a.size;
  let px = '';
  if (!paged && Array.isArray(size) && size.length === 2 && size.every((n) => typeof n === 'number' && n >= 1)) {
    const [sw, sh] = size as [number, number], at = (f: number, of: number) => Math.round(f * of);
    px = `; the picture is ${Math.round(sw)} × ${Math.round(sh)} px: ${point ? `at ${at(x, sw)}, ${at(y, sh)}` : `${at(w, sw)} × ${at(h, sh)} px from ${at(x, sw)}, ${at(y, sh)}`}`;
  }
  return point ? `${on}, the point at the ${pos} (${pct(x)} across and ${pct(y)} down${px})`
    : `${on}, the region at the ${pos}, ${pct(w)} × ${pct(h)} (from ${pct(x)} across and ${pct(y)} down${px})`;
}

/** A LaTeX source without its comments, as the hub reads it. */
const uncommented = (t: string): string => t.split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');

/** The words of a quote, and of a LaTeX source with their lines (commands' names, comments and signs dropped), lower
 *  case, as the hub's word match reads them. */
const wordsOf = (t: string): string[] => [...t.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);
function texWordsOf(source: string): { w: string; line: number }[] {
  const out: { w: string; line: number }[] = [];
  source.split('\n').forEach((raw, i) => {
    const line = raw.replace(/(^|[^\\])%.*$/, '$1').replace(/\\[a-zA-Z@]+\*?/g, ' ').replace(/\\./g, ' ');
    for (const w of wordsOf(line)) out.push({ w, line: i + 1 });
  });
  return out;
}

/** A PDF's pages, counted as the hub counts them where its page objects stand unpacked; 0 when none is found. */
const pagesOf = (b: Buffer): number => (b.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;

export interface HubOpts { ui: string; version?: string }

export class FakeHub {
  url = '';
  port = 0;
  version: string;
  /** Notify's state as `GET /v1/notify` answers it, beside the away switch; a test sets it. */
  notify: Json = { channel: 'qq', ready: true, missing: '', why: '', state: 'ready', last: null, failed: [], unsure: [] };
  away = { away: false, since: '' };
  /** The vault's files by their path from its top, and its folder. */
  readonly vault = new Map<string, File>();
  vaultDir = '/scratch/ws/00-brain';
  readonly workspace = '/scratch/ws';
  private readonly ui: string;
  private server: Server | null = null;
  private readonly streams = new Set<ServerResponse>();
  private readonly projects = new Map<string, Project>();
  private readonly questions = new Map<number, Question>();
  private readonly notices = new Map<number, Notice>();
  /** The newest clean check of each item (`<project>\u001f<item>`): who, when, and the hash its checker read. */
  private readonly checks = new Map<string, { by: string; at: string; hash: string }>();
  /** The builds of LaTeX documents a test set (`<project>\u001f<worktree>\u001f<document>`), as `builds` answers them. */
  private readonly builds = new Map<string, Json>();
  /** The media files of the projects, by `<project>/<name>/<file…>`: a test puts them. */
  readonly media = new Map<string, Buffer>();
  /** Every request for a media file, as `<method> <name>/<file…>[ <Range>][ 404]`, in order. */
  readonly mediaLog: string[] = [];
  /** A hub from before the builds: `builds` is no route of it (404). */
  noBuilds = false;
  /** The papers service `/v1/papers` is passed on to, as the hub's `--papers` names it; '' for none (404, "the papers
   *  service is off"). */
  papers = '';
  /** The terminal each project's coordinator named, the lines the hub carried to it, and whether a line can be carried
   *  (false: as a hub with no `--orca`, 502). */
  readonly coordinators = new Map<string, { terminal: string; since: string }>();
  readonly lines: { project: string; terminal: string; line: string }[] = [];
  orca = true;
  private ids = 0;
  private clock = 0;

  constructor(opts: HubOpts) { this.ui = opts.ui; this.version = opts.version ?? 'fake-1'; }

  // ---- running ----
  async listen(port = 0): Promise<void> {
    const server = createServer((req, res) => { void this.handle(req, res); });
    this.server = server;
    await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); }); });
    this.port = (server.address() as AddressInfo).port;
    this.url = `http://127.0.0.1:${this.port}`;
  }

  /** Stops answering; what it holds stays, so `listen(port)` brings the same hub back. */
  async close(): Promise<void> {
    const s = this.server;
    this.server = null;
    for (const r of this.streams) r.end();
    this.streams.clear();
    if (s) { s.closeAllConnections(); await new Promise((done) => s.close(done)); }
  }

  /** A moment, later than every moment given before. */
  now(): string {
    this.clock = Math.max(this.clock + 1, Date.now());
    return new Date(this.clock).toISOString();
  }

  emit(event: string, data: Json = {}): void {
    for (const r of this.streams) r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  // ---- what a test sets up ----
  project(id: string, more: { priority?: number } = {}): void {
    if (this.projects.has(id)) return;
    this.projects.set(id, { id, repo: `${this.workspace}/01-projects/${id}`, there: true, priority: more.priority ?? 0, created_at: this.now(), main: new Map(), worktrees: new Map(), rows: new Map() });
    this.emit('projects.changed', {});
  }

  /** The project's folder is gone, or there again. */
  there(id: string, there: boolean): void { this.need(id).there = there; this.emit('projects.changed', {}); }

  private need(id: string): Project {
    const p = this.projects.get(id);
    if (!p) throw notFound(`no project ${id}: the projects are ${[...this.projects.keys()].join(', ') || 'none'}`);
    return p;
  }

  private tree(p: Project, name: string): Tree {
    const w = p.worktrees.get(name);
    if (!w) throw notFound(`no worktree ${name} in ${p.id}: its worktrees are ${[...p.worktrees.keys()].join(', ') || 'none'}`);
    return w;
  }

  /** A worktree of the project, made when it is not there: a line of work that starts from what is merged now. */
  worktree(project: string, name: string): Tree {
    const p = this.need(project), had = p.worktrees.get(name);
    if (had) return had;
    const w: Tree = { name, path: `/scratch/orca/${project}/${name}`, branch: name, head: createHash('sha1').update(`${project}/${name}`).digest('hex'), holder: null, gens: 0,
      files: new Map([...p.main].map(([k, f]) => [k, { ...f }])), baseline: new Map([...p.main].map(([k, f]) => [k, f.bytes])) };
    p.worktrees.set(name, w);
    this.emit('worktrees.changed', { project });
    return w;
  }

  /** The worktree is gone: its items, questions, notices and holder go with it. */
  removeWorktree(project: string, name: string): void {
    const p = this.need(project);
    p.worktrees.delete(name);
    for (const [k, r] of p.rows) if (r.worktree === name) p.rows.delete(k);
    for (const [k, q] of this.questions) if (q.project === project && q.worktree === name) this.questions.delete(k);
    for (const [k, n] of this.notices) if (n.project === project && n.worktree === name) this.notices.delete(k);
    this.emit('worktrees.changed', { project });
    this.emit('inbox.changed', {});
  }

  /** Writes a file: `name` is `<worktree>:<path>` from the worktree's top, with nothing before the colon the main
   *  checkout (what is merged). A file of a worktree is looked at at once, as the hub's watch would. */
  write(project: string, name: string, content: string | Buffer): void {
    const p = this.need(project), at = name.indexOf(':'), wt = name.slice(0, at), path = name.slice(at + 1);
    const file = { bytes: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), at: this.now() };
    if (!wt) { p.main.set(path, file); return; }
    this.worktree(project, wt).files.set(path, file);
    this.look(p, wt, path);
    if (/\.tex$/i.test(path) && this.tree(p, wt).files.has(path.replace(/\.tex$/i, '.pdf'))) this.look(p, wt, path.replace(/\.tex$/i, '.pdf'));      // a document's PDF opens or closes with it
  }

  /** What a worktree's file is compared with while master never decided on it: its content at the merge base. */
  baseline(project: string, name: string, content: string | Buffer): void {
    const at = name.indexOf(':');
    this.worktree(project, name.slice(0, at)).baseline.set(name.slice(at + 1), Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));
    this.look(this.need(project), name.slice(0, at), name.slice(at + 1));
  }

  /** Deletes a file of a worktree. */
  remove(project: string, name: string): void {
    const p = this.need(project), at = name.indexOf(':');
    this.tree(p, name.slice(0, at)).files.delete(name.slice(at + 1));
    this.look(p, name.slice(0, at), name.slice(at + 1));
  }

  /** An outer thing in review: `open` is how master opens it. */
  outer(project: string, worktree: string, name: string, open: string, by: Client = 'cc'): string {
    const p = this.need(project), item = `${worktree}:${name}`;
    this.worktree(project, worktree);
    p.rows.set(item, { ...this.blank(item, worktree, 'outer'), by, open });
    this.told(p, item);
    return item;
  }

  private blank(item: string, worktree: string, kind: string): Row {
    return { item, worktree, kind, state: 'needs_review', by: '', at: this.now(), base: '', held: false, news: false, newsAt: '', note: '', noteDone: false, marked: '', last: '', unchecked: false, gone: false, comments: [] };
  }

  /** Whether a path of a worktree is watched, and as what kind; null when it is left out. */
  private kindOf(w: Tree, path: string, b: Buffer): string | null {
    if (hidden(path)) return null;
    if (!path.startsWith(DOCS)) return binary(b) ? null : 'code';
    const doc = path.slice(DOCS.length), name = path.slice(path.lastIndexOf('/') + 1), dir = path.slice(0, path.lastIndexOf('/') + 1);
    if (name === 'paper.yaml' || doc === 'config.yaml' || doc === 'config.yml' || doc.startsWith('schemas/') || isEvidence(doc)) return null;
    for (const e of BUILD) if (name.endsWith(e) && w.files.has(`${dir}${name.slice(0, -e.length)}.tex`)) return null;
    const type = typeOf(path, b);
    return type === 'other' ? null : type;
  }

  /** One look at a file of a worktree: whether it waits for master now (contract, "Which items are reviewed"). */
  private look(p: Project, wt: string, path: string): void {
    const w = this.tree(p, wt), item = `${wt}:${path}`, f = w.files.get(path), row = p.rows.get(item);
    if (row?.state === 'evidence' || row?.kind === 'outer') { this.told(p, item); return; }
    const against = row?.base ? row.baseBytes : w.baseline.get(path);
    if (!f) {                                             // the file is gone: a deletion to decide, where it stood
      if (row?.state === 'standing') { p.rows.delete(item); this.told(p, item); return; }
      if (!row && !against) return;
      if (row?.gone) return;
      if (!against) { p.rows.delete(item); this.told(p, item); return; }
      const next = row ?? this.blank(item, wt, this.kindOf(w, path, against) ?? 'text');
      p.rows.set(item, { ...next, state: 'needs_review', gone: true, marked: '', at: this.now(), last: row?.state === 'approved' ? 'approved' : row?.state === 'commented' ? 'commented' : next.last, held: false, news: false });
      this.told(p, item);
      return;
    }
    const kind = this.kindOf(w, path, f.bytes);
    if (!kind) { if (row) { p.rows.delete(item); this.told(p, item); } return; }
    // the PDF of a LaTeX document stands open for master's comments (contract, "A paper's PDF"); the PDF of any other
    // .tex of its name is built from it and never waits by itself
    const paper = kind === 'pdf' && this.documentOf(w, path) !== '';
    if (paper && (!row || row.state === 'standing')) { if (!row) p.rows.set(item, { ...this.blank(item, wt, 'pdf'), state: 'standing' }); this.told(p, item); return; }
    if (row?.state === 'standing') { p.rows.delete(item); this.told(p, item); return; }      // its source is no document any more
    if (kind === 'pdf' && w.files.has(path.replace(/\.pdf$/i, '.tex')) && !row) { this.told(p, item); return; }
    const same = !!against && against.equals(f.bytes);
    if (!row) {
      if (!same) { p.rows.set(item, this.blank(item, wt, kind)); }
      this.told(p, item);
      return;
    }
    if (row.gone) { p.rows.set(item, { ...this.blank(item, wt, kind) }); this.told(p, item); return; }      // it came back at that path: new
    if (row.state === 'approved') {
      if (!same && !(row.note && !row.noteDone)) Object.assign(row, { state: 'needs_review', last: 'approved', held: false, news: false, at: this.now() });
    } else if (row.state === 'commented') {
      Object.assign(row, { state: 'needs_review', last: 'commented', at: this.now() });
    } else if (same && !row.marked) {
      if (paper) Object.assign(row, { state: 'standing', by: '', marked: '', at: this.now() }); else p.rows.delete(item);
    }
    this.told(p, item);
  }

  /** The LaTeX document a PDF of a worktree is the PDF of: the `.tex` of its name beside it, with `\documentclass`
   *  outside a comment; '' when there is none. */
  private documentOf(w: Tree, pdf: string): string {
    if (!/\.pdf$/i.test(pdf) || !pdf.startsWith(DOCS)) return '';
    const tex = pdf.replace(/\.pdf$/i, '.tex'), f = w.files.get(tex);
    return f && uncommented(f.bytes.toString('utf8')).includes('\\documentclass') ? tex : '';
  }

  /** Where a comment on a region of a document's PDF lies in its sources (contract, "A paper's PDF"): the stand-in has no
   *  SyncTeX (`synctex: off`), so by the words under the region, looked for in the document and the other \.tex files of
   *  its folder and below; or why not. */
  private sourceOf(w: Tree, doc: string, anchor: unknown): Json | undefined {
    const a = (anchor ?? {}) as { page?: unknown; rect?: unknown; quote?: unknown };
    if (typeof a.page !== 'number' || !Array.isArray(a.rect)) return undefined;
    const why = 'SyncTeX is off on this hub', q = wordsOf(typeof a.quote === 'string' ? a.quote : '');
    if (!q.length) return { unresolved: `${why}, and no words lie under the region` };
    const dir = doc.slice(0, doc.lastIndexOf('/') + 1);
    const files = [doc, ...[...w.files.keys()].filter((k) => k !== doc && k.startsWith(dir) && k.endsWith('.tex')).sort()];
    const want = q.slice(0, Math.min(q.length, 8));
    for (const file of files) {
      const t = texWordsOf(w.files.get(file)!.bytes.toString('utf8'));
      for (let i = 0; i + want.length <= t.length; i++) {
        if (want.every((x, k) => t[i + k]!.w === x)) {
          const end = Math.min(t.length - 1, i + q.length - 1);
          return { file, lines: [t[i]!.line, Math.max(t[i]!.line, t[end]!.line)], by: 'words' };
        }
      }
    }
    return { unresolved: `${why}, and the words under the region were not found in the sources` };
  }

  /** Tells the stream that an item changed, and with it the lists that count it. */
  private told(p: Project, item: string): void {
    const row = p.rows.get(item);
    this.emit('items.changed', { project: p.id, item, ...(row ? this.itemOf(p, row) : {}) });
    this.emit('inbox.changed', {});
    this.emit('worktrees.changed', { project: p.id });
  }

  /** The build of a LaTeX document as the hub would say it (contract, "Builds"): `document` its main `.tex`, a path
   *  from the worktree's top; its PDF is the file of the same stem beside it. `state` null: the hub builds it no more.
   *  The stream is told (`builds.changed`). The stand-in builds nothing itself: a test writes the PDF. */
  build(project: string, worktree: string, document: string, state: 'built' | 'waiting' | 'building' | 'failed' | null, more: { errors?: string[]; undefined?: string[] } = {}): void {
    this.need(project);
    const key = `${project}\u001f${worktree}\u001f${document}`;
    if (state === null) this.builds.delete(key);
    else this.builds.set(key, { worktree, document, pdf: document.replace(/\.tex$/i, '.pdf'), state, since: this.now(), ...(more.errors ? { errors: more.errors } : {}), ...(more.undefined ? { undefined: more.undefined } : {}) });
    this.emit('builds.changed', { project, worktree, document });
  }

  /** `GET …/builds?worktree=&item=`: the builds of a project, of one worktree, or the one of the document a latex item
   *  belongs to: the document whose PDF is its compiled PDF, or, while none has a PDF, the first document found walking
   *  up from the item's folder (the item itself, else the first by name). */
  private buildsOf(p: Project, q: URLSearchParams): Json[] {
    const all = [...this.builds].filter(([k]) => k.startsWith(`${p.id}\u001f`)).map(([, b]) => b)
      .sort((a, b) => (a.worktree + '\u001f' + a.document < b.worktree + '\u001f' + b.document ? -1 : 1));
    const item = q.get('item'), worktree = q.get('worktree');
    if (!item) return worktree ? all.filter((b) => b.worktree === worktree) : all;
    const row = p.rows.get(item), w = row && p.worktrees.get(row.worktree);
    if (!row || !w || row.kind !== 'latex') return [];
    const path = item.slice(row.worktree.length + 1), mine = all.filter((b) => b.worktree === row.worktree), pdf = this.compiledOf(w, path);
    const byPdf = pdf && mine.find((b) => b.pdf === pdf.path);
    if (byPdf) return [byPdf];
    const dirOf = (x: string) => (x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '');
    for (let dir = dirOf(path); ; dir = dirOf(dir)) {
      const here = mine.filter((b) => dirOf(b.document) === dir);
      const found = here.find((b) => b.document === path) ?? here[0];
      if (found) return [found];
      if (!dir || dir === DOCS.slice(0, -1)) return [];
    }
  }

  /** A "not picked up" notice of a worktree, as Notify raises one. */
  notPickedUp(project: string, worktree: string, text: string): number {
    const id = ++this.ids;
    this.notices.set(id, { id, project, worktree, kind: 'not_picked_up', agent: '', text, at: this.now(), settled: false, known: '' });
    this.emit('notices.changed', { project });
    return id;
  }

  // ---- what an agent does (the MCP tools) ----
  /** Calls a tool as the hub's MCP server relays it. */
  tool(name: string, client: Client, args: Json): Json {
    switch (name) {
      case 'take': return this.take(String(args.project), String(args.worktree), client, String(args.terminal ?? ''));
      case 'read': return this.read(this.holder(String(args.agent)));
      case 'items': { const p = this.need(String(args.project)); return { items: this.itemsOf(p, args.worktree ? String(args.worktree) : '', ''), worktrees: this.worktreesOf(p) }; }
      case 'review': return this.review(this.holder(String(args.agent)), args);
      case 'check': return this.check(String(args.project), String(args.worktree), client, args.items as Json[]);
      case 'ask': return this.ask(this.holder(String(args.agent)), args);
      case 'done': return this.done(this.holder(String(args.agent)), String(args.text ?? ''));
      default: throw notFound(`no tool ${name}`);
    }
  }

  /** Holds a worktree. The real tool finds it from the agent's folder; the stand-in is told. */
  private take(project: string, worktree: string, client: Client, terminal: string): Json {
    const p = this.need(project), w = this.tree(p, worktree), was = w.holder;
    w.gens++;
    w.holder = { client, terminal, gen: w.gens, since: this.now() };
    // a new holder is told everything that is still open
    for (const r of p.rows.values()) if (r.worktree === worktree) { for (const c of r.comments) c.read = false; if (r.state === 'approved' && !r.held && r.note && !r.noteDone) { r.news = true; r.newsAt = this.now(); } }
    this.emit('worktrees.changed', { project });
    return { agent: `${project}/${worktree}~${w.gens}`, project, worktree, path: w.path, repo: p.repo, replaced: was ? { client: was.client, since: was.since } : null, unread: this.unreadOf(p, w).count };
  }

  private holder(agent: string): { p: Project; w: Tree; client: Client } {
    const m = /^([^/]+)\/(.+)~(\d+)$/.exec(agent);
    if (!m) throw invalid(`${agent} is no agent's id`);
    const p = this.need(m[1]!), w = this.tree(p, m[2]!);
    if (!w.holder || w.holder.gen !== Number(m[3])) throw new Refusal(409, 'replaced', `${agent} holds ${m[2]} no longer: ${w.holder ? `${w.holder.client} holds it since ${w.holder.since}` : 'nobody holds it'}`);
    return { p, w, client: w.holder.client };
  }

  private gated(row: Pick<Row, 'kind' | 'item'>): boolean {
    return row.kind === 'code' || row.item.slice(row.item.indexOf(':') + 1).startsWith(`${DOCS}experiments/`);
  }

  /** The check that stands on an item as it is now: made on these bytes, by another type than the holder's. */
  private checkOn(p: Project, w: Tree, row: Pick<Row, 'item' | 'kind'>): { by: string; at: string } | null {
    const c = this.checks.get(`${p.id}\u001f${row.item}`);
    return c && c.by !== w.holder?.client && (row.kind === 'outer' || c.hash === this.hashOf(w, row)) ? { by: c.by, at: c.at } : null;
  }

  private hashOf(w: Tree, row: Pick<Row, 'item'>): string {
    const f = w.files.get(row.item.slice(row.item.indexOf(':') + 1));
    return f ? blob(f.bytes) : '';
  }

  private review(h: { p: Project; w: Tree; client: Client }, args: Json): Json {
    const raw = String(args.item), item = raw.startsWith(`${h.w.name}:`) ? raw : `${h.w.name}:${raw}`, path = item.slice(h.w.name.length + 1);
    const row = h.p.rows.get(item), f = h.w.files.get(path);
    if (args.settle) {
      if (!row || row.state !== 'approved' || !row.note) throw conflict(`${item}: no note stands on it`);
      if (row.held) throw conflict(`${item}: its approval still waits for master's Send`);
      if (row.noteDone) throw conflict(`${item}: its note was settled already`);
      if (!f || blob(f.bytes) === row.base) throw conflict(`${item}: the file is as master approved it`);
      if (this.gated(row) && !this.checkOn(h.p, h.w, row)) throw conflict(`${item}: no clean check of another type stands on it`);
      Object.assign(row, { noteDone: true, base: blob(f.bytes), baseBytes: f.bytes });
      this.told(h.p, item);
      return this.itemOf(h.p, row);
    }
    if (args.need === false) {
      if (!row) throw notFound(`${item} is not in review in ${h.p.id}`);
      if (this.documentOf(h.w, path) && f) {               // a document's PDF stands open for comments again, its comments dropped
        Object.assign(row, { state: 'standing', by: '', marked: '', held: false, news: false, note: '', noteDone: false, unchecked: false, comments: [], at: this.now() });
        this.told(h.p, item);
        return { item, kind: row.kind, state: 'standing' };
      }
      h.p.rows.delete(item);
      this.told(h.p, item);
      return { item, removed: true };
    }
    if (args.kind === 'outer') {
      const made: Row = { ...(row ?? this.blank(item, h.w.name, 'outer')), state: 'needs_review', by: h.client, open: String(args.open ?? ''), comments: [], held: false, news: false, at: this.now() };
      h.p.rows.set(item, made);
      this.told(h.p, item);
      return this.itemOf(h.p, made);
    }
    if (!f) throw notFound(`${item}: no such file in ${h.w.name}`);
    const kind = this.kindOf(h.w, path, f.bytes);
    if (!kind) throw invalid(`${item}: it is evidence, a file that says nothing of the content, or no text`);
    const made: Row = { ...(row && !row.gone ? row : this.blank(item, h.w.name, kind)), kind, state: 'needs_review', by: h.client, marked: blob(f.bytes), comments: [], held: false, news: false, at: this.now() };
    if (this.gated(made) && !this.checkOn(h.p, h.w, made)) throw conflict(`${item}: no clean check of another type stands on it as it is now`);
    h.p.rows.set(item, made);
    this.told(h.p, item);
    return this.itemOf(h.p, made);
  }

  private check(project: string, worktree: string, client: Client, items: Json[]): Json {
    const p = this.need(project), w = this.tree(p, worktree);
    if (!w.holder) throw conflict(`nobody holds ${worktree}: a check counts only beside a holder`);
    if (w.holder.client === client) throw conflict(`${client} holds ${worktree}: a check counts only from another type`);
    const at = this.now(), out: string[] = [];
    for (const x of items ?? []) {
      const raw = String(x.item), item = raw.startsWith(`${worktree}:`) ? raw : `${worktree}:${raw}`, path = item.slice(worktree.length + 1), f = w.files.get(path);
      const outer = x.kind === 'outer';
      if (!outer && (!f || blob(f.bytes) !== x.hash)) throw changed(`${item}: it is no longer the file that was checked`);
      this.checks.set(`${project}\u001f${item}`, { by: client, at, hash: outer ? '' : String(x.hash) });
      if (p.rows.has(item)) this.told(p, item);
      out.push(item);
    }
    return { checked: out };
  }

  private ask(h: { p: Project; w: Tree; client: Client }, args: Json): Json {
    const options = (args.options as { label: string; detail?: string }[] ?? []).map((o, i) => ({ key: 'ABCDEFGH'[i]!, label: o.label, ...(o.detail ? { detail: o.detail } : {}) }));
    const choose = args.choose === 'several' ? 'several' : 'one';
    if (options.length < 2 || options.length > (choose === 'one' ? 4 : 8)) throw invalid(`a question that chooses ${choose} takes two to ${choose === 'one' ? 'four' : 'eight'} options`);
    const q: Question = { id: ++this.ids, project: h.p.id, worktree: h.w.name, by: h.client, question: String(args.question), ...(args.context ? { context: String(args.context) } : {}), options, choose,
      least: choose === 'one' ? 1 : Number(args.least ?? 1), most: choose === 'one' ? 1 : Number(args.most ?? options.length), answer: null, at: this.now() };
    this.questions.set(q.id, q);
    this.emit('questions.changed', { question: q });
    this.emit('inbox.changed', {});
    this.emit('worktrees.changed', { project: h.p.id });
    return q;
  }

  private done(h: { p: Project; w: Tree; client: Client }, text: string): Json {
    const waits = [...h.p.rows.values()].some((r) => r.worktree === h.w.name && r.state === 'needs_review') || [...this.questions.values()].some((q) => q.project === h.p.id && q.worktree === h.w.name && !q.answer);
    if (waits) throw conflict(`something of ${h.w.name} still waits for master`);
    if (!text.trim() || text.length > 1000) throw invalid('done takes one or two lines, at most 1,000 characters');
    for (const [k, n] of this.notices) if (n.kind === 'done' && n.project === h.p.id && n.worktree === h.w.name && !n.known) this.notices.delete(k);
    const n: Notice = { id: ++this.ids, project: h.p.id, worktree: h.w.name, kind: 'done', agent: h.client, text, at: this.now(), settled: false, known: '' };
    this.notices.set(n.id, n);
    this.emit('notices.changed', { project: h.p.id });
    this.emit('inbox.changed', {});
    return this.noticeOf(n);
  }

  /** What master sent for the worktree and its holder has not read; it marks all of it read. */
  private read(h: { p: Project; w: Tree; client: Client }): Json {
    const comments: Json[] = [], approved: Json[] = [], answers: Json[] = [];
    for (const r of h.p.rows.values()) {
      if (r.worktree !== h.w.name) continue;
      const unread = r.comments.filter((c) => !c.read);
      if (unread.length) comments.push({ item: r.item, kind: r.kind, state: r.state, base: r.base, comments: unread.map((c) => this.commentOf(c, r)) });
      for (const c of unread) c.read = true;
      if (r.news) { approved.push({ item: r.item, ...(r.note && !r.noteDone ? { note: r.note } : {}) }); r.news = false; }
    }
    for (const [k, q] of this.questions) {
      if (q.project !== h.p.id || q.worktree !== h.w.name || !q.answer) continue;
      answers.push({ question: q.id, asked: q.question, ...q.answer });
      this.questions.delete(k);
    }
    for (const n of this.notices.values()) if (n.kind === 'not_picked_up' && n.project === h.p.id && n.worktree === h.w.name) n.settled = true;
    this.emit('worktrees.changed', { project: h.p.id });
    this.emit('notices.changed', { project: h.p.id });
    return { comments, approved, answers, settled: this.settled(h.p, h.w) };
  }

  // ---- answers' shapes ----
  private commentOf(c: Comment, r?: Pick<Row, 'item' | 'kind'>): Json {
    const where = r ? regionWhere(r, c.anchor) : '';
    return { id: c.id, kind: c.kind, ...(c.anchor ? { anchor: c.anchor } : {}), text: c.text, at: c.at, read: c.read, ...(where ? { where } : {}), ...(c.source ? { source: c.source } : {}) };
  }

  itemOf(p: Project, r: Row): Json {
    const w = p.worktrees.get(r.worktree), hash = w && !r.gone && r.kind !== 'outer' ? this.hashOf(w, r) : '';
    const path = r.item.slice(r.worktree.length + 1);
    return {
      project: p.id, worktree: r.worktree, item: r.item, kind: r.kind, state: r.state, by: r.by, base: r.base, ...(r.open ? { open: r.open } : {}), at: r.at, ...(hash ? { hash } : {}),
      comments: r.comments.map((c) => this.commentOf(c, r)), held: r.held, ...(r.note ? { note: r.note } : {}), ...(r.noteDone ? { note_done: true } : {}),
      marked: r.kind === 'outer' || (!!r.marked && r.marked === hash), gone: r.gone, last: r.last, baseline: !!w?.baseline.has(path), check: w ? this.checkOn(p, w, r) : null, unchecked: r.unchecked,
      ...(w && r.kind === 'pdf' && !r.gone && this.documentOf(w, path) && w.files.has(path)
        ? { paper: { document: this.documentOf(w, path), pages: pagesOf(w.files.get(path)!.bytes), modified_at: w.files.get(path)!.at } } : {}),
    };
  }

  private itemsOf(p: Project, worktree: string, kind: string): Json[] {
    return [...p.rows.values()].filter((r) => (!worktree || r.worktree === worktree) && (!kind || (kind === 'docs' ? r.kind !== 'code' && r.kind !== 'outer' : r.kind === kind)))
      .sort((a, b) => (a.item < b.item ? -1 : 1)).map((r) => this.itemOf(p, r));
  }

  private unreadOf(p: Project, w: Tree): { count: number; since: string } {
    const at: string[] = [];
    for (const r of p.rows.values()) {
      if (r.worktree !== w.name) continue;
      for (const c of r.comments) if (!c.read) at.push(c.at);
      if (r.news) at.push(r.newsAt);
    }
    for (const q of this.questions.values()) if (q.project === p.id && q.worktree === w.name && q.answer) at.push(q.answered_at ?? '');
    return { count: at.length, since: at.sort()[0] ?? '' };
  }

  private settled(p: Project, w: Tree): boolean {
    // a paper's PDF counts for nothing, but its comments hold the worktree back as any item's do
    if ([...p.rows.values()].some((r) => r.worktree === w.name && r.state === 'standing' && r.comments.length)) return false;
    const rows = [...p.rows.values()].filter((r) => r.worktree === w.name && r.state !== 'evidence' && r.state !== 'standing');
    return rows.length > 0 && rows.every((r) => r.state === 'approved' && !r.held && !r.comments.length && !(r.note && !r.noteDone));
  }

  private worktreeOf(p: Project, w: Tree): Json {
    const rows = [...p.rows.values()].filter((r) => r.worktree === w.name), count = (s: string) => rows.filter((r) => r.state === s).length;
    const names = new Set<string>();
    for (const r of rows) { const m = /^openspec\/changes\/([^/]+)\//.exec(r.item.slice(w.name.length + 1)); if (m && m[1] !== 'archive') names.add(m[1]!); }
    const unread = this.unreadOf(p, w);
    return { name: w.name, path: w.path, branch: w.branch, head: w.head, holder: w.holder ? { client: w.holder.client, terminal: w.holder.terminal, gen: w.holder.gen, since: w.holder.since } : null,
      openspec: [...names].sort(), waits: count('needs_review'), commented: count('commented'), approved: count('approved'), held: rows.filter((r) => r.held).length,
      unread: unread.count, unread_since: unread.since, settled: this.settled(p, w) };
  }

  private worktreesOf(p: Project): Json[] { return [...p.worktrees.values()].sort((a, b) => (a.name < b.name ? -1 : 1)).map((w) => this.worktreeOf(p, w)); }

  private noticeOf(n: Notice): Json { return { id: n.id, project: n.project, worktree: n.worktree, kind: n.kind, agent: n.agent, text: n.text, at: n.at, ...(n.known ? { known: n.known } : {}) }; }

  private projectOf(p: Project): Json {
    return { id: p.id, repo: p.repo, docs: `${p.repo}/openspec`, there: p.there, priority: p.priority, held: [...p.rows.values()].filter((r) => r.held).length, created_at: p.created_at };
  }

  inbox(): Json[] {
    const out: { prio: number; at: string; e: Json }[] = [];
    for (const p of this.projects.values()) {
      if (!p.there) continue;
      for (const r of p.rows.values()) if (r.state === 'needs_review') out.push({ prio: p.priority, at: r.at, e: { type: 'item', at: r.at, item: this.itemOf(p, r) } });
    }
    for (const q of this.questions.values()) if (!q.answer && this.projects.get(q.project)?.there) out.push({ prio: this.projects.get(q.project)!.priority, at: q.at, e: { type: 'question', at: q.at, question: q } });
    for (const n of this.notices.values()) if (n.kind === 'done' && !n.known && this.projects.get(n.project)?.there) out.push({ prio: this.projects.get(n.project)!.priority, at: n.at, e: { type: 'notice', at: n.at, notice: this.noticeOf(n) } });
    return out.sort((a, b) => b.prio - a.prio || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((x) => x.e);
  }

  items(project: string): Json[] { return this.itemsOf(this.need(project), '', ''); }

  // ---- master's requests ----
  private approveOne(p: Project, x: Json): Row {
    const item = String(x.item), row = p.rows.get(item);
    if (!row) throw notFound(`${item} is not in review in ${p.id}`);
    const w = this.tree(p, row.worktree), now = row.gone ? 'gone' : row.kind === 'outer' ? '' : this.hashOf(w, row);
    if (row.kind !== 'outer' && now !== String(x.hash ?? '')) throw changed(`${item}: changed since it was shown`);
    if (x.compiled !== undefined && row.kind !== 'latex') throw invalid(`${item}: compiled is for a latex item`);
    if (x.note !== undefined && (typeof x.note !== 'string' || x.note.length < 1 || x.note.length > 2000)) throw invalid(`${item}: a note is 1 to 2,000 characters`);
    if (row.state === 'evidence') throw invalid(`${item}: evidence takes no decision`);
    if (row.state === 'standing') throw invalid(`${item} is open for master's comments and waits for no decision: its holder puts it in review (review need: true) when master is to approve it`);
    if (row.state === 'approved' && row.base === now) return row;      // the same approval: not told again
    const f = w.files.get(item.slice(row.worktree.length + 1));
    const next: Partial<Row> = { state: 'approved', held: true, news: false, last: 'approved', comments: [], note: x.note ?? '', noteDone: false, unchecked: !row.gone && this.gated(row) && !this.checkOn(p, w, row), at: this.now() };
    if (row.gone) Object.assign(next, { base: '', baseBytes: undefined });
    else if (f) Object.assign(next, { base: now, baseBytes: f.bytes });
    // the PDF kept is the one master was shown; approved without being shown, the one beside it when it is no older than the source
    if (row.kind === 'latex') { const pdf = this.compiledOf(w, item.slice(row.worktree.length + 1)); if (pdf && (x.compiled === undefined ? !(f && pdf.file.at && pdf.file.at < f.at) : x.compiled === blob(pdf.file.bytes))) next.compiled = pdf.file.bytes; }
    Object.assign(row, next);
    return row;
  }

  private send(p: Project, body: Json): Json {
    const rounds = (body.rounds ?? []) as Json[], answers = (body.answers ?? []) as Json[], only = body.worktree ? String(body.worktree) : '';
    const todo: { row: Row; comments: Json[]; made: boolean }[] = [];
    for (const r of rounds) {
      const item = String(r.item), at = item.indexOf(':'), wt = item.slice(0, at), path = item.slice(at + 1);
      let row = p.rows.get(item), made = false, source = '';
      const w = p.worktrees.get(wt);
      if (!row && w && path.startsWith(DOCS) && isEvidence(path.slice(DOCS.length)) && w.files.has(path)) {      // master's comment makes an evidence item
        row = { ...this.blank(item, wt, typeOf(path, w.files.get(path)!.bytes)), state: 'evidence' };
        made = true;
      }
      // a source of a paper that is not in review: its round goes to the paper's PDF (contract, "A comment on a paper's source")
      if (!row && w && path.startsWith(DOCS) && /\.(tex|bib)$/i.test(path) && w.files.has(path)) {
        const pdf = this.compiledOf(w, path), paper = pdf && this.documentOf(w, pdf.path) ? p.rows.get(`${wt}:${pdf.path}`) : undefined;
        if (paper && paper.kind === 'pdf') { row = paper; source = path; }
      }
      if (!row || !w) throw notFound(`${item} is not in review in ${p.id}`);
      const now = source ? blob(w.files.get(source)!.bytes) : row.gone ? 'gone' : row.kind === 'outer' ? '' : this.hashOf(w, row);
      if (row.kind !== 'outer' && now !== String(r.hash ?? '')) throw changed(`${item}: changed since it was shown`);
      const doc = row.kind === 'pdf' ? this.documentOf(w, row.item.slice(wt.length + 1)) : '';
      const comments = (r.comments as Json[]).map((c, i) => {
        if ((c.kind === 'explain' || c.kind === 'approve') && !c.anchor) throw invalid(`${item}: comment ${i + 1}: ${c.kind} needs an anchor`);
        if (c.anchor !== undefined && (typeof c.anchor !== 'object' || c.anchor === null || Array.isArray(c.anchor))) throw invalid(`${item}: comment ${i + 1}: anchor is a JSON object`);
        if (source && (!c.anchor || 'page' in (c.anchor as Json))) throw invalid(`${item}: comment ${i + 1}: a comment on a source that is not in review is on a passage of it`);
        const a = source ? { ...(c.anchor as Json), file: source } : c.anchor as Json | undefined;
        if (a && 'file' in a) {
          const file = String(a.file), dir = doc.slice(0, doc.lastIndexOf('/') + 1);
          if (!doc) throw invalid(`${item}: comment ${i + 1}: anchor.file names a source of a paper: only a comment on a paper's PDF names one`);
          if (!file.startsWith(dir) || file.split('/').some((x) => x === '..' || x.startsWith('.')) || !/\.(tex|bib)$/i.test(file) || !w.files.has(file)) throw invalid(`${item}: comment ${i + 1}: anchor.file ${file} is no source of ${doc}`);
        }
        return a ? { ...c, anchor: a } : c;
      });
      todo.push({ row, comments, made });
    }
    for (const a of answers) this.checkAnswer(Number(a.question), a, p.id);
    const held = [...p.rows.values()].filter((r) => r.held && (!only || r.worktree === only));
    if (!todo.length && !answers.length && !held.length) throw invalid(`nothing to send in ${p.id}`);
    const at = this.now();
    let written = 0;
    for (const { row, comments, made } of todo) {
      if (made) p.rows.set(row.item, row);
      const w = p.worktrees.get(row.worktree), rel = row.item.slice(row.worktree.length + 1);
      // a comment on a region of a document's PDF, or of the PDF beside a latex item, is found in the document's sources
      const doc = !w ? '' : row.kind === 'pdf' ? this.documentOf(w, rel) : row.kind === 'latex' ? this.documentOf(w, this.compiledOf(w, rel)?.path ?? '') : '';
      for (const c of comments) {
        const kind = c.kind === 'explain' || c.kind === 'approve' ? c.kind : 'comment', text = String(c.text ?? '').trim();
        const named = (c.anchor as Json | undefined)?.file, lines = (c.anchor as Json | undefined)?.lines;
        const source = named && doc ? { file: String(named), lines, by: 'master' } : doc && w ? this.sourceOf(w, doc, c.anchor) : undefined;
        row.comments.push({ id: ++this.ids, kind, ...(c.anchor ? { anchor: c.anchor } : {}), text: text || (kind === 'explain' ? 'Explain this passage' : kind === 'approve' ? 'Approve' : 'rejected'), at, read: false, ...(source ? { source } : {}) });
        written++;
      }
      if (row.state === 'needs_review') Object.assign(row, { state: 'commented', last: 'commented', at });
    }
    for (const r of held) Object.assign(r, { held: false, news: true, newsAt: at });
    const asked = answers.map((a) => this.answer(Number(a.question), a));
    for (const row of new Set(todo.map((t) => t.row))) this.told(p, row.item);
    for (const r of held) this.told(p, r.item);
    this.emit('projects.changed', {});
    return { items: [...new Set([...todo.map((t) => t.row), ...held])].map((r) => this.itemOf(p, r)), questions: asked, comments: written, approvals: held.length, answers: asked.length };
  }

  private checkAnswer(id: number, a: Json, project = ''): Question {
    const q = this.questions.get(id);
    if (!q || (project && q.project !== project)) throw notFound(`no question ${id}`);
    if (q.answer) throw conflict(`question ${id} was answered ${q.answered_at}`);
    const options = (a.options ?? []) as string[], text = String(a.text ?? '').trim();
    if (!options.length && !text) throw invalid('an answer names options, words, or both');
    if (options.some((k) => !q.options.some((o) => o.key === k))) throw invalid(`question ${id} has no such option`);
    if (options.length && (options.length < q.least || options.length > q.most)) throw invalid(`question ${id} takes ${q.least} to ${q.most} options`);
    return q;
  }

  private answer(id: number, a: Json): Question {
    const q = this.checkAnswer(id, a), options = (a.options ?? []) as string[];
    q.answer = { options, labels: options.map((k) => q.options.find((o) => o.key === k)!.label), text: String(a.text ?? '').trim() };
    q.answered_at = this.now();
    this.emit('questions.changed', { question: q });
    this.emit('inbox.changed', {});
    this.emit('worktrees.changed', { project: q.project });
    return q;
  }

  // ---- files ----
  /** The PDF a latex item is reviewed beside (contract, "A latex item's compiled PDF"): its path from the worktree's top
   *  and its file; null when none is there. */
  private compiledOf(w: Tree, path: string, files: Map<string, { bytes: Buffer }> = w.files): { path: string; file: { bytes: Buffer; at?: string } } | null {
    const stem = path.replace(/\.[^./]*$/, ''), dirOf = (x: string) => (x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '');
    for (let dir = dirOf(path); ; dir = dirOf(dir)) {
      const want = dir ? stem.slice(dir.length + 1) : stem;
      const docs = [...files.keys()].filter((k) => k.endsWith('.tex') && dirOf(k) === dir && files.has(k.replace(/\.tex$/, '.pdf'))).sort()
        .filter((k) => files.get(k)!.bytes.toString('utf8').split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n').includes('\\documentclass'));
      const named = docs.find((k) => k === path || new RegExp(`\\{\\s*(\\./)?${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.tex)?\\s*\\}`).test(files.get(k)!.bytes.toString('utf8')));
      const doc = named ?? docs[0];
      if (doc) { const pdf = doc.replace(/\.tex$/, '.pdf'); return { path: pdf, file: files.get(pdf)! }; }
      if (!dir || `${dir}/` === DOCS || dir === DOCS.slice(0, -1)) break;
    }
    const own = `${stem}.pdf`, f = files.get(own);
    return f ? { path: own, file: f } : null;
  }

  private serveFile(p: Project, q: URLSearchParams, res: ServerResponse, head: boolean): void {
    const item = q.get('item') ?? '', row = p.rows.get(item), at = item.indexOf(':'), wt = item.slice(0, at), path = item.slice(at + 1);
    const w = p.worktrees.get(wt);
    if (!row || !w) throw notFound(`${item} is not in review in ${p.id}`);
    const compiled = q.get('compiled') === '1', base = q.get('base') === '1', f = w.files.get(path);
    const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' };
    const type = (name: string, b: Buffer) => TYPES[ending(name)] && (ending(name) === '.pdf' || PICTURES.includes(ending(name))) ? TYPES[ending(name)]! : binary(b) ? 'application/octet-stream' : 'text/plain; charset=utf-8';
    const send = (b: Buffer, name: string) => { res.writeHead(200, { ...headers, 'Content-Type': type(name, b), 'Content-Length': String(b.length), 'X-Hub-Hash': blob(b) }); res.end(head ? undefined : b); };
    if (compiled && row.kind === 'latex') {
      if (base) {
        const kept = row.base ? row.compiled : this.compiledOf(w, path, new Map([...w.baseline].map(([k, b]) => [k, { bytes: b }])))?.file.bytes;
        if (!kept) throw notFound(`${item}: no compiled PDF was kept`);
        headers['X-Hub-Base'] = row.base ? 'approved' : 'baseline';
        send(kept, 'x.pdf');
        return;
      }
      const pdf = this.compiledOf(w, path);
      if (!pdf) throw notFound(`${item}: no compiled PDF beside it`);
      headers['X-Hub-Compiled'] = pdf.path.split('/').map(encodeURIComponent).join('/');
      if (f && pdf.file.at && pdf.file.at < f.at) headers['X-Hub-Compiled-Stale'] = '1';
      send(pdf.file.bytes, pdf.path);
      return;
    }
    if (base) {
      const b = row.base ? row.baseBytes : w.baseline.get(path);
      if (!b) throw notFound(`${item}: it is new`);
      headers['X-Hub-Base'] = row.base ? 'approved' : 'baseline';
      send(b, path);
      return;
    }
    if (!f) { res.writeHead(404, { 'Content-Type': 'application/json', 'X-Hub-Hash': 'gone' }); res.end(head ? undefined : JSON.stringify({ error: { code: 'not_found', message: `${item}: the file is gone` } })); return; }
    send(f.bytes, path);
  }

  /** The files of an `openspec` folder: the main checkout's, or a worktree's. */
  private docsOf(p: Project, worktree: string): Map<string, File> {
    const files = worktree ? this.tree(p, worktree).files : p.main, out = new Map<string, File>();
    for (const [k, f] of files) if (k.startsWith(DOCS)) out.set(k.slice(DOCS.length), f);
    return out;
  }

  private treeOf(p: Project, worktree: string): Json {
    const docs = this.docsOf(p, worktree), files: Json[] = [];
    for (const [path, f] of [...docs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const name = path.slice(path.lastIndexOf('/') + 1), dir = path.slice(0, path.lastIndexOf('/') + 1);
      if (hidden(path) || name === 'paper.yaml' || path === 'config.yaml' || path === 'config.yml' || path.startsWith('schemas/') || BUILD.some((e) => name.endsWith(e) && docs.has(`${dir}${name.slice(0, -e.length)}.tex`))) continue;
      files.push({ path, size: f.bytes.length, modified_at: f.at, type: typeOf(path, f.bytes), ...(isEvidence(path) ? { evidence: true } : {}) });
    }
    const top = worktree ? this.tree(p, worktree).path : p.repo;
    return { project: p.id, ...(worktree ? { worktree } : {}), docs: `${top}/openspec`, exists: files.length > 0 || docs.size > 0 || !this.emptyDocs.has(`${p.id}\u001f${worktree}`), truncated: false, files };
  }
  /** Trees a test said have no `openspec` folder at all. */
  readonly emptyDocs = new Set<string>();

  private sandboxed(res: ServerResponse, name: string, b: Buffer, head: boolean): void {
    const e = ending(name), type = e === '.pdf' || PICTURES.includes(e) || e === '.svg' ? TYPES[e]! : 'text/plain; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': String(b.length), 'X-Hub-Hash': blob(b), 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'Cache-Control': 'no-store' });
    res.end(head ? undefined : b);
  }

  /** A path a doc writes, resolved from the doc's folder; null when it leaves the folder. */
  private resolve(from: string, written: string): string | null {
    const out = from.split('/').slice(0, -1);
    for (const part of written.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
    }
    return out.join('/');
  }

  private asset(p: Project, q: URLSearchParams, res: ServerResponse): void {
    const item = q.get('item') ?? '', written = q.get('path') ?? '';
    // an item in review is named whole; else a path `tree` lists, of the worktree named or of the main checkout
    const row = q.has('worktree') ? undefined : p.rows.get(item);
    const wt = row ? row.worktree : q.get('worktree') ?? '', doc = row ? item.slice(wt.length + 1) : `${DOCS}${item}`;
    const files = wt ? this.tree(p, wt).files : p.main, to = this.resolve(doc, written);
    const f = to && !hidden(to) && [...PICTURES, '.svg'].includes(ending(to)) && /\.(md|markdown)$/i.test(doc) && files.has(doc) ? files.get(to) : undefined;
    if (!f) throw notFound(`no picture ${written} beside ${item}`);
    this.sandboxed(res, to!, f.bytes, false);
  }

  /** One file of a project's media folder, whole or the part a Range header asks for (contract, "Media"). The folder is
   *  the main checkout's for every worktree, as the workspace's link step makes it. */
  private serveMedia(p: Project, rel: string[], q: URLSearchParams, req: IncomingMessage, res: ServerResponse, head: boolean): void {
    const path = rel.join('/'), wt = q.get('worktree') ?? '';
    if (wt) this.tree(p, wt);
    const b = rel.some((x) => !x || x === '.' || x === '..' || x.startsWith('.')) ? undefined : this.media.get(`${p.id}/${path}`);
    this.mediaLog.push(`${req.method} ${path}${req.headers.range ? ` ${req.headers.range}` : ''}${b ? '' : ' 404'}`);
    if (!b) throw notFound(`no media file ${path} in ${p.id}`);
    const e = ending(path), type = MEDIA_TYPES[e] ?? 'application/octet-stream';
    const own = `http://${req.headers.host}`;
    const headers: Record<string, string> = {
      'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes',
      'Content-Security-Policy': type.startsWith('text/html') ? `sandbox allow-scripts; default-src 'unsafe-inline' data: blob: ${own}; frame-ancestors ${own}` : 'sandbox',
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, b.length - Number(range[2])), end = range[1] && range[2] ? Math.min(Number(range[2]), b.length - 1) : b.length - 1;
      if (start >= b.length || start > end) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${b.length}` }); res.end(); return; }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${b.length}`, 'Content-Length': String(end - start + 1) });
      res.end(head ? undefined : b.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': String(b.length) });
    res.end(head ? undefined : b);
  }

  // ---- the vault ----
  private vaultTree(root: string): Json {
    if (root.split('/').some((x) => x.startsWith('.')) || root.includes('//')) throw invalid(`a vault folder is named from the vault's top, with no hidden or empty part: "${root}" is not`);
    const head = root ? `${root}/` : '', files: Json[] = [], dirs = new Map<string, string>();
    for (const [path, f] of [...this.vault].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (!path.startsWith(head) || hidden(path)) continue;
      const type = typeOf(path, f.bytes);
      if (type !== 'other') files.push({ path, size: f.bytes.length, modified_at: f.at, type });
      const parts = path.split('/').slice(0, -1);
      for (let i = head ? root.split('/').length + 1 : 1; i <= parts.length; i++) dirs.set(parts.slice(0, i).join('/'), parts.slice(0, i - 1).join('/'));
    }
    return { root, vault: this.vaultDir, exists: !root || files.length > 0 || dirs.size > 0, truncated: false, dirs: [...dirs].map(([path, parent]) => ({ path, parent })), files };
  }

  private tick(body: Json): Json {
    const path = String(body.path ?? ''), f = this.vault.get(path), line = Number(body.line);
    if (!f) throw notFound(`no file "${path}" in the vault`);
    if (!/\.(md|markdown)$/i.test(path)) throw invalid(`${path} is no markdown file: only a task-list line of a .md file is ticked`);
    if (typeof body.was !== 'string' || typeof body.checked !== 'boolean' || !(line >= 1)) throw invalid('path, line, was and checked are required');
    const lines = f.bytes.toString('utf8').split('\n'), now = (lines[line - 1] ?? '').replace(/\r$/, '');
    const m = /^(\s*[-*+]\s+\[)([ xX])(\].*)$/.exec(now);
    if (now !== body.was || !m) throw new Refusal(409, 'stale', `line ${line} of ${path} is not the line that was shown`);
    lines[line - 1] = `${m[1]}${body.checked ? 'x' : ' '}${m[3]}${(lines[line - 1] ?? '').endsWith('\r') ? '\r' : ''}`;
    this.vault.set(path, { bytes: Buffer.from(lines.join('\n'), 'utf8'), at: this.now() });
    this.emit('vault.changed', {});
    return { path, line, text: lines[line - 1]!.replace(/\r$/, '') };
  }

  /** Writes a file of the vault, by its path from the vault's top. */
  note(path: string, content: string | Buffer): void {
    this.vault.set(path, { bytes: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), at: this.now() });
    this.emit('vault.changed', {});
  }

  // ---- HTTP ----
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1'), path = url.pathname, method = req.method ?? 'GET';
    try {
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) throw new Refusal(403, 'invalid', 'the hub answers a loopback host only');
      if (!path.startsWith('/v1/')) { this.page(path, res); return; }
      if (path === '/v1/stream') { this.stream(res); return; }
      if (path === '/v1/papers' || path.startsWith('/v1/papers/')) { this.pass(req, res); return; }
      const body = method === 'GET' || method === 'HEAD' || method === 'DELETE' ? {} : await this.bodyOf(req);
      const out = this.route(method, path, url.searchParams, body, req, res);
      if (out === undefined) return;                       // the route answered by itself
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      const r = e instanceof Refusal ? e : new Refusal(500, 'internal', e instanceof Error ? e.message : String(e));
      if (res.headersSent) { res.end(); return; }
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: { code: r.code, message: r.message } }));
    }
  }

  private bodyOf(req: IncomingMessage): Promise<Json> {
    return new Promise((done, fail) => {
      const parts: Buffer[] = [];
      req.on('data', (c: Buffer) => parts.push(c));
      req.on('end', () => { try { done(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) as Json : {}); } catch { fail(invalid('the body is no JSON')); } });
      req.on('error', fail);
    });
  }

  /** Passes a request under `/v1/papers` on to the papers service, as the hub does: the method, the path, the query,
   *  Content-Type, Origin and the body go to it, and its answer comes back as it is (a stream too). */
  private pass(req: IncomingMessage, res: ServerResponse): void {
    if (!this.papers) throw notFound('the papers service is off');
    const headers: Record<string, string> = {};
    for (const k of ['content-type', 'origin', 'accept', 'last-event-id']) { const v = req.headers[k]; if (typeof v === 'string') headers[k] = v; }
    const out = httpRequest(this.papers + (req.url ?? ''), { method: req.method ?? 'GET', headers }, (got) => {
      res.writeHead(got.statusCode ?? 502, got.headers);
      got.pipe(res);
    });
    out.on('error', () => {
      if (res.headersSent) { res.end(); return; }
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'unavailable', message: 'the papers service does not answer' } }));
    });
    res.on('close', () => out.destroy());
    req.pipe(out);
  }

  /** A project's coordinator as the hub answers it. */
  private coordinatorOf(p: Project): Json { return { project: p.id, terminal: '', since: '', ...this.coordinators.get(p.id) }; }

  /** Names a project's coordinator's terminal ('' for none), as its session does with `hub coordinator`. */
  coordinator(project: string, terminal: string): void {
    const p = this.need(project);
    if (terminal) this.coordinators.set(p.id, { terminal, since: this.now() }); else this.coordinators.delete(p.id);
    this.emit('coordinator.changed', { project: p.id });
  }

  private stream(res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ version: this.version })}\n\n`);
    this.streams.add(res);
    res.on('close', () => this.streams.delete(res));
  }

  /** The page's own files, as the hub serves them. */
  private page(path: string, res: ServerResponse): void {
    const rel = normalize(decodeURIComponent(path === '/' ? '/index.html' : path)), full = join(this.ui, rel);
    if (!full.startsWith(this.ui + sep) || !existsSync(full) || !statSync(full).isFile()) throw notFound(`no file ${path}`);
    res.writeHead(200, { 'Content-Type': TYPES[ending(full)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" });
    res.end(readFileSync(full));
  }

  private route(method: string, path: string, q: URLSearchParams, body: Json, req: IncomingMessage, res: ServerResponse): Json | Json[] | undefined {
    const parts = path.split('/').slice(2).map(decodeURIComponent), [a, b, c, d] = parts, is = (m: string, n: number) => method === m && parts.length === n;
    if (a === 'health' && is('GET', 1)) return { ok: true, version: this.version, workspace: this.workspace, notify: this.notify.ready ? 'ready' : `not ready: ${this.notify.missing || this.notify.why}`, vault: this.vaultDir, orca: 'off', synctex: 'off' };
    if (a === 'inbox' && is('GET', 1)) return this.inbox();
    if (a === 'away' && is('GET', 1)) return this.away;
    if (a === 'away' && is('PUT', 1)) {
      if (typeof body.away !== 'boolean') throw invalid('away is true or false');
      this.away = { away: body.away, since: this.now() };
      this.emit('away.changed', this.away);
      this.emit('notify.changed', {});
      return this.away;
    }
    if (a === 'notify' && is('GET', 1)) return { ...this.away, ...this.notify };
    if (a === 'notices' && c === 'known' && is('POST', 3)) {
      const n = this.notices.get(Number(b));
      if (!n) throw notFound(`no notice ${b}`);
      if (!n.known) { n.known = this.now(); this.emit('notices.changed', { project: n.project }); this.emit('inbox.changed', {}); }
      return this.noticeOf(n);
    }
    if (a === 'questions' && c === 'answer' && is('POST', 3)) return this.answer(Number(b), body);
    if (a === 'vault') {
      if (b === 'tree' && is('GET', 2)) return this.vaultTree(q.get('root') ?? '');
      if (b === 'doc' && (method === 'GET' || method === 'HEAD')) {
        const f = this.vault.get(q.get('path') ?? '');
        if (!f) throw notFound(`no file "${q.get('path')}" in the vault`);
        this.sandboxed(res, q.get('path')!, f.bytes, method === 'HEAD');
        return undefined;
      }
      if (b === 'tick' && is('POST', 2)) return this.tick(body);
    }
    if (a === 'mcp' && is('POST', 2)) {
      if (!req.headers['x-hub-client']) throw new Refusal(403, 'invalid', 'only the hub\'s own command calls a tool');
      return this.tool(b!, body.client as Client, (body.args ?? {}) as Json);
    }
    if (a !== 'projects') throw notFound(`no route ${method} ${path}`);
    if (is('GET', 1)) return [...this.projects.values()].sort((x, y) => y.priority - x.priority || (x.id < y.id ? -1 : 1)).map((p) => this.projectOf(p));
    const p = this.need(b ?? '');
    if (c === 'coordinator') {
      if (is('GET', 3)) return this.coordinatorOf(p);
      if (is('PUT', 3)) {
        if (typeof body.terminal !== 'string') throw invalid('send {"terminal": "<the Orca terminal\'s handle>"}, or "" for none');
        this.coordinator(p.id, body.terminal);
        return this.coordinatorOf(p);
      }
      if (d === 'line' && is('POST', 4)) {
        const line = body.line as unknown, at = this.coordinators.get(p.id);
        if (typeof line !== 'string' || !line || line.length > 2000 || /[\u0000-\u001f\u007f]/.test(line)) throw invalid('line is one line of 1 to 2000 characters');
        if (!at) throw conflict(`no coordinator is named for ${p.id}: the line is not sent`);
        if (!this.orca) throw new Refusal(502, 'unavailable', 'the hub has no command to reach a terminal (--orca): the line is not sent');
        this.lines.push({ project: p.id, terminal: at.terminal, line });
        return { project: p.id, terminal: at.terminal, sent: true };
      }
    }
    if (is('DELETE', 2)) {
      if (p.there) throw conflict(`${p.id} is there: only a project whose folder is gone is forgotten`);
      this.projects.delete(p.id);
      for (const [k, x] of this.questions) if (x.project === p.id) this.questions.delete(k);
      for (const [k, x] of this.notices) if (x.project === p.id) this.notices.delete(k);
      this.emit('projects.changed', { deleted: p.id });
      return { deleted: p.id };
    }
    if (is('PATCH', 2)) {
      if (!Number.isSafeInteger(body.priority)) throw invalid('priority is a whole number');
      p.priority = body.priority as number;
      this.emit('projects.changed', {});
      this.emit('inbox.changed', {});
      return this.projectOf(p);
    }
    if (!p.there && method !== 'GET') throw notFound(`${p.id} is gone`);
    switch (c) {
      case 'worktrees':
        if (is('GET', 3)) return this.worktreesOf(p);
        if (is('GET', 4)) {
          const w = this.tree(p, d!);
          return { project: p.id, worktree: this.worktreeOf(p, w), items: this.itemsOf(p, w.name, ''), questions: [...this.questions.values()].filter((x) => x.project === p.id && x.worktree === w.name),
            notices: [...this.notices.values()].filter((n) => n.project === p.id && n.worktree === w.name && !n.settled && !n.known).map((n) => this.noticeOf(n)) };
        }
        break;
      case 'items': if (is('GET', 3)) return this.itemsOf(p, q.get('worktree') ?? '', q.get('kind') ?? ''); break;
      case 'tree': if (is('GET', 3)) return this.treeOf(p, q.get('worktree') ?? ''); break;
      case 'builds': if (is('GET', 3) && !this.noBuilds) return this.buildsOf(p, q); break;
      case 'file': if (parts.length === 3 && (method === 'GET' || method === 'HEAD')) { this.serveFile(p, q, res, method === 'HEAD'); return undefined; } break;
      case 'doc':
        if (parts.length === 3 && (method === 'GET' || method === 'HEAD')) {
          const docs = this.docsOf(p, q.get('worktree') ?? ''), f = docs.get(q.get('path') ?? '');
          if (!f || hidden(q.get('path')!)) throw notFound(`no doc ${q.get('path')} in ${p.id}`);
          this.sandboxed(res, q.get('path')!, f.bytes, method === 'HEAD');
          return undefined;
        }
        break;
      case 'asset': if (is('GET', 3)) { this.asset(p, q, res); return undefined; } break;
      case 'media':
        if (parts.length >= 5 && (method === 'GET' || method === 'HEAD')) { this.serveMedia(p, parts.slice(3), q, req, res, method === 'HEAD'); return undefined; }
        break;
      case 'diff':
        if (is('GET', 3)) {
          const item = q.get('item') ?? '', row = p.rows.get(item);
          if (!row) throw notFound(`${item} is not in review in ${p.id}`);
          const w = this.tree(p, row.worktree), path2 = item.slice(row.worktree.length + 1), was = row.base ? row.baseBytes : w.baseline.get(path2), now = w.files.get(path2)?.bytes;
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(was && now && !was.equals(now) ? unifiedDiff(was.toString('utf8'), now.toString('utf8')) : '');
          return undefined;
        }
        break;
      case 'approve':
        if (is('POST', 3)) {
          const many = Array.isArray(body.items), list = many ? body.items as Json[] : [body];
          if (many && (list.length > 200 || new Set(list.map((x) => x.item)).size !== list.length)) throw invalid('at most 200 items, each once');
          const undo = new Map([...p.rows].map(([k, r]) => [k, { ...r }]));
          try {
            const rows = list.map((x) => this.approveOne(p, x));
            for (const r of rows) this.told(p, r.item);
            this.emit('projects.changed', {});
            return many ? rows.map((r) => this.itemOf(p, r)) : this.itemOf(p, rows[0]!);
          } catch (e) { p.rows.clear(); for (const [k, r] of undo) p.rows.set(k, r); throw e; }
        }
        break;
      case 'send': if (is('POST', 3)) return this.send(p, body); break;
      case 'comments':
        if (is('POST', 3)) {
          const rounds = Array.isArray(body.rounds) ? body.rounds : [{ item: body.item, hash: body.hash, comments: Array.isArray(body.comments) ? body.comments : [{ text: body.text, ...(body.anchor ? { anchor: body.anchor } : {}) }] }];
          return this.send(p, { rounds });
        }
        break;
    }
    throw notFound(`no route ${method} ${path}`);
  }
}
