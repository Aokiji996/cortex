// What the browser tests stand on: a stand-in hub that speaks the contract from memory
// (test/hub.ts) on a free port, serving the built page; stand-in agents that call its tools as the
// hub's own MCP server relays them (POST /v1/mcp/{tool}); helpers that write a worktree's files; and
// Chrome driving the built page. Nothing here reaches a hub it did not start: master's own hub and
// the old service's port are refused.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import type { SendResult } from '../src/types.ts';
import { blob, FakeHub, type Client } from './hub.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** The built page: the tests' own build when test/built.mjs ran them (HUB_UI_DIST), else dist/. */
export const DIST = process.env.HUB_UI_DIST ? resolve(process.env.HUB_UI_DIST) : resolve(here, '..', 'dist');
/** Services that are somebody's own: the tests never speak to these ports. */
const NOT_OURS = new Set([46500, 46600]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: () => Promise<T | false | null | undefined> | T | false | null | undefined, why: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await what();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${why}`);
    await sleep(50);
  }
}

/** A document of a worktree by the name its item has: `doc('add-head', 'changes/add-head/proposal.md')` is
 *  `add-head:openspec/changes/add-head/proposal.md`. With '' for the worktree, a file of the merged docs. */
export const doc = (worktree: string, path: string): string => `${worktree}:openspec/${path}`;

/** The address of a file's place in the page. */
export const itemAt = (project: string, item: string): string => `#/p/${encodeURIComponent(project)}/i/${encodeURIComponent(item)}`;

/** What a stand-in agent's tool answers. */
export type Answer = Record<string, any>;

/** An agent that holds a worktree: its id as `take` answered it, and its calls. */
export interface StandIn {
  id: string;
  project: string;
  worktree: string;
  client: Client;
  call(tool: string, args?: Record<string, unknown>): Promise<Answer>;
  /** Puts an item in review (`need` true) or takes it out: `item` is its name, or its path from the worktree's top.
   *  Where the hub's gate stands (code, a file under `openspec/experiments/`) an agent of another type checks the item
   *  as it is now first, so the gate lets the mark in. */
  review(item: string, need?: boolean): Promise<Answer>;
  /** Puts an outer thing in review: `open` is how master opens it. */
  outer(name: string, open: string): Promise<Answer>;
  ask(q: { question: string; context?: string; options: { label: string; detail: string }[]; choose?: 'one' | 'several'; least?: number; most?: number }): Promise<Answer>;
  /** What master sent and this holder has not read: `{comments, approved, answers, settled}`. It marks all of it read. */
  read(): Promise<Answer>;
  /** "Things done" in the worktree. */
  done(text: string): Promise<Answer>;
}

/** How a test's hub is started. `ui`: another build of the page than the tests' own for it to serve. */
export interface HubOpts { ui?: string; version?: string }

export class Hub {
  /** The stand-in itself: what a test sets that no request does (Notify's state, the vault's files, a project that is
   *  gone, an event of the stream). */
  readonly fake: FakeHub;
  private holders = new Map<string, StandIn>();

  private constructor(fake: FakeHub) { this.fake = fake; }

  get url(): string { return this.fake.url; }
  get port(): number { return this.fake.port; }

  static async start(opts: HubOpts = {}): Promise<Hub> {
    const ui = opts.ui ?? DIST;
    if (!existsSync(join(ui, 'index.html'))) throw new Error(`no built page at ${ui}: run npm run build`);
    const h = new Hub(new FakeHub({ ui, ...(opts.version ? { version: opts.version } : {}) }));
    await h.fake.listen();
    if (NOT_OURS.has(h.port)) { await h.stop(); throw new Error(`refusing to test against ${h.url}`); }
    return h;
  }

  /** Stops the hub; what it holds stays, so `again` brings the same hub back on the same port. */
  halt(): Promise<void> { return this.fake.close(); }

  async again(): Promise<void> {
    await this.fake.close();
    await until(async () => { try { await this.fake.listen(this.port); return true; } catch { return false; } }, 'the hub comes back on its port', 10000);
  }

  stop(): Promise<void> { return this.fake.close(); }

  /** A request to the hub; an answer of 400 or more throws with the hub's words. */
  async http<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await fetch(this.url + path, {
      method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  /** One MCP tool's call, as the hub's own MCP server relays it for a CLI of type `client`. */
  tool<T = Answer>(name: string, client: Client, args: Record<string, unknown>): Promise<T> {
    return this.http<T>('POST', `/v1/mcp/${name}`, { client, args }, { 'X-Hub-Client': 'mcp' });
  }

  /** A project the hub found. */
  project(id: string, more: { priority?: number } = {}): void { this.fake.project(id, more); }

  /** Writes a file: `name` is `<worktree>:<path>` from the worktree's top (see `doc`), the worktree made when it is
   *  not there; with nothing before the colon, a file of the main checkout (what is merged). A changed file of a
   *  worktree waits for master at once. Answers the name. */
  write(project: string, name: string, content: string | Buffer): string {
    this.fake.write(project, name, content);
    return name;
  }

  /** The agent that holds a worktree: it takes it at its first call here, and a later call with another type takes it
   *  over (the first one's calls are then refused). The worktree is made when it is not there. */
  async agent(project: string, worktree: string, client: Client = 'cc'): Promise<StandIn> {
    const key = `${project}/${worktree}/${client}`, had = this.holders.get(key);
    if (had) return had;
    this.fake.worktree(project, worktree);
    const took = await this.tool('take', client, { project, worktree, terminal: `term-${worktree}` });
    const id = took.agent as string, call = (tool: string, args: Record<string, unknown> = {}) => this.tool(tool, client, { agent: id, ...args });
    const path = (item: string) => (item.startsWith(`${worktree}:`) ? item.slice(worktree.length + 1) : item);
    const a: StandIn = {
      id, project, worktree, client, call,
      review: async (item, need = true) => {
        const p = path(item);
        if (need && (!p.startsWith('openspec/') || p.startsWith('openspec/experiments/'))) await this.check(project, `${worktree}:${p}`, client === 'cx' ? 'cc' : 'cx');
        return call('review', { item: p, need });
      },
      outer: (name, open) => call('review', { item: name, kind: 'outer', need: true, open }),
      ask: (q) => call('ask', q),
      read: () => call('read'),
      done: (text) => call('done', { text }),
    };
    this.holders.set(key, a);
    return a;
  }

  /** A clean check of an item as its file is now, by an agent of the type `by` (another than its holder's). */
  async check(project: string, item: string, by: Client): Promise<Answer> {
    const at = item.indexOf(':'), worktree = item.slice(0, at);
    return this.tool('check', by, { project, worktree, items: [{ item, hash: await this.hash(project, item) }] });
  }

  /** The hash of an item's file as it is now (`gone` for a deleted one). */
  async hash(project: string, item: string): Promise<string> {
    const res = await fetch(`${this.url}/v1/projects/${encodeURIComponent(project)}/file?item=${encodeURIComponent(item)}`, { method: 'HEAD' });
    const hash = res.headers.get('X-Hub-Hash') ?? '';
    if (!res.ok && hash !== 'gone') throw new Error(`HEAD file ${item} answered ${res.status}`);
    return hash;
  }

  /** Master's Send of a comment from VS Code, scoped to its worktree. */
  async sendCodeComment(project: string, item: string, text: string): Promise<SendResult> {
    return this.http('POST', `/v1/projects/${encodeURIComponent(project)}/send`, { worktree: item.slice(0, item.indexOf(':')), rounds: [{ item, hash: await this.hash(project, item), comments: [{ text }] }] });
  }

  inbox(): Promise<any[]> { return this.http('GET', '/v1/inbox'); }
  items(project: string): Promise<any[]> { return this.http('GET', `/v1/projects/${encodeURIComponent(project)}/items`); }
  /** One item of a project by its name; undefined when it is not in review. */
  async item(project: string, name: string): Promise<any> { return (await this.items(project)).find((x) => x.item === name); }
  worktrees(project: string): Promise<any[]> { return this.http('GET', `/v1/projects/${encodeURIComponent(project)}/worktrees`); }
}

/** The hash of some bytes as the hub names a file's. */
export const hashOf = (content: string | Buffer): string => blob(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));

// ---- the browser ----
let browser: Browser | null = null;

/** More switches for Chrome, which a test file names before it opens its first page: the 3D viewers of a progress page
 *  need the graphics card, which headless Chrome reaches only with GPU_ARGS. */
export const CHROME_ARGS: string[] = [];
export const GPU_ARGS = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'];

export async function chrome(): Promise<Browser> {
  browser ??= await chromium.launch({ channel: process.env.HUB_CHROME ?? 'chrome', headless: true, args: CHROME_ARGS });
  return browser;
}

export async function closeChrome(): Promise<void> {
  await browser?.close();
  browser = null;
}

/** `quiet.on`: the test itself makes the hub refuse or stop, so a failed request is expected. `expect`: answers of
 *  400 or more that the test expects, by a part of their address. */
export interface Opened { page: Page; context: BrowserContext; trouble: string[]; quiet: { on: boolean }; expect: RegExp[]; close(): Promise<void> }

/** Opens the page the hub serves and keeps a list of what must never happen: an error on the page or in its console,
 *  an answer of 400 or more the test did not expect, a request that leaves the hub. */
export async function open(hub: Hub, at = '', size = { width: 1440, height: 900 }, init?: string): Promise<Opened> {
  const context = await (await chrome()).newContext({ viewport: size });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const trouble: string[] = [], quiet = { on: false }, expect: RegExp[] = [];
  const expected = (url: string) => quiet.on || expect.some((r) => r.test(url));
  page.on('pageerror', (e) => trouble.push(`error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource|ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(m.text()) && (quiet.on || expect.length)) return;
    trouble.push(`console: ${m.text()}`);
  });
  page.on('response', (r) => { if (r.status() >= 400 && !expected(r.url())) trouble.push(`${r.status()} for ${r.url()}`); });
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(hub.url + '/') && !/^(data|blob|about|chrome|chrome-extension):/.test(u)) trouble.push(`request outside the hub: ${u}`); });
  await page.goto(hub.url + '/' + at);
  await page.locator('.app[data-conn="live"]').waitFor();
  return { page, context, trouble, quiet, expect, close: () => context.close() };
}

/** Runs one test in a window of its own, closes it whatever happens, and fails on any trouble seen. */
export async function withPage(hub: Hub, how: readonly [at?: string, size?: { width: number; height: number }, init?: string], run: (o: Opened) => Promise<void>): Promise<void> {
  const o = await open(hub, ...how);
  try {
    await run(o);
    if (o.trouble.length) throw new Error(`the page had trouble: ${o.trouble.join(' ; ')}`);
  } finally {
    await o.close();
  }
}

/** Calls a method of the page's own store (src/main.tsx exports it; importing the script's address again answers the
 *  module the page runs), for a call no button makes: `callStore(page, 'read', 'inbox')`.
 *  The arguments and the answer cross as JSON. */
export function callStore<T = unknown>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(async ([m, a]) => {
    const src = document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src;
    const { store } = await import(src) as { store: Record<string, (...x: unknown[]) => unknown> };
    return await store[m as string]!(...(a as unknown[])) as never;
  }, [method, args] as const) as Promise<T>;
}

/** Unfolds folders of a tree as master would, by a press on each one's chevron, the upper folders first: every
 *  folder stands folded until master unfolds it. `within`: the tree's place (a worktree's branch of the side menu, the
 *  merged docs', a worktree's page). A folder that stands unfolded already (kept in this browser, or on the way to the
 *  place shown) is left as it is. */
export async function unfoldIn(page: Page, within: string, ...paths: string[]): Promise<void> {
  for (const path of paths) {
    const row = page.locator(`${within} .ft-folder[data-path="${path}"]`);
    await row.waitFor();
    // a plain folder's row is its own button; a folder that is a page has its chevron beside its name
    const fold = (await row.evaluate((el) => el.tagName === 'BUTTON')) ? row : row.locator('.ft-fold');
    if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
    await until(async () => (await fold.getAttribute('aria-expanded')) === 'true', `${path}/ is unfolded`);
  }
}

/** The place of a worktree's tree in the side menu, under its project; with '' for the worktree, the merged docs'. */
export const sideTree = (project: string, worktree: string): string =>
  `.side .proj-branch[data-project="${project}"] ${worktree ? `.wt-branch[data-worktree="${worktree}"]` : '.docs-branch'}`;

/** Unfolds a worktree's row of the side menu (with '': the merged docs' row), then folders of its tree. */
export async function unfoldDirs(page: Page, project: string, worktree: string, ...paths: string[]): Promise<void> {
  const within = sideTree(project, worktree);
  const fold = page.locator(worktree ? `${within} .ft-wt .ft-fold` : `${within} .ft-docs`);
  await fold.waitFor();
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  await until(async () => (await fold.getAttribute('aria-expanded')) === 'true', `${worktree || 'docs'} is unfolded`);
  await unfoldIn(page, within, ...paths);
}

/** Unfolds every folder of a docs tree, down to its last file, as master would one by one. */
export async function unfoldAll(page: Page, within: string): Promise<void> {
  await page.locator(`${within} .ft-row`).first().waitFor();
  for (let n = 0; n < 200; n++) {
    const shut = page.locator(`${within} button.ft-folder[aria-expanded="false"], ${within} .ft-folder .ft-fold[aria-expanded="false"]`).first();
    if (!(await shut.count())) return;
    await shut.click();
  }
  throw new Error(`the tree in ${within} never stood wholly unfolded`);
}

/** Text with its spaces evened out. */
export const flat = (s: string | null): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** The review shown draws no comment of master's, as after master's Send ("the comments will be cleaned when it was sent
 *  to the agent"): the margin holds no card and no group and says its ordinary hint, no mark of a comment stands on the
 *  text, a PDF or a picture, and the Comments button counts none. First the page's own store must hold `item` with the
 *  `held` comments the hub keeps for the agent, so a page that still drew a sent comment would fail here. */
export async function noCommentShown(page: Page, project: string, item: string, held: number): Promise<void> {
  await until(() => page.evaluate(async ([p, i, n]) => {
    const src = document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src;
    const { store } = await import(src) as { store: { state: { items: Record<string, { item: string; comments: unknown[] | null }[]> } } };
    return (store.state.items[p] ?? []).find((x) => x.item === i)?.comments?.length === n;
  }, [project, item, held] as const), `the page holds ${item} with the ${held} comment(s) the hub keeps`);
  await until(async () => (await page.locator('.review .margin .cmt').count()) === 0, 'the margin holds no comment');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));      // what the store holds is drawn
  const seen = await page.locator('.review').evaluate((root) => ({
    cards: root.querySelectorAll('.margin .cmt, .margin .cmt-group').length,
    hint: (root.querySelector('.margin > p.cap.muted')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    marks: root.querySelectorAll('[data-comment], mark.hl, .hl-lines, .pdf-region, .pic-mark').length,
    button: (root.querySelector('.margin-btn')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  }));
  if (seen.cards) throw new Error(`the margin still holds ${seen.cards} card(s) or group(s) of comments`);
  if (!/^(Select words to comment on them|Press Comment on a region)/.test(seen.hint)) throw new Error(`the margin does not say its ordinary hint: "${seen.hint}"`);
  if (seen.marks) throw new Error(`${seen.marks} mark(s) of a comment still stand on what is shown`);
  if (seen.button !== 'Comments 0') throw new Error(`the Comments button reads "${seen.button}"`);
}

/** Selects words of a text on the page with the mouse, as master would: a press before the first of them, a drag to the
 *  end of the last, a release. `from` and `to` are words inside the element `within` (the first place each stands). */
export async function selectWords(page: Page, within: string, from: string, to = from): Promise<void> {
  const at = await page.locator(within).first().evaluate((root, [a, b]) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes: Text[] = [];
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!(n.parentElement?.closest('[data-nodiff]'))) nodes.push(n as Text);
    const find = (word: string, after: { n: number; i: number } | null) => {
      for (let k = after?.n ?? 0; k < nodes.length; k++) {
        const i = nodes[k]!.data.indexOf(word, k === after?.n ? after.i : 0);
        if (i >= 0) return { n: k, i };
      }
      return null;
    };
    const s = find(a!, null), e = s && find(b!, s);
    if (!s || !e) return null;
    const r = document.createRange();
    r.setStart(nodes[s.n]!, s.i); r.setEnd(nodes[s.n]!, s.i + 1);
    const first = r.getBoundingClientRect();
    r.setStart(nodes[e.n]!, e.i + b!.length - 1); r.setEnd(nodes[e.n]!, e.i + b!.length);
    const last = r.getBoundingClientRect();
    return { x0: first.left + 1, y0: first.top + first.height / 2, x1: last.right - 1, y1: last.top + last.height / 2 };
  }, [from, to] as const);
  if (!at) throw new Error(`no "${from}" … "${to}" in ${within}`);
  await page.mouse.move(at.x0, at.y0);
  await page.mouse.down();
  await page.mouse.move((at.x0 + at.x1) / 2, (at.y0 + at.y1) / 2, { steps: 4 });
  await page.mouse.move(at.x1, at.y1, { steps: 4 });
  await page.mouse.up();
}
