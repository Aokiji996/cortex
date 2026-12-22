// What the store reads of the hub beside its lists, against a fake hub: a project's worktrees
// (`worktrees:<project>`), the worktree's page shown (`worktree:<project>/<name>`, a 404 saying the
// worktree is gone), the vault's folder shown (`vault`), and what each event of the stream has read
// again. A project the hub lists no more is forgotten; master's "I know" and his forgetting of a
// project that is gone go to the hub and read its lists again. Notices are kept beside the inbox.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

// the few parts of a browser the store touches, before it is loaded
const kept = new Map<string, string>();
const location = { hash: '' };
Object.assign(globalThis, {
  window: globalThis,
  location,
  history: { replaceState() {} },
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  document: { visibilityState: 'visible', body: { dataset: {} }, addEventListener() {}, baseURI: 'http://hub.test/' },
});
const { Api, ApiFailure } = await import('../../src/api.ts');
const { Store, splitInbox } = await import('../../src/store.ts');
const { treeKey } = await import('../../src/names.ts');
const { foldKey } = await import('../../src/tree.ts');
type Store = InstanceType<typeof Store>;
type Failure = InstanceType<typeof ApiFailure>;
type AnyEntry = import('../../src/types.ts').AnyEntry;
type Item = import('../../src/types.ts').Item;
type Project = import('../../src/types.ts').Project;
type Tree = import('../../src/types.ts').Tree;
type VaultTree = import('../../src/types.ts').VaultTree;
type Worktree = import('../../src/types.ts').Worktree;
type WorktreePage = import('../../src/types.ts').WorktreePage;

const AT = '2026-12-08T10:00:00Z';
const project = (id: string, more: Partial<Project> = {}): Project => ({ id, repo: `/ws/01-projects/${id}`, docs: `/ws/01-projects/${id}/openspec`, there: true, priority: 0, held: 0, ...more });
const worktree = (name: string, over: Partial<Worktree> = {}): Worktree => ({
  name, path: `/orca/${name}`, branch: name, head: 'abc1234', holder: { client: 'cx', terminal: 't1', gen: 1, since: AT }, openspec: [name],
  waits: 1, commented: 0, approved: 0, held: 0, unread: 0, unread_since: '', settled: false, ...over,
});
const item = (p: string, name: string, kind: Item['kind'] = 'markdown'): Item =>
  ({ project: p, worktree: name.slice(0, name.indexOf(':')), item: name, kind, state: 'needs_review', by: 'cx', base: '', at: AT, hash: 'h', comments: null });
const pageOf = (p: string, name: string): WorktreePage => ({
  project: p, worktree: worktree(name), items: [item(p, `${name}:openspec/changes/${name}/proposal.md`)], questions: [],
  notices: [{ id: 7, project: p, worktree: name, kind: 'done', agent: 'cx', text: 'The head is trained.', at: AT }],
});
const treeOf = (p: string, wt = ''): Tree => ({ project: p, ...(wt ? { worktree: wt } : {}), docs: `/ws/01-projects/${p}/openspec`, exists: true, truncated: false, files: [] });
const folder = (root: string, ...files: string[]): VaultTree =>
  ({ root, vault: '/ws/02-vault', exists: true, truncated: false, dirs: [], files: files.map((path) => ({ path, size: 10, modified_at: AT })) });
const missing = (what: string): Failure => new ApiFailure(404, 'not_found', `${what} is not there`);
const unreachable = (): Failure => new ApiFailure(0, 'unreachable', 'The hub did not answer.');

