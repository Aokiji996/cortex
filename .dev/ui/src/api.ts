// The page's one door to the hub: the contract's HTTP requests and its stream.
// The hub is wherever this page was served from; no address is written here. Every request
// carries `cache: 'no-store'`, so a browser never answers one from what it kept.
import {
  STREAM_TYPES, type AnyEntry, type Away, type Build, type ErrorBody, type Health, type Item, type Notice, type Project, type Question,
  type SendResult, type StreamType, type Tree, type VaultTree, type Worktree, type WorktreePage,
} from './types.ts';
import { docPathOf, worktreeOf } from './names.ts';
import { readSignIn } from './signin.ts';

export class ApiFailure extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A refusal as the hub said it: its code and its words; a body of another shape is said by its status alone. */
export function refusalOf(status: number, body: unknown): ApiFailure {
  const e = (body as Partial<ErrorBody> | null)?.error;
  if (!e || typeof e.code !== 'string' || typeof e.message !== 'string') {
    return new ApiFailure(status, status === 404 ? 'not_found' : 'internal', `The hub answered ${status}.`);
  }
  return new ApiFailure(status, e.code, e.message);
}

async function failureOf(res: Response): Promise<ApiFailure> {
  let body: unknown = null;
  try { body = await res.json(); } catch { /* not the contract's error shape */ }
  return refusalOf(res.status, body);
}

const unreachable = () => new ApiFailure(0, 'unreachable', 'The hub did not answer.');

/** A file as the hub served it: its bytes, its hash, its type, and for a latex item's PDF whether it is older than the
 *  source. `base`, with `base=1`: `approved` (what master approved) or `baseline` (what a file never approved is compared
 *  with), from `X-Hub-Base`; '' when the hub does not say. */
export interface Served {
  bytes: ArrayBuffer; hash: string; type: string; stale: boolean; base: string;
  /** With `compiled`: the PDF the hub answered, by its path from the worktree's top (`X-Hub-Compiled`: the whole
   *  document's, `openspec/changes/method/paper/main.pdf`, for a section). Left out where the hub names none. */
  compiled?: string;
}

/** A file's hash and size as the hub answers a `HEAD`, without its bytes. */
export interface Head { hash: string; size: number }

/** One comment of a round (`comments`). `kind`: `explain` or `approve` on a passage; left out, a comment. */
export interface CommentIn { anchor?: unknown; text: string; kind?: 'comment' | 'explain' | 'approve' }
/** One item's comments in a Send. */
export interface Round { item: string; hash?: string; comments: CommentIn[] }
/** An answer given with a Send. */
export interface AnswerIn { question: number; options?: string[]; text?: string }
/** A header that names a path: as it is, or percent-encoded where the path holds what a header cannot. */
const decodeHeader = (v: string): string => { try { return decodeURIComponent(v); } catch { return v; } };

/** One approval of many (`approve {items}`). */
export interface ApprovalIn { item: string; hash?: string; compiled?: string; note?: string }

const enc = encodeURIComponent;

export class Api {
  /** Where the page was served from: the hub serves the API beside it. */
  readonly base: URL;
  constructor(base: string | URL = new URL('.', document.baseURI)) {
    this.base = new URL(base);
  }

