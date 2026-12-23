// What the read views' browser tests stand on: the page's stand-in hub (test/hub.ts) with a project `library`, the
// real papers service (`cortex-papers`, .dev/papers) started beside it on a free port with a store and folders of its
// own, and a stand-in for Zotero's local API. The hub passes `/v1/papers` on to the service, and the service asks the
// hub for the projects and sends it the lines for the coordinator, as the two do when installed. A task's agent is
// played by calls to the service's `work` route, as `console.py` makes them. Nothing here reaches Zotero, Gmail, Orca
// or a service that is somebody's own.
//
// The service's binary: `CORTEX_PAPERS_BIN`, else `.dev/bin/cortex-papers`. Where there is none the tests that need it
// are skipped, saying how to build it (`papersBin()` answers '').
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Job, JobNeeds } from '../../src/read/types.ts';
import { Hub, until } from '../harness.ts';

const here = dirname(fileURLToPath(import.meta.url));
/** Services that are somebody's own: the tests never speak to these ports. */
const NOT_OURS = new Set([46500, 46600, 46601, 8945, 23119]);

/** The papers service's binary, or '' where none is built. */
export function papersBin(): string {
  const bin = process.env.CORTEX_PAPERS_BIN ? resolve(process.env.CORTEX_PAPERS_BIN) : resolve(here, '..', '..', '..', 'bin', 'cortex-papers');
  return existsSync(bin) ? bin : '';
}
export const NO_PAPERS = 'no papers service is built: run .dev/service/build.sh go, or name one with CORTEX_PAPERS_BIN';

// ---- Zotero's local API ----
export interface ZCollection { key: string; name: string; parent?: string }
export interface ZItem {
  key: string; title: string; citekey?: string; type?: string; authors?: string[]; date?: string; venue?: string; doi?: string; url?: string; extra?: string;
  collections?: string[]; added?: string; pdf?: string;
}

/** A stand-in for Zotero's local API as the papers service reads it: the collections, the top items and the
 *  attachments, in pages, each answer with the library's version. It takes no write. */
export class ZoteroStandIn {
  url = '';
  version = 1;
  collections: ZCollection[] = [];
  items: ZItem[] = [];
  /** Every request, as `METHOD path`. */
  asked: string[] = [];
  private server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x'), path = u.pathname.replace(/^\/api\/users\/0/, '');
    this.asked.push(`${req.method} ${path}${u.search}`);
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    const rows = path === '/collections' ? this.collections.map((c) => ({ key: c.key, version: this.version, data: { name: c.name, parentCollection: c.parent || false } }))
      : path === '/items/top' ? this.items.map((i) => ({
        key: i.key, version: this.version, meta: { parsedDate: i.date ?? '' },
        data: {
          itemType: i.type ?? 'journalArticle', citationKey: i.citekey ?? '', title: i.title, date: i.date ?? '', publicationTitle: i.venue ?? '', DOI: i.doi ?? '', url: i.url ?? '',
          extra: i.extra ?? '', dateAdded: i.added ?? '2026-01-01T00:00:00Z', dateModified: i.added ?? '2026-01-01T00:00:00Z', collections: i.collections ?? [],
          creators: (i.authors ?? []).map((name) => ({ creatorType: 'author', name })),
        },
      }))
      : path === '/items' && u.searchParams.get('itemType') === 'attachment' ? this.items.filter((i) => i.pdf).map((i) => ({
        key: i.pdf, version: this.version, data: { parentItem: i.key, contentType: 'application/pdf', linkMode: 'imported_file', dateAdded: i.added ?? '2026-01-01T00:00:00Z' },
      }))
      : null;
    if (!rows) { res.writeHead(404); res.end(); return; }
    const start = Number(u.searchParams.get('start') ?? 0), limit = Number(u.searchParams.get('limit') ?? 100);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Last-Modified-Version': String(this.version), 'Total-Results': String(rows.length) });
    res.end(JSON.stringify(rows.slice(start, start + limit)));
  });

  async start(): Promise<this> {
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done));
    const port = (this.server.address() as AddressInfo).port;
    if (NOT_OURS.has(port)) throw new Error(`the stand-in got port ${port}, somebody's own`);
    this.url = `http://127.0.0.1:${port}/api/users/0`;
    return this;
  }

  /** Sets the library; its version moves, so the service's next look reads it whole. */
  set(collections: ZCollection[], items: ZItem[]): void { this.collections = collections; this.items = items; this.version++; }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((done) => this.server.close(() => done()));
  }
}

// ---- a read as the library project holds it ----
/** The text of a paper's read: its frontmatter names the paper, and its three sections stand in their order. A read
 *  with a project page holds its line under the title and its link in the paper state's block of six lines; one without
 *  holds the two lines of the old form. */
export function readText(r: { citekey: string; key: string; title?: string; components?: string[]; contents?: string; score?: number; code?: string; page?: string }): string {
  const state = r.page
    ? `%%\n> status:: no read\n> rate:: 0\n> interesting_rate:: 0\n> ai_score:: ${r.score ?? 0}\n> code_url:: ${r.code ?? 'None'}\n> project_url:: ${r.page}\n%%\n`
    : `- ai_score: ${r.score ?? 0}\n- code_url: ${r.code ?? 'None'}\n`;
  return `---\ncitekey: ${r.citekey}\nitem_key: ${r.key}\n---\n# ${r.title ?? r.citekey}\n\n${r.page ? `Project page: ${r.page}\n\n` : ''}` +
    `## Core components\n\n${(r.components ?? []).map((c) => `- ${c}`).join('\n')}\n\n## Contents\n\n${r.contents ?? ''}\n\n## Paper state\n\n${state}`;
}

export interface StackOpts { zotero?: boolean }