/** A fake hub: what it knows is set by the test, and every request is kept under the name of the store's read of it. */
class Hub extends Api {
  asked: string[] = [];
  listed: Project[] = [project('atlas')];
  entries: AnyEntry[] = [];
  list: Worktree[] = [worktree('add-head'), worktree('add-tail')];
  /** The worktrees' pages, by `<project>/<name>`; one that is not here is answered 404. */
  pages: Record<string, WorktreePage> = { 'atlas/add-head': pageOf('atlas', 'add-head'), 'atlas/add-tail': pageOf('atlas', 'add-tail') };
  /** The vault's folders, by their path; one that is not here is answered 404. */
  folders: Record<string, VaultTree> = {};
  /** What the next request of that name is refused with, once. */
  fails: Record<string, Failure> = {};
  /** While set, the answers to a worktree's page and to the vault wait for `release()`. */
  hold = false;
  private waiting: (() => void)[] = [];
  release(): void { this.hold = false; for (const go of this.waiting.splice(0)) go(); }
  constructor() { super('http://hub.test/'); }
  private async took(what: string, held = false): Promise<void> {
    this.asked.push(what);
    if (held && this.hold) await new Promise<void>((go) => { this.waiting.push(go); });
    const f = this.fails[what];
    if (f) { delete this.fails[what]; throw f; }
  }
  override async projects() { await this.took('projects'); return this.listed; }
  override async inbox() { await this.took('inbox'); return this.entries; }
  override async health() { await this.took('health'); return { ok: true, version: 'v1' }; }
  override async notify() { await this.took('notify'); return { away: false, since: '', channel: 'qq', ready: true, missing: '', last: null, failed: [], unsure: [] }; }
  override async items(p: string, kind?: string): Promise<Item[]> { await this.took(`items:${p}${kind ? `?kind=${kind}` : ''}`); return []; }
  override async worktrees(p: string) { await this.took(`worktrees:${p}`); return this.list; }
  override async worktree(p: string, name: string) {
    await this.took(`worktree:${p}/${name}`, true);
    const page = this.pages[`${p}/${name}`];
    if (!page) throw missing(`the worktree ${name}`);
    return page;
  }
  override async tree(p: string, wt = '') { await this.took(`tree:${p}/${wt}`); return treeOf(p, wt); }
  override async vaultTree(root: string) {
    await this.took(`vault:${root}`, true);
    const tree = this.folders[root];
    if (!tree) throw missing(root || 'the vault');
    return tree;
  }
  override async known(id: number) { await this.took(`known:${id}`); return {}; }
  override async forgetProject(id: string) { await this.took(`forget:${id}`); return null; }
}

/** A page loaded at an address on a fake hub, with what this browser keeps. */
const load = (hash = ''): { hub: Hub; store: Store } => { location.hash = hash; const hub = new Hub(); return { hub, store: new Store(hub) }; };
const until = async (ok: () => boolean, why: string) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok(), why);
};
/** Longer than the 80 ms the store gathers its reads for: what was asked for by then has gone out. */
const settled = () => new Promise((r) => setTimeout(r, 160));
/** One event of the stream, as the store hears it. */
const hear = (store: Store, type: string, data: unknown): void => (store as unknown as { react(t: string, d: unknown): void }).react(type, data);
/** Every read the store asks for from now on, each once, by name. */
const wants = (store: Store): { now(): string[] } => {
  const seen = new Set<string>(), want = store.want.bind(store);
  store.want = (...what) => { for (const w of what) seen.add(w); want(...what); };
  return { now: () => { const out = [...seen].sort(); seen.clear(); return out; } };
};

beforeEach(() => { kept.clear(); location.hash = ''; });

test('a project\'s worktrees are read for a project the hub has, and kept by project; the same answer read again draws nothing anew', async () => {
  const { hub, store } = load();
  await store.read('worktrees:atlas');
  assert.deepEqual([hub.asked, store.state.worktrees], [[], {}], 'before the projects are known nothing is asked');
  await store.read('projects');
  await store.read('worktrees:atlas');
  assert.deepEqual(store.state.worktrees, { atlas: [worktree('add-head'), worktree('add-tail')] });
  const had = store.state.worktrees;
  let drawn = 0;
  store.subscribe(() => { drawn++; });
  hub.list = [worktree('add-head'), worktree('add-tail')];      // the same answer, read anew
  await store.read('worktrees:atlas');
  assert.equal(store.state.worktrees, had);
  assert.equal(drawn, 0, 'no view is told');
  hub.list = [worktree('add-head', { holder: null, unread: 2, unread_since: AT })];      // its holder left, add-tail is gone
  await store.read('worktrees:atlas');
  assert.deepEqual(store.state.worktrees.atlas, hub.list);
  assert.equal(drawn, 1);
  await store.read('worktrees:kiln');
  assert.deepEqual(hub.asked, ['projects', 'worktrees:atlas', 'worktrees:atlas', 'worktrees:atlas'], 'a project the hub does not list is not asked for');
  assert.deepEqual(Object.keys(store.state.worktrees), ['atlas']);
  assert.equal(store.state.listsFailed, false);
});

