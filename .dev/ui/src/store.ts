// The page's state and what master can do to it. The views read `state` and call the methods;
// everything that reaches the hub goes through `api`. The stream's events are signs to read
// again, never data: re-reads are gathered for 80 ms and numbered, so a late answer never
// overwrites a newer one. A tree is kept fresh by reading it again (the hub sends no event for a
// file outside review): when it comes to be shown, at every hello, at every change of the project's
// items or of the projects, on a return to the tab, and every 15 s. The trees shown are a shown
// project's merged docs and those of its worktrees that stand unfolded in the side menu or hold
// the place shown (`shownTrees`).
//
// The item under review is read and kept fresh in store-open.ts, and master's comments and
// decisions on it are store-decide.ts's: the Store holds the state and calls them, and stays the
// one object the views see.
import { answerBody, type Given } from './answer.ts';
import { readNotify } from './away.ts';
import { forgetCommented } from './commented.ts';
import { Api, ApiFailure, type ApprovalIn } from './api.ts';
import { answerKey, drafts } from './drafts.ts';
import { itemKey, newWaiting, questionKey, waitingInbox, type News } from './inbox.ts';
import { treeKey, worktreeOf } from './names.ts';
import { loadPrefs, savePrefs, type Prefs } from './prefs.ts';
import { atRest, builtAnew, isLostPart, PART_LOST, runningScript, scriptOf } from './parts.ts';
import { formatRoute, parseRoute, projectOf, sameRoute, type Route } from './route.ts';
import { watchTabs } from './tabs-guard.ts';
import {
  addDraft, approveOpen, backInReview, bindDrafts, dropDraft, dropHeldBack, dropReject, editDraft, heldOne,
  keptDrafts, placed, rejectOpen, rejectRow, sendProject, settleSent, type Draft,
} from './store-decide.ts';
import type { DraftKind } from './send.ts';
import { checkOpen, closeItem, markUnseen, openItem, readBuild, readOnlyKind, reloadOpen, type Open, type OpenKind } from './store-open.ts';
import { turnsNamed } from './text.ts';
import { foldKey } from './tree.ts';
import {
  type Anchor, type AnyEntry, type Away, type Build, type Health, type InboxEntry, type Item, type NoticeEntry, type Notify, type Project,
  type Tree, type VaultTree, type Worktree, type WorktreePage,
} from './types.ts';

export type { Open, OpenKind } from './store-open.ts';
export { TEXT_LIMIT } from './store-open.ts';
export type { Draft } from './store-decide.ts';
export { CHANGED, GONE, keptDrafts } from './store-decide.ts';
import { CHANGED, GONE } from './store-decide.ts';

export interface State {
  /** connecting: not heard from the hub yet. live: lists read, stream followed. lost: the stream dropped. */
  conn: 'connecting' | 'live' | 'lost';
  /** The hub's version at the first hello; `updated` once a later hello names another. */
  version: string; updated: boolean;
  /** The page was built anew since this tab loaded it: a part it loads on first use is gone. */
  pageUpdated: boolean;
  route: Route;
  /** The list master came from, where a review or a question goes back to. */
  back: Route;
  health: Health | null;
  projects: Project[]; inbox: InboxEntry[];
  /** Whether the inbox was read once. */
  listed: boolean;
  /** Whether the projects were read once. */
  projectsListed: boolean;
  /** A project's items, every state, once that project was listed. */
  items: Record<string, Item[]>;
  open: Open | null;
  /** The build of the document the open latex item belongs to, as the hub answers it; null when it answers none. */
  build: Build | null;
  drafts: Draft[];
  /** The hub's words on a refused decision, by the row's key (inbox.ts) or a form's name. */
  refused: Record<string, string>;
  /** Requests on their way, by the same keys. */
  busy: Record<string, boolean>;
  /** The notice at the foot of the page; `act`: a button in it (Undo after a Remove). */
  notice: { tone: 'err' | 'ok'; text: string; act?: NoticeAct } | null;
  theme: 'light' | 'dark';
  /** Bumped when another tab changed what this browser keeps unsent. */
  draftsAt: number;
  /** Master is writing a comment on the open item: a change on disk waits for it. */
  composing: boolean;
  /** The trees shown, as last read, by `treeKey` (src/names.ts): a project's merged docs, or one worktree's `openspec`
   *  folder. */
  trees: Record<string, Tree>;
  /** The hub's words when a tree could not be read, by the same key. */
  treeFailed: Record<string, string>;
  /** Projects unfolded in the side menu, and what master unfolded under them (`dirs`, by `foldKey`): a worktree's row,
   *  the merged docs' row, a folder of a tree; kept in this browser. Every other folder stands folded, save those on
   *  the way to the place shown (tree.ts `wayTo`). */
  unfolded: Record<string, true>;
  dirs: Record<string, true>;
  /** Rows on the way to the place shown that master folded again since he came there (by `foldKey`); not kept:
   *  they hold for that place, where the way would unfold them again. */
  shut: Record<string, true>;
  /** Notify is on: a browser notification when an item, a question or "things done" comes to wait.
   *  `notifyBlocked`: the browser refuses. */
  notify: boolean;
  notifyBlocked: boolean;
  /** The open panel of the top bar. */
  pop: '' | 'settings' | 'keys' | 'away' | 'heldBack';
  /** A review shows what changed since the approval (kept in this browser; h switches it). */
  diff: boolean;
  /** The inbox's "things done" notices, in the hub's order; kept beside `inbox`. */
  notices: NoticeEntry[];
  /** A project's worktrees, each with its holder, what waits and what its holder has not read, once read. */
  worktrees: Record<string, Worktree[]>;
  /** A project's builds of its LaTeX documents (`GET …/builds`), read while its page or one of its worktrees' is shown:
   *  a paper's row says when its build ended. */
  builds: Record<string, Build[]>;
  /** The worktree's page shown (`#/p/<id>/w/<worktree>`), once read. */
  worktreePage: WorktreePage | null;
  /** The worktree (`<project>/<worktree>`) whose page the hub answered 404 for: it is gone, or was never there. */
  worktreeAbsent: string;
  /** The vault: the folder shown (`root`, from the vault's top, kept in this browser), its tree once read, and the
   *  hub's words when it could not be read. */
  vault: { root: string; tree: VaultTree | null; failed: string };
  /** How many times the hub said the vault changed while it was shown: an open file of it is read again at each, also
   *  one outside the folder shown, which the tree does not list. */
  vaultAt: number;
  /** Notify's state and master's away switch, once read. */
  notifyState: Notify | null;
  away: Away | null;
  /** The projects whose Send is on its way. */
  sendBusy: Record<string, true>;
  /** The project whose Send was held back because a comment is being written in this tab: the next press sends it as it
   *  stands. */
  sendAsIs: string;
  /** The hub's lists cannot be read now, though its stream is live. */
  listsFailed: boolean;
  /** This tab's stream is paused while it is hidden and other tabs are open. */
  streamPaused: boolean;
  /** How many tabs of this page are open in this browser, this one too. */
  tabsOpen: number;
  /** A newer page is served than this tab runs. */
  newer: boolean;
  /** In a narrow window, the drawer open: the side menu or the margin of comments. In a phone's window each fills it, and
   *  so does what the open file says and offers (`file`, ui/phone.tsx). */
  drawer: '' | 'side' | 'margin' | 'file';
}

