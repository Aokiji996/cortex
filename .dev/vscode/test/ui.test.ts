// The VS Code side as master meets it, with the `vscode` stand-in of test/vscode-stub.ts in place
// of VS Code, against the stand-in hub: the view, the pages, the keys, the decisions in front, the
// comment threads, the marks and the link. test/host runs the same in a real window.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { HubError } from '../src/hub/client.ts';
import { activate } from '../src/extension.ts';
import { flip, modeOf, openAs } from '../src/review/mode.ts';
import { blobHash } from '../src/review/text.ts';
import { parsePage } from '../src/review/page.ts';
import { NOT_HERE, ReviewPages } from '../src/ui/content.ts';
import { FakeHub, LOOKS_WITHIN_MS } from './fake-hub.ts';
import { A_W1, D_W1, makeRepo, type TestRepo } from './repo.ts';
import { extensionContext, stub, type StubThread } from './vscode-stub.ts';

const until = (what: () => boolean, timeout = 5000) => vi.waitFor(() => expect(what()).toBe(true), { timeout, interval: 25 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KEY = { key: true };
/** Past the 150 ms of a held key and within a second: the same key again is watched for a repeat, then acts. */
const GAP = 720;

describe('the pages of the review', () => {
  it('are named by project, worktree, side and the file path', () => {
    expect(parsePage('/src/a.ts', 'project=p1&worktree=w1&side=now')).toEqual({ project: 'p1', worktree: 'w1', rel: 'src/a.ts', side: 'now' });
    expect(parsePage('/a.ts', 'project=p1&worktree=add-head.2&side=base')?.worktree).toBe('add-head.2');
    for (const [p, q] of [
      ['/src/a.ts', 'project=p1&worktree=w1&side=head'],
      ['/../a.ts', 'project=p1&worktree=w1&side=now'],
      ['/src//a.ts', 'project=p1&worktree=w1&side=now'],
      ['/a.ts', 'project=P!&worktree=w1&side=now'],
      ['/a.ts', 'project=p1&worktree=../x&side=now'],
      ['/a.ts', 'project=p1&worktree=.&side=now'],
      ['a.ts', 'project=p1&worktree=w1&side=now'],
      ['/', 'project=p1&worktree=w1&side=now'],
    ])
      expect(parsePage(p, q), `${p}?${q}`).toBeUndefined();
  });
});

describe('how a code file is shown (h)', () => {
  it('is the diff unless master chose the file now, and a file never approved is shown now', () => {
    expect([undefined, 'diff', 'x', 3].map(modeOf)).toEqual(['diff', 'diff', 'diff', 'diff']);
    expect(modeOf('now')).toBe('now');
    expect(flip('diff')).toBe('now');
    expect(flip('now')).toBe('diff');
    expect(openAs('diff', 'approved')).toBe('diff');
    expect(openAs('diff', 'baseline')).toBe('diff');
    expect(openAs('now', 'baseline')).toBe('now');
    expect(openAs('diff', 'new')).toBe('now');
  });

  it('has h and Alt+H in package.json with the other keys\' guard, and the title bar\'s button', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const keys = pkg.contributes.keybindings as Array<{ command: string; key: string; args: unknown; when: string }>;
    const guard = keys.find((k) => k.key === 'a')!.when;
    for (const key of ['h', 'alt+h']) expect(keys.find((k) => k.key === key)).toEqual({ command: 'hubReview.switchMode', key, args: { key: true }, when: guard });
    const ids = (pkg.contributes.commands as Array<{ command: string }>).map((c) => c.command);
    for (const id of ['hubReview.switchMode', 'hubReview.showNow', 'hubReview.showDiff']) expect(ids).toContain(id);
    const title = pkg.contributes.menus['editor/title'] as Array<{ command: string; when: string }>;
    expect(title.find((m) => m.command === 'hubReview.showNow')!.when).toMatch(/inFrontHasDiff && hubReview\.showsDiff$/);
    expect(title.find((m) => m.command === 'hubReview.showDiff')!.when).toMatch(/inFrontHasDiff && !hubReview\.showsDiff$/);
  });
});

describe('the pages while the hub has not answered yet', () => {
  it('wait for the first reading of the lists once, not on every read', async () => {
    const never = new Promise<void>(() => {});
    const pages = new ReviewPages(
      { loaded: never, find: () => undefined, read: async () => ({ bytes: Buffer.alloc(0), hash: '' }), base: async () => ({ bytes: Buffer.alloc(0), hash: '', from: 'approved' as const }), diff: async () => '', noteShown() {}, forget() {} },
      300,
    );
    const uri = vscode.Uri.from({ scheme: 'hub-review', path: '/src/a.ts', query: 'project=p1&worktree=w1&side=now' });
    const timed = async (read: () => Promise<unknown>) => {
      const t = Date.now();
      await read();
      return Date.now() - t;
    };
    // pages VS Code restores at once share the one wait
    const first = await Promise.all([timed(() => pages.readFile(uri)), timed(() => pages.stat(uri))]);
    for (const ms of first) expect(ms).toBeGreaterThanOrEqual(250);
    const again = [await timed(() => pages.readFile(uri)), await timed(() => pages.stat(uri)), await timed(() => pages.readFile(uri))];
    for (const ms of again) expect(ms).toBeLessThan(100);
    expect(Buffer.from(await pages.readFile(uri)).toString('utf8')).toContain(NOT_HERE);
  });
});

describe("VS Code's side against the stand-in hub", () => {
  let hub: FakeHub;
  let repo: TestRepo;
  let project = '';
  let n = 0;
  let ctx: ReturnType<typeof extensionContext>;
  let api: ReturnType<typeof activate>;
  const onW1 = (rel: string) => fs.readFileSync(path.join(repo.w1, rel));
  const now = (rel: string) => vscode.Uri.from({ scheme: 'hub-review', path: '/' + rel, query: `project=${project}&worktree=w1&side=now` });
  const run = (id: string, ...args: unknown[]) => vscode.commands.executeCommand(id, ...args);
  const item = (rel: string) => api.model.find(rel);
  const roots = () => api.tree.getChildren();
  const files = () => roots().flatMap((n) => (n.type === 'folder' ? api.tree.getChildren(n) : [n]));

  beforeAll(async () => {
    hub = new FakeHub();
    await hub.start();
  });
  afterAll(async () => {
    await hub?.stop();
  });
  beforeEach(async () => {
    repo = makeRepo();
    project = `u${++n}`;
    hub.addProject(project, repo.dir);
    hub.take(project, 'w1', 'cc');
    hub.take(project, 'w2', 'cx');
    hub.mark(project, 'w1:src/a.ts');
    hub.mark(project, 'w1:src/d.ts');
    hub.mark(project, 'w2:src/n.ts');
    stub.reset();
    stub.workspaceFolders = [{ uri: vscode.Uri.file(repo.w1) as never, name: 'w1', index: 0 }];
    stub.config.set('hubReview.url', hub.url);
    ctx = extensionContext();
    api = activate(ctx as never);
    await until(() => api.model.connection === 'connected' && api.model.items.length === 2);
  });
  afterEach(() => {
    for (const d of ctx?.subscriptions ?? []) d.dispose();
    repo?.remove();
  });

  it("shows the worktree's changed files in their folders, with their state, and the worktree's own line", () => {
    const view = stub.treeViews.get('hubReview.files');
    expect(view.title).toBe('w1: code review');
    expect(view.description).toBe('2 to review');
    expect(view.badge).toMatchObject({ value: 2 });
    expect(view.message).toMatch(/^Held by cc \(Claude Code\) since .+ · nothing you sent is unread · not settled\.$/);
    expect(stub.contexts.get('hubReview.active')).toBe(true);
    expect(stub.contexts.get('hubReview.connected')).toBe(true);
    const [src] = roots();
    expect(api.tree.getTreeItem(src)).toMatchObject({ label: 'src', description: '2 to review', contextValue: 'folder-waiting', collapsibleState: vscode.TreeItemCollapsibleState.Expanded });
    const rows = files().map((n) => api.tree.getTreeItem(n));
    expect(rows.map((r) => r.label)).toEqual(['a.ts', 'd.ts']);
    expect(rows[0]).toMatchObject({ description: 'not checked', contextValue: 'item-needs_review', command: { command: 'hubReview.openItem', arguments: ['src/a.ts'] } });
    expect(rows[1].description).toBe('new · not checked');
    expect((rows[0].iconPath as vscode.ThemeIcon).id).toBe('circle-large-filled');
    expect(api.tree.getParent(files()[0])).toMatchObject({ type: 'folder', top: 'src' });
  });

  it('hides the entire worktree count from Send until both commented files are back in review', async () => {
    const add = async (rel: string) => {
      repo.write(rel, 'export const value = 5;\n', repo.w1);
      hub.mark(project, `w1:${rel}`);
      await until(() => item(rel)?.state === 'needs_review');
    };
    for (const rel of ['lib/e.ts', 'lib/f.ts', 'lib/g.ts']) await add(rel);
    const view = stub.treeViews.get('hubReview.files');
    const folder = (name: string) => api.tree.getTreeItem(roots().find((n) => n.type === 'folder' && n.label === name)!);
    const decoration = (rel: string) => stub.decorations[0].provideFileDecoration(vscode.Uri.file(path.join(repo.w1, rel)));
    const picker = async () => {
      let offered: vscode.QuickPickItem[] = [];
      api.prompts.pick = async (rows) => {
        offered = rows;
        return undefined;
      };
      await run('hubReview.open');
      return offered.filter((r) => r.description?.startsWith(`${project} · `)).map((r) => r.description);
    };
    expect(view.description).toBe('5 to review');
    expect(view.badge).toEqual({ value: 5, tooltip: '5 files to review' });
    expect(folder('lib').description).toBe('3 to review');
    expect(decoration('lib')).toMatchObject({ badge: '3' });
    expect(await picker()).toEqual([`${project} · 5 to review · held by cc`, `${project} · 1 to review · held by cx`]);

    api.prompts.words = async () => 'please change this';
    await run('hubReview.commentItem', 'src/a.ts');
    await run('hubReview.commentItem', 'src/d.ts');
    expect(view.description).toBe('5 to review · 2 comments not sent');
    expect(view.badge?.value).toBe(5);

    // Hold a list from before the Send and return it after the Send has changed the view.
    const client = api.model.client();
    const beforeSend = await client.items(project, 'w1');
    await api.model.refresh();
    let finishRead!: (items: typeof beforeSend) => void;
    const delayed = new Promise<typeof beforeSend>((resolve) => {
      finishRead = resolve;
    });
    vi.spyOn(client, 'items').mockReturnValueOnce(delayed);
    const reading = api.model.refresh();
    await run('hubReview.sendFeedback');
    expect(item('src/a.ts')?.state).toBe('commented');
    expect(item('src/d.ts')?.state).toBe('commented');
    expect(view.description).toBe('sent back · with the agent');
    expect(view.badge).toBeUndefined();
    const whileRefreshing: Array<{ description: string | undefined; badge: unknown }> = [];
    const watch = api.model.onChange(() => whileRefreshing.push({ description: view.description, badge: view.badge }));
    finishRead(beforeSend);
    await reading;
    watch.dispose();
    expect(whileRefreshing).not.toHaveLength(0);
    for (const shown of whileRefreshing) expect(shown).toEqual({ description: 'sent back · with the agent', badge: undefined });

    expect(folder('lib')).toMatchObject({ description: '', contextValue: 'folder-waiting', tooltip: 'lib/' });
    expect(folder('src')).toMatchObject({ description: 'sent back', iconPath: { id: 'arrow-left' } });
    expect(decoration('lib')).toBeUndefined();
    expect(decoration('src')).toMatchObject({ badge: '←' });
    expect(decoration('lib/e.ts')).toMatchObject({ badge: '●' });
    expect(decoration('src/a.ts')).toMatchObject({ badge: '←' });
    expect(files()).toHaveLength(5);
    expect(stub.contexts.get('hubReview.waiting')).toBe(true);
    expect(await picker()).toEqual([`${project} · sent back, with the agent · held by cc`, `${project} · 1 to review · held by cx`]);

    await run('hubReview.openItem', 'lib/e.ts');
    await run('hubReview.next');
    expect(api.fileInFront()).toBe('lib/f.ts');
    await run('hubReview.previous');
    expect(api.fileInFront()).toBe('lib/e.ts');
    await run('hubReview.commentItem', 'lib/g.ts');
    expect(view.description).toBe('sent back · with the agent · 1 comment not sent');

    hub.mark(project, 'w1:src/a.ts');
    await until(() => item('src/a.ts')?.state === 'needs_review');
    await add('lib/h.ts');
    expect(item('src/d.ts')?.state).toBe('commented');
    expect(view.description).toBe('sent back · with the agent · 1 comment not sent');
    expect(view.badge).toBeUndefined();
    expect(folder('src').description).toBe('');
    expect(folder('lib').description).toBe('');
    expect(await picker()).toEqual([`${project} · sent back, with the agent · held by cc`, `${project} · 1 to review · held by cx`]);

    hub.mark(project, 'w1:src/d.ts');
    await until(() => item('src/d.ts')?.state === 'needs_review');
    expect(view.description).toBe('6 to review · 1 comment not sent');
    expect(view.badge?.value).toBe(6);
    expect(folder('src').description).toBe('2 to review');
    expect(folder('lib').description).toBe('4 to review');
    expect(decoration('lib')).toMatchObject({ badge: '4' });
    expect(await picker()).toEqual([`${project} · 6 to review · held by cc`, `${project} · 1 to review · held by cx`]);
  });

  it('opens a file never approved alone and whole, and binds a decision to what the page showed', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    const tab = stub.activeTab!.input as vscode.TabInputText;
    expect(tab).toBeInstanceOf(vscode.TabInputText);
    expect(tab.uri.toString()).toBe(now('src/d.ts').toString());
    expect(stub.docs[0].getText()).toBe(D_W1);
    expect(api.fileInFront()).toBe('src/d.ts');
    expect(stub.contexts.get('hubReview.inFront')).toBe(true);
    expect(api.model.hashFor('src/d.ts')).toBe(blobHash(onW1('src/d.ts')));
    // the pages take no writing
    expect(() => stub.fileSystems.get('hub-review').writeFile(now('src/d.ts'), Buffer.from('x'))).toThrow(/read-only/);
  });

  it('approves the file in front by its key, brings the next, and the same key again at once does nothing', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    // a key held, or pressed twice within 150 ms: one decision
    await Promise.all([run('hubReview.approveInFront', KEY), run('hubReview.approveInFront', KEY)]);
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', base: blobHash(onW1('src/d.ts')) });
    expect(api.fileInFront()).toBe('src/a.ts');
    expect(item('src/a.ts')!.state).toBe('needs_review');
    expect(stub.said('status')).toContain('Cortex Review: a followed the key before too quickly: press a again.');
    await sleep(GAP);
    await run('hubReview.approveInFront', KEY);
    expect(item('src/a.ts')!.state).toBe('approved');
    expect(stub.said('info').at(-1)).toMatch(/No other file of .* waits for your review/);
    // an approved file opens beside what was approved
    await run('hubReview.openItem', 'src/d.ts');
    const diff = stub.executed.filter((x) => x.id === 'vscode.diff').at(-1)!;
    expect(diff.args[2]).toBe('d.ts (approved ↔ now)');
    expect((diff.args[0] as vscode.Uri).query).toContain('side=base');
    expect(await stub.read(diff.args[0] as vscode.Uri)).toBe(D_W1);
    const marks = stub.decorations[0];
    expect(marks.provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'src/d.ts')))).toMatchObject({ badge: '✓', propagate: false });
  });

  it('refuses a decision on a file rewritten since its page was read, and decides on it once read again', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const shown = api.model.hashFor('src/a.ts');
    repo.write('src/a.ts', A_W1 + '// one more line\n', repo.w1);
    await run('hubReview.approveInFront');
    expect(item('src/a.ts')!.state).toBe('needs_review');
    expect(stub.said('warning').at(-1)).toBe('src/a.ts changed since it was shown: look at it again. Nothing was decided.');
    expect(api.model.find('src/a.ts')!.hash).toBe(blobHash(onW1('src/a.ts')));
    expect(api.model.hashFor('src/a.ts')).toBe(shown); // what the page shows has not changed yet
    await stub.open(now('src/a.ts')); // VS Code reads the page again
    expect(stub.docs.find((d) => d.uri.toString() === now('src/a.ts').toString())!.getText()).toContain('one more line');
    await run('hubReview.approveInFront');
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', base: blobHash(onW1('src/a.ts')) });
  });

  it('rejects the file in front once, however often it is pressed, not sent and with no question, until the Send', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    await run('hubReview.rejectInFront', KEY);
    // kept in the window: the hub has nothing, the file leaves what waits
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    expect(api.model.unsentOf()).toMatchObject([{ rel: 'src/a.ts', kind: 'reject', text: '' }]);
    const row = () => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/a.ts')!);
    expect(row().description).toBe('rejected · not sent');
    expect((row().iconPath as vscode.ThemeIcon).id).toBe('arrow-left');
    expect(stub.treeViews.get('hubReview.files').description).toBe('1 to review · 1 reject not sent');
    expect(stub.decorations[0].provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'src/a.ts')))).toMatchObject({ badge: '←', propagate: false });
    await run('hubReview.reject', 'src/a.ts'); // from its row
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/a.ts is already rejected, not sent.');
    expect(api.model.unsentOf()).toHaveLength(1);
    // the next waiting file came after the reject; no question was asked
    expect(api.fileInFront()).toBe('src/d.ts');
    expect(stub.dialogs).toEqual([]);
    // its thread on the first line: Rejected · not sent, with Remove and no Edit
    await until(() => api.threads.shown().some((t) => t.rel === 'src/a.ts'));
    const thread = api.threads.shown().find((t) => t.rel === 'src/a.ts')!.thread;
    expect(thread.range).toMatchObject({ start: { line: 0 } });
    expect(thread.comments[0]).toMatchObject({ label: 'Rejected · not sent', contextValue: 'unsent-reject' });
    // the Send carries it
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 1 comment on 1 file (1 reject). Its holder, cc, is told once.`);
    expect(item('src/a.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'rejected' }] });
    // sent: its thread is gone; the row still says where the file stands
    await until(() => !api.threads.shown().some((t) => t.rel === 'src/a.ts'));
    expect((thread as unknown as StubThread).disposed).toBe(true);
    expect(row().description).toBe('rejected');
    expect((row().iconPath as vscode.ThemeIcon).id).toBe('arrow-left');
    expect(stub.treeViews.get('hubReview.files').description).toBe('sent back · with the agent');
    expect(stub.treeViews.get('hubReview.files').badge).toBeUndefined();
  });

  it('steps through the files that wait with j and k', async () => {
    // the same key twice at once (a held j): it moves once
    await Promise.all([run('hubReview.next', KEY), run('hubReview.next', KEY)]);
    expect(api.fileInFront()).toBe('src/a.ts');
    await sleep(GAP);
    await run('hubReview.next', KEY);
    expect(api.fileInFront()).toBe('src/d.ts');
    await run('hubReview.previous', KEY);
    expect(api.fileInFront()).toBe('src/a.ts');
    expect(stub.treeViews.get('hubReview.files').revealed.length).toBeGreaterThan(0);
  });

  it('brings the next file at the key, before the hub answers; a refusal names the file, leaves the next in front, and k goes back', async () => {
    repo.write('lib/e.ts', 'export const e = 5;\n', repo.w1);
    hub.mark(project, 'w1:lib/e.ts');
    await until(() => !!item('lib/e.ts'));
    hub.delays.set(`POST /v1/projects/${project}/approve`, 300);
    await run('hubReview.openItem', 'src/d.ts');
    const going = run('hubReview.approveInFront', KEY);
    await until(() => api.fileInFront() === 'lib/e.ts' || api.fileInFront() === 'src/a.ts', 250);
    expect(item('src/d.ts')!.state).toBe('needs_review'); // the hub has not answered yet
    await going;
    expect(item('src/d.ts')!.state).toBe('approved');
    // a refusal: the file changed under its page; the next file stays in front, and k goes back to it
    await run('hubReview.openItem', 'src/a.ts');
    repo.write('src/a.ts', A_W1 + '// changed under the page\n', repo.w1);
    await sleep(GAP);
    await run('hubReview.approveInFront', KEY);
    expect(item('src/a.ts')!.state).toBe('needs_review');
    expect(stub.said('warning').at(-1)).toBe('src/a.ts: changed since it was shown: nothing was approved. Press k to go back to it.');
    expect(api.fileInFront()).toBe('lib/e.ts');
    await run('hubReview.previous', KEY);
    expect(api.fileInFront()).toBe('src/a.ts');
  });

  it('counts two quick a presses as two approvals, and two within 150 ms as one', async () => {
    for (const name of ['lib/e.ts', 'lib/f.ts']) {
      repo.write(name, `export const ${name[4]} = 5;\n`, repo.w1);
      hub.mark(project, `w1:${name}`);
    }
    await until(() => !!item('lib/e.ts') && !!item('lib/f.ts'));
    const approved = async () => (await api.model.client().items(project, 'w1')).filter((i) => i.state === 'approved').length;
    await run('hubReview.openItem', 'lib/e.ts');
    await Promise.all([run('hubReview.approveInFront', KEY), sleep(200).then(() => run('hubReview.approveInFront', KEY))]);
    expect(await approved()).toBe(2);
    expect([item('lib/e.ts')!.state, item('lib/f.ts')!.state]).toEqual(['approved', 'approved']);
    expect(api.fileInFront()).toBe('src/a.ts');
    await sleep(1100);
    await Promise.all([run('hubReview.approveInFront', KEY), sleep(60).then(() => run('hubReview.approveInFront', KEY))]);
    expect(await approved()).toBe(3);
    expect(item('src/d.ts')!.state).toBe('needs_review');
  });

  it('names the keys in the status bar while a page of the review is in front, h by what it brings, and opens Keyboard Shortcuts on them', async () => {
    const keys = () => stub.statusItems.get('hubReview.keys');
    expect(keys().visible).toBe(false);
    await run('hubReview.openItem', 'src/d.ts'); // never approved: no diff, no h
    expect(keys()).toMatchObject({ visible: true, text: '$(keyboard) a approve · r reject · j next · k previous · s send' });
    expect(keys().command).toEqual({ command: 'workbench.action.openGlobalKeybindings', title: 'Keyboard Shortcuts', arguments: ['@ext:cortex.hub-review'] });
    expect(keys().tooltip).toMatch(/Alt\+A, Alt\+R/);
    expect(stub.contexts.get('hubReview.reviewKeys')).toBe(true);
    await api.model.approve('src/d.ts');
    await until(() => !!item('src/d.ts')?.base);
    await run('hubReview.openItem', 'src/d.ts');
    expect(keys().text).toBe('$(keyboard) a approve · r reject · j next · k previous · h file now · s send');
    await run('hubReview.switchMode', KEY);
    expect(keys().text).toBe('$(keyboard) a approve · r reject · j next · k previous · h the diff · s send');
    // a file of master's own in front: no keys, and the item hides
    stub.front(new vscode.TabInputText(vscode.Uri.file(path.join(repo.w1, 'README.md'))));
    expect(keys().visible).toBe(false);
    expect(stub.contexts.get('hubReview.reviewKeys')).toBe(false);
  });

  it('brings the next file without the keyboard when master wrote in a comment box just before the key, and the status bar offers to put it there', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    stub.type(vscode.Uri.from({ scheme: 'comment', path: '/commentinput-1.md' }), 'w');
    await sleep(500);
    await run('hubReview.approveInFront', KEY);
    expect(api.fileInFront()).toBe('src/a.ts');
    expect(stub.shown.at(-1)).toMatchObject({ uri: { path: '/src/a.ts' }, options: { preserveFocus: true } });
    const keys = () => stub.statusItems.get('hubReview.keys');
    expect(keys().text).toBe('$(keyboard) src/a.ts is in front without the keyboard: click here to review it');
    expect(keys().command).toMatchObject({ command: 'hubReview.focusInFront' });
    await run('hubReview.focusInFront');
    expect(stub.executed.some((x) => x.id === 'workbench.action.focusActiveEditorGroup')).toBe(true);
    expect(keys().text).toBe('$(keyboard) a approve · r reject · j next · k previous · h file now · s send');
    // with nothing written since, the next file takes the keyboard
    await sleep(1100);
    await run('hubReview.openItem', 'src/a.ts');
    await run('hubReview.rejectInFront', KEY);
    expect(stub.shown.filter((x) => x.uri.path === '/src/a.ts' || x.uri.path === '/src/d.ts').at(-1)?.options?.preserveFocus).toBeUndefined();
  });

  it('keeps a comment not sent on its passage after an agent adds lines above it', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(2, 0, 2, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'why two?' });
    expect(api.model.unsentOf()[0].anchor).toMatchObject({ lines: [3, 3], quote: '  const two = 2;', prefix: 't function a() { const one = 1; ', suffix: ' return one + two; } ' });
    await until(() => api.threads.shown()[0]?.thread.label === '1 not sent');
    expect(api.threads.shown()[0].thread.range).toMatchObject({ start: { line: 2 } });
    repo.write('src/a.ts', `${'// a line above\n'.repeat(40)}${A_W1}`, repo.w1);
    await until(() => api.threads.shown()[0]?.thread.range?.start.line === 42, LOOKS_WITHIN_MS + 3000);
    expect(api.threads.shown()[0].thread.label).toBe('1 not sent');
  });

  it('shows master no comment that was sent: its thread and its row count go at the Send, and the hub keeps it for the holder', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const row = () => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/a.ts')!);
    const view = stub.treeViews.get('hubReview.files');
    const drawn = () => stub.threads.filter((t) => !t.disposed);
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(2, 0, 2, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'why two?' });
    api.prompts.words = async () => 'split this file';
    await run('hubReview.commentItem', 'src/a.ts');
    await until(() => api.threads.size === 2);
    expect(row().description).toBe('not checked · 2 not sent');
    expect(view.description).toBe('2 to review · 2 comments not sent');
    await run('hubReview.sendFeedback');
    // what is not the comment stays: the notice of the Send, the file's state and its mark
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 2 comments on 1 file. Its holder, cc, is told once.`);
    expect((row().iconPath as vscode.ThemeIcon).id).toBe('arrow-left');
    expect(row().tooltip).toContain('Back with the agent');
    expect(stub.decorations[0].provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'src/a.ts')))).toMatchObject({ badge: '←' });
    // the hub keeps both for the worktree's holder: they were sent, not deleted
    expect(item('src/a.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'why two?', anchor: { lines: [3, 3] } }, { text: 'split this file' }] });
    // master is shown neither: no thread beside the lines, no count on the row or in the view
    await until(() => api.threads.size === 0);
    expect(drawn()).toEqual([]);
    expect(row().description).toBe('');
    expect(`${row().description}\n${row().tooltip}`).not.toMatch(/\d comments?\b|not sent|why two\?|split this file/);
    expect(view.description).toBe('sent back · with the agent');
    expect(api.model.unsentCount()).toEqual({ comments: 0, rejects: 0, files: 0, approvals: 0 });
    // a comment written after it on the same passage stands alone in its thread: the sent one does not come back beside it
    const again = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(2, 0, 2, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: again, text: 'and three' });
    await until(() => api.threads.size === 1);
    const [shown] = api.threads.shown();
    expect(shown.thread.label).toBe('1 not sent');
    expect(shown.thread.comments.map((c) => [(c.body as vscode.MarkdownString).value, c.label, c.contextValue])).toEqual([['and three', 'not sent', 'unsent']]);
    expect(row().description).toBe('1 not sent');
    expect(item('src/a.ts')!.comments.map((c) => c.text)).toEqual(['why two?', 'split this file']);
    // the list read again (as a reloaded window reads it) draws none of what the hub holds
    await api.model.refresh();
    await api.threads.render();
    expect(item('src/a.ts')!.comments).toHaveLength(2);
    expect(drawn().flatMap((t) => t.comments.map((c) => (c.body as vscode.MarkdownString).value))).toEqual(['and three']);
    // a comment the page sent on a file of this worktree is drawn as little
    await api.model.client().send(project, 'w1', [{ item: 'w1:src/d.ts', hash: blobHash(onW1('src/d.ts')), comments: [{ anchor: { lines: [1, 1] }, text: 'from the page' }] }]);
    await until(() => item('src/d.ts')?.state === 'commented');
    await api.threads.render();
    expect(item('src/d.ts')!.comments).toMatchObject([{ text: 'from the page' }]);
    expect(api.threads.shown().map((t) => t.rel)).toEqual(['src/a.ts']);
    expect(api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/d.ts')!).description).toBe('new');
  });

  it('opens the preview of a Markdown file beside its page, keeps the keys in the page, and closes it at a file that is no Markdown', async () => {
    repo.write('NOTES.md', '# Notes\n', repo.w1);
    hub.mark(project, 'w1:NOTES.md');
    await until(() => !!item('NOTES.md'));
    await run('hubReview.openItem', 'NOTES.md');
    await until(() => stub.sideGroups[0]?.tabs.length === 1);
    const preview = stub.sideGroups[0].tabs[0].input as vscode.TabInputCustom;
    expect([preview.viewType, preview.uri.fsPath]).toEqual(['vscode.markdown.preview.editor', path.join(repo.w1, 'NOTES.md')]);
    expect(stub.executed.find((x) => x.id === '_workbench.openWith')!.args[2]).toEqual([vscode.ViewColumn.Beside, { activation: 3, preserveFocus: true, pinned: false }]);
    expect(stub.contexts.get('hubReview.reviewKeys')).toBe(true);
    expect(api.fileInFront()).toBe('NOTES.md');
    expect((stub.activeTab!.input as vscode.TabInputText).uri.scheme).toBe('hub-review');
    // a: approves the Markdown file, and the next file (no Markdown) closes the preview and its column
    await run('hubReview.approveInFront', KEY);
    expect(item('NOTES.md')!.state).toBe('approved');
    await until(() => stub.sideGroups.length === 0);
    // the setting turns it off
    stub.setConfig('hubReview.markdownPreview', false);
    await run('hubReview.openItem', 'NOTES.md');
    await sleep(100);
    expect(stub.sideGroups).toHaveLength(0);
  });

  it('switches the file in front between its diff and the file now with h, keeps the choice for every window, and says a file that is new has none', async () => {
    const side = () => {
      const input = stub.activeTab!.input;
      return input instanceof vscode.TabInputTextDiff ? 'diff' : parsePage((input as vscode.TabInputText).uri.path, (input as vscode.TabInputText).uri.query)!.side;
    };
    await api.model.approve('src/a.ts');
    await until(() => !!item('src/a.ts')?.base);
    expect(api.mode()).toBe('diff');
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(true);
    await run('hubReview.openItem', 'src/a.ts');
    expect(side()).toBe('diff');
    expect(stub.contexts.get('hubReview.inFrontHasDiff')).toBe(true);
    // h: the file as it is now, read-only, in place of the diff; the same key again at once does nothing
    await Promise.all([run('hubReview.switchMode', KEY), run('hubReview.switchMode', KEY)]);
    expect(side()).toBe('now');
    expect(stub.tabs).toHaveLength(1);
    expect(api.mode()).toBe('now');
    expect(ctx.globalKept.get('hubReview.codeMode')).toBe('now');
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(false);
    expect(stub.said('status').at(-1)).toMatch(/src\/a\.ts: the file as it is now/);
    expect(api.fileInFront()).toBe('src/a.ts');
    expect(() => stub.fileSystems.get('hub-review').writeFile(now('src/a.ts'), Buffer.from('x'))).toThrow(/read-only/);
    await sleep(GAP);
    await run('hubReview.switchMode', { key: true }); // Alt+H is the same command
    expect(side()).toBe('diff');
    expect(stub.tabs).toHaveLength(1);
    // the title bar's buttons
    await run('hubReview.showNow');
    expect(side()).toBe('now');
    await run('hubReview.showDiff');
    expect(side()).toBe('diff');
    await run('hubReview.showNow');
    // a file that is new has no diff: h says so and changes nothing
    await run('hubReview.openItem', 'src/d.ts');
    expect(side()).toBe('now');
    expect(stub.contexts.get('hubReview.inFrontHasDiff')).toBe(false);
    const tabs = stub.tabs.length;
    await sleep(GAP);
    await run('hubReview.switchMode', KEY);
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/d.ts is new: there is only the file as it is now.');
    expect(api.mode()).toBe('now');
    expect(side()).toBe('now');
    expect(stub.tabs).toHaveLength(tabs);
    // every file opened after it is shown as chosen
    await run('hubReview.openItem', 'src/a.ts');
    expect(side()).toBe('now');
    // the window opened again keeps the choice
    for (const d of ctx.subscriptions) d.dispose();
    stub.closeAll();
    ctx = extensionContext(ctx.workspaceKept, ctx.globalKept);
    api = activate(ctx as never);
    await until(() => api.model.connection === 'connected' && api.model.items.length === 2);
    expect(api.mode()).toBe('now');
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(false);
    await run('hubReview.openItem', 'src/a.ts');
    expect(side()).toBe('now');
    // and so does a window of the same VS Code on another worktree, with storage of its own
    for (const d of ctx.subscriptions) d.dispose();
    stub.closeAll();
    ctx = extensionContext(new Map(), ctx.globalKept);
    api = activate(ctx as never);
    await until(() => api.model.connection === 'connected' && api.model.items.length === 2);
    expect(api.mode()).toBe('now');
    await run('hubReview.openItem', 'src/a.ts');
    expect(side()).toBe('now');
  });

  it('h flips what is in front, not only the choice: a file now that gained a base shows its diff on the first h', async () => {
    const side = () => {
      const input = stub.activeTab!.input;
      return input instanceof vscode.TabInputTextDiff ? 'diff' : parsePage((input as vscode.TabInputText).uri.path, (input as vscode.TabInputText).uri.query)!.side;
    };
    expect(api.mode()).toBe('diff');
    // new: opened as it is now, whatever the choice
    await run('hubReview.openItem', 'src/d.ts');
    expect(side()).toBe('now');
    // approved while in front: it has a base now, and still shows the file now
    await api.model.approve('src/d.ts');
    await until(() => !!item('src/d.ts')?.base);
    await until(() => stub.contexts.get('hubReview.inFrontHasDiff') === true);
    expect(side()).toBe('now');
    // the title bar's button offers what h does to what is in front: the diff
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(false);
    await run('hubReview.switchMode', KEY);
    expect(side()).toBe('diff');
    expect(api.mode()).toBe('diff');
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(true);
    expect(stub.said('status').at(-1)).toMatch(/src\/d\.ts: the diff against what you approved/);
    await sleep(GAP);
    await run('hubReview.switchMode', KEY);
    expect(side()).toBe('now');
    expect(api.mode()).toBe('now');
    // the page of a file now opened another way (as a comment thread opens it) with the choice on diff
    await run('hubReview.showDiff');
    expect(api.mode()).toBe('diff');
    await vscode.window.showTextDocument(now('src/d.ts'));
    expect(side()).toBe('now');
    expect(stub.contexts.get('hubReview.showsDiff')).toBe(false);
    await sleep(GAP);
    await run('hubReview.switchMode', KEY);
    expect(side()).toBe('diff');
  });

  it('keeps a comment on lines as not sent beside them, a reply keeps the passage, and Send Feedback sends them', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const controller = stub.controllers[0];
    // (the file opened as a diff against the start of its branch: comments are taken on the file now, not on the other side)
    const doc = (side: string) => stub.docs.find((d) => d.uri.toString() === now('src/a.ts').toString().replace('side=now', `side=${side}`))!;
    expect(controller.commentingRangeProvider.provideCommentingRanges(doc('now'))).toHaveLength(1);
    expect(controller.commentingRangeProvider.provideCommentingRanges(doc('base'))).toEqual([]);
    const box = controller.createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 3, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: '  why two? ' });
    // kept, not sent: the hub has nothing yet
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    expect(api.model.unsentOf()).toMatchObject([{ rel: 'src/a.ts', anchor: { lines: [2, 3], quote: '  const one = 1;\n  const two = 2;' }, text: 'why two?' }]);
    expect(box.disposed).toBe(true);
    await until(() => api.threads.size === 1);
    const [shown] = api.threads.shown();
    expect(shown.thread.range).toMatchObject({ start: { line: 1 }, end: { line: 2 } });
    expect(shown.thread.label).toBe('1 not sent');
    expect(shown.thread.comments[0]).toMatchObject({ label: 'not sent', contextValue: 'unsent', mode: vscode.CommentMode.Preview });
    await run('hubReview.addComment', { thread: shown.thread, text: 'and three' });
    expect(api.model.unsentOf().map((u) => [u.text, u.anchor?.lines])).toEqual([
      ['why two?', [2, 3]],
      ['and three', [2, 3]],
    ]);
    await until(() => api.threads.shown()[0]?.thread.comments.length === 2);
    const view = stub.treeViews.get('hubReview.files');
    expect(view.description).toBe('2 to review · 2 comments not sent');
    expect(stub.contexts.get('hubReview.unsent')).toBe(true);
    expect(api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/a.ts')!).description).toBe('not checked · 2 not sent');
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 2 comments on 1 file. Its holder, cc, is told once.`);
    expect(item('src/a.ts')!.comments.map((c) => [c.text, c.anchor?.lines])).toEqual([
      ['why two?', [2, 3]],
      ['and three', [2, 3]],
    ]);
    expect(item('src/a.ts')!.state).toBe('commented');
    expect(api.model.unsentOf()).toEqual([]);
    expect(view.description).toBe('sent back · with the agent');
    expect(stub.contexts.get('hubReview.unsent')).toBe(false);
    // sent: the thread is gone from beside the lines, and the row counts none of them
    await until(() => api.threads.size === 0);
    expect((shown.thread as unknown as StubThread).disposed).toBe(true);
    expect(api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/a.ts')!).description).toBe('');
    // the left side of a diff takes no comment
    const base = vscode.Uri.from({ scheme: 'hub-review', path: '/src/a.ts', query: `project=${project}&worktree=w1&side=base` });
    expect(controller.commentingRangeProvider.provideCommentingRanges({ uri: base, lineCount: 3 })).toEqual([]);
  });

  it('leaves out the last line of a comment box that ends at its start', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 2, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'why one?' });
    expect(api.model.unsentOf().at(-1)).toMatchObject({ anchor: { lines: [2, 2], quote: '  const one = 1;' }, text: 'why one?' });
  });

  it('lets master select several rows and approves each of them', async () => {
    expect(stub.treeViews.get('hubReview.files').options).toMatchObject({ canSelectMany: true });
    const rows = files().filter((x) => x.type === 'file');
    expect(rows).toHaveLength(2);
    await run('hubReview.approve', rows[0], rows);
    await until(() => api.model.items.every((x) => x.state === 'approved'));
  });

  it('takes a comment on the whole file from its row as not sent, and sends nothing when the hub refuses one file', async () => {
    api.prompts.words = async () => 'split this file';
    await run('hubReview.commentItem', files().find((x) => x.type === 'file' && x.rel === 'src/d.ts'));
    expect(item('src/d.ts')!.comments).toEqual([]);
    expect(api.model.unsentOf('src/d.ts')).toMatchObject([{ text: 'split this file' }]);
    expect(api.model.unsentOf('src/d.ts')[0].anchor).toBeUndefined();
    await until(() => api.threads.shown().some((t) => t.rel === 'src/d.ts'));
    const whole = api.threads.shown().find((t) => t.rel === 'src/d.ts')!;
    expect(whole.thread.label).toBe('1 not sent · on the whole file');
    expect(whole.thread.range).toMatchObject({ start: { line: 0 } });
    // a comment on a page whose file changed since it was read: the send is refused, the file named, nothing sent
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(0, 0, 0, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'keep me' });
    repo.write('src/a.ts', A_W1 + '// changed\n', repo.w1);
    await run('hubReview.sendFeedback');
    expect(stub.said('warning').at(-1)).toBe(
      'Send feedback: src/a.ts changed since it was shown: look at it again, then send again. Nothing was sent: your 2 comments on 2 files stay not sent.',
    );
    expect(item('src/a.ts')!.comments).toEqual([]);
    expect(item('src/d.ts')!.comments).toEqual([]);
    expect(api.model.unsentCount()).toMatchObject({ comments: 2, files: 2 });
    expect(api.fileInFront()).toBe('src/a.ts'); // brought to the front, to look at again
    // once master's page shows the file as it is now, the send goes
    await stub.open(now('src/a.ts'));
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 2 comments on 2 files. Its holder, cc, is told once.`);
    expect(item('src/a.ts')!.comments.map((c) => c.text)).toEqual(['keep me']);
    expect(item('src/d.ts')!.comments.map((c) => c.text)).toEqual(['split this file']);
    // a comment with no words is not kept, and the box keeps what master wrote
    let told = '';
    api.prompts.notSaved = async (m) => ((told = m), 'Copy My Text');
    const empty = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(0, 0, 0, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: empty, text: '   ' });
    expect(told).toBe('Comment: not kept. A comment needs words: to reject the file, use Reject');
    expect(stub.clipboard).toBe('   ');
    expect(empty.disposed).toBe(false);
    expect(api.model.unsentOf()).toEqual([]);
  });

  it('lets master edit and remove a comment before it is sent', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 1, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'first words' });
    await until(() => api.threads.size === 1);
    const thread = () => api.threads.shown()[0].thread;
    await run('hubReview.addComment', { thread: thread(), text: 'to be removed' });
    await until(() => thread().comments.length === 2);
    // Edit: the box opens with its words; Save keeps the new ones, still not sent
    await run('hubReview.editUnsent', thread().comments[0]);
    expect(thread().comments[0]).toMatchObject({ mode: vscode.CommentMode.Editing, body: 'first words' });
    const editing = thread().comments[0] as vscode.Comment;
    editing.body = 'better words'; // what VS Code does as master types
    await run('hubReview.saveUnsent', editing);
    expect(thread().comments[0]).toMatchObject({ mode: vscode.CommentMode.Preview, label: 'not sent' });
    expect(api.model.unsentOf().map((u) => u.text)).toEqual(['better words', 'to be removed']);
    // Cancel leaves the words as they were
    await run('hubReview.editUnsent', thread().comments[0]);
    (thread().comments[0] as vscode.Comment).body = 'not this';
    await run('hubReview.cancelUnsent', thread().comments[0]);
    expect(api.model.unsentOf()[0].text).toBe('better words');
    expect(thread().comments[0].mode).toBe(vscode.CommentMode.Preview);
    // Remove drops it
    await run('hubReview.removeUnsent', thread().comments[1]);
    expect(api.model.unsentOf().map((u) => u.text)).toEqual(['better words']);
    await until(() => thread().comments.length === 1);
    // a comment that was sent is no longer there to edit: its thread went with the Send, and the hub holds its words
    const sentOne = thread();
    await run('hubReview.sendFeedback');
    await until(() => api.threads.size === 0);
    expect((sentOne as unknown as StubThread).disposed).toBe(true);
    expect(item('src/a.ts')!.comments.map((c) => c.text)).toEqual(['better words']);
    // Edit and Remove are of a comment not sent yet only
    await run('hubReview.editUnsent', { body: 'no comment of the review' });
    expect(stub.said('error').at(-1)).toMatch(/Only a comment not sent yet can be edited/);
    // the menus: edit and remove on an unsent comment, save and cancel in its box
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const when = 'commentController == hubReview && comment == unsent';
    expect(pkg.contributes.menus['comments/comment/title'].map((m: { command: string; when: string }) => [m.command, m.when])).toEqual([
      ['hubReview.editUnsent', when],
      ['hubReview.removeUnsent', 'commentController == hubReview && comment =~ /^unsent/'], // a reject not sent too
    ]);
    expect(pkg.contributes.menus['comments/comment/context'].map((m: { command: string }) => m.command)).toEqual(['hubReview.saveUnsent', 'hubReview.cancelUnsent']); // the first is the box's main button and its Ctrl+Enter
  });

  it('sends nothing while a comment is being edited, so its new words are never lost', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 1, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'old words' });
    await until(() => api.threads.size === 1);
    const thread = () => api.threads.shown()[0].thread;
    await run('hubReview.editUnsent', thread().comments[0]);
    (thread().comments[0] as vscode.Comment).body = 'new words'; // typed, not saved yet
    await run('hubReview.sendFeedback');
    expect(stub.said('warning').at(-1)).toBe('Save or Cancel the comment you are editing, then send. Nothing was sent.');
    expect(item('src/a.ts')!.comments).toEqual([]);
    expect(thread().comments[0]).toMatchObject({ mode: vscode.CommentMode.Editing, body: 'new words' });
    // nor by s
    await run('hubReview.sendAndClose');
    expect(stub.said('warning').at(-1)).toBe('Save or Cancel the comment you are editing, then send. Nothing was sent.');
    // an approval carries no comment: it is taken, and the words being edited stay in their box
    await run('hubReview.approveInFront');
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', held: true, comments: [] });
    expect(thread().comments[0]).toMatchObject({ mode: vscode.CommentMode.Editing, body: 'new words' });
    await run('hubReview.saveUnsent', thread().comments[0]);
    await run('hubReview.sendFeedback');
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', held: false });
    expect(item('src/a.ts')!.comments.map((c) => c.text)).toEqual(['new words']);
  });

  it('approves at once while comments written before a change wait; the Send refuses them until master looked again', async () => {
    api.prompts.words = async () => 'written on the old a';
    await run('hubReview.commentItem', 'src/a.ts');
    repo.write('src/a.ts', A_W1 + '// changed under the comment\n', repo.w1);
    await until(() => item('src/a.ts')!.hash === blobHash(onW1('src/a.ts')), LOOKS_WITHIN_MS + 3000);
    await run('hubReview.approve', 'src/a.ts'); // from its row, no page open: bound to the list's hash
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', held: true, base: blobHash(onW1('src/a.ts')), comments: [] });
    expect(stub.said('status').at(-1)).toBe('Cortex Review: src/a.ts is approved, not sent yet. Its comment goes with the Send: it comes back to you once it is worked in.');
    await run('hubReview.sendFeedback');
    expect(stub.said('warning').at(-1)).toBe(
      'Send feedback: src/a.ts changed since it was shown: look at it again, then send again. Nothing was sent: your 1 comment on 1 file and 1 approval stay not sent.',
    );
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', held: true, comments: [] });
    expect(api.fileInFront()).toBe('src/a.ts');
    expect(api.model.unsentOf('src/a.ts')[0].hash).toBe(blobHash(onW1('src/a.ts')));
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 1 comment on 1 file and 1 approval. Its holder, cc, is told once.`);
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'written on the old a' }] });
  });

  it('words a refusal of the Send as a sentence, and a refused approval naming the file', async () => {
    api.prompts.words = async () => 'one thing';
    await run('hubReview.commentItem', 'src/a.ts');
    const client = api.model.client();
    vi.spyOn(client, 'send').mockRejectedValueOnce(new HubError(404, 'not_found', `w1:src/a.ts is not in review in ${project}`));
    await run('hubReview.sendFeedback');
    expect(stub.said('error').at(-1)).toBe(
      `Send feedback: the hub refused the comments on src/a.ts: w1:src/a.ts is not in review in ${project}. Nothing was sent: your 1 comment on 1 file stays not sent.`,
    );
    vi.spyOn(client, 'approve').mockRejectedValueOnce(new HubError(409, 'changed', 'w1:src/a.ts changed since it was shown: look at it again'));
    await run('hubReview.approve', 'src/a.ts');
    expect(stub.said('warning').at(-1)).toBe('src/a.ts changed since it was shown: look at it again. Nothing was decided.');
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    expect(api.model.unsentOf()).toHaveLength(1);
  });

  it('keeps unsent comments across a reload of the window, per worktree', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 1, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'still here?' });
    api.prompts.words = async () => 'and here';
    await run('hubReview.commentItem', 'src/d.ts');
    expect(api.model.unsentCount()).toMatchObject({ comments: 2, files: 2 });
    // the window is reloaded
    for (const d of ctx.subscriptions) d.dispose();
    stub.closeAll();
    stub.reset();
    stub.workspaceFolders = [{ uri: vscode.Uri.file(repo.w1) as never, name: 'w1', index: 0 }];
    stub.config.set('hubReview.url', hub.url);
    ctx = extensionContext(ctx.workspaceKept);
    api = activate(ctx as never);
    await until(() => api.model.connection === 'connected' && api.model.items.length === 2);
    expect(api.model.unsentOf().map((u) => [u.rel, u.text])).toEqual([
      ['src/a.ts', 'still here?'],
      ['src/d.ts', 'and here'],
    ]);
    expect(stub.treeViews.get('hubReview.files').description).toBe('2 to review · 2 comments not sent');
    await until(() => api.threads.size === 2);
    expect(item('src/a.ts')!.comments).toEqual([]);
    // master reviewed only some files: Send sends what there is, once
    const wakes = hub.wakes ?? 0;
    await run('hubReview.sendFeedback');
    expect(item('src/a.ts')!.comments.map((c) => c.text)).toEqual(['still here?']);
    expect(item('src/d.ts')!.comments.map((c) => c.text)).toEqual(['and here']);
    expect(hub.wakes - wakes).toBe(1);
    expect(ctx.workspaceKept.get('hubReview.unsent')).toEqual({});
  });

  it('approve with unsent comments sends both, no note; a reject waits beside its comments; one Send carries all', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    const box = stub.controllers[0].createCommentThread(now('src/d.ts'), new vscode.Range(0, 0, 0, 0), []) as StubThread;
    await run('hubReview.addComment', { thread: box, text: 'rename d later' });
    await run('hubReview.approveInFront', KEY);
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', held: true, base: blobHash(onW1('src/d.ts')), comments: [] });
    expect(stub.said('status')).toContain('Cortex Review: src/d.ts is approved, not sent yet. Its comment goes with the Send: it comes back to you once it is worked in.');
    expect(api.model.unsentOf().map((u) => u.text)).toEqual(['rename d later']);
    expect(api.fileInFront()).toBe('src/a.ts');
    api.prompts.words = async () => 'too clever';
    await run('hubReview.commentItem', 'src/a.ts');
    await sleep(GAP);
    await run('hubReview.rejectInFront', KEY);
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    expect(stub.treeViews.get('hubReview.files').description).toBe('2 comments, 1 reject, 1 approval not sent');
    const wakes = hub.wakes ?? 0;
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 3 comments on 2 files (1 reject) and 1 approval. Its holder, cc, is told once.`);
    expect(hub.wakes - wakes).toBe(1);
    expect(JSON.stringify(hub.bodies.at(-1)!.body)).not.toContain('note');
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'rename d later' }] });
    expect(item('src/d.ts')!.note).toBeUndefined();
    expect(item('src/a.ts')).toMatchObject({ state: 'commented', comments: [{ text: 'too clever' }, { text: 'rejected' }] });
    expect(api.model.unsentOf()).toEqual([]);
  });

  it('says when nothing waits to be sent, and asks about comments on a file no longer in review', async () => {
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Nothing waits to be sent in the code review of w1.`);
    api.prompts.words = async () => 'about d';
    await run('hubReview.commentItem', 'src/d.ts');
    hub.unmark(project, 'w1:src/d.ts');
    await until(() => !item('src/d.ts'));
    let asked = '';
    api.prompts.leftBehind = async (m) => ((asked = m), 'Copy Their Text');
    await run('hubReview.sendFeedback');
    expect(asked).toBe('src/d.ts is no longer in review: its 1 comment cannot be sent and stay kept.');
    expect(stub.clipboard).toBe('src/d.ts\nabout d');
    expect(api.model.unsentCount().comments).toBe(1);
    api.prompts.leftBehind = async () => 'Remove Them';
    await run('hubReview.sendFeedback');
    expect(api.model.unsentCount().comments).toBe(0);
  });

  it('has Send Feedback in the view\'s title and as a command', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.commands).toContainEqual({ command: 'hubReview.sendFeedback', title: 'Send Feedback', category: 'Cortex Review', icon: '$(send)' });
    expect(pkg.contributes.menus['view/title'][0]).toEqual({ command: 'hubReview.sendFeedback', when: 'view == hubReview.files', group: 'navigation@0' });
    expect((pkg.contributes.menus.commandPalette as Array<{ command: string }>).some((m) => m.command === 'hubReview.sendFeedback')).toBe(false);
    expect(stub.commands.has('hubReview.sendFeedback')).toBe(true);
  });

  it('marks the files in the Explorer, with the dot carried up while one waits', async () => {
    const marks = stub.decorations[0];
    const a = marks.provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'src/a.ts')));
    expect(a).toMatchObject({ badge: '●', propagate: false });
    expect(a.tooltip).toMatch(/^Cortex Review: Needs your review/);
    // the folder says how many under it wait, by itself: nothing is carried up by VS Code
    expect(marks.provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'src')))).toMatchObject({ badge: '2', propagate: false });
    expect(marks.provideFileDecoration(vscode.Uri.file(path.join(repo.w1, 'README.md')))).toBeUndefined();
    expect(marks.provideFileDecoration(vscode.Uri.file(path.join(repo.dir, 'src/a.ts')))).toBeUndefined(); // the main checkout's file: never reviewed
    expect(marks.provideFileDecoration(vscode.Uri.file(path.join(repo.w2, 'src/n.ts')))).toBeUndefined(); // another worktree's file: another window's
  });

  it('says a page is no longer in review, and follows a file put in review and taken out', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    hub.unmark(project, 'w1:src/d.ts');
    await until(() => !item('src/d.ts'));
    expect(await stub.read(now('src/d.ts'))).toBe('No longer in review.\n');
    expect(stub.contexts.get('hubReview.inFront')).toBe(false);
    repo.write('lib/e.ts', 'export const e = 5;\n', repo.w1);
    hub.mark(project, 'w1:lib/e.ts');
    await until(() => files().some((x) => x.type === 'file' && x.rel === 'lib/e.ts'));
    expect(roots().map((x) => (x.type === 'folder' ? x.label : x.rel))).toEqual(['lib', 'src']);
  });

  it('opens a link to this window\'s worktree here, and another worktree in a new window that then shows its review', async () => {
    await api.handleUri(vscode.Uri.parse(`vscode://cortex.hub-review/review?project=${project}&worktree=w1`));
    expect(stub.executed.some((x) => x.id === 'hubReview.files.focus')).toBe(true);
    expect(stub.executed.some((x) => x.id === 'vscode.openFolder')).toBe(false);
    stub.executed.length = 0;
    // another worktree: its folder is the one the hub lists for it, wherever it lies
    await api.handleUri(vscode.Uri.parse(`vscode://cortex.hub-review/review?project=${project}&worktree=w2`));
    const open = stub.executed.find((x) => x.id === 'vscode.openFolder')!;
    expect((open.args[0] as vscode.Uri).fsPath).toBe(repo.w2);
    expect(open.args[1]).toEqual({ forceNewWindow: true });
    expect(ctx.globalState.get('hubReview.pending')).toMatchObject({ folder: repo.w2 });
    // the window that opens on that folder (here: this one, given that folder) shows its review once
    stub.executed.length = 0;
    stub.workspaceFolders = [{ uri: vscode.Uri.file(repo.w2) as never, name: 'w2', index: 0 }];
    stub.foldersChanged.fire({});
    await until(() => api.model.place?.worktree === 'w2');
    await until(() => stub.executed.some((x) => x.id === 'hubReview.files.focus'));
    expect(ctx.globalState.get('hubReview.pending')).toBeUndefined();
    expect(ctx.workspaceState.get('hubReview.openedForReview')).toBe(true);
    expect(api.model.items.map((i) => i.item)).toEqual(['w2:src/n.ts']);
    // links that lead nowhere are told: no such project, no such worktree, the main checkout
    await api.handleUri(vscode.Uri.parse('vscode://cortex.hub-review/review?project=nosuch&worktree=w1'));
    expect(stub.said('error').at(-1)).toMatch(/no project "nosuch"/);
    await api.handleUri(vscode.Uri.parse(`vscode://cortex.hub-review/review?project=${project}&worktree=w9`));
    expect(stub.said('error').at(-1)).toBe(`Open the review: ${project} has no worktree "w9"; its worktrees are w1, w2`);
    await api.handleUri(vscode.Uri.parse(`vscode://cortex.hub-review/review?project=${project}&worktree=.`));
    expect(stub.said('error').at(-1)).toBe('Open the review: "." is not the name of a worktree');
    await api.handleUri(vscode.Uri.parse('vscode://cortex.hub-review/open?project=x'));
    expect(stub.said('error').at(-1)).toMatch(/does not know the link/);
  });

  it('says when the hub is not reachable or the setting names no hub here, and comes back', async () => {
    const view = stub.treeViews.get('hubReview.files');
    stub.setConfig('hubReview.url', 'http://127.0.0.1:9');
    await until(() => api.model.connection === 'down' && !!view.message);
    expect(view.message).toMatch(/not reachable at http:\/\/127\.0\.0\.1:9/);
    expect(stub.contexts.get('hubReview.connected')).toBe(false);
    stub.setConfig('hubReview.url', 'http://example.com:46600');
    expect(view.message).toMatch(/is not the address of a hub on this machine/);
    stub.setConfig('hubReview.url', hub.url);
    await until(() => api.model.connection === 'connected' && /^Held by cc /.test(view.message ?? ''));
    expect(api.model.items).toHaveLength(2);
  });

  // ---- Explain and Approve on lines --------------------------------------------------------

  const selecting = (rel: string, a: number, b: number, c: number, d: number) => {
    stub.editor = { document: { uri: now(rel) }, selection: { start: new vscode.Position(a, b), end: new vscode.Position(c, d), isEmpty: a === c && b === d } };
  };

  it('Alt+A with lines selected opens Approve on them, the file stays waiting', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    selecting('src/a.ts', 1, 2, 2, 5);
    await run('hubReview.approveLines', KEY);
    const box = stub.threads.at(-1)!;
    expect(box).toMatchObject({ contextValue: 'box-approve', collapsibleState: vscode.CommentThreadCollapsibleState.Expanded, canReply: true, range: { start: { line: 1 }, end: { line: 2 } } });
    expect(box.label).toMatch(/^Approve these lines: words are optional/);
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
    expect(api.model.unsentOf()).toEqual([]);
    expect(api.fileInFront()).toBe('src/a.ts');
    // its button with no words keeps it, on those lines, as an Approve not sent
    await run('hubReview.approveLines', { thread: box, text: '' });
    expect(api.model.unsentOf()).toMatchObject([{ rel: 'src/a.ts', kind: 'approve', text: '', anchor: { lines: [2, 3], quote: '  const one = 1;\n  const two = 2;' } }]);
    expect(box.disposed).toBe(true);
    await until(() => api.threads.shown().some((t) => t.thread.comments.some((c) => c.label === 'Approve these lines · not sent')));
    expect(item('src/a.ts')!.state).toBe('needs_review');
    expect(api.model.order()).toEqual(['src/a.ts', 'src/d.ts']);
    // sent: the hub keeps it with its kind and its own words, and its thread is gone
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 1 comment on 1 file (1 passage approved). Its holder, cc, is told once.`);
    expect(item('src/a.ts')!.comments).toMatchObject([{ kind: 'approve', text: 'Approve' }]);
    await until(() => api.threads.size === 0);
    expect(stub.threads.filter((t) => !t.disposed)).toEqual([]);
  });

  it('Alt+E with lines selected opens Explain, and Add Comment in that box keeps it as an Explain with its words', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    selecting('src/a.ts', 3, 0, 4, 0); // a selection that ends at the start of a line does not take that line in
    await run('hubReview.explain', KEY);
    const box = stub.threads.at(-1)!;
    expect(box).toMatchObject({ contextValue: 'box-explain', range: { start: { line: 3 }, end: { line: 3 } } });
    await run('hubReview.addComment', { thread: box, text: ' why the sum? ' });
    expect(api.model.unsentOf()).toMatchObject([{ kind: 'explain', text: 'why the sum?', anchor: { lines: [4, 4], quote: '  return one + two;' } }]);
    await until(() => api.threads.shown().some((t) => t.thread.comments.some((c) => c.label === 'Explain · not sent')));
    expect(item('src/a.ts')!.state).toBe('needs_review');
  });

  it('Alt+A with nothing selected approves the file; Alt+A and Alt+E with nothing selected open no box', async () => {
    await run('hubReview.openItem', 'src/d.ts');
    selecting('src/d.ts', 0, 3, 0, 3);
    const threads = stub.threads.length;
    await run('hubReview.approveLines', KEY);
    expect(stub.said('status').at(-1)).toBe('Cortex Review: Select the lines to approve first.');
    await sleep(GAP);
    await run('hubReview.explain', KEY);
    expect(stub.said('status').at(-1)).toBe('Cortex Review: Select the lines to explain first.');
    expect(stub.threads.length).toBe(threads);
    // (Alt+A is bound to approveInFront when nothing is selected: test/keys.test.ts)
    await run('hubReview.approveInFront', KEY);
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', held: true });
    // on the left side of a diff, lines take no comment
    stub.editor = { document: { uri: vscode.Uri.from({ scheme: 'hub-review', path: '/src/d.ts', query: `project=${project}&worktree=w1&side=base` }) }, selection: { start: new vscode.Position(0, 0), end: new vscode.Position(0, 4), isEmpty: false } };
    await sleep(GAP);
    await run('hubReview.approveLines', KEY);
    expect(stub.said('status').at(-1)).toMatch(/Select the lines on the file as it is now/);
    expect(stub.threads.length).toBe(threads);
  });

  it('has Explain This and Approve These Lines in a new comment box, and keeps either with no words', async () => {
    await run('hubReview.openItem', 'src/a.ts');
    const box = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(1, 0, 1, 0), []) as StubThread;
    await run('hubReview.explain', { thread: box, text: '' });
    const box2 = stub.controllers[0].createCommentThread(now('src/a.ts'), new vscode.Range(2, 0, 2, 0), []) as StubThread;
    await run('hubReview.approveLines', { thread: box2, text: 'this one stays' });
    expect(api.model.unsentOf().map((u) => [u.kind, u.text, u.anchor?.lines])).toEqual([
      ['explain', '', [2, 2]],
      ['approve', 'this one stays', [3, 3]],
    ]);
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.menus['comments/commentThread/context']).toEqual([
      { command: 'hubReview.addComment', when: 'commentController == hubReview', group: 'inline' },
      { command: 'hubReview.explain', when: 'commentController == hubReview && commentThreadIsEmpty', group: 'inline@2' },
      { command: 'hubReview.approveLines', when: 'commentController == hubReview && commentThreadIsEmpty', group: 'inline@3' },
    ]);
  });

  // ---- approve with a note, held approvals ----------------------------------------------------

  it('approves with a note from the row or the title, and the row says the note until the Send and after it', async () => {
    api.prompts.note = async () => ' merge the two loops ';
    // (another type's clean check stands on the file: the approval is not one without a check)
    hub.check(project, 'cx', 'w1:src/d.ts');
    await until(() => !!item('src/d.ts')?.check);
    await run('hubReview.approveWithNote', 'src/d.ts');
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', held: true, note: 'merge the two loops' });
    const row = (rel: string) => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === rel)!);
    expect(row('src/d.ts').description).toBe('approved · not sent · note: merge the two loops');
    expect(stub.treeViews.get('hubReview.files').description).toBe('1 to review · 1 approval not sent');
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 1 approval. Its holder, cc, is told once.`);
    expect(row('src/d.ts').description).toBe('approved · note waits for the agent');
    // a note too long is refused before any request; master leaving asks nothing
    api.prompts.note = async () => 'x'.repeat(2001);
    await run('hubReview.approveWithNote', 'src/a.ts');
    expect(stub.said('warning').at(-1)).toBe('A note is 1 to 2,000 characters: yours has 2,001. Nothing was approved.');
    api.prompts.note = async () => undefined;
    await run('hubReview.approveWithNote', 'src/a.ts');
    expect(item('src/a.ts')!.state).toBe('needs_review');
    // from the title bar on the file in front: approved with the note, and the next file comes
    await run('hubReview.openItem', 'src/a.ts');
    api.prompts.note = async () => 'name it sum';
    await run('hubReview.approveWithNote');
    expect(item('src/a.ts')).toMatchObject({ state: 'approved', note: 'name it sum' });
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.menus['view/item/context']).toContainEqual({ command: 'hubReview.approveWithNote', when: 'view == hubReview.files && viewItem =~ /^item/', group: 'decide@2' });
    expect(pkg.contributes.menus['editor/title']).toContainEqual({ command: 'hubReview.approveWithNote', when: 'hubReview.inFront', group: 'decide@1' });
  });

  it('refuses a on a file rejected and not sent, and r on an approved file, in words and with no request', async () => {
    await run('hubReview.reject', 'src/a.ts');
    const posts = () => hub.asked.filter((a) => a.startsWith(`POST /v1/projects/${project}/`)).length;
    const before = posts();
    await run('hubReview.approve', 'src/a.ts');
    expect(stub.said('warning').at(-1)).toBe("src/a.ts is rejected, not sent: remove the reject (its thread's Remove) to approve it.");
    expect(posts()).toBe(before);
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.reject', 'src/d.ts');
    expect(stub.said('warning').at(-1)).toBe('src/d.ts is approved, and an approval is final: write a comment on it to ask for more.');
    // by key: said in the status bar, and the next file is not brought
    await run('hubReview.openItem', 'src/a.ts');
    await run('hubReview.approveInFront', KEY);
    expect(stub.said('status').at(-1)).toBe("Cortex Review: src/a.ts is rejected, not sent: remove the reject (its thread's Remove) to approve it.");
    expect(api.fileInFront()).toBe('src/a.ts');
    // Remove on the reject: the file waits again, and nothing was sent
    await until(() => api.threads.shown().some((t) => t.rel === 'src/a.ts'));
    const thread = api.threads.shown().find((t) => t.rel === 'src/a.ts')!.thread;
    await run('hubReview.removeUnsent', thread.comments[0]);
    expect(api.model.rejectedUnsent('src/a.ts')).toBe(false);
    expect(api.model.order()).toEqual(['src/a.ts']);
    expect(item('src/a.ts')).toMatchObject({ state: 'needs_review', comments: [] });
  });

  it('counts what waits to be sent in the view and on rows, and words the notice of a Send', async () => {
    for (const name of ['lib/e.ts', 'lib/f.ts', 'lib/g.ts']) {
      repo.write(name, `export const ${name[4]} = 5;\n`, repo.w1);
      hub.mark(project, `w1:${name}`);
    }
    await until(() => ['lib/e.ts', 'lib/f.ts', 'lib/g.ts'].every((r) => !!item(r)));
    const view = stub.treeViews.get('hubReview.files');
    expect(view.description).toBe('5 to review');
    api.prompts.words = async () => 'one';
    await run('hubReview.commentItem', 'src/a.ts');
    await run('hubReview.commentItem', 'src/a.ts');
    await run('hubReview.commentItem', 'lib/g.ts');
    await run('hubReview.openItem', 'src/d.ts');
    const box = stub.controllers[0].createCommentThread(now('src/d.ts'), new vscode.Range(0, 0, 0, 0), []) as StubThread;
    await run('hubReview.explain', { thread: box, text: '' });
    await run('hubReview.reject', 'lib/e.ts');
    await run('hubReview.approve', 'lib/f.ts');
    await run('hubReview.approve', 'lib/g.ts');
    expect(view.description).toBe('2 to review · 4 comments, 1 reject, 2 approvals not sent');
    const row = (rel: string) => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === rel)!);
    expect(row('src/a.ts').description).toBe('not checked · 2 not sent');
    expect(row('lib/g.ts').description).toBe('approved without a check · not sent · 1 not sent');
    expect(stub.contexts.get('hubReview.unsent')).toBe(true);
    await run('hubReview.sendFeedback');
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 5 comments on 4 files (1 reject, 1 explain) and 2 approvals. Its holder, cc, is told once.`);
    expect(view.description).toBe('sent back · with the agent');
    expect(stub.contexts.get('hubReview.unsent')).toBe(false);
    // the rows count nothing that went, and no thread is left
    expect(item('src/a.ts')!.comments).toHaveLength(2);
    expect(row('src/a.ts').description).toBe('');
    expect(row('lib/g.ts').description).not.toMatch(/comment|not sent/);
    await until(() => api.threads.size === 0);
  });

  it("follows a page's Send that released this worktree's approvals: not sent leaves the rows", async () => {
    await run('hubReview.approve', 'src/d.ts');
    const row = () => api.tree.getTreeItem(files().find((x) => x.type === 'file' && x.rel === 'src/d.ts')!);
    expect(row().description).toBe('approved without a check · not sent');
    // the page sends the whole project
    const res = await fetch(`${hub.url}/v1/projects/${project}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(200);
    await until(() => item('src/d.ts')?.held === false);
    expect(row().description).toBe('approved without a check');
    expect(stub.treeViews.get('hubReview.files').description).toBe('1 to review');
  });

  // ---- s: send and close (91) ---------------------------------------------------------------

  const opened = () => void ctx.workspaceState.update('hubReview.openedForReview', true);
  const closes = () => stub.executed.filter((x) => x.id === 'workbench.action.closeWindow').length;
  const sendsAsked = () => hub.asked.filter((a) => a === `POST /v1/projects/${project}/send`).length;

  it('s sends and closes: one Send, the notice, the review\'s pages closed and the window closed once', async () => {
    opened();
    await run('hubReview.approve', 'src/a.ts');
    api.prompts.words = async () => 'rename it';
    await run('hubReview.commentItem', 'src/d.ts');
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.openItem', 'src/d.ts');
    expect(stub.tabs.length).toBeGreaterThan(0);
    const before = sendsAsked();
    await Promise.all([run('hubReview.sendAndClose', KEY), run('hubReview.sendAndClose', KEY)]); // a held s sends once
    expect(stub.said('info').at(-1)).toBe(`Sent to the code review of w1: 1 comment on 1 file and 2 approvals. Its holder, cc, is told once.`);
    expect(sendsAsked() - before).toBe(1);
    expect(closes()).toBe(1);
    expect(stub.tabs).toEqual([]);
    expect(item('src/d.ts')).toMatchObject({ state: 'approved', held: false, comments: [{ text: 'rename it' }] });
  });

  it('s with files waiting sends, and the window stays open while the worktree is with the agent', async () => {
    opened();
    api.prompts.words = async () => 'why';
    await run('hubReview.commentItem', 'src/a.ts');
    await run('hubReview.sendAndClose', KEY);
    expect(stub.said('info').slice(-2)).toEqual([`Sent to the code review of w1: 1 comment on 1 file. Its holder, cc, is told once.`, 'The window stays open: there is still code waiting for your review.']);
    expect(closes()).toBe(0);
  });

  it('s stays open in a window not opened for the review, and says why', async () => {
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.sendAndClose', KEY);
    expect(stub.said('info').at(-1)).toBe('The window stays open: this window was not opened for the review.');
    expect(closes()).toBe(0);
  });

  it('s while a comment is being edited, or a box holds words, sends nothing', async () => {
    opened();
    await run('hubReview.approve', 'src/a.ts');
    stub.type(vscode.Uri.from({ scheme: 'comment', path: '/commentinput-7.md' }), 'half a thought');
    const before = sendsAsked();
    await run('hubReview.sendAndClose', KEY);
    expect(stub.said('status').at(-1)).toBe('Cortex Review: Save or Cancel the comment you are editing, then press s.');
    expect(sendsAsked()).toBe(before);
    expect(item('src/a.ts')).toMatchObject({ held: true });
    expect(closes()).toBe(0);
  });

  it('s then j within 0.4 s sends nothing', async () => {
    opened();
    await run('hubReview.approve', 'src/a.ts');
    const before = sendsAsked();
    const going = run('hubReview.sendAndClose', KEY);
    await sleep(100);
    await run('hubReview.next', KEY);
    await going;
    expect(stub.said('status')).toContain('Cortex Review: s was followed by other keys: nothing sent. Press s alone to send.');
    expect(sendsAsked()).toBe(before);
    expect(item('src/a.ts')).toMatchObject({ held: true });
  });

  it('s refused: nothing closes, and everything stays not sent', async () => {
    opened();
    api.prompts.words = async () => 'keep';
    await run('hubReview.commentItem', 'src/a.ts');
    await run('hubReview.approve', 'src/d.ts');
    vi.spyOn(api.model.client(), 'send').mockRejectedValueOnce(new HubError(409, 'changed', 'w1:src/a.ts: changed since it was shown: look at it again'));
    await run('hubReview.sendAndClose', KEY);
    expect(stub.said('warning').at(-1)).toBe(
      'Send feedback: src/a.ts changed since it was shown: look at it again, then send again. Nothing was sent: your 1 comment on 1 file and 1 approval stay not sent.',
    );
    expect(closes()).toBe(0);
    expect(api.model.unsentCount()).toEqual({ comments: 1, rejects: 0, files: 1, approvals: 1 });
  });

  it('Send Feedback never closes', async () => {
    opened();
    await run('hubReview.approve', 'src/a.ts');
    await run('hubReview.approve', 'src/d.ts');
    await run('hubReview.sendFeedback');
    // (every file approved and sent: the worktree is settled, and a second notice says so)
    expect(stub.said('info').slice(-2)).toEqual([`Sent to the code review of w1: 2 approvals. Its holder, cc, is told once.`, 'w1: all approved and sent: the coordinator merges it.']);
    expect(closes()).toBe(0);
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.commands).toContainEqual({ command: 'hubReview.sendAndClose', title: 'Send Feedback and Close (S or Alt+S)', category: 'Cortex Review', icon: '$(send)' });
  });

  // ---- approve a folder ---------------------------------------------------------------------

  it('approves a folder after one confirmation, in one request, leaving out and naming what cannot go', async () => {
    for (const name of ['lib/e.ts', 'lib/f.ts', 'lib/g.ts']) {
      repo.write(name, `export const ${name[4]} = 5;\n`, repo.w1);
      hub.mark(project, `w1:${name}`);
    }
    await until(() => ['lib/e.ts', 'lib/f.ts', 'lib/g.ts'].every((r) => !!item(r)));
    const lib = () => roots().find((x) => x.type === 'folder' && x.label === 'lib')!;
    expect(api.tree.getTreeItem(lib())).toMatchObject({ contextValue: 'folder-waiting', description: '3 to review' });
    expect(api.tree.getTreeItem(roots().find((x) => x.type === 'folder' && x.label === 'src')!).contextValue).toBe('folder-waiting');
    expect(stub.contexts.get('hubReview.waiting')).toBe(true);
    await run('hubReview.reject', 'lib/f.ts');
    api.prompts.words = async () => 'tidy g';
    await run('hubReview.commentItem', 'lib/g.ts');
    // master leaves the confirmation: nothing is approved
    stub.answer = () => undefined;
    await run('hubReview.approveFolder', lib());
    expect(stub.dialogs.at(-1)).toEqual({
      text: 'Approve 2 files in lib/?',
      detail: `lib/e.ts\nlib/g.ts\n\n2 have no check: they are approved without a check.\n\nComments not sent on 1 of them go with your next Send.\n\nNot included: lib/f.ts (rejected, not sent).`,
      items: ['Approve 2 Files'],
    });
    expect(item('lib/e.ts')!.state).toBe('needs_review');
    const approves = () => hub.bodies.filter((b) => b.at === `POST /v1/projects/${project}/approve`);
    const before = approves().length;
    stub.answer = (d) => d.items[0];
    await run('hubReview.approveFolder', lib());
    expect(stub.said('info').at(-1)).toBe("2 files approved in lib/. They go to the worktree's holder with your next Send.");
    expect([item('lib/e.ts')!.state, item('lib/g.ts')!.state, item('lib/f.ts')!.state]).toEqual(['approved', 'approved', 'needs_review']);
    expect(approves().length - before).toBe(1);
    expect(approves().at(-1)!.body).toEqual({ items: [{ item: 'w1:lib/e.ts', hash: blobHash(onW1('lib/e.ts')) }, { item: 'w1:lib/g.ts', hash: blobHash(onW1('lib/g.ts')) }] });
    expect(api.tree.getTreeItem(lib())).toMatchObject({ contextValue: 'folder', description: 'sent back', iconPath: { id: 'arrow-left' } });
    expect(stub.treeViews.get('hubReview.files').description).toBe('2 to review · 1 comment, 1 reject, 2 approvals not sent');
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(pkg.contributes.menus['view/item/context']).toContainEqual({ command: 'hubReview.approveFolder', when: 'view == hubReview.files && viewItem == folder-waiting', group: 'inline@1' });
    expect(pkg.contributes.menus['view/title']).toContainEqual({ command: 'hubReview.approveAll', when: 'view == hubReview.files && hubReview.waiting', group: 'navigation@1' });
  });

  it('approves every waiting file of the worktree, and a file changed after the confirmation refuses all', async () => {
    stub.answer = (d) => {
      repo.write('src/d.ts', D_W1 + '// changed after the confirmation\n', repo.w1);
      return d.items[0];
    };
    await run('hubReview.approveAll');
    expect(stub.dialogs.at(-1)).toMatchObject({ text: `Approve 2 files in the code review of w1?`, items: ['Approve 2 Files'] });
    expect(stub.said('warning').at(-1)).toBe('Nothing was approved: src/d.ts changed since the confirmation was shown. Look at it, then approve again.');
    expect([item('src/a.ts')!.state, item('src/d.ts')!.state]).toEqual(['needs_review', 'needs_review']);
    await until(() => item('src/d.ts')!.hash === blobHash(onW1('src/d.ts')), LOOKS_WITHIN_MS + 3000);
    stub.answer = (d) => d.items[0];
    await run('hubReview.approveAll');
    expect(stub.said('info').at(-1)).toBe(`2 files approved in the code review of w1. They go to the worktree's holder with your next Send.`);
    expect(stub.contexts.get('hubReview.waiting')).toBe(false);
  });

  it('asked nothing of POST comments in the whole suite', () => {
    expect(hub.asked.filter((a) => a.startsWith('POST ') && a.endsWith('/comments'))).toEqual([]);
  });

  it('shows the hub\'s diff when what was approved cannot be read', async () => {
    await api.model.approve('src/d.ts');
    repo.write('src/d.ts', D_W1 + 'export const e = 5;\n', repo.w1);
    await until(() => item('src/d.ts')!.hash === blobHash(onW1('src/d.ts')));
    hub.failOnce.add(`GET /v1/projects/${project}/file`);
    await run('hubReview.openItem', 'src/d.ts');
    expect(stub.said('warning').at(-1)).toMatch(/What src\/d\.ts is compared with cannot be read .*the hub's diff is shown instead/);
    const doc = stub.docs.at(-1)!;
    expect(doc.uri.query).toContain('side=diff');
    expect(doc.languageId).toBe('diff');
    expect(doc.getText()).toContain('+export const e = 5;');
  });
});