test('a project unfolded in the side menu has its worktrees read with its merged docs, and then the tree of each worktree master unfolded', async () => {
  kept.set('hub-ui', JSON.stringify({ open: { atlas: true }, dirs: { [foldKey('atlas', 'add-tail')]: true } }));
  const { hub, store } = load();
  await store.read('projects');
  await until(() => hub.asked.includes('tree:atlas/add-tail'), 'the unfolded worktree\'s tree is read once the worktrees are known');
  await settled();
  assert.ok(hub.asked.indexOf('worktrees:atlas') < hub.asked.indexOf('tree:atlas/add-tail'), 'after the worktrees');
  assert.ok(hub.asked.includes('items:atlas') && hub.asked.includes('tree:atlas/'), 'with the project\'s items and its merged docs');
  assert.equal(hub.asked.includes('tree:atlas/add-head'), false, 'a worktree whose row stands folded keeps its tree unread');
  assert.deepEqual(Object.keys(store.state.trees).sort(), [treeKey('atlas', ''), treeKey('atlas', 'add-tail')]);
  assert.deepEqual(store.state.trees[treeKey('atlas', 'add-tail')], treeOf('atlas', 'add-tail'));
  assert.deepEqual(store.shownTrees().sort(), [treeKey('atlas', ''), treeKey('atlas', 'add-tail')]);
  // master unfolds the other worktree: its tree alone is read
  hub.asked.length = 0;
  store.toggleFolder('atlas', 'add-head', '', false);
  await until(() => hub.asked.includes('tree:atlas/add-head'), 'the tree of the worktree just unfolded');
  await settled();
  assert.deepEqual(hub.asked, ['tree:atlas/add-head']);
});

test('going to a worktree\'s page reads the page, the project\'s worktrees and items, and the trees the place shows', async () => {
  const { hub, store } = load();
  await store.read('projects');
  hub.asked.length = 0;
  store.go({ view: 'worktree', project: 'atlas', worktree: 'add-head' });
  await until(() => !!store.state.worktreePage, 'the page is read');
  await settled();
  assert.deepEqual([...new Set(hub.asked)].sort(), ['items:atlas', 'tree:atlas/', 'tree:atlas/add-head', 'worktree:atlas/add-head', 'worktrees:atlas']);
  assert.deepEqual(store.state.worktreePage, pageOf('atlas', 'add-head'));
  assert.deepEqual(store.state.worktrees.atlas?.map((w) => w.name), ['add-head', 'add-tail']);
});

test('the worktree\'s page shown is read and kept; a 404 says the worktree is gone, until it is there again', async () => {
  const { hub, store } = load('#/p/atlas/w/add-head');
  const read = () => store.read('worktree:atlas/add-head');
  await read();
  assert.deepEqual([hub.asked, store.state.worktreePage], [[], null], 'not asked before the hub is known to have the project');
  store.set({ projects: hub.listed, projectsListed: true });
  await read();
  assert.deepEqual(store.state.worktreePage, pageOf('atlas', 'add-head'));
  assert.equal(store.state.worktreeAbsent, '');
  const had = store.state.worktreePage;
  hub.pages['atlas/add-head'] = pageOf('atlas', 'add-head');      // the same answer, read anew
  await read();
  assert.equal(store.state.worktreePage, had, 'the same answer draws nothing anew');
  // the worktree is gone: the hub answers 404
  delete hub.pages['atlas/add-head'];
  await read();
  assert.deepEqual([store.state.worktreePage, store.state.worktreeAbsent], [null, 'atlas/add-head']);
  assert.deepEqual([store.state.notice, store.state.listsFailed], [null, false], 'said by the view alone');
  // the hub does not answer: what is held stands
  hub.fails['worktree:atlas/add-head'] = unreachable();
  await read();
  assert.deepEqual([store.state.worktreePage, store.state.worktreeAbsent], [null, 'atlas/add-head']);
  // it is there again
  hub.pages['atlas/add-head'] = pageOf('atlas', 'add-head');
  await read();
  assert.deepEqual([store.state.worktreePage, store.state.worktreeAbsent], [pageOf('atlas', 'add-head'), '']);
  // a refusal that is no 404 leaves the page as it is
  hub.fails['worktree:atlas/add-head'] = new ApiFailure(500, 'internal', 'the store is locked');
  await read();
  assert.deepEqual([store.state.worktreePage, store.state.worktreeAbsent], [pageOf('atlas', 'add-head'), '']);
  assert.deepEqual(hub.asked, Array(6).fill('worktree:atlas/add-head'));
});

