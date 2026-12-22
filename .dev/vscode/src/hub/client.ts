// The hub's HTTP requests a code review uses (.dev/contract/README.md, HTTP). The extension
// host's fetch sends no Origin, and every request names the loopback address it goes to.
//
// Master's comments and rejects reach the hub only through `send`, the Send of one worktree.
// `POST /v1/projects/{id}/comments` is never asked: the hub takes it as a Send of the whole
// project, which would carry the approvals of other worktrees too.

import type { Base, Item, Now, Project, Round, SendAnswer, Served, Worktree } from './types.ts';

/** The hub answered with a refusal: `code` and `message` are the hub's own. */
export class HubError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Nothing answered at the hub's address. */
export class HubUnreachable extends Error {
  url: string;
  constructor(url: string) {
    super(`The hub is not reachable at ${url}`);
    this.url = url;
  }
}

/** A hub's address and nothing more: scheme, host and port. Throws on anything else. */
export function hubAddress(url: string): string {
  let u: URL | undefined;
  try {
    u = new URL(url.trim());
  } catch {
    // not an address at all
  }
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error(`"${url}" is not a hub's address, like http://127.0.0.1:46600`);
  }
  return u.origin;
}

/** Only a hub on this machine, named by its address and nothing more. */
export function isLocalHub(url: string): boolean {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(hubAddress(url)).hostname);
  } catch {
    return false;
  }
}

const enc = encodeURIComponent;

export class HubClient {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = hubAddress(baseUrl);
  }

  private async ask(method: string, path: string, body?: unknown): Promise<Response> {
    try {
      return await fetch(this.baseUrl + path, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', // the hub sends nobody on: what master writes goes to the address asked, or nowhere
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HubUnreachable(this.baseUrl);
    }
  }

  /** The hub's JSON answer, or its refusal as an error. */
  private static async answer(res: Response): Promise<any> {
    const text = await res.text();
    let answer: any;
    try {
      answer = text ? JSON.parse(text) : undefined;
    } catch {
      throw new HubError(res.status, 'internal', `The hub answered ${res.status} with something that is not JSON`);
    }
    if (!res.ok) throw new HubError(res.status, answer?.error?.code ?? 'internal', answer?.error?.message ?? `The hub answered ${res.status}`);
    return answer;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await HubClient.answer(await this.ask(method, path, body))) as T;
  }

  /** Bytes, not JSON: a refusal is still the hub's JSON error. */
  private async bytes(path: string): Promise<{ served: Served; res: Response }> {
    const res = await this.ask('GET', path);
    if (!res.ok) await HubClient.answer(res);
    return { served: { bytes: Buffer.from(await res.arrayBuffer()), hash: res.headers.get('X-Hub-Hash') ?? '' }, res };
  }

  /** Every project the hub found, one whose folder is gone among them (`there: false`). */
  projects(): Promise<Project[]> {
    return this.request('GET', '/v1/projects');
  }

  /** The project's worktrees by name, each with its folder, its holder, what its holder has not read, and whether it is settled. */
  async worktrees(project: string): Promise<Worktree[]> {
    const answer = await this.request<Worktree[]>('GET', `/v1/projects/${enc(project)}/worktrees`);
    if (!Array.isArray(answer)) throw new HubError(500, 'internal', `The hub answered no list of the worktrees of ${project}`);
    return answer;
  }

  /** One worktree's code items in review, oldest first, each with the hash of its file now, its facts and its comments. */
  items(project: string, worktree: string): Promise<Item[]> {
    return this.request('GET', `/v1/projects/${enc(project)}/items?${new URLSearchParams({ kind: 'code', worktree })}`);
  }

  /**
   * The item's file as it is now, and the hash a decision on it must send. A deleted file is no
   * refusal: the hub answers 404 with the hash `gone`, read as `gone` with no bytes.
   */
  async file(project: string, item: string): Promise<Now> {
    const res = await this.ask('GET', `/v1/projects/${enc(project)}/file?${new URLSearchParams({ item })}`);
    if (res.status === 404 && res.headers.get('X-Hub-Hash') === 'gone') {
      await res.arrayBuffer().catch(() => undefined);
      return { bytes: Buffer.alloc(0), hash: 'gone', gone: true };
    }
    if (!res.ok) await HubClient.answer(res);
    return { bytes: Buffer.from(await res.arrayBuffer()), hash: res.headers.get('X-Hub-Hash') ?? '' };
  }

  /**
   * What the file is compared with: the bytes master last approved (`from: approved`), or, for a
   * file master never approved, the file at the merge base of the worktree and the main checkout
   * (`from: baseline`); for a deletion, what it held. 404 (not_found) for a file that is new.
   */
  async base(project: string, item: string): Promise<Base> {
    const { served, res } = await this.bytes(`/v1/projects/${enc(project)}/file?${new URLSearchParams({ item, base: '1' })}`);
    return { ...served, from: res.headers.get('X-Hub-Base') === 'baseline' ? 'baseline' : 'approved' };
  }

  /** The unified diff between the base and the file now; empty when nothing differs. */
  async diff(project: string, item: string): Promise<string> {
    const res = await this.ask('GET', `/v1/projects/${enc(project)}/diff?${new URLSearchParams({ item })}`);
    if (!res.ok) await HubClient.answer(res);
    return res.text();
  }

  /**
   * Approve; refused (409 changed) when the file is no longer `hash`. The approval is final at
   * once and held until master's Send. A `note` (1 to 2,000 characters) asks for a small change
   * that needs no new review.
   */
  approve(project: string, input: { item: string; hash: string; note?: string }): Promise<Item> {
    return this.request('POST', `/v1/projects/${enc(project)}/approve`, input);
  }

  /**
   * Approves several items in one request: at most 200, each once, all or nothing, a refusal
   * naming the item. Answers the items in the order sent.
   */
  async approveMany(project: string, items: Array<{ item: string; hash: string; note?: string }>): Promise<Item[]> {
    const answer = await this.request<{ items?: Item[] }>('POST', `/v1/projects/${enc(project)}/approve`, { items });
    if (!Array.isArray(answer?.items)) throw new HubError(500, 'internal', 'The hub answered the approval of several items with no list of them');
    return answer.items;
  }

  /**
   * Master's Send of one worktree: the rounds of comments and every approval of that worktree not
   * yet sent, in one request, all or nothing, its holder woken once. Refused when nothing waits to
   * be sent; a refusal names the item.
   */
  async send(project: string, worktree: string, rounds: Round[]): Promise<SendAnswer> {
    const answer = await this.request<Partial<SendAnswer>>('POST', `/v1/projects/${enc(project)}/send`, { rounds, worktree });
    if (!Array.isArray(answer?.items)) throw new HubError(500, 'internal', 'The hub answered the Send with no list of items');
    return { items: answer.items, comments: answer.comments ?? 0, approvals: answer.approvals ?? 0 };
  }
}