type Read = 'projects' | 'inbox' | 'health' | 'notify' | 'vault' | `items:${string}` | `tree:${string}` | `worktrees:${string}` | `worktree:${string}` | `builds:${string}`;

/** The inbox's entries: items and questions, and beside them the notices; any other type is passed over. */
export function splitInbox(all: readonly AnyEntry[]): { inbox: InboxEntry[]; notices: NoticeEntry[] } {
  const inbox: InboxEntry[] = [], notices: NoticeEntry[] = [];
  for (const e of all) {
    if (e?.type === 'item' || e?.type === 'question') inbox.push(e);
    else if (e?.type === 'notice') notices.push(e);
  }
  return { inbox, notices };
}

/** How often the trees shown are read again while the tab is shown. */
export const TREE_MS = 15_000;
/** How often the page asks whether a newer page is served (68). */
export const NEWER_MS = 120_000;
/** How soon lists that could not be read are read again (67). */
const LISTS_AGAIN_MS = 3_000;
/** The tab's own storage: the build it reloaded itself for, so it does so once per build. */
const RELOADED = 'hub-ui-reloaded';
/** This browser's storage: the folder of the vault master last asked for. */
const VAULT_ROOT = 'hub-ui-vault';

/** A button in a notice, such as Undo. */
export interface NoticeAct { label: string; run(): void }

export class Store {
  readonly api: Api;
  state: State;
  private listeners = new Set<() => void>();
  private pending = new Set<Read>();
  private timer = 0;
  private seq = new Map<Read, number>();
  private noticeTimer = 0;
  private stopStream: (() => void) | null = null;
  private projectsRead = false;