test('a worktree\'s page is the one of the place shown: another worktree\'s answer, and one that comes after master went on, are not taken', async () => {
  const { hub, store } = load('#/p/atlas/w/add-head');
  store.set({ projects: hub.listed, projectsListed: true });
  await store.read('worktree:atlas/add-head');
  await store.read('worktree:atlas/add-tail');
  assert.equal(store.state.worktreePage?.worktree.name, 'add-head', 'the page of a worktree that is not shown is not taken');
  // master goes to another worktree while the first one's page is read again
  hub.hold = true;
  const late = store.read('worktree:atlas/add-head');
  store.go({ view: 'worktree', project: 'atlas', worktree: 'add-tail' });
  assert.equal(store.state.worktreePage, null, 'the page of the worktree left is let go at once');
  hub.release();
  await late;
  assert.equal(store.state.worktreePage, null, 'its late answer is not drawn over the new place');
  await until(() => store.state.worktreePage?.worktree.name === 'add-tail', 'the new place\'s page is read');
  assert.equal(store.state.worktreeAbsent, '');
});

test('each event of the stream is a sign to read again what it names, and nothing else', () => {
  const { hub, store } = load('#/p/atlas/w/add-head');
  store.set({ projects: [project('atlas'), project('kiln')], items: { atlas: [] }, worktrees: { atlas: hub.list } });
  const wanted = wants(store);
  const after = (type: string, data: unknown = {}): string[] => { hear(store, type, data); return wanted.now(); };
  const merged = `tree:${treeKey('atlas', '')}`, mine = `tree:${treeKey('atlas', 'add-head')}`, page = 'worktree:atlas/add-head';
  assert.deepEqual(after('inbox.changed'), ['inbox']);
  assert.deepEqual(after('questions.changed', { question: { project: 'atlas' } }), ['inbox', page]);
  assert.deepEqual(after('notices.changed', { project: 'atlas' }), ['inbox', page]);
  assert.deepEqual(after('away.changed'), ['notify']);
  assert.deepEqual(after('notify.changed'), ['notify']);
  assert.deepEqual(after('vault.changed'), [], 'the vault is not shown');
  assert.deepEqual(after('worktrees.changed', { project: 'atlas' }), [page, 'worktrees:atlas']);
  assert.deepEqual(after('items.changed', { project: 'atlas', item: 'add-head:openspec/changes/add-head/proposal.md' }), ['inbox', 'items:atlas', 'projects', merged, mine, page, 'worktrees:atlas'],
    'the project\'s items, its worktrees (they count what waits) and the trees shown of it');
  assert.deepEqual(after('items.changed', { project: 'kiln', item: 'glaze:openspec/changes/glaze/proposal.md' }), ['inbox', 'projects', page], 'a project that is neither shown nor read: its lists are left');
  assert.deepEqual(after('projects.changed'), ['inbox', 'items:atlas', 'projects', merged, mine, 'worktrees:atlas']);
  assert.deepEqual(after('goals.changed', { project: 'atlas' }), [], 'an event the page does not know');
  assert.equal(store.state.conn, 'connecting', 'none of them is the hub\'s hello');
});

