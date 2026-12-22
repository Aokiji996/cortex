// A small stand-in for the hub, for the tests and for trying the extension by hand. It follows the
// contract (.dev/contract/README.md) and keeps everything in memory. It does only what a code
// review needs:
//
// - projects, each a repository whose main checkout is never reviewed, and its worktrees, read from
//   git (`git worktree list`) wherever their folders lie, each with its holder, what its holder has
//   not read, and whether it is settled;
// - the code items of a worktree, their files and what they are compared with (what master
//   approved, else the file at the merge base of the worktree and the main checkout), and the stream;
// - Send: an approval is final at once and held until master's Send; `POST send {rounds, worktree}`
//   carries the rounds and releases that worktree's held approvals, all or nothing, one wake of its
//   holder; `POST comments` is a Send of the whole project; approval of many items; a note on an
//   approval; comment kinds; an approval clears the comments of earlier Sends, and comments a Send
//   carries for an approved item stay on it;
// - every changed file: a changed file no agent marked (`change`), a decided file that changes
//   waits again (`last`), a deleted file is a deletion (`gone`);
// - checks: `check` (from another type than the holder's) and `unchecked`.
//
// The real hub finds projects, worktrees and changed files by itself; this one is told a project
// (`addProject`) and a changed file (`change`). `take`, `mark`, `unmark`, `settle`, `check` and
// `read` play the agents' side, which the hub takes over MCP. `mark` and `settle` are taken without
// the gate a holder meets (a clean check of another type first): the review shows what stands.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import nodePath from 'node:path';
import type { Check, Comment, CommentKind, Holder, Item, Project, Worktree } from '../src/hub/types.ts';
import { blobHash } from '../src/review/text.ts';

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = (m: string) => new HttpError(400, 'invalid', m);
const notFound = (m: string) => new HttpError(404, 'not_found', m);
const conflict = (m: string) => new HttpError(409, 'conflict', m);
const changed = (m: string) => new HttpError(409, 'changed', m);

export { blobHash };

/** A refusal about one of several items, named in front as the hub names it: "w1:src/a.ts: changed since it was shown". */
const naming = (item: unknown, err: HttpError): HttpError => {
  const name = String(item);
  if (err.message.startsWith(`${name}: `)) return err;
  const words = err.message.startsWith(`${name} `) ? err.message.slice(name.length + 1) : err.message;
  return new HttpError(err.status, err.code, `${name}: ${words}`);
};

const loopback = (hostport: string): boolean => {
  let host = hostport;
  const m = /^\[(.*)\](?::\d+)?$/.exec(hostport) ?? /^([^:]*)(?::\d+)?$/.exec(hostport);
  if (m) host = m[1];
  return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
};

/** How long this hub may take to see a file changed on disk and say so on the stream. */
export const LOOKS_WITHIN_MS = 2000;

const WORKTREE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** An agent's types: the CLI it runs in. */
const TYPES = ['cc', 'cx', 'ag'];
const KINDS: CommentKind[] = ['comment', 'explain', 'approve'];
/** A kind's words when master wrote none. */
const EMPTY: Record<CommentKind, string> = { comment: 'rejected', explain: 'Explain this passage', approve: 'Approve' };

/** A served file: bytes with their hash in X-Hub-Hash, and the headers it adds. */
class Raw {
  readonly bytes: Buffer;
  readonly hash: string;
  readonly headers: Record<string, string>;
  constructor(bytes: Buffer, hash: string, headers: Record<string, string> = {}) {
    this.bytes = bytes;
    this.hash = hash;
    this.headers = headers;
  }
}

interface Row {
  project: string;
  item: string;
  worktree: string;
  kind: string;
  state: Item['state'];
  by: string;
  base: string;
  at: string;
  held: boolean;
  note: string;
  note_done: boolean;
  /** The hash an agent marked the file at; '' when no agent did since it changed. The item answers only whether it is still so (`marked`). */
  markedAt: string;
  /** The hash master last decided on (`gone` for a deletion), and how. */
  decided: string;
  last: '' | 'approved' | 'commented';
  gone: boolean;
  unchecked: boolean;
}

export class FakeHub {
  projects: Project[] = [];
  rows: Row[] = [];
  comments = new Map<string, Comment[]>();
  /** The checks, by `<project>\n<item>`: which type checked which hash. */
  checks = new Map<string, Check & { hash: string }>();
  /** The holders, by `<project>\n<worktree>`. */
  holders = new Map<string, Holder>();
  /** What master sent and a worktree's holder has not read, by `<project>\n<worktree>`: how many things, and since when. */
  unread = new Map<string, { n: number; since: string }>();
  /** The approved contents, by their blob hash: the hub keeps them in git, this one in memory. */
  bases = new Map<string, Buffer>();
  url = '';
  /** "<METHOD> <pathname>" answered with a 500 the next time it is asked, once. */
  failOnce = new Set<string>();
  /** "<METHOD> <pathname>" answered only after this many milliseconds: a slow hub. */
  delays = new Map<string, number>();
  /** Every request it was sent, in order (not the stream): "<METHOD> <pathname>". */
  asked: string[] = [];
  /** The headers of every request, in the same order. */
  headers: http.IncomingHttpHeaders[] = [];
  /** The body of every POST, in the order asked. */
  bodies: Array<{ at: string; body: any }> = [];
  /** How often it looks at the files in review for a change on disk (the hub: every 3 s). */
  lookMs = 200;
  /** How long a file must be gone to be a deletion (the hub: ten seconds). */
  missingMs = 400;
  /** How often a holder was woken by master's Send: once per holder it gave something to, however many items it held. */
  wakes = 0;
  private nextComment = 1;
  private clock = 0;
  private server?: http.Server;
  private streams = new Set<http.ServerResponse>();
  private looker?: ReturnType<typeof setInterval>;
  private seen = new Map<string, string>();
  private missing = new Map<string, number>();