  constructor(api: Api = new Api()) {
    this.api = api;
    const route = parseRoute(location.hash), prefs = loadPrefs();
    this.state = {
      conn: 'connecting', version: '', updated: false, pageUpdated: false, route, back: { view: 'inbox' }, health: null,
      projects: [], inbox: [], listed: false, projectsListed: false, items: {}, open: null, build: null, drafts: [],
      refused: {}, busy: {}, notice: null, theme: prefs.theme, draftsAt: 0, composing: false,
      trees: {}, treeFailed: {}, unfolded: prefs.open, dirs: prefs.dirs, shut: {},
      notify: prefs.notify && notifyGranted(), notifyBlocked: false, pop: '', diff: prefs.diff,
      notices: [], worktrees: {}, builds: {}, worktreePage: null, worktreeAbsent: '', vault: { root: keptVaultRoot(), tree: null, failed: '' }, vaultAt: 0,
      notifyState: null, away: null, sendBusy: {}, sendAsIs: '',
      listsFailed: false, streamPaused: false, tabsOpen: 1, newer: false, drawer: '',
    };
    this.revealRoute(route);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private heard = new Map<string, Set<(data: unknown) => void>>();
  /** Hears every event of one type of the hub's stream, beside what the store does for it; the answer ends it. */
  onEvent(type: string, fn: (data: unknown) => void): () => void {
    const set = this.heard.get(type) ?? new Set();
    this.heard.set(type, set.add(fn));
    return () => { set.delete(fn); };
  }

  /** Changes the state and tells the views. Called by the store's own files (store-open.ts, store-decide.ts) too. */
  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  // ---- the start: the address, the stream, other tabs ----
  start(): void {
    window.addEventListener('hashchange', () => this.routeTo(parseRoute(location.hash)));
    window.addEventListener('storage', (e) => {
      if (e.key !== drafts.KEY) return;
      const o = this.state.open;
      this.set({ draftsAt: this.state.draftsAt + 1, ...(o ? { drafts: keptDrafts(o.project, o.item) } : {}) });
    });
    window.addEventListener(PART_LOST, () => void this.checkBuild());
    window.addEventListener('unhandledrejection', (e) => { if (isLostPart(e.reason)) void this.checkBuild(); });
    this.openStream();
    // a tab hidden for two minutes while three or more tabs were shown after it lets its stream go (66)
    this.stopTabs = watchTabs('hub-ui-tabs', (others, pause) => {
      if (this.state.tabsOpen !== others + 1) this.set({ tabsOpen: others + 1 });
      if (pause && !this.state.streamPaused) { this.stopStream?.(); this.stopStream = null; this.set({ streamPaused: true }); }
      else if (!pause && this.state.streamPaused) { this.set({ streamPaused: false }); this.openStream(); }      // its hello reads everything again
    }) ?? null;
    this.want('notify');
    this.wantRoute(this.state.route);
    this.wantTrees();
    const back = () => { if (document.visibilityState === 'visible') this.wantTrees(); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    this.treeTimer = window.setInterval(back, TREE_MS);
    // a newer page (68): every two minutes, on a return to the tab, and on a reconnect
    this.newerTimer = window.setInterval(() => void this.checkNewer(), NEWER_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void this.checkNewer(); });
  }

  /** Whether the hub serves a newer page than this tab runs (68). At rest the tab reloads itself, once for that build;
   *  otherwise the shell says "A newer page is live · Reload". */
  async checkNewer(): Promise<void> {
    const index = await this.api.pageIndex();
    if (index === null || !builtAnew(index, runningScript())) return;
    const served = scriptOf(index);
    let done = '';
    try { done = sessionStorage.getItem(RELOADED) ?? ''; } catch { /* a tab with no storage of its own */ }
    if (done !== served && atRest(this.state.busy, this.state.sendBusy, this.state.composing)) {
      try { sessionStorage.setItem(RELOADED, served); } catch { /* then it is said, not done */ }
      if (this.reload) { this.reload(); return; }
    }
    if (!this.state.newer) this.set({ newer: true });
  }

  /** How the tab reloads itself; a test names another. */
  reload: (() => void) | null = () => location.reload();
  private newerTimer = 0;

  stop(): void { this.stopStream?.(); this.stopStream = null; this.stopTabs?.(); window.clearInterval(this.treeTimer); window.clearInterval(this.newerTimer); }
  private stopTabs: (() => void) | null = null;

  private openStream(): void {
    this.stopStream = this.api.stream((type, data) => this.react(type, data), () => { if (this.state.conn !== 'lost') this.set({ conn: 'lost' }); });
  }
  private treeTimer = 0;

  /** A part of the page could not be loaded: whether the page's index now names another script than this tab runs. */
  async checkBuild(): Promise<void> {
    if (this.state.pageUpdated) return;
    const index = await this.api.pageIndex();
    if (index !== null && builtAnew(index, runningScript())) this.set({ pageUpdated: true });
  }

  /** One event of the stream: what the store reads again for it. */
  private react(type: string, data: unknown): void {
    for (const fn of this.heard.get(type) ?? []) fn(data);
    const d = (data ?? {}) as { version?: unknown; project?: unknown; item?: unknown; question?: { project?: unknown } };
    const project = typeof d.project === 'string' ? d.project : typeof d.question?.project === 'string' ? d.question.project : '';
    switch (type) {
      case 'hello': {
        const v = typeof d.version === 'string' ? d.version : '';
        const patch: Partial<State> = { conn: 'live' };
        if (this.state.conn === 'lost') void this.checkNewer();      // back after a break: the page may have been built anew
        if (!this.state.version) patch.version = v;
        else if (v !== this.state.version) patch.updated = true;
        this.set(patch);
        this.want('projects', 'inbox', 'health', 'notify', ...Object.keys(this.state.items).flatMap((p) => [`items:${p}`, `worktrees:${p}`] as const));
        this.wantRoute(this.state.route);
        this.wantTrees();
        void this.readBuild();                           // a build may have ended while the stream was away
        return;
      }
      case 'builds.changed': {
        // the build of a LaTeX document changed its state: the open item's, when it lies in that worktree
        const o = this.state.open, wt = (d as { worktree?: unknown }).worktree;
        if (o && o.kind === 'latex' && !o.ro && o.project === project && (typeof wt !== 'string' || wt === worktreeOf(o.item))) void this.readBuild(true);
        const r = this.state.route;      // a paper's row on the page shown says when its build ended
        if (project && (r.view === 'project' || r.view === 'worktree') && r.project === project) this.want(`builds:${project}`);
        return;
      }
      case 'inbox.changed':
      case 'questions.changed':
      case 'notices.changed':
        this.want('inbox');
        if (type !== 'inbox.changed') this.wantWorktreePage();
        return;
      case 'worktrees.changed':
        // a worktree came or went, its holder changed, or what its holder has not read changed
        if (project && (project in this.state.worktrees || this.shownProjects().includes(project))) this.want(`worktrees:${project}`);
        this.wantWorktreePage();
        return;
      case 'away.changed':
      case 'notify.changed':
        this.want('notify');
        return;
      case 'vault.changed':
        if (this.state.route.view === 'vault') { this.set({ vaultAt: this.state.vaultAt + 1 }); this.want('vault'); }
        return;
      case 'items.changed': {
        this.want('inbox', 'projects');                    // the projects count the approvals held for the Send
        if (project && (project in this.state.items || projectOf(this.state.route) === project)) this.want(`items:${project}`);
        // agents write a doc, then put it in review: the trees shown of the project are read again with its items
        if (project && this.shownProjects().includes(project)) { this.want(`items:${project}`); for (const k of this.shownTrees()) if (k.startsWith(`${project}\u001f`)) this.want(`tree:${k}`); }
        const o = this.state.open;
        if (o && o.project === project && o.item === d.item) window.setTimeout(() => void this.checkOpen(), 120);
        if (project && project in this.state.worktrees) this.want(`worktrees:${project}`);
        this.wantWorktreePage();
        return;
      }
      case 'projects.changed':
        this.want('projects', 'inbox');
        this.wantTrees();
        return;
    }
  }

  /** A project the hub lists no more: its lists are forgotten, and a place of it is left for the inbox. */
  private dropProject(id: string): void {
    const st = this.state, head = `${id}\u001f`;
    const items = { ...st.items }, worktrees = { ...st.worktrees };
    delete items[id]; delete worktrees[id];
    const without = <T,>(m: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith(head)));
    this.set({ items, worktrees, trees: without(st.trees), treeFailed: without(st.treeFailed),
      ...(st.open?.project === id ? { open: null, drafts: [], composing: false } : {}), ...(st.worktreePage?.project === id ? { worktreePage: null } : {}) });
    if (projectOf(this.state.route) === id) this.go({ view: 'inbox' }, true);
  }