test('worktrees.changed reads the worktrees of its project when they are held or the project is shown; a hello reads everything again', async () => {
  const { hub, store } = load();
  hub.listed = [project('atlas'), project('kiln')];
  await store.read('projects');
  hub.asked.length = 0;
  hear(store, 'worktrees.changed', { project: 'atlas' });
  hear(store, 'worktrees.changed', {});
  await settled();
  assert.deepEqual(hub.asked, [], 'a project neither shown nor read, and an event that names none: nothing is asked');
  await store.read('worktrees:atlas');
  hub.asked.length = 0;
  hub.list = [worktree('add-head', { holder: { client: 'cc', terminal: 't2', gen: 2, since: AT } })];
  hear(store, 'worktrees.changed', { project: 'atlas' });
  hear(store, 'worktrees.changed', { project: 'atlas' });
  hear(store, 'worktrees.changed', { project: 'kiln' });
  await until(() => store.state.worktrees.atlas?.[0]?.holder?.client === 'cc', 'the new holder is read');
  await settled();
  assert.deepEqual(hub.asked, ['worktrees:atlas'], 'events within the gathering time are one read; kiln, not held, is not asked');
  // a project shown is read though its worktrees are not held yet
  const wanted = wants(store);
  store.set({ route: { view: 'project', project: 'kiln' } });
  hear(store, 'worktrees.changed', { project: 'kiln' });
  assert.deepEqual(wanted.now(), ['worktrees:kiln']);
  store.set({ route: { view: 'inbox' }, items: { atlas: [] } });
  // the hub's hello: live, its version kept, and the lists, the place and every project held read again
  hear(store, 'hello', { version: 'v1' });
  assert.deepEqual([store.state.conn, store.state.version, store.state.updated], ['live', 'v1', false]);
  assert.deepEqual(wanted.now(), ['health', 'inbox', 'items:atlas', 'notify', 'projects', 'worktrees:atlas']);
  hear(store, 'hello', { version: 'v2' });
  assert.deepEqual([store.state.version, store.state.updated], ['v1', true], 'another version: the hub was updated under the page');
});

test('the vault\'s folder shown is read by its path from the vault\'s top, which this browser keeps; a refusal keeps the hub\'s words', async () => {
  kept.set('hub-ui-vault', '05-math');
  const { hub, store } = load('#/vault');
  hub.folders = { '05-math': folder('05-math', '05-math/notes.md'), '06-notes/sub': folder('06-notes/sub', '06-notes/sub/a.md'), '': folder('', 'README.md') };
  const shown = () => store.state.vault;                    // read anew at each look
  assert.deepEqual(store.state.vault, { root: '05-math', tree: null, failed: '' }, 'the folder kept is the one shown');
  await store.read('vault');
  assert.deepEqual(store.state.vault, { root: '05-math', tree: folder('05-math', '05-math/notes.md'), failed: '' });
  const had = store.state.vault;
  hub.folders['05-math'] = folder('05-math', '05-math/notes.md');      // the same answer, read anew
  await store.read('vault');
  assert.equal(store.state.vault, had, 'the same answer draws nothing anew');
  // the hub refuses: its words, and no tree
  delete hub.folders['05-math'];
  await store.read('vault');
  assert.deepEqual(store.state.vault, { root: '05-math', tree: null, failed: '05-math is not there' });
  // the hub does not answer: what is said stands
  hub.fails['vault:05-math'] = unreachable();
  await store.read('vault');
  assert.deepEqual(store.state.vault, { root: '05-math', tree: null, failed: '05-math is not there' });
  // the folder is there again: the same tree as before is drawn, since words stood in its place
  hub.folders['05-math'] = folder('05-math', '05-math/notes.md');
  await store.read('vault');
  assert.deepEqual(store.state.vault, { root: '05-math', tree: folder('05-math', '05-math/notes.md'), failed: '' });
  assert.deepEqual(hub.asked, Array(5).fill('vault:05-math'));

  // master names another folder: cleaned of its slashes, kept in this browser, and read
  store.setVaultRoot(' /06-notes/sub/ ');
  assert.deepEqual(store.state.vault, { root: '06-notes/sub', tree: null, failed: '' });
  assert.equal(kept.get('hub-ui-vault'), '06-notes/sub');
  await until(() => !!shown().tree, 'the folder named is read');
  assert.deepEqual(shown().tree, folder('06-notes/sub', '06-notes/sub/a.md'));
  // an answer for a folder master left meanwhile is not taken
  hub.hold = true;
  const late = store.read('vault');
  store.setVaultRoot('');
  hub.release();
  await late;
  assert.deepEqual(store.state.vault, { root: '', tree: null, failed: '' }, 'the folder left is not drawn under the new one');
  await until(() => !!shown().tree, 'the vault\'s top is read');
  assert.deepEqual(shown().tree, folder('', 'README.md'));
  assert.equal(load('#/vault').store.state.vault.root, '', 'the top is kept as any folder');
});

