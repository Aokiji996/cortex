// The read views' requests, on the page's generic one (src/api.ts `request`): the library project's merged docs, read
// only (the hub's `tree` and `doc`); the project's coordinator and one line for it; and the papers service the hub
// passes `/v1/papers` on to (the index, the Console's jobs, the candidates, the job rows of the inbox). Nothing here is
// the page's own api.ts, which the read views never edit.
//
// Whether the papers service answers is kept in this browser (`cortex-ui-papers`): the page asks it for the inbox's job
// rows on its own only once it was heard (read/follow-jobs.ts), so a hub with no papers service (`--papers ""`, which
// answers 404 under `/v1/papers`) is never asked by a page that shows no read view.
import { ApiFailure, type Api } from '../api.ts';
import { docName } from '../names.ts';
import type { Worktree } from '../types.ts';
import type {
  CandidateBatchDetail, CandidateBatches, CandidateList, Collection, Coordinator, DocsTree, DocText, Job, JobKind, JobNeeds, Paper, Papers, Own,
} from './types.ts';

const enc = encodeURIComponent;

/** The papers service's stream, followed beside the hub's. */
export const PAPERS_STREAM = 'v1/papers/stream';
export const PAPERS_EVENTS = ['papers.changed', 'job.changed', 'candidate.changed'] as const;

/** A line for a coordinator holds at most this many characters (the hub's limit). */
export const LINE_MAX = 2000;

export class ReadApi {
  readonly api: Api;
  constructor(api: Api) { this.api = api; }

  private get<T>(path: string): Promise<T> { return this.api.request<T>('GET', path); }
  private post<T>(path: string, body: unknown): Promise<T> { return this.api.request<T>('POST', path, body); }

  // ---- a project's merged docs ----
  /** A folder of a project's merged docs (`root`, from the `openspec` folder): its files and the folders they lie in. */
  async docsTree(project: string, root: string): Promise<DocsTree> {
    const tree = await this.api.tree(project);
    const files = tree.files.filter((f) => f.path.startsWith(root + '/'));
    const seen = new Set<string>(), dirs: DocsTree['dirs'] = [];
    for (const f of files) {
      for (let at = f.path.slice(0, f.path.lastIndexOf('/')); at.length > root.length && !seen.has(at); at = at.slice(0, at.lastIndexOf('/'))) {
        seen.add(at);
        dirs.push({ path: at, parent: at.slice(0, at.lastIndexOf('/')) });
      }
    }
    dirs.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { root, exists: tree.exists && files.length > 0, truncated: tree.truncated, all: tree.files.map((f) => f.path), dirs, files };
  }

  /** The address of a file of a project's merged docs as the hub serves it (a picture's `src`). */
  docUrl(project: string, path: string): string { return this.api.docUrl(project, docName('', path)); }

  /** A text of a project's merged docs, as UTF-8, with its hash. */
  async docText(project: string, path: string): Promise<DocText> {
    const got = await this.api.docBytes(project, docName('', path));
    return { text: new TextDecoder().decode(got.bytes), hash: got.hash };
  }

  /** A project's worktrees, each with its holder. */
  worktrees(project: string): Promise<Worktree[]> { return this.api.worktrees(project); }

  // ---- the coordinator ----
  /** The coordinator a project's session named; its terminal is '' while none is. */
  coordinator(project: string): Promise<Coordinator> { return this.get(`v1/projects/${enc(project)}/coordinator`); }
  /** One line for the project's coordinator, sent and woken by the hub. Refused 409 while no coordinator is named, 502
   *  when Orca did not take it: the hub keeps no line. */
  tell(project: string, line: string): Promise<{ project: string; terminal: string; sent: boolean }> {
    return this.post(`v1/projects/${enc(project)}/coordinator/line`, { line });
  }

  // ---- the papers service ----
  /** The index's state. An answer says the papers service is there; the hub's "off" says it is not. */
  async papers(): Promise<Papers> {
    try {
      const got = await this.get<Papers>('v1/papers');
      heardPapers(true);
      return got;
    } catch (e) {
      if (papersOff(e)) heardPapers(false);
      throw e;
    }
  }
  collections(): Promise<Collection[]> { return this.get('v1/papers/collections'); }
  items(): Promise<Paper[]> { return this.get('v1/papers/items'); }
  /** Sets one of the things master says of a paper, in its note in the vault or kept until it has one; refused (409
   *  `changed`) when it is no longer `was`, what the page showed. */
  setOwn<F extends keyof Own>(key: string, field: F, value: Own[F], was: Own[F]): Promise<Paper> {
    return this.post(`v1/papers/items/${enc(key)}/status`, { [field]: value, was: String(was) });
  }
  item(key: string): Promise<Paper> { return this.get(`v1/papers/items/${enc(key)}`); }
  refresh(): Promise<Papers> { return this.post('v1/papers/refresh', {}); }