  /** The worktree's page shown is read again. */
  private wantWorktreePage(): void {
    const r = this.state.route;
    if (r.view === 'worktree') this.want(`worktree:${r.project}/${r.worktree}`);
  }

  // ---- reads, gathered and numbered ----
  /** Asks for lists to be read again; asks within 80 ms are gathered into one read of each. */
  want(...what: Read[]): void {
    for (const w of what) this.pending.add(w);
    if (!this.timer) this.timer = window.setTimeout(() => { this.timer = 0; this.flush(); }, 80);
  }

  /** One read of each list asked for. A project's lists are read after the projects, and only for a project the
   *  hub has: a project gone meanwhile is not asked for. */
  private async flush(): Promise<void> {
    const what = [...this.pending];
    this.pending.clear();
    const ofProject = (w: Read) => /^(items|tree|worktrees|worktree|builds):/.test(w);
    const mine = what.filter(ofProject), rest = what.filter((w) => !ofProject(w));
    const projects = rest.includes('projects') || (mine.length && !this.projectsRead) ? this.read('projects') : null;
    for (const w of rest) if (w !== 'projects') void this.read(w);
    if (!mine.length) return;
    await projects;
    for (const w of mine) void this.read(w);
  }

  private known(project: string): boolean { return this.state.projects.some((p) => p.id === project); }

  /** Reads one list now; the answer is taken only when no later read of the same list was started meanwhile. */
  async read(w: Read): Promise<void> {
    const n = (this.seq.get(w) ?? 0) + 1;
    this.seq.set(w, n);
    const mine = () => this.seq.get(w) === n;
    try {
      if (w === 'projects') {
        const projects = await this.api.projects();
        if (!mine()) return;
        this.projectsRead = true;
        const gone = this.state.projects.filter((p) => !projects.some((x) => x.id === p.id)).map((p) => p.id);
        this.set({ projects, projectsListed: true, ...(this.state.listsFailed ? { listsFailed: false } : {}) });
        for (const id of gone) this.dropProject(id);
        // the place shown is a project whose items were skipped while it was not known yet
        const rp = projectOf(this.state.route);
        if (rp && !(rp in this.state.items) && this.known(rp)) this.wantRoute(this.state.route);
        // a project unfolded in this browser before the projects were known: its lists are read now, not at the next tick
        if (this.shownProjects().some((p) => !(p in this.state.worktrees))) this.wantTrees();
      } else if (w === 'inbox') {
        const all = await this.api.inbox();
        if (!mine()) return;
        const { inbox: entries, notices } = splitInbox(Array.isArray(all) ? all : []);
        const codeProjects = new Set(entries.flatMap((e) => e.type === 'item' && e.item.kind === 'code' ? [e.item.project] : []));
        const codeByProject = new Map(await Promise.all([...codeProjects].map(async (project) => [project, await this.api.items(project, 'code')] as const)));
        if (!mine()) return;
        const inbox = waitingInbox(entries, codeByProject);
        const before = this.state.inbox, noticesBefore = this.state.notices, seen = this.state.listed;
        this.set({ inbox, listed: true, ...(this.state.listsFailed ? { listsFailed: false } : {}), ...(JSON.stringify(notices) !== JSON.stringify(this.state.notices) ? { notices } : {}) });
        // a code row opens VS Code on its worktree's folder: the path is the worktrees' list's
        for (const p of codeProjects) if (!(p in this.state.worktrees)) this.want(`worktrees:${p}`);
        if (seen) this.tell(newWaiting(before, inbox, noticesBefore, notices));
      } else if (w === 'notify') {
        const n = readNotify(await this.api.notify());
        if (mine() && JSON.stringify(n) !== JSON.stringify(this.state.notifyState)) this.set({ notifyState: n, away: { away: n.away, since: n.since } });
      } else if (w === 'health') {
        const health = await this.api.health();
        if (mine()) this.set({ health });
      } else if (w === 'vault') {
        await this.readVault(mine);
      } else if (w.startsWith('tree:')) {
        await this.readTree(w.slice('tree:'.length), mine);
      } else if (w.startsWith('builds:')) {
        const project = w.slice('builds:'.length);
        if (!this.known(project)) return;
        // a hub that knows no builds (404) or builds none leaves the paper's row with the PDF's own time
        const list = await this.api.builds(project).catch(() => [] as Build[]);
        if (!mine()) return;
        const next = Array.isArray(list) ? list : [];
        if (JSON.stringify(this.state.builds[project]) !== JSON.stringify(next)) this.set({ builds: { ...this.state.builds, [project]: next } });
      } else if (w.startsWith('worktrees:')) {
        const project = w.slice('worktrees:'.length);
        if (!this.known(project)) return;                  // a project gone meanwhile: its lists go with it
        const list = await this.api.worktrees(project);
        if (!mine()) return;
        const next = Array.isArray(list) ? list : [];
        if (JSON.stringify(this.state.worktrees[project]) !== JSON.stringify(next)) this.set({ worktrees: { ...this.state.worktrees, [project]: next } });
        this.wantTrees(true);                              // a worktree unfolded before it was known
      } else if (w.startsWith('worktree:')) {
        await this.readWorktreePage(w.slice('worktree:'.length), mine);
      } else {
        const project = w.slice('items:'.length);
        if (!this.known(project)) {
          if (mine() && project in this.state.items) { const items = { ...this.state.items }; delete items[project]; this.set({ items }); }
          return;
        }
        try {
          const list = await this.api.items(project);
          if (mine()) {
            const had = this.state.items[project];      // the same list read again every 15 s draws nothing anew
            if (!had || JSON.stringify(had) !== JSON.stringify(list)) this.set({ items: { ...this.state.items, [project]: list } });
            backInReview(this, project, list);
            settleSent(this, project);
          }
        } catch (e) {
          if (e instanceof ApiFailure && e.status === 404) {
            if (mine()) { const items = { ...this.state.items }; delete items[project]; this.set({ items }); }
          } else throw e;
        }
      }
    } catch {
      // the hub did not answer. While its stream stands, the lists are said to fail (67) and read again in 3 s;
      // with the stream down, the stream says so and its next hello reads everything again
      if ((w === 'projects' || w === 'inbox') && this.state.conn === 'live' && mine()) {
        if (!this.state.listsFailed) this.set({ listsFailed: true });
        window.setTimeout(() => this.want(w), LISTS_AGAIN_MS);
      }
    }
  }