test('the vault is read when master comes to it and when the hub says it changed while it is shown, and at no other time', () => {
  const { store } = load();
  const wanted = wants(store);
  hear(store, 'vault.changed', {});
  assert.deepEqual([wanted.now(), store.state.vaultAt], [[], 0], 'not shown: not read');
  store.go({ view: 'vault' });
  assert.deepEqual([wanted.now(), store.state.vaultAt], [['vault'], 0], 'coming to it is no change of it');
  hear(store, 'vault.changed', {});
  assert.deepEqual([wanted.now(), store.state.vaultAt], [['vault'], 1], 'each change is counted, so an open file of it is read again');
  store.go({ view: 'vault', path: '05-math/notes.md' });
  assert.deepEqual(wanted.now(), ['vault'], 'a file of the vault: its tree is read too');
  hear(store, 'vault.changed', {});
  assert.deepEqual([wanted.now(), store.state.vaultAt], [['vault'], 2]);
  store.go({ view: 'inbox' });
  hear(store, 'vault.changed', {});
  assert.deepEqual([wanted.now(), store.state.vaultAt], [[], 2]);
});

test('a project the hub lists no more is forgotten: its items, its worktrees, its trees and its page; a place of it is left for the inbox', async () => {
  const { hub, store } = load('#/p/kiln/w/glaze');
  hub.listed = [project('atlas'), project('kiln'), project('kiln-2')];
  await store.read('projects');
  const trees = { [treeKey('atlas', '')]: treeOf('atlas'), [treeKey('kiln', '')]: treeOf('kiln'), [treeKey('kiln', 'glaze')]: treeOf('kiln', 'glaze'), [treeKey('kiln-2', '')]: treeOf('kiln-2') };
  store.set({
    items: { atlas: [], kiln: [], 'kiln-2': [] }, worktrees: { atlas: [worktree('add-head')], kiln: [worktree('glaze')], 'kiln-2': [] }, worktreePage: pageOf('kiln', 'glaze'),
    trees, treeFailed: { [treeKey('kiln', 'old')]: 'the worktree old is not there', [treeKey('atlas', 'add-head')]: 'the store is locked' },
  });
  hub.listed = [project('atlas'), project('kiln-2')];
  await store.read('projects');
  const s = store.state;
  assert.deepEqual(Object.keys(s.items), ['atlas', 'kiln-2']);
  assert.deepEqual(Object.keys(s.worktrees), ['atlas', 'kiln-2']);
  assert.deepEqual(Object.keys(s.trees), [treeKey('atlas', ''), treeKey('kiln-2', '')], 'a project whose name only starts alike keeps its tree');
  assert.deepEqual(s.treeFailed, { [treeKey('atlas', 'add-head')]: 'the store is locked' });
  assert.equal(s.worktreePage, null);
  assert.deepEqual(s.route, { view: 'inbox' });
  await settled();
  assert.deepEqual(hub.asked.filter((a) => a.includes('kiln/') || a.endsWith(':kiln')), [], 'nothing of the project is asked for after it went');
});