  // ---- the Console's jobs ----
  jobKinds(): Promise<JobKind[]> { return this.get('v1/papers/job-kinds'); }
  /** A project's jobs, newest first; `state` one state, or `open` for those asked, running or waiting. */
  jobs(project: string, state = ''): Promise<Job[]> { return this.get(`v1/papers/projects/${enc(project)}/jobs${state ? `?state=${enc(state)}` : ''}`); }
  job(id: number): Promise<Job> { return this.get(`v1/papers/jobs/${id}`); }
  /** Starts a task of a kind the Console starts: the project's coordinator is told of it by one line. */
  startJob(project: string, kind: string, input: Record<string, unknown>): Promise<Job> {
    return this.post(`v1/papers/projects/${enc(project)}/jobs`, { kind, input });
  }
  /** Master's decision on a waiting preview: `approved` with the ticked rows, or `dropped` with none; refused (409
   *  `changed`) when `stamp` is not the preview's now. */
  decide(id: number, decision: 'approved' | 'dropped', rows: string[], stamp: string): Promise<Job> {
    return this.post(`v1/papers/jobs/${id}/preview`, { decision, rows, stamp });
  }
  stopJob(id: number): Promise<Job> { return this.post(`v1/papers/jobs/${id}/stop`, {}); }
  /** The job rows of the inbox. */
  jobNeeds(project: string): Promise<JobNeeds> { return this.get(`v1/papers/projects/${enc(project)}/needs`); }

  // ---- the candidates ----
  /** The runs that filed candidates, newest first, `limit` at a time, those before the run `before`. */
  batches(project: string, limit: number, before?: number): Promise<CandidateBatches> {
    return this.get(`v1/papers/projects/${enc(project)}/candidate-batches?limit=${limit}${before ? `&before=${before}` : ''}`);
  }
  /** One run with its candidates, narrowed by `query` (`state=`, `q=`). */
  batch(id: number, query = ''): Promise<CandidateBatchDetail> { return this.get(`v1/papers/candidate-batches/${id}${query ? `?${query}` : ''}`); }
  /** Drops (`dropped`) or restores (`new`) candidates, all or none. */
  setCandidates(project: string, ids: number[], state: 'dropped' | 'new'): Promise<CandidateList> {
    return this.api.request('PATCH', `v1/papers/projects/${enc(project)}/candidates`, { ids, state });
  }
  /** Starts an import of candidates into a Zotero collection: an `import` job, decided in the Console. */
  importCandidates(project: string, ids: number[], collection: string): Promise<Job> {
    return this.post(`v1/papers/projects/${enc(project)}/candidates/import`, { ids, collection });
  }

  /** Follows a stream of the hub's address (the papers service's, passed on): its events of the names `types`. The
   *  browser reconnects by itself, and once it gives up the page tries again after 2 s. An event whose data is no JSON is
   *  passed over. The call it answers stops it. */
  events(path: string, onEvent: (type: string, data: unknown) => void, types: readonly string[]): () => void {
    let es: EventSource | null = null, timer = 0, closed = false;
    const open = () => {
      const source = new EventSource(this.api.url(path));
      es = source;
      for (const type of types) source.addEventListener(type, (e) => {
        let data: unknown;
        try { data = JSON.parse((e as MessageEvent<string>).data); } catch { return; }
        onEvent(type, data);
      });
      source.onerror = () => {
        if (closed || source.readyState !== EventSource.CLOSED) return;
        source.close();                                    // the browser gave up: try again ourselves
        timer = window.setTimeout(open, 2000);
      };
    };
    open();
    return () => { closed = true; window.clearTimeout(timer); es?.close(); };
  }
}

// ---- whether the papers service was heard ----
export const PAPERS_HEARD_KEY = 'cortex-ui-papers';
const heardFns = new Set<() => void>();

/** The hub's answer under `/v1/papers` when it names no papers service (`--papers ""`). */
export const papersOff = (e: unknown): boolean => e instanceof ApiFailure && e.status === 404 && e.message === 'the papers service is off';

/** Whether the papers service answered this browser before, and has not been said off since. */
export function papersHeard(): boolean {
  try { return localStorage.getItem(PAPERS_HEARD_KEY) === '1'; } catch { return false; }
}

/** Keeps that the papers service answered, or that the hub said it is off; those who wait for it are told. */
export function heardPapers(on: boolean): void {
  if (papersHeard() === on) return;
  try { if (on) localStorage.setItem(PAPERS_HEARD_KEY, '1'); else localStorage.removeItem(PAPERS_HEARD_KEY); } catch { return; }
  for (const fn of heardFns) { try { fn(); } catch { /* a listener's own */ } }
}

/** Hears when the papers service is first heard, or said off; answers how to stop. */
export function onPapersHeard(fn: () => void): () => void { heardFns.add(fn); return () => { heardFns.delete(fn); }; }

/** The words of a failed request, as the hub or the service said them. */
export const problem = (e: unknown): string => (e instanceof Error ? e.message : 'The hub did not answer.');

/** Whether the hub refused a line because no coordinator is named for the project. */
export const noCoordinator = (e: unknown): boolean => e instanceof ApiFailure && e.status === 409;