  /** One read of a worktree's page (`<project>/<worktree>`). A 404 says the worktree is gone: the view says so, and it
   *  is asked again on the next event of its project. */
  private async readWorktreePage(which: string, mine: () => boolean): Promise<void> {
    const at = which.indexOf('/'), project = which.slice(0, at), name = which.slice(at + 1);
    if (!this.known(project)) return;
    try {
      const page = await this.api.worktree(project, name);
      if (!mine()) return;
      const r = this.state.route;
      if (r.view !== 'worktree' || r.project !== project || r.worktree !== name) return;      // master went elsewhere meanwhile
      if (JSON.stringify(page) !== JSON.stringify(this.state.worktreePage) || this.state.worktreeAbsent) this.set({ worktreePage: page, worktreeAbsent: '' });
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.status !== 404 || !mine()) return;      // the hub did not answer: the stream says so
      const r = this.state.route;
      if (r.view !== 'worktree' || r.project !== project || r.worktree !== name) return;      // master went elsewhere meanwhile
      this.set({ worktreePage: null, worktreeAbsent: which });
    }
  }

  /** One read of the vault's folder shown. A refusal keeps the hub's words. */
  private async readVault(mine: () => boolean): Promise<void> {
    const root = this.state.vault.root;
    try {
      const tree = await this.api.vaultTree(root);
      if (!mine() || this.state.vault.root !== root) return;
      if (this.state.vault.failed || JSON.stringify(tree) !== JSON.stringify(this.state.vault.tree)) this.set({ vault: { root, tree, failed: '' } });
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.code === 'unreachable') throw e;
      if (mine() && this.state.vault.root === root) this.set({ vault: { root, tree: null, failed: e.message } });
    }
  }

  /** The folder of the vault to show, named from the vault's top ('' for the top itself); kept in this browser. */
  setVaultRoot(root: string): void {
    const clean = root.trim().replace(/^\/+|\/+$/g, '');
    try { localStorage.setItem(VAULT_ROOT, clean); } catch { /* a browser that keeps nothing: it holds for this tab */ }
    this.set({ vault: { root: clean, tree: null, failed: '' } });
    this.want('vault');
  }

  // ---- places ----
  /** Goes to a place; `replace` does not leave the place left in the browser's history. */
  go(r: Route, replace = false): void {
    const hash = formatRoute(r);
    if (replace) history.replaceState(null, '', hash);
    else if (location.hash !== hash) location.hash = hash;      // the hashchange that follows finds the place taken already
    this.routeTo(r);                                     // at once, so a key pressed next acts on the new place
  }

  private routeTo(r: Route): void {
    if (sameRoute(r, this.state.route)) return;
    const from = this.state.route;
    const isList = (x: Route) => x.view === 'inbox' || x.view === 'projects' || x.view === 'project';
    const patch: Partial<State> = { route: r, pop: '', drawer: '' };      // a change of place closes the list of keys, the settings and a drawer
    if (Object.keys(this.state.shut).length) patch.shut = {};             // and the folders on the way to the new place stand unfolded
    if ((r.view === 'item' || r.view === 'question') && isList(from)) patch.back = from;
    this.set(patch);
    this.revealRoute(r);
    this.wantRoute(r);
  }

  /** Reads what a place shows that is not read already. */
  private wantRoute(r: Route): void {
    const p = projectOf(r);
    if (p) { this.want(`items:${p}`, `worktrees:${p}`); this.wantTrees(); }
    if (p && (r.view === 'project' || r.view === 'worktree')) this.want(`builds:${p}`);
    if (r.view === 'worktree') {
      const had = this.state.worktreePage;
      if (had && (had.project !== r.project || had.worktree.name !== r.worktree)) this.set({ worktreePage: null });
      this.want(`worktree:${r.project}/${r.worktree}`);
    }
    if (r.view === 'vault') this.want('vault');
  }

  // ---- the trees ----
  /** The projects whose lists are drawn: those unfolded in the side menu, and the one of the place shown. */
  shownProjects(): string[] {
    const known = new Set(this.state.projects.map((p) => p.id)), out = Object.keys(this.state.unfolded).filter((p) => known.has(p));
    const rp = projectOf(this.state.route);
    if (rp && !out.includes(rp)) out.push(rp);
    return out;
  }

  /** The trees drawn, by `treeKey`: of every project shown its merged docs, and those of its worktrees whose row
   *  stands unfolded in the side menu; and the worktree of the place shown (its page, a file or a grid of it). */
  shownTrees(): string[] {
    const st = this.state, out = new Set<string>();
    for (const p of this.shownProjects()) {
      out.add(treeKey(p, ''));
      for (const w of st.worktrees[p] ?? []) if (st.dirs[foldKey(p, w.name)]) out.add(treeKey(p, w.name));
    }
    const r = st.route, wt = r.view === 'worktree' || r.view === 'grid' ? r.worktree : r.view === 'item' ? worktreeOf(r.item) : '';
    if (wt) out.add(treeKey(projectOf(r), wt));
    return [...out];
  }

  /** Reads again every tree shown, and the items and worktrees of every project shown. `treesOnly`: the trees not read
   *  yet alone (a worktree's, once the worktrees are known). */
  wantTrees(treesOnly = false): void {
    if (!treesOnly) for (const p of this.shownProjects()) this.want(`items:${p}`, `worktrees:${p}`);
    for (const k of this.shownTrees()) if (!treesOnly || !(k in this.state.trees || k in this.state.treeFailed)) this.want(`tree:${k}`);
  }

  /** One read of a tree, by its `treeKey`. The tree is replaced only when the answer differs from what is held, so a
   *  read every 15 s draws nothing anew; a tree the hub does not have (its project or its worktree is gone) is
   *  forgotten; any other refusal keeps its words. */
  private async readTree(key: string, mine: () => boolean): Promise<void> {
    const at = key.indexOf('\u001f'), project = key.slice(0, at), worktree = key.slice(at + 1);
    const drop = () => {
      if (!(key in this.state.trees) && !(key in this.state.treeFailed)) return;
      const trees = { ...this.state.trees }, treeFailed = { ...this.state.treeFailed };
      delete trees[key]; delete treeFailed[key];
      this.set({ trees, treeFailed });
    };
    if (!this.known(project)) { if (mine()) drop(); return; }
    try {
      const tree = await this.api.tree(project, worktree);
      if (!mine()) return;
      const had = this.state.trees[key], failed = key in this.state.treeFailed;
      if (had && !failed && JSON.stringify(had) === JSON.stringify(tree)) return;
      const treeFailed = { ...this.state.treeFailed };
      delete treeFailed[key];
      this.set({ trees: { ...this.state.trees, [key]: tree }, treeFailed });
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.code === 'unreachable') throw e;
      if (!mine()) return;
      if (e.status === 404) drop();
      else this.set({ treeFailed: { ...this.state.treeFailed, [key]: e.message } });
    }
  }

  private keepPrefs(patch: Partial<Pick<State, 'theme' | 'notify' | 'diff' | 'unfolded' | 'dirs' | 'shut'>>): void {
    this.set(patch);
    const st = this.state, p: Prefs = { theme: st.theme, notify: st.notify, diff: st.diff, open: st.unfolded, dirs: st.dirs };
    savePrefs(p);
  }

  /** Unfolds or folds a project in the side menu; unfolded, its lists are read. */
  toggleProject(id: string): void {
    const unfolded = { ...this.state.unfolded };
    if (unfolded[id]) delete unfolded[id]; else unfolded[id] = true;
    this.keepPrefs({ unfolded });
    if (unfolded[id]) this.wantTrees();
  }

  /** Master's press on a row that folds: a folder of a tree, or with no `path` the tree's own row (a worktree's, or the
   *  merged docs'). `shown`: whether it is drawn unfolded now. Unfolded, it is folded: this browser keeps it unfolded no
   *  longer, and where it stands on the way to the place shown it stays folded until master goes to another place.
   *  Folded, it is unfolded and kept so in this browser. */
  toggleFolder(project: string, worktree: string, path: string, shown: boolean): void {
    const dirs = { ...this.state.dirs }, shut = { ...this.state.shut }, k = foldKey(project, worktree, path);
    if (shown) { delete dirs[k]; shut[k] = true; } else { dirs[k] = true; delete shut[k]; }
    this.keepPrefs({ dirs, shut });
    if (!shown && !path) this.wantTrees(true);
  }

  /** The rows on the way to the place shown (`paths`: folders of one tree, '' for the tree's own row) stay unfolded once
   *  master was there: they are kept in this browser as the ones he unfolded himself, save one he folded since he came. */
  keepWay(project: string, worktree: string, paths: readonly string[]): void {
    const dirs = { ...this.state.dirs };
    let more = false;
    for (const p of paths) { const k = foldKey(project, worktree, p); if (!dirs[k] && !this.state.shut[k]) { dirs[k] = true; more = true; } }
    if (more) this.keepPrefs({ dirs });
  }

  /** The folders on the way to the place shown stand unfolded again: a press on the row of the page that is shown. */
  showWay(): void { if (Object.keys(this.state.shut).length) this.set({ shut: {} }); }

  /** The place shown is unfolded in the menu: its project, once per change of place, so master can fold it again
   *  afterwards. The rows on the way to it are the tree's own to unfold (tree.ts `wayTo`), and it has them kept (`keepWay`). */
  private revealRoute(r: Route): void {
    const p = projectOf(r);
    if (p && !this.state.unfolded[p]) this.keepPrefs({ unfolded: { ...this.state.unfolded, [p]: true as const } });
  }

  // ---- the settings ----
  setPop(pop: State['pop']): void { if (this.state.pop !== pop) this.set({ pop }); }

  /** In a narrow window (78): opens the side menu's or the comments' drawer, or closes it (''). */
  setDrawer(drawer: State['drawer']): void { if (this.state.drawer !== drawer) this.set({ drawer }); }

  /** Turns Notify on (asking the browser's own permission first) or off. */
  async setNotify(on: boolean): Promise<void> {
    if (!on) { this.keepPrefs({ notify: false }); return; }
    if (!('Notification' in window)) { this.set({ notifyBlocked: true }); return; }
    let answer: NotificationPermission = Notification.permission;
    if (answer === 'default') { try { answer = await Notification.requestPermission(); } catch { answer = 'denied'; } }
    if (answer === 'granted') { this.set({ notifyBlocked: false }); this.keepPrefs({ notify: true }); }
    else { this.set({ notifyBlocked: true }); this.keepPrefs({ notify: false }); }
  }

  /** A browser notification for each thing that came to wait, when Notify is on; a click on it shows that thing. */
  private tell(news: News[]): void {
    if (!news.length || !this.state.notify || !notifyGranted()) return;
    for (const n of news) {
      try {
        const note = new Notification(turnsNamed(n.title), { body: turnsNamed(n.body), tag: n.key });      // plain text: each direction control by its name
        note.onclick = () => { window.focus(); this.go(n.route); note.close(); };
      } catch { /* a browser that shows none from a page (some phones): nothing to do */ }
    }
  }

  /** The list master came from. */
  goBack(): void { this.go(this.state.back); }

  // ---- what master can do from a list ----
  /** Marks a request on its way, by the row's key or a form's name. */
  busyOn(key: string, on: boolean): void {
    const busy = { ...this.state.busy };
    if (on) busy[key] = true; else delete busy[key];
    this.set({ busy });
  }

  /** Keeps the hub's words on a refused request, by the same key; null takes them away. */
  refuse(key: string, words: string | null): void {
    const refused = { ...this.state.refused };
    if (words === null) delete refused[key]; else refused[key] = words;
    this.set({ refused });
  }

  /** A notice at the foot of the page, for 4 s (8 s for trouble, 6 s with a button such as Undo). */
  notify(tone: 'err' | 'ok', text: string, act?: NoticeAct): void {
    window.clearTimeout(this.noticeTimer);
    this.set({ notice: { tone, text, ...(act ? { act } : {}) } });
    this.noticeTimer = window.setTimeout(() => this.set({ notice: null }), act ? 6000 : tone === 'err' ? 8000 : 4000);
  }

  /** The notice's button was pressed: it acts once, and the notice goes. */
  noticeAct(): void {
    const a = this.state.notice?.act;
    window.clearTimeout(this.noticeTimer);
    this.set({ notice: null });
    a?.run();
  }

  /** An approval from a list: at once and final, held by the hub until master's Send. The refusals are said on the
   *  row, which keeps standing; the lists are read again, so a second press decides on what the file is now. */
  async approve(project: string, item: string, hash: string | undefined): Promise<boolean> {
    const key = itemKey(project, item);
    if (this.state.busy[key]) return false;
    this.busyOn(key, true);
    this.refuse(key, null);
    try {
      await this.api.approve(project, item, hash);
      dropReject(this, project, item);
      void forgetCommented(project, item);
      heldOne(this, project);
      this.want('inbox', `items:${project}`, 'projects', `worktrees:${project}`);
      return true;
    } catch (e) {
      const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
      if (f.code === 'unreachable') { this.notify('err', f.message); return false; }
      // the lists are read again before the buttons come back, so a second press decides on the file as it is now
      await Promise.all([this.read('inbox'), project in this.state.items ? this.read(`items:${project}`) : null]);
      this.refuse(key, f.code === 'changed' ? CHANGED : f.status === 404 ? GONE : f.message);
      return false;
    } finally {
      this.busyOn(key, false);
    }
  }

  /** The quick reject from a list: an unsent comment with no words, bound to the hash the row shows; it waits for Send. */
  reject(project: string, item: string, hash: string | undefined): void { rejectRow(this, project, item, hash); }

  /** Master's Send of these projects in the order given (higher priority first); one line of the
   *  notice per project. `asItStands`: a comment being written in this tab is left out. */
  async sendFeedback(projects: readonly string[], asItStands = false): Promise<boolean> {
    const lines: string[] = [];
    let bad = false, all = true;
    for (const p of projects) {
      const ok = await sendProject(this, p, asItStands, (tone, text) => { lines.push(text); if (tone === 'err') bad = true; });
      all &&= ok;
    }
    if (lines.length) this.notify(bad ? 'err' : 'ok', lines.join('\n'));
    return all;
  }

  /** Master's answer to a question. On success the unsent answer kept in this browser goes. */
  async answer(id: number, given: Given): Promise<boolean> {
    const key = questionKey(id);
    if (this.state.busy[key]) return false;
    this.busyOn(key, true);
    this.refuse(key, null);
    try {
      await this.api.answer(id, answerBody(given));
      drafts.write(answerKey(id), null);
      this.notify('ok', 'The answer was sent.');
      this.want('inbox');
      return true;
    } catch (e) {
      const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
      if (f.code === 'conflict') { drafts.write(answerKey(id), null); this.notify('err', `Answered already: ${f.message}`); } else this.notify('err', f.message);
      this.refuse(key, f.code === 'conflict' ? `Answered already: ${f.message}` : f.message);
      this.want('inbox');
      return false;
    } finally {
      this.busyOn(key, false);
    }
  }

  /** Forgets a project whose folder is gone: the hub drops what it kept of it. The hub's words on a refusal stand
   *  under its row (`forget:<id>`). */
  async forgetProject(id: string): Promise<boolean> {
    const key = `forget:${id}`;
    if (this.state.busy[key]) return false;
    this.busyOn(key, true);
    this.refuse(key, null);
    try {
      await this.api.forgetProject(id);
      this.notify('ok', `${id} was forgotten.`);
      this.want('projects', 'inbox');
      return true;
    } catch (e) {
      this.refuse(key, e instanceof ApiFailure ? e.message : String(e));
      return false;
    } finally {
      this.busyOn(key, false);
    }
  }

  // ---- many approvals, priority, the away switch, I know ----
  /** A request of the plumbing below: busy and refused under `key`, the lists read again after. True when taken. */
  private async plumb(key: string, run: () => Promise<unknown>, reads: Read[]): Promise<boolean> {
    if (this.state.busy[key]) return false;
    this.busyOn(key, true);
    this.refuse(key, null);
    try {
      await run();
      this.want(...reads);
      return true;
    } catch (e) {
      const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
      if (f.code === 'unreachable') this.notify('err', f.message);
      else this.refuse(key, f.code === 'changed' ? CHANGED : f.message);
      this.want(...reads);
      return false;
    } finally {
      this.busyOn(key, false);
    }
  }

  /** Approves many items of a project in one request, all or nothing (`many:<project>`): held by the hub until the
   *  Send, like any approval. A refusal is kept under the key in the hub's words, which name the file. */
  async approveMany(project: string, items: ApprovalIn[]): Promise<boolean> {
    const key = `many:${project}`;
    if (this.state.busy[key]) return false;
    this.busyOn(key, true);
    this.refuse(key, null);
    try {
      await this.api.approveMany(project, items);
      for (const x of items) { dropReject(this, project, x.item); void forgetCommented(project, x.item); }
      this.set({ projects: this.state.projects.map((p) => (p.id === project ? { ...p, held: (p.held ?? 0) + items.length } : p)) });
      return true;
    } catch (e) {
      const f = e instanceof ApiFailure ? e : new ApiFailure(0, 'internal', String(e));
      if (f.code === 'unreachable') this.notify('err', f.message);
      else this.refuse(key, f.message);
      return false;
    } finally {
      this.busyOn(key, false);
      this.want('inbox', `items:${project}`, 'projects', `worktrees:${project}`);
    }
  }

  /** Master's priority of a project (`prio:<project>`). */
  setProjectPriority(project: string, priority: number): Promise<boolean> {
    return this.plumb(`prio:${project}`, () => this.api.setProjectPriority(project, priority), ['projects', 'inbox']);
  }

  /** Master's away switch (`away`): kept by the hub, so every tab follows it (`away.changed`). The switch shows the
   *  hub's answer at once; Notify's state is read again after. */
  setAway(on: boolean): Promise<boolean> {
    return this.plumb('away', async () => {
      const a = await this.api.setAway(on), n = this.state.notifyState;
      this.set({ away: { away: !!a?.away, since: a?.since ?? '' }, ...(n ? { notifyState: { ...n, away: !!a?.away, since: a?.since ?? '' } } : {}) });
    }, ['notify']);
  }

  /** Master's "I know" on a notice (`known:<id>`). */
  iKnow(notice: number): Promise<boolean> {
    return this.plumb(`known:${notice}`, () => this.api.known(notice), ['inbox']).then((ok) => { this.wantWorktreePage(); return ok; });
  }

  setTheme(theme: 'light' | 'dark'): void {
    document.body.dataset.theme = theme;
    this.keepPrefs({ theme });
  }

  /** Shows or hides what changed since the approval, in every review; kept in this browser. */
  setDiff(on: boolean): void { if (this.state.diff !== on) this.keepPrefs({ diff: on }); }
  // ---- the item under review (store-open.ts) and master's comments and decisions on it (store-decide.ts) ----
  /** Numbers the reads of the open item, so a late answer never overwrites a newer one (store-open.ts). */
  openSeq = 0;
  /** A look at whether the open item changed is on its way (store-open.ts). */
  checking = false;
  /** Numbers the reads of the open item's build, so a late answer never overwrites a newer one (store-open.ts). */
  buildSeq = 0;
  /** The review that opened the item now open: only its own close closes it (store-open.ts). */
  openBy: object | null = null;

  readOnlyKind(project: string, item: string): OpenKind | null { return readOnlyKind(this, project, item); }
  openItem(project: string, item: string, again = false, by?: object): Promise<void> { return openItem(this, project, item, again, by); }
  closeItem(by?: object): void { closeItem(this, by); }
  checkOpen(): Promise<void> { return checkOpen(this); }
  readBuild(ended = false): Promise<void> { return readBuild(this, ended); }
  reloadOpen(): void { reloadOpen(this); }
  markUnseen(n: number, how: 'undrawn' | 'flat' | null): void { markUnseen(this, n, how); }
  setComposing(on: boolean): void { if (this.state.composing !== on) this.set({ composing: on, ...(on ? {} : { sendAsIs: '' }) }); }
  addDraft(anchor: Anchor | null, text: string, kind?: DraftKind): void { addDraft(this, anchor, text, kind); }
  editDraft(id: string, text: string, at?: { project: string; item: string }): void { editDraft(this, id, text, at); }
  dropDraft(id: string, at?: { project: string; item: string }): void { dropDraft(this, id, at); }
  dropHeldBack(project: string, item: string): void { dropHeldBack(this, project, item); }
  placed(found: Record<string, [number, number] | null>): void { placed(this, found); }
  bindDrafts(): void { bindDrafts(this); }
  approveOpen(then: 'back' | 'stay' = 'back', note?: string): Promise<boolean> { return approveOpen(this, then, note); }
  rejectOpen(then: 'back' | 'stay' = 'back'): Promise<boolean> { return rejectOpen(this, then); }
}

/** The folder of the vault this browser kept; '' (the vault's top) for none. */
function keptVaultRoot(): string {
  try { return localStorage.getItem(VAULT_ROOT) ?? ''; } catch { return ''; }
}

/** Whether this browser lets the page show notifications now. */
function notifyGranted(): boolean {
  try { return 'Notification' in window && Notification.permission === 'granted'; } catch { return false; }
}