test('forgetting a project that is gone asks the hub, says so and reads the lists again; a refusal stands under its row in the hub\'s words', async () => {
  const { hub, store } = load();
  hub.listed = [project('atlas'), project('old', { there: false })];
  await store.read('projects');
  hub.asked.length = 0;
  hub.listed = [project('atlas')];
  assert.equal(await store.forgetProject('old'), true);
  assert.deepEqual(hub.asked, ['forget:old']);
  assert.deepEqual(store.state.notice, { tone: 'ok', text: 'old was forgotten.' });
  store.noticeAct();                                       // the notice is read: its timer goes with it
  await until(() => store.state.projects.length === 1 && hub.asked.includes('inbox'), 'the projects and the inbox are read again');
  // the hub refuses while the folder is there
  hub.fails['forget:atlas'] = new ApiFailure(409, 'conflict', 'atlas is still there: its folder is not gone');
  assert.equal(await store.forgetProject('atlas'), false);
  assert.equal(store.state.refused['forget:atlas'], 'atlas is still there: its folder is not gone');
  assert.deepEqual([store.state.busy, store.state.notice], [{}, null]);
  assert.deepEqual(store.state.projects.map((p) => p.id), ['atlas']);
  // the next try takes the words away
  assert.equal(await store.forgetProject('atlas'), true);
  assert.equal('forget:atlas' in store.state.refused, false);
  store.noticeAct();
});

test('"I know" on a notice goes to the hub; the inbox and the worktree\'s page shown are read again, also after a refusal', async () => {
  const { hub, store } = load('#/p/atlas/w/add-head');
  store.set({ projects: hub.listed, projectsListed: true });
  const wanted = wants(store);
  assert.equal(await store.iKnow(7), true);
  assert.deepEqual(hub.asked, ['known:7']);
  assert.deepEqual(wanted.now(), ['inbox', 'worktree:atlas/add-head']);
  assert.deepEqual(store.state.refused, {});
  hub.fails['known:9'] = missing('the notice 9');
  assert.equal(await store.iKnow(9), false);
  assert.equal(store.state.refused['known:9'], 'the notice 9 is not there');
  assert.deepEqual(wanted.now(), ['inbox', 'worktree:atlas/add-head']);
  assert.deepEqual(store.state.busy, {});
});

test('the inbox is cut into what the page draws and what it keeps beside it; an entry of a type the page does not know is passed over', async () => {
  const { inbox, notices } = splitInbox([
    { type: 'question', at: 'a', question: {} }, { type: 'notice', at: 'b', notice: {} }, { type: 'nonsense' }, null,
  ] as unknown as AnyEntry[]);
  assert.deepEqual(inbox.map((e) => e.type), ['question']);
  assert.deepEqual(notices.map((e) => e.type), ['notice']);

  const { hub, store } = load();
  const plan = item('atlas', 'add-head:openspec/changes/add-head/proposal.md'), code = item('atlas', 'add-tail:src/loss.py', 'code');
  const done = pageOf('atlas', 'add-head').notices[0]!;
  hub.entries = [
    { type: 'item', at: AT, item: plan }, { type: 'notice', at: AT, notice: done }, { type: 'item', at: AT, item: code },
    { type: 'permission', at: AT, permission: { id: 1, project: 'atlas' } }, { type: 'request', at: AT, request: { key: 'ABCD1234' } },
  ] as unknown as AnyEntry[];
  await store.read('projects');
  await store.read('inbox');
  const s = store.state;
  assert.deepEqual(s.inbox.map((e) => (e.type === 'item' ? e.item.item : e.type)), [plan.item, code.item]);
  assert.deepEqual(s.notices, [{ type: 'notice', at: AT, notice: done }], 'things done are kept beside the inbox');
  assert.deepEqual([s.listed, s.listsFailed, s.notice], [true, false, null]);
  assert.ok(hub.asked.includes('items:atlas?kind=code'), 'the code items of a project with code in the inbox are read, to leave out what was sent back');
  await until(() => 'atlas' in store.state.worktrees, 'and its worktrees: a code row opens VS Code on its worktree\'s folder');
});