/** The hub, the papers service and Zotero's stand-in of one test file. */
export class ReadStack {
  hub!: Hub;
  zotero!: ZoteroStandIn;
  /** The papers service's own address (the page reaches it through the hub). */
  papers = '';
  /** The folders of this stack: the reads folder, the upkeep folder and the service's store. */
  dir = '';
  private child: ChildProcess | null = null;
  private log = '';

  get reads(): string { return join(this.dir, 'library', 'openspec', 'papers'); }
  get upkeep(): string { return join(this.dir, 'vault', '02-papers'); }

  /** Starts the three. `zotero` false: the service reads no Zotero (its index is off). The library holds what `set` and
   *  `read` gave before the service's first look only when they are called on the stack before `service()`. */
  static async start(opts: StackOpts = {}): Promise<ReadStack> {
    const s = new ReadStack();
    s.dir = mkdtempSync(join(tmpdir(), 'cortex-read-test-'));
    mkdirSync(s.reads, { recursive: true });
    mkdirSync(join(s.upkeep, 'anchors'), { recursive: true });
    s.hub = await Hub.start();
    s.hub.project('library');
    s.zotero = await new ZoteroStandIn().start();
    await s.service(opts.zotero === false ? '' : s.zotero.url);
    return s;
  }

  /** Starts the papers service (again, after `haltService`), on the same store. */
  async service(zotero = this.zotero.url): Promise<void> {
    const bin = papersBin();
    if (!bin) throw new Error(NO_PAPERS);
    this.log = '';
    const child = spawn(bin, ['serve', '--addr', '127.0.0.1:0', '--var', join(this.dir, 'var'), '--zotero-api', zotero, '--exclude', '',
      '--papers-dir', this.reads, '--upkeep-dir', this.upkeep, '--engine', this.hub.url, '--every', '1s'], { stdio: ['ignore', 'ignore', 'pipe'] });
    this.child = child;
    child.stderr!.on('data', (b: Buffer) => { this.log += b.toString('utf8'); });
    const found = await until(() => {
      if (child.exitCode !== null) throw new Error(`cortex-papers failed to start: ${this.log}`);
      return /\bserve\b.*?\baddr=(http:\/\/127\.0\.0\.1:(\d+))/.exec(this.log);
    }, 'the papers service says its address', 15000);
    if (NOT_OURS.has(Number(found[2]))) { await this.stop(); throw new Error(`the papers service got port ${found[2]}, somebody's own`); }
    this.papers = found[1]!;
    this.hub.fake.papers = this.papers;
  }

  /** Stops the papers service; its store stays. */
  async haltService(): Promise<void> {
    const c = this.child;
    this.child = null;
    if (!c || c.exitCode !== null) return;
    const gone = new Promise<void>((done) => c.once('exit', () => done()));
    c.kill('SIGTERM');
    await gone;
  }

  async stop(): Promise<void> {
    await this.haltService();
    await this.zotero?.stop();
    await this.hub?.stop();
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
  }

  /** A request to the papers service itself, as a script makes it (no `Origin`); an answer of 400 or more throws. */
  async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.papers + path, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text}`);
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Has the service read its folders and Zotero now. */
  refresh(): Promise<unknown> { return this.call('POST', '/v1/papers/refresh', {}); }

  /** Sets Zotero's library and has the service read it. */
  async library(collections: ZCollection[], items: ZItem[]): Promise<void> { this.zotero.set(collections, items); await this.refresh(); }

  /** Writes a paper's read where the service reads it (the reads folder) and where the page opens it (the hub's merged
   *  docs of `library`). */
  read(r: Parameters<typeof readText>[0]): void {
    const text = readText(r);
    writeFileSync(join(this.reads, `${r.citekey}.md`), text);
    this.hub.write('library', `:openspec/papers/${r.citekey}.md`, text);
  }

  /** A file of the library project's merged docs: `path` from its `openspec` folder. */
  doc(path: string, text: string): void { this.hub.write('library', `:openspec/${path}`, text); }

  /** An anchor of the upkeep folder, as a search may name it. */
  anchor(name: string, description: string): void {
    writeFileSync(join(this.upkeep, 'anchors', `${name}.md`), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`);
  }

  // ---- the coordinator and a task's agent, as their scripts speak to the service ----
  /** Names the coordinator's terminal to the hub, as `hub coordinator --project library` does. */
  coordinator(terminal = 'term-coordinator'): void { this.hub.fake.coordinator('library', terminal); }
  /** The lines the hub carried to the coordinator. */
  get lines(): string[] { return this.hub.fake.lines.map((l) => l.line); }

  /** The coordinator's look: the open jobs, and the lines that waited (it takes them). */
  look(): Promise<{ jobs: Job[]; lines: string[] }> { return this.call('POST', '/v1/papers/projects/library/look', { agent: 'library/coordinator' }); }
  /** A job made in the coordinator's session. */
  ask(kind: string, input: Record<string, unknown>): Promise<Job> { return this.call('POST', '/v1/papers/projects/library/jobs', { kind, input, agent: 'library/coordinator' }); }
  /** One call of a job's agent (`library/j-<id>` unless named). */
  work(id: number, fields: Record<string, unknown>, agent = `library/j-${id}`): Promise<Job & { next?: string; decision?: { decision: string; rows: string[] } | null }> {
    return this.call('POST', `/v1/papers/jobs/${id}/work`, { agent, ...fields });
  }
  job(id: number): Promise<Job> { return this.call('GET', `/v1/papers/jobs/${id}`); }
  jobs(state = ''): Promise<Job[]> { return this.call('GET', `/v1/papers/projects/library/jobs${state ? `?state=${state}` : ''}`); }
  needs(): Promise<JobNeeds> { return this.call('GET', '/v1/papers/projects/library/needs'); }
}