  get followers(): number {
    return this.streams.size;
  }

  /** Times that always grow, so that the order by `at` is the order of events. */
  private now(): string {
    const t = Math.max(Date.now(), this.clock + 1);
    this.clock = t;
    return new Date(t).toISOString();
  }

  async start(port = 0): Promise<string> {
    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.looker = setInterval(() => this.look(), this.lookMs);
    return this.url;
  }

  async stop(): Promise<void> {
    clearInterval(this.looker);
    for (const s of this.streams) s.destroy();
    this.streams.clear();
    const server = this.server;
    this.server = undefined;
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  }

  private emit(type: string, data: unknown): void {
    for (const s of this.streams) s.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  // ---- the store --------------------------------------------------------------------

  /** A project the hub found: its folder, one git repository of its own. (The hub finds it by itself; this one is told.) */
  addProject(id: string, repo: string): Project {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw invalid(`a project's name is 1 to 64 of a-z, 0-9, - and _, starting with a letter or a digit; "${id}" is not`);
    if (this.projects.some((p) => p.id === id)) throw new HttpError(409, 'conflict', `project "${id}" is there already`);
    const p: Project = { id, repo, docs: nodePath.join(repo, 'openspec'), there: true, priority: 0, held: 0 };
    this.projects.push(p);
    this.emit('projects.changed', { project: this.projectOut(p) });
    return this.projectOut(p);
  }

  /** A project as the list answers it: whether its folder is there, and how many of its approvals wait for master's Send. */
  private projectOut(p: Project): Project {
    return { ...p, there: fs.existsSync(p.repo), held: this.rows.filter((r) => r.project === p.id && r.held).length };
  }

  private project(id: string): Project {
    const p = this.projects.find((x) => x.id === id);
    if (p) return p;
    if (!this.projects.length) throw notFound(`no project "${id}", and there are no projects yet`);
    throw notFound(`no project "${id}"; the projects are: ${this.projects.map((x) => x.id).sort().join(', ')}`);
  }

  /**
   * The project's worktrees as git lists them: its linked worktrees, wherever their folders lie,
   * each named by the last part of its folder's path. The main checkout is none; one git lists as
   * prunable, whose folder is gone, whose name does not fit or is taken already is left out.
   */
  private linked(p: Project): Array<{ name: string; path: string; branch: string; head: string }> {
    const known = this.listed.get(p.id);
    if (known && Date.now() - known.at < this.listedFor) return known.list;
    const list = this.askGit(p);
    this.listed.set(p.id, { list, at: Date.now() });
    return list;
  }

  /** What git lists was asked a moment ago: it is asked at most four times a second, and again at once when the test says a worktree came or went. */
  listedFor = 250;
  private listed = new Map<string, { list: Array<{ name: string; path: string; branch: string; head: string }>; at: number }>();

  /** A worktree of the project came or went (the hub sees it by itself within seconds; this one is told). */
  worktreesChanged(project: string): void {
    this.listed.delete(project);
    this.changedWorktrees(project);
  }

  private askGit(p: Project): Array<{ name: string; path: string; branch: string; head: string }> {
    let out: string;
    try {
      out = execFileSync('git', ['-C', p.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return [];
    }
    const found: Array<{ name: string; path: string; branch: string; head: string }> = [];
    for (const block of out.split('\n\n').slice(1)) {
      const field = (name: string) => block.split('\n').find((l) => l === name || l.startsWith(name + ' '))?.slice(name.length + 1);
      const listed = field('worktree');
      if (!listed) continue;
      const path = nodePath.normalize(listed); // git on Windows writes forward slashes; the hub does not
      if (field('prunable') !== undefined || !fs.existsSync(path)) continue;
      const name = nodePath.basename(path);
      if (!WORKTREE.test(name)) continue;
      found.push({ name, path, branch: (field('branch') ?? '').replace(/^refs\/heads\//, ''), head: field('HEAD') ?? '' });
    }
    found.sort((a, b) => (a.path < b.path ? -1 : 1));
    return found.filter((w, i) => found.findIndex((x) => x.name === w.name) === i).sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /** One worktree of the project by its name; a refusal names the project's worktrees. */
  private linkedOne(p: Project, name: unknown): { name: string; path: string; branch: string; head: string } {
    const all = this.linked(p);
    const w = all.find((x) => x.name === name);
    if (w) return w;
    throw notFound(`no worktree "${String(name)}" in ${p.id}${all.length ? `; its worktrees are: ${all.map((x) => x.name).join(', ')}` : ', which has none'}`);
  }

  /** Where an item's file lies; the item as the hub writes it: `<worktree>:<path>`, the path from the worktree's top. */
  private place(p: Project, item: string): { item: string; wt: string; rel: string; dir: string; full: string } {
    const at = item.indexOf(':');
    if (at < 0) throw invalid(`an item is <worktree>:<path>; "${item}" is not`);
    const wt = item.slice(0, at);
    const rel = item.slice(at + 1);
    const parts = rel.split('/');
    if (!rel || rel.startsWith('/') || parts.some((x) => x === '' || x === '.' || x === '..')) throw invalid(`"${rel}" is no plain path inside the folder (no empty, . or .. parts)`);
    if (parts.some((x) => x.startsWith('.'))) throw invalid(`"${rel}" has a part that starts with a dot: it is never reviewed`);
    if (parts[0] === 'openspec') throw invalid(`"${rel}" lies under openspec: a document, which this stand-in does not review`);
    const dir = this.linkedOne(p, wt).path;
    return { item: `${wt}:${parts.join('/')}`, wt, rel: parts.join('/'), dir, full: nodePath.join(dir, ...parts) };
  }

  /** The file of an item now, as the hub reads it: a plain file inside its folder. */
  private read1(p: Project, item: string): { bytes: Buffer; hash: string } {
    const { full, dir } = this.place(p, item);
    let real: string;
    try {
      real = fs.realpathSync(full);
    } catch {
      throw notFound(`no file at ${item}`);
    }
    const root = fs.realpathSync(dir);
    if (!real.startsWith(root + nodePath.sep)) throw invalid(`${item} leads outside its worktree`);
    if (!fs.statSync(real).isFile()) throw invalid(`${item} is no plain file`);
    const bytes = fs.readFileSync(real);
    return { bytes, hash: blobHash(bytes) };
  }

  /** The merge base of each worktree, asked of git at most twice a second, and the files of a commit, which never change. */
  private mergeBases = new Map<string, { commit: string; at: number }>();
  private committed = new Map<string, Buffer | null>();

  /** The file at the merge base of the worktree's HEAD and the main checkout's HEAD; undefined when it stands nowhere there. */
  private baseline(p: Project, item: string): Buffer | undefined {
    const { rel, dir } = this.place(p, item);
    const git = (at: string, ...args: string[]) => execFileSync('git', ['-C', at, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
    let base = this.mergeBases.get(dir);
    if (!base || Date.now() - base.at > 500) {
      try {
        base = { commit: git(dir, 'merge-base', 'HEAD', git(p.repo, 'rev-parse', 'HEAD').toString().trim()).toString().trim(), at: Date.now() };
      } catch {
        return undefined;
      }
      this.mergeBases.set(dir, base);
    }
    const key = `${base.commit}:${rel}`;
    let bytes = this.committed.get(key);
    if (bytes === undefined) {
      try {
        bytes = git(dir, 'show', key);
      } catch {
        bytes = null;
      }
      this.committed.set(key, bytes);
    }
    return bytes ?? undefined;
  }

  private row(project: string, item: string): Row {
    const r = this.rows.find((x) => x.project === project && x.item === item);
    if (!r) throw notFound(`${item} is not in review in ${project}`);
    return r;
  }

  private newRow(project: string, item: string, by: string, markedAt: string): Row {
    const r: Row = { project, item, worktree: item.slice(0, item.indexOf(':')), kind: 'code', state: 'needs_review', by, base: '', at: this.now(), held: false, note: '', note_done: false, markedAt, decided: '', last: '', gone: false, unchecked: false };
    this.rows.push(r);
    return r;
  }

  /** The hash of the item's file now, `gone` for a deletion; undefined when it cannot be read now. */
  private hashNow(r: Row): string | undefined {
    if (r.gone) return 'gone';
    try {
      return this.read1(this.project(r.project), r.item).hash;
    } catch {
      return undefined;
    }
  }

  /** An item as the list answers it: with its hash now (when the file reads), its facts and its comments. */
  private itemOf(r: Row): Item {
    const hash = this.hashNow(r);
    const key = `${r.project}\n${r.item}`;
    const check = this.standing(r, hash);
    let baseline = false;
    try {
      baseline = !!this.baseline(this.project(r.project), r.item);
    } catch {
      // no project or no path: not in any baseline
    }
    return {
      project: r.project,
      item: r.item,
      worktree: r.worktree,
      kind: r.kind,
      state: r.state,
      by: r.by,
      base: r.base,
      at: r.at,
      ...(hash ? { hash } : {}),
      comments: structuredClone(this.comments.get(key) ?? []),
      held: r.held,
      ...(r.note ? { note: r.note } : {}),
      ...(r.note_done ? { note_done: true } : {}),
      marked: r.markedAt !== '' && r.markedAt === hash && !r.gone,
      last: r.last,
      gone: r.gone,
      baseline,
      check: check ? { by: check.by, at: check.at } : null,
      unchecked: r.unchecked,
    };
  }

  /** The clean check that stands on the item as it is now: of this hash, by another type than the holder's now. */
  private standing(r: Row, hash: string | undefined): (Check & { hash: string }) | undefined {
    const check = this.checks.get(`${r.project}\n${r.item}`);
    const holder = this.holders.get(`${r.project}\n${r.worktree}`);
    return check && hash && check.hash === hash && check.by !== holder?.client ? check : undefined;
  }

  private changedItem(project: string, item: string, inbox = true): void {
    const r = this.rows.find((x) => x.project === project && x.item === item);
    const review = r ? this.itemOf(r) : null;
    if (review?.hash && review.hash !== 'gone') this.seen.set(`${project}\n${item}`, review.hash);
    else this.seen.delete(`${project}\n${item}`);
    this.emit('items.changed', { project, item, review });
    if (inbox) this.emit('inbox.changed', { project });
  }

  private changedProject(project: string): void {
    const p = this.projects.find((x) => x.id === project);
    if (p) this.emit('projects.changed', { project: this.projectOut(p) });
  }

  /** A worktree came or went, its holder changed, or what its holder has not read changed. */
  private changedWorktrees(project: string): void {
    this.emit('worktrees.changed', { project });
  }

  /** A file of an item changed on disk, or is gone: the stream is told, with the item as it is now. */
  private look(): void {
    for (const r of [...this.rows]) {
      if (r.gone) continue;
      const key = `${r.project}\n${r.item}`;
      let hash: string | undefined;
      try {
        hash = this.read1(this.project(r.project), r.item).hash;
      } catch {
        // Gone or unreadable. A file that was approved or stands in what it is compared with, gone
        // for a while, is a deletion master decides; any other leaves review.
        const since = this.missing.get(key) ?? Date.now();
        this.missing.set(key, since);
        if (Date.now() - since < this.missingMs) continue;
        this.missing.delete(key);
        let inBaseline = false;
        try {
          inBaseline = !!this.baseline(this.project(r.project), r.item);
        } catch {
          // none
        }
        if (r.base || inBaseline) {
          if (r.state === 'approved' || r.state === 'commented') r.last = r.state;
          Object.assign(r, { gone: true, state: 'needs_review', held: false, markedAt: '', at: this.now() });
        } else {
          this.rows = this.rows.filter((x) => x !== r);
          this.comments.delete(key);
        }
        this.changedItem(r.project, r.item);
        continue;
      }
      this.missing.delete(key);
      if (this.seen.get(key) === hash) continue;
      const had = this.seen.has(key);
      this.seen.set(key, hash);
      if (!had) continue;
      this.afterChange(r, hash);
      this.changedItem(r.project, r.item);
    }
  }

  /** The file of a decided item changed: it waits again (save while master's note stands). */
  private afterChange(r: Row, hash: string): void {
    if (r.state === 'approved' && r.note && !r.note_done) return; // the change master's note asked for
    if (r.state === 'approved' || r.state === 'commented') {
      if (hash === r.decided) return;
      r.last = r.state;
      Object.assign(r, { state: 'needs_review', held: false, markedAt: '', at: this.now() });
    } else if (r.markedAt && r.markedAt !== hash) r.markedAt = '';
  }

  // ---- the agent's side ---------------------------------------------------------------

  /**
   * An agent takes a worktree (`take`): it is its holder from now on, the one before replaced, and
   * `gen` counts the worktree's holders from 1.
   */
  take(project: string, worktree: string, client: string, terminal = ''): Holder {
    const p = this.project(project);
    this.linkedOne(p, worktree);
    if (!TYPES.includes(client)) throw invalid(`an agent's type is cc, cx or ag; "${client}" is none`);
    const key = `${project}\n${worktree}`;
    const holder: Holder = { client, terminal, gen: (this.holders.get(key)?.gen ?? 0) + 1, since: this.now() };
    this.holders.set(key, holder);
    this.changedWorktrees(project);
    for (const r of this.rows.filter((x) => x.project === project && x.worktree === worktree)) this.changedItem(project, r.item, false);
    return holder;
  }

  /** The worktree's holder reads what master sent (`read`): nothing of it is unread any more. */
  read(project: string, worktree: string): void {
    if (this.unread.delete(`${project}\n${worktree}`)) this.changedWorktrees(project);
  }

  /** The worktree's holder puts a code item in review (`review` with need true): its comments are dropped, it is marked. `by` is the holder's type. */
  mark(project: string, item: string): Item {
    const p = this.project(project);
    const where = this.place(p, item);
    const by = this.holders.get(`${project}\n${where.wt}`)?.client;
    if (!by) throw conflict(`nobody holds ${where.wt}: only its holder puts an item in review`);
    const { bytes, hash } = this.read1(p, where.item);
    if (bytes.subarray(0, 8192).includes(0)) throw invalid(`${where.item} is a binary file: it is not reviewed`);
    let r = this.rows.find((x) => x.project === project && x.item === where.item);
    if (!r) r = this.newRow(project, where.item, by, hash);
    else {
      if (r.state !== 'needs_review') r.at = this.now();
      Object.assign(r, { state: 'needs_review', by, markedAt: hash, held: false, last: '', gone: false });
    }
    this.comments.delete(`${project}\n${where.item}`);
    this.changedItem(project, where.item);
    this.changedProject(project);
    return this.itemOf(r);
  }

  /** The holder takes the item out of review (`review` with need false): the row and its comments go. */
  unmark(project: string, item: string): void {
    this.row(project, item);
    this.rows = this.rows.filter((x) => !(x.project === project && x.item === item));
    this.comments.delete(`${project}\n${item}`);
    this.changedItem(project, item);
    this.changedProject(project);
  }

  /**
   * A changed file no agent marked: it waits for master with no agent's mark (`by` empty, `marked`
   * false). The hub finds it by itself; this one is told.
   */
  change(project: string, item: string): Item {
    const p = this.project(project);
    const where = this.place(p, item);
    const { hash } = this.read1(p, where.item);
    let r = this.rows.find((x) => x.project === project && x.item === where.item);
    if (!r) r = this.newRow(project, where.item, '', '');
    else this.afterChange(r, hash);
    this.seen.set(`${project}\n${where.item}`, hash);
    this.changedItem(project, where.item);
    return this.itemOf(r);
  }

  /**
   * The agent made the change master's note asked for (`review {settle: true}`): the file as it
   * is now becomes the item's base, with no new review. Refused without a note, while the approval
   * waits for Send, when the file is as master approved it, or when the note was settled already.
   */
  settle(project: string, item: string): Item {
    const p = this.project(project);
    const r = this.row(project, item);
    if (r.state !== 'approved' || !r.note) throw conflict(`master's approval of ${r.item} holds no note: put it in review (need: true) for master to see the change`);
    if (r.held) throw conflict(`master's approval of ${r.item} waits for master's Send`);
    if (r.note_done) throw conflict(`${r.item}: the note was settled already`);
    const { bytes, hash } = this.read1(p, r.item);
    if (hash === r.base) throw invalid(`${r.item} is as master approved it: nothing to settle`);
    this.bases.set(hash, bytes);
    Object.assign(r, { base: hash, decided: hash, note_done: true });
    this.seen.set(`${project}\n${r.item}`, hash);
    this.changedItem(project, r.item);
    return this.itemOf(r);
  }

  /**
   * A clean check of the item's file as it is now, by an agent of the type `by`: refused from the
   * holder's own type, and for a worktree nobody holds.
   */
  check(project: string, by: string, item: string): Item {
    const p = this.project(project);
    const r = this.row(project, item);
    if (!TYPES.includes(by)) throw invalid(`an agent's type is cc, cx or ag; "${by}" is none`);
    const holder = this.holders.get(`${project}\n${r.worktree}`);
    if (!holder) throw conflict(`nobody holds ${r.worktree}: a check counts only beside a holder`);
    if (holder.client === by) throw conflict(`${by} holds ${r.worktree}: a check counts only from another type`);
    const { hash } = this.read1(p, r.item);
    this.checks.set(`${project}\n${r.item}`, { by, at: this.now(), hash });
    this.changedItem(project, r.item);
    return this.itemOf(r);
  }

  // ---- master's side --------------------------------------------------------------------

  private sameAsShown(p: Project, r: Row, hash: unknown): string {
    if (typeof hash !== 'string' || !hash) throw invalid('hash is required: the hash of the file as master was shown it');
    if (r.gone) {
      if (hash !== 'gone') throw changed(`${r.item} changed since it was shown: look at it again`);
      return 'gone';
    }
    const now = this.read1(p, r.item);
    if (now.hash !== hash) throw changed(`${r.item} changed since it was shown: look at it again`);
    return now.hash;
  }

  /** One item's round, checked as the hub checks it; `named` puts the item in front of a refusal, as for several items. */
  private checkRound(p: Project, body: any, named: boolean): { r: Row; round: Array<{ kind: CommentKind; anchor?: unknown; text: string }> } {
    const who = (err: HttpError): HttpError => (named ? naming(body?.item, err) : err);
    let raw: Array<{ kind?: unknown; anchor?: unknown; text?: unknown }>;
    if (body.comments !== undefined && body.comments !== null) {
      if (!named && (body.text !== undefined || (body.anchor !== undefined && body.anchor !== null))) throw invalid('send one comment (text, anchor) or a round of them (comments), not both');
      if (!Array.isArray(body.comments) || body.comments.some((c: unknown) => !c || typeof c !== 'object')) throw invalid('comments is a list of comments, each {kind?, anchor?, text}');
      raw = body.comments;
    } else if (named) {
      raw = [];
    } else {
      raw = [{ kind: body.kind, anchor: body.anchor, text: body.text ?? '' }];
    }
    if (!raw.length) throw who(invalid('a round of comments holds at least one comment'));
    const round = raw.map((c, i) => {
      const n = raw.length > 1 ? `comment ${i + 1}: ` : '';
      const kind = (c.kind ?? 'comment') as CommentKind;
      if (!KINDS.includes(kind)) throw who(invalid(`${n || 'comment 1: '}kind is comment, explain or approve`));
      if (c.anchor !== undefined && c.anchor !== null && (typeof c.anchor !== 'object' || Array.isArray(c.anchor))) throw who(invalid(`${n}anchor is a JSON object`));
      if (kind !== 'comment' && (c.anchor === undefined || c.anchor === null)) throw who(invalid(`${n || 'comment 1: '}an ${kind} is on a passage: give its anchor`));
      const words = String(c.text ?? '').trim();
      return { kind, ...(c.anchor ? { anchor: c.anchor } : {}), text: words || EMPTY[kind] };
    });
    let r: Row;
    try {
      r = this.row(p.id, body.item);
      this.sameAsShown(p, r, body.hash);
    } catch (err) {
      throw who(err as HttpError);
    }
    return { r, round };
  }

  /**
   * Master's Send: the checked rounds written together, at one moment, and the held approvals named
   * released; the stream is told each item and the inbox once. What it gives a worktree's holder
   * counts as unread until that holder reads it, and each holder it gives something to is woken once.
   */
  private sendLocked(project: string, checked: Array<ReturnType<FakeHub['checkRound']>>, release: Row[]): { items: Item[]; comments: number; approvals: number } {
    const at = this.now();
    const touched: Row[] = [];
    const given = new Map<string, number>();
    const give = (worktree: string, n: number) => given.set(worktree, (given.get(worktree) ?? 0) + n);
    let comments = 0;
    for (const { r, round } of checked) {
      const key = `${project}\n${r.item}`;
      const list = this.comments.get(key) ?? [];
      for (const c of round) list.push({ id: this.nextComment++, kind: c.kind, ...(c.anchor ? { anchor: structuredClone(c.anchor) as any } : {}), text: c.text, at });
      comments += round.length;
      give(r.worktree, round.length);
      this.comments.set(key, list);
      // Comments on an approved item stay on it, and it stays approved; anything else is commented.
      if (r.state !== 'approved') Object.assign(r, { state: 'commented', at, decided: this.hashNow(r) ?? '', last: '' });
      touched.push(r);
    }
    for (const r of release) {
      r.held = false;
      give(r.worktree, 1);
      if (!touched.includes(r)) touched.push(r);
    }
    for (const [worktree, n] of given) {
      const key = `${project}\n${worktree}`;
      const before = this.unread.get(key);
      this.unread.set(key, { n: (before?.n ?? 0) + n, since: before?.since ?? at });
      if (this.holders.has(key)) this.wakes++;
    }
    for (const r of touched) this.changedItem(project, r.item, false);
    this.emit('inbox.changed', { project });
    this.changedProject(project);
    this.changedWorktrees(project);
    return { items: touched.map((r) => this.itemOf(r)), comments, approvals: release.length };
  }

  /** The rounds of a request, each checked; all are checked before any is written. */
  private roundsOf(p: Project, rounds: unknown): Array<ReturnType<FakeHub['checkRound']>> {
    if (rounds === undefined || rounds === null) return [];
    if (!Array.isArray(rounds) || rounds.some((x: unknown) => !x || typeof x !== 'object')) throw invalid('rounds is a list of rounds, each {item, hash, comments: [{kind?, anchor?, text}, …]}');
    const seen = new Set<string>();
    return rounds.map((rd: any) => {
      const c = this.checkRound(p, rd, true);
      if (seen.has(c.r.item)) throw invalid(`${rd.item}: named twice: send all of an item's comments in one round`);
      seen.add(c.r.item);
      return c;
    });
  }

  private commentOn(project: string, body: any): unknown {
    const p = this.project(project);
    // (It is master's Send of those comments: every held approval of the project goes with it.)
    const release = () => this.rows.filter((r) => r.project === project && r.held);
    if (body.rounds !== undefined && body.rounds !== null) {
      if (body.item !== undefined || body.hash !== undefined || body.text !== undefined || (body.anchor ?? null) !== null || (body.comments ?? null) !== null)
        throw invalid('send rounds alone: {rounds: [{item, hash, comments}, …]}, without item, hash, text, anchor or comments beside it');
      if (Array.isArray(body.rounds) && !body.rounds.length) throw invalid("rounds holds at least one item's round of comments");
      const checked = this.roundsOf(p, body.rounds);
      const sent = this.sendLocked(project, checked, release());
      return { items: sent.items.slice(0, checked.length) };
    }
    const checked = [this.checkRound(p, body, false)];
    return this.sendLocked(project, checked, release()).items[0];
  }

  private send(project: string, body: any): unknown {
    const p = this.project(project);
    const worktree = body.worktree;
    const one = worktree !== undefined && worktree !== null;
    if (one) this.linkedOne(p, worktree);
    const checked = this.roundsOf(p, body.rounds);
    // With `worktree`, a Send carries that worktree's comments and approvals alone.
    const stray = one ? checked.find((c) => c.r.worktree !== worktree) : undefined;
    if (stray) throw invalid(`${stray.r.item}: is no item of worktree ${worktree}, whose Send this is`);
    if (Array.isArray(body.answers) && body.answers.length) {
      const q = body.answers[0]?.question;
      throw notFound(`question ${q} is of no project here: this stand-in keeps no questions`);
    }
    const release = this.rows.filter((r) => r.project === project && r.held && (!one || r.worktree === worktree));
    if (!checked.length && !release.length) throw invalid(one ? `nothing of worktree ${worktree} waits to be sent in ${project}` : `nothing waits to be sent in ${project}`);
    return { ...this.sendLocked(project, checked, release), questions: [], answers: 0 };
  }

  /** One approval, checked; nothing written. */
  private checkApproval(p: Project, a: any): { r: Row; hash: string; note: string } {
    if (!a || typeof a !== 'object') throw invalid('an approval is {item, hash, note?}');
    const r = this.row(p.id, a.item);
    const note = a.note === undefined || a.note === null ? '' : a.note;
    if (typeof note !== 'string' || (a.note !== undefined && a.note !== null && (!note.trim() || note.length > 2000 || note.includes('\0')))) throw invalid('a note is 1 to 2000 characters, on one item');
    const hash = this.sameAsShown(p, r, a.hash);
    return { r, hash, note: note.trim() };
  }

  private approveLocked(project: string, { r, hash, note }: { r: Row; hash: string; note: string }): void {
    const p = this.project(project);
    if (hash !== 'gone') {
      const bytes = this.read1(p, r.item).bytes;
      this.bases.set(hash, bytes);
      r.base = hash;
    }
    // An approval is final at once and held until master's Send; it clears the comments of earlier Sends.
    // (The approval of a deletion is never unchecked: no checker reads a file that is gone.)
    Object.assign(r, { state: 'approved', held: true, note, note_done: false, decided: hash, last: '', at: this.now(), unchecked: hash !== 'gone' && !this.standing(r, hash) });
    this.comments.delete(`${project}\n${r.item}`);
  }

  private approve(project: string, body: any): unknown {
    const p = this.project(project);
    if (body.items !== undefined && body.items !== null) {
      if (body.item !== undefined || body.hash !== undefined) throw invalid('send items alone: {items: [{item, hash, note?}, …]}');
      if (!Array.isArray(body.items) || !body.items.length) throw invalid('items is a list of approvals, each {item, hash, note?}');
      if (body.items.length > 200) throw invalid('items holds at most 200');
      const seen = new Set<string>();
      const checked = body.items.map((a: any) => {
        let c;
        try {
          c = this.checkApproval(p, a);
        } catch (err) {
          throw naming(a?.item, err as HttpError);
        }
        if (seen.has(c.r.item)) throw invalid(`${c.r.item}: named twice`);
        seen.add(c.r.item);
        return c;
      });
      for (const c of checked) this.approveLocked(project, c);
      for (const c of checked) this.changedItem(project, c.r.item, false);
      this.emit('inbox.changed', { project });
      this.changedProject(project);
      return { items: checked.map((c: { r: Row }) => this.itemOf(c.r)) };
    }
    const c = this.checkApproval(p, body);
    const r = c.r;
    if (r.state === 'approved' && r.decided === c.hash && r.note === c.note) return this.itemOf(r); // the same approval again
    this.approveLocked(project, c);
    this.changedItem(project, r.item);
    this.changedProject(project);
    return this.itemOf(r);
  }

  /**
   * The project's worktrees by name, as the hub answers them: each with its folder, its branch and
   * head, its holder, how many of its items wait, are commented and approved, how many approvals
   * wait for Send, what its holder has not read, and whether it is settled (it has items, every one
   * approved and sent, none holding comments, none whose note waits).
   */
  private worktrees(p: Project): Worktree[] {
    return this.linked(p).map((w) => {
      const key = `${p.id}\n${w.name}`;
      const rows = this.rows.filter((r) => r.project === p.id && r.worktree === w.name);
      const open = rows.filter((r) => r.state !== 'approved' || r.held || (this.comments.get(`${p.id}\n${r.item}`) ?? []).length > 0 || (r.note && !r.note_done));
      const unread = this.unread.get(key);
      return {
        ...w,
        holder: this.holders.get(key) ?? null,
        openspec: [],
        waits: rows.filter((r) => r.state === 'needs_review').length,
        commented: rows.filter((r) => r.state === 'commented').length,
        approved: rows.filter((r) => r.state === 'approved').length,
        held: rows.filter((r) => r.held).length,
        unread: unread?.n ?? 0,
        unread_since: unread?.since ?? '',
        settled: rows.length > 0 && open.length === 0,
      };
    });
  }

  private diff(p: Project, item: string): string {
    const r = this.row(p.id, item);
    const now = r.gone ? '' : this.read1(p, r.item).bytes.toString('utf8');
    const base = r.base ? (this.bases.get(r.base)?.toString('utf8') ?? '') : (this.baseline(p, r.item)?.toString('utf8') ?? '');
    if (now === base) return '';
    const lines = (s: string) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
    const a = lines(base);
    const b = lines(now);
    return [`diff --git approved/${r.item} now/${r.item}`, `--- approved/${r.item}`, `+++ now/${r.item}`, `@@ -${a.length ? 1 : 0},${a.length} +${b.length ? 1 : 0},${b.length} @@`, ...a.map((l) => '-' + l), ...b.map((l) => '+' + l), ''].join('\n') + '\n';
  }

  // ---- HTTP -------------------------------------------------------------------------------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status: number, body: unknown) => {
      if (body instanceof Raw) {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox', 'X-Hub-Hash': body.hash, ...body.headers });
        return void res.end(body.bytes);
      }
      if (typeof body === 'string') {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        return void res.end(body);
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body) + '\n');
    };
    try {
      if (!loopback(req.headers.host ?? '')) throw new HttpError(421, 'invalid', 'the hub answers requests to its loopback address only');
      const origin = req.headers.origin;
      if (origin) {
        let ok = false;
        try {
          const o = new URL(origin);
          ok = o.protocol === 'http:' && loopback(o.host);
        } catch {
          // not an origin
        }
        if (!ok) throw new HttpError(403, 'invalid', 'the hub answers pages of its own address only');
      }
      if (req.method === 'GET' && url.pathname === '/v1/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(`event: hello\ndata: ${JSON.stringify({ version: 'fake' })}\n\n`);
        this.streams.add(res);
        req.on('close', () => this.streams.delete(res));
        return;
      }
      this.asked.push(`${req.method} ${url.pathname}`);
      this.headers.push(req.headers);
      const slow = this.delays.get(`${req.method} ${url.pathname}`);
      if (slow) await new Promise((r) => setTimeout(r, slow));
      if (this.failOnce.delete(`${req.method} ${url.pathname}`)) return send(500, { error: { code: 'internal', message: 'database is locked' } });
      let body: any = {};
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw invalid('send the body as application/json');
        try {
          body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        } catch {
          throw invalid('the body does not read');
        }
        this.bodies.push({ at: `${req.method} ${url.pathname}`, body });
      }
      const [status, made] = this.route(req.method ?? 'GET', url, body);
      send(status, made);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err instanceof GoneError) {
          res.writeHead(404, { 'Content-Type': 'application/json', 'X-Hub-Hash': 'gone' });
          return void res.end(JSON.stringify({ error: { code: err.code, message: err.message } }) + '\n');
        }
        send(err.status, { error: { code: err.code, message: err.message } });
      } else send(500, { error: { code: 'internal', message: String(err) } });
    }
  }

  private route(method: string, url: URL, body: any): [number, unknown] {
    const q = url.searchParams;
    const path = url.pathname.replace(/^\/v1\//, '').split('/').map(decodeURIComponent);
    const key = `${method} ${path.map((x, i) => (i === 1 && path[0] === 'projects' ? ':' : x)).join('/')}`;
    const on = (name: string) => q.get(name) === '1' || q.get(name) === 'true';
    switch (key) {
      case 'GET health':
        return [200, { ok: true, version: 'fake', workspace: '', notify: 'not ready', vault: '', orca: 'off' }];
      case 'GET projects':
        return [200, [...this.projects].sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1)).map((p) => this.projectOut(p))];
      case 'GET projects/:/items': {
        const p = this.project(path[1]);
        const kind = q.get('kind') ?? '';
        if (kind && !['markdown', 'latex', 'pdf', 'image', 'text', 'code', 'outer', 'docs'].includes(kind)) throw invalid(`kind is markdown, latex, pdf, image, text, code, outer or docs; "${kind}" is none`);
        const worktree = q.get('worktree') ?? '';
        if (worktree) this.linkedOne(p, worktree);
        // (This stand-in holds code items alone: `kind=docs`, every document kind, lists none.)
        const rows = this.rows.filter((r) => r.project === path[1] && (!kind || r.kind === kind) && (!worktree || r.worktree === worktree));
        rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.item < b.item ? -1 : 1));
        return [200, rows.map((r) => this.itemOf(r))];
      }
      case 'GET projects/:/file': {
        const p = this.project(path[1]);
        if (on('compiled') && on('base')) throw invalid('only a latex item has a compiled PDF beside it');
        if (on('compiled')) throw invalid('only a latex item has a compiled PDF beside it');
        const r = this.row(p.id, q.get('item') ?? '');
        if (on('base')) {
          if (r.base) {
            const bytes = this.bases.get(r.base);
            if (!bytes) throw invalid(`the base of ${r.item} cannot be read from its repository`);
            return [200, new Raw(bytes, r.base, { 'X-Hub-Base': 'approved' })];
          }
          const start = this.baseline(p, r.item);
          if (start) return [200, new Raw(start, blobHash(start), { 'X-Hub-Base': 'baseline' })];
          throw notFound(`${r.item} is new: it stands nowhere in what it is compared with`);
        }
        if (r.gone) throw new GoneError(`${r.item} was deleted`);
        const now = this.read1(p, r.item);
        return [200, new Raw(now.bytes, now.hash)];
      }
      case 'GET projects/:/worktrees':
        return [200, this.worktrees(this.project(path[1]))];
      case 'GET projects/:/diff':
        return [200, this.diff(this.project(path[1]), q.get('item') ?? '')];
      case 'POST projects/:/comments':
        return [201, this.commentOn(path[1], body)];
      case 'POST projects/:/send':
        return [200, this.send(path[1], body)];
      case 'POST projects/:/approve':
        return [200, this.approve(path[1], body)];
      default:
        throw notFound(`no such request: ${method} ${url.pathname}`);
    }
  }
}

/** A deleted file's `file?item=`: 404 with the hash `gone`. */
class GoneError extends HttpError {
  constructor(message: string) {
    super(404, 'not_found', message);
  }
}