  url(path: string): string {
    return new URL(path.replace(/^\//, ''), this.base).toString();
  }

  /** The page's own index.html as the hub serves it now; null when it does not answer. */
  async pageIndex(): Promise<string | null> {
    try {
      const res = await fetch(this.base.toString(), { cache: 'no-store' });
      return res.ok ? await res.text() : null;
    } catch {
      return null;
    }
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(this.url(path), {
        method,
        cache: 'no-store',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw unreachable();
    }
    if (!res.ok) throw await failureOf(res);
    return res;
  }

  async request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const res = await this.call(method, path, body);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  private get<T>(path: string): Promise<T> { return this.request<T>('GET', path); }
  private post<T>(path: string, body: unknown): Promise<T> { return this.request<T>('POST', path, body); }

  private itemPath(project: string, what: string, item: string): string {
    return `v1/projects/${enc(project)}/${what}?item=${enc(item)}`;
  }

  // ---- the requests of the page ----
  /** The hub's health, and on a page that came over `cortex direct` the sign-ins to Tailscale that end soon. */
  async health(): Promise<Health> {
    const res = await this.call('GET', 'v1/health'), signIn = readSignIn(res.headers.get('X-Cortex-Sign-In'));
    return { ...await res.json() as Health, ...(signIn ? { signIn } : {}) };
  }
  projects(): Promise<Project[]> { return this.get('v1/projects'); }
  /** Forgets a project whose folder is gone (`there: false`); refused (409) while the folder is there. */
  forgetProject(id: string): Promise<unknown> { return this.request('DELETE', `v1/projects/${enc(id)}`); }
  /** Master's priority of a project: a whole number, higher first. */
  setProjectPriority(id: string, priority: number): Promise<Project> { return this.request('PATCH', `v1/projects/${enc(id)}`, { priority }); }
  /** Every entry the hub's inbox answers; the store keeps the ones it knows (store.ts). */
  inbox(): Promise<AnyEntry[]> { return this.get('v1/inbox'); }
  /** The project's items of every worktree, or those of one `kind` (`code`, or `docs` for every document kind). */
  items(project: string, kind?: string): Promise<Item[]> {
    return this.get(`v1/projects/${enc(project)}/items${kind ? `?kind=${enc(kind)}` : ''}`);
  }

  /** The project's worktrees, each with its holder, what waits and what its holder has not read. */
  worktrees(project: string): Promise<Worktree[]> { return this.get(`v1/projects/${enc(project)}/worktrees`); }
  /** One worktree's page: the worktree as the list gives it, with its `items`, `questions` and `notices`. */
  async worktree(project: string, name: string): Promise<WorktreePage> {
    type Answered = { worktree: Worktree; items?: Item[] | null; questions?: Question[] | null; notices?: Notice[] | null };
    const page = await this.get<Answered>(`v1/projects/${enc(project)}/worktrees/${enc(name)}`);
    return { project, worktree: page.worktree, items: page.items ?? [], questions: page.questions ?? [], notices: page.notices ?? [] };
  }

  // ---- away, Notify, notices ----
  away(): Promise<Away> { return this.get('v1/away'); }
  setAway(away: boolean): Promise<Away> { return this.request('PUT', 'v1/away', { away }); }
  /** Notify's state, as the hub answers it: the store reads it with `readNotify` (away.ts). */
  notify(): Promise<unknown> { return this.get('v1/notify'); }
  /** Master's "I know" on a notice. */
  known(notice: number): Promise<unknown> { return this.post(`v1/notices/${notice}/known`, {}); }

  /** The file as it is now (or, with `compiled`, the PDF of the document a latex item belongs to, named in
   *  `X-Hub-Compiled`; with `base`, the bytes master last approved, or for a file never approved what it is compared
   *  with). */
  async fileBytes(project: string, item: string, opts: { compiled?: boolean; base?: boolean } = {}): Promise<Served> {
    const res = await this.call('GET', this.itemPath(project, 'file', item) + (opts.compiled ? '&compiled=1' : '') + (opts.base ? '&base=1' : ''));
    return {
      bytes: await res.arrayBuffer(),
      hash: res.headers.get('X-Hub-Hash') ?? '',
      type: res.headers.get('Content-Type') ?? '',
      stale: res.headers.get('X-Hub-Compiled-Stale') === '1',
      base: res.headers.get('X-Hub-Base') ?? '',
      ...(opts.compiled && res.headers.get('X-Hub-Compiled') ? { compiled: decodeHeader(res.headers.get('X-Hub-Compiled')!) } : {}),
    };
  }

  /** The builds of a project's LaTeX documents (contract, "Builds"): of one `worktree`, or with `item`, a latex item in
   *  review, the one build of the document it belongs to. An empty list where nothing is built. */
  async builds(project: string, opts: { worktree?: string; item?: string } = {}): Promise<Build[]> {
    const q = [opts.worktree ? `worktree=${enc(opts.worktree)}` : '', opts.item ? `item=${enc(opts.item)}` : ''].filter(Boolean).join('&');
    const list = await this.get<Build[] | null>(`v1/projects/${enc(project)}/builds${q ? `?${q}` : ''}`);
    return Array.isArray(list) ? list : [];
  }

  /** The file's hash as it is now, without its bytes. */
  async fileHash(project: string, item: string, opts: { compiled?: boolean } = {}): Promise<string> {
    const res = await this.call('HEAD', this.itemPath(project, 'file', item) + (opts.compiled ? '&compiled=1' : ''));
    return res.headers.get('X-Hub-Hash') ?? '';
  }

  /** The file's hash and size, without its bytes: a text too large to draw is still decided on by its hash. */
  async fileHead(project: string, item: string): Promise<Head> {
    const res = await this.call('HEAD', this.itemPath(project, 'file', item));
    return { hash: res.headers.get('X-Hub-Hash') ?? '', size: Number(res.headers.get('Content-Length') ?? '') || 0 };
  }

  /** The address of an item's file as the hub serves it, to open in a new tab. */
  fileUrl(project: string, item: string): string { return this.url(this.itemPath(project, 'file', item)); }
  /** The address of a latex item's PDF, for a new tab. */
  compiledUrl(project: string, item: string): string { return this.url(this.itemPath(project, 'file', item) + '&compiled=1'); }

  /** The files of an `openspec` folder, in review or not (contract: `tree`): the merged docs, or with `worktree` that
   *  worktree's. */
  tree(project: string, worktree = ''): Promise<Tree> {
    return this.get(`v1/projects/${enc(project)}/tree${worktree ? `?worktree=${enc(worktree)}` : ''}`);
  }

  /** `doc`'s address for a file the page names (src/names.ts): its path from the `openspec` folder, and its worktree
   *  when it lies in one. */
  private docPath(project: string, item: string): string {
    const wt = worktreeOf(item);
    return `v1/projects/${enc(project)}/doc?path=${enc(docPathOf(item) ?? '')}${wt ? `&worktree=${enc(wt)}` : ''}`;
  }

  /** A file that `tree` lists, read only, in review or not. */
  async docBytes(project: string, item: string): Promise<Served> {
    const res = await this.call('GET', this.docPath(project, item));
    return { bytes: await res.arrayBuffer(), hash: res.headers.get('X-Hub-Hash') ?? '', type: res.headers.get('Content-Type') ?? '', stale: false, base: '' };
  }

  /** The address of a file that `tree` lists as the hub serves it, to open in a new tab. */
  docUrl(project: string, item: string): string { return this.url(this.docPath(project, item)); }

  /** The hash of a file that `tree` lists as it is now, without its bytes. */
  async docHash(project: string, item: string): Promise<string> {
    return (await this.call('HEAD', this.docPath(project, item))).headers.get('X-Hub-Hash') ?? '';
  }

  /** The diff since master last approved; '' when nothing changed. */
  async diff(project: string, item: string): Promise<string> {
    return (await this.call('GET', this.itemPath(project, 'diff', item))).text();
  }

  /** The address of a picture a markdown doc links to, as the doc writes it. `inReview`: the doc is an item in review,
   *  named whole; else it is named by its path from the `openspec` folder, with its worktree when it lies in one. */
  assetUrl(project: string, item: string, path: string, inReview: boolean): string {
    const wt = worktreeOf(item), doc = inReview ? `item=${enc(item)}` : `item=${enc(docPathOf(item) ?? '')}${wt ? `&worktree=${enc(wt)}` : ''}`;
    return this.url(`v1/projects/${enc(project)}/asset?${doc}&path=${enc(path)}`);
  }

  /** What the address of every media file of a folder `name` of a project's media starts with (`…/media/<name>/`). */
  mediaBase(project: string, name: string): string { return this.url(`v1/projects/${enc(project)}/media/${enc(name)}/`); }

  /** The address of one media file of a project: `name` the folder of the project's media it lies in, `rel` its path
   *  there, the file's own name ending the address; of the worktree named, or of the main checkout. */
  mediaUrl(project: string, name: string, rel: string, worktree: string): string {
    return `${this.mediaBase(project, name)}${rel.split('/').map(enc).join('/')}${worktree ? `?worktree=${enc(worktree)}` : ''}`;
  }

  /** `compiled`, for a latex item: the hash of the PDF master was shown beside it, or "none" when none was. `note`:
   *  master's note on the approval, a small change that needs no new review. */
  approve(project: string, item: string, hash: string | undefined, compiled?: string, note?: string): Promise<Item> {
    return this.post(`v1/projects/${enc(project)}/approve`, { item, ...(hash ? { hash } : {}), ...(compiled ? { compiled } : {}), ...(note ? { note } : {}) });
  }

  /** Many approvals in one request, all or nothing (at most 200). */
  approveMany(project: string, items: ApprovalIn[]): Promise<Item[]> {
    return this.post(`v1/projects/${enc(project)}/approve`, { items });
  }

  /** Master's Send: the rounds of comments, the answers given with them and every approval held in the project (with
   *  `worktree`, only that worktree's), in one request; the agents are woken once. */
  send(project: string, body: { rounds?: Round[]; answers?: AnswerIn[]; worktree?: string } = {}): Promise<SendResult> {
    return this.post(`v1/projects/${enc(project)}/send`, body);
  }

  answer(id: number, body: { options: string[]; text: string }): Promise<Question> {
    return this.post(`v1/questions/${id}/answer`, body);
  }

  // ---- the vault ----
  /** A folder of the vault by its path from the vault's top. */
  vaultTree(root: string): Promise<VaultTree> { return this.get(`v1/vault/tree?root=${enc(root)}`); }

  private vaultPath(path: string): string { return `v1/vault/doc?path=${enc(path)}`; }

  /** A file of the vault, read only, with its hash. */
  async vaultBytes(path: string): Promise<Served> {
    const res = await this.call('GET', this.vaultPath(path));
    return { bytes: await res.arrayBuffer(), hash: res.headers.get('X-Hub-Hash') ?? '', type: res.headers.get('Content-Type') ?? '', stale: false, base: '' };
  }

  /** The address of a file of the vault as the hub serves it (a picture's `src`, a new tab). */
  vaultUrl(path: string): string { return this.url(this.vaultPath(path)); }

  /** Ticks or unticks the box of one task-list line of a markdown file of the vault: `line` counted from 1, `was` the
   *  line as it was shown. Refused (409) when the line is not `was` now. Answers the line as it is after. */
  vaultTick(path: string, line: number, was: string, checked: boolean): Promise<{ path: string; line: number; text: string }> {
    return this.post('v1/vault/tick', { path, line, was, checked });
  }

  /** Follows the hub's stream: its events (`STREAM_TYPES`). The browser reconnects by itself, and once it gives up the
   *  page tries again after 2 s; `onLost` is called each time it drops. An event whose data is no JSON is passed over.
   *  The call it answers stops it. */
  stream(onEvent: (type: StreamType, data: unknown) => void, onLost: () => void): () => void {
    let es: EventSource | null = null, timer = 0, closed = false;
    const open = () => {
      const source = new EventSource(this.url('v1/stream'));
      es = source;
      for (const type of STREAM_TYPES) source.addEventListener(type, (e) => {
        let data: unknown;
        try { data = JSON.parse((e as MessageEvent<string>).data); } catch { return; }
        onEvent(type, data);
      });
      source.onerror = () => {
        if (closed) return;
        onLost();
        if (source.readyState === EventSource.CLOSED) {      // the browser gave up: try again ourselves
          source.close();
          timer = window.setTimeout(open, 2000);
        }
      };
    };
    open();
    return () => { closed = true; window.clearTimeout(timer); es?.close(); };
  }
}
